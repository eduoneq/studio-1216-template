import { z } from "zod";
import { apiRoute, json, readJson } from "@/lib/server/http";
import { join } from "@/lib/interview/public";

type Ctx = RouteContext<"/api/i/[token]/join">;

const Body = z.object({ name: z.string().min(1).max(40), consent: z.boolean() });

export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const token = (await ctx.params).token;
  const body = await readJson(req, Body);
  return json(join(token, body.name, body.consent), { status: 201 });
}, { public: true });
