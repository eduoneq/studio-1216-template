import { z } from "zod";
import { apiRoute, json, readJson } from "@/lib/server/http";
import { ANSWER_MAX, saveRespondentAnswer } from "@/lib/pre-interview/repo";

type Ctx = RouteContext<"/api/i/[token]/pre/answers">;

const Body = z.object({
  key: z.string().max(80).nullable().optional(),
  text: z.string().max(ANSWER_MAX).optional(),
  skipped: z.boolean().optional(),
  step: z.string().max(80).nullable().optional(),
});

/** 자동 저장 — 답(또는 건너뜀)과 지금 보는 단계 */
export const PUT = apiRoute<Ctx>(async (req, ctx) => {
  const token = (await ctx.params).token;
  const body = await readJson(req, Body, { maxBytes: 64 * 1024 });
  return json(saveRespondentAnswer(token, body));
}, { public: true });
