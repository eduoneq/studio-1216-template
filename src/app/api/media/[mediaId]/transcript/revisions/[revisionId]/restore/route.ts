import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { requireMedia } from "@/lib/media/repo";
import { touchProject } from "@/lib/projects/repo";
import { logEvent } from "@/lib/server/events";
import { restoreRevision } from "@/lib/transcripts/repo";

type Ctx = RouteContext<"/api/media/[mediaId]/transcript/revisions/[revisionId]/restore">;

const Body = z.object({ baseVersion: z.number().int().min(1) });

/**
 * 이 버전으로 복원 — 복원도 새 버전으로 저장되며, 복원 직전 내용은 수정 이력(restore)으로 남아 다시 되돌릴 수 있다.
 * baseVersion 이 현재 버전과 다르면 409 VERSION_CONFLICT.
 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const params = await ctx.params;
  const id = requireId(params.mediaId, "녹음");
  const revisionId = requireId(params.revisionId, "버전");
  const media = requireMedia(id);
  const body = await readJson(req, Body);
  const transcript = restoreRevision(id, revisionId, body.baseVersion);
  touchProject(media.projectId);
  logEvent({
    projectId: media.projectId,
    mediaId: id,
    type: "transcript.restored",
    level: "info",
    message: `${media.originalName} 전사문을 버전 기록에서 되돌렸어요`,
  });
  return json({ transcript });
});
