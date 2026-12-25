import "server-only";
import { AppError } from "@/lib/server/errors";

/**
 * 구글 응답 오류 → 원인별 한국어 사유(AppError).
 *
 * 구글 오류 본문은 두 모양이다.
 *  - OAuth(토큰·폐기): { error: "invalid_grant", error_description }
 *  - API(Drive·Gmail): { error: { code, message, status, errors: [{ reason }], details: [{ reason }] } }
 * 기술 상세(detail)에는 구글의 상태·사유 코드만 남기고 토큰·본문은 남기지 않는다.
 */

export type GoogleService = "oauth" | "drive" | "gmail";

const SERVICE_NAME: Record<GoogleService, string> = { oauth: "구글 로그인", drive: "Google Drive", gmail: "Gmail" };

export const GOOGLE_MESSAGES = {
  notConnected: "구글 계정이 연결되어 있지 않아요. 설정에서 '구글 계정 연결'을 먼저 해 주세요.",
  notConfigured: "개발자 설정이 필요해요. 관리자가 구글 클라우드 OAuth 클라이언트(GOOGLE_CLIENT_ID · GOOGLE_CLIENT_SECRET)를 서버에 넣어야 구글 기능을 쓸 수 있어요.",
  reconnect: "구글 연결이 만료되었거나 취소되었어요. 설정에서 '다시 연결'을 눌러 주세요.",
  keyChanged: "암호화 키가 바뀌어 저장한 구글 연결을 풀 수 없어요. 설정에서 '다시 연결'을 눌러 주세요.",
  scope: "이 작업에 필요한 구글 권한이 없어요. 설정에서 '다시 연결'을 누르고 모든 항목을 허용해 주세요.",
  quota: "구글 사용 한도에 걸렸어요. 1분쯤 뒤 다시 시도해 주세요.",
  sendLimit: "Gmail 의 하루 보내기 한도에 걸렸어요. 내일 다시 보내거나 다른 방법으로 보내 주세요.",
  badAddress: "받는 사람 주소를 구글이 받지 않았어요. 주소에 빠진 글자나 잘못된 구분 기호가 없는지 확인해 주세요.",
  notFound: "구글 문서를 찾지 못했어요. 지워졌거나 이 앱이 만든 문서가 아니에요.",
  tooLarge: "문서가 커서 구글이 PDF 로 내보내지 못했어요(구글 내보내기 한도 10MB).",
  unavailable: "구글 서버가 잠시 응답하지 않아요. 잠시 뒤 다시 시도해 주세요.",
  timeout: "구글 응답이 늦어 이번 요청을 멈췄어요. 잠시 뒤 다시 시도해 주세요.",
} as const;

interface GoogleErrorBody {
  error?:
    | string
    | {
        code?: number;
        message?: string;
        status?: string;
        errors?: Array<{ reason?: string; message?: string; domain?: string }>;
        details?: Array<{ reason?: string; "@type"?: string }>;
      };
  error_description?: string;
}

export interface ParsedGoogleError {
  httpStatus: number;
  /** OAuth error 문자열 또는 API errors[].reason / details[].reason / status 를 모은 것 */
  reasons: string[];
  message: string;
}

export function parseGoogleError(httpStatus: number, text: string): ParsedGoogleError {
  let body: GoogleErrorBody | null = null;
  try {
    body = JSON.parse(text) as GoogleErrorBody;
  } catch {
    /* JSON 아님 */
  }
  const reasons: string[] = [];
  let message = "";
  if (body && typeof body.error === "string") {
    reasons.push(body.error);
    message = body.error_description ?? "";
  } else if (body && body.error && typeof body.error === "object") {
    const e = body.error;
    for (const x of e.errors ?? []) if (x.reason) reasons.push(x.reason);
    for (const x of e.details ?? []) if (x.reason) reasons.push(x.reason);
    if (e.status) reasons.push(e.status);
    message = e.message ?? "";
  } else {
    message = text.slice(0, 200);
  }
  return { httpStatus, reasons, message };
}

function has(p: ParsedGoogleError, ...names: string[]): boolean {
  return p.reasons.some((r) => names.includes(r));
}

function detailOf(service: GoogleService, p: ParsedGoogleError): string {
  const reason = p.reasons.length ? ` ${[...new Set(p.reasons)].join(",")}` : "";
  // 구글 메시지에는 주소·파일 이름이 들어갈 수 있어 앞부분만 남긴다
  const msg = p.message ? ` — ${p.message.replace(/\s+/g, " ").slice(0, 160)}` : "";
  return `${SERVICE_NAME[service]} HTTP ${p.httpStatus}${reason}${msg}`;
}

