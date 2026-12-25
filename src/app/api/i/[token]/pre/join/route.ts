import { z } from "zod";
import { apiRoute, json, readJson } from "@/lib/server/http";
import { joinPre } from "@/lib/pre-interview/repo";

type Ctx = RouteContext<"/api/i/[token]/pre/join">;

const Body = z.object({ name: z.string().max(40).nullable().optional(), consent: z.boolean() });

/** 동의 두 가지를 확인하고 시작(이미 시작했으면 이어서) */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const token = (await ctx.params).token;
  const body = await readJson(req, Body, { maxBytes: 4 * 1024 });
  return json(joinPre(token, body));
}, { public: true });
