import { APIError, APIConnectionError, APIConnectionTimeoutError, APIUserAbortError } from "openai";
import { AppError } from "@/lib/server/errors";

/**
 * STT 제공자 오류 → 사용자에게 보여 줄 한국어 사유(AppError).
 * S12-F02 검수 기준 "실패 시 사유가 보인다" — 코드·메시지·기술 상세를 작업(job)에 저장한다.
 * API 키는 메시지·상세·로그 어디에도 남기지 않는다(redactSecrets).
 */

export interface SttErrorContext {
  /** 표시용 STT 서버 주소 (예: https://api.openai.com/v1) */
  baseUrl: string;
  model: string;
  /** 가려야 할 비밀 값 (API 키 등) */
  secrets?: Array<string | null | undefined>;
  timeoutMs?: number;
}

const KEY_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_\-*]{6,}/g, // OpenAI 계열 키(부분 마스킹 포함)
  /\bgsk_[A-Za-z0-9_\-*]{6,}/g, // Groq
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=\-*]{6,}/gi,
  /\b(?:api[_-]?key|token|secret)\s*[:=]\s*["']?[A-Za-z0-9._\-*]{6,}/gi,
];

/** 문자열에서 API 키·토큰처럼 보이는 값을 가린다 */
export function redactSecrets(input: string, secrets: Array<string | null | undefined> = []): string {
  let out = input;
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join("***");
  }
  for (const re of KEY_PATTERNS) out = out.replace(re, (m) => (/^(Bearer|Basic)/i.test(m) ? m.replace(/\s+.*/, " ***") : "***"));
  return out;
}

/** 표시용 서버 주소 — 경로의 자격 정보·쿼리 문자열 제거 */
export function displayBaseUrl(baseUrl: string): string {
  try {
    const u = new URL(baseUrl);
    u.username = "";
    u.password = "";
    u.search = "";
    u.hash = "";
    return u.toString().replace(/\/+$/, "");
  } catch {
    return baseUrl.replace(/\?.*$/, "");
  }
}

/** Retry-After / retry-after-ms 헤더 → 밀리초 */
export function parseRetryAfter(headers: Headers | Record<string, string | undefined> | null | undefined, now = Date.now()): number | null {
  if (!headers) return null;
  const get = (k: string): string | null => {
    if (typeof (headers as Headers).get === "function") return (headers as Headers).get(k);
    const rec = headers as Record<string, string | undefined>;
    return rec[k] ?? rec[k.toLowerCase()] ?? null;
  };
  const ms = get("retry-after-ms");
  if (ms && /^\d+(\.\d+)?$/.test(ms.trim())) return Math.max(0, Math.round(Number(ms)));
  const ra = get("retry-after");
  if (!ra) return null;
  const v = ra.trim();
  if (/^\d+(\.\d+)?$/.test(v)) return Math.max(0, Math.round(Number(v) * 1000));
  const date = Date.parse(v);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

function providerMessage(err: APIError): string {
  const body = err.error as { message?: unknown; detail?: unknown } | undefined;
  if (body && typeof body.message === "string") return body.message;
  if (body && typeof body.detail === "string") return body.detail;
  // "401 Incorrect API key ..." → 상태 코드 접두사 제거
  return err.message.replace(/^\d{3}\s+/, "");
}

function causeText(err: unknown): string {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let i = 0; i < 4 && cur; i += 1) {
    if (cur instanceof Error) {
      const code = (cur as NodeJS.ErrnoException).code;
      parts.push(`${cur.name}${code ? `(${code})` : ""}: ${cur.message}`);
      cur = (cur as { cause?: unknown }).cause;
    } else {
      parts.push(String(cur));
      break;
    }
  }
  return parts.join(" ← ");
}

function isAbortLike(err: unknown): boolean {
  return err instanceof APIUserAbortError || (err instanceof Error && err.name === "AbortError");
}

/** 취소(AbortSignal)로 끝난 요청인지 */
export function isSttAbort(err: unknown): boolean {
  return isAbortLike(err);
}

/** 무료 제공량(하루 받아쓰기 시간 등)을 다 썼을 때 — 원인과 다음 행동을 한 줄로 */
export const FREE_LIMIT_MESSAGE = "오늘 무료 받아쓰기 시간을 다 썼어요. 내일 다시 시도하거나 브라우저에서 받아쓸 수 있어요.";

/** 하루 단위 한도(예: Groq 의 audio seconds per day)를 알리는 429 인지 */
function isDailyLimit(text: string): boolean {
  return /per[\s_-]?day|daily|\b(?:RPD|TPD|ASPD)\b/i.test(text);
}

/**
 * 제공자 오류를 AppError 로 변환. retryable=true 는 일시적 오류(429·5xx·연결·시간 초과).
 * 이미 AppError 면 그대로 둔다.
 * 화면에 보이는 message 는 원인 한 줄(해요체)만 — 주소·HTTP 상태·모델·환경 변수 이름 같은 기술 상세는 detail(접힘)에 둔다.
 */
