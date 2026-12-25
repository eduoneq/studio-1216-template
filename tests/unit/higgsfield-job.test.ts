import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// 라우트의 apiRoute() 는 요청 범위에서만 동작하는 connection() 을 부른다 — 단위 테스트에서는 바로 통과시킨다
vi.mock("next/server", () => ({ connection: async () => undefined }));

import { DELETE as deleteProjectRoute } from "@/app/api/projects/[projectId]/route";
import { DELETE as deleteVisualRoute } from "@/app/api/visuals/[visualId]/route";
import { getDb, getSqlite } from "@/lib/db/client";
import { aiDrafts, jobs, visuals } from "@/lib/db/schema";
import { claimNextJob, completeJob, failJob, getJob, latestJobFor, markJobCanceled, requeueJob, setJobExternalId, updateJobProgress } from "@/lib/jobs/queue";
import type { JobContext } from "@/lib/jobs/types";
import { requeueStage, tick } from "@/lib/jobs/worker";
import { getHiggsfieldClient } from "@/lib/higgsfield/client";
import { getVisual, toVisualDTO, updateVisual } from "@/lib/higgsfield/repo";
import { createVisual, deleteVisual, estimateVisual, suggestVisual } from "@/lib/higgsfield/service";
import { IMAGE_MAX_WAIT_MS, IMAGE_TIMEOUT_MS, STILL_PROCESSING_RETRY_MS, visualHandler } from "@/lib/higgsfield/visual-job";
import { getProject, updateProject } from "@/lib/projects/repo";
import { resetConfigForTests } from "@/lib/server/config";
import { AppError, describeError } from "@/lib/server/errors";
import { newId } from "@/lib/server/ids";
import { resolveDataPath } from "@/lib/server/storage";
import { writeTranscriptFromStt } from "@/lib/transcripts/repo";
import type { DraftContent, SourceRef } from "@/lib/types";
import { eq } from "drizzle-orm";
import { handleHiggsfield, type MockLogEntry } from "../mocks/higgsfield";
import { mockState, readBody } from "../mocks/shared";
import { SAMPLE_SEGMENTS, seedProject } from "./helpers";

/**
 * Higgsfield 작업 흐름 — tests/mocks/higgsfield.ts 를 실제 HTTP 서버로 띄워(E2E 와 같은 목) 처리기를 직접 돌린다.
 */

let server: http.Server;
let port = 0;

beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const [, service, ...rest] = url.pathname.split("/");
    if (service !== "higgsfield") {
      res.writeHead(404);
      res.end();
      return;
    }
    await handleHiggsfield({ method: req.method ?? "GET", path: "/" + rest.join("/"), url, headers: req.headers, body: await readBody(req), port }, res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  port = (server.address() as AddressInfo).port;
  process.env.HIGGSFIELD_API_KEY_ID = "test-key-id";
  process.env.HIGGSFIELD_API_KEY_SECRET = "test-key-secret";
  process.env.HIGGSFIELD_BASE_URL = `http://127.0.0.1:${port}/higgsfield`;
  process.env.HIGGSFIELD_POLL_INITIAL_MS = "15";
  process.env.HIGGSFIELD_POLL_MAX_MS = "30";
  resetConfigForTests();
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  for (const k of ["HIGGSFIELD_API_KEY_ID", "HIGGSFIELD_API_KEY_SECRET", "HIGGSFIELD_BASE_URL", "HIGGSFIELD_POLL_INITIAL_MS", "HIGGSFIELD_POLL_MAX_MS"]) delete process.env[k];
  resetConfigForTests();
});

beforeEach(() => {
  for (const k of Object.keys(mockState)) delete mockState[k];
  // 테스트마다 대기열을 비운다 (claimNextJob 은 가장 오래된 작업을 집는다)
  getSqlite().prepare(`UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')`).run();
});

// 시계를 앞당기는 테스트(제한 시간)를 위해 — 항상 원래대로 돌린다
const realNow = Date.now;
let clockOffset = 0;
afterEach(() => {
  Date.now = realNow;
  clockOffset = 0;
});
function useFakeClock() {
  clockOffset = 0;
  Date.now = () => realNow() + clockOffset;
}

function setMode(mode: string, extra: Record<string, unknown> = {}) {
  mockState.higgsfield = { service: "higgsfield", mode, ...extra };
}

function mockLog(): MockLogEntry[] {
  return ((mockState["higgsfield:store"] as unknown as { log?: MockLogEntry[] } | undefined)?.log ?? []).slice();
}

interface MockGenerationView {
  id: string;
  polls: number;
  canceled: boolean;
}
function generation(requestId: string): MockGenerationView | undefined {
  return (mockState["higgsfield:store"] as unknown as { generations?: Record<string, MockGenerationView> } | undefined)?.generations?.[requestId];
}

const submissions = (endpoint?: string) =>
  mockLog().filter((e) => e.method === "POST" && !e.path.startsWith("/estimate/") && !e.path.startsWith("/files/") && !e.path.startsWith("/requests/") && (!endpoint || e.path === `/${endpoint}`));
