import "server-only";
import { AppError } from "@/lib/server/errors";
import { googleEnv } from "@/lib/google/env";
import { googleFetch, requireConnectedAccount } from "@/lib/google/client";
import { capabilitiesFromScopes } from "@/lib/google/catalog";
import { buildMime, MAX_RECIPIENTS, normalizeEmails, type MailAttachment } from "@/lib/google/mime";

/**
 * Gmail — 연결한 계정 이름으로 보내기·임시보관함에 넣기.
 *  - 보내기: POST /upload/gmail/v1/users/me/messages/send (message/rfc822) — gmail.send 또는 gmail.compose
 *  - 임시보관함: POST /upload/gmail/v1/users/me/drafts (message/rfc822) — gmail.compose(제한 범위)
 * 보낸 사람 주소는 구글이 연결한 계정으로 정한다. 표시 이름만 바꿀 수 있다.
 */

/** 이 앱이 한 통에 싣는 최대 크기(머리글·base64 포함). 구글 문서 PDF 는 10MB 를 넘지 않는다 */
export const MAX_MAIL_BYTES = 20 * 1024 * 1024;
const SEND_TIMEOUT_MS = 60_000;

export interface GmailMessageInput {
  to: string[];
  cc?: string[];
  subject: string;
  text: string;
  /** 표시 이름(예: 하고잡). 주소는 연결한 계정 */
  fromName?: string;
  replyTo?: string;
  attachments?: MailAttachment[];
  deadline?: number;
}

export interface GmailSent {
  messageId: string;
  threadId: string | null;
}

export interface GmailDraft {
  draftId: string;
  messageId: string | null;
}

function prepare(input: GmailMessageInput): Buffer {
  const account = requireConnectedAccount();
  const to = normalizeEmails(input.to);
  const cc = normalizeEmails(input.cc ?? []);
  const bad = [...to.bad, ...cc.bad];
  if (bad.length) throw new AppError("GOOGLE_BAD_ADDRESS", `받는 사람 주소를 확인해 주세요: ${bad.join(", ")}`, { status: 400 });
  if (!to.ok.length) throw new AppError("GOOGLE_BAD_ADDRESS", "받는 사람을 한 명 이상 적어 주세요.", { status: 400 });
  if (to.ok.length + cc.ok.length > MAX_RECIPIENTS) throw new AppError("GOOGLE_BAD_ADDRESS", `받는 사람은 한 번에 ${MAX_RECIPIENTS}명까지 보낼 수 있어요.`, { status: 400 });
  const subject = input.subject.trim();
  if (!subject) throw new AppError("VALIDATION", "메일 제목을 적어 주세요.", { status: 400 });
  const mime = buildMime({
    from: { email: account.email, name: input.fromName?.trim() || undefined },
    to: to.ok,
    cc: cc.ok,
    replyTo: input.replyTo && normalizeEmails([input.replyTo]).ok[0],
    subject,
    text: input.text,
    attachments: input.attachments,
  });
  if (mime.length > MAX_MAIL_BYTES) {
    throw new AppError("GOOGLE_TOO_LARGE", `첨부를 합친 메일이 ${Math.round(MAX_MAIL_BYTES / 1024 / 1024)}MB 를 넘어 보내지 않았어요. PDF 없이 문서 링크만 보내 주세요.`, { status: 413 });
  }
  return mime;
}

export async function gmailSend(input: GmailMessageInput): Promise<GmailSent> {
  const caps = capabilitiesFromScopes(requireConnectedAccount().scopes);
  if (!caps.gmailSend) throw new AppError("GOOGLE_SCOPE_MISSING", "Gmail 보내기 권한이 없어요. 설정에서 '다시 연결'을 누르고 Gmail 항목을 허용해 주세요.", { status: 403 });
  const mime = prepare(input);
  const res = await googleFetch("gmail", `${googleEnv().endpoints.gmailUpload}/users/me/messages/send?uploadType=media`, {
    method: "POST",
    headers: { "content-type": "message/rfc822" },
    body: new Uint8Array(mime),
    timeoutMs: SEND_TIMEOUT_MS,
    deadline: input.deadline,
  });
  const body = (await res.json()) as { id?: string; threadId?: string };
  if (!body.id) throw new AppError("GOOGLE_FAILED", "Gmail 이 보낸 메일 번호를 돌려주지 않았어요. 보낸편지함을 확인해 주세요.", { status: 502, detail: "no message id" });
  return { messageId: body.id, threadId: body.threadId ?? null };
}

export async function gmailCreateDraft(input: GmailMessageInput): Promise<GmailDraft> {
  const account = requireConnectedAccount();
  const caps = capabilitiesFromScopes(account.scopes);
  if (!caps.gmailDraft) {
    throw new AppError(
      "GOOGLE_SCOPE_MISSING",
      googleEnv().gmailMode === "send"
        ? "이 서버는 Gmail 바로 보내기만 쓰도록 설정되어 있어요(GOOGLE_GMAIL_SCOPE=send). '바로 보내기'를 골라 주세요."
        : "Gmail 임시보관함 권한이 없어요. 설정에서 '다시 연결'을 누르고 Gmail 항목을 모두 허용해 주세요.",
      { status: 403 },
    );
  }
  const mime = prepare(input);
  const res = await googleFetch("gmail", `${googleEnv().endpoints.gmailUpload}/users/me/drafts?uploadType=media`, {
    method: "POST",
    headers: { "content-type": "message/rfc822" },
    body: new Uint8Array(mime),
    timeoutMs: SEND_TIMEOUT_MS,
    deadline: input.deadline,
  });
  const body = (await res.json()) as { id?: string; message?: { id?: string } };
  if (!body.id) throw new AppError("GOOGLE_FAILED", "Gmail 이 임시보관함 번호를 돌려주지 않았어요. 임시보관함을 확인해 주세요.", { status: 502, detail: "no draft id" });
  return { draftId: body.id, messageId: body.message?.id ?? null };
}
