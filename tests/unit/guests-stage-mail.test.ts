import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => undefined }));

import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { aiDrafts, events } from "@/lib/db/schema";
import { addGuestToProject, createDirectGuest, getGuest, updateGuest } from "@/lib/guests/repo";
import { advanceGuestStage } from "@/lib/guests/auto-stage";
import { lastConfirmationMail, sendConfirmationMail } from "@/lib/guests/send-mail";
import { createInvite, finishRun, joinInvite, openAnswer, saveSession } from "@/lib/interview/repo";
import { continueInterviewPipeline } from "@/lib/interview/pipeline";
import { saveReviewBundle, saveReviewItem } from "@/lib/review";
import { sendExports } from "@/lib/mail/service";
import { getTranscriptDTO } from "@/lib/transcripts/repo";
import { newId } from "@/lib/server/ids";
import type { DraftContent, DraftSection } from "@/lib/types";
import { GET as lastRoute, POST as sendRoute } from "@/app/api/projects/[projectId]/guest/confirm-mail/route";
import { POST as connectRoute, DELETE as disconnectRoute } from "@/app/api/settings/mail/route";
import { startMockSmtp, type MockSmtp } from "../mocks/smtp";
import { SAMPLE_SEGMENTS, seedProject } from "./helpers";

const OWNER = "owner@naver.com";
const APP_PASSWORD = "abcdefghijklmnop";
const req = (method: string, body?: unknown) =>
  new Request("http://127.0.0.1:3000/api/test", { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const p = (projectId: string) => ({ params: Promise.resolve({ projectId }) });

let smtp: MockSmtp;

beforeAll(async () => {
  smtp = await startMockSmtp({ users: { [OWNER]: APP_PASSWORD } });
  process.env.STUDIO_ENABLE_TEST_ROUTES = "1";
  process.env.STUDIO_MAIL_TEST_SMTP = `127.0.0.1:${smtp.port}`;
  process.env.MAIL_SECRET_KEY = "unit-test-mail-secret-key-0123456789";
});

afterAll(async () => {
  await disconnectRoute(req("DELETE"), {});
  await smtp.close();
  delete process.env.STUDIO_MAIL_TEST_SMTP;
  delete process.env.MAIL_SECRET_KEY;
});

beforeEach(() => smtp.reset());

async function connectMail() {
  const res = await connectRoute(req("POST", { provider: "naver", username: OWNER, password: APP_PASSWORD, fromName: "스튜디오1216" }), {});
  expect(res.status, await res.clone().text()).toBe(200);
  await smtp.waitFor(1); // 연결 시험 메일
  smtp.reset();
}

function direct(name: string, email = "") {
  return createDirectGuest({ name, contact: "", email, topic: "동네 빵집 3년", story: "", channelId: "ch_seedhagojob", consentPersonal: true, consentRecording: true });
}

function stageEvents(projectId: string) {
  return getDb()
    .select()
    .from(events)
    .where(and(eq(events.projectId, projectId), eq(events.type, "guest.stage")))
    .orderBy(desc(events.createdAt))
    .all();
}

/** 질문 1개짜리 화상 답변 + 참여 하나 */
function startRun(projectId: string) {
  const session = saveSession(projectId, { title: "사전 인터뷰", intro: "", followupEnabled: false, followupMax: 0, questions: [{ prompt: "가게를 연 계기는요?", limitSec: 60 }] });
  const invite = createInvite(session.id, { days: 1, once: false });
  const { run } = joinInvite(invite.token, "김하늘", true);
  return { token: invite.token, run };
}

function seedApprovedDraft(projectId: string, mediaId: string, section: DraftSection = "summary") {
  const t = getTranscriptDTO(mediaId)!;
  const content: DraftContent = {
    summary: { headline: "빵집 3년", overview: "회사를 그만두고 빵집을 열었다.", keyPoints: [{ id: "kp1", text: "퇴사", refs: [{ mediaId, segmentId: t.segments[1]!.id, startMs: 4200, endMs: 11800 }] }], topics: ["창업"] },
    keyQuotes: [],
    questionnaire: [],
  };
  const now = Date.now();
  const review = { summary: { reviewed: false, reviewedAt: null }, keyQuotes: { reviewed: false, reviewedAt: null }, questionnaire: { reviewed: false, reviewedAt: null }, [section]: { reviewed: true, reviewedAt: now } };
  getDb()
    .insert(aiDrafts)
    .values({ id: newId("df"), projectId, status: "ready", content, generatedContent: content, review, sources: [{ mediaId, transcriptId: t.id, version: t.version }], provider: "anthropic", model: "claude-opus-5-5", isDemo: false, version: 1, generatedAt: now, createdAt: now, updatedAt: now })
    .run();
}

describe("출연자 단계 자동 전환 — 앞으로만", () => {
  it("화상 답변을 마치면 사전 인터뷰 → 원고·촬영, 활동 기록에 '자동'과 근거", () => {
    const { projectId } = direct("마치기");
    expect(getGuest(projectId)!.stage).toBe("pre_interview");
    const { token, run } = startRun(projectId);
    finishRun(token, run.id);
    expect(getGuest(projectId)!.stage).toBe("script_shoot");
    const [ev] = stageEvents(projectId);
    expect(ev!.message).toBe("출연자 단계를 '원고·촬영'(으)로 자동으로 바꿨어요 · 화상 답변(사전 인터뷰)을 마쳤어요");
    expect(ev!.data).toMatchObject({ from: "pre_interview", to: "script_shoot", auto: true });
  });

  it("답변 받아쓰기가 끝나면(continueInterviewPipeline) 원고·촬영 — 손으로 되돌린 뒤 새 근거가 오면 다시 앞으로", async () => {
    const { projectId } = direct("받아쓰기");
    const { token, run } = startRun(projectId);
    const opened = openAnswer({ token, runId: run.id, prompt: "가게를 연 계기는요?", limitSec: 60, kind: "script", questionId: null, attempt: 1, sizeBytes: 100 });
    await continueInterviewPipeline(opened.mediaId);
    expect(getGuest(projectId)!.stage).toBe("script_shoot");
    // 담당자가 손으로 되돌림 → 같은 근거가 다시 오면(다시 받아쓰기 등) 앞으로 간다
    updateGuest(projectId, { stage: "pre_interview" });
    await continueInterviewPipeline(opened.mediaId);
    expect(getGuest(projectId)!.stage).toBe("script_shoot");
  });

  it("손으로 고른 뒤 단계(완료)는 앞 단계 근거가 와도 되돌리지 않는다", () => {
    const { projectId } = direct("손으로 완료");
    updateGuest(projectId, { stage: "done" });
    const { token, run } = startRun(projectId);
    finishRun(token, run.id);
    expect(getGuest(projectId)!.stage).toBe("done");
    expect(stageEvents(projectId)).toHaveLength(0);
    expect(advanceGuestStage(projectId, "script_shoot", "시험")).toBe(false);
    expect(advanceGuestStage(projectId, "done", "시험")).toBe(false);
  });

  it("출연자 정보가 없는 인터뷰는 그대로, 바꿀 수 없으면 false", () => {
    const { project } = seedProject({ title: "출연자 없음" });
    expect(advanceGuestStage(project.id, "done", "시험")).toBe(false);
    expect(stageEvents(project.id)).toHaveLength(0);
  });

  it("검수 전체 묶음을 저장하면 완료", async () => {
    const { project, media } = seedProject({ title: "묶음 저장", segments: SAMPLE_SEGMENTS });
    addGuestToProject(project.id, { name: "묶음" });
    seedApprovedDraft(project.id, media.id);
    await saveReviewBundle(project.id);
    expect(getGuest(project.id)!.stage).toBe("done");
    expect(stageEvents(project.id)[0]!.message).toContain("검수·내보내기 전체 묶음을 저장했어요");
  });

  it("검수에서 승인한 결과를 메일로 보내면 완료, 검수 밖 파일만 보내면 그대로", async () => {
    await connectMail();
    const { project, media } = seedProject({ title: "승인 메일", segments: SAMPLE_SEGMENTS });
    addGuestToProject(project.id, { name: "승인" });
    seedApprovedDraft(project.id, media.id);
    const { createExport } = await import("@/lib/exports/service");
    const plain = await createExport({ projectId: project.id, scope: "transcript", format: "txt", mediaId: media.id, options: {} });
    await sendExports({ projectId: project.id, exportIds: [plain.id], to: ["client@example.com"], origin: "http://127.0.0.1:3000" });
    await smtp.waitFor(1);
    expect(getGuest(project.id)!.stage).toBe("pre_interview");
    smtp.reset();
    const approved = await saveReviewItem(project.id, "drafts.summary");
    await sendExports({ projectId: project.id, exportIds: [approved.id], to: ["client@example.com"], origin: "http://127.0.0.1:3000" });
    await smtp.waitFor(1);
    expect(getGuest(project.id)!.stage).toBe("done");
    expect(stageEvents(project.id)[0]!.message).toContain("검수에서 승인한 결과를 메일로 보냈어요");
  });
});

describe("출연 확정 안내 메일 보내기", () => {
  it("연결 전이면 409 MAIL_NOT_CONNECTED 이고 아무것도 보내지 않는다", async () => {
    await disconnectRoute(req("DELETE"), {});
    const { projectId } = direct("연결 전", "sky@example.com");
    const res = await sendRoute(req("POST"), p(projectId));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("MAIL_NOT_CONNECTED");
    expect(smtp.messages).toHaveLength(0);
    expect(lastConfirmationMail(projectId)).toBeNull();
  });

  it("출연자 이메일이 없으면 400 GUEST_NO_EMAIL", async () => {
    await connectMail();
    const { projectId } = direct("이메일 없음");
    await expect(sendConfirmationMail(projectId)).rejects.toMatchObject({ code: "GUEST_NO_EMAIL" });
    expect(smtp.messages).toHaveLength(0);
  });

  it("초안과 같은 제목·본문을 출연자 이메일로 보내고, 활동 기록에는 가린 주소·시각을 남긴다", async () => {
    await connectMail();
    const { projectId } = direct("김하늘", "sky@example.com");
    const res = await sendRoute(req("POST"), p(projectId));
    expect(res.status).toBe(200);
    const sent = (await res.json()).sent as { sentAt: number; to: string };
    expect(sent.to).toBe("s***@example.com");
    const [mail] = await smtp.waitFor(1);
    expect(mail!.envelope.to).toEqual(["sky@example.com"]);
    expect(mail!.parsed.subject).toBe("[하고잡] 출연 확정 안내드립니다");
    expect(mail!.parsed.text).toContain("김하늘님, 안녕하세요. 하고잡 인터뷰 팀이에요.");
    expect(mail!.parsed.text).toContain("문의: hagojob101@gmail.com");
    expect(mail!.parsed.html).toContain("김하늘님, 안녕하세요.");
    expect(mail!.parsed.from?.value[0]).toMatchObject({ address: OWNER, name: "스튜디오1216" });

    const ev = getDb().select().from(events).where(and(eq(events.projectId, projectId), eq(events.type, "mail.sent"))).all();
    expect(ev).toHaveLength(1);
    expect(ev[0]!.message).toBe("메일을 보냈어요: s***@example.com · 출연 확정 안내");
    expect(JSON.stringify(ev[0]!.data)).not.toContain("sky@example.com");
    expect(ev[0]!.data).toMatchObject({ kind: "guest_confirmation", to: "s***@example.com", recipients: 1 });

    const last = await lastRoute(new Request("http://127.0.0.1:3000/api/test"), p(projectId));
    expect((await last.json()).last).toEqual(sent);
    // 안내 메일은 단계 근거가 아니다
    expect(getGuest(projectId)!.stage).toBe("pre_interview");
  });
});
