import { apiRoute, json, requireId } from "@/lib/server/http";
import { requireMedia } from "@/lib/media/repo";
import { getRevisionSegments } from "@/lib/transcripts/repo";

type Ctx = RouteContext<"/api/media/[mediaId]/transcript/revisions/[revisionId]">;

/** 수정 이력 한 버전의 문장 (읽기 전용 미리보기) */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const params = await ctx.params;
  const id = requireId(params.mediaId, "녹음");
  const revisionId = requireId(params.revisionId, "버전");
  requireMedia(id);
  return json({ revisionId, segments: getRevisionSegments(id, revisionId) });
});
