import { apiRoute, json, requireId } from "@/lib/server/http";
import { getReviewOverview } from "@/lib/review";

type Ctx = RouteContext<"/api/projects/[projectId]/review">;

/** ⑥ 검수·내보내기 목록 — 등록된 항목과 승인 상태, 전체 묶음 가능 여부 */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  return json(await getReviewOverview(projectId));
});
