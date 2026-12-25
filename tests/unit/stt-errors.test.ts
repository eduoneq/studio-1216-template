import { describe, expect, it } from "vitest";
import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIUserAbortError,
  AuthenticationError,
  BadRequestError,
  InternalServerError,
  NotFoundError,
  PermissionDeniedError,
  RateLimitError,
} from "openai";
import { AppError } from "@/lib/server/errors";
import { FREE_LIMIT_MESSAGE, displayBaseUrl, mapSttError, parseRetryAfter, redactSecrets } from "@/lib/stt/errors";

const ctx = { baseUrl: "https://stt.example.com/v1", model: "whisper-1", secrets: ["sk-live-SECRET-1234567890"], timeoutMs: 900_000 };

function headers(h: Record<string, string> = {}): Headers {
  return new Headers(h);
}

describe("STT 오류 → 한국어 사유 (S12-F02 '실패 시 사유가 보인다')", () => {
  it("401/403 → STT_AUTH (API 키), 상세에 키가 남지 않는다", () => {
    const err = new AuthenticationError(401, { message: "Incorrect API key provided: sk-live-SECRET-1234567890" }, undefined, headers());
    const e = mapSttError(err, ctx);
    expect(e).toBeInstanceOf(AppError);
    expect(e.code).toBe("STT_AUTH");
    expect(e.message).toContain("API 키");
    expect(e.retryable).toBe(false);
    expect(e.detail).toContain("HTTP 401");
    expect(e.detail).toContain("stt.example.com");
    expect(e.detail).not.toContain("SECRET");
    expect(mapSttError(new PermissionDeniedError(403, { message: "forbidden" }, undefined, headers()), ctx).code).toBe("STT_AUTH");
  });

  it("429 → STT_RATE_LIMIT(재시도, Retry-After 반영) / 크레딧 부족 → STT_QUOTA(재시도 안 함)", () => {
    const rl = mapSttError(new RateLimitError(429, { message: "Rate limit reached", code: "rate_limit_exceeded" }, undefined, headers({ "retry-after": "2" })), ctx);
    expect(rl.code).toBe("STT_RATE_LIMIT");
    expect(rl.retryable).toBe(true);
    expect(rl.retryAfterMs).toBe(2000);
    const quota = mapSttError(new RateLimitError(429, { message: "You exceeded your current quota", code: "insufficient_quota" }, undefined, headers()), ctx);
    expect(quota.code).toBe("STT_QUOTA");
    expect(quota.retryable).toBe(false);
  });

  it("무료 한도 초과(크레딧 부족·하루 한도 429) → 원인과 다음 행동을 한 줄로", () => {
    expect(FREE_LIMIT_MESSAGE).toBe("오늘 무료 받아쓰기 시간을 다 썼어요. 내일 다시 시도하거나 브라우저에서 받아쓸 수 있어요.");
    const quota = mapSttError(new RateLimitError(429, { message: "You exceeded your current quota", code: "insufficient_quota" }, undefined, headers()), ctx);
    expect(quota.message).toBe(FREE_LIMIT_MESSAGE);
    expect(quota.detail).toContain("HTTP 429");
    // Groq 무료 등급: 하루 오디오 시간 한도(ASPD)는 rate_limit_exceeded 로 온다 — 코드(재시도)는 그대로, 문구만 무료 한도
    const daily = mapSttError(
      new RateLimitError(429, { message: "Rate limit reached for model `whisper-large-v3-turbo` on seconds of audio per day (ASPD): Limit 28800, Used 28790", code: "rate_limit_exceeded" }, undefined, headers()),
      ctx,
    );
    expect(daily.code).toBe("STT_RATE_LIMIT");
    expect(daily.retryable).toBe(true);
    expect(daily.message).toBe(FREE_LIMIT_MESSAGE);
    // 분당 한도는 하루 한도처럼 말하지 않는다
    const perMinute = mapSttError(new RateLimitError(429, { message: "Rate limit reached: requests per minute (RPM)", code: "rate_limit_exceeded" }, undefined, headers()), ctx);
    expect(perMinute.message).not.toBe(FREE_LIMIT_MESSAGE);
    expect(perMinute.message).toContain("브라우저에서 받아쓸 수 있어요");
  });

  it("413 → STT_TOO_LARGE, 400 → STT_BAD_REQUEST(제공자 메시지 포함), 404 → STT_NOT_FOUND", () => {
    const big = mapSttError(Object.assign(new InternalServerError(413, { message: "Maximum content size limit exceeded" }, undefined, headers())), ctx);
    expect(big.code).toBe("STT_TOO_LARGE");
    // 환경 변수 이름은 화면 문구가 아니라 접힌 기술 상세에
    expect(big.message).not.toContain("STT_CHUNK_SECONDS");
    expect(big.detail).toContain("STT_CHUNK_SECONDS");
    const bad = mapSttError(new BadRequestError(400, { message: "Invalid language 'xx'" }, undefined, headers()), ctx);
    expect(bad.code).toBe("STT_BAD_REQUEST");
    expect(bad.message).toContain("언어 설정");
    expect(bad.detail).toContain("Invalid language 'xx'");
    expect(bad.retryable).toBe(false);
    const nf = mapSttError(new NotFoundError(404, { message: "model not found" }, undefined, headers()), ctx);
    expect(nf.code).toBe("STT_NOT_FOUND");
    expect(nf.message).toContain("모델 이름");
    expect(nf.detail).toContain("whisper-1");
  });

  it("5xx·연결 실패 → STT_UNAVAILABLE(재시도, 주소 표시), 시간 초과 → STT_TIMEOUT", () => {
    const s5 = mapSttError(new InternalServerError(503, { message: "overloaded" }, undefined, headers()), ctx);
    expect(s5.code).toBe("STT_UNAVAILABLE");
    expect(s5.retryable).toBe(true);
    expect(s5.message).not.toContain("HTTP");
    expect(s5.detail).toContain("HTTP 503");
    const conn = mapSttError(new APIConnectionError({ message: "Connection error.", cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8000"), { code: "ECONNREFUSED" }) }), ctx);
    expect(conn.code).toBe("STT_UNAVAILABLE");
    expect(conn.message).toBe("받아쓰기 서버에 연결하지 못했어요.");
    expect(conn.detail).toContain("주소: https://stt.example.com/v1");
    expect(conn.detail).toContain("ECONNREFUSED");
    expect(conn.retryable).toBe(true);
    const to = mapSttError(new APIConnectionTimeoutError(), ctx);
    expect(to.code).toBe("STT_TIMEOUT");
    expect(to.message).toContain("900초");
    expect(to.retryable).toBe(true);
    const raw = mapSttError(Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }), ctx);
    expect(raw.code).toBe("STT_UNAVAILABLE");
  });

  it("취소는 CANCELED(AbortError)로, 이미 AppError 면 그대로", () => {
    const ab = mapSttError(new APIUserAbortError(), ctx);
    expect(ab.code).toBe("CANCELED");
    expect(ab.name).toBe("AbortError");
    const app = new AppError("X", "y");
    expect(mapSttError(app, ctx)).toBe(app);
    expect(mapSttError(new SyntaxError("Unexpected token <"), ctx).code).toBe("STT_BAD_RESPONSE");
    expect(mapSttError("weird", ctx).code).toBe("STT_FAILED");
  });

  it("키·토큰 가리기, 주소의 자격 정보 제거, Retry-After 해석", () => {
    expect(redactSecrets("key sk-proj-abcdefghijklmnop and Bearer abc.def.ghi123 and gsk_ABCDEF123456", [])).toBe("key *** and Bearer *** and ***");
    expect(redactSecrets("token=supersecretvalue1", [])).toBe("***");
    expect(redactSecrets("my custom-key-xyz here", ["custom-key-xyz"])).toBe("my *** here");
    expect(displayBaseUrl("https://user:pass@host.example/v1?key=abc")).toBe("https://host.example/v1");
    expect(parseRetryAfter(headers({ "retry-after": "3" }))).toBe(3000);
    expect(parseRetryAfter(headers({ "retry-after-ms": "1500", "retry-after": "9" }))).toBe(1500);
    const now = Date.parse("2026-11-10T00:00:00Z");
    expect(parseRetryAfter(headers({ "retry-after": "Tue, 10 Nov 2026 00:00:05 GMT" }), now)).toBe(5000);
    expect(parseRetryAfter(headers({}))).toBeNull();
    expect(parseRetryAfter(null)).toBeNull();
  });
});
