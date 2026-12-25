import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// apiRoute() 의 connection() 은 요청 범위에서만 동작한다 — 단위 시험에서는 바로 통과시킨다
vi.mock("next/server", () => ({ connection: async () => undefined }));

import { OPTIONS, POST } from "@/app/api/public/apply/route";
import { getDb } from "@/lib/db/client";
import { applyRateLimits } from "@/lib/db/schema";
import { listPreInterviewRequests } from "@/lib/pre/repo";
import { cleanApplication } from "@/lib/pre/validate";
import { APPLY_LIMIT_GLOBAL, APPLY_LIMIT_PER_CLIENT, allowedApplyOrigins, applyClientKey, checkOrigin, hitApplyLimit } from "@/lib/pre/public-apply";
import { normalizeLinks } from "@/lib/guests/links";

const URL_ = "https://studio-1216.vercel.app/api/public/apply";
const GOOD = {
  name: "김하늘",
  phone: "010-1234-5678",
  email: "sky@example.com",
  topic: "퇴사 후 동네 빵집을 연 3년",
  story: "회사를 그만두고 빵집을 열기까지의 이야기를 하고 싶어요.",
  links: ["instagram.com/skybakery", "https://www.youtube.com/@skybakery"],
  channel: "hagojob",
  consentPrivacy: true,
  consentRecording: true,
  website: "",
};

function post(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return POST(new Request(URL_, { method: "POST", body: text, headers: { "content-type": "application/json", origin: "https://studio1216.kr", ...headers } }), undefined);
}

function clearLimits() {
  getDb().delete(applyRateLimits).run();
}

describe("공개 신청 검증", () => {
  it("이름·연락처/이메일·주제·이야기·동의 2개를 확인한다", () => {
    const base = { name: "김하늘", contact: "010-1234-5678", email: "", topic: "빵집 3년", story: "열 글자가 넘는 이야기예요.", consentPersonal: true, consentVoice: true };
    expect(cleanApplication(base).contact).toBe("010-1234-5678");
    expect(() => cleanApplication({ ...base, name: " " })).toThrow(/이름/);
    expect(() => cleanApplication({ ...base, contact: "", email: "" })).toThrow(/연락처나 이메일/);
    expect(() => cleanApplication({ ...base, contact: "전화 없음" })).toThrow(/전화번호/);
    expect(() => cleanApplication({ ...base, email: "sky@" })).toThrow(/이메일 주소를 확인/);
    expect(() => cleanApplication({ ...base, story: "짧아요" })).toThrow(/10자/);
    expect(() => cleanApplication({ ...base, consentPersonal: false })).toThrow(/개인정보/);
    expect(() => cleanApplication({ ...base, consentVoice: false })).toThrow(/음성/);
    // 예전 신청 화면은 이메일을 연락처 칸에 넣었다 → 이메일로 옮긴다
    const legacy = cleanApplication({ ...base, contact: "kim@example.com" });
    expect(legacy).toMatchObject({ contact: "", email: "kim@example.com" });
  });

  it("공개 링크는 한 줄에 하나, https 주소로 맞추고 다른 형식은 거절한다", () => {
    expect(normalizeLinks("instagram.com/a\n\n https://youtu.be/x \ninstagram.com/a")).toEqual(["https://instagram.com/a", "https://youtu.be/x"]);
    expect(() => normalizeLinks("javascript:alert(1)")).toThrow(/http/);
    expect(() => normalizeLinks("그냥 글")).toThrow(/주소/);
    expect(() => normalizeLinks(Array.from({ length: 11 }, (_, i) => `site${i}.com`))).toThrow(/10개/);
  });
});

