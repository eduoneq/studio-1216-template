import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// 라우트의 apiRoute() 는 요청 범위에서만 동작하는 connection() 을 부른다 — 단위 테스트에서는 바로 통과시킨다
vi.mock("next/server", () => ({ connection: async () => undefined }));

import { POST as speechRoute } from "@/app/api/i/[token]/pre/speech/route";
import { GET as videoPackRoute } from "@/app/api/projects/[projectId]/interviews/route";
import { getDb, getSqlite } from "@/lib/db/client";
import { mediaFiles } from "@/lib/db/schema";
import { createInvite, joinInvite, listSessions, saveSession } from "@/lib/interview/repo";
import { publicSession } from "@/lib/interview/public";
import { claimNextJob } from "@/lib/jobs/queue";
import type { JobContext } from "@/lib/jobs/types";
import { resetPreClaudeForTests } from "@/lib/pre-interview/claude";
import { approveNote, buildNoteSources, getNoteDTO, getPreInterviewApproval, saveFreeText, saveNoteEdits, startNoteGeneration } from "@/lib/pre-interview/note";
import { exportPreInterviewNote } from "@/lib/pre-interview/note-export";
import { mapNoteOutput, preInterviewNoteHandler } from "@/lib/pre-interview/note-job";
import {
  addQuestions,
  createPreLink,
  deleteItem,
  getPreSession,
  invitesForSession,
  joinPre,
  managerWriteAnswer,
  publicPreState,
  respondentFollowup,
  saveRespondentAnswer,
  saveSettings,
  setReviewed,
  submitPre,
  updateItemPrompt,
} from "@/lib/pre-interview/repo";
import {
  buildInviteMail,
  buildKakaoText,
  buildResultMailPreview,
  canInsertFollowup,
  computeStages,
  containsVerbatim,
  estimateMinutes,
  maskContacts,
  verifyNoteQuotes,
} from "@/lib/pre-interview/shared";
import { buildSheet, listPreInterviewQuotesForVisuals } from "@/lib/pre-interview/sheet";
import { speechReady } from "@/lib/pre-interview/speech";
import { createProject } from "@/lib/projects/repo";
import { getReviewOverview, saveReviewItem } from "@/lib/review";
import { resetConfigForTests } from "@/lib/server/config";
import { eq } from "drizzle-orm";
import { anthropicMockRequests, resetAnthropicMock, startAnthropicMockServer } from "../mocks/anthropic";
import { readBody, type MockRequest } from "../mocks/shared";
import { handleStt } from "../mocks/stt";

const LONG = "회사를 그만두던 날 버스 창밖으로 빵집 불빛이 보였어요. 그날 처음으로 내 가게를 열어야겠다고 마음먹었어요.";
const ENV = ["LLM_PROVIDER", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "STT_BASE_URL", "STT_API_KEY"] as const;

let claude: { url: string; close: () => Promise<void> };

beforeAll(async () => {
  claude = await startAnthropicMockServer();
});

afterAll(async () => {
  await claude.close();
  for (const k of ENV) delete process.env[k];
  resetConfigForTests();
  resetPreClaudeForTests();
});

beforeEach(() => {
  for (const k of ENV) delete process.env[k];
  resetConfigForTests();
  resetPreClaudeForTests();
  resetAnthropicMock();
  getSqlite().prepare("UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')").run();
});

function useClaude() {
  process.env.LLM_PROVIDER = "anthropic";
  process.env.ANTHROPIC_API_KEY = "test-anthropic-key";
  process.env.ANTHROPIC_BASE_URL = claude.url;
  resetConfigForTests();
  resetPreClaudeForTests();
}

/** 질문 3개 + 검수 + 하고잡 링크 + 출연자 시작까지 */
function openSheet(opts: { followupMax?: number; join?: boolean } = {}) {
  const project = createProject({ title: "김하늘 대표 인터뷰" });
  addQuestions(project.id, ["처음 내 가게를 떠올린 날은 어떤 날이었나요?", "가장 힘들었을 때 무엇이 버티게 했나요?", "3년 전의 나에게 한마디 해 준다면요?"]);
  if (opts.followupMax) saveSettings(project.id, { followupEnabled: true, followupMax: opts.followupMax });
  setReviewed(project.id, true);
  const invite = createPreLink(project.id, { channelSlug: "hagojob", respondentName: "김하늘", respondentEmail: "haneul@example.com" });
  if (opts.join !== false) joinPre(invite.token, { consent: true });
  const state = publicPreState(invite.token);
  return { project, token: invite.token, state, keys: state.items.map((i) => i.key) };
}

