import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { basePollDelay, HF_EXPIRES_CONFIG_MESSAGE, HF_MESSAGES, HiggsfieldClient, mapHttpError, parseRetryAfter, parseStatusResponse, sniffMediaType, type HfStatusResult } from "@/lib/higgsfield/client";
import { getConfig, parseHfExpiresAfter, resetConfigForTests } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";

const BASE = "https://api.higgsfield.test";
const SECRET = "very-secret-value";

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(handler: (url: string, init: RequestInit, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {}, calls.length);
  }) as typeof fetch;
  return { f, calls };
}

function client(f: typeof fetch, extra: Partial<ConstructorParameters<typeof HiggsfieldClient>[0]> = {}) {
  return new HiggsfieldClient({ baseUrl: BASE, keyId: "kid", keySecret: SECRET, fetch: f, ...extra });
}

const jsonRes = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function headersOf(init: RequestInit): Record<string, string> {
  return Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
}

async function catchErr(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected rejection");
}

describe("Higgsfield 클라이언트 — 요청 형식", () => {
  it("submit: Key 인증·Idempotency-Key·Hf-Expires-After 헤더와 JSON 본문", async () => {
    const { f, calls } = fakeFetch(() => jsonRes(200, { status: "queued", request_id: "req-123", status_url: `${BASE}/requests/req-123/status`, cancel_url: `${BASE}/requests/req-123/cancel` }));
    const r = await client(f, { expiresAfterSec: 7200 }).submit("recraft/v4.1/text-to-image", { prompt: "a ring" }, { idempotencyKey: "idem_abc" });
    expect(r).toEqual({ requestId: "req-123", status: "queued", statusUrl: `${BASE}/requests/req-123/status`, cancelUrl: `${BASE}/requests/req-123/cancel` });
    expect(calls[0]!.url).toBe(`${BASE}/recraft/v4.1/text-to-image`);
    const h = headersOf(calls[0]!.init);
    expect(h.authorization).toBe(`Key kid:${SECRET}`);
    expect(h["idempotency-key"]).toBe("idem_abc");
    expect(h["hf-expires-after"]).toBe("7200");
    expect(h["content-type"]).toBe("application/json");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ prompt: "a ring" });
  });

  it("잘못된 endpoint id 는 보내지 않는다", async () => {
    const { f, calls } = fakeFetch(() => jsonRes(200, {}));
    const e = await catchErr(client(f).submit("../admin", {}, { idempotencyKey: "k" }));
    expect(e.code).toBe("VISUAL_BAD_MODEL");
    expect(calls).toHaveLength(0);
  });

  it("estimate: /estimate/<endpoint> 로 같은 본문 → usd 문자열", async () => {
    const { f, calls } = fakeFetch(() => jsonRes(200, { usd: "0.094" }));
    expect(await client(f).estimate("z-image/turbo", { prompt: "x" })).toEqual({ usd: "0.094" });
    expect(calls[0]!.url).toBe(`${BASE}/estimate/z-image/turbo`);
  });

  it("uploadFile: 업로드 URL 발급(인증) → upload_headers 그대로 PUT (인증 없음) → public_url", async () => {
    const { f, calls } = fakeFetch((url) => {
      if (url.endsWith("/files/generate-upload-url")) {
        return jsonRes(200, { public_url: "https://cdn.test/u/1.png", upload_url: "https://s3.test/put/1?sig=abc", upload_headers: { "Content-Type": "image/png", "x-amz-acl": "public-read" } });
      }
      return new Response(null, { status: 200 });
    });
    const url = await client(f).uploadFile(new Uint8Array([1, 2, 3]), "image/png");
    expect(url).toBe("https://cdn.test/u/1.png");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ content_type: "image/png" });
    expect(headersOf(calls[0]!.init).authorization).toMatch(/^Key /);
    expect(calls[1]!.url).toBe("https://s3.test/put/1?sig=abc");
    expect(calls[1]!.init.method).toBe("PUT");
    expect(calls[1]!.init.headers).toEqual({ "Content-Type": "image/png", "x-amz-acl": "public-read" });
  });

  it("cancel: 202 → true, 대기 중이 아니면(400) false — 던지지 않는다", async () => {
    const ok = fakeFetch(() => new Response(null, { status: 202 }));
    expect(await client(ok.f).cancel("req-1")).toBe(true);
    expect(ok.calls[0]!.url).toBe(`${BASE}/requests/req-1/cancel`);
    const no = fakeFetch(() => jsonRes(400, { detail: "not queued" }));
    expect(await client(no.f).cancel("req-1")).toBe(false);
  });
});

