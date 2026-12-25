import "server-only";
import { AppError } from "@/lib/server/errors";
import { capabilitiesFromScopes, NO_CAPABILITIES, type GoogleCapabilities } from "@/lib/google/catalog";
import { googleEnv } from "@/lib/google/env";
import { getGoogleAccount, touchGoogleAccount } from "@/lib/google/repo";
import { createDocFromHtml, exportPdf, shareDoc, type ShareRole } from "@/lib/google/drive";
import { gmailCreateDraft, gmailSend } from "@/lib/google/gmail";
import { normalizeEmails, safeFileName } from "@/lib/google/mime";
import { GOOGLE_MESSAGES } from "@/lib/google/errors";

/**
 * 원고 전달 어댑터 자리 — '④ 원고·전달'의 `1. 구글 문서 만들기 (편집 권한 공유)` → `2. 메일 보내기 (PDF 첨부 + 문서 링크)`.
 * 원고 화면(src/lib/script/bridges.ts 의 deliveryCapabilities·보내기)이 이 두 함수를 부른다.
 *
 * 시간 한도: Vercel 함수 300초 안에서 끝나도록 전체 240초(기본) 안에서 단계마다 남은 시간으로 요청 시간을 줄인다.
 * 중간에 실패하면 AppError 를 던지고, 그때까지 한 일(문서 주소·기록)은 deliveryPartial(err) 로 읽는다
 * — 다시 시도할 때 existingDocId 를 넘기면 문서를 또 만들지 않는다.
 */

export interface GoogleDeliveryCapabilities extends GoogleCapabilities {
  /** 연결한 계정 주소(연결 전이면 null) */
  account: string | null;
  /** 쓸 수 없을 때 사유(화면에 그대로 보여 줄 한국어) */
  reason: string | null;
}

export function googleDeliveryCapabilities(): GoogleDeliveryCapabilities {
  const env = googleEnv();
  if (!env.configured) return { ...NO_CAPABILITIES, account: null, reason: GOOGLE_MESSAGES.notConfigured };
  const row = getGoogleAccount();
  if (!row) return { ...NO_CAPABILITIES, account: null, reason: GOOGLE_MESSAGES.notConnected };
  if (row.status === "reconnect") return { ...NO_CAPABILITIES, account: row.email, reason: row.problemMessage ?? GOOGLE_MESSAGES.reconnect };
  return { ...capabilitiesFromScopes(row.scopes), account: row.email, reason: null };
}

export type DeliveryStep = "doc" | "share" | "pdf" | "draft" | "send";

export interface DeliveryLogEntry {
  at: number;
  step: DeliveryStep;
  /** 화면 기록에 그대로 쓸 한 줄(예: '편집 권한 공유: a@x, b@y') */
  message: string;
}

export interface ScriptDeliveryInput {
  /** 구글 문서 제목(예: '[하고잡] 김하늘 대표 인터뷰 원고') */
  title: string;
  /** 원고 HTML(조각이어도 된다) */
  html: string;
  /** 편집 권한을 줄 주소(출연자·채널 메일) */
  shareTo: string[];
  shareRole?: ShareRole;
  /** 이미 만든 문서에 이어서 할 때(다시 시도) */
  existingDocId?: string | null;
  mail: {
    to: string[];
    cc?: string[];
    subject: string;
    text: string;
    attachPdf: boolean;
    mode: "draft" | "send";
    /** 보내는 사람 표시 이름(예: 하고잡) */
    fromName?: string;
    replyTo?: string;
    /** 첨부 이름(확장자 .pdf 는 붙여 준다). 비우면 문서 제목 */
    pdfFileName?: string;
    /** 본문 끝에 '문서 링크: …' 줄을 붙인다(기본 true) */
    appendDocLink?: boolean;
  } | null;
  /** 전체 시간 한도(ms, 기본 240초) */
  budgetMs?: number;
}