async function runNoteJob() {
  const job = claimNextJob("pre_interview_note")!;
  expect(job).toBeTruthy();
  const ctx: JobContext = { job, signal: new AbortController().signal, progress: () => undefined, setExternalId: () => undefined };
  return preInterviewNoteHandler.run(ctx);
}

describe("사전 인터뷰 규칙 (순수)", () => {
  it("예상 시간 = 질문 수 × 2분을 5분 단위로 올림", () => {
    expect(estimateMinutes(7)).toBe(15);
    expect(estimateMinutes(10)).toBe(20);
    expect(estimateMinutes(3)).toBe(10);
    expect(estimateMinutes(1)).toBe(5);
    expect(estimateMinutes(0)).toBe(5);
  });

  it("꼬리 질문은 켜져 있고 AI 가 있고 답이 충분할 때, 질문마다 1개·세션 최대까지만", () => {
    const base = { enabled: true, aiReady: true, kind: "script" as const, answer: LONG, hasFollowup: false, used: 0, max: 2 };
    expect(canInsertFollowup(base)).toBe(true);
    expect(canInsertFollowup({ ...base, enabled: false })).toBe(false);
    expect(canInsertFollowup({ ...base, aiReady: false })).toBe(false);
    expect(canInsertFollowup({ ...base, answer: "네 좋았어요." })).toBe(false);
    expect(canInsertFollowup({ ...base, hasFollowup: true })).toBe(false);
    expect(canInsertFollowup({ ...base, used: 2 })).toBe(false);
    expect(canInsertFollowup({ ...base, kind: "followup" })).toBe(false);
  });

  it("인용은 원문에 그대로 있을 때만 남는다(공백·따옴표·끝 부호만 너그럽게)", () => {
    expect(containsVerbatim(LONG, "그날 처음으로 내 가게를 열어야겠다고 마음먹었어요")).toBe(true);
    expect(containsVerbatim(LONG, "“버스 창밖으로   빵집 불빛이 보였어요.”")).toBe(true);
    expect(containsVerbatim(LONG, "그날 처음으로 내 카페를 열어야겠다고 마음먹었어요")).toBe(false);
    const { content, dropped } = verifyNoteQuotes(
      {
        summary: "요약",
        quotes: [
          { id: "a", text: "빵집 불빛이 보였어요", use: "오프닝", itemKey: "q:1" },
          { id: "b", text: "저는 늘 빵을 사랑했어요", use: "지어낸 말", itemKey: "q:1" },
        ],
        questions: [
          { id: "c", question: "그 불빛을 다시 본 날이 있나요?", basis: "빵집 불빛이 보였어요.", itemKey: null },
          { id: "d", question: "지어낸 근거", basis: "없는 문장이에요", itemKey: null },
        ],
      },
      [{ key: "q:1", text: LONG }],
    );
    expect(content.quotes.map((q) => q.id)).toEqual(["a"]);
    expect(content.questions.map((q) => q.id)).toEqual(["c"]);
    expect(content.questions[0]!.itemKey).toBe("q:1");
    expect(dropped).toBe(2);
  });

  it("답변 속 이메일·전화번호를 가린다", () => {
    const masked = maskContacts("연락은 haneul@example.com 이나 010-1234-5678, 053) 123-4567, (02)987-6543, +82 10 2222 3333 로 주세요. 2026년 3월 12일에 열었어요.");
    expect(masked).not.toContain("haneul@example.com");
    expect(masked).not.toContain("010-1234-5678");
    for (const n of ["123-4567", "987-6543", "2222 3333"]) expect(masked).not.toContain(n);
    expect(masked).toContain("[이메일]");
    expect(masked).toContain("[연락처]");
    expect(masked).toContain("2026년 3월 12일");
  });

  it("안내 메일·카카오톡 문구·받는 메일 미리보기 — 채널 메일이 없으면 그 줄을 뺀다", () => {
    const hagojob = { name: "하고잡", slug: "hagojob", email: "hagojob101@gmail.com" };
    const mail = buildInviteMail({ channel: hagojob, respondentName: "김하늘", url: "https://x.test/i/t?ch=hagojob", questionCount: 7 });
    expect(mail.subject).toBe("[하고잡] 사전 인터뷰 링크를 보내드려요");
    expect(mail.body).toContain("질문 7개 · 약 15분");
    expect(mail.body).toContain("https://x.test/i/t?ch=hagojob");
    expect(mail.body).toContain("hagojob101@gmail.com으로");
    const booktalk = { name: "북톡", slug: "booktalk", email: "" };
    expect(buildInviteMail({ channel: booktalk, url: "u", questionCount: 3 }).body).not.toContain("궁금한 점은");
    expect(buildKakaoText({ channel: booktalk, url: "https://x.test/i/t", questionCount: 3 })).toMatch(/^\[북톡\] 사전 인터뷰 링크예요\.\n.*질문 3개 · 약 10분.*\nhttps:\/\/x\.test\/i\/t$/s);
    expect(buildResultMailPreview({ channel: hagojob, email: "a@b.co" })).toEqual({
      subject: "[하고잡] 인터뷰 원고 전달드립니다",
      from: "hagojob101@gmail.com",
      to: "a@b.co",
      contact: "궁금한 점은 hagojob101@gmail.com으로 편하게 물어봐 주세요.",
    });
    expect(buildResultMailPreview({ channel: booktalk, email: "a@b.co" })).toMatchObject({ from: null, contact: null });
  });

  it("진행 단계는 실제 상태로 계산한다", () => {
    const done = (s: ReturnType<typeof computeStages>) => s.filter((x) => x.done).map((x) => x.key);
    expect(done(computeStages({ reviewedAt: null, hasLink: false, sharedAt: null, run: null }))).toEqual([]);
    expect(done(computeStages({ reviewedAt: 1, hasLink: true, sharedAt: null, run: null }))).toEqual(["review", "link"]);
    expect(done(computeStages({ reviewedAt: 1, hasLink: true, sharedAt: 2, run: { consented: true, status: "in_progress" } }))).toEqual(["review", "link", "send", "progress"]);
    expect(done(computeStages({ reviewedAt: 1, hasLink: true, sharedAt: null, run: { consented: true, status: "completed" } }))).toEqual(["review", "link", "send", "progress", "arrived"]);
  });
});

