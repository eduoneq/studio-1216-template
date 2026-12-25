import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// 라우트의 apiRoute() 는 요청 범위에서만 동작하는 connection() 을 부른다 — 단위 테스트에서는 바로 통과시킨다
vi.mock("next/server", () => ({ connection: async () => undefined }));

import { POST as appendRoute, PUT as importRoute } from "@/app/api/projects/[projectId]/pre-interview/questionnaire/route";
import { POST as mailRoute } from "@/app/api/projects/[projectId]/pre-interview/link/mail/route";
import { getDb } from "@/lib/db/client";
import { events } from "@/lib/db/schema";
import { addGuestToProject, updateGuest } from "@/lib/guests/repo";
import { appendQuestionToQuestionnaire, PRE_BASIS_PREFIX, QUESTIONNAIRE_EMPTY_MESSAGE, QUESTIONNAIRE_UNAPPROVED_MESSAGE } from "@/lib/pre-interview/questionnaire-bridge";
import { addQuestions, createPreLink, setReviewed } from "@/lib/pre-interview/repo";
import { questionKey } from "@/lib/pre-interview/shared";
import { buildSheet } from "@/lib/pre-interview/sheet";
import { createProject } from "@/lib/projects/repo";
import { getResearchApproval, getResearchDTO, saveResearchEdits } from "@/lib/research/repo";
import { emptyContent, newManualQuestion } from "@/lib/research/shared";
import type { PreSheetDTO, ResearchQuestion } from "@/lib/types";
import { eq } from "drizzle-orm";
import { addressesOf, startMockSmtp, type MockSmtp } from "../mocks/smtp";

const url = "http://127.0.0.1:3000/api/test";
const p = (projectId: string) => ({ params: Promise.resolve({ projectId }) });
const req = (method: string, body?: unknown) =>
  new Request(url, { method, headers: { "Content-Type": "application/json", host: "studio.example.com" }, body: body === undefined ? undefined : JSON.stringify(body) });

const ENV_USER = "env-user@example.com";
const ENV_PASS = "env-pass-pre-4321";
const SMTP_ENV = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM"] as const;
let smtp: MockSmtp;

beforeAll(async () => {
  smtp = await startMockSmtp({ users: { [ENV_USER]: ENV_PASS } });
  process.env.STUDIO_ENABLE_TEST_ROUTES = "1";
  process.env.STUDIO_MAIL_TEST_SMTP = `127.0.0.1:${smtp.port}`;
});

afterAll(async () => {
  await smtp.close();
  delete process.env.STUDIO_MAIL_TEST_SMTP;
});

beforeEach(() => smtp.reset());
afterEach(() => {
  for (const k of SMTP_ENV) delete process.env[k];
});

function connectMailByEnv() {
  process.env.SMTP_HOST = "smtp.example.com";
  process.env.SMTP_PORT = "587";
  process.env.SMTP_USER = ENV_USER;
  process.env.SMTP_PASS = ENV_PASS;
  process.env.SMTP_FROM = `스튜디오1216 <${ENV_USER}>`;
}

function q(question: string, extra: Partial<ResearchQuestion> = {}): ResearchQuestion {
  return { ...newManualQuestion("intro"), question, origin: "ai", ...extra };
}

/** 준비 탭 질문지 — 채택 2개 + 채택 안 함 1개, approve 면 질문지 승인 */
function seedQuestionnaire(projectId: string, approve: boolean) {
  const questions = [
    q("처음 가게 문을 연 날을 기억하세요?", { stage: "intro", basis: "2011년 개업", basisKind: "none" }),
    q("가장 힘들었던 해는 언제였나요?", { stage: "crisis" }),
    q("이 질문은 채택하지 않았어요", { stage: "present", adopted: false }),
  ];
  // 처음 저장은 초안만 만든다(준비 탭 규칙) — 승인은 그다음 저장에서
  const draft = saveResearchEdits(projectId, { baseVersion: 0, content: { ...emptyContent(), questions } });
  return approve ? saveResearchEdits(projectId, { baseVersion: draft.version, approval: { questions: true } }) : draft;
}

