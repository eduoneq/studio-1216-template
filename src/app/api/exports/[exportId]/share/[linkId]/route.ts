import { apiRoute, json, requireId } from "@/lib/server/http";
import { revokeShareLink } from "@/lib/share/service";

type Ctx = RouteContext<"/api/exports/[exportId]/share/[linkId]">;

/** 공유 링크 끊기 — 끊은 링크는 곧바로 '만료됐거나 끊겼어요'로 보인다 */
export const DELETE = apiRoute<Ctx>(async (_req, ctx) => {
  const { exportId, linkId } = await ctx.params;
  const link = revokeShareLink(requireId(exportId, "내보낸 파일"), requireId(linkId, "공유 링크"));
  return json({ link });
});
