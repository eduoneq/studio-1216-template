import { apiRoute, json, requireId } from "@/lib/server/http";
import { requireJob, toJobDTO } from "@/lib/jobs/queue";

type Ctx = RouteContext<"/api/jobs/[jobId]">;

export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).jobId, "작업");
  return json({ job: toJobDTO(requireJob(id)) });
});