export interface ScriptDeliveryResult {
  account: string;
  docId: string;
  docUrl: string;
  shared: Array<{ email: string; notified: boolean }>;
  /** 첨부한 PDF(attachPdf=false 면 null) — 원고 화면이 내보내기 파일로 남길 수 있다 */
  pdfBytes: Buffer | null;
  pdfFileName: string | null;
  messageId: string | null;
  draftId: string | null;
  threadId: string | null;
  log: DeliveryLogEntry[];
}

export type PartialDelivery = Partial<Omit<ScriptDeliveryResult, "log">> & { log: DeliveryLogEntry[]; failedStep: DeliveryStep };

const PARTIAL = Symbol.for("studio1216.googleDeliveryPartial");

/** deliverScriptViaGoogle 가 던진 오류에서 그때까지 한 일 */
export function deliveryPartial(err: unknown): PartialDelivery | null {
  if (!err || typeof err !== "object") return null;
  return (err as Record<symbol, PartialDelivery | undefined>)[PARTIAL] ?? null;
}

const DEFAULT_BUDGET_MS = 240_000;

function fmtList(emails: string[]): string {
  return emails.join(", ");
}

export async function deliverScriptViaGoogle(input: ScriptDeliveryInput): Promise<ScriptDeliveryResult> {
  const caps = googleDeliveryCapabilities();
  if (!caps.account || caps.reason) {
    const code = !googleEnv().configured ? "GOOGLE_NOT_CONFIGURED" : getGoogleAccount() ? "GOOGLE_RECONNECT" : "GOOGLE_NOT_CONNECTED";
    throw new AppError(code, caps.reason ?? GOOGLE_MESSAGES.notConnected, { status: code === "GOOGLE_NOT_CONFIGURED" ? 503 : code === "GOOGLE_RECONNECT" ? 401 : 409 });
  }
  if (!caps.googleDocs) throw new AppError("GOOGLE_SCOPE_MISSING", "구글 문서 만들기 권한이 없어요. 설정에서 '다시 연결'을 누르고 Google Drive 항목을 허용해 주세요.", { status: 403 });
  if (input.mail?.mode === "draft" && !caps.gmailDraft) {
    throw new AppError("GOOGLE_SCOPE_MISSING", "Gmail 임시보관함을 쓸 수 없어요. '바로 보내기'를 고르거나 설정에서 다시 연결해 주세요.", { status: 403 });
  }
  if (input.mail?.mode === "send" && !caps.gmailSend) {
    throw new AppError("GOOGLE_SCOPE_MISSING", "Gmail 보내기 권한이 없어요. 설정에서 '다시 연결'을 누르고 Gmail 항목을 허용해 주세요.", { status: 403 });
  }
  // 주소는 시작 전에 모두 확인한다(문서만 만들어 놓고 메일에서 멈추지 않게)
  const share = normalizeEmails(input.shareTo);
  const to = normalizeEmails(input.mail?.to ?? []);
  const cc = normalizeEmails(input.mail?.cc ?? []);
  const bad = [...share.bad, ...to.bad, ...cc.bad];
  if (bad.length) throw new AppError("GOOGLE_BAD_ADDRESS", `주소를 확인해 주세요: ${[...new Set(bad)].join(", ")}`, { status: 400 });
  if (input.mail && !to.ok.length) throw new AppError("GOOGLE_BAD_ADDRESS", "받는 사람을 한 명 이상 적어 주세요.", { status: 400 });

  const deadline = Date.now() + Math.max(10_000, Math.min(input.budgetMs ?? DEFAULT_BUDGET_MS, 280_000));
  const log: DeliveryLogEntry[] = [];
  const result: Partial<ScriptDeliveryResult> = { account: caps.account, shared: [], pdfBytes: null, pdfFileName: null, messageId: null, draftId: null, threadId: null };
  const note = (step: DeliveryStep, message: string) => log.push({ at: Date.now(), step, message });

  const run = async <T>(step: DeliveryStep, fn: () => Promise<T>): Promise<T> => {
    try {
      if (Date.now() >= deadline) throw new AppError("GOOGLE_TIMEOUT", GOOGLE_MESSAGES.timeout, { status: 504, retryable: true });
      return await fn();
    } catch (err) {
      const e = err instanceof AppError ? err : new AppError("GOOGLE_FAILED", "구글 작업을 마치지 못했어요. 잠시 뒤 다시 시도해 주세요.", { status: 502, detail: String(err), cause: err });
      Object.defineProperty(e, PARTIAL, { value: { ...result, log: [...log], failedStep: step } satisfies PartialDelivery, enumerable: false });
      throw e;
    }
  };

  // 1. 구글 문서 만들기
  if (input.existingDocId) {
    result.docId = input.existingDocId;
    result.docUrl = `https://docs.google.com/document/d/${encodeURIComponent(input.existingDocId)}/edit`;
  } else {
    const doc = await run("doc", () => createDocFromHtml(input.title, input.html, { deadline }));
    result.docId = doc.docId;
    result.docUrl = doc.url;
    note("doc", `구글 문서 생성: ${doc.name}`);
  }
  touchGoogleAccount();

  // 2. 편집 권한 공유
  if (share.ok.length) {
    const shared = await run("share", () => shareDoc(result.docId!, share.ok, input.shareRole ?? "writer", { deadline }));
    result.shared = shared.map((s) => ({ email: s.email, notified: s.notified }));
    const roleName = (input.shareRole ?? "writer") === "writer" ? "편집" : input.shareRole === "commenter" ? "댓글" : "보기";
    const invited = shared.filter((s) => s.notified).map((s) => s.email);
    note("share", `${roleName} 권한 공유: ${fmtList(shared.map((s) => s.email))}${invited.length ? ` (구글 초대 메일: ${fmtList(invited)})` : ""}`);
  }

  if (!input.mail) return { ...(result as ScriptDeliveryResult), log };

  // 3. PDF
  if (input.mail.attachPdf) {
    const pdf = await run("pdf", () => exportPdf(result.docId!, { deadline }));
    const base = safeFileName((input.mail.pdfFileName ?? input.title).replace(/\.pdf$/i, ""));
    result.pdfBytes = pdf;
    result.pdfFileName = `${base}.pdf`;
    note("pdf", `PDF 만들기: ${result.pdfFileName} (${Math.max(1, Math.round(pdf.length / 1024))}KB)`);
  }

  // 4. 메일(임시보관함 또는 보내기)
  const appendLink = input.mail.appendDocLink ?? true;
  const text = appendLink && !input.mail.text.includes(result.docUrl!) ? `${input.mail.text.replace(/\s+$/, "")}\n\n문서 링크: ${result.docUrl}\n` : input.mail.text;
  const message = {
    to: to.ok,
    cc: cc.ok,
    subject: input.mail.subject,
    text,
    fromName: input.mail.fromName,
    replyTo: input.mail.replyTo,
    attachments: result.pdfBytes ? [{ filename: result.pdfFileName!, contentType: "application/pdf", data: result.pdfBytes }] : [],
    deadline,
  };
  const attached = result.pdfBytes ? " (PDF 첨부)" : "";
  if (input.mail.mode === "draft") {
    const d = await run("draft", () => gmailCreateDraft(message));
    result.draftId = d.draftId;
    result.messageId = d.messageId;
    note("draft", `Gmail 임시보관함에 넣음: ${fmtList([...to.ok, ...cc.ok])}${attached}`);
  } else {
    const s = await run("send", () => gmailSend(message));
    result.messageId = s.messageId;
    result.threadId = s.threadId;
    note("send", `메일 보냄: ${fmtList([...to.ok, ...cc.ok])}${attached}`);
  }
  touchGoogleAccount();
  return { ...(result as ScriptDeliveryResult), log };
}
