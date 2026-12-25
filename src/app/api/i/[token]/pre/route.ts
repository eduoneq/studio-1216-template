import { apiRoute, json } from "@/lib/server/http";
import { publicPreState } from "@/lib/pre-interview/repo";

type Ctx = RouteContext<"/api/i/[token]/pre">;

/** 사전 인터뷰 출연자 화면 상태 — 같은 링크로 다시 열면 마지막 단계부터 이어서 */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const token = (await ctx.params).token;
  return json(publicPreState(token));
}, { public: true });
