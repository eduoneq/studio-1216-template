import { apiRoute, json } from "@/lib/server/http";
import { getConfig } from "@/lib/server/config";
import { describeProvider } from "@/lib/ai/llm";
import { QA_PRESETS, toPresetDTO } from "@/lib/ai/presets";

/** 버튼형 질의 목록 + 자유 질문 허용 여부 + 현재 AI 제공자 — S12-F05 */
export const GET = apiRoute(async () =>
  json({ presets: QA_PRESETS.map(toPresetDTO), freeformEnabled: getConfig().llm.qaFreeformEnabled, provider: describeProvider() }),
);