describe("Higgsfield 오류 → AppError 코드", () => {
  const h = (o: Record<string, string> = {}) => new Headers(o);

  it("상태 코드별 매핑과 재시도 여부", () => {
    const cases: Array<[number, string, boolean]> = [
      [400, "HF_VALIDATION", false],
      [401, "HF_AUTH", false],
      [403, "HF_BALANCE", false],
      [404, "HF_MODEL_UNAVAILABLE", false],
      [422, "HF_VALIDATION", false],
      [423, "HF_MODEL_BLOCKED", true],
      [429, "HF_QUEUE_FULL", true],
      [500, "HF_UNAVAILABLE", true],
      [503, "HF_UNAVAILABLE", true],
    ];
    for (const [status, code, retryable] of cases) {
      const e = mapHttpError(status, JSON.stringify({ detail: "x" }), h());
      expect(e.code, String(status)).toBe(code);
      expect(e.retryable, String(status)).toBe(retryable);
      expect(e.message).toMatch(/[가-힣]/);
    }
    expect(mapHttpError(404, "{}", h(), "status").code).toBe("HF_REQUEST_NOT_FOUND");
  });

  it("400 detail 목록과 X-Correlation-ID 를 기술 상세에 남긴다", () => {
    const e = mapHttpError(
      400,
      JSON.stringify({
        detail: [
          { loc: ["body", "prompt"], msg: "Field required" },
          { loc: ["body", "aspect_ratio"], msg: "Invalid" },
        ],
      }),
      h({ "X-Correlation-ID": "corr-42" }),
    );
    expect(e.code).toBe("HF_VALIDATION");
    expect(e.detail).toContain("HTTP 400");
    expect(e.detail).toContain("X-Correlation-ID: corr-42");
    expect(e.detail).toContain("prompt: Field required");
    expect(e.detail).toContain("aspect_ratio: Invalid");
  });

  it("429: 본문 retry_after_seconds 우선, 없으면 Retry-After 헤더", () => {
    const a = mapHttpError(429, JSON.stringify({ detail: { code: "account_queue_full", retry_after_seconds: 7 } }), h({ "Retry-After": "3" }));
    expect(a.code).toBe("HF_QUEUE_FULL");
    expect(a.retryable).toBe(true);
    expect(a.retryAfterMs).toBe(7000);
    expect(a.detail).toContain("account_queue_full");
    const b = mapHttpError(429, JSON.stringify({ detail: "slow down" }), h({ "Retry-After": "3" }));
    expect(b.retryAfterMs).toBe(3000);
    const c = mapHttpError(503, "", h({ "Retry-After": "12" }));
    expect(c.retryAfterMs).toBe(12_000);
  });

  it("Retry-After: 초·HTTP 날짜, 1초~15분으로 제한", () => {
    const now = Date.parse("2026-11-10T00:00:00Z");
    expect(parseRetryAfter("5", now)).toBe(5000);
    expect(parseRetryAfter("0", now)).toBe(1000);
    expect(parseRetryAfter("99999", now)).toBe(15 * 60_000);
    expect(parseRetryAfter(new Date(now + 30_000).toUTCString(), now)).toBe(30_000);
    expect(parseRetryAfter("soon", now)).toBeNull();
    expect(parseRetryAfter(null)).toBeNull();
  });

  it("네트워크 오류 → 재시도 가능한 HF_UNAVAILABLE, 비밀 키는 오류에 남지 않는다", async () => {
    const { f } = fakeFetch(() => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED", message: "connect ECONNREFUSED" } });
    });
    const e = await catchErr(client(f).submit("z-image/turbo", { prompt: "x" }, { idempotencyKey: "k" }));
    expect(e.code).toBe("HF_UNAVAILABLE");
    expect(e.retryable).toBe(true);
    expect(e.detail).toContain("ECONNREFUSED");
    expect(`${e.message} ${e.detail}`).not.toContain(SECRET);
  });

  it("403: 비활성·만료 키(Cache-Control: no-store 또는 키 문구)는 HF_KEY_DISABLED, 잔액 부족은 HF_BALANCE (402 도 잔액)", () => {
    const disabled = mapHttpError(403, JSON.stringify({ detail: "API key is disabled" }), h({ "Cache-Control": "no-store" }));
    expect(disabled.code).toBe("HF_KEY_DISABLED");
    expect(disabled.retryable).toBe(false);
    expect(disabled.message).toBe(HF_MESSAGES.HF_KEY_DISABLED);
    expect(disabled.message).not.toContain("크레딧");
    // 본문 없이 no-store 만 와도 키 문제
    expect(mapHttpError(403, "", h({ "Cache-Control": "private, no-store" })).code).toBe("HF_KEY_DISABLED");
    // 헤더가 없어도 키 만료 문구면 키 문제
    expect(mapHttpError(403, JSON.stringify({ detail: "API key expired" }), h()).code).toBe("HF_KEY_DISABLED");
    // 잔액 문구는 no-store 가 붙어도 잔액 부족
    expect(mapHttpError(403, JSON.stringify({ detail: "Insufficient balance" }), h()).code).toBe("HF_BALANCE");
    expect(mapHttpError(403, JSON.stringify({ detail: "Insufficient balance" }), h({ "Cache-Control": "no-store" })).code).toBe("HF_BALANCE");
    expect(mapHttpError(403, JSON.stringify({ detail: "Not enough credits" }), h()).code).toBe("HF_BALANCE");
    expect(mapHttpError(402, JSON.stringify({ detail: "Payment required" }), h({ "Cache-Control": "no-store" })).code).toBe("HF_BALANCE");
  });

  it("422 가 Hf-Expires-After 때문이면 프롬프트가 아니라 HIGGSFIELD_EXPIRES_AFTER_SEC 설정을 가리킨다", () => {
    const e = mapHttpError(422, JSON.stringify({ detail: "Hf-Expires-After out of range" }), h(), "submit");
    expect(e.code).toBe("HF_VALIDATION");
    expect(e.message).toBe(HF_EXPIRES_CONFIG_MESSAGE);
    // 화면 문구에는 설정 이름을 쓰지 않고, 접힌 기술 상세에서 어느 설정인지 가리킨다
    expect(e.message).toContain("결과 보존 기간 설정");
    expect(e.detail).toContain("HIGGSFIELD_EXPIRES_AFTER_SEC");
    expect(e.detail).toContain("Hf-Expires-After out of range");
    const list = mapHttpError(422, JSON.stringify({ detail: [{ loc: ["header", "hf-expires-after"], msg: "must be <= 604800" }] }), h(), "submit");
    expect(list.message).toBe(HF_EXPIRES_CONFIG_MESSAGE);
    // 다른 검증 오류는 그대로 (프롬프트·옵션 안내)
    expect(mapHttpError(422, JSON.stringify({ detail: [{ loc: ["body", "prompt"], msg: "Field required" }] }), h(), "submit").message).toBe(HF_MESSAGES.HF_VALIDATION);
  });

  it("HTTP 오류 응답도 비밀 키를 노출하지 않는다", async () => {
    const { f } = fakeFetch(() => jsonRes(401, { detail: "Invalid credentials" }));
    const e = await catchErr(client(f).status("req-1"));
    expect(e.code).toBe("HF_AUTH");
    expect(e.detail).toContain("Invalid credentials");
    expect(`${e.message} ${e.detail}`).not.toContain(SECRET);
  });
});

