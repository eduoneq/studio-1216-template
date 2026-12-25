import { z } from "zod";
import { apiRoute, json, readJson } from "@/lib/server/http";
import { beginAnswer } from "@/lib/interview/public";

type Ctx = RouteContext<"/api/i/[token]/runs/[runId]/answers">;

export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const { token, runId } = await ctx.params;
  const body = await readJson(req, z.unknown());
  return json(beginAnswer(token, runId, body), { status: 201 });
}, { public: true });