describe("사전 인터뷰 저장 — 검수·채널 고정·링크 다시 만들기·자동 저장·이어 하기", () => {
  it("검수 체크 전에는 링크를 만들지 않고, 질문을 고치면 검수가 풀린다", () => {
    const project = createProject({ title: "검수" });
    addQuestions(project.id, ["첫 질문"]);
    expect(() => createPreLink(project.id, { channelSlug: "hagojob" })).toThrow(/검수/);
    setReviewed(project.id, true);
    expect(getPreSession(project.id)!.reviewedAt).toBeTruthy();
    const key = buildSheet(project.id).items[0]!.key;
    updateItemPrompt(project.id, key, "고친 첫 질문");
    expect(getPreSession(project.id)!.reviewedAt).toBeNull();
    expect(buildSheet(project.id).stages[0]).toMatchObject({ key: "review", done: false });
  });

  it("링크를 만들면 채널을 세션에 고정하고, 다른 채널로는 다시 만들 수 없다", () => {
    const { project, token } = openSheet({ join: false });
    const sheet = buildSheet(project.id);
    expect(sheet.session!.channel).toEqual({ name: "하고잡", slug: "hagojob", email: "hagojob101@gmail.com" });
    expect(sheet.invite!.token).toBe(token);
    expect(sheet.invite!.respondentName).toBe("김하늘");
    expect(() => createPreLink(project.id, { channelSlug: "booktalk" })).toThrow(/채널을 바꿀 수 없어요/);
    expect(publicPreState(token).channel!.name).toBe("하고잡");
    expect(publicSession(token)).toMatchObject({ mode: "pre", channel: { name: "하고잡", slug: "hagojob" } });
  });

  it("링크 다시 만들기: 이전 토큰은 무효, 답변지는 새 링크로 이어진다", () => {
    const { project, token, keys } = openSheet();
    saveRespondentAnswer(token, { key: keys[0], text: LONG, step: keys[1] });
    const next = createPreLink(project.id, { channelSlug: "hagojob", respondentName: "김하늘" });
    expect(next.token).not.toBe(token);
    expect(publicPreState(token).state).toBe("revoked");
    expect(publicPreState(token).items).toEqual([]);
    expect(() => joinPre(token, { consent: true })).toThrow(/새 링크/);
    expect(() => saveRespondentAnswer(token, { key: keys[0], text: "x" })).toThrow(/새 링크/);
    const fresh = publicPreState(next.token);
    expect(fresh.state).toBe("open");
    expect(fresh.run).toMatchObject({ consented: true, lastStep: keys[1] });
    expect(fresh.items[0]!.answer).toBe(LONG);
    const session = getPreSession(project.id)!;
    expect(invitesForSession(session.id).filter((i) => !i.revokedAt).map((i) => i.token)).toEqual([next.token]);
  });

  it("자동 저장한 답·건너뜀·마지막 단계로 같은 링크를 다시 열면 이어서 한다", () => {
    const { token, keys, state } = openSheet();
    expect(state.needsName).toBe(false);
    expect(state.respondentName).toBe("김하늘");
    expect(state.questionCount).toBe(3);
    expect(state.minutes).toBe(10);
    saveRespondentAnswer(token, { key: keys[0], text: "첫 답", step: keys[0] });
    saveRespondentAnswer(token, { key: keys[0], text: "첫 답을 고쳤어요", step: keys[1] });
    saveRespondentAnswer(token, { key: keys[1], skipped: true, step: keys[2] });
    const again = publicPreState(token);
    expect(again.run!.lastStep).toBe(keys[2]);
    expect(again.items.map((i) => [i.answer, i.skipped])).toEqual([
      ["첫 답을 고쳤어요", false],
      ["", true],
      ["", false],
    ]);
    // 잘못된 단계 값은 저장하지 않는다
    saveRespondentAnswer(token, { step: "../etc" });
    expect(publicPreState(token).run!.lastStep).toBe(keys[2]);
  });

  it("이름이 없으면 묻고, 동의 없이는 시작하지 않는다", () => {
    const project = createProject({ title: "이름 없음" });
    addQuestions(project.id, ["하나"]);
    setReviewed(project.id, true);
    const invite = createPreLink(project.id, { channelSlug: "booktalk" });
    const before = publicPreState(invite.token);
    expect(before.needsName).toBe(true);
    expect(before.run).toBeNull();
    expect(() => joinPre(invite.token, { consent: false, name: "박출연" })).toThrow(/동의/);
    expect(() => joinPre(invite.token, { consent: true })).toThrow(/이름/);
    const joined = joinPre(invite.token, { consent: true, name: "박출연" });
    expect(joined).toMatchObject({ respondentName: "박출연", needsName: false, run: { consented: true, status: "in_progress" } });
  });

  it("보내기: 이메일 형식을 확인하고, 보낸 뒤 출연자는 고칠 수 없지만 담당자는 고칠 수 있다", () => {
    const { project, token, keys } = openSheet();
    saveRespondentAnswer(token, { key: keys[0], text: LONG });
    expect(() => submitPre(token, "haneul@")).toThrow(/이메일 주소를 확인해 주세요/);
    const done = submitPre(token, "haneul@example.com");
    expect(done.run).toMatchObject({ status: "completed", email: "haneul@example.com" });
    expect(submitPre(token, "haneul@example.com").run!.status).toBe("completed");
    expect(() => saveRespondentAnswer(token, { key: keys[0], text: "다시" })).toThrow(/이미 보낸/);
    managerWriteAnswer(project.id, keys[1], "담당자가 전화로 받아 적은 답");
    const sheet = buildSheet(project.id);
    expect(sheet.items[1]!.answer).toBe("담당자가 전화로 받아 적은 답");
    expect(sheet.progress).toEqual({ answered: 2, total: 3, followups: 0 });
    expect(sheet.stages.every((s) => s.done)).toBe(true);
    expect(sheet.run).toMatchObject({ status: "completed", manuscriptEmail: "haneul@example.com" });
  });

  it("담당자가 링크 전에 답을 적어도 답변지가 생기고, 링크를 만들면 출연자가 그 답을 이어 받는다", () => {
    const project = createProject({ title: "담당자 먼저" });
    addQuestions(project.id, ["하나", "둘"]);
    const [k1, k2] = buildSheet(project.id).items.map((i) => i.key);
    managerWriteAnswer(project.id, k1!, "담당자 메모");
    expect(buildSheet(project.id).invite).toBeNull();
    setReviewed(project.id, true);
    const invite = createPreLink(project.id, { channelSlug: "hagojob", respondentName: "최출연" });
    // 동의 전에는 답이 보이지 않는다
    expect(publicPreState(invite.token).items[0]!.answer).toBe("");
    const joined = joinPre(invite.token, { consent: true });
    expect(joined.items[0]!.answer).toBe("담당자 메모");
    deleteItem(project.id, k2!);
    expect(buildSheet(project.id).items).toHaveLength(1);
  });
});

