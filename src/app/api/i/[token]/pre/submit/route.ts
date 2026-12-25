import { z } from "zod";
import { apiRoute, json, readJson } from "@/lib/server/http";
import { submitPre } from "@/lib/pre-interview/repo";

type Ctx = RouteContext<"/api/i/[token]/pre/submit">;

const Body = z.object({ email: z.string().max(254) });

/** 답변 보내기 — 원고 받을 이메일 확인 후 마침 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const token = (await ctx.params).token;
  const body = await readJson(req, Body, { maxBytes: 4 * 1024 });
  return json(submitPre(token, body.email));
}, { public: true });