const statusPolls = (requestId: string) => mockLog().filter((e) => e.method === "GET" && e.path === `/requests/${requestId}/status`);
const cancelCalls = (requestId?: string) => mockLog().filter((e) => e.method === "POST" && (requestId ? e.path === `/requests/${requestId}/cancel` : e.path.endsWith("/cancel")));

/** 조건이 맞을 때까지 기다린다 (실제 시간 — Date.now 를 바꾸는 테스트와 무관) */
async function waitUntil(cond: () => boolean, what: string, timeoutMs = 10_000): Promise<void> {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > timeoutMs) throw new Error(`timeout: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** 작업 실행기(worker.ts)의 실행 중 작업 수 */
function activeWorkerJobs(): number {
  return (globalThis as unknown as { __studioWorker?: { active: Map<string, unknown> } }).__studioWorker?.active.size ?? 0;
}

/**
 * processNext 를 돌리면서, 이 요청의 상태 조회가 minPolls 번 이상 응답된 뒤 시계를 jumpMs 만큼 앞당긴다
 * (실제로 몇 분을 기다리지 않고 확인 구간·최대 대기 시간을 넘긴다)
 */
async function processNextWithClockJump(jumpMs: number, minPolls = 1) {
  // 목이 응답을 보낸 상태 조회 수 — 응답을 받은 뒤에야 처리기가 다음 반복에서 제한 시간을 확인하므로 마지막 상태가 기록된다
  const answered = () => mockLog().filter((e) => e.path.endsWith("/status") && e.status === 200).length;
  const before = answered();
  const p = processNext();
  let settled = false;
  p.then(
    () => (settled = true),
    () => (settled = true),
  );
  await waitUntil(() => settled || answered() >= before + minPolls, "status poll before clock jump");
  clockOffset += jumpMs;
  return p;
}

const req = (method = "DELETE") => new Request("http://127.0.0.1/api/test", { method });
const routeParams = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });

/** worker.ts 의 runJob 과 같은 규칙으로 다음 visual 작업을 처리한다 */
async function processNext(opts: { controller?: AbortController } = {}) {
  const job = claimNextJob("visual", Date.now() + 10 * 60_000);
  if (!job) throw new Error("no queued visual job");
  const controller = opts.controller ?? new AbortController();
  const ctx: JobContext = {
    job,
    signal: controller.signal,
    progress: (v, stage) => updateJobProgress(job.id, v, stage, true),
    setExternalId: (id) => setJobExternalId(job.id, id),
  };
  try {
    const result = await visualHandler.run(ctx);
    completeJob(job.id, result ?? undefined);
    return { outcome: "completed" as const, jobId: job.id };
  } catch (err) {
    if (controller.signal.aborted) {
      markJobCanceled(job.id);
      await visualHandler.onCancel?.(getJob(job.id)!);
      return { outcome: "canceled" as const, jobId: job.id };
    }
    const d = describeError(err);
    const latest = getJob(job.id)!;
    if (d.retryable && latest.attempts < latest.maxAttempts) {
      requeueJob(job.id, Date.now() + (d.retryAfterMs ?? 0), requeueStage(d, latest));
      return { outcome: "retry" as const, jobId: job.id, error: d };
    }
    failJob(job.id, d);
    await visualHandler.onFail?.(getJob(job.id)!, d);
    return { outcome: "failed" as const, jobId: job.id, error: d };
  }
}

const COVER_PROMPT = "Editorial cover artwork, a matte cobalt ring. minimal 3D studio render, no text.";

function seedDraft(projectId: string, opts: { isDemo?: boolean; sources?: Array<SourceRef & { isDemo?: boolean }> } = {}): DraftContent {
  const content: DraftContent = {
    summary: { headline: "지역 공방의 판로를 연 플랫폼 창업기", overview: "개요", keyPoints: [], topics: ["해외 진출", "인재 채용"] },
    keyQuotes: [
      { id: "kq_1", quote: "자금보다 사람을 구하는 게 더 어려웠어요.", speaker: "김대표", context: "초기 어려움", refs: [] },
      { id: "kq_2", quote: "해외 판매를 시작하는 것입니다.", speaker: "김대표", context: "3년 목표", refs: [] },
    ],
    questionnaire: [],
  };
  const now = Date.now();
  getDb()
    .insert(aiDrafts)
    .values({
      id: newId("df"),
      projectId,
      status: "ready",
      content,
      generatedContent: content,
      review: { summary: { reviewed: false, reviewedAt: null }, keyQuotes: { reviewed: false, reviewedAt: null }, questionnaire: { reviewed: false, reviewedAt: null } },
      sources: opts.sources ?? [],
      provider: "seed",
      model: null,
      isDemo: opts.isDemo ?? false,
      version: 1,
      generatedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return content;
}

async function completedCover(projectId: string) {
  const v = createVisual(projectId, { kind: "cover", prompt: COVER_PROMPT });
  const r = await processNext();
  expect(r.outcome).toBe("completed");
  return getVisual(v.id)!;
}

describe("Higgsfield 작업 흐름 (목 서버)", () => {
  it("커버: 제출 → 폴링 → 결과를 이 서버에 저장 → ffprobe 로 크기", async () => {
    const { project } = seedProject();
    const v = createVisual(project.id, { kind: "cover", prompt: COVER_PROMPT });
    expect(v.status).toBe("queued");
    const job = latestJobFor({ type: "visual", targetId: v.id })!;
    expect(job.maxAttempts).toBe(3);

    expect((await processNext()).outcome).toBe("completed");
    const done = getVisual(v.id)!;
    expect(done.status).toBe("completed");
    expect(done.outputPath).toBe(`visuals/${project.id}/${v.id}.webp`);
    expect(fs.existsSync(resolveDataPath(done.outputPath!))).toBe(true);
    expect(done.outputMime).toBe("image/webp");
    expect([done.width, done.height]).toEqual([720, 403]);
    expect(done.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(done.costEstimateUsd).toBe("0.040");
    expect(getJob(job.id)!.externalId).toBe(done.requestId);

    const dto = toVisualDTO(done);
    expect(dto.outputUrl).toBe(`/api/visuals/${v.id}/file`);
    expect(dto.status).toBe("completed");
    expect(dto.error).toBeNull();

    // 요청 형식: Idempotency-Key = 작업 키, Recraft 브랜드 팔레트, 결과 다운로드에는 인증 없음
    const sub = submissions("recraft/v4.1/text-to-image");
    expect(sub).toHaveLength(1);
    expect(sub[0]!.authorization).toBe("Key test-key-id:test-key-secret");
    expect(sub[0]!.idempotencyKey).toBe(job.idempotencyKey);
    expect(sub[0]!.body).toMatchObject({
      prompt: COVER_PROMPT,
      aspect_ratio: "16:9",
      resolution: "1k",
      colors: [{ rgb: [122, 59, 255] }, { rgb: [15, 23, 42] }, { rgb: [245, 245, 245] }],
      background_color: { rgb: [245, 245, 245] },
    });
    const asset = mockLog().find((e) => e.path.startsWith("/assets/"));
    expect(asset?.hasAuth).toBe(false);
    expect(mockLog().some((e) => e.path === "/estimate/recraft/v4.1/text-to-image")).toBe(true);
  });

  it("재개: 저장된 request_id 가 있으면 다시 제출하지 않는다 (서버 재시작 후)", async () => {
    const { project } = seedProject();
    const v = createVisual(project.id, { kind: "cover", prompt: COVER_PROMPT });
    const job = latestJobFor({ type: "visual", targetId: v.id })!;
    // 재시작 전에 이미 제출된 상황
    const sub = await getHiggsfieldClient().submit("recraft/v4.1/text-to-image", { prompt: COVER_PROMPT, resolution: "1k", aspect_ratio: "16:9" }, { idempotencyKey: job.idempotencyKey! });
    updateVisual(v.id, { requestId: sub.requestId, status: "processing" });

    expect((await processNext()).outcome).toBe("completed");
    expect(getVisual(v.id)!.status).toBe("completed");
    expect(getVisual(v.id)!.requestId).toBe(sub.requestId);
    expect(submissions()).toHaveLength(1); // 우리가 직접 보낸 1건뿐
  });

  it("nsfw: 재시도 없이 실패, 사유(과금되지 않음)가 비주얼 레코드에 남는다", async () => {
    setMode("nsfw");
    const { project } = seedProject();
    const v = createVisual(project.id, { kind: "cover", prompt: COVER_PROMPT });
    const r = await processNext();
    expect(r.outcome).toBe("failed");
    const row = getVisual(v.id)!;
    expect(row.status).toBe("failed");
    expect(row.errorCode).toBe("HF_NSFW");
    expect(row.errorMessage).toContain("콘텐츠 정책에 걸려 만들지 못했어요(과금되지 않음)");
    const dto = toVisualDTO(row);
    expect(dto.status).toBe("failed");
    expect(dto.error?.code).toBe("HF_NSFW");
    expect(dto.error?.detail).toContain("request_id");
    expect(dto.outputUrl).toBeNull();
  });

  it("대기열 가득 참(429): 같은 Idempotency-Key·같은 본문으로 재시도해 한 번만 생성", async () => {
    setMode("queue_full_once");
    const { project } = seedProject();
    const v = createVisual(project.id, { kind: "cover", prompt: COVER_PROMPT });
    const first = await processNext();
    expect(first.outcome).toBe("retry");
    expect(first.error?.code).toBe("HF_QUEUE_FULL");
    expect(first.error?.retryAfterMs).toBe(1000);
    // 재시도 대기 중에는 작업 상태(대기 중)를 보여 준다
    expect(toVisualDTO(getVisual(v.id)!).status).toBe("queued");

    expect((await processNext()).outcome).toBe("completed");
    const subs = submissions("recraft/v4.1/text-to-image");
    expect(subs).toHaveLength(2);
    expect(subs[0]!.idempotencyKey).toBe(subs[1]!.idempotencyKey);
    expect(JSON.stringify(subs[0]!.body)).toBe(JSON.stringify(subs[1]!.body));
    expect(subs.map((s) => s.status)).toEqual([429, 200]);
    expect(getVisual(v.id)!.status).toBe("completed");
  });

  it("인증 실패(401): HF_AUTH 사유를 남긴다", async () => {
    setMode("auth_error");
    const { project } = seedProject();
    const v = createVisual(project.id, { kind: "cover", prompt: COVER_PROMPT });
    expect((await processNext()).outcome).toBe("failed");
    expect(getVisual(v.id)!.errorCode).toBe("HF_AUTH");
    expect(toVisualDTO(getVisual(v.id)!).error?.detail).toContain("Invalid credentials");
  });

  it("모션: 원본 이미지를 사전 서명 URL 로 올리고(인증 없음) image_url 로 Seedance 에 보낸다", async () => {
    const { project } = seedProject();
    const cover = await completedCover(project.id);
    const m = createVisual(project.id, { kind: "motion", prompt: "slow cinematic push-in, subtle object motion, seamless loop", sourceVisualId: cover.id, durationSec: 5 });
    expect(m.model).toBe("bytedance/seedance-2.0/image-to-video");
    expect((await processNext()).outcome).toBe("completed");

    const done = getVisual(m.id)!;
    expect(done.status).toBe("completed");
    expect(done.outputMime).toBe("video/mp4");
    expect(done.outputPath).toBe(`visuals/${project.id}/${m.id}.mp4`);
    expect(done.width).toBe(960);
    expect(done.durationMs).toBeGreaterThan(4500);

    const log = mockLog();
    const put = log.find((e) => e.method === "PUT" && e.path.startsWith("/uploads/"));
    expect(put?.hasAuth).toBe(false);
    expect(put?.contentType).toBe("image/webp");
    expect(put?.status).toBe(200);
    const sub = submissions("bytedance/seedance-2.0/image-to-video")[0]!;
    expect(sub.body).toMatchObject({ duration: 5, resolution: "720p", generate_audio: false });
    expect(String((sub.body as { image_url: string }).image_url)).toMatch(/\/higgsfield\/assets\/uploads\//);
    // 업로드한 공개 URL 은 원본 비주얼에 잠시 보관해 재사용한다
    expect((getVisual(cover.id)!.params as { hfUpload?: { url: string } }).hfUpload?.url).toBe((sub.body as { image_url: string }).image_url);
  });

  it("취소: 폴링 중 취소 신호 → canceled, 사유 기록", async () => {
    setMode("ok", { pollsToComplete: 100_000 });
    const { project } = seedProject();
    const v = createVisual(project.id, { kind: "cover", prompt: COVER_PROMPT });
    const controller = new AbortController();
    const p = processNext({ controller });
    for (let i = 0; i < 200 && !getVisual(v.id)?.requestId; i++) await new Promise((r) => setTimeout(r, 10));
    expect(getVisual(v.id)!.requestId).toBeTruthy();
    controller.abort();
    expect((await p).outcome).toBe("canceled");
    const row = getVisual(v.id)!;
    expect(row.status).toBe("canceled");
    expect(row.errorCode).toBe("CANCELED");
    expect(toVisualDTO(row).status).toBe("canceled");
    expect(mockLog().some((e) => e.path.endsWith("/cancel"))).toBe(true);
  });

  it("삭제: 파일·레코드를 지우고, 프로젝트 커버였다면 해제한다", async () => {
    const { project } = seedProject();
    const cover = await completedCover(project.id);
    updateProject(project.id, { coverVisualId: cover.id });
    expect(getProject(project.id)!.coverVisualId).toBe(cover.id);
    const file = resolveDataPath(cover.outputPath!);
    expect(fs.existsSync(file)).toBe(true);

    const r = await deleteVisual(cover.id);
    expect(r.coverCleared).toBe(true);
    expect(getVisual(cover.id)).toBeUndefined();
    expect(fs.existsSync(file)).toBe(false);
    expect(getProject(project.id)!.coverVisualId).toBeNull();
  });

  it("비활성·만료된 API 키(403 + Cache-Control: no-store)는 잔액 부족이 아니라 HF_KEY_DISABLED 사유를 남긴다", async () => {
    setMode("key_disabled");
    const { project } = seedProject();
    const v = createVisual(project.id, { kind: "cover", prompt: COVER_PROMPT });
    expect((await processNext()).outcome).toBe("failed");
    const row = getVisual(v.id)!;
    expect(row.errorCode).toBe("HF_KEY_DISABLED");
    expect(row.errorMessage).toContain("연결 키가 비활성화되었거나 만료됐어요");
    expect(row.errorMessage).not.toContain("크레딧");
    expect(toVisualDTO(row).error?.detail).toContain("API key is disabled");

    // 잔액 부족(403 "Not enough credits")은 그대로 HF_BALANCE
    setMode("balance");
    const b = createVisual(project.id, { kind: "cover", prompt: COVER_PROMPT });
    expect((await processNext()).outcome).toBe("failed");
    expect(getVisual(b.id)!.errorCode).toBe("HF_BALANCE");
  });
});

describe("삭제 중 취소 — 행이 지워져도 Higgsfield 요청을 취소한다 (실제 작업 실행기)", () => {
  /** 실행기(worker.tick)로 작업을 시작하고, Higgsfield 가 접수해 대기열(queued)에 둔 상태까지 기다린다 */
  async function startQueuedGeneration() {
    // 계속 대기열에 머무는 요청 — 이 동안은 Higgsfield 가 취소를 받는다(과금 없음)
    setMode("ok", { queuedPolls: 1_000_000, pollsToComplete: 2_000_000 });
    const { project } = seedProject();
    const v = createVisual(project.id, { kind: "cover", prompt: COVER_PROMPT });
    const job = latestJobFor({ type: "visual", targetId: v.id })!;
    await tick();
    await waitUntil(() => Boolean(getVisual(v.id)?.requestId), "submit");
    const requestId = getVisual(v.id)!.requestId!;
    await waitUntil(() => statusPolls(requestId).some((e) => e.status === 200), "first status poll");
    expect(activeWorkerJobs()).toBe(1);
    return { project, visual: v, job, requestId };
  }

  /** 실행기가 작업을 정리(onCancel)하고, runJob 의 finally 가 예약한 다음 tick 까지 끝날 때까지 */
  async function settle(requestId: string) {
    await waitUntil(() => activeWorkerJobs() === 0 && cancelCalls(requestId).some((e) => e.status !== 0), "worker settled + cancel answered");
    await new Promise((r) => setTimeout(r, 60));
  }

  async function expectPollingStopped(requestId: string) {
    const polls = statusPolls(requestId).length;
    await new Promise((r) => setTimeout(r, 200));
    expect(statusPolls(requestId).length).toBe(polls);
  }

  it("비주얼 삭제(DELETE /api/visuals/:id): 대기 중인 요청을 취소(202)하고 폴링을 멈춘다", async () => {
    const { visual, job, requestId } = await startQueuedGeneration();
    const res = await deleteVisualRoute(req(), routeParams({ visualId: visual.id }));
    expect(res.status).toBe(200);
    expect(getVisual(visual.id)).toBeUndefined();
    await settle(requestId);
    expect(cancelCalls(requestId).map((e) => e.status)).toEqual([202]);
    expect(generation(requestId)?.canceled).toBe(true);
    expect(getJob(job.id)?.status).toBe("canceled");
    await expectPollingStopped(requestId);
  });

  it("프로젝트 삭제(DELETE /api/projects/:id): 작업 행까지 연쇄 삭제돼도 요청을 취소(202)하고 폴링을 멈춘다", async () => {
    const { project, visual, job, requestId } = await startQueuedGeneration();
    const res = await deleteProjectRoute(req(), routeParams({ projectId: project.id }));
    expect(res.status).toBe(200);
    await settle(requestId);
    expect(getProject(project.id)).toBeUndefined();
    expect(getVisual(visual.id)).toBeUndefined();
    expect(getJob(job.id)).toBeUndefined();
    expect(cancelCalls(requestId).map((e) => e.status)).toEqual([202]);
    expect(generation(requestId)?.canceled).toBe(true);
    await expectPollingStopped(requestId);
  });

  it("onCancel: 비주얼·작업 행이 이미 없어도 실행기가 들고 있던 작업 사본의 request_id 로 취소한다", async () => {
    setMode("ok", { queuedPolls: 1_000_000 });
    const { project } = seedProject();
    const v = createVisual(project.id, { kind: "cover", prompt: COVER_PROMPT });
    const job = latestJobFor({ type: "visual", targetId: v.id })!;
    const sub = await getHiggsfieldClient().submit("recraft/v4.1/text-to-image", { prompt: COVER_PROMPT }, { idempotencyKey: job.idempotencyKey! });
    // claim 시점 사본 + 접수 뒤 ctx.setExternalId 로 기록된 request_id (행은 프로젝트 삭제로 사라짐)
    const claimCopy = { ...job, status: "processing" as const, externalId: sub.requestId };
    getDb().delete(visuals).where(eq(visuals.id, v.id)).run();
    getDb().delete(jobs).where(eq(jobs.id, job.id)).run();
    await visualHandler.onCancel!(claimCopy);
    expect(cancelCalls(sub.requestId).map((e) => e.status)).toEqual([202]);
    expect(generation(sub.requestId)?.canceled).toBe(true);
  });
});

describe("제한 시간 — 생성 중인 요청은 버리지 않는다 (Higgsfield 가 끝내면 과금되므로 결과를 받는다)", () => {
  it("확인 구간(이미지 5분)이 끝나도 생성 중이면 실패하지 않고 '아직 생성 중'으로 다시 확인한다 — 시도 횟수를 쓰지 않고, 같은 request_id 의 결과를 받는다", async () => {
    useFakeClock();
    setMode("ok", { pollsToComplete: 1_000_000_000 });
    const { project } = seedProject();
    const v = createVisual(project.id, { kind: "cover", prompt: COVER_PROMPT });
    const job = latestJobFor({ type: "visual", targetId: v.id })!;
    expect(job.maxAttempts).toBe(3);

    // 최대 시도 횟수(3)보다 많이 확인 구간을 넘겨도 실패로 끝나지 않는다
    for (let i = 1; i <= 4; i++) {
      const r = await processNextWithClockJump(IMAGE_TIMEOUT_MS + 1000);
      expect(r.outcome, `attempt ${i}`).toBe("retry");
      expect(r.error).toMatchObject({ code: "HF_STILL_PROCESSING", retryable: true, retryAfterMs: STILL_PROCESSING_RETRY_MS.image });
      expect(r.error?.message).toContain("아직 생성 중");
      const j = getJob(job.id)!;
      // 작업 단계는 '재시도'가 아니라 계속 확인 중이라는 메시지 (시도 횟수 표시 없음)
      expect(j.stage).toBe(r.error!.message);
      expect(requeueStage({ code: "HF_QUEUE_FULL", message: "대기열이 가득 찼어요." }, j)).toMatch(/^재시도를 기다리는 중이에요 \(\d+\/\d+\) — /);
      expect(j.status).toBe("queued");
      expect(j.attempts).toBe(i);
      expect(j.maxAttempts).toBe(3 + i);
      const row = getVisual(v.id)!;
      expect(row.status).toBe("processing");
      expect(row.errorCode).toBeNull();
      expect(toVisualDTO(row).status).toBe("queued");
    }
    const requestId = getVisual(v.id)!.requestId!;
    // 생성 중인 요청은 취소하지 않는다 (Higgsfield 가 거절하며, 결과는 받아야 한다)
    expect(cancelCalls()).toHaveLength(0);
    expect(generation(requestId)?.canceled).toBe(false);

    // Higgsfield 가 끝냄 → 다시 제출하지 않고 같은 request_id 로 결과를 받는다 (생성·과금 1번)
    (mockState.higgsfield as Record<string, unknown>).pollsToComplete = 1;
    expect((await processNext()).outcome).toBe("completed");
    expect(submissions()).toHaveLength(1);
    const done = getVisual(v.id)!;
    expect(done.status).toBe("completed");
    expect(done.requestId).toBe(requestId);
    expect(fs.existsSync(resolveDataPath(done.outputPath!))).toBe(true);
  });

  it("접수 후 최대 대기 시간(이미지 30분)이 지나면 확인을 멈추고 실패로 남긴다 — request_id 와 과금 가능성을 알린다", async () => {
    useFakeClock();
    setMode("ok", { pollsToComplete: 1_000_000_000 });
    const { project } = seedProject();
    const v = createVisual(project.id, { kind: "cover", prompt: COVER_PROMPT });
    expect((await processNextWithClockJump(IMAGE_TIMEOUT_MS + 1000)).outcome).toBe("retry");
    // 서버가 오래 멈췄다 재개된 것처럼 최대 대기 시간을 넘긴다
    const r = await processNextWithClockJump(IMAGE_MAX_WAIT_MS);
    expect(r.outcome).toBe("failed");
    expect(r.error).toMatchObject({ code: "HF_TIMEOUT", retryable: false });
    const row = getVisual(v.id)!;
    expect(row.status).toBe("failed");
    expect(row.errorCode).toBe("HF_TIMEOUT");
    expect(row.errorMessage).toContain(row.requestId!);
    expect(row.errorMessage).toContain("과금될 수 있어요");
    expect(cancelCalls()).toHaveLength(0);
    expect(submissions()).toHaveLength(1);
  });

  it("확인 구간이 끝날 때 아직 대기열이면 취소해(202) 과금 없이 끝낸다", async () => {
    useFakeClock();
    setMode("ok", { queuedPolls: 1_000_000_000 });
    const { project } = seedProject();
    const v = createVisual(project.id, { kind: "cover", prompt: COVER_PROMPT });
    const r = await processNextWithClockJump(IMAGE_TIMEOUT_MS + 1000);
    expect(r.outcome).toBe("failed");
    expect(r.error).toMatchObject({ code: "HF_TIMEOUT", retryable: false });
    expect(r.error?.message).toContain("과금되지 않음");
    const row = getVisual(v.id)!;
    expect(cancelCalls(row.requestId!).map((e) => e.status)).toEqual([202]);
    expect(generation(row.requestId!)?.canceled).toBe(true);
    expect(row.status).toBe("failed");
    expect(row.errorMessage).toContain("요청을 취소했어요");
  });
});

describe("핵심 발언 카드 — 데모 초안의 발언은 '데모'로 표시한다", () => {
  it("데모 AI 초안(ai_drafts.is_demo)의 발언 → 발언 목록·생성 기록에 데모 표시", () => {
    const { project } = seedProject();
    seedDraft(project.id, { isDemo: true });
    expect(suggestVisual(project.id, "quote_card").quotes.map((q) => q.isDemo)).toEqual([true, true]);
    const v = createVisual(project.id, { kind: "quote_card", prompt: "bg", quoteId: "kq_1" });
    expect(v.params).toMatchObject({ quote: { text: "자금보다 사람을 구하는 게 더 어려웠어요.", isDemo: true } });
  });

  it("데모 전사를 근거로 만든 초안 — 기록이 없는 행은 근거 전사본의 현재 is_demo 로 판단한다", () => {
    const { project, media } = seedProject();
    const t = writeTranscriptFromStt({ projectId: project.id, mediaId: media.id, source: "demo", provider: "demo", model: null, language: "ko", isDemo: true, durationMs: media.durationMs, segments: SAMPLE_SEGMENTS });
    seedDraft(project.id, { sources: [{ mediaId: media.id, transcriptId: t.id, version: t.version }] });
    expect(suggestVisual(project.id, "quote_card").quotes.every((q) => q.isDemo)).toBe(true);
    expect(createVisual(project.id, { kind: "quote_card", prompt: "bg", quoteId: "kq_2" }).params).toMatchObject({ quote: { isDemo: true } });
  });

  it("실제 전사·실제 AI 초안은 데모가 아니고, 생성 때 기록한 SourceRef.isDemo 가 있으면 그 값을 따른다", () => {
    const real = seedProject({ segments: SAMPLE_SEGMENTS });
    const src = { mediaId: real.media.id, transcriptId: real.transcript!.id, version: real.transcript!.version };
    seedDraft(real.project.id, { sources: [src] });
    expect(suggestVisual(real.project.id, "quote_card").quotes.some((q) => q.isDemo)).toBe(false);
    expect(createVisual(real.project.id, { kind: "quote_card", prompt: "bg", quoteId: "kq_1" }).params).toMatchObject({ quote: { isDemo: false } });

    // 데모 전사로 만들었다고 기록 → 지금 전사본이 실제여도 데모
    const recordedDemo = seedProject({ segments: SAMPLE_SEGMENTS });
    seedDraft(recordedDemo.project.id, { sources: [{ mediaId: recordedDemo.media.id, transcriptId: recordedDemo.transcript!.id, version: 1, isDemo: true }] });
    expect(suggestVisual(recordedDemo.project.id, "quote_card").quotes.every((q) => q.isDemo)).toBe(true);

    // 실제 전사로 만들었다고 기록 → 나중에 데모로 다시 전사돼도 이 초안은 데모가 아니다
    const recordedReal = seedProject({ segments: SAMPLE_SEGMENTS });
    seedDraft(recordedReal.project.id, { sources: [{ mediaId: recordedReal.media.id, transcriptId: recordedReal.transcript!.id, version: 1, isDemo: false }] });
    writeTranscriptFromStt({ projectId: recordedReal.project.id, mediaId: recordedReal.media.id, source: "demo", provider: "demo", model: null, language: "ko", isDemo: true, durationMs: null, segments: SAMPLE_SEGMENTS });
    expect(suggestVisual(recordedReal.project.id, "quote_card").quotes.some((q) => q.isDemo)).toBe(false);
  });
});

describe("생성 요청 검증", () => {
  function expectAppError(fn: () => unknown, code: string, status?: number) {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).code).toBe(code);
      if (status) expect((e as AppError).status).toBe(status);
      return e as AppError;
    }
    throw new Error(`expected ${code}`);
  }

  it("키가 없으면 409 HF_NOT_CONFIGURED", () => {
    const { project } = seedProject();
    const saved = process.env.HIGGSFIELD_API_KEY_ID;
    delete process.env.HIGGSFIELD_API_KEY_ID;
    resetConfigForTests();
    try {
      expectAppError(() => createVisual(project.id, { kind: "cover", prompt: "x" }), "HF_NOT_CONFIGURED", 409);
    } finally {
      process.env.HIGGSFIELD_API_KEY_ID = saved;
      resetConfigForTests();
    }
  });

  it("종류·모델·화면비·프롬프트 길이", () => {
    const { project } = seedProject();
    expectAppError(() => createVisual(project.id, { kind: "cover", prompt: "x", model: "bytedance/seedance-2.0/image-to-video" }), "VISUAL_BAD_MODEL", 400);
    expectAppError(() => createVisual(project.id, { kind: "cover", prompt: "x", model: "nope/model" }), "VISUAL_BAD_MODEL");
    expectAppError(() => createVisual(project.id, { kind: "cover", prompt: "x", aspectRatio: "7:9" }), "VISUAL_BAD_ASPECT");
    expectAppError(() => createVisual(project.id, { kind: "cover", prompt: "   " }), "VISUAL_PROMPT_REQUIRED");
    expectAppError(() => createVisual(project.id, { kind: "cover", prompt: "a".repeat(801), model: "z-image/turbo" }), "VISUAL_PROMPT_TOO_LONG");
    expectAppError(() => createVisual(project.id, { kind: "cover", prompt: "x", resolution: "4k" }), "VISUAL_BAD_RESOLUTION");
  });

  it("핵심 발언 카드: AI 초안에 있는 발언만, 4:5 를 모델이 지원하는 가장 가까운 비율로", () => {
    const { project } = seedProject();
    expectAppError(() => createVisual(project.id, { kind: "quote_card", prompt: "bg" }), "VISUAL_QUOTE_REQUIRED");
    expectAppError(() => createVisual(project.id, { kind: "quote_card", prompt: "bg", quoteId: "kq_1" }), "VISUAL_QUOTE_NOT_FOUND");
    seedDraft(project.id);
    expectAppError(() => createVisual(project.id, { kind: "quote_card", prompt: "bg", quoteId: "kq_404" }), "VISUAL_QUOTE_NOT_FOUND");
    const v = createVisual(project.id, { kind: "quote_card", prompt: "bg", quoteId: "kq_1", model: "alibaba/qwen-image-3/text-to-image" });
    expect(v.quoteId).toBe("kq_1");
    expect(v.params).toMatchObject({ aspectRatio: "4:5", modelAspectRatio: "7:9", quote: { text: "자금보다 사람을 구하는 게 더 어려웠어요.", speaker: "김대표" } });
  });

  it("모션: 같은 프로젝트의 완성된 이미지만 원본으로", async () => {
    const { project } = seedProject();
    expectAppError(() => createVisual(project.id, { kind: "motion", prompt: "p" }), "VISUAL_SOURCE_REQUIRED");
    const pending = createVisual(project.id, { kind: "cover", prompt: COVER_PROMPT });
    expectAppError(() => createVisual(project.id, { kind: "motion", prompt: "p", sourceVisualId: pending.id }), "VISUAL_SOURCE_INVALID");
    expectAppError(() => createVisual(project.id, { kind: "motion", prompt: "p", sourceVisualId: pending.id, model: "recraft/v4.1/text-to-image" }), "VISUAL_BAD_MODEL");
    await processNext();
    const other = seedProject({ title: "다른 프로젝트" });
    expectAppError(() => createVisual(other.project.id, { kind: "motion", prompt: "p", sourceVisualId: pending.id }), "VISUAL_SOURCE_INVALID");
    expectAppError(() => createVisual(project.id, { kind: "motion", prompt: "p", sourceVisualId: pending.id, durationSec: 7 }), "VISUAL_BAD_DURATION");
    expect(createVisual(project.id, { kind: "motion", prompt: "p", sourceVisualId: pending.id, model: "minimax/hailuo-2.3/standard/image-to-video" }).params).toMatchObject({
      durationSec: 6,
      source: { kind: "cover" },
    });
  });

  it("예상 비용: Higgsfield /estimate 결과 (모션은 원본 업로드 후 계산)", async () => {
    const { project } = seedProject();
    expect(await estimateVisual(project.id, { kind: "cover", prompt: COVER_PROMPT })).toEqual({ usd: "0.040", model: "recraft/v4.1/text-to-image", modelLabel: "Recraft V4.1" });
    // 프로젝트 없이도 계산할 수 있다 (생성하지 않음)
    expect((await estimateVisual(null, { kind: "quote_card", prompt: "bg", model: "z-image/turbo" })).usd).toBe("0.040");
    expect(mockLog().filter((e) => e.path === "/estimate/z-image/turbo")[0]!.body).toMatchObject({ aspect_ratio: "7:9" });
    const cover = await completedCover(project.id);
    expect((await estimateVisual(null, { kind: "motion", prompt: "p", sourceVisualId: cover.id })).usd).toBe("0.040");
    const est = mockLog().filter((e) => e.path === "/estimate/bytedance/seedance-2.0/image-to-video");
    expect((est[0]!.body as { image_url: string }).image_url).toMatch(/\/assets\/uploads\//);
  });

  it("추천: 주제·핵심 발언에서 영어 프롬프트, 카드용 발언 목록", () => {
    const { project } = seedProject({ title: "공방 플랫폼 인터뷰" });
    const before = suggestVisual(project.id, "quote_card");
    expect(before.draftAvailable).toBe(false);
    expect(before.quotes).toEqual([]);
    seedDraft(project.id);
    const cover = suggestVisual(project.id, "cover");
    // 주제(인재 채용)·프로젝트 이름(공방)에서 고른 오브젝트
    expect(cover.suggestion.prompt).toContain("chess pawns");
    expect(cover.suggestion.prompt).toContain("ceramic vase");
    expect(cover.suggestion.aspectRatio).toBe("16:9");
    const card = suggestVisual(project.id, "quote_card", { quoteId: "kq_2" });
    expect(card.quotes.map((q) => q.id)).toEqual(["kq_1", "kq_2"]);
    expect(card.suggestion.aspectRatio).toBe("4:5");
    expect(card.suggestion.prompt).toContain("globe");
    expect(suggestVisual(project.id, "motion").suggestion.prompt.toLowerCase()).toContain("slow cinematic push-in");
  });
});