describe("AI 꼬리 질문 (목 Claude)", () => {
  it("답이 충분하면 1개를 바로 다음 칸으로 끼우고, 질문마다 1개·세션 최대를 지킨다", async () => {
    useClaude();
    const { token, keys, state } = openSheet({ followupMax: 1 });
    expect(state.followup).toEqual({ enabled: true, max: 1, used: 0 });
    const q1 = state.items[0]!.questionId;
    const q2 = state.items[1]!.questionId;
    saveRespondentAnswer(token, { key: keys[0], text: "네." });
    expect(await respondentFollowup(token, q1)).toBeNull();
    expect(anthropicMockRequests()).toHaveLength(0);

    saveRespondentAnswer(token, { key: keys[0], text: `${LONG} 연락은 haneul@example.com 으로 주세요.` });
    const f = await respondentFollowup(token, q1);
    expect(f).toMatchObject({ kind: "followup", questionId: q1, number: 1, prompt: "목 응답입니다." });
    const sent = JSON.stringify(anthropicMockRequests()[0]!.body);
    expect(sent).not.toContain("haneul@example.com");
    expect(sent).not.toContain("thinking");
    expect(anthropicMockRequests()[0]!.body).toMatchObject({ output_config: { effort: "low" } });

    expect(await respondentFollowup(token, q1)).toBeNull();
    saveRespondentAnswer(token, { key: keys[1], text: LONG });
    expect(await respondentFollowup(token, q2)).toBeNull();
    const items = publicPreState(token).items;
    expect(items.map((i) => i.kind)).toEqual(["script", "followup", "script", "script"]);
    expect(publicPreState(token).followup.used).toBe(1);
  });

  it("키가 없거나 데모면 꼬리 질문을 만들지 않는다", async () => {
    process.env.LLM_PROVIDER = "demo";
    resetConfigForTests();
    const { token, state, keys } = openSheet({ followupMax: 3 });
    expect(state.followup.enabled).toBe(false);
    saveRespondentAnswer(token, { key: keys[0], text: LONG });
    expect(await respondentFollowup(token, state.items[0]!.questionId)).toBeNull();
    expect(anthropicMockRequests()).toHaveLength(0);
  });
});