describe("상태 폴링 (백오프·종료 조건)", () => {
  function statusFetch(seq: Array<Response | (() => Response)>) {
    let i = 0;
    return fakeFetch(() => {
      const r = seq[Math.min(i, seq.length - 1)]!;
      i += 1;
      return typeof r === "function" ? r() : r.clone();
    });
  }

  it("2초에서 시작해 1.5배씩, 10초에서 멈춘다 (지터는 기본 지연의 20% 이내)", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map((n) => basePollDelay(n))).toEqual([2000, 3000, 4500, 6750, 10_000, 10_000, 10_000]);
  });

  it("완료될 때까지 폴링하고, 상태 콜백과 대기 시간을 기록한다", async () => {
    const { f, calls } = statusFetch([
      jsonRes(200, { status: "queued" }),
      jsonRes(200, { status: "in_progress" }),
      jsonRes(200, { status: "in_progress" }),
      jsonRes(200, { status: "completed", images: [{ url: "https://cdn.test/a.png" }] }),
    ]);
    const waits: number[] = [];
    let t = 0;
    const seen: string[] = [];
    const final = await client(f).pollUntilDone("req-9", {
      timeoutMs: 300_000,
      now: () => t,
      sleep: async (ms) => {
        waits.push(ms);
        t += ms;
      },
      random: () => 1,
      onStatus: (s) => seen.push(s.status),
    });
    expect(final.status).toBe("completed");
    expect(final.imageUrls).toEqual(["https://cdn.test/a.png"]);
    expect(seen).toEqual(["queued", "in_progress", "in_progress", "completed"]);
    expect(calls.every((c) => c.url === `${BASE}/requests/req-9/status`)).toBe(true);
    // random=1 → 기본 지연 + 20%
    expect(waits).toEqual([2400, 3600, 5400, 8100]);
  });

  it("제한 시간을 넘기면 HF_TIMEOUT 으로 끝난다 (무한 폴링 없음)", async () => {
    const { f, calls } = statusFetch([jsonRes(200, { status: "in_progress" })]);
    let t = 0;
    const e = await catchErr(
      client(f).pollUntilDone("req-x", {
        timeoutMs: 60_000,
        now: () => t,
        sleep: async (ms) => {
          t += ms;
        },
        random: () => 0,
      }),
    );
    expect(e.code).toBe("HF_TIMEOUT");
    expect(e.retryable).toBe(false);
    // 2+3+4.5+6.75+10+10+10+10 ≥ 60초 — 마지막 대기는 남은 시간만큼만
    expect(calls.length).toBeGreaterThan(3);
    expect(calls.length).toBeLessThan(12);
    expect(t).toBe(60_000);
  });

  it("취소 신호가 오면 AbortError 로 즉시 멈춘다", async () => {
    const { f } = statusFetch([jsonRes(200, { status: "in_progress" })]);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 30);
    const p = client(f).pollUntilDone("req-a", { timeoutMs: 600_000, signal: ac.signal, initialDelayMs: 10, maxDelayMs: 10 });
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
  });

  it("일시적 조회 오류는 견디고, 연속 한도를 넘으면 마지막 오류를 던진다", async () => {
    const ok = statusFetch([jsonRes(503, { detail: "busy" }), jsonRes(503, { detail: "busy" }), jsonRes(200, { status: "completed", video: { url: "https://cdn.test/v.mp4" } })]);
    const sleep = async () => undefined;
    const r = await client(ok.f).pollUntilDone("req-b", { timeoutMs: 600_000, sleep });
    expect(r.videoUrl).toBe("https://cdn.test/v.mp4");

    const bad = statusFetch([jsonRes(503, { detail: "busy" })]);
    const e = await catchErr(client(bad.f).pollUntilDone("req-c", { timeoutMs: 600_000, sleep, maxConsecutiveErrors: 3 }));
    expect(e.code).toBe("HF_UNAVAILABLE");
    expect(bad.calls).toHaveLength(3);

    // 재시도할 수 없는 오류(인증)는 바로 던진다
    const auth = statusFetch([jsonRes(401, { detail: "Invalid credentials" })]);
    expect((await catchErr(client(auth.f).pollUntilDone("req-d", { timeoutMs: 600_000, sleep }))).code).toBe("HF_AUTH");
    expect(auth.calls).toHaveLength(1);
  });

  it("nsfw·failed·canceled 는 종료 상태로 돌려준다", async () => {
    for (const status of ["nsfw", "failed", "canceled"] as const) {
      const { f } = statusFetch([jsonRes(200, { status, error: "flagged" })]);
      const r: HfStatusResult = await client(f).pollUntilDone("req-e", { timeoutMs: 600_000, sleep: async () => undefined });
      expect(r.status).toBe(status);
    }
    expect(parseStatusResponse("r", { status: "completed", images: [{ url: "https://x/1.png" }], expires_at: "2026-11-17T00:00:00Z" })).toMatchObject({
      status: "completed",
      imageUrls: ["https://x/1.png"],
      expiresAt: "2026-11-17T00:00:00Z",
    });
    expect(() => parseStatusResponse("r", { status: "weird" })).toThrow(AppError);
  });
});

