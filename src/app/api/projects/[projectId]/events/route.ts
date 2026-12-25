import { apiRoute, json, requireId } from "@/lib/server/http";
import { listRecentEvents } from "@/lib/server/events";
import { requireProject } from "@/lib/projects/repo";

type Ctx = RouteContext<"/api/projects/[projectId]/events">;

export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(projectId);
  return json({ events: listRecentEvents(50, projectId) });
});
