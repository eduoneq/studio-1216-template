/**
 * ④ 원고·전달 — 화면과 서버가 같이 쓰는 순수 함수 (DB·네트워크 없음).
 *  - 단계 꼬리표 순서, 원고 제목, 전달 기록 문구
 *  - 메일 주소 가리기(기록·화면), 연락처·이메일 지우기(AI 입력)
 *  - 원고 메일 제목·본문(buildScriptMail)
 */
import { replaceContacts } from "@/lib/privacy/contacts";
import type { DeliveryLogKind, ScriptChecks, ScriptRecipients, ScriptStage } from "@/lib/types";

export const SCRIPT_STAGES: readonly ScriptStage[] = ["도입", "성장", "위기", "현재", "조언"];

export function isScriptStage(value: unknown): value is ScriptStage {
  return typeof value === "string" && (SCRIPT_STAGES as readonly string[]).includes(value);
}

/** 인용을 원문에서 찾지 못했을 때 붙이는 말 */
export const NEEDS_CHECK = "(확인 필요)";

export const SCRIPT_LABEL = { shooting: "촬영 대본", article: "인터뷰 기사 초안" } as const;

/** 촬영 대본 첫 줄: "하고잡 촬영 대본 — 김하늘 대표" (채널·이름이 없으면 그 부분을 뺀다) */
export function shootingScriptTitle(channel: string | null | undefined, guestName: string | null | undefined): string {
  const head = [channel?.trim(), "촬영 대본"].filter(Boolean).join(" ");
  const name = guestName?.trim();
  return name ? `${head} — ${name}` : head;
}

// ───────────────────────── 메일 주소 가리기 ─────────────────────────

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

export function isEmail(value: string): boolean {
  const v = value.trim();
  return /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(v);
}

/** "hagojob101@gmail.com" → "h***@gmail.com" */
export function maskEmail(email: string): string {
  const v = email.trim();
  const at = v.lastIndexOf("@");
  if (at <= 0) return v;
  return `${v.slice(0, 1)}***${v.slice(at)}`;
}

/** 글 안의 메일 주소를 모두 가린다 (전달 기록에 저장하기 전) */
export function maskEmailsInText(text: string): string {
  return text.replace(EMAIL_RE, (m) => maskEmail(m));
}

/**
 * AI 에 보내기 전에 연락처·이메일을 지운다 — 출연자 정보에는 연락처를 넣지 않지만,
 * 답변·전사문·설명 같은 자유 글 안에 적힌 번호·주소도 보내지 않는다.
 */
export function redactContacts(text: string): string {
  return replaceContacts(text, { email: "[이메일]", phone: "[연락처]" });
}

/** 받는 사람 칸 정리: 비면 빈 문자열, 앞뒤 공백 제거 */
export function normalizeRecipients(input: Partial<ScriptRecipients> | null | undefined): ScriptRecipients {
  return { guest: (input?.guest ?? "").trim().slice(0, 320), channel: (input?.channel ?? "").trim().slice(0, 320) };
}

// ───────────────────────── 원고 메일 ─────────────────────────

export interface ScriptMailInput {
  channel: string | null | undefined;
  guestName: string | null | undefined;
  /** '메일에 덧붙일 말 (출연자에게)' */
  note: string | null | undefined;
  /** 구글 문서 링크 (만들었을 때만) */
  docUrl: string | null | undefined;
  /** 채널 문의 메일 — 있으면 '궁금한 점은 … 으로 편하게 물어봐 주세요.' */
  channelEmail?: string | null;
  /** PDF 를 붙여 보낼 때 */
  attachPdf?: boolean;
}

export interface ScriptMail {
  subject: string;
  body: string;
}

/**
 * 원고 메일 제목·본문. 제목은 출연자 화면의 '받는 메일 미리보기'와 같은 문구:
 * "[하고잡] 인터뷰 원고 전달드립니다"
 */