describe("결과 파일 내려받기 (https·크기·형식 확인)", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
  const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hf-dl-")), "out.part");

  it("이미지 바이트를 받아 형식을 판별한다 (인증 헤더 없음)", async () => {
    const { f, calls } = fakeFetch(() => new Response(PNG, { status: 200, headers: { "content-type": "image/png" } }));
    const dest = tmp();
    const r = await client(f).downloadOutput("https://cdn.test/out.png", dest, { expect: "image" });
    expect(r).toMatchObject({ mime: "image/png", ext: "png", kind: "image", bytes: PNG.length });
    expect(fs.readFileSync(dest).length).toBe(PNG.length);
    expect(calls[0]!.init.headers).toBeUndefined();
  });

  it("https 가 아니면 거부한다 (API 와 같은 호스트의 http 는 허용)", async () => {
    const { f, calls } = fakeFetch(() => new Response(PNG, { status: 200 }));
    expect((await catchErr(client(f).downloadOutput("http://evil.test/out.png", tmp(), { expect: "image" }))).code).toBe("HF_OUTPUT_INVALID");
    expect(calls).toHaveLength(0);
    const local = new HiggsfieldClient({ baseUrl: "http://127.0.0.1:9/higgsfield", keyId: "a", keySecret: "b", fetch: f });
    await expect(local.downloadOutput("http://127.0.0.1:9/higgsfield/assets/x.webp", tmp(), { expect: "image" })).resolves.toMatchObject({ ext: "png" });
  });

  it("HTML·크기 초과·종류 불일치·만료를 구분한다", async () => {
    const html = fakeFetch(() => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }));
    expect((await catchErr(client(html.f).downloadOutput("https://cdn.test/a", tmp(), { expect: "image" }))).code).toBe("HF_OUTPUT_INVALID");
    const big = fakeFetch(() => new Response(new Uint8Array(2048), { status: 200, headers: { "content-type": "image/png" } }));
    expect((await catchErr(client(big.f).downloadOutput("https://cdn.test/a", tmp(), { expect: "image", maxBytes: 1024 }))).code).toBe("HF_OUTPUT_TOO_LARGE");
    const wrong = fakeFetch(() => new Response(PNG, { status: 200, headers: { "content-type": "application/octet-stream" } }));
    expect((await catchErr(client(wrong.f).downloadOutput("https://cdn.test/a", tmp(), { expect: "video" }))).code).toBe("HF_OUTPUT_INVALID");
    const gone = fakeFetch(() => new Response("gone", { status: 404 }));
    expect((await catchErr(client(gone.f).downloadOutput("https://cdn.test/a", tmp(), { expect: "image" }))).code).toBe("HF_OUTPUT_EXPIRED");
    const flaky = fakeFetch(() => new Response("busy", { status: 503 }));
    const e = await catchErr(client(flaky.f).downloadOutput("https://cdn.test/a", tmp(), { expect: "image" }));
    expect(e.code).toBe("HF_DOWNLOAD_FAILED");
    expect(e.retryable).toBe(true);
  });

  it("파일 시그니처로 형식을 판별한다", () => {
    expect(sniffMediaType(PNG)?.ext).toBe("png");
    expect(sniffMediaType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe("jpg");
    expect(sniffMediaType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))?.ext).toBe("webp");
    expect(sniffMediaType(new Uint8Array([0, 0, 0, 0x20, ...new TextEncoder().encode("ftypisom")]))).toMatchObject({ ext: "mp4", kind: "video" });
    expect(sniffMediaType(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]))?.kind).toBe("video");
    expect(sniffMediaType(new TextEncoder().encode("<!doctype html>"))).toBeNull();
  });
});

