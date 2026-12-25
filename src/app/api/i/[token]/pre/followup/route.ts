import { z } from "zod";
import { apiRoute, json, readJson } from "@/lib/server/http";
import { respondentFollowup } from "@/lib/pre-interview/repo";

type Ctx = RouteContext<"/api/i/[token]/pre/followup">;

// 응답 뒤 after() 로 대기 작업을 이어 처리하므로 다른 API 와 같은 300초로 둔다(짧으면 이어 받은 작업이 중간에 잘린다)
export const maxDuration = 300;

const Body = z.object({ questionId: z.string().min(1).max(64) });

/** 진행 모드의 AI 꼬리 질문 — 조건이 맞지 않으면 { item: null } */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const token = (await ctx.params).token;
  const body = await readJson(req, Body, { maxBytes: 4 * 1024 });
  return json({ item: await respondentFollowup(token, body.questionId) });
}, { public: true });
