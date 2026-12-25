import { apiRoute, json, requireId } from "@/lib/server/http";
import { getEditState } from "@/lib/media/edit/service";

type Ctx = RouteContext<"/api/media/[mediaId]/edit">;

/**
 * 촬영본 편집 상태 — 자막 줄 목록(유지/삭제·사유), 숏폼 후보, 텍스트 원고, 승인 3개, 종류별 최근 AI 작업, AI 연결 상태.
 * 아직 저장 전이면 전사문에서 바로 만든 목록(id null)을 돌려준다.
 */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  return json(getEditState(id));
});
