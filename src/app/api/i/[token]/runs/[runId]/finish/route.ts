import { apiRoute, json } from "@/lib/server/http";
import { closeRun } from "@/lib/interview/public";

type Ctx = RouteContext<"/api/i/[token]/runs/[runId]/finish">;

export const POST = apiRoute<Ctx>(async (_req, ctx) => {
  const { token, runId } = await ctx.params;
  return json(closeRun(token, runId));
}, { public: true });