export function mapSttError(err: unknown, ctx: SttErrorContext): AppError {
  if (err instanceof AppError) return err;
  const secrets = ctx.secrets ?? [];
  const base = displayBaseUrl(ctx.baseUrl);
  const clean = (s: string) => redactSecrets(s, secrets).slice(0, 1500);

  if (isAbortLike(err)) {
    const e = new AppError("CANCELED", "받아쓰기를 취소했어요.", { retryable: false });
    e.name = "AbortError";
    return e;
  }

  if (err instanceof APIConnectionTimeoutError) {
    const sec = ctx.timeoutMs ? Math.round(ctx.timeoutMs / 1000) : null;
    return new AppError("STT_TIMEOUT", `받아쓰기 서버가 ${sec ? `${sec}초 안에 ` : "제시간에 "}답하지 않았어요.`, {
      detail: clean(`${base} · ${causeText(err)} · 서버가 느리면 STT_TIMEOUT_SEC 를 늘리거나 STT_CHUNK_SECONDS 를 줄여요.`),
      retryable: true,
    });
  }

  if (err instanceof APIConnectionError) {
    return new AppError("STT_UNAVAILABLE", "받아쓰기 서버에 연결하지 못했어요.", {
      detail: clean(`주소: ${base} · ${causeText(err)} · 서버가 켜져 있는지, 주소가 맞는지 확인해요.`),
      retryable: true,
    });
  }

  if (err instanceof APIError && typeof err.status === "number") {
    const status = err.status;
    const pmsg = clean(providerMessage(err));
    const detail = clean(`HTTP ${status} · ${base} · 모델 ${ctx.model}${pmsg ? ` · ${pmsg}` : ""}`);
    if (status === 401 || status === 403) {
      return new AppError("STT_AUTH", "받아쓰기 서버의 API 키가 맞지 않거나 권한이 없어요. 설정에서 연결을 확인해 주세요.", {
        detail: clean(`${detail} · 서버 환경 변수 STT_API_KEY 를 확인해요.`),
        status: 502,
      });
    }
    if (status === 404) {
      return new AppError("STT_NOT_FOUND", "받아쓰기 서버 주소나 모델 이름이 맞지 않아요. 설정에서 연결을 확인해 주세요.", { detail, status: 502 });
    }
    if (status === 413) {
      return new AppError("STT_TOO_LARGE", "녹음 조각이 받아쓰기 서버가 받는 크기를 넘었어요. 설정에서 조각 길이를 줄여 주세요.", {
        detail: clean(`${detail} · STT_CHUNK_SECONDS 를 줄여 다시 시도해요.`),
        status: 502,
      });
    }
    if (status === 429) {
      const code = err.code ?? (err.error as { code?: string } | undefined)?.code ?? "";
      if (/insufficient_quota|billing|quota/i.test(`${code} ${pmsg}`)) {
        return new AppError("STT_QUOTA", FREE_LIMIT_MESSAGE, { detail, status: 502 });
      }
      const retryAfterMs = parseRetryAfter(err.headers);
      const daily = isDailyLimit(`${code} ${pmsg}`);
      return new AppError("STT_RATE_LIMIT", daily ? FREE_LIMIT_MESSAGE : "받아쓰기 요청이 잠시 몰렸어요. 조금 뒤 다시 시도하거나 브라우저에서 받아쓸 수 있어요.", {
        detail,
        status: 502,
        retryable: true,
        retryAfterMs: retryAfterMs ?? null,
      });
    }
    if (status === 408) {
      return new AppError("STT_TIMEOUT", "받아쓰기 서버가 제시간에 답하지 않았어요.", { detail, retryable: true, status: 502 });
    }
    if (status >= 500) {
      return new AppError("STT_UNAVAILABLE", "받아쓰기 서버에 잠시 문제가 생겼어요.", {
        detail,
        retryable: true,
        retryAfterMs: parseRetryAfter(err.headers),
        status: 502,
      });
    }
    if (status === 400 || status === 422 || status === 415) {
      return new AppError("STT_BAD_REQUEST", "받아쓰기 서버가 요청을 받지 않았어요. 언어 설정이나 녹음 형식을 확인해 주세요.", { detail, status: 502 });
    }
    return new AppError("STT_FAILED", "받아쓰기 요청이 실패했어요.", { detail, status: 502 });
  }

  if (err instanceof SyntaxError) {
    return new AppError("STT_BAD_RESPONSE", "받아쓰기 서버의 응답을 읽지 못했어요. 설정에서 연결을 확인해 주세요.", {
      detail: clean(`${err.message} · OpenAI 호환 서버인지 확인해요.`),
    });
  }

  const message = err instanceof Error ? err.message : String(err);
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (code && ["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "EPIPE", "EHOSTUNREACH"].includes(code)) {
    return new AppError("STT_UNAVAILABLE", "받아쓰기 서버에 연결하지 못했어요.", { detail: clean(`주소: ${base} · ${code}: ${message}`), retryable: true });
  }
  return new AppError("STT_FAILED", "받아쓰는 중에 예상하지 못한 문제가 생겼어요.", { detail: clean(causeText(err)) });
}