describe("사전 인터뷰 노트 — 원문 대조·연락처 제외·승인·내보내기", () => {
  it("모델이 지어낸 인용·근거는 빠지고, 근거 발언이 원문에 없으면 근거 줄의 원문 문장으로 바꾼다", () => {
    const src = buildNoteSources(
      [{ key: "q:1", kind: "script", questionId: "1", followupId: null, number: 1, prompt: "질문", answer: LONG, skipped: false, speech: null, updatedAt: null }],
      "",
    );
    expect(src.lines.map((l) => l.id)).toEqual(["M1-S1", "M1-S2"]);
    let n = 0;
    const mapped = mapNoteOutput(
      {
        summary: { overview: "요약이에요." },
        keyQuotes: [
          { quote: "빵집 불빛이 보였어요.", context: "오프닝 훅", refs: ["M1-S1"] },
          { quote: "평생 빵만 생각했어요.", context: "지어냄", refs: ["M1-S2"] },
        ],
        questionnaire: [
          { question: "그 불빛은 어떤 색이었나요?", rationale: "목 근거", refs: ["M1-S1"] },
          { question: "근거 없음", rationale: "없음", refs: [] },
        ],
      },
      src,
      () => `id${++n}`,
    );
    expect(mapped.questions).toEqual([{ id: "id3", question: "그 불빛은 어떤 색이었나요?", basis: "회사를 그만두던 날 버스 창밖으로 빵집 불빛이 보였어요.", itemKey: "q:1" }]);
    const verified = verifyNoteQuotes(mapped, src.sources);
    expect(verified.content.quotes.map((q) => q.text)).toEqual(["빵집 불빛이 보였어요."]);
    expect(verified.dropped).toBe(1);
  });

  it("Claude 노트: 연락처·이메일은 보내지 않고, 인용은 원문 그대로, 고치면 승인이 풀리고 승인해야 내보낸다", async () => {
    useClaude();
    const { project, token, keys } = openSheet();
    saveRespondentAnswer(token, { key: keys[0], text: `${LONG} 제 번호는 010-9876-5432예요.` });
    saveRespondentAnswer(token, { key: keys[1], text: "가족이 버티게 해 줬어요. 메일은 me@family.kr 이에요." });
    submitPre(token, "haneul@example.com");
    saveFreeText(project.id, "전화로 들은 이야기: 첫 손님은 옆집 할머니였어요.");
    await expect(exportPreInterviewNote(project.id, "md")).rejects.toThrow(/노트/);

    expect(startNoteGeneration(project.id).status).toBe("generating");
    expect(() => startNoteGeneration(project.id)).toThrow(/만드는 중/);
    await runNoteJob();
    const note = getNoteDTO(project.id);
    expect(note.status).toBe("ready");
    expect(note.isDemo).toBe(false);
    expect(note.content!.quotes.length).toBeGreaterThan(0);
    const corpus = [LONG, "가족이 버티게 해 줬어요.", "첫 손님은 옆집 할머니였어요."].join(" ");
    for (const q of note.content!.quotes) expect(containsVerbatim(corpus + " [연락처] [이메일]", q.text)).toBe(true);

    const body = JSON.stringify(anthropicMockRequests().at(-1)!.body);
    for (const secret of ["haneul@example.com", "010-9876-5432", "me@family.kr"]) expect(body).not.toContain(secret);
    // 출연자 이름은 줄 머리에 넣지 않고 '출연자'로만 쓴다
    expect(body).not.toMatch(/\| 김하늘\]/);
    expect(body).toContain("[M1-S1 | 질문 1 | 출연자]");
    expect(body).toContain("자유 녹취");

    await expect(exportPreInterviewNote(project.id, "md")).rejects.toThrow(/승인/);
    approveNote(project.id, true);
    expect(getPreInterviewApproval(project.id)).toMatchObject({ approved: true, isDemo: false });
    const edited = saveNoteEdits(project.id, { ...note.content!, summary: "담당자가 고친 요약" });
    expect(edited.approvedAt).toBeNull();
    expect(getPreInterviewApproval(project.id).approved).toBe(false);
    // 원문 인용 글은 고쳐서 저장해도 원래 문장으로 남는다
    const tampered = saveNoteEdits(project.id, { ...edited.content!, quotes: edited.content!.quotes.map((q) => ({ ...q, text: "바꾼 인용" })) });
    expect(tampered.content!.quotes.every((q) => q.text !== "바꾼 인용")).toBe(true);
    approveNote(project.id, true);

    const md = await exportPreInterviewNote(project.id, "md");
    expect(md).toMatchObject({ scope: "pre_interview_note", format: "md" });
    expect(md.fileName).toBe("김하늘 대표 인터뷰_사전인터뷰노트.md");
    const docx = await exportPreInterviewNote(project.id, "docx");
    expect(docx.format).toBe("docx");
    const { readExportPreview } = await import("@/lib/exports/service");
    const text = (await readExportPreview(md.id)).content;
    expect(text).toContain("담당자가 고친 요약");
    expect(text).toContain("## 핵심 발언");
    expect(text).toContain("## 본 촬영 추가 질문");
    expect(text).toContain("하고잡");
    expect(text).not.toContain("haneul@example.com");
    expect(listPreInterviewQuotesForVisuals(project.id)[0]).toMatchObject({ speaker: "김하늘" });
  });

  it("데모: 규칙 기반 노트에 '데모' 표시, 인용은 실제 답변 문장만", async () => {
    process.env.LLM_PROVIDER = "demo";
    resetConfigForTests();
    const { project, token, keys } = openSheet();
    saveRespondentAnswer(token, { key: keys[0], text: LONG });
    startNoteGeneration(project.id);
    await runNoteJob();
    const note = getNoteDTO(project.id);
    expect(note.isDemo).toBe(true);
    expect(note.content!.summary).toContain("데모");
    expect(note.content!.quotes.map((q) => q.text)).toEqual(["회사를 그만두던 날 버스 창밖으로 빵집 불빛이 보였어요."]);
    expect(note.content!.questions.map((q) => q.question)).toEqual(["가장 힘들었을 때 무엇이 버티게 했나요?", "3년 전의 나에게 한마디 해 준다면요?"]);
    expect(anthropicMockRequests()).toHaveLength(0);
  });
});

