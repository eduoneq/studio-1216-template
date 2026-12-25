import "server-only";
import { z } from "zod";
import { autoSttProvider, followupReady, makeFollowup, ttsReady } from "./live";
import {
  answerOwnedByToken,
  countFollowups,
  finishRun,
  getInviteByToken,
  inviteState,
  joinInvite,
  listQuestions,
  openAnswer,
  requireOpenRun,
  requireSession,
} from "./repo";
import { acceptRemoteUpload, receiveUpload } from "@/lib/media/upload";
import { getMedia } from "@/lib/media/repo";
import { blobEnabled, mediaDir, sanitizeExt } from "@/lib/server/storage";
import { AppError } from "@/lib/server/errors";
import { getConfig } from "@/lib/server/config";
import { SERVERLESS_BODY_LIMIT } from "@/lib/server/storage";
import { ANSWER_FORMATS, isAnswerFormat, type AnswerFormat } from "./recording-format";

export function publicSession(token: string) {
  const invite = getInviteByToken(token);
  if (!invite) return null;
  const session = requireSession(invite.sessionId);
  const state = inviteState(invite);
  return {
    state,
    /** video(화상 답변) · pre(사전 인터뷰) — 출연자 화면이 이 값으로 갈린다 */
    mode: session.mode,
    /** 사전 인터뷰: 링크를 만들 때 고정한 채널(화상 답변은 null) */
    channel: session.channelName ? { name: session.channelName, slug: session.channelSlug ?? "", email: session.channelEmail ?? "" } : null,
    title: session.title,
    intro: session.intro,
    expiresAt: invite.expiresAt,
    questions: listQuestions(session.id).map((q) => ({ id: q.id, prompt: q.prompt, limitSec: q.limitSec })),
    followupEnabled: session.followupEnabled,
    followupMax: session.followupMax,
    followupReady: followupReady(),
    tts: ttsReady() ? "openai" : "browser",
  };
}

export function join(token: string, name: string, consent: boolean) {
  const { run, session, questions } = joinInvite(token, name, consent);
  return {
    runId: run.id,
    title: session.title,
    intro: session.intro,
    questions: questions.map((q) => ({ id: q.id, prompt: q.prompt, limitSec: q.limitSec })),
    followupEnabled: session.followupEnabled && followupReady(),
    followupMax: session.followupMax,
    followupLabel: session.followupEnabled && !followupReady() ? "연결 필요" : null,
    tts: ttsReady() ? "openai" : "browser",
  };
}

const AnswerBody = z.object({
  prompt: z.string().min(1).max(300),
  limitSec: z.number().int().min(15).max(600),
  kind: z.enum(["script", "followup"]).default("script"),
  questionId: z.string().nullable().optional(),
  attempt: z.number().int().min(1).max(2).default(1),
  size: z.number().int().nonnegative(),
  /** 실제 녹화 형식(확장자). 이 값을 보내지 않던 예전 화면은 WebM 으로만 녹화했다 */
  format: z.unknown().optional(),
});

/**
 * 답변 녹화 형식 — 허용 목록(webm·mp4)만 받는다. 저장 경로·원본 이름·재생 Content-Type 이 이 확장자를 따른다.
 * 값이 없으면 webm(형식을 보내지 않던 예전 화면은 WebM 으로만 녹화했다).
 */
export function requireAnswerFormat(raw: unknown): AnswerFormat {
  if (raw === undefined || raw === null || raw === "") return "webm";
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : raw;
  if (isAnswerFormat(value)) return value;
  throw new AppError("UNSUPPORTED_RECORDING", `받을 수 없는 녹화 형식이에요. ${ANSWER_FORMATS.map((f) => f.toUpperCase()).join("·")} 녹화만 받아요.`, { status: 415 });
}

