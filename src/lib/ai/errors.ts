import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { AppError } from "@/lib/server/errors";

/**
 * AI 제공자 오류 → 사용자에게 보여 줄 한국어 사유(AppError).
 * 일시적 오류(429·5xx·과부하·연결)는 retryable → 작업 대기열이 지수 백오프로 다시 시도한다.
 * 상세(detail)에는 HTTP 상태·요청 ID·제공자 메시지를 남기되 API 키는 절대 넣지 않는다.
 * 화면 문구(message)는 해요체 한 줄로 원인과 할 일만 말하고, 환경 변수 이름 같은 관리자용 조치는
 * 상세(detail)의 "관리자:" 항목에 둔다(작업 화면에서는 '기술 상세 보기'를 눌러야 보인다).
 */

const MIN_RETRY_MS = 1_000;
const MAX_RETRY_MS = 5 * 60_000;

function maskSecrets(s: string): string {
  return s.replace(/sk-[A-Za-z0-9_-]{8,}/g, "sk-***").replace(/(x-api-key|authorization)\s*[:=]\s*\S+/gi, "$1: ***");
}

function retryAfterFrom(headers: Headers | undefined): number | null {
  if (!headers) return null;
  const ms = headers.get("retry-after-ms");
  if (ms && Number.isFinite(Number(ms))) return clampRetry(Number(ms));
  const ra = headers.get("retry-after");
  if (!ra) return null;
  const sec = Number(ra);
  if (Number.isFinite(sec)) return clampRetry(sec * 1000);
  const date = Date.parse(ra);
  return Number.isFinite(date) ? clampRetry(date - Date.now()) : null;
}

function clampRetry(ms: number): number {
  return Math.min(MAX_RETRY_MS, Math.max(MIN_RETRY_MS, Math.round(ms)));
}

/** 상세에 붙이는 관리자 조치 안내 */
function admin(action: string): string {
  return `관리자: ${action}`;
}

function detailOf(parts: Array<string | null | undefined>): string {
  return maskSecrets(parts.filter(Boolean).join(" · ")).slice(0, 2000);
}

/** AbortError(작업 취소) 는 그대로 던져 작업 실행기가 '취소'로 처리하게 한다 */
function isAbort(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || err.name === "APIUserAbortError");
}

/** 크레딧(잔액)·결제 문제 — 402 billing_error 이거나, 400 으로 "credit balance is too low" 를 돌려주는 경우 */
const BILLING_RE = /credit balance is too low|purchase credits|plans\s*(?:&|and)\s*billing|payment (?:method|required)|billing/i;
/** 입력이 컨텍스트 한도를 넘음 — "prompt is too long: 1043210 tokens > 1000000 maximum", "input length and `max_tokens` exceed context limit" */
const PROMPT_TOO_LONG_RE = /prompt is too long|input is too long|exceeds? (?:the )?context (?:limit|window|length)|context (?:window|length) (?:limit|exceeded)|tokens? > \d+ maximum|maximum context length/i;
/** 서버 측 대체 모델(fallbacks·beta 헤더)을 받아들이지 않음 — 게이트웨이·계정에 따라 */
const FALLBACKS_RE = /\bfallbacks?\b|server-side-fallback|anthropic-beta/i;

/** 400/422 가 서버 측 대체 모델(fallbacks) 때문인지 — anthropic.ts 가 한 번 빼고 다시 보낼지 판단 */
export function isFallbacksRejection(err: unknown): boolean {
  return err instanceof Anthropic.APIError && (err.status === 400 || err.status === 422) && FALLBACKS_RE.test(err.apiMessage ?? err.message ?? "");
}

/**
 * Claude SDK 오류 → 한국어 사유. 상태 코드가 없는 스트림 중 오류(SSE `event: error`)도 있으므로
 * 상태 코드 또는 API 오류 종류(`error.type`)로 나눈다.
 */
