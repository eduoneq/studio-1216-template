import "server-only";
import { and, asc, desc, eq } from "drizzle-orm";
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
import { createMediaSlot } from "@/lib/media/repo";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { newId } from "@/lib/server/ids";
import { customAlphabet } from "nanoid";
import { isAnswerFormat, type AnswerFormat } from "./recording-format";
import { advanceGuestStage } from "@/lib/guests/auto-stage";

const tokenOf = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ", 32);

export interface QuestionInput {
  prompt: string;
  limitSec: number;
}

export interface SessionInput {
  title: string;
  intro: string;
  followupEnabled: boolean;
  followupMax: number;
  questions: QuestionInput[];
}

function cleanQuestions(questions: QuestionInput[]): QuestionInput[] {
  const out = questions
    .map((q) => ({ prompt: q.prompt.trim().slice(0, 300), limitSec: Math.round(q.limitSec) }))
    .filter((q) => q.prompt.length > 0);
  if (!out.length) throw new AppError("VALIDATION", "질문을 하나 이상 적어야 저장할 수 있어요.", { status: 400 });
  if (out.length > 20) throw new AppError("VALIDATION", "질문은 20개까지 넣을 수 있어요.", { status: 400 });
  for (const q of out) {
    if (q.limitSec < 15 || q.limitSec > 600) throw new AppError("VALIDATION", "답변 시간은 15초에서 600초(10분) 사이로 정할 수 있어요.", { status: 400 });
  }
  return out;
}

/** 방식별 목록 — 기본은 화상 답변(video). 사전 인터뷰(pre)는 lib/pre-interview 가 따로 읽는다 */
export function listSessions(projectId: string, mode: InterviewSessionRow["mode"] = "video"): InterviewSessionRow[] {
  return getDb()
    .select()
    .from(interviewSessions)
    .where(and(eq(interviewSessions.projectId, projectId), eq(interviewSessions.mode, mode)))
    .orderBy(desc(interviewSessions.createdAt))
    .all();
}

export function listQuestions(sessionId: string): InterviewQuestionRow[] {
  return getDb().select().from(interviewQuestions).where(eq(interviewQuestions.sessionId, sessionId)).orderBy(asc(interviewQuestions.position)).all();
}

export function listInvites(sessionId: string): InterviewInviteRow[] {
  return getDb().select().from(interviewInvites).where(eq(interviewInvites.sessionId, sessionId)).orderBy(desc(interviewInvites.createdAt)).all();
}

export function listRuns(sessionId: string): InterviewRunRow[] {
  return getDb().select().from(interviewRuns).where(eq(interviewRuns.sessionId, sessionId)).orderBy(desc(interviewRuns.startedAt)).all();
}

export function listAnswers(runId: string): InterviewAnswerRow[] {
  return getDb().select().from(interviewAnswers).where(eq(interviewAnswers.runId, runId)).orderBy(asc(interviewAnswers.position), asc(interviewAnswers.attempt)).all();
}

export function getSession(id: string): InterviewSessionRow | undefined {
  return getDb().select().from(interviewSessions).where(eq(interviewSessions.id, id)).get();
}

export function requireSession(id: string): InterviewSessionRow {
  const row = getSession(id);
  if (!row) throw new AppError("NOT_FOUND", "화상 답변을 찾을 수 없어요.", { status: 404 });
  return row;
}

export function getInviteByToken(token: string): InterviewInviteRow | undefined {
  return getDb().select().from(interviewInvites).where(eq(interviewInvites.token, token)).get();
}

export function getRun(id: string): InterviewRunRow | undefined {
  return getDb().select().from(interviewRuns).where(eq(interviewRuns.id, id)).get();
}

export function getAnswer(id: string): InterviewAnswerRow | undefined {
  return getDb().select().from(interviewAnswers).where(eq(interviewAnswers.id, id)).get();
}

export function getAnswerByMedia(mediaId: string): InterviewAnswerRow | undefined {
  return getDb().select().from(interviewAnswers).where(eq(interviewAnswers.mediaId, mediaId)).get();
}

export function saveSession(projectId: string, input: SessionInput, sessionId?: string): InterviewSessionRow {
  requireProject(projectId);
  const title = input.title.trim().slice(0, 80);
  if (!title) throw new AppError("VALIDATION", "화상 답변 이름을 적어야 저장할 수 있어요.", { status: 400 });
  const questions = cleanQuestions(input.questions);
  const followupMax = Math.min(3, Math.max(1, Math.round(input.followupMax) || 1));
  const now = Date.now();
  const intro = input.intro.trim().slice(0, 500);
  let id = sessionId;
  getSqlite().transaction(() => {
    if (id) {
      const cur = getSession(id);
      if (!cur || cur.projectId !== projectId || cur.mode !== "video") throw new AppError("NOT_FOUND", "화상 답변을 찾을 수 없어요.", { status: 404 });
      getDb()
        .update(interviewSessions)
        .set({ title, intro, followupEnabled: input.followupEnabled, followupMax, updatedAt: now })
        .where(eq(interviewSessions.id, id))
        .run();
      getDb().delete(interviewQuestions).where(eq(interviewQuestions.sessionId, id)).run();
    } else {
      id = newId("ivs");
      getDb()
        .insert(interviewSessions)
        .values({ id, projectId, title, intro, followupEnabled: input.followupEnabled, followupMax, createdAt: now, updatedAt: now })
        .run();
    }
    questions.forEach((q, i) => {
      getDb()
        .insert(interviewQuestions)
        .values({ id: newId("ivq"), sessionId: id!, position: i, prompt: q.prompt, limitSec: q.limitSec })
        .run();
    });
  })();
  touchProject(projectId);
  return requireSession(id!);
}

