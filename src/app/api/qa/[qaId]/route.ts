import { apiRoute, json, requireId } from "@/lib/server/http";
import { deleteQaEntry } from "@/lib/ai/repo";

type Ctx = RouteContext<"/api/qa/[qaId]">;

/** 질의 기록 삭제 (진행 중이면 작업 취소 후 삭제) — S12-F05 */
export const DELETE = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).qaId, "질문 기록");
  await deleteQaEntry(id);
  return json({ ok: true });
});
