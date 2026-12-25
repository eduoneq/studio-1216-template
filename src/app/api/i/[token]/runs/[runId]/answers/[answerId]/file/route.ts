import { apiRoute, json } from "@/lib/server/http";
import { putAnswer } from "@/lib/interview/public";

type Ctx = RouteContext<"/api/i/[token]/runs/[runId]/answers/[answerId]/file">;

export const PUT = apiRoute<Ctx>(async (req, ctx) => {
  const { token, runId, answerId } = await ctx.params;
  return json(await putAnswer(token, runId, answerId, req));
}, { public: true });