describe("질문지 가져오기 — 준비 탭 채택한 질문만", () => {
  it("채택한 질문만 단계 순서로 가져오고, 승인 전이면 approved=false·안내 문구, 다시 가져오면 이미 있는 질문은 건너뛴다", async () => {
    const project = createProject({ title: "질문지 가져오기" });
    expect(buildSheet(project.id).questionnaire).toMatchObject({ linked: true, adopted: 0, approved: false, message: QUESTIONNAIRE_EMPTY_MESSAGE, keys: [] });
    const empty = await importRoute(req("PUT"), p(project.id));
    expect(empty.status).toBe(400);
    expect((await empty.json()).error.code).toBe("NO_ADOPTED");

    seedQuestionnaire(project.id, false);
    expect(buildSheet(project.id).questionnaire).toMatchObject({ adopted: 2, approved: false, message: QUESTIONNAIRE_UNAPPROVED_MESSAGE });

    addQuestions(project.id, ["가장 힘들었던 해는 언제였나요"]); // 끝 물음표만 다른 같은 질문
    setReviewed(project.id, true);
    const res = await importRoute(req("PUT"), p(project.id));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sheet: PreSheetDTO; added: number; skipped: number; approved: boolean };
    expect(body).toMatchObject({ added: 1, skipped: 1, approved: false });
    expect(body.sheet.items.map((i) => i.prompt)).toEqual(["가장 힘들었던 해는 언제였나요", "처음 가게 문을 연 날을 기억하세요?"]);
    expect(body.sheet.items.map((i) => i.prompt)).not.toContain("이 질문은 채택하지 않았어요");
    // 질문이 늘었으니 사전 인터뷰 검수는 다시
    expect(body.sheet.session!.reviewedAt).toBeNull();

    const again = (await (await importRoute(req("PUT"), p(project.id))).json()) as { added: number; skipped: number };
    expect(again).toMatchObject({ added: 0, skipped: 2 });

    // 질문지를 승인하면 안내가 사라진다
    const dto = getResearchDTO(project.id)!;
    saveResearchEdits(project.id, { baseVersion: dto.version, approval: { questions: true } });
    expect(buildSheet(project.id).questionnaire).toMatchObject({ approved: true, message: null });
  });
});

describe("질문지에 넣기 — 질문 직접 추가(origin manual) 경로, 질문지 승인이 풀린다", () => {
  it("승인된 질문지 끝에 직접 추가 질문으로 넣고 승인을 풀며, 같은 질문은 다시 넣지 않는다", async () => {
    const project = createProject({ title: "질문지에 넣기" });
    seedQuestionnaire(project.id, true);
    expect(getResearchApproval(project.id)!.questions.approved).toBe(true);
    const before = getResearchDTO(project.id)!;

    const res = await appendRoute(req("POST", { prompt: "  그 버스 창밖 불빛을 지금도   기억하세요?  ", basis: "버스 창밖으로 빵집 불빛이 보였어요." }), p(project.id));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { result: { id: string; added: boolean; approvalReleased: boolean }; sheet: PreSheetDTO };
    expect(body.result).toMatchObject({ added: true, approvalReleased: true });

    const after = getResearchDTO(project.id)!;
    expect(after.version).toBe(before.version + 1);
    expect(after.approval.questions).toBeNull();
    const added = after.content.questions.at(-1)!;
    expect(added).toMatchObject({
      id: body.result.id,
      question: "그 버스 창밖 불빛을 지금도 기억하세요?",
      origin: "manual",
      adopted: true,
      basisKind: "none",
      basis: `${PRE_BASIS_PREFIX}버스 창밖으로 빵집 불빛이 보였어요.`,
    });
    // 앞 질문은 그대로(순서·내용)
    expect(after.content.questions.slice(0, 3)).toEqual(before.content.questions);
    expect(body.sheet.questionnaire.keys).toContain(questionKey("그 버스 창밖 불빛을 지금도 기억하세요"));
    expect(body.sheet.questionnaire).toMatchObject({ adopted: 3, approved: false, message: QUESTIONNAIRE_UNAPPROVED_MESSAGE });

    // 같은 질문(공백·물음표만 다름)은 넣지 않고 200
    const dup = await appendRoute(req("POST", { prompt: "그 버스 창밖 불빛을 지금도 기억하세요", basis: "" }), p(project.id));
    expect(dup.status).toBe(200);
    expect(((await dup.json()) as { result: { added: boolean; id: string } }).result).toEqual({ id: body.result.id, added: false, approvalReleased: false });
    expect(getResearchDTO(project.id)!.content.questions).toHaveLength(4);

    const log = getDb().select().from(events).where(eq(events.projectId, project.id)).all();
    expect(log.some((e) => e.type === "pre_interview.questionnaire" && e.message.includes("질문지 승인 해제"))).toBe(true);
  });

  it("준비 탭에 아직 리서치가 없으면 질문지 초안을 만들어 넣는다(승인은 없음)", () => {
    const project = createProject({ title: "리서치 없음", interviewee: "박출연" });
    const res = appendQuestionToQuestionnaire(project.id, "가게 이름은 어떻게 지었나요?", "");
    expect(res).toMatchObject({ linked: true, value: { added: true, approvalReleased: false } });
    const dto = getResearchDTO(project.id)!;
    expect(dto).toMatchObject({ status: "draft", version: 1, approval: { questions: null } });
    expect(dto.input.name).toBe("박출연");
    expect(dto.content.questions).toEqual([expect.objectContaining({ question: "가게 이름은 어떻게 지었나요?", origin: "manual", basis: PRE_BASIS_PREFIX.trim() })]);
    expect(() => appendQuestionToQuestionnaire(project.id, "   ", "")).toThrow(/비어/);
  });
});

