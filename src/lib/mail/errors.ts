import "server-only";
import { AppError } from "@/lib/server/errors";
import { redactServerPaths } from "@/lib/server/redact";
import { MAIL_PROVIDERS, type MailProviderId } from "./catalog";

/**
 * SMTP 오류 → 화면에 보일 한국어 사유(AppError). 기술 내용(코드·응답)은 detail 로 접어 둔다.
 * detail 에는 비밀번호(원문·base64 형태)가 절대 남지 않게 지운다.
 */

interface SmtpLikeError {
  code?: string;
  originalCode?: string;
  responseCode?: number;
  command?: string;
  response?: string;
  message?: string;
}

const AUTH_HINT: Record<MailProviderId, string> = {
  gmail: "Gmail 은 2단계 인증을 켠 뒤 만든 16자리 앱 비밀번호가 필요해요.",
  naver: "네이버는 메일 환경설정의 'IMAP/SMTP 사용'을 켜고 애플리케이션 비밀번호를 넣어야 해요.",
  daum: "다음은 메일 환경설정의 'IMAP/SMTP 사용'을 켜야 하고, 카카오 2단계 인증을 쓰면 앱 비밀번호가 필요해요.",
  custom: "메일 서비스의 SMTP 아이디·비밀번호 안내를 다시 확인해 주세요.",
};

/** 비밀번호와 그 변형(base64·PLAIN 인증 문자열)을 지운다 */
export function redactSecrets(text: string, secrets: Array<string | null | undefined>): string {
  let out = text;
  for (const s of secrets) {
    if (!s || s.length < 3) continue;
    const variants = new Set<string>([s, Buffer.from(s).toString("base64")]);
    for (const v of variants) out = out.split(v).join("[가림]");
  }
  // AUTH PLAIN/LOGIN 인증 문자열 형태(긴 base64) 는 통째로 가린다
  out = out.replace(/(AUTH\s+(?:PLAIN|LOGIN)\s+)[A-Za-z0-9+/=]{8,}/gi, "$1[가림]");
  return out;
}

function technicalDetail(err: SmtpLikeError, secrets: Array<string | null | undefined>): string {
  const parts: string[] = [];
  if (err.code) parts.push(`code=${err.code}`);
  if (err.originalCode) parts.push(`originalCode=${err.originalCode}`);
  if (err.responseCode) parts.push(`responseCode=${err.responseCode}`);
  if (err.command) parts.push(`command=${err.command}`);
  const msg = err.message ?? "";
  if (msg) parts.push(msg);
  return redactServerPaths(redactSecrets(parts.join(" · "), secrets)).slice(0, 1200);
}

function looksLikeTls(text: string): boolean {
  return /\b(ssl|tls|certificate|cert_|wrong version|handshake|EPROTO|self[- ]signed|unable to verify)\b/i.test(text);
}

export function mapSmtpError(error: unknown, ctx: { provider: MailProviderId; secrets: Array<string | null | undefined> }): AppError {
  if (error instanceof AppError) return error;
  const err = (typeof error === "object" && error ? error : { message: String(error) }) as SmtpLikeError;
  const detail = technicalDetail(err, ctx.secrets);
  const code = err.code ?? "";
  const original = err.originalCode ?? "";
  const text = `${code} ${original} ${err.message ?? ""}`;

  if (code === "EAUTH" || code === "ENOAUTH" || (err.responseCode && [530, 534, 535].includes(err.responseCode))) {
    return new AppError("MAIL_AUTH", `메일 서비스가 로그인을 거절했어요. 앱 비밀번호와 SMTP 사용 설정을 확인해 주세요. ${AUTH_HINT[ctx.provider]}`, { status: 400, detail });
  }
  if (code === "ETIMEDOUT" || original === "ETIMEDOUT") {
    return new AppError("MAIL_TIMEOUT", "메일 서버가 제시간에 응답하지 않았어요. 서버 주소·포트를 확인하고 잠시 뒤 다시 시도해 주세요.", { status: 504, detail });
  }
  if (code === "EDNS" || original === "ENOTFOUND" || original === "EAI_AGAIN") {
    return new AppError("MAIL_HOST", "메일 서버 주소를 찾지 못했어요. 서버 주소를 확인해 주세요.", { status: 400, detail });
  }
  if (code === "ETLS" || code === "EREQUIRETLS" || looksLikeTls(text)) {
    return new AppError("MAIL_TLS", "보안 연결을 맺지 못했어요. 포트와 보안 방식(465 는 SSL, 587 은 STARTTLS)을 확인해 주세요.", { status: 400, detail });
  }
  if (code === "EENVELOPE") {
    return new AppError("MAIL_RECIPIENT", "메일 서버가 보내는 주소나 받는 주소를 거절했어요. 주소를 확인해 주세요.", { status: 400, detail });
  }
  if (err.responseCode === 552 || err.responseCode === 523) {
    return new AppError("MAIL_TOO_LARGE", "메일 서버가 크기 때문에 메일을 받지 않았어요. '링크로 보내기'로 다시 보내 주세요.", { status: 400, detail });
  }
  if (code === "ECONNECTION" || code === "ESOCKET" || original === "ECONNREFUSED" || original === "ECONNRESET" || original === "EHOSTUNREACH") {
    return new AppError("MAIL_CONNECTION", "메일 서버에 연결하지 못했어요. 서버 주소와 포트를 확인해 주세요.", { status: 502, detail });
  }
  if (err.responseCode && err.responseCode >= 500) {
    return new AppError("MAIL_REJECTED", "메일 서버가 메일을 받지 않았어요. 기술 상세의 서버 응답을 확인해 주세요.", { status: 502, detail });
  }
  if (err.responseCode && err.responseCode >= 400) {
    return new AppError("MAIL_RETRY", "메일 서버가 지금은 메일을 받지 않아요. 잠시 뒤 다시 보내 주세요.", { status: 503, detail, retryable: true });
  }
  return new AppError("MAIL_FAILED", "메일을 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.", { status: 502, detail });
}

export function providerLabel(id: MailProviderId): string {
  return MAIL_PROVIDERS[id].label;
}
