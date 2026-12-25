import { apiRoute, json, requireId } from "@/lib/server/http";
import { getVisualSourcesResponse } from "@/lib/higgsfield/service";

type Ctx = RouteContext<"/api/projects/[projectId]/visuals/sources">;

/**
 * 비주얼 출처 — 정리 핵심 발언 · 사전 인터뷰 핵심 발언 · 숏폼 후보 · 인터뷰 기사 (종류별),
 * 세로 숏폼 기본 변환에 쓸 영상 녹음, 채널 목록. Higgsfield 키와 무관하게 읽는다(생성하지 않음).
 */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  return json(getVisualSourcesResponse(projectId));
});