export function mapAnthropicError(err: unknown, model: string): unknown {
  if (err instanceof AppError || isAbort(err)) return err;
  if (err instanceof Anthropic.APIUserAbortError) return err;
  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    return new AppError("AI_TIMEOUT", "Claude 응답이 너무 늦어요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true, detail: detailOf([err.message]) });
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return new AppError("AI_UNAVAILABLE", "Claude에 연결하지 못했어요. 잠시 뒤 자동으로 다시 시도해요.", {
      retryable: true,
      detail: detailOf([err.message, err.cause instanceof Error ? err.cause.message : null, admin("서버의 네트워크 상태 확인")]),
    });
  }
  if (err instanceof Anthropic.APIError) {
    const status = err.status;
    const type: string | null = err.type;
    const apiMessage = err.apiMessage ?? err.message ?? "";
    const detail = detailOf([
      `HTTP ${status ?? "?"}${status === undefined ? " (스트림 중 오류)" : ""}`,
      type,
      err.errorCode ? `error_code ${err.errorCode}` : null,
      apiMessage,
      err.requestID ? `request-id ${err.requestID}` : null,
      `model ${model}`,
    ]);
    if (status === 402 || type === "billing_error" || ((status === 400 || status === 403) && BILLING_RE.test(apiMessage))) {
      return new AppError(
        "AI_BILLING",
        "AI 이용 크레딧(잔액)이 부족하거나 결제에 문제가 있어요. 관리자가 결제 상태를 확인하면 다시 시도할 수 있어요.",
        { detail: detailOf([detail, admin("Anthropic Console 의 Plans & Billing 에서 잔액과 결제 수단 확인")]) },
      );
    }
    if (err.errorCode === "enforced_spend_limit_reached") {
      return new AppError(
        "AI_SPEND_LIMIT",
        "이번 달 AI 사용 한도에 도달해 요청이 막혔어요. 관리자가 한도를 올리거나 다음 달이 되면 다시 쓸 수 있어요.",
        { detail: detailOf([detail, admin("Anthropic Console 의 Limits 에서 월 사용 한도(spend limit) 조정")]) },
      );
    }
    if (status === 401 || type === "authentication_error") {
      return new AppError("AI_AUTH", "Claude 연결 키가 올바르지 않아요. 설정에서 연결 상태를 확인해야 해요.", { detail: detailOf([detail, admin("서버의 ANTHROPIC_API_KEY 확인")]) });
    }
    if (status === 403 || type === "permission_error") {
      return new AppError("AI_AUTH", "이 연결 키에는 지정한 Claude 모델을 쓸 권한이 없어요. 설정에서 연결 상태를 확인해야 해요.", { detail: detailOf([detail, admin("키의 권한 또는 ANTHROPIC_MODEL 확인")]) });
    }
    if (status === 404 || type === "not_found_error") {
      return new AppError("AI_MODEL_NOT_FOUND", "지정한 Claude 모델을 찾지 못했어요. 설정에서 모델 이름을 확인해야 해요.", { detail: detailOf([detail, admin("ANTHROPIC_MODEL 확인")]) });
    }
    if (status === 429 || type === "rate_limit_error") {
      return new AppError("AI_RATE_LIMIT", "Claude 사용량이 잠시 한도에 걸렸어요. 잠시 뒤 자동으로 다시 시도해요.", {
        retryable: true,
        retryAfterMs: retryAfterFrom(err.headers) ?? 20_000,
        detail,
      });
    }
    if (status === 413 || type === "request_too_large") {
      return new AppError("AI_TOO_LARGE", "전사문이 너무 길어 한 번에 보낼 수 없어요. 녹음을 나눠서 골라야 해요.", { detail });
    }
    if (status === 529 || type === "overloaded_error") {
      return new AppError("AI_OVERLOADED", "Claude 서버가 잠시 과부하 상태예요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true, retryAfterMs: retryAfterFrom(err.headers), detail });
    }
    if (status === 408 || status === 504 || type === "timeout_error") {
      return new AppError("AI_TIMEOUT", "Claude 응답이 너무 늦어요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true, retryAfterMs: retryAfterFrom(err.headers), detail });
    }
    if ((status !== undefined && status >= 500) || type === "api_error") {
      return new AppError("AI_UNAVAILABLE", "Claude 서버 오류로 요청을 처리하지 못했어요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true, retryAfterMs: retryAfterFrom(err.headers), detail });
    }
    if (status === 400 || status === 422 || type === "invalid_request_error") {
      if (PROMPT_TOO_LONG_RE.test(apiMessage)) {
        return new AppError("AI_CONTEXT_EXCEEDED", "전사문이 AI가 한 번에 읽을 수 있는 양을 넘었어요. 녹음을 나눠서 골라야 해요.", { detail: detailOf([detail, "컨텍스트 한도 초과"]) });
      }
      if (FALLBACKS_RE.test(apiMessage)) {
        return new AppError(
          "AI_FALLBACKS_UNSUPPORTED",
          "Claude 연결 경로가 대체 모델 요청을 받아들이지 않았어요. 관리자가 설정을 바꾸면 다시 시도할 수 있어요.",
          { detail: detailOf([detail, admin("API 또는 중간 프록시·게이트웨이가 서버 측 대체 모델(fallbacks)을 막음 → 서버 환경 변수 ANTHROPIC_FALLBACKS=off")]) },
        );
      }
      return new AppError("AI_BAD_REQUEST", "Claude가 요청 형식을 받아들이지 않았어요. 기술 상세를 관리자에게 전하면 원인을 찾을 수 있어요.", { detail });
    }
    return new AppError("AI_ERROR", "Claude 요청이 실패했어요.", { detail });
  }
  if (err instanceof Anthropic.AnthropicError) {
    const cause = droppedConnectionCause(err);
    if (cause) {
      return new AppError("AI_UNAVAILABLE", "Claude 응답을 받는 중 연결이 끊어졌어요. 잠시 뒤 자동으로 다시 시도해요.", {
        retryable: true,
        detail: detailOf([err.message, cause, `model ${model}`]),
      });
    }
    return new AppError("AI_BAD_OUTPUT", "Claude 응답을 읽지 못했어요. 다시 시도할 수 있어요.", { detail: detailOf([err.message]) });
  }
  return err;
}

/**
 * 스트림을 받는 중 연결이 끊김 — SDK 는 fetch 오류(TypeError: terminated · UND_ERR_SOCKET 등)를 AnthropicError 로 감싸 던진다.
 * 끊긴 경우면 원인 설명, 아니면 null
 */
function droppedConnectionCause(err: InstanceType<typeof Anthropic.AnthropicError>): string | null {
  const cause = (err as { cause?: unknown }).cause;
  if (!(cause instanceof Error)) return null;
  const inner = (cause as { cause?: unknown }).cause;
  const code = (cause as { code?: unknown }).code ?? (inner as { code?: unknown } | undefined)?.code;
  const network = cause.name === "TypeError" || (typeof code === "string" && /^(UND_ERR|ECONN|EPIPE|ETIMEDOUT|ENOTFOUND|EAI_AGAIN)/.test(code));
  if (!network) return null;
  return [cause.name, cause.message, typeof code === "string" ? code : null, inner instanceof Error ? inner.message : null].filter(Boolean).join(" · ");
}

export function mapOpenAiError(err: unknown, model: string, baseUrl: string | undefined): unknown {
  if (err instanceof AppError || isAbort(err)) return err;
  if (err instanceof OpenAI.APIUserAbortError) return err;
  const where = baseUrl ? `endpoint ${baseUrl}` : null;
  if (err instanceof OpenAI.APIConnectionTimeoutError) {
    return new AppError("AI_TIMEOUT", "AI 서버 응답이 너무 늦어요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true, detail: detailOf([err.message, where]) });
  }
  if (err instanceof OpenAI.APIConnectionError) {
    return new AppError("AI_UNAVAILABLE", "AI 서버에 연결하지 못했어요. 설정에서 연결 상태를 확인해야 해요.", {
      retryable: true,
      detail: detailOf([err.message, where, admin("LLM_BASE_URL 과 LLM 서버(OpenAI 호환) 실행 상태 확인")]),
    });
  }
  if (err instanceof OpenAI.APIError) {
    const detail = detailOf([`HTTP ${err.status ?? "?"}`, err.message, err.requestID ? `request-id ${err.requestID}` : null, `model ${model}`, where]);
    if (err instanceof OpenAI.AuthenticationError || err instanceof OpenAI.PermissionDeniedError) {
      return new AppError("AI_AUTH", "AI 서버가 연결 키를 받아들이지 않았어요. 설정에서 연결 상태를 확인해야 해요.", { detail: detailOf([detail, admin("LLM_API_KEY 확인")]) });
    }
    if (err instanceof OpenAI.NotFoundError) {
      return new AppError("AI_MODEL_NOT_FOUND", "지정한 AI 모델을 찾지 못했어요. 설정에서 모델 이름을 확인해야 해요.", { detail: detailOf([detail, admin("LLM_MODEL 과 모델 설치 여부 확인")]) });
    }
    if (err instanceof OpenAI.RateLimitError) {
      return new AppError("AI_RATE_LIMIT", "AI 서버 사용량이 잠시 한도에 걸렸어요. 잠시 뒤 자동으로 다시 시도해요.", {
        retryable: true,
        retryAfterMs: retryAfterFrom(err.headers) ?? 20_000,
        detail,
      });
    }
    if (err instanceof OpenAI.InternalServerError || (err.status !== undefined && err.status >= 500)) {
      return new AppError("AI_UNAVAILABLE", "AI 서버 오류로 요청을 처리하지 못했어요. 잠시 뒤 자동으로 다시 시도해요.", {
        retryable: true,
        retryAfterMs: retryAfterFrom(err.headers),
        detail,
      });
    }
    if (err instanceof OpenAI.BadRequestError || err instanceof OpenAI.UnprocessableEntityError) {
      return new AppError("AI_BAD_REQUEST", "AI 서버가 요청 형식을 받아들이지 않았어요. 기술 상세를 관리자에게 전하면 원인을 찾을 수 있어요.", { detail: detailOf([detail, admin("모델이 JSON 출력을 지원하는지 확인")]) });
    }
    return new AppError("AI_ERROR", "AI 요청이 실패했어요.", { detail });
  }
  if (err instanceof OpenAI.OpenAIError) {
    return new AppError("AI_ERROR", "AI 요청이 실패했어요.", { detail: detailOf([err.message, where]) });
  }
  return err;
}

export type AiTaskKind = "drafts" | "qa";

/**
 * 길이 한도에서 잘렸을 때 — 정리와 질문하기는 해결 방법이 다르다(질문에는 섹션이 없다).
 * hint: 제공자별 관리자 안내 — 화면 문구가 아니라 상세(detail)에 붙인다
 */
export function truncatedError(kind: AiTaskKind, detail: string, hint: string | null = null): AppError {
  const message =
    kind === "qa"
      ? "답이 길이 한도에서 잘렸어요. 질문할 녹음 수를 줄이거나 질문을 좁혀서 다시 물어볼 수 있어요."
      : "정리가 길이 한도에서 잘렸어요. 녹음 수를 줄이거나 섹션별로 나눠 다시 만들 수 있어요.";
  return new AppError("AI_TRUNCATED", message, { detail: hint ? detailOf([detail, admin(hint)]) : detail });
}

/** 응답 중단 사유(stop_reason) 확인 — 내용(content)을 읽기 전에 반드시 호출 */
export function assertClaudeStop(
  msg: {
    stop_reason: string | null;
    stop_details?: { category?: string | null; explanation?: string | null } | null;
    model: string;
    usage?: { output_tokens?: number | null; output_tokens_details?: { thinking_tokens?: number | null } | null } | null;
  },
  kind: AiTaskKind,
  limits: { maxTokens?: number; effort?: string } = {},
): void {
  switch (msg.stop_reason) {
    case "refusal": {
      const cat = msg.stop_details?.category ?? null;
      throw new AppError("AI_REFUSED", "Claude가 안전 정책에 따라 이 요청에 답하지 않았어요. 전사문 내용을 확인한 뒤 다시 시도할 수 있어요.", {
        detail: detailOf([`stop_reason refusal`, `category ${cat ?? "없음"}`, msg.stop_details?.explanation ?? null, `model ${msg.model}`]),
      });
    }
    case "max_tokens": {
      const thinking = msg.usage?.output_tokens_details?.thinking_tokens;
      throw truncatedError(
        kind,
        detailOf([
          `stop_reason max_tokens`,
          limits.maxTokens ? `max_tokens ${limits.maxTokens}` : null,
          limits.effort ? `effort ${limits.effort}` : null,
          typeof msg.usage?.output_tokens === "number" ? `output_tokens ${msg.usage.output_tokens}` : null,
          typeof thinking === "number" ? `thinking_tokens ${thinking}` : null,
          `model ${msg.model}`,
        ]),
        // 사고(thinking) 토큰도 길이 한도에 들어가므로 effort 를 낮추면 여유가 생긴다
        "계속되면 ANTHROPIC_EFFORT 를 낮추기",
      );
    }
    case "model_context_window_exceeded":
      throw new AppError("AI_CONTEXT_EXCEEDED", "전사문이 AI가 한 번에 읽을 수 있는 양을 넘었어요. 녹음을 나눠서 골라야 해요.", {
        detail: detailOf([`stop_reason model_context_window_exceeded`, `model ${msg.model}`]),
      });
    default:
      return;
  }
}
