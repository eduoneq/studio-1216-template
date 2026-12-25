import { apiRoute, json, requireId } from "@/lib/server/http";
import { requireMedia } from "@/lib/media/repo";
import { listRevisions } from "@/lib/transcripts/repo";

type Ctx = RouteContext<"/api/media/[mediaId]/transcript/revisions">;

/**
 * 전사 수정 이력 (S12-F03) — 최신순. 각 항목은 "그 버전(version)의 내용" 스냅샷이며
 * reason 은 스냅샷을 남긴 계기(initial 최초 전사 · save 저장 · retranscribe 재전사 · restore 복원)다.
 */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  requireMedia(id);
  return json({ revisions: listRevisions(id) });
});
