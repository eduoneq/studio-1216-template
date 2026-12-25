import { apiRoute, json, requireId } from "@/lib/server/http";
import { requireVisual, toVisualDTO } from "@/lib/higgsfield/repo";
import { deleteVisual } from "@/lib/higgsfield/service";

type Ctx = RouteContext<"/api/visuals/[visualId]">;

export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).visualId, "비주얼");
  return json({ visual: toVisualDTO(requireVisual(id)) });
});

/** 삭제: 진행 중이면 작업 취소 → 파일·레코드 삭제 → 프로젝트 커버였다면 해제 */
export const DELETE = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).visualId, "비주얼");
  const r = await deleteVisual(id);
  return json({ ok: true, coverCleared: r.coverCleared });
});
