import "server-only";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { customAlphabet } from "nanoid";
import { getDb, getSqlite } from "@/lib/db/client";
import {
  interviewAnswers,
  interviewInvites,
  interviewQuestions,
  interviewRuns,
  interviewSessions,
  type InterviewAnswerRow,
  type InterviewInviteRow,
  type InterviewQuestionRow,
  type InterviewRunRow,
  type InterviewSessionRow,
} from "@/lib/db/schema";
import { getInviteByToken, inviteState, listQuestions } from "@/lib/interview/repo";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { newId } from "@/lib/server/ids";
import type { PreChannel, PreItemDTO, PrePublicStateDTO } from "@/lib/types";
import { findChannel } from "./channels";
import { makeFollowupQuestion, preAiReady } from "./claude";
import { buildItems, canInsertFollowup, CONFIRM_STEP, estimateMinutes, followupKey, isEmail, maskContacts, parseItemKey, scriptKey } from "./shared";
import { speechReady } from "./speech";

/**
 * 사전 인터뷰 저장소 — 화상 답변과 같은 표(interview_sessions·questions·invites·runs·answers)를 mode="pre" 로 쓴다.
 *
 *  - 인터뷰(프로젝트)당 사전 인터뷰 세션 하나. 질문은 id 를 유지한 채 고친다(답과의 연결이 끊기지 않게).
 *  - 답변지(run)는 세션당 하나. 출연자가 링크로 들어오거나 담당자가 답을 직접 적을 때 만든다.
 *    링크를 다시 만들면 이전 토큰은 무효(revoked_at)가 되고 답변지는 새 링크로 옮겨 간다 — 같은 답에서 이어서 한다.
 *  - 담당자가 링크 전에 답을 적으면 답변지를 걸어 둘 자리(쓰지 않는 무효 링크)를 하나 만든다(interview_runs.invite_id 가 필수라서).
 *    이런 답변지는 출연자 동의 전이라 consented_at = 0 이다.
 *  - 답(interview_answers): 질문마다 kind="script" 한 줄, 꼬리 질문은 kind="followup" 으로 부모 question_id 를 가진다. 녹화(media)는 없다.
 */

const tokenOf = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ", 32);

/** 질문 표의 limit_sec 은 필수 — 사전 인터뷰는 시간 제한이 없어 어림값만 둔다 */
const PRE_LIMIT_SEC = 120;
export const PRE_MAX_QUESTIONS = 30;
export const PROMPT_MAX = 300;
export const ANSWER_MAX = 8_000;
/** 사전 인터뷰 링크 유효 기간(일) */
export const PRE_LINK_DAYS = 30;

// ───────────────────────── 읽기 ─────────────────────────

export function getPreSession(projectId: string): InterviewSessionRow | undefined {
  return getDb()
    .select()
    .from(interviewSessions)
    .where(and(eq(interviewSessions.projectId, projectId), eq(interviewSessions.mode, "pre")))
    .orderBy(desc(interviewSessions.createdAt))
    .limit(1)
    .get();
}

function requirePreSession(projectId: string): InterviewSessionRow {
  const s = getPreSession(projectId);
  if (!s) throw new AppError("NOT_FOUND", "사전 인터뷰를 찾을 수 없어요.", { status: 404 });
  return s;
}

/** 세션의 답변지(가장 최근 하나) */
export function sheetRun(sessionId: string): InterviewRunRow | undefined {
  return getDb().select().from(interviewRuns).where(eq(interviewRuns.sessionId, sessionId)).orderBy(desc(interviewRuns.startedAt)).limit(1).get();
}

/** 살아 있는(무효가 아닌) 최신 링크 */
export function currentInvite(sessionId: string): InterviewInviteRow | undefined {
  return getDb()
    .select()
    .from(interviewInvites)
    .where(and(eq(interviewInvites.sessionId, sessionId), isNull(interviewInvites.revokedAt)))
    .orderBy(desc(interviewInvites.createdAt))
    .limit(1)
    .get();
}