/** OpenAI 호환 STT 목(tests/mocks/stt.ts)을 임의 포트로 */
async function startSttMock(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const mreq: MockRequest = { method: req.method ?? "GET", path: url.pathname.replace(/^\/stt/, ""), url, headers: req.headers, body: await readBody(req), port: 0 };
    await handleStt(mreq, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/stt/v1`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

function listFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).flatMap((d) => (d.isFile() ? [path.relative(dir, path.join(d.parentPath, d.name))] : []));
}

describe("말로 답하기 — 받아쓰고 녹음은 남기지 않는다", () => {
  it("서버 받아쓰기가 있으면 글을 돌려주고, 디스크·녹음 목록에 아무것도 남기지 않는다", async () => {
    const stt = await startSttMock();
    try {
      process.env.STT_BASE_URL = stt.url;
      process.env.STT_API_KEY = "unit-stt";
      resetConfigForTests();
      expect(speechReady()).toBe(true);
      const { project, token, keys } = openSheet();
      const dataDir = process.env.DATA_DIR!;
      const before = listFiles(dataDir).filter((f) => !f.startsWith("studio.db"));
      const audio = Buffer.alloc(24_000, 7);
      const res = await speechRoute(
        new Request(`http://127.0.0.1/api/i/${token}/pre/speech?key=${encodeURIComponent(keys[0]!)}`, { method: "POST", headers: { "content-type": "audio/webm;codecs=opus" }, body: audio }),
        { params: Promise.resolve({ token }) },
      );
      expect(res.status).toBe(200);
      const { text } = (await res.json()) as { text: string };
      expect(text.length).toBeGreaterThan(5);
      const after = listFiles(dataDir).filter((f) => !f.startsWith("studio.db"));
      expect(after).toEqual(before);
      expect(getDb().select().from(mediaFiles).where(eq(mediaFiles.projectId, project.id)).all()).toEqual([]);
      expect(publicPreState(token).items[0]!.speech).toBe("done");
    } finally {
      await stt.close();
    }
  });

  it("서버 받아쓰기가 없으면 쓰지 않는다(데모 전사로 꾸며 내지 않는다)", async () => {
    const { token, keys, state } = openSheet();
    expect(state.speechReady).toBe(false);
    const res = await speechRoute(
      new Request(`http://127.0.0.1/api/i/${token}/pre/speech?key=${encodeURIComponent(keys[0]!)}`, { method: "POST", headers: { "content-type": "audio/webm" }, body: Buffer.alloc(4000, 1) }),
      { params: Promise.resolve({ token }) },
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("SPEECH_OFF");
  });

  it("시작 전에는 받지 않는다", async () => {
    const { token, keys } = openSheet({ join: false });
    const res = await speechRoute(new Request(`http://127.0.0.1/x?key=${encodeURIComponent(keys[0]!)}`, { method: "POST", headers: { "content-type": "audio/webm" }, body: Buffer.alloc(10) }), {
      params: Promise.resolve({ token }),
    });
    expect(res.status).toBe(409);
  });
});

