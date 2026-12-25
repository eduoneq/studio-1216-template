import "server-only";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";

/**
 * 키가 없을 때 규칙으로 만든 데모 결과(원고 뼈대·사전 인터뷰 노트·촬영본 편집 규칙)로 대신해도 되는지.
 * 운영 빌드에서는 LLM_PROVIDER=demo 를 직접 넣은 경우만 허용한다 — 실사용에서 데모로 조용히 바뀌지 않게.
 */
export function demoFallbackAllowed(): boolean {
  return getConfig().llm.demoFallback;
}

/** 데모로 대신할 수 없으면 '연결 필요'(AI_NOT_CONFIGURED, 400)로 멈춘다 */
export function assertDemoFallbackAllowed(message: string): void {
  if (demoFallbackAllowed()) return;
  throw new AppError("AI_NOT_CONFIGURED", message, {
    status: 400,
    detail: "관리자: Claude API 키(ANTHROPIC_API_KEY)와 LLM_PROVIDER=anthropic 설정 확인",
  });
}