export function createInvite(sessionId: string, opts: { days: number; once: boolean }): InterviewInviteRow {
  const session = requireSession(sessionId);
  const days = Math.min(30, Math.max(1, Math.round(opts.days) || 7));
  const now = Date.now();
  const row: InterviewInviteRow = {
    id: newId("ivi"),
    sessionId,
    token: tokenOf(),
    expiresAt: now + days * 86_400_000,
    maxUses: opts.once ? 1 : null,
    useCount: 0,
    createdAt: now,
    respondentName: null,
    respondentEmail: null,
    revokedAt: null,
    sharedAt: null,
  };
  getDb().insert(interviewInvites).values(row).run();
  touchProject(session.projectId);
  return row;
}

export function inviteState(invite: InterviewInviteRow, now = Date.now()): "expired" | "used" | "open" | "revoked" {
  // 사전 인터뷰의 '링크 다시 만들기'로 바뀐 이전 링크
  if (invite.revokedAt) return "revoked";
  if (invite.expiresAt <= now) return "expired";
  if (invite.maxUses !== null && invite.useCount >= invite.maxUses) return "used";
  return "open";
}

export function joinInvite(token: string, name: string, consent: boolean): { run: InterviewRunRow; session: InterviewSessionRow; questions: InterviewQuestionRow[] } {
  const trimmed = name.trim().slice(0, 40);
  if (trimmed.length < 1) throw new AppError("VALIDATION", "이름을 적어야 참여할 수 있어요.", { status: 400 });
  if (!consent) throw new AppError("CONSENT_REQUIRED", "녹화와 받아쓰기에 동의해야 참여할 수 있어요.", { status: 400 });
  const invite = getInviteByToken(token);
  if (!invite) throw new AppError("NOT_FOUND", "초대 링크가 올바르지 않아요.", { status: 404 });
  const state = inviteState(invite);
  if (state === "expired") throw new AppError("INVITE_EXPIRED", "기간이 지난 초대 링크예요.", { status: 410 });
  if (state === "used") throw new AppError("INVITE_USED", "이미 사용한 초대 링크예요.", { status: 410 });
  if (state === "revoked") throw new AppError("INVITE_REVOKED", "새 링크로 바뀐 초대 링크예요.", { status: 410 });
  const session = requireSession(invite.sessionId);
  // 사전 인터뷰 링크는 화상 답변으로 참여하지 않는다(/api/i/[token]/pre)
  if (session.mode !== "video") throw new AppError("NOT_FOUND", "초대 링크가 올바르지 않아요.", { status: 404 });
  const questions = listQuestions(session.id);
  const now = Date.now();
  const run: InterviewRunRow = {
    id: newId("ivr"),
    inviteId: invite.id,
    sessionId: session.id,
    projectId: session.projectId,
    name: trimmed,
    consentedAt: now,
    status: "in_progress",
    startedAt: now,
    completedAt: null,
    manuscriptEmail: null,
    lastStep: null,
    lastSavedAt: null,
  };
  getSqlite().transaction(() => {
    const fresh = getInviteByToken(token);
    if (!fresh || inviteState(fresh) !== "open") throw new AppError("INVITE_USED", "이미 사용한 초대 링크예요.", { status: 410 });
    getDb().insert(interviewRuns).values(run).run();
    getDb()
      .update(interviewInvites)
      .set({ useCount: fresh.useCount + 1 })
      .where(eq(interviewInvites.id, fresh.id))
      .run();
  })();
  return { run, session, questions };
}

export function requireOpenRun(token: string, runId: string): { run: InterviewRunRow; invite: InterviewInviteRow; session: InterviewSessionRow } {
  const invite = getInviteByToken(token);
  if (!invite) throw new AppError("NOT_FOUND", "초대 링크가 올바르지 않아요.", { status: 404 });
  const run = getRun(runId);
  if (!run || run.inviteId !== invite.id) throw new AppError("NOT_FOUND", "참여 기록을 찾을 수 없어요.", { status: 404 });
  if (run.status !== "in_progress") throw new AppError("RUN_CLOSED", "이미 끝난 화상 답변이에요.", { status: 409 });
  const session = requireSession(run.sessionId);
  if (session.mode !== "video") throw new AppError("NOT_FOUND", "참여 기록을 찾을 수 없어요.", { status: 404 });
  return { run, invite, session };
}