describe("화상 답변(mode video) 회귀", () => {
  it("화상 답변 목록·참여는 그대로이고, 사전 인터뷰 세션·링크는 섞이지 않는다", async () => {
    const { project, token: preToken } = openSheet({ join: false });
    const video = saveSession(project.id, { title: "화상", intro: "", followupEnabled: false, followupMax: 1, questions: [{ prompt: "오늘 무엇을 하셨나요?", limitSec: 30 }] });
    expect(video.mode).toBe("video");
    expect(listSessions(project.id).map((s) => s.id)).toEqual([video.id]);
    const res = await videoPackRoute(new Request("http://127.0.0.1/x"), { params: Promise.resolve({ projectId: project.id }) });
    const pack = (await res.json()) as { sessions: Array<{ id: string }> };
    expect(pack.sessions.map((s) => s.id)).toEqual([video.id]);

    const invite = createInvite(video.id, { days: 1, once: true });
    expect(publicSession(invite.token)).toMatchObject({ mode: "video", channel: null, state: "open" });
    expect(joinInvite(invite.token, "김응답", true).run.status).toBe("in_progress");
    // 사전 인터뷰 링크는 화상 답변으로 참여하지 않고, 화상 답변 링크는 사전 인터뷰로 열리지 않는다
    expect(() => joinInvite(preToken, "김응답", true)).toThrow(/올바르지 않아요/);
    expect(() => publicPreState(invite.token)).toThrow(/올바르지 않아요/);
    // 화상 답변 세션을 사전 인터뷰 세션 id 로 덮어쓰지 못한다
    const pre = getPreSession(project.id)!;
    expect(() => saveSession(project.id, { title: "x", intro: "", followupEnabled: false, followupMax: 1, questions: [{ prompt: "q", limitSec: 30 }] }, pre.id)).toThrow(/찾을 수 없어요/);
  });
});

