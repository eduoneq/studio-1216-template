import { apiRoute, json, requireId } from "@/lib/server/http";
import { listJobs, toJobDTO } from "@/lib/jobs/queue";
import { requireProject } from "@/lib/projects/repo";
import type { JobStatus } from "@/lib/types";

type Ctx = RouteContext<"/api/projects/[projectId]/jobs">;

export const GET = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(projectId);
  const active = new URL(req.url).searchParams.get("active") === "1";
  const statuses: JobStatus[] | undefined = active ? ["queued", "processing"] : undefined;
  return json({ jobs: listJobs({ projectId, statuses, limit: 100 }).map(toJobDTO) });
});