/** 구글 오류 응답 → AppError. retryAfterSec 는 Retry-After 헤더 값 */
export function googleAppError(service: GoogleService, p: ParsedGoogleError, retryAfterSec?: number | null): AppError {
  const detail = detailOf(service, p);
  const retryAfterMs = retryAfterSec && retryAfterSec > 0 ? retryAfterSec * 1000 : null;

  if (has(p, "invalid_grant", "unauthorized_client", "invalid_token", "authError") || (service !== "oauth" && p.httpStatus === 401)) {
    return new AppError("GOOGLE_RECONNECT", GOOGLE_MESSAGES.reconnect, { status: 401, detail });
  }
  if (has(p, "invalid_client")) {
    return new AppError("GOOGLE_NOT_CONFIGURED", "구글 클라우드 OAuth 클라이언트 ID 나 비밀값이 맞지 않아요. 관리자가 서버 환경 변수를 확인해야 해요.", { status: 503, detail });
  }
  if (has(p, "accessNotConfigured", "SERVICE_DISABLED")) {
    return new AppError(
      "GOOGLE_API_DISABLED",
      `구글 클라우드 프로젝트에서 ${service === "gmail" ? "Gmail API" : "Google Drive API"} 가 켜져 있지 않아요. 관리자가 API 를 켠 뒤 다시 시도해 주세요.`,
      { status: 503, detail },
    );
  }
  if (has(p, "insufficientPermissions", "ACCESS_TOKEN_SCOPE_INSUFFICIENT", "insufficient_scope")) {
    return new AppError("GOOGLE_SCOPE_MISSING", GOOGLE_MESSAGES.scope, { status: 403, detail });
  }
  if (service === "gmail" && /sending limit|daily (user )?sending quota/i.test(p.message)) {
    return new AppError("GOOGLE_SEND_LIMIT", GOOGLE_MESSAGES.sendLimit, { status: 429, detail });
  }
  if (p.httpStatus === 429 || has(p, "rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "dailyLimitExceeded", "RATE_LIMIT_EXCEEDED", "RESOURCE_EXHAUSTED")) {
    return new AppError("GOOGLE_QUOTA", GOOGLE_MESSAGES.quota, { status: 429, detail, retryable: true, retryAfterMs: retryAfterMs ?? 60_000 });
  }
  if (service === "gmail" && p.httpStatus === 400 && /(to|cc|bcc) header|recipient|address/i.test(p.message)) {
    return new AppError("GOOGLE_BAD_ADDRESS", GOOGLE_MESSAGES.badAddress, { status: 400, detail });
  }
  if (service === "drive" && (has(p, "exportSizeLimitExceeded") || p.httpStatus === 413)) {
    return new AppError("GOOGLE_TOO_LARGE", GOOGLE_MESSAGES.tooLarge, { status: 413, detail });
  }
  if (p.httpStatus === 404 || has(p, "notFound")) {
    return new AppError("GOOGLE_NOT_FOUND", GOOGLE_MESSAGES.notFound, { status: 404, detail });
  }
  if (p.httpStatus >= 500) {
    return new AppError("GOOGLE_UNAVAILABLE", GOOGLE_MESSAGES.unavailable, { status: 502, detail, retryable: true, retryAfterMs: retryAfterMs ?? 10_000 });
  }
  return new AppError("GOOGLE_FAILED", `${SERVICE_NAME[service]} 요청을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.`, { status: 502, detail });
}

/** 네트워크·시간 초과 */
export function googleNetworkError(service: GoogleService, err: unknown): AppError {
  const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
  return new AppError(timedOut ? "GOOGLE_TIMEOUT" : "GOOGLE_UNAVAILABLE", timedOut ? GOOGLE_MESSAGES.timeout : GOOGLE_MESSAGES.unavailable, {
    status: 504,
    detail: `${SERVICE_NAME[service]} ${timedOut ? "시간 초과" : "연결 실패"}${err instanceof Error ? ` — ${err.message.slice(0, 120)}` : ""}`,
    retryable: true,
    retryAfterMs: 10_000,
  });
}

export function retryAfterSeconds(res: Response): number | null {
  const v = res.headers.get("retry-after");
  if (!v) return null;
  const n = Number(v);
  if (Number.isFinite(n)) return n;
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, Math.round((at - Date.now()) / 1000)) : null;
}
