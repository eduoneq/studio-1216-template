import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => undefined }));

/**
 * 출연 신청 · 출연 확정 · 성과 기록을 Postgres 에서 왕복한다(drizzle-pg 0000~0007 적용 포함).
 * 로컬 Postgres 가 STUDIO_PG_URL 로 열려 있을 때만 실행한다. `npm test` 는 건너뛴다.
 */
const url = process.env.STUDIO_PG_URL;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-guests-pg-"));

describe.skipIf(!url)("Postgres 출연 신청 왕복", () => {
  afterAll(async () => {
    const { closeDbForTests } = await import("@/lib/db/client");
    closeDbForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("0007 기본 채널 · 출연 확정 트랜잭션 · 횟수 제한 · 성과 기록 upsert", async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_DIR = dir;
    process.env.JOB_WORKER_ENABLED = "false";
    const { resetConfigForTests } = await import("@/lib/server/config");
    resetConfigForTests();
    const { closeDbForTests, getSqlite } = await import("@/lib/db/client");
    closeDbForTests();
    getSqlite().exec("TRUNCATE projects, pre_interview_requests, apply_rate_limits, metric_baselines CASCADE");

    const applied = getSqlite().prepare("SELECT id FROM schema_migrations ORDER BY id").all() as Array<{ id: string }>;
    expect(applied.map((r) => r.id)).toContain("0007_guests");

    const { listChannels } = await import("@/lib/channels/repo");
    expect(listChannels().map((c) => [c.slug, c.email, c.isDefault])).toEqual([
      ["hagojob", "hagojob101@gmail.com", true],
      ["booktalk", "", false],
      ["woorijip", "", false],
    ]);

    const { createPreInterviewRequest, listPreInterviewRequests } = await import("@/lib/pre/repo");
    const { confirmPreRequest, getGuest, getGuestSummary, setProjectMetric, getProjectMetrics, updateGuest } = await import("@/lib/guests/repo");
    const req = createPreInterviewRequest(
      {
        name: "김하늘",
        contact: "010-1234-5678",
        email: "sky@example.com",
        topic: "퇴사 후 동네 빵집을 연 3년",
        story: "회사를 그만두고 빵집을 열기까지의 이야기를 하고 싶어요.",
        links: "instagram.com/skybakery\nskybakery.kr",
        consentPersonal: true,
        consentVoice: true,
      },
      "apply",
    );
    expect(req.links).toEqual(["https://instagram.com/skybakery", "https://skybakery.kr/"]);

    // 없는 채널이면 아무것도 만들지 않는다(트랜잭션 되돌림)
    expect(() => confirmPreRequest(req.id, { channelId: "ch_nothere00" })).toThrow();
    const { projects } = await import("@/lib/db/schema");
    const { getDb } = await import("@/lib/db/client");
    expect(getDb().select().from(projects).all()).toHaveLength(0);

    const result = confirmPreRequest(req.id, { channelId: "ch_seedhagojob" });
    const guest = getGuest(result.projectId)!;
    expect(guest).toMatchObject({ name: "김하늘", email: "sky@example.com", channelId: "ch_seedhagojob", consentBy: "applicant", stage: "pre_interview" });
    expect(typeof guest.consentPersonalAt).toBe("number");
    expect(listPreInterviewRequests().find((r) => r.id === req.id)?.status).toBe("confirmed");
    // 단계 자동 전환 — 앞으로만(조건부 UPDATE 의 변경 수를 Postgres 에서도 읽는다)
    const { advanceGuestStage } = await import("@/lib/guests/auto-stage");
    expect(advanceGuestStage(result.projectId, "script_shoot", "시험")).toBe(true);
    expect(advanceGuestStage(result.projectId, "pre_interview", "시험")).toBe(false);
    expect(advanceGuestStage(result.projectId, "script_shoot", "시험")).toBe(false);
    expect(getGuest(result.projectId)?.stage).toBe("script_shoot");
    // 보낸 기록 — 활동 기록(JSON data)에서 읽는다
    const { logEvent } = await import("@/lib/server/events");
    const { lastConfirmationMail } = await import("@/lib/guests/send-mail");
    expect(lastConfirmationMail(result.projectId)).toBeNull();
    logEvent({ projectId: result.projectId, type: "mail.sent", level: "success", message: "메일을 보냈어요: s***@example.com · 출연 확정 안내", data: { kind: "guest_confirmation", recipients: 1, to: "s***@example.com", sentAt: 1795000000123 } });
    expect(lastConfirmationMail(result.projectId)).toEqual({ sentAt: 1795000000123, to: "s***@example.com" });
    updateGuest(result.projectId, { stage: "script_shoot", links: "skybakery.kr" });
    expect(getGuest(result.projectId)?.links).toEqual(["https://skybakery.kr/"]);

    // project_metrics (project_id, kind) upsert · 지우기
    setProjectMetric(result.projectId, "research", 300);
    setProjectMetric(result.projectId, "research", 320);
    setProjectMetric(result.projectId, "pre_interview", 30);
    setProjectMetric(result.projectId, "edit", 50);
    setProjectMetric(result.projectId, "edit", null);
    expect(getProjectMetrics(result.projectId)).toMatchObject({ research: { minutes: 320 }, pre_interview: { minutes: 30 }, edit: null });
    const summary = getGuestSummary();
    expect(summary.progress).toMatchObject({ review: 0, preInterview: 0, scriptShoot: 1, done: 0 });
    expect(summary.metrics.research).toMatchObject({ count: 1, avgMinutes: 320, baselineMinutes: 1200, reductionPct: 73 });

    // apply_rate_limits ON CONFLICT DO UPDATE ... RETURNING
    const { hitApplyLimit, APPLY_LIMIT_PER_CLIENT } = await import("@/lib/pre/public-apply");
    const now = Date.UTC(2026, 11, 23, 3, 10);
    for (let i = 0; i < APPLY_LIMIT_PER_CLIENT; i++) expect(hitApplyLimit("ip:203.0.113.9", now).allowed).toBe(true);
    expect(hitApplyLimit("ip:203.0.113.9", now)).toMatchObject({ allowed: false, scope: "client" });
    expect(hitApplyLimit("ip:203.0.113.10", now).allowed).toBe(true);
    // 다음 시간 창이 되면 지난 기록은 지워지고 다시 받는다
    expect(hitApplyLimit("ip:203.0.113.9", now + 60 * 60 * 1000).allowed).toBe(true);
    const rows = getSqlite().prepare("SELECT count(*)::int AS n FROM apply_rate_limits WHERE expires_at <= ?").get(now + 60 * 60 * 1000) as { n: number };
    expect(rows.n).toBe(0);
  });
});