export function openAnswer(input: {
  token: string;
  runId: string;
  prompt: string;
  limitSec: number;
  kind: "script" | "followup";
  questionId: string | null;
  attempt: number;
  sizeBytes: number;
  /** 실제 녹화 형식(확장자) — 허용 목록(webm·mp4)만. 기본 webm */
  format?: AnswerFormat;
}): { answer: InterviewAnswerRow; mediaId: string; ext: string } {
  const { run } = requireOpenRun(input.token, input.runId);
  const prompt = input.prompt.trim().slice(0, 300);
  if (!prompt) throw new AppError("VALIDATION", "질문이 없어요.", { status: 400 });
  const format = input.format ?? "webm";
  if (!isAnswerFormat(format)) throw new AppError("UNSUPPORTED_RECORDING", "받을 수 없는 녹화 형식이에요.", { status: 415 });
  const attempt = input.attempt === 2 ? 2 : 1;
  const prior = listAnswers(run.id);
  const same = prior.filter((a) => a.kind === input.kind && a.prompt === prompt);
  if (same.some((a) => a.attempt >= attempt && a.mediaId)) {
    throw new AppError("ANSWER_EXISTS", "이 질문의 답변은 이미 보냈어요.", { status: 409 });
  }
  const position = prior.reduce((m, a) => Math.max(m, a.position), -1) + 1;
  const media = createMediaSlot({
    projectId: run.projectId,
    // 확장자가 저장 경로(original.<ext>)·재생 Content-Type·받아쓰기 파일 이름을 정한다
    originalName: `질문${position + 1}-${run.name}.${format}`,
    sizeBytes: input.sizeBytes,
  });
  const answer: InterviewAnswerRow = {
    id: newId("iva"),
    runId: run.id,
    questionId: input.questionId,
    position,
    kind: input.kind,
    prompt,
    limitSec: Math.min(600, Math.max(15, input.limitSec)),
    attempt,
    mediaId: media.id,
    createdAt: Date.now(),
    answerText: null,
    skipped: false,
    speechStatus: null,
    answerUpdatedAt: null,
  };
  getDb().insert(interviewAnswers).values(answer).run();
  return { answer, mediaId: media.id, ext: media.ext };
}

export function finishRun(token: string, runId: string): InterviewRunRow {
  // 마치기 요청을 이미 받았는데 응답만 못 받고 다시 보낸 경우 — 끝난 참여를 그대로 돌려준다
  const invite = getInviteByToken(token);
  const done = getRun(runId);
  if (invite && done && done.inviteId === invite.id && done.status === "completed") return done;
  const { run } = requireOpenRun(token, runId);
  const now = Date.now();
  getDb().update(interviewRuns).set({ status: "completed", completedAt: now }).where(eq(interviewRuns.id, run.id)).run();
  touchProject(run.projectId);
  advanceGuestStage(run.projectId, "script_shoot", "화상 답변(사전 인터뷰)을 마쳤어요");
  return { ...run, status: "completed", completedAt: now };
}

export function countFollowups(runId: string): number {
  return listAnswers(runId).filter((a) => a.kind === "followup" && a.attempt === 1).length;
}

export function runsForProject(projectId: string): InterviewRunRow[] {
  return getDb().select().from(interviewRuns).where(eq(interviewRuns.projectId, projectId)).orderBy(desc(interviewRuns.startedAt)).all();
}

export function mediaBelongsToInvite(token: string, mediaId: string): boolean {
  const invite = getInviteByToken(token);
  if (!invite || !mediaId) return false;
  const runs = listRuns(invite.sessionId).filter((run) => run.inviteId === invite.id);
  return runs.some((run) => listAnswers(run.id).some((answer) => answer.mediaId === mediaId));
}

export function answerOwnedByToken(token: string, answerId: string): InterviewAnswerRow {
  const answer = getAnswer(answerId);
  if (!answer) throw new AppError("NOT_FOUND", "답변을 찾을 수 없어요.", { status: 404 });
  const run = getRun(answer.runId);
  const invite = getInviteByToken(token);
  if (!run || !invite || run.inviteId !== invite.id) throw new AppError("NOT_FOUND", "답변을 찾을 수 없어요.", { status: 404 });
  return answer;
}

export function latestAnswers(runId: string): InterviewAnswerRow[] {
  const grouped = new Map<string, InterviewAnswerRow>();
  for (const row of listAnswers(runId)) {
    const key = `${row.position}`;
    const prev = grouped.get(key);
    if (!prev || row.attempt >= prev.attempt) grouped.set(key, row);
  }
  return [...grouped.values()].sort((a, b) => a.position - b.position);
}