export function buildScriptMail(input: ScriptMailInput): ScriptMail {
  const channel = input.channel?.trim() || null;
  const name = input.guestName?.trim() || null;
  const note = input.note?.trim() || null;
  const docUrl = input.docUrl?.trim() || null;
  const subject = channel ? `[${channel}] 인터뷰 원고 전달드립니다` : "인터뷰 원고 전달드립니다";
  const lines: Array<string | null> = [
    name ? `${name}님, 안녕하세요.` : "안녕하세요.",
    `${channel ? `${channel} ` : ""}인터뷰의 촬영 대본과 인터뷰 기사 초안을 보내 드려요.`,
    input.attachPdf ? "두 원고는 PDF 로 붙였어요." : null,
    "",
    note,
    note ? "" : null,
    docUrl ? `원고 문서: ${docUrl}` : null,
    docUrl ? "문서에서 바로 고치셔도 괜찮아요." : null,
    docUrl ? "" : null,
    input.channelEmail?.trim() ? `궁금한 점은 ${input.channelEmail.trim()}으로 편하게 물어봐 주세요.` : "고칠 곳이나 궁금한 점이 있으면 이 메일에 답장으로 편하게 알려 주세요.",
    "고맙습니다.",
    channel ? `${channel} 드림` : null,
  ];
  return { subject, body: lines.filter((l): l is string => l !== null).join("\n") };
}

/** '메일 문구 복사'에 넣는 글 */
export function scriptMailClipboardText(mail: ScriptMail): string {
  return `제목: ${mail.subject}\n\n${mail.body}`;
}

// ───────────────────────── 전달 기록 ─────────────────────────

export const DELIVERY_LOG_LABEL: Record<DeliveryLogKind, string> = {
  generated: "원고 만듦",
  feedback: "피드백 반영",
  approved: "원고 승인",
  unapproved: "승인 풀림",
  export_docx: "DOCX 내려받기",
  google_doc: "구글 문서 생성",
  doc_shared: "편집 권한 공유",
  mail_sent: "메일 보냄",
  gmail_draft: "Gmail 임시보관함에 넣음",
  guest_edit: "출연자가 문서 수정",
};

/** 표에 보이는 한 줄: "피드백 반영: 도입 질문을 가볍게" · "구글 문서 생성" */
export function deliveryLogMessage(kind: DeliveryLogKind, detail: string): string {
  const label = DELIVERY_LOG_LABEL[kind] ?? kind;
  const d = detail.trim();
  if (!d) return label;
  // '출연자가 문서 수정 (질문 6 문구)' 처럼 괄호로 붙이는 종류
  if (kind === "guest_edit") return `${label} (${d})`;
  return `${label}: ${d}`;
}

// ───────────────────────── 확인 결과 ─────────────────────────

export function emptyChecks(): ScriptChecks {
  return { unverifiedQuotes: [], restoredLines: [], unrestoredLines: [], basedOnDemo: false, lastMode: null, changeSummary: null };
}

export function normalizeChecks(input: Partial<ScriptChecks> | null | undefined): ScriptChecks {
  const base = emptyChecks();
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 50) : []);
  return {
    unverifiedQuotes: list(input?.unverifiedQuotes),
    restoredLines: list(input?.restoredLines),
    unrestoredLines: list(input?.unrestoredLines),
    basedOnDemo: typeof input?.basedOnDemo === "boolean" ? input.basedOnDemo : base.basedOnDemo,
    lastMode: input?.lastMode === "generate" || input?.lastMode === "feedback" ? input.lastMode : null,
    changeSummary: typeof input?.changeSummary === "string" ? input.changeSummary : null,
  };
}

/** 원고 글 한도 (한 칸) */
export const SCRIPT_MAX_CHARS = 60_000;
export const FEEDBACK_MAX_CHARS = 2_000;
export const NOTE_MAX_CHARS = 2_000;
