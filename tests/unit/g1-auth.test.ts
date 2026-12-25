import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// 라우트의 apiRoute() 는 요청 범위에서만 동작하는 connection() 을 부른다 — 단위 테스트에서는 바로 통과시킨다
vi.mock("next/server", () => ({ connection: async () => undefined }));

import { POST as loginRoute } from "@/app/api/auth/login/route";
import {
  clearLoginAttempts,
  LOGIN_MAX_GLOBAL,
  LOGIN_MAX_PER_CLIENT,
  LOGIN_MAX_TRACKED_CLIENTS,
  LOGIN_WINDOW_MS,
  loginClientKey,
  registerLoginAttempt,
  resetLoginAttemptsForTests,
  trackedLoginClientsForTests,
  trustedProxyHops,
} from "@/lib/server/auth";
import { resetConfigForTests } from "@/lib/server/config";

/**
 * SEC-3 — 로그인 시도 제한이 X-Forwarded-For 위조로 풀리지 않는다.
 * SEC-4 — 공개 로그인 라우트는 아주 작은 본문만 받는다.
 */

const PASSWORD = "correct-horse-battery";

function login(password: string, headers: Record<string, string> = {}) {
  return loginRoute(
    new Request("http://127.0.0.1/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ password }) }),
    undefined as never,
  );
}

const h = (xff?: string) => new Headers(xff === undefined ? {} : { "x-forwarded-for": xff });

beforeAll(() => {
  process.env.STUDIO_PASSWORD = PASSWORD;
  resetConfigForTests();
});

afterAll(() => {
  delete process.env.STUDIO_PASSWORD;
  delete process.env.TRUSTED_PROXY_HOPS;
  resetConfigForTests();
});

beforeEach(() => {
  delete process.env.TRUSTED_PROXY_HOPS;
  resetLoginAttemptsForTests();
});

describe("SEC-3 클라이언트 키 (TRUSTED_PROXY_HOPS)", () => {
  it("기본값(0)은 X-Forwarded-For·X-Real-IP 를 믿지 않는다 — 위조한 값이 달라도 같은 키", () => {
    expect(trustedProxyHops()).toBe(0);
    const keys = new Set(["10.0.0.1", "10.0.0.2", "1.2.3.4, 5.6.7.8", "", undefined].map((x) => loginClientKey(h(x))));
    keys.add(loginClientKey(new Headers({ "x-real-ip": "9.9.9.9" })));
    expect([...keys]).toEqual(["direct"]);
  });

  it("hops=1: 프록시가 붙인 맨 오른쪽 주소를 쓴다 (왼쪽의 위조 값은 무시)", () => {
    expect(loginClientKey(h("6.6.6.6, 203.0.113.7"), 1)).toBe("ip:203.0.113.7");
    expect(loginClientKey(h("7.7.7.7, 203.0.113.7"), 1)).toBe("ip:203.0.113.7");
    expect(loginClientKey(h("203.0.113.7"), 1)).toBe("ip:203.0.113.7");
    // IPv4-mapped IPv6·포트·대괄호 표기 정규화
    expect(loginClientKey(h("::ffff:203.0.113.7"), 1)).toBe("ip:203.0.113.7");
    expect(loginClientKey(h("203.0.113.7:51234"), 1)).toBe("ip:203.0.113.7");
    expect(loginClientKey(h("[2001:db8::1]"), 1)).toBe("ip:2001:db8::1");
  });

  it("hops=2: 오른쪽에서 두 번째, 목록이 짧거나 주소가 아니면 'untrusted' 한 묶음", () => {
    expect(loginClientKey(h("6.6.6.6, 198.51.100.4, 10.0.0.1"), 2)).toBe("ip:198.51.100.4");
    expect(loginClientKey(h("198.51.100.4"), 2)).toBe("untrusted");
    expect(loginClientKey(h(), 2)).toBe("untrusted");
    expect(loginClientKey(h("evil, not-an-ip"), 1)).toBe("untrusted");
  });

  it("환경 변수 TRUSTED_PROXY_HOPS 를 읽는다 (잘못된 값은 0)", () => {
    process.env.TRUSTED_PROXY_HOPS = "1";
    expect(trustedProxyHops()).toBe(1);
    expect(loginClientKey(h("6.6.6.6, 203.0.113.9"))).toBe("ip:203.0.113.9");
    process.env.TRUSTED_PROXY_HOPS = "abc";
    expect(trustedProxyHops()).toBe(0);
    process.env.TRUSTED_PROXY_HOPS = "-3";
    expect(trustedProxyHops()).toBe(0);
  });
});

describe("SEC-3 시도 제한", () => {
  it("주소별 10번, 전체 50번 — 주소를 계속 바꿔도 전체 한도에 걸린다", () => {
    const now = 1_000_000;
    for (let i = 0; i < LOGIN_MAX_PER_CLIENT; i++) expect(registerLoginAttempt("ip:a", now).allowed).toBe(true);
    expect(registerLoginAttempt("ip:a", now)).toMatchObject({ allowed: false, scope: "client" });
    let blockedAt = -1;
    for (let i = 0; i < 100; i++) {
      if (!registerLoginAttempt(`ip:rot-${i}`, now).allowed) {
        blockedAt = i;
        break;
      }
    }
    expect(blockedAt).toBe(LOGIN_MAX_GLOBAL - LOGIN_MAX_PER_CLIENT);
    const g = registerLoginAttempt("ip:fresh", now);
    expect(g).toMatchObject({ allowed: false, scope: "global" });
    expect(g.retryAfterSec).toBeGreaterThan(0);
    // 창이 지나면 다시 허용
    expect(registerLoginAttempt("ip:a", now + LOGIN_WINDOW_MS + 1).allowed).toBe(true);
  });

  it("성공하면 그 주소의 기록을 지우고 전체 수에서도 뺀다", () => {
    const now = 2_000_000;
    for (let i = 0; i < LOGIN_MAX_GLOBAL - 1; i++) registerLoginAttempt(`ip:x${i}`, now);
    registerLoginAttempt("ip:ok", now);
    clearLoginAttempts("ip:ok");
    expect(registerLoginAttempt("ip:after", now).allowed).toBe(true);
    expect(registerLoginAttempt("ip:after2", now).allowed).toBe(false);
  });

  it("기록은 무한히 늘지 않는다 (만료된 키 정리, 창마다 새 키는 최대 전체 한도만큼)", () => {
    let now = 3_000_000;
    for (let i = 0; i < LOGIN_MAX_TRACKED_CLIENTS + 300; i++) {
      registerLoginAttempt(`ip:spoof-${i}`, now);
      if (i % 40 === 39) now += LOGIN_WINDOW_MS + 1;
    }
    expect(trackedLoginClientsForTests()).toBeLessThanOrEqual(LOGIN_MAX_TRACKED_CLIENTS);
    // 한 창 안에서 위조 주소 1000개 → 전체 한도에 걸린 뒤로는 기록하지 않는다
    resetLoginAttemptsForTests();
    for (let i = 0; i < 1000; i++) registerLoginAttempt(`ip:burst-${i}`, now);
    expect(trackedLoginClientsForTests()).toBe(LOGIN_MAX_GLOBAL);
  });
});

describe("SEC-3 로그인 API — X-Forwarded-For 를 바꿔 가며 보내도 429", () => {
  it("기본 설정(직접 노출): 위조 주소를 바꿔도 11번째부터 429, 맞는 비밀번호도 막힌다", async () => {
    const statuses: number[] = [];
    for (let i = 1; i <= 15; i++) statuses.push((await login("wrong-guess", { "x-forwarded-for": `10.0.0.${i}` })).status);
    expect(statuses.slice(0, LOGIN_MAX_PER_CLIENT)).toEqual(Array(LOGIN_MAX_PER_CLIENT).fill(401));
    expect(statuses.slice(LOGIN_MAX_PER_CLIENT)).toEqual(Array(15 - LOGIN_MAX_PER_CLIENT).fill(429));
    const blocked = await login(PASSWORD, { "x-forwarded-for": "10.9.9.9" });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(((await blocked.json()) as { error: { code: string; message: string } }).error).toMatchObject({ code: "TOO_MANY_ATTEMPTS" });
  });

  it("프록시 1대(TRUSTED_PROXY_HOPS=1): 'spoof, real' 은 real 로 센다 — 왼쪽을 바꿔도 429", async () => {
    process.env.TRUSTED_PROXY_HOPS = "1";
    const statuses: number[] = [];
    for (let i = 1; i <= 12; i++) statuses.push((await login("wrong-guess", { "x-forwarded-for": `10.0.0.${i}, 203.0.113.7` })).status);
    expect(statuses).toContain(429);
    expect(statuses.indexOf(429)).toBe(LOGIN_MAX_PER_CLIENT);
    // 다른 실제 주소의 사용자는 영향을 받지 않는다
    const other = await login(PASSWORD, { "x-forwarded-for": "10.0.0.1, 198.51.100.20" });
    expect(other.status).toBe(200);
    expect(other.headers.get("set-cookie")).toContain("studio1216_session=");
  });

  it("프록시 1대: 실제 주소가 매번 달라도(봇넷) 전체 한도 50번에서 429", async () => {
    process.env.TRUSTED_PROXY_HOPS = "1";
    let first429 = -1;
    for (let i = 0; i < 70; i++) {
      const res = await login("wrong-guess", { "x-forwarded-for": `198.51.100.${i + 1}` });
      if (res.status === 429) {
        first429 = i;
        expect(((await res.json()) as { error: { message: string } }).error.message).toContain("로그인 실패가 너무 많아");
        break;
      }
      expect(res.status).toBe(401);
    }
    expect(first429).toBe(LOGIN_MAX_GLOBAL);
  });
});

describe("SEC-4 로그인 본문 한도 (4KB)", () => {
  it("Content-Length 가 한도를 넘으면 413 (비밀번호 비교 없이)", async () => {
    const big = "x".repeat(5000);
    const body = JSON.stringify({ password: big });
    const res = await loginRoute(
      new Request("http://127.0.0.1/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(body)) }, body }),
      undefined as never,
    );
    expect(res.status).toBe(413);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("길이를 알리지 않는(chunked) 큰 본문도 읽다가 413", async () => {
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        sent += 1024;
        c.enqueue(new TextEncoder().encode(sent === 1024 ? `{"password":"${"y".repeat(1000)}` : "y".repeat(1024)));
        if (sent >= 5 * 1024 * 1024) c.close();
      },
    });
    const res = await loginRoute(
      new Request("http://127.0.0.1/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: stream, duplex: "half" } as RequestInit),
      undefined as never,
    );
    expect(res.status).toBe(413);
    expect(sent).toBeLessThan(64 * 1024);
  });
});