/** 질문 2개 + 검수 + 하고잡 링크(이름·이메일 없이) */
function linkedProject(opts: { guestEmail?: string; respondentEmail?: string } = {}) {
  const project = createProject({ title: "안내 메일", interviewee: "김하늘" });
  if (opts.guestEmail !== undefined) {
    addGuestToProject(project.id, { name: "김하늘" });
    updateGuest(project.id, { email: opts.guestEmail });
  }
  addQuestions(project.id, ["처음 내 가게를 떠올린 날은 어떤 날이었나요?", "가장 힘들었을 때 무엇이 버티게 했나요?"]);
  setReviewed(project.id, true);
  const invite = createPreLink(project.id, { channelSlug: "hagojob", respondentEmail: opts.respondentEmail ?? null });
  return { project, invite };
}

describe("안내 메일 보내기 — W3 메일 연결로", () => {
  it("메일 연결 전이면 409 MAIL_NOT_CONNECTED, 보낸 것으로 표시하지 않는다", async () => {
    const { project } = linkedProject();
    const res = await mailRoute(req("POST", { to: "haneul@example.com" }), p(project.id));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("MAIL_NOT_CONNECTED");
    expect(smtp.messages).toHaveLength(0);
    expect(buildSheet(project.id).invite!.sharedAt).toBeNull();
  });

  it("출연자 정보 이메일이 묶음에 실리고, 보내면 시험 SMTP 로 안내 메일이 가며 진행 단계 3이 켜지고 원고 받을 이메일이 채워진다", async () => {
    const { project, invite } = linkedProject({ guestEmail: "haneul@example.com" });
    const before = buildSheet(project.id);
    expect(before.guest).toEqual({ name: "김하늘", email: "haneul@example.com" });
    expect(before.stages.find((s) => s.key === "send")!.done).toBe(false);

    connectMailByEnv();
    const res = await mailRoute(req("POST", { to: "haneul@example.com" }), p(project.id));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sent: { to: string }; sheet: PreSheetDTO };
    expect(body.sent.to).toBe("haneul@example.com");
    expect(body.sheet.invite!.sharedAt).toEqual(expect.any(Number));
    expect(body.sheet.invite!.respondentEmail).toBe("haneul@example.com");
    expect(body.sheet.stages.find((s) => s.key === "send")!.done).toBe(true);

    const [m] = await smtp.waitFor(1);
    expect(m!.authUser).toBe(ENV_USER);
    expect(addressesOf(m!.parsed.to)).toEqual(["haneul@example.com"]);
    expect(m!.parsed.subject).toBe("[하고잡] 사전 인터뷰 링크를 보내드려요");
    const link = `http://studio.example.com/i/${invite.token}?ch=hagojob`;
    expect(m!.parsed.text).toContain(`사전 인터뷰 링크: ${link}`);
    expect(m!.parsed.text).toContain("질문 2개 · 약");
    expect(m!.parsed.text).toContain("김하늘님");
    expect(String(m!.parsed.html)).toContain(link);
    expect(m!.raw.toString("utf8")).not.toContain(ENV_PASS);

    const log = getDb().select().from(events).where(eq(events.projectId, project.id)).all();
    const sent = log.find((e) => e.type === "mail.sent");
    expect(sent?.message).toMatch(/^메일을 보냈어요: h\*+@example\.com · 사전 인터뷰 안내$/);
    expect(JSON.stringify(log)).not.toContain("haneul@example.com");
  });

  it("원고 받을 이메일이 이미 있으면 바꾸지 않고, 주소가 틀리면 400, 링크가 없으면 400", async () => {
    connectMailByEnv();
    const { project } = linkedProject({ respondentEmail: "first@example.com" });
    const res = await mailRoute(req("POST", { to: "other@example.com" }), p(project.id));
    expect(res.status).toBe(200);
    expect(buildSheet(project.id).invite!.respondentEmail).toBe("first@example.com");

    const bad = await mailRoute(req("POST", { to: "not-an-address" }), p(project.id));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe("MAIL_BAD_ADDRESS");

    const bare = createProject({ title: "링크 없음" });
    addQuestions(bare.id, ["질문 하나"]);
    const none = await mailRoute(req("POST", { to: "a@example.com" }), p(bare.id));
    expect(none.status).toBe(400);
    expect((await none.json()).error.code).toBe("NO_LINK");
    expect(smtp.messages).toHaveLength(1);
  });
});
