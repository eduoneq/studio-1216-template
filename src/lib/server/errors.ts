/**
 * 사용자에게 보여줄 오류(한국어 메시지 + 기계 판독 코드 + 기술 상세).
 * S12-F01/F02 검수 기준 "실패 시 사유가 화면에 남는다"를 위해 모든 실패는 이 형태로 저장한다.
 */
/**
 * Next.js 는 instrumentation·route 번들마다 이 모듈의 사본을 따로 가질 수 있다.
 * 그러면 다른 사본에서 만든 AppError 에 대해 `instanceof` 가 false 가 되어 실패 사유가
 * "예기치 못한 오류"로 바뀐다. 전역 심볼 표식 + Symbol.hasInstance 로 사본과 무관하게 판별한다.
 */
import { particle } from "@/lib/format";
import { redactServerPaths } from "@/lib/server/redact";

const APP_ERROR_BRAND = Symbol.for("studio1216.AppError");

export class AppError extends Error {
  static [Symbol.hasInstance](value: unknown): boolean {
    return typeof value === "object" && value !== null && (value as Record<symbol, unknown>)[APP_ERROR_BRAND] === true;
  }

  readonly code: string;
  readonly status: number;
  readonly detail: string | null;
  /** 작업(Job) 재시도 가능 여부 */
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;

  constructor(
    code: string,
    message: string,
    opts: { status?: number; detail?: string | null; retryable?: boolean; retryAfterMs?: number | null; cause?: unknown } = {},
  ) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    Object.defineProperty(this, APP_ERROR_BRAND, { value: true, enumerable: false });
    this.name = "AppError";
    this.code = code;
    this.status = opts.status ?? 400;
    this.detail = opts.detail ?? null;
    this.retryable = opts.retryable ?? false;
    this.retryAfterMs = opts.retryAfterMs ?? null;
  }
}

/** "인터뷰를 찾을 수 없어요." — 조사는 받침에 맞춰 고른다 */
export const notFound = (what = "항목") => new AppError("NOT_FOUND", `${what}${particle(what, "을", "를")} 찾을 수 없어요.`, { status: 404 });

export function describeError(err: unknown): { code: string; message: string; detail: string | null; retryable: boolean; retryAfterMs: number | null } {
  if (err instanceof AppError) {
    return { code: err.code, message: err.message, detail: err.detail, retryable: err.retryable, retryAfterMs: err.retryAfterMs };
  }
  if (err instanceof Error) {
    if (err.name === "AbortError") {
      return { code: "CANCELED", message: "작업을 취소했어요.", detail: null, retryable: false, retryAfterMs: null };
    }
    // 파일 시스템 오류 등에는 서버 절대 경로가 들어 있다 — 화면·DB 에 남기기 전에 지운다
    return { code: "INTERNAL", message: "예상하지 못한 문제가 생겼어요.", detail: redactServerPaths(err.message).slice(0, 2000), retryable: false, retryAfterMs: null };
  }
  return { code: "INTERNAL", message: "예상하지 못한 문제가 생겼어요.", detail: redactServerPaths(String(err)).slice(0, 2000), retryable: false, retryAfterMs: null };
}
