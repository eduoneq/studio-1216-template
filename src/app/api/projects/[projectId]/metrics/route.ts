import { apiRoute, json, requireId } from "@/lib/server/http";
import { requireProject } from "@/lib/projects/repo";
import { getProjectMetrics } from "@/lib/guests/repo";

type Ctx = RouteContext<"/api/projects/[projectId]/metrics">;

/** 이 인터뷰의 성과 기록(자료조사·사전 인터뷰 정리·편집 작업, 분) */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(id);
  return json({ metrics: getProjectMetrics(id) });
});