export function beginAnswer(token: string, runId: string, raw: unknown) {
  const body = AnswerBody.parse(raw);
  const format = requireAnswerFormat(body.format);
  const { run, session } = requireOpenRun(token, runId);
  if (body.kind === "followup") {
    if (!session.followupEnabled || !followupReady()) throw new AppError("FOLLOWUP_OFF", "AI 꼬리질문은 연결 후 쓸 수 있어요.", { status: 400 });
    if (countFollowups(run.id) >= session.followupMax) throw new AppError("FOLLOWUP_LIMIT", "꼬리질문 횟수를 모두 썼어요.", { status: 400 });
  }
  if (process.env.VERCEL && !blobEnabled() && body.size > SERVERLESS_BODY_LIMIT) {
    throw new AppError("NEEDS_BLOB", "녹화가 너무 커서 지금은 보낼 수 없어요. 다시 답하기로 조금 짧게 답해 주세요.", { status: 400 });
  }
  const opened = openAnswer({
    token,
    runId,
    prompt: body.prompt,
    limitSec: body.limitSec,
    kind: body.kind,
    questionId: body.questionId ?? null,
    attempt: body.attempt,
    sizeBytes: body.size,
    format,
  });
  const useBlob = blobEnabled();
  // 받을 자리의 확장자는 슬롯에 저장된 확장자(원본 이름에서 정한 값) — Blob 토큰 발급(/api/blob/upload)도 같은 값으로 경로를 확인한다
  const relative = `${mediaDir(run.projectId, opened.mediaId)}/original.${sanitizeExt(opened.ext)}`;
  return {
    answerId: opened.answer.id,
    mediaId: opened.mediaId,
    format,
    uploadMode: useBlob ? "blob" : "put",
    uploadUrl: useBlob ? null : `/api/i/${token}/runs/${runId}/answers/${opened.answer.id}/file`,
    blobPath: useBlob ? `studio/${relative}` : null,
  };
}

function sttOpts() {
  const provider = autoSttProvider();
  return { autoTranscribe: Boolean(provider), provider: provider ?? undefined, language: getConfig().stt.language };
}

export async function putAnswer(token: string, runId: string, answerId: string, req: Request) {
  requireOpenRun(token, runId);
  const answer = answerOwnedByToken(token, answerId);
  if (!answer.mediaId) throw new AppError("NO_MEDIA", "녹화를 받을 자리가 없어요. 다시 시도해 주세요.", { status: 400 });
  const len = req.headers.get("content-length");
  await receiveUpload(answer.mediaId, req.body, { contentLength: len ? Number(len) : null, ...sttOpts() });
  return { ok: true };
}

export async function completeAnswer(token: string, runId: string, answerId: string, bytes: number) {
  requireOpenRun(token, runId);
  const answer = answerOwnedByToken(token, answerId);
  if (!answer.mediaId) throw new AppError("NO_MEDIA", "녹화를 받을 자리가 없어요. 다시 시도해 주세요.", { status: 400 });
  // 앞선 '다 올렸어요' 요청을 이미 받았는데 응답만 못 받고 다시 보낸 경우 — 같은 결과를 돌려준다
  const media = getMedia(answer.mediaId);
  if (media && (media.status === "processing" || media.status === "ready")) return { ok: true };
  await acceptRemoteUpload(answer.mediaId, { bytes, ...sttOpts() });
  return { ok: true };
}

export async function follow(token: string, runId: string, answerId: string) {
  const { session, run } = requireOpenRun(token, runId);
  if (!session.followupEnabled) return { followup: null, state: "off" as const, label: null };
  if (!followupReady()) return { followup: null, state: "off" as const, label: "연결 필요" };
  if (countFollowups(run.id) >= session.followupMax) return { followup: null, state: "off" as const, label: null };
  const answer = answerOwnedByToken(token, answerId);
  if (!answer.mediaId) return { followup: null, state: "off" as const, label: null };
  const text = await makeFollowup(answer.prompt, answer.mediaId);
  return { followup: text, state: text ? ("ready" as const) : ("skipped" as const), label: null };
}

export function closeRun(token: string, runId: string) {
  const run = finishRun(token, runId);
  return { status: run.status };
}
