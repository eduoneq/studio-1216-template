import { describe, expect, it } from "vitest";
import { getSqlite } from "@/lib/db/client";
import {
  JOB_REVIVE_ATTEMPT_LIMIT,
  claimNextJob,
  enqueueJob,
  getJob,
  reclaimStaleServerJobs,
  takeExhaustedStaleServerJobs,
} from "@/lib/jobs/queue";
import { canClaimWithinBudget } from "@/lib/jobs/worker";
import { researchHandler } from "@/lib/research/job";
import { seedProject } from "./helpers";

/**
 * 서버리스 배수(after() · cron) 안전장치 — 함수 시간 한도 300초.
 *  - 오래 걸리는 작업(웹 검색 리서치 최대 240초)은 남은 예산이 넉넉할 때만 집는다.
 *  - 시간 한도에 잘린 작업은 되살리되, 정해 둔 횟수를 넘으면 실패로 끝낸다(같은 비용을 끝없이 쓰지 않게).
 */

describe("배수 예산 — 오래 걸리는 작업은 넉넉할 때만 집는다", () => {
  it("minBudgetMs 가 없는 작업은 언제든 집는다", () => {
    expect(canClaimWithinBudget({}, 240_000, 239_000)).toBe(true);
  });

  it("리서치는 240초 배수에서 시작 40초 안에만 집는다 — 240초 걸려도 300초 안에 끝난다", () => {
    expect(researchHandler.minBudgetMs).toBe(200_000);
    expect(canClaimWithinBudget(researchHandler, 240_000, 0)).toBe(true);
    expect(canClaimWithinBudget(researchHandler, 240_000, 40_000)).toBe(true);
    expect(canClaimWithinBudget(researchHandler, 240_000, 40_001)).toBe(false);
    expect(canClaimWithinBudget(researchHandler, 240_000, 200_000)).toBe(false);
    // 집을 수 있는 마지막 순간에 시작해 240초를 다 써도 함수 한도(300초) 전에 끝난다
    expect(40_000 + 240_000).toBeLessThan(300_000);
  });

  it("배수 예산이 minBudgetMs 보다 작아도 배수 시작 5초 안이면 집는다", () => {
    expect(canClaimWithinBudget(researchHandler, 100_000, 3)).toBe(true);
    expect(canClaimWithinBudget(researchHandler, 100_000, 5_000)).toBe(true);
    expect(canClaimWithinBudget(researchHandler, 100_000, 5_001)).toBe(false);
  });
});

describe("시간 한도에 잘린 서버 작업 되살리기 — 횟수 한도", () => {
  function stale(jobId: string, attempts: number) {
    getSqlite().prepare("UPDATE jobs SET attempts = ?, heartbeat_at = 1 WHERE id = ?").run(attempts, jobId);
  }

  it("한도 아래면 다시 대기열에 올리고, 한도에 닿은 작업은 실패 처리 대상으로 꺼낸다", () => {
    const { project, media } = seedProject();
    const young = enqueueJob({ type: "transcribe", projectId: project.id, mediaId: media.id, provider: "demo", maxAttempts: 2 });
    const old = enqueueJob({ type: "transcribe", projectId: project.id, mediaId: media.id, provider: "demo", maxAttempts: 2 });
    claimNextJob("transcribe");
    claimNextJob("transcribe");
    stale(young.id, 1);
    stale(old.id, JOB_REVIVE_ATTEMPT_LIMIT);

    const exhausted = takeExhaustedStaleServerJobs(Date.now() - 20_000).map((j) => j.id);
    expect(exhausted).toContain(old.id);
    expect(exhausted).not.toContain(young.id);

    expect(reclaimStaleServerJobs(Date.now() - 20_000)).toBeGreaterThanOrEqual(1);
    expect(getJob(young.id)?.status).toBe("queued");
    // 되살릴 때는 시도 한 번을 더 허락한다
    expect(getJob(young.id)?.maxAttempts).toBeGreaterThanOrEqual(2);
    // 한도에 닿은 작업은 되살리지 않는다(실행기가 실패로 끝낸다)
    expect(getJob(old.id)?.status).toBe("processing");
  });

  it("브라우저 작업과 하트비트가 살아 있는 작업은 건드리지 않는다", () => {
    const { project, media } = seedProject();
    const browser = enqueueJob({ type: "transcribe", projectId: project.id, mediaId: media.id, provider: "browser", startProcessing: true });
    getSqlite().prepare("UPDATE jobs SET attempts = ?, heartbeat_at = 1 WHERE id = ?").run(JOB_REVIVE_ATTEMPT_LIMIT, browser.id);
    const live = enqueueJob({ type: "transcribe", projectId: project.id, mediaId: media.id, provider: "demo" });
    claimNextJob("transcribe");
    getSqlite().prepare("UPDATE jobs SET attempts = ?, heartbeat_at = ? WHERE id = ?").run(JOB_REVIVE_ATTEMPT_LIMIT, Date.now(), live.id);

    const exhausted = takeExhaustedStaleServerJobs(Date.now() - 20_000).map((j) => j.id);
    expect(exhausted).not.toContain(browser.id);
    expect(exhausted).not.toContain(live.id);
  });
});

describe.skipIf(!process.env.STUDIO_PG_URL)("되살리기 한도 — Postgres", () => {
  it("Postgres 에서도 한도 아래만 되살리고 한도에 닿은 작업을 꺼낸다", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-pg-jobs-"));
    process.env.DATABASE_URL = process.env.STUDIO_PG_URL;
    process.env.DATA_DIR = dir;
    const { resetConfigForTests } = await import("@/lib/server/config");
    resetConfigForTests();
    const { closeDbForTests } = await import("@/lib/db/client");
    closeDbForTests();
    try {
      const { project, media } = seedProject();
      const young = enqueueJob({ type: "transcribe", projectId: project.id, mediaId: media.id, provider: "demo", maxAttempts: 2 });
      const old = enqueueJob({ type: "transcribe", projectId: project.id, mediaId: media.id, provider: "demo", maxAttempts: 2 });
      claimNextJob("transcribe");
      claimNextJob("transcribe");
      getSqlite().prepare("UPDATE jobs SET attempts = ?, heartbeat_at = 1 WHERE id = ?").run(1, young.id);
      getSqlite().prepare("UPDATE jobs SET attempts = ?, heartbeat_at = 1 WHERE id = ?").run(JOB_REVIVE_ATTEMPT_LIMIT, old.id);
      const exhausted = takeExhaustedStaleServerJobs(Date.now() - 20_000).map((j) => j.id);
      expect(exhausted).toContain(old.id);
      expect(exhausted).not.toContain(young.id);
      reclaimStaleServerJobs(Date.now() - 20_000);
      expect(getJob(young.id)?.status).toBe("queued");
      expect(getJob(old.id)?.status).toBe("processing");
    } finally {
      closeDbForTests();
      delete process.env.DATABASE_URL;
      resetConfigForTests();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
