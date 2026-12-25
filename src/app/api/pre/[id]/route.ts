import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { setPreInterviewStatus, toPreRequestDTO } from "@/lib/pre/repo";

type Ctx = RouteContext<"/api/pre/[id]">;

/** 새 신청 · 확인함 · 보류(되돌리기 가능). 출연 확정은 /confirm */
const Body = z.object({ status: z.enum(["received", "reviewed", "declined"]) });

export const PATCH = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).id, "신청");
  const body = await readJson(req, Body);
  const row = setPreInterviewStatus(id, body.status);
  return json({ id: row.id, status: row.status, updatedAt: row.updatedAt, request: toPreRequestDTO(row) });
});