describe("HIGGSFIELD_EXPIRES_AFTER_SEC 검증 (Hf-Expires-After 허용 범위 3600 ~ 604800초)", () => {
  it("정수 초만 받는다 — 범위를 넘거나 숫자가 아니면 무시(경고)하고, 3600 미만은 3600 으로 올린다", () => {
    const warnings: string[] = [];
    const parse = (v: string | undefined) => parseHfExpiresAfter(v, (m) => warnings.push(m));
    expect(parse("86400")).toBe(86400);
    expect(parse("3600")).toBe(3600);
    expect(parse("604800")).toBe(604800);
    expect(parse(undefined)).toBeUndefined();
    expect(parse(" ")).toBeUndefined();
    expect(warnings).toHaveLength(0);
    // 30일(허용 범위 초과)을 그대로 보내면 모든 생성이 422 로 거부된다 → 보내지 않는다
    expect(parse("2592000")).toBeUndefined();
    // parseInt 로 읽으면 '7d' → 7 → 3600 이 되던 값들
    expect(parse("7d")).toBeUndefined();
    expect(parse("abc")).toBeUndefined();
    expect(parse("1.5")).toBeUndefined();
    expect(parse("-1")).toBeUndefined();
    expect(parse("600")).toBe(3600);
    expect(warnings).toHaveLength(6);
    expect(warnings.every((w) => w.includes("HIGGSFIELD_EXPIRES_AFTER_SEC"))).toBe(true);
  });

  it("서버 설정에 반영되고, 무시한 값은 Hf-Expires-After 헤더로 보내지 않는다", async () => {
    const saved = process.env.HIGGSFIELD_EXPIRES_AFTER_SEC;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      process.env.HIGGSFIELD_EXPIRES_AFTER_SEC = "2592000";
      resetConfigForTests();
      expect(getConfig().higgsfield.expiresAfterSec).toBeUndefined();
      expect(warn.mock.calls.some((c) => String(c[0]).includes("HIGGSFIELD_EXPIRES_AFTER_SEC"))).toBe(true);
      process.env.HIGGSFIELD_EXPIRES_AFTER_SEC = "86400";
      resetConfigForTests();
      expect(getConfig().higgsfield.expiresAfterSec).toBe(86400);
    } finally {
      warn.mockRestore();
      if (saved === undefined) delete process.env.HIGGSFIELD_EXPIRES_AFTER_SEC;
      else process.env.HIGGSFIELD_EXPIRES_AFTER_SEC = saved;
      resetConfigForTests();
    }
    const { f, calls } = fakeFetch(() => jsonRes(200, { status: "queued", request_id: "req-1" }));
    await client(f, { expiresAfterSec: undefined }).submit("z-image/turbo", { prompt: "x" }, { idempotencyKey: "k" });
    expect(headersOf(calls[0]!.init)["hf-expires-after"]).toBeUndefined();
  });
});
