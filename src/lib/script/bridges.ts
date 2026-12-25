import "server-only";
import { getDraftRow } from "@/lib/ai/repo";
import { latestAnswers, runsForProject } from "@/lib/interview/repo";
import { requireProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { getSegments, getTranscriptRowByMedia, loadProjectTranscripts, type LoadedTranscript } from "@/lib/transcripts/repo";
import { deliverScriptViaGoogle, deliveryPartial, googleDeliveryCapabilities, type DeliveryLogEntry, type DeliveryStep } from "@/lib/google/delivery";
import { getMailSummary, sendExports } from "@/lib/mail/service";
import type { DeliveryCapabilities, DeliveryLogKind, ScriptStage } from "@/lib/types";
import { isScriptStage } from "./shared";

/**
 * ④ 원고·전달의 입력·출력 어댑터 — 다른 단계가 만드는 데이터와 보내는 길을 이 파일 한 곳에 모은다.
 *
 *  입력 (지금은 이 앱에 이미 있는 데이터로 채운다)
 *   - 출연자 정보·채널 ........ ① 출연자 정보(출연 신청·확정) — 지금: 인터뷰의 인터뷰이·설명
 *   - 질문지(단계·질문) ........ ② 리서치·질문지 '준비' 탭의 채택 질문 — 지금: 정리 초안의 다음 질문(단계 없음)
 *   - 사전 인터뷰 답변·노트 .... ③ 사전 인터뷰 — 지금: 화상 답변의 질문과 받아쓰기
 *   - 전사문 .................. 녹음 받아쓰기 (화상 답변 녹화는 답변으로 따로 넣는다)
 *  출력
 *   - 구글 문서 만들기·편집 권한 공유, Gmail 임시보관함 ... 구글 계정 연결
 *   - 메일 보내기 ..... 구글 계정이면 Gmail(문서 PDF 첨부 + 링크), 아니면 메일 연결(SMTP, DOCX 첨부)
 *  구글 계정(src/lib/google/delivery.ts)과 메일 연결(src/lib/mail/service.ts)을 deliveryCapabilities() 한 모양으로 묶는다.
 *  아무것도 연결되지 않았으면 모두 false 이고, 화면은 보내기 버튼을 끄고 '설정으로 가기'를 보인다.
 *
 * 연락처·이메일은 AI 에 보내지 않는다: 출연자 정보는 이름·주제·하고 싶은 이야기만 담는다(pickGuest).
 */

export interface ScriptGuest {
  name: string | null;
  topic: string | null;
  /** 하고 싶은 이야기 */
  story: string | null;
}

export interface ScriptQuestion {
  stage: ScriptStage | null;
  question: string;
}

export interface ScriptAnswer {
  question: string;
  answer: string;
  /** pre_interview: 사전 인터뷰 답변 · video: 화상 답변 받아쓰기 */
  source: "pre_interview" | "video";
}

export interface ScriptNotes {
  summary: string;
  keyQuotes: Array<{ quote: string; use: string | null }>;
}

/** 정리 초안(전사문 정리)에서 가져오는 것 */
export interface ScriptDraftInfo {
  headline: string | null;
  overview: string | null;
  keyQuotes: string[];
}

export interface ScriptInputs {
  projectId: string;
  projectTitle: string;
  guest: ScriptGuest;
  channel: string | null;
  questionnaire: ScriptQuestion[];
  answers: ScriptAnswer[];
  notes: ScriptNotes | null;
  draft: ScriptDraftInfo | null;
  /** 전사문 (화상 답변 녹화 제외) */
  transcripts: LoadedTranscript[];
}

function clean(s: string | null | undefined): string | null {
  const v = (s ?? "").replace(/\s+/g, " ").trim();
  return v ? v : null;
}

/**
 * 출연자 정보에서 AI 에 보낼 항목만 고른다 — 연락처·이메일·링크·동의 기록은 버린다.
 * (① 출연자 정보가 연락처·이메일을 함께 돌려줘도 여기서 걸러진다)
 */
export function pickGuest(raw: { name?: unknown; topic?: unknown; story?: unknown } & Record<string, unknown>): ScriptGuest {
  const str = (v: unknown) => (typeof v === "string" ? clean(v) : null);
  return { name: str(raw.name), topic: str(raw.topic), story: str(raw.story) };
}

/** 질문지 — 단계 꼬리표가 없거나 모르는 값이면 null */
export function pickQuestions(raw: Array<{ stage?: unknown; question?: unknown }>): ScriptQuestion[] {
  return raw.flatMap((q) => {
    const question = typeof q.question === "string" ? clean(q.question) : null;
    return question ? [{ stage: isScriptStage(q.stage) ? q.stage : null, question }] : [];
  });
}

function videoAnswers(projectId: string): { answers: ScriptAnswer[]; mediaIds: Set<string>; respondent: string | null } {
  const answers: ScriptAnswer[] = [];
  const mediaIds = new Set<string>();
  let respondent: string | null = null;
  // 최근 응답부터 — 같은 질문에 여러 번 답했으면 마지막 시도만
  for (const run of runsForProject(projectId)) {
    respondent ??= clean(run.name);
    for (const a of latestAnswers(run.id)) {
      if (!a.mediaId) continue;
      mediaIds.add(a.mediaId);
      const t = getTranscriptRowByMedia(a.mediaId);
      if (!t) continue;
      const text = getSegments(t.id)
        .map((s) => s.text.trim())
        .filter(Boolean)
        .join(" ");
      if (text) answers.push({ question: a.prompt.trim(), answer: text, source: "video" });
    }
  }
  return { answers, mediaIds, respondent };
}

/** 원고 만들기에 쓰는 입력을 모은다 (있는 것만, 없으면 빈 값) */
export function loadScriptInputs(projectId: string): ScriptInputs {
  const project = requireProject(projectId);
  const draftRow = getDraftRow(projectId);
  const draft = draftRow?.content ?? null;
  const video = videoAnswers(projectId);
  const transcripts = loadProjectTranscripts(projectId).filter((l) => !video.mediaIds.has(l.media.id));
  const guest = pickGuest({ name: project.interviewee || video.respondent, topic: project.description, story: null });
  return {
    projectId,
    projectTitle: project.title,
    guest,
    // ① 출연자 정보의 채널 — 아직 없음
    channel: null,
    questionnaire: pickQuestions((draft?.questionnaire ?? []).map((q) => ({ stage: null, question: q.question }))),
    answers: video.answers,
    // ③ 사전 인터뷰 노트 — 아직 없음
    notes: null,
    draft:
      draft && (draft.summary || draft.keyQuotes.length)
        ? { headline: clean(draft.summary?.headline), overview: clean(draft.summary?.overview), keyQuotes: draft.keyQuotes.map((q) => q.quote.trim()).filter(Boolean) }
        : null,
    transcripts,
  };
}

// ───────────────────────── 보내는 길 (출력) ─────────────────────────

/**
 * 지금 연결된 보내는 길 — 구글 계정(구글 문서·Gmail)과 메일 연결(SMTP)을 같은 모양으로 묶는다.
 *  googleDocs: 구글 문서 만들기·편집 권한 공유 · gmail: Gmail 임시보관함 또는 보내기 · smtp: 메일 연결(설정 › 메일 보내기)
 */
export function deliveryCapabilities(): DeliveryCapabilities {
  const g = safeGoogleCapabilities();
  return { googleDocs: g.googleDocs, gmail: g.gmailDraft || g.gmailSend, smtp: getMailSummary().configured };
}

/** Gmail 임시보관함을 쓸 수 있는지 (바로 보내기만 허용한 연결이면 false) */
export function gmailDraftAvailable(): boolean {
  return safeGoogleCapabilities().gmailDraft;
}

function safeGoogleCapabilities(): { googleDocs: boolean; gmailDraft: boolean; gmailSend: boolean } {
  try {
    const g = googleDeliveryCapabilities();
    return { googleDocs: g.googleDocs, gmailDraft: g.gmailDraft, gmailSend: g.gmailSend };
  } catch {
    // 데이터베이스 준비 전·키 문제 — 연결 전과 같게 본다
    return { googleDocs: false, gmailDraft: false, gmailSend: false };
  }
}

/** 연결된 출연자 메일·채널 메일 (① 출연자 정보·채널) — 아직 없음. 담당자가 직접 적은 주소를 쓴다 */
export function loadDeliveryRecipients(_projectId: string): { guest: string | null; channel: string | null } {
  return { guest: null, channel: null };
}

/** 구글 작업 기록 한 줄 → 전달 기록 종류 (PDF 만들기는 메일 줄의 '(PDF 첨부)'로 남는다) */
const STEP_KIND: Partial<Record<DeliveryStep, DeliveryLogKind>> = { doc: "google_doc", share: "doc_shared", draft: "gmail_draft", send: "mail_sent" };

export interface BridgeLogLine {
  kind: DeliveryLogKind;
  /** 기록 문구의 ':' 뒤 (예: 'a@x, b@y (PDF 첨부)') */
  detail: string;
}

function toLogLines(entries: DeliveryLogEntry[]): BridgeLogLine[] {
  return entries.flatMap((e) => {
    const kind = STEP_KIND[e.step];
    if (!kind) return [];
    const i = e.message.indexOf(": ");
    return [{ kind, detail: i >= 0 ? e.message.slice(i + 2) : e.message }];
  });
}

/** 보내는 중 실패 — 그때까지 한 일(문서·기록)을 함께 넘긴다 */
export class DeliveryFailure extends Error {
  constructor(
    readonly error: unknown,
    readonly done: { docId: string | null; docUrl: string | null; logs: BridgeLogLine[] },
  ) {
    super(error instanceof Error ? error.message : String(error));
  }
}

function rethrow(err: unknown): never {
  const partial = deliveryPartial(err);
  throw new DeliveryFailure(err, { docId: partial?.docId ?? null, docUrl: partial?.docUrl ?? null, logs: toLogLines(partial?.log ?? []) });
}

export interface GoogleDocInput {
  /** 구글 문서 제목 */
  title: string;
  /** 원고 HTML */
  html: string;
  /** 편집 권한을 줄 메일 */
  editors: string[];
  /** 같은 승인으로 이미 만든 문서 — 있으면 새로 만들지 않고 공유만 다시 한다 */
  existingDocId?: string | null;
}

/** 구글 문서 만들기 + 편집 권한 공유 (구글 계정 연결) */
export async function createGoogleDoc(input: GoogleDocInput): Promise<{ docId: string; url: string; logs: BridgeLogLine[] }> {
  try {
    const r = await deliverScriptViaGoogle({ title: input.title, html: input.html, shareTo: input.editors, existingDocId: input.existingDocId ?? undefined, mail: null });
    return { docId: r.docId, url: r.docUrl, logs: toLogLines(r.log) };
  } catch (err) {
    rethrow(err);
  }
}

export interface ScriptMailSend {
  projectId: string;
  to: string[];
  subject: string;
  body: string;
  /** draft: Gmail 임시보관함에 넣기 · send: 바로 보내기 */
  mode: "draft" | "send";
  /** Gmail 로 보낼 때 — 문서 제목·HTML·이미 만든 문서(같은 승인) */
  google: { title: string; html: string; existingDocId: string | null; fromName?: string } | null;
  /** 메일 연결(SMTP)로 보낼 때 붙일 내보낸 파일(DOCX)과 링크용 주소 */
  smtp: { exportId: string; origin: string } | null;
}

/**
 * 원고 메일 — 구글 계정이 연결돼 있으면 Gmail(문서 PDF 첨부 + 문서 링크), 아니면 메일 연결(SMTP, DOCX 첨부).
 * 임시보관함은 Gmail 만 된다.
 */
export async function sendScriptMail(input: ScriptMailSend): Promise<{ via: "gmail" | "smtp"; mode: "draft" | "send"; docId: string | null; docUrl: string | null; logs: BridgeLogLine[] }> {
  if (input.google) {
    try {
      const r = await deliverScriptViaGoogle({
        title: input.google.title,
        html: input.google.html,
        // 같은 승인으로 이미 만든 문서면 공유는 그때 했으므로 다시 하지 않는다(공유 알림 메일이 또 가지 않게). 다시 공유는 '구글 문서 다시 공유하기'
        shareTo: input.google.existingDocId ? [] : input.to,
        existingDocId: input.google.existingDocId,
        mail: { to: input.to, subject: input.subject, text: input.body, attachPdf: true, mode: input.mode, fromName: input.google.fromName },
      });
      return { via: "gmail", mode: input.mode, docId: r.docId, docUrl: r.docUrl, logs: toLogLines(r.log) };
    } catch (err) {
      rethrow(err);
    }
  }
  if (!input.smtp) throw new AppError("DELIVERY_NOT_CONNECTED", "메일 보내기는 설정에서 구글 계정(또는 메일)을 연결하면 쓸 수 있어요.", { status: 400 });
  if (input.mode === "draft") throw new AppError("DELIVERY_NOT_CONNECTED", "임시보관함에 넣기는 구글 계정을 연결하면 쓸 수 있어요. 메일 연결로는 바로 보내기만 돼요.", { status: 400 });
  const sent = await sendExports({ projectId: input.projectId, exportIds: [input.smtp.exportId], to: input.to, subject: input.subject, message: input.body, origin: input.smtp.origin });
  const how = sent.mode === "link" ? "DOCX 링크" : "DOCX 첨부";
  return { via: "smtp", mode: "send", docId: null, docUrl: null, logs: [{ kind: "mail_sent", detail: `${input.to.join(", ")} (${how})` }] };
}
