import { z } from "zod";
import { apiRoute, json, readJson } from "@/lib/server/http";
import { follow } from "@/lib/interview/public";

type Ctx = RouteContext<"/api/i/[token]/runs/[runId]/followup">;

const Body = z.object({ answerId: z.string().min(1) });

export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const { token, runId } = await ctx.params;
  const body = await readJson(req, Body);
  return json(await follow(token, runId, body.answerId));
}, { public: true });
