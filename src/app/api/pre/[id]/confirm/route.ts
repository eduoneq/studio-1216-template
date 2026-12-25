import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { confirmPreRequest } from "@/lib/guests/repo";

type Ctx = RouteContext<"/api/pre/[id]/confirm">;

const Body = z.object({
  channelId: z.string().min(1).max(40),
  title: z.string().max(120).optional(),
});

/** 출연 확정 — 채널을 골라 새 인터뷰를 만들고 신청 내용을 그 인터뷰의 출연자 정보로 옮긴다 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).id, "신청");
  const body = await readJson(req, Body);
  const result = confirmPreRequest(id, body);
  return json(result, { status: 201 });
});
