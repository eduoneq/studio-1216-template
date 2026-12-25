import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { setEditApproval } from "@/lib/media/edit/repo";
import { getEditState } from "@/lib/media/edit/service";

type Ctx = RouteContext<"/api/media/[mediaId]/edit/approve">;

const Body = z.object({
  key: z.enum(["cut", "highlights", "scripts"]),
  approved: z.boolean(),
  version: z.number().int().min(0),
});

/** 승인 체크 3개 (컷 구간 · 숏폼 후보 · 원고) — 체크한 시각을 남긴다. 화면이 본 뒤 바뀌었으면 409 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const body = await readJson(req, Body, { maxBytes: 1024 });
  setEditApproval(id, body);
  return json(getEditState(id));
});
