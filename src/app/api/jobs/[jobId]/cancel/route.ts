import { apiRoute, json, requireId } from "@/lib/server/http";
import { cancelJob } from "@/lib/jobs/cancel";
import { toJobDTO } from "@/lib/jobs/queue";

type Ctx = RouteContext<"/api/jobs/[jobId]/cancel">;

export const POST = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).jobId, "작업");
  return json({ job: toJobDTO(await cancelJob(id)) });
});