describe("CORS 허용 출처", () => {
  afterEach(() => {
    delete process.env.APPLY_ALLOWED_ORIGINS;
  });

  it("기본은 studio1216.kr 두 주소, 환경 변수로 바꿀 수 있다", () => {
    expect(allowedApplyOrigins(undefined)).toEqual(["https://studio1216.kr", "https://www.studio1216.kr"]);
    expect(allowedApplyOrigins(" https://a.example/ ,https://b.example ")).toEqual(["https://a.example", "https://b.example"]);
    expect(checkOrigin("https://www.studio1216.kr", null)).toBe("allowed");
    expect(checkOrigin("https://evil.example", null)).toBe("denied");
    expect(checkOrigin(null, null)).toBe("none");
    expect(checkOrigin("https://studio-1216.vercel.app", "https://studio-1216.vercel.app")).toBe("allowed");
  });

  it("OPTIONS 는 허용 출처에만 204 + 허용 머리, 다른 출처는 403", async () => {
    const ok = await OPTIONS(new Request(URL_, { method: "OPTIONS", headers: { origin: "https://studio1216.kr", "access-control-request-method": "POST" } }));
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://studio1216.kr");
    expect(ok.headers.get("access-control-allow-methods")).toContain("POST");
    const bad = await OPTIONS(new Request(URL_, { method: "OPTIONS", headers: { origin: "https://evil.example" } }));
    expect(bad.status).toBe(403);
    expect(bad.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("다른 출처의 POST 는 저장하지 않고 403", async () => {
    clearLimits();
    const before = listPreInterviewRequests().length;
    const res = await post(GOOD, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(listPreInterviewRequests().length).toBe(before);
  });

  it("환경 변수에 넣은 출처는 허용된다", async () => {
    clearLimits();
    process.env.APPLY_ALLOWED_ORIGINS = "https://preview.studio1216.kr";
    const res = await post(GOOD, { origin: "https://preview.studio1216.kr" });
    expect(res.status).toBe(201);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://preview.studio1216.kr");
  });
});

describe("POST /api/public/apply", () => {
  beforeEach(() => clearLimits());

  it("허용 출처에서 보낸 신청을 저장하고 성공만 알린다(내부 id 없음)", async () => {
    const res = await post(GOOD);
    expect(res.status).toBe(201);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://studio1216.kr");
    const body = await res.json();
    expect(body).toEqual({ ok: true });
    const row = listPreInterviewRequests().find((r) => r.topic === GOOD.topic && r.source === "apply");
    expect(row).toBeTruthy();
    expect(row).toMatchObject({ name: "김하늘", contact: "010-1234-5678", email: "sky@example.com", channelId: "ch_seedhagojob", status: "received" });
    expect(row!.links).toEqual(["https://instagram.com/skybakery", "https://www.youtube.com/@skybakery"]);
  });

  it("검증 오류는 400 + 칸 이름만 알린다", async () => {
    const res = await post({ ...GOOD, email: "not-mail" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.field).toBe("email");
    expect(JSON.stringify(body)).not.toMatch(/stack|detail|pre_/);
    const noConsent = await (await post({ ...GOOD, consentRecording: false })).json();
    expect(noConsent.error.field).toBe("consentRecording");
    const badType = await post({ ...GOOD, consentPrivacy: "yes" });
    expect(badType.status).toBe(400);
    expect((await badType.json()).error.field).toBe("consentPrivacy");
    const notJson = await post("{oops");
    expect(notJson.status).toBe(400);
  });

  it("숨은 칸(honeypot)이 채워지면 저장하지 않고 성공처럼 답한다", async () => {
    const before = listPreInterviewRequests().length;
    const res = await post({ ...GOOD, topic: "봇이 보낸 신청", website: "https://spam.example" });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
    expect(listPreInterviewRequests().length).toBe(before);
  });

  it("본문이 16KB 를 넘으면 413", async () => {
    const res = await post({ ...GOOD, story: "가".repeat(7000) });
    expect(res.status).toBe(413);
  });

  it("모르는 채널 이름은 비워 두고 저장한다", async () => {
    const res = await post({ ...GOOD, topic: "채널 없는 신청", channel: "unknown-channel" });
    expect(res.status).toBe(201);
    expect(listPreInterviewRequests().find((r) => r.topic === "채널 없는 신청")?.channelId).toBeNull();
  });
});

describe("공개 신청 횟수 제한(DB)", () => {
  beforeEach(() => clearLimits());
  afterEach(() => {
    delete process.env.TRUSTED_PROXY_HOPS;
    delete process.env.VERCEL;
  });

  it("같은 접속 주소는 1시간에 10번까지, 다음 창에서 다시 받는다", () => {
    const now = Date.UTC(2026, 11, 23, 3, 10);
    for (let i = 0; i < APPLY_LIMIT_PER_CLIENT; i++) expect(hitApplyLimit("ip:203.0.113.7", now).allowed).toBe(true);
    const blocked = hitApplyLimit("ip:203.0.113.7", now);
    expect(blocked).toMatchObject({ allowed: false, scope: "client" });
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
    expect(hitApplyLimit("ip:198.51.100.2", now).allowed).toBe(true);
    expect(hitApplyLimit("ip:203.0.113.7", now + 60 * 60 * 1000).allowed).toBe(true);
    // 지난 창 기록은 지운다(접속 주소 원문은 남기지 않는다)
    const buckets = getDb().select().from(applyRateLimits).all();
    expect(buckets.every((b) => !b.bucket.includes("203.0.113.7"))).toBe(true);
  });

  it("한 곳이 계속 보내도 전체 칸은 그 곳 한도만큼만 오른다 — 다른 신청자는 막히지 않는다", () => {
    const now = Date.UTC(2026, 11, 23, 4, 0);
    for (let i = 0; i < APPLY_LIMIT_GLOBAL + 50; i++) hitApplyLimit("ip:203.0.113.9", now);
    expect(hitApplyLimit("ip:203.0.113.9", now)).toMatchObject({ allowed: false, scope: "client" });
    expect(hitApplyLimit("ip:198.51.100.20", now).allowed).toBe(true);
    const windowStart = Math.floor(now / (60 * 60 * 1000)) * 60 * 60 * 1000;
    const global = getDb().select().from(applyRateLimits).all().find((b) => b.bucket === `g:${windowStart}`);
    expect(Number(global?.count)).toBe(APPLY_LIMIT_PER_CLIENT + 1);
  });

  it("주소를 알 수 없으면(direct) 전체 상한만 적용한다", () => {
    const now = Date.UTC(2026, 11, 23, 5, 0);
    for (let i = 0; i < APPLY_LIMIT_GLOBAL; i++) hitApplyLimit("direct", now);
    expect(hitApplyLimit("direct", now)).toMatchObject({ allowed: false, scope: "global" });
  });

  it("라우트는 한도를 넘으면 429 + Retry-After", async () => {
    process.env.TRUSTED_PROXY_HOPS = "1";
    const h = { "x-forwarded-for": "192.0.2.44" };
    expect(applyClientKey(new Headers(h))).toBe("ip:192.0.2.44");
    for (let i = 0; i < APPLY_LIMIT_PER_CLIENT; i++) await post({ ...GOOD, topic: `연속 신청 ${i}` }, h);
    const res = await post({ ...GOOD, topic: "넘친 신청" }, h);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await res.json()).error.code).toBe("RATE_LIMITED");
  });

  it("Vercel 에서는 플랫폼이 넣은 주소로 나눈다", () => {
    process.env.VERCEL = "1";
    expect(applyClientKey(new Headers({ "x-forwarded-for": "203.0.113.9" }))).toBe("ip:203.0.113.9");
    delete process.env.VERCEL;
    expect(applyClientKey(new Headers({ "x-forwarded-for": "203.0.113.9" }))).toBe("direct");
  });
});
