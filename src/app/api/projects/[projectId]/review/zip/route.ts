import { apiRoute, json, requireId } from "@/lib/server/http";
import { saveReviewBundle } from "@/lib/review";

type Ctx = RouteContext<"/api/projects/[projectId]/review/zip">;

export const maxDuration = 300;

/** 전체 묶음 .zip 저장 — 승인된 항목 + 자막 2종. 승인된 항목이 없으면 409 → { export, itemIds, skipped } */
export const POST = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  return json(await saveReviewBundle(projectId), { status: 201 });
});