function answersOf(runId: string): InterviewAnswerRow[] {
  return getDb().select().from(interviewAnswers).where(eq(interviewAnswers.runId, runId)).orderBy(asc(interviewAnswers.createdAt)).all();
}

export function sheetItems(session: InterviewSessionRow, run: InterviewRunRow | undefined = sheetRun(session.id)): PreItemDTO[] {
  return buildItems(listQuestions(session.id), run ? answersOf(run.id) : []);
}

export function channelOf(session: InterviewSessionRow): PreChannel | null {
  if (!session.channelName) return null;
  return { name: session.channelName, slug: session.channelSlug ?? "", email: session.channelEmail ?? "" };
}

// ───────────────────────── 담당자: 세션·질문 ─────────────────────────

export function ensurePreSession(projectId: string): InterviewSessionRow {
  requireProject(projectId);
  const cur = getPreSession(projectId);
  if (cur) return cur;
  const now = Date.now();
  const row: InterviewSessionRow = {
    id: newId("ivs"),
    projectId,
    title: "사전 인터뷰",
    intro: "",
    followupEnabled: true,
    followupMax: 2,
    mode: "pre",
    channelName: null,
    channelSlug: null,
    channelEmail: null,
    reviewedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  getDb().insert(interviewSessions).values(row).run();
  return row;
}

function patchSession(id: string, patch: Partial<InterviewSessionRow>): void {
  getDb()
    .update(interviewSessions)
    .set({ ...patch, updatedAt: Date.now() })
    .where(eq(interviewSessions.id, id))
    .run();
}

function cleanPrompt(prompt: string): string {
  const p = prompt.replace(/\s+/g, " ").trim().slice(0, PROMPT_MAX);
  if (!p) throw new AppError("VALIDATION", "질문을 적어 주세요.", { status: 400 });
  return p;
}

/** 질문 추가(여러 개 — 붙여넣기는 한 줄에 한 질문). 질문을 바꾸면 검수 체크가 풀린다 */
export function addQuestions(projectId: string, prompts: string[]): InterviewSessionRow {
  const session = ensurePreSession(projectId);
  const clean = prompts.map((p) => p.replace(/\s+/g, " ").trim().slice(0, PROMPT_MAX)).filter(Boolean);
  if (!clean.length) throw new AppError("VALIDATION", "질문을 적어 주세요.", { status: 400 });
  const existing = listQuestions(session.id);
  if (existing.length + clean.length > PRE_MAX_QUESTIONS) {
    throw new AppError("VALIDATION", `질문은 ${PRE_MAX_QUESTIONS}개까지 넣을 수 있어요.`, { status: 400 });
  }
  const start = existing.reduce((m, q) => Math.max(m, q.position), -1) + 1;
  getSqlite().transaction(() => {
    clean.forEach((prompt, i) => {
      getDb()
        .insert(interviewQuestions)
        .values({ id: newId("ivq"), sessionId: session.id, position: start + i, prompt, limitSec: PRE_LIMIT_SEC })
        .run();
    });
    patchSession(session.id, { reviewedAt: null });
  })();
  touchProject(projectId);
  return requirePreSession(projectId);
}

function questionOf(session: InterviewSessionRow, questionId: string): InterviewQuestionRow {
  const q = getDb().select().from(interviewQuestions).where(eq(interviewQuestions.id, questionId)).get();
  if (!q || q.sessionId !== session.id) throw new AppError("NOT_FOUND", "질문을 찾을 수 없어요.", { status: 404 });
  return q;
}

function followupOf(session: InterviewSessionRow, followupId: string): InterviewAnswerRow {
  const row = getDb().select().from(interviewAnswers).where(eq(interviewAnswers.id, followupId)).get();
  const run = row ? getDb().select().from(interviewRuns).where(eq(interviewRuns.id, row.runId)).get() : undefined;
  if (!row || row.kind !== "followup" || !run || run.sessionId !== session.id) throw new AppError("NOT_FOUND", "꼬리 질문을 찾을 수 없어요.", { status: 404 });
  return row;
}

/** 질문(또는 꼬리 질문) 문구 고치기 — 질문 문구가 바뀌면 검수 체크가 풀린다 */
export function updateItemPrompt(projectId: string, key: string, prompt: string): void {
  const session = requirePreSession(projectId);
  const parsed = parseItemKey(key);
  if (!parsed) throw new AppError("VALIDATION", "질문을 찾을 수 없어요.", { status: 400 });
  const text = cleanPrompt(prompt);
  getSqlite().transaction(() => {
    if (parsed.kind === "script") {
      const q = questionOf(session, parsed.questionId);
      if (q.prompt === text) return;
      getDb().update(interviewQuestions).set({ prompt: text }).where(eq(interviewQuestions.id, q.id)).run();
      // 답 줄의 질문 문구(스냅숏)도 맞춘다
      getDb()
        .update(interviewAnswers)
        .set({ prompt: text })
        .where(and(eq(interviewAnswers.questionId, q.id), eq(interviewAnswers.kind, "script")))
        .run();
      patchSession(session.id, { reviewedAt: null });
    } else {
      const f = followupOf(session, parsed.followupId);
      getDb().update(interviewAnswers).set({ prompt: text }).where(eq(interviewAnswers.id, f.id)).run();
      patchSession(session.id, {});
    }
  })();
  touchProject(projectId);
}

/** 질문 지우기 — 그 질문의 답과 꼬리 질문도 함께. 꼬리 질문만 지울 수도 있다 */
export function deleteItem(projectId: string, key: string): void {
  const session = requirePreSession(projectId);
  const parsed = parseItemKey(key);
  if (!parsed) throw new AppError("VALIDATION", "질문을 찾을 수 없어요.", { status: 400 });
  getSqlite().transaction(() => {
    if (parsed.kind === "script") {
      const q = questionOf(session, parsed.questionId);
      getDb().delete(interviewAnswers).where(eq(interviewAnswers.questionId, q.id)).run();
      getDb().delete(interviewQuestions).where(eq(interviewQuestions.id, q.id)).run();
      patchSession(session.id, { reviewedAt: null });
    } else {
      const f = followupOf(session, parsed.followupId);
      getDb().delete(interviewAnswers).where(eq(interviewAnswers.id, f.id)).run();
      patchSession(session.id, {});
    }
  })();
  touchProject(projectId);
}

export function setReviewed(projectId: string, checked: boolean): void {
  const session = ensurePreSession(projectId);
  if (checked && !listQuestions(session.id).length) {
    throw new AppError("VALIDATION", "질문을 하나 이상 넣은 뒤 검수할 수 있어요.", { status: 400 });
  }
  patchSession(session.id, { reviewedAt: checked ? Date.now() : null });
  touchProject(projectId);
}

export function saveSettings(projectId: string, input: { followupEnabled?: boolean; followupMax?: number }): void {
  const session = ensurePreSession(projectId);
  const patch: Partial<InterviewSessionRow> = {};
  if (typeof input.followupEnabled === "boolean") patch.followupEnabled = input.followupEnabled;
  if (typeof input.followupMax === "number") patch.followupMax = Math.min(5, Math.max(1, Math.round(input.followupMax)));
  patchSession(session.id, patch);
  touchProject(projectId);
}

// ───────────────────────── 담당자: 링크 ─────────────────────────

function cleanName(name: string | null | undefined): string | null {
  const n = (name ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  return n || null;
}

function cleanEmail(email: string | null | undefined): string | null {
  const e = (email ?? "").trim();
  if (!e) return null;
  if (!isEmail(e)) throw new AppError("VALIDATION", "이메일 주소를 확인해 주세요.", { status: 400 });
  return e.slice(0, 254);
}

/**
 * 링크 만들기 / 다시 만들기.
 *  - 검수 체크가 있어야 만든다.
 *  - 처음 만들 때 고른 채널의 이름·slug·메일을 세션에 복사해 고정한다. 그 뒤 다른 채널로는 만들 수 없다(409).
 *  - 살아 있는 이전 링크는 무효로 하고(revoked_at), 답변지는 새 링크로 옮긴다.
 */
export function createPreLink(projectId: string, input: { channelSlug: string; respondentName?: string | null; respondentEmail?: string | null }): InterviewInviteRow {
  const session = requirePreSession(projectId);
  if (!session.reviewedAt) throw new AppError("NOT_REVIEWED", "질문 순서와 문구를 검수했다고 체크한 뒤 링크를 만들 수 있어요.", { status: 400 });
  if (!listQuestions(session.id).length) throw new AppError("VALIDATION", "질문을 하나 이상 넣어 주세요.", { status: 400 });
  let channel: PreChannel;
  if (session.channelSlug) {
    if (input.channelSlug !== session.channelSlug) {
      throw new AppError("CHANNEL_LOCKED", `링크를 만든 뒤에는 채널을 바꿀 수 없어요. 이 인터뷰는 ${session.channelName} 채널이에요.`, { status: 409 });
    }
    channel = channelOf(session)!;
  } else {
    const found = findChannel(input.channelSlug);
    if (!found) throw new AppError("VALIDATION", "채널을 골라 주세요.", { status: 400 });
    channel = found;
  }
  const name = cleanName(input.respondentName);
  const email = cleanEmail(input.respondentEmail);
  const now = Date.now();
  const invite: InterviewInviteRow = {
    id: newId("ivi"),
    sessionId: session.id,
    token: tokenOf(),
    expiresAt: now + PRE_LINK_DAYS * 86_400_000,
    maxUses: null,
    useCount: 0,
    createdAt: now,
    respondentName: name,
    respondentEmail: email,
    revokedAt: null,
    sharedAt: null,
  };
  getSqlite().transaction(() => {
    if (!session.channelSlug) {
      patchSession(session.id, { channelName: channel.name, channelSlug: channel.slug, channelEmail: channel.email || null });
    }
    getDb()
      .update(interviewInvites)
      .set({ revokedAt: now })
      .where(and(eq(interviewInvites.sessionId, session.id), isNull(interviewInvites.revokedAt)))
      .run();
    getDb().insert(interviewInvites).values(invite).run();
    const run = sheetRun(session.id);
    if (run) {
      getDb()
        .update(interviewRuns)
        .set({ inviteId: invite.id, ...(name && !run.name ? { name } : {}) })
        .where(eq(interviewRuns.id, run.id))
        .run();
    }
  })();
  touchProject(projectId);
  logEvent({ projectId, type: "pre_interview.link", level: "info", message: `사전 인터뷰 링크를 만들었어요 (${channel.name})` });
  return invite;
}

/** 출연자 이름·원고 받을 이메일(미리 채움) 고치기, 또는 '보냈어요'(복사) 표시 */
export function updatePreLink(projectId: string, input: { respondentName?: string | null; respondentEmail?: string | null; shared?: boolean }): void {
  const session = requirePreSession(projectId);
  const invite = currentInvite(session.id);
  if (!invite) throw new AppError("NO_LINK", "아직 링크가 없어요. 링크를 먼저 만들어 주세요.", { status: 400 });
  const patch: Partial<InterviewInviteRow> = {};
  if (input.respondentName !== undefined) patch.respondentName = cleanName(input.respondentName);
  if (input.respondentEmail !== undefined) patch.respondentEmail = cleanEmail(input.respondentEmail);
  if (input.shared && !invite.sharedAt) patch.sharedAt = Date.now();
  if (!Object.keys(patch).length) return;
  getDb().update(interviewInvites).set(patch).where(eq(interviewInvites.id, invite.id)).run();
  touchProject(projectId);
}

// ───────────────────────── 답 쓰기(담당자·출연자 공통) ─────────────────────────

/** 답변지가 없으면 만든다(담당자가 먼저 적는 경우 — 무효 링크 자리에 걸어 둔다) */
function ensureSheetRun(session: InterviewSessionRow): InterviewRunRow {
  const cur = sheetRun(session.id);
  if (cur) return cur;
  const now = Date.now();
  let invite = currentInvite(session.id);
  if (!invite) {
    invite = {
      id: newId("ivi"),
      sessionId: session.id,
      token: tokenOf(),
      expiresAt: now,
      maxUses: 0,
      useCount: 0,
      createdAt: now,
      respondentName: null,
      respondentEmail: null,
      revokedAt: now,
      sharedAt: null,
    };
    getDb().insert(interviewInvites).values(invite).run();
  }
  const run: InterviewRunRow = {
    id: newId("ivr"),
    inviteId: invite.id,
    sessionId: session.id,
    projectId: session.projectId,
    name: invite.respondentName ?? "",
    consentedAt: 0,
    status: "in_progress",
    startedAt: now,
    completedAt: null,
    manuscriptEmail: null,
    lastStep: null,
    lastSavedAt: null,
  };
  getDb().insert(interviewRuns).values(run).run();
  return run;
}

interface AnswerPatch {
  text?: string;
  skipped?: boolean;
  speech?: "done" | "failed" | null;
}

/** 칸 하나의 답을 쓴다(없으면 만든다). 반환: 저장 시각 */
function writeAnswer(session: InterviewSessionRow, run: InterviewRunRow, key: string, patch: AnswerPatch): number {
  const parsed = parseItemKey(key);
  if (!parsed) throw new AppError("VALIDATION", "질문을 찾을 수 없어요.", { status: 400 });
  const now = Date.now();
  const set: Partial<InterviewAnswerRow> = {};
  if (patch.text !== undefined) {
    set.answerText = patch.text.slice(0, ANSWER_MAX);
    set.answerUpdatedAt = now;
    if (patch.text.trim()) set.skipped = false;
  }
  if (patch.skipped !== undefined) set.skipped = patch.skipped;
  if (patch.speech !== undefined) set.speechStatus = patch.speech;
  if (parsed.kind === "followup") {
    const f = followupOf(session, parsed.followupId);
    if (f.runId !== run.id) throw new AppError("NOT_FOUND", "꼬리 질문을 찾을 수 없어요.", { status: 404 });
    if (Object.keys(set).length) getDb().update(interviewAnswers).set(set).where(eq(interviewAnswers.id, f.id)).run();
    return now;
  }
  const q = questionOf(session, parsed.questionId);
  const own = getDb()
    .select()
    .from(interviewAnswers)
    .where(and(eq(interviewAnswers.runId, run.id), eq(interviewAnswers.questionId, q.id), eq(interviewAnswers.kind, "script")))
    .get();
  if (own) {
    if (Object.keys(set).length) getDb().update(interviewAnswers).set(set).where(eq(interviewAnswers.id, own.id)).run();
    return now;
  }
  getDb()
    .insert(interviewAnswers)
    .values({
      id: newId("iva"),
      runId: run.id,
      questionId: q.id,
      position: q.position,
      kind: "script",
      prompt: q.prompt,
      limitSec: PRE_LIMIT_SEC,
      attempt: 1,
      mediaId: null,
      createdAt: now,
      answerText: set.answerText ?? null,
      skipped: set.skipped ?? false,
      speechStatus: set.speechStatus ?? null,
      answerUpdatedAt: set.answerUpdatedAt ?? null,
    })
    .run();
  return now;
}

/** 담당자가 답을 직접 적거나 붙여넣기 */
export function managerWriteAnswer(projectId: string, key: string, text: string): void {
  const session = requirePreSession(projectId);
  getSqlite().transaction(() => {
    const run = ensureSheetRun(session);
    writeAnswer(session, run, key, { text });
  })();
  touchProject(projectId);
}

function followupCount(runId: string): number {
  return answersOf(runId).filter((a) => a.kind === "followup").length;
}

/** 꼬리 질문 줄을 부모 질문 바로 아래에 넣는다 — 이미 있으면(동시에 두 번 눌렀을 때) 넣지 않는다 */
function insertFollowup(session: InterviewSessionRow, run: InterviewRunRow, q: InterviewQuestionRow, prompt: string, opts: { max: number | null }): InterviewAnswerRow | null {
  let created: InterviewAnswerRow | null = null;
  getSqlite().transaction(() => {
    const rows = answersOf(run.id);
    if (rows.some((a) => a.kind === "followup" && a.questionId === q.id)) return;
    if (opts.max !== null && rows.filter((a) => a.kind === "followup").length >= opts.max) return;
    const now = Date.now();
    created = {
      id: newId("iva"),
      runId: run.id,
      questionId: q.id,
      position: q.position,
      kind: "followup",
      prompt,
      limitSec: PRE_LIMIT_SEC,
      attempt: 1,
      mediaId: null,
      createdAt: now,
      answerText: null,
      skipped: false,
      speechStatus: null,
      answerUpdatedAt: null,
    };
    getDb().insert(interviewAnswers).values(created).run();
  })();
  void session;
  return created;
}

function itemFor(session: InterviewSessionRow, run: InterviewRunRow, key: string): PreItemDTO | null {
  return sheetItems(session, run).find((i) => i.key === key) ?? null;
}

/** 담당자의 '꼬리 질문' — 그 답으로 꼬리 질문 1개를 만들어 바로 아래에 넣는다(질문마다 1개) */
export async function managerAddFollowup(projectId: string, questionId: string): Promise<PreItemDTO> {
  const session = requirePreSession(projectId);
  const q = questionOf(session, questionId);
  if (!preAiReady()) throw new AppError("AI_NOT_CONFIGURED", "AI 꼬리 질문은 AI 연결 후 쓸 수 있어요.", { status: 400 });
  const run = sheetRun(session.id);
  const item = run ? itemFor(session, run, scriptKey(q.id)) : null;
  if (!run || !item || !item.answer.trim()) throw new AppError("NO_ANSWER", "답을 먼저 적어야 꼬리 질문을 만들 수 있어요.", { status: 400 });
  if (answersOf(run.id).some((a) => a.kind === "followup" && a.questionId === q.id)) {
    throw new AppError("FOLLOWUP_EXISTS", "이 질문에는 이미 꼬리 질문이 있어요.", { status: 409 });
  }
  const text = await makeFollowupQuestion(q.prompt, maskContacts(item.answer));
  if (!text) throw new AppError("FOLLOWUP_EMPTY", "꼬리 질문을 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.", { status: 502 });
  const created = insertFollowup(session, run, q, text, { max: null });
  if (!created) throw new AppError("FOLLOWUP_EXISTS", "이 질문에는 이미 꼬리 질문이 있어요.", { status: 409 });
  touchProject(projectId);
  return itemFor(session, run, followupKey((created as InterviewAnswerRow).id))!;
}

// ───────────────────────── 출연자(토큰) ─────────────────────────

interface PreAccess {
  invite: InterviewInviteRow;
  session: InterviewSessionRow;
  state: "open" | "expired" | "used" | "revoked";
}

/** 사전 인터뷰 링크인지 확인 — 화상 답변 링크이거나 없는 토큰이면 404 */
export function preAccess(token: string): PreAccess {
  const invite = getInviteByToken(token);
  if (!invite) throw new AppError("NOT_FOUND", "링크가 올바르지 않아요.", { status: 404 });
  const session = getDb().select().from(interviewSessions).where(eq(interviewSessions.id, invite.sessionId)).get();
  if (!session || session.mode !== "pre") throw new AppError("NOT_FOUND", "링크가 올바르지 않아요.", { status: 404 });
  return { invite, session, state: inviteState(invite) };
}

function requireOpen(token: string): { invite: InterviewInviteRow; session: InterviewSessionRow } {
  const { invite, session, state } = preAccess(token);
  if (state === "revoked") throw new AppError("INVITE_REVOKED", "새 링크로 바뀐 링크예요. 담당자에게 받은 새 링크로 열어 주세요.", { status: 410 });
  if (state === "expired") throw new AppError("INVITE_EXPIRED", "기간이 지난 링크예요. 담당자에게 새 링크를 받아 주세요.", { status: 410 });
  if (state === "used") throw new AppError("INVITE_USED", "이미 사용한 링크예요.", { status: 410 });
  return { invite, session };
}

/** 동의하고 시작한 답변지 — 보낸 뒤에는 고칠 수 없다 */
function requireActiveRun(token: string): { invite: InterviewInviteRow; session: InterviewSessionRow; run: InterviewRunRow } {
  const { invite, session } = requireOpen(token);
  const run = sheetRun(session.id);
  if (!run || run.inviteId !== invite.id || run.consentedAt <= 0) throw new AppError("NOT_STARTED", "동의하고 시작한 뒤 답할 수 있어요.", { status: 409 });
  if (run.status === "completed") throw new AppError("RUN_CLOSED", "이미 보낸 답변이에요.", { status: 409 });
  return { invite, session, run };
}

export function publicPreState(token: string): PrePublicStateDTO {
  const { invite, session, state } = preAccess(token);
  const channel = channelOf(session);
  const questions = listQuestions(session.id);
  const base = {
    state,
    channel,
    questionCount: questions.length,
    minutes: estimateMinutes(questions.length),
    speechReady: speechReady(),
  };
  if (state !== "open") {
    return { ...base, respondentName: "", needsName: false, items: [], run: null, followup: { enabled: false, max: 0, used: 0 } };
  }
  const run = sheetRun(session.id);
  const own = run && run.inviteId === invite.id ? run : undefined;
  const consented = Boolean(own && own.consentedAt > 0);
  const name = (own?.name || invite.respondentName || "").trim();
  return {
    ...base,
    respondentName: name,
    needsName: !name,
    // 동의 전에는 질문 문구만(답은 담당자가 미리 적었을 수 있어 동의 뒤에 보인다)
    items: buildItems(questions, consented && own ? answersOf(own.id) : []).map((item) => (consented ? item : { ...item, answer: "", skipped: false, speech: null, updatedAt: null })),
    run: own
      ? {
          status: own.status,
          consented,
          lastStep: own.lastStep,
          email: own.manuscriptEmail ?? invite.respondentEmail ?? "",
          completedAt: own.completedAt,
        }
      : null,
    followup: { enabled: session.followupEnabled && preAiReady(), max: session.followupMax, used: own ? followupCount(own.id) : 0 },
  };
}

/** 동의하고 시작 — 답변지가 있으면 이어서(같은 링크로 다시 열기), 없으면 만든다 */
export function joinPre(token: string, input: { name?: string | null; consent: boolean }): PrePublicStateDTO {
  const { invite, session } = requireOpen(token);
  if (!input.consent) throw new AppError("CONSENT_REQUIRED", "두 가지에 모두 동의해야 시작할 수 있어요.", { status: 400 });
  const now = Date.now();
  getSqlite().transaction(() => {
    const run = sheetRun(session.id);
    const name = cleanName(input.name) ?? cleanName(run?.name) ?? cleanName(invite.respondentName);
    if (!name) throw new AppError("VALIDATION", "이름을 적어 주세요.", { status: 400 });
    if (run) {
      if (run.status === "completed") return;
      getDb()
        .update(interviewRuns)
        .set({ inviteId: invite.id, name, consentedAt: run.consentedAt > 0 ? run.consentedAt : now })
        .where(eq(interviewRuns.id, run.id))
        .run();
    } else {
      getDb()
        .insert(interviewRuns)
        .values({
          id: newId("ivr"),
          inviteId: invite.id,
          sessionId: session.id,
          projectId: session.projectId,
          name,
          consentedAt: now,
          status: "in_progress",
          startedAt: now,
          completedAt: null,
          manuscriptEmail: null,
          lastStep: null,
          lastSavedAt: null,
        })
        .run();
    }
    getDb()
      .update(interviewInvites)
      .set({ useCount: invite.useCount + 1 })
      .where(eq(interviewInvites.id, invite.id))
      .run();
  })();
  touchProject(session.projectId);
  return publicPreState(token);
}

/** 자동 저장 — 칸의 답(또는 건너뜀)과 지금 보는 단계 */
export function saveRespondentAnswer(token: string, input: { key?: string | null; text?: string; skipped?: boolean; step?: string | null }): { savedAt: number } {
  const { session, run } = requireActiveRun(token);
  const now = Date.now();
  getSqlite().transaction(() => {
    if (input.key) writeAnswer(session, run, input.key, { text: input.text, skipped: input.skipped });
    const step = input.step && (input.step === CONFIRM_STEP || parseItemKey(input.step)) ? input.step : undefined;
    getDb()
      .update(interviewRuns)
      .set({ lastSavedAt: now, ...(step ? { lastStep: step } : {}) })
      .where(eq(interviewRuns.id, run.id))
      .run();
  })();
  return { savedAt: now };
}

/** '말로 답하기' 받아쓰기 결과 표시(녹음은 저장하지 않는다) */
export function markSpeech(token: string, key: string, status: "done" | "failed"): void {
  const { session, run } = requireActiveRun(token);
  writeAnswer(session, run, key, { speech: status });
}

/**
 * 진행 모드의 AI 꼬리 질문 — 세션에서 켜져 있고 답이 충분하면 1개를 만들어 다음 칸으로 끼운다.
 * 질문마다 최대 1개, 세션 전체 최대 followupMax 개. 키 없음·데모면 만들지 않는다(null).
 */
export async function respondentFollowup(token: string, questionId: string): Promise<PreItemDTO | null> {
  const { session, run } = requireActiveRun(token);
  const q = questionOf(session, questionId);
  const rows = answersOf(run.id);
  const own = rows.find((a) => a.kind === "script" && a.questionId === q.id);
  const allowed = canInsertFollowup({
    enabled: session.followupEnabled,
    aiReady: preAiReady(),
    kind: "script",
    answer: own?.answerText ?? "",
    hasFollowup: rows.some((a) => a.kind === "followup" && a.questionId === q.id),
    used: rows.filter((a) => a.kind === "followup").length,
    max: session.followupMax,
  });
  if (!allowed) return null;
  let text: string | null = null;
  try {
    text = await makeFollowupQuestion(q.prompt, maskContacts(own!.answerText ?? ""));
  } catch (err) {
    console.warn("[pre-interview] 꼬리 질문을 만들지 못했어요", err instanceof Error ? err.message : err);
    return null;
  }
  if (!text) return null;
  const created = insertFollowup(session, run, q, text, { max: session.followupMax });
  if (!created) return null;
  return itemFor(session, run, followupKey((created as InterviewAnswerRow).id));
}

/** 답변 보내기 — 원고 받을 이메일을 확인하고 답변지를 마친다(같은 요청을 다시 받아도 같은 결과) */
export function submitPre(token: string, email: string): PrePublicStateDTO {
  const { invite, session } = requireOpen(token);
  const run = sheetRun(session.id);
  if (!run || run.inviteId !== invite.id || run.consentedAt <= 0) throw new AppError("NOT_STARTED", "동의하고 시작한 뒤 보낼 수 있어요.", { status: 409 });
  if (run.status === "completed") return publicPreState(token);
  const clean = email.trim();
  if (!isEmail(clean)) throw new AppError("VALIDATION", "이메일 주소를 확인해 주세요.", { status: 400 });
  const now = Date.now();
  getDb()
    .update(interviewRuns)
    .set({ status: "completed", completedAt: now, manuscriptEmail: clean.slice(0, 254), lastStep: CONFIRM_STEP, lastSavedAt: now })
    .where(eq(interviewRuns.id, run.id))
    .run();
  touchProject(session.projectId);
  logEvent({ projectId: session.projectId, type: "pre_interview.submitted", level: "success", message: "사전 인터뷰 답변이 도착했어요" });
  return publicPreState(token);
}

// ───────────────────────── 정리용 ─────────────────────────

/** 프로젝트의 사전 인터뷰 칸(노트 만들기·내보내기용) */
export function preItemsForProject(projectId: string): { session: InterviewSessionRow | null; items: PreItemDTO[] } {
  const session = getPreSession(projectId) ?? null;
  return { session, items: session ? sheetItems(session) : [] };
}

/** 테스트용 — 프로젝트의 사전 인터뷰 링크 토큰 전부(무효 포함) */
export function invitesForSession(sessionId: string): InterviewInviteRow[] {
  return getDb().select().from(interviewInvites).where(inArray(interviewInvites.sessionId, [sessionId])).orderBy(asc(interviewInvites.createdAt)).all();
}
