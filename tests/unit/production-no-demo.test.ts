import { afterEach, describe, expect, it, vi } from "vitest";
import { assertDemoFallbackAllowed, demoFallbackAllowed } from "@/lib/ai/demo-guard";
import { trustedProxyHops } from "@/lib/server/auth";
import { getConfig, resetConfigForTests } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { getSystemStatus } from "@/lib/server/system";

/**
 * 실사용 전환 — 운영 빌드(NODE_ENV=production)에서는 데모가 기본으로 꺼지고,
 * 키가 빠져도 데모 결과로 조용히 바뀌지 않는다. 시험·개발(NODE_ENV=test·development)은 지금처럼 데모를 쓴다.
 */
afterEach(() => {
  vi.unstubAllEnvs();
  resetConfigForTests();
});

function production(extra: Record<string, string> = {}) {
  vi.stubEnv("NODE_ENV", "production");
  for (const [k, v] of Object.entries(extra)) vi.stubEnv(k, v);
  resetConfigForTests();
}

describe("운영 빌드의 데모 기본값", () => {
  it("데모 받아쓰기는 꺼지고 상태 목록에서도 빠진다", async () => {
    production();
    expect(getConfig().stt.demoEnabled).toBe(false);
    expect(getConfig().stt.defaultProvider).toBe("browser");
    const status = await getSystemStatus();
    expect(status.stt.providers.map((p) => p.id)).toEqual(["openai", "browser"]);
    expect(status.stt.providers.some((p) => p.demo)).toBe(false);
  });

  it("키가 없어도 AI 는 데모가 아니라 Claude '연결 필요'로 남는다", () => {
    production();
    const { llm } = getConfig();
    expect(llm.provider).toBe("anthropic");
    expect(llm.anthropic.apiKey).toBeUndefined();
    expect(llm.demoFallback).toBe(false);
    expect(demoFallbackAllowed()).toBe(false);
    expect(() => assertDemoFallbackAllowed("원고는 AI 연결 후 만들 수 있어요.")).toThrow(AppError);
    try {
      assertDemoFallbackAllowed("원고는 AI 연결 후 만들 수 있어요.");
    } catch (err) {
      expect((err as AppError).code).toBe("AI_NOT_CONFIGURED");
      expect((err as AppError).status).toBe(400);
    }
  });

  it("운영자가 직접 켠 데모(LLM_PROVIDER=demo · STT_DEMO_ENABLED=true)는 그대로 따른다", async () => {
    production({ LLM_PROVIDER: "demo", STT_DEMO_ENABLED: "true" });
    expect(getConfig().llm.provider).toBe("demo");
    expect(getConfig().llm.demoFallback).toBe(true);
    expect(getConfig().stt.demoEnabled).toBe(true);
    const status = await getSystemStatus();
    expect(status.stt.providers.map((p) => p.id)).toContain("demo");
  });

  it("키가 있으면 Claude 로 동작하고 데모로 대신하지 않는다", () => {
    production({ ANTHROPIC_API_KEY: "test-key" });
    expect(getConfig().llm.provider).toBe("anthropic");
    expect(getConfig().llm.demoFallback).toBe(false);
  });
});

describe("시험·개발 환경은 지금과 같다", () => {
  it("NODE_ENV=test 이면 데모 받아쓰기가 켜져 있고, 키가 없으면 데모 AI", () => {
    resetConfigForTests();
    expect(process.env.NODE_ENV).toBe("test");
    expect(getConfig().stt.demoEnabled).toBe(true);
    expect(getConfig().llm.provider).toBe("demo");
    expect(getConfig().llm.demoFallback).toBe(true);
  });
});

describe("로그인 시도 제한의 접속 주소 (Vercel)", () => {
  it("Vercel 에서는 TRUSTED_PROXY_HOPS 를 비워도 1 — 한 사람이 틀려도 다른 담당자는 막히지 않는다", () => {
    vi.stubEnv("VERCEL", "1");
    expect(trustedProxyHops()).toBe(1);
  });

  it("직접 넣은 값이 먼저다 (Vercel 이어도 0 이면 0)", () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("TRUSTED_PROXY_HOPS", "0");
    expect(trustedProxyHops()).toBe(0);
  });

  it("Vercel 이 아니면 기본 0 (헤더를 믿지 않음)", () => {
    expect(process.env.VERCEL).toBeUndefined();
    expect(trustedProxyHops()).toBe(0);
  });
});
