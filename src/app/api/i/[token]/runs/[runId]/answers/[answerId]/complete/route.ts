import { z } from "zod";
import { apiRoute, json, readJson } from "@/lib/server/http";
import { completeAnswer } from "@/lib/interview/public";

type Ctx = RouteContext<"/api/i/[token]/runs/[runId]/answers/[answerId]/complete">;

const Body = z.object({ size: z.number().int().nonnegative().default(0) });

export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const { token, runId, answerId } = await ctx.params;
  const body = await readJson(req, Body);
  return json(await completeAnswer(token, runId, answerId, body.size));
}, { public: true });