describe("검수·내보내기 등록부 — 사전 인터뷰 노트(preInterview.notes)", () => {
  it("노트가 없으면 '아직 없음', 만들면 '승인 전'(저장 막힘), 승인하면 저장, 고치면 다시 '승인 전'", async () => {
    process.env.LLM_PROVIDER = "demo";
    resetConfigForTests();
    const { project, token, keys } = openSheet();
    const stateOf = async () => (await getReviewOverview(project.id)).items.find((i) => i.id === "preInterview.notes")!;
    expect(await stateOf()).toMatchObject({ state: "missing", group: "준비", format: "md", visuals: true, place: { tab: "files", anchor: "video-answers" } });

    saveRespondentAnswer(token, { key: keys[0], text: LONG });
    startNoteGeneration(project.id);
    await runNoteJob();
    const pending = await stateOf();
    expect(pending).toMatchObject({ state: "pending", exportable: false, note: "데모 결과" });
    expect(pending.reason).toContain("노트를 승인합니다");
    await expect(saveReviewItem(project.id, "preInterview.notes")).rejects.toMatchObject({ status: 409 });

    approveNote(project.id, true);
    expect(await stateOf()).toMatchObject({ state: "approved", exportable: true });
    const saved = await saveReviewItem(project.id, "preInterview.notes");
    expect(saved).toMatchObject({ scope: "review", format: "md" });
    expect(saved.fileName).toContain("사전인터뷰노트");

    saveNoteEdits(project.id, { ...getNoteDTO(project.id).content!, summary: "고친 요약" });
    expect((await stateOf()).state).toBe("pending");
  });
});
