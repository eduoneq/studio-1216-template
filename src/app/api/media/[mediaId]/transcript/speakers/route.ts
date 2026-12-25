import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { AppError } from "@/lib/server/errors";
import { requireMedia } from "@/lib/media/repo";
import { touchProject } from "@/lib/projects/repo";
import { logEvent } from "@/lib/server/events";
import { getTranscriptDTO, renameSpeaker } from "@/lib/transcripts/repo";

type Ctx = RouteContext<"/api/media/[mediaId]/transcript/speakers">;

const Body = z.object({
  /** 지금 화자 이름 (정확히 일치하는 문장만 바뀐다) */
  from: z.string().min(1).max(60),
  /** 새 이름 — 비우면 화자를 지운다 */
  to: z.string().max(60),
  baseVersion: z.number().int().min(1),
});

/**
 * 화자 이름 일괄 변경 (예: "SPEAKER_00" → "인터뷰어") — 바로 새 버전으로 저장된다.
 * 편집기 화면은 같은 작업을 저장 전 초안에서 하고 "저장"으로 확정한다. 이 API 는 자동화·외부 연동용.
 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const media = requireMedia(id);
  const body = await readJson(req, Body);
  const current = getTranscriptDTO(id);
  if (!current) throw new AppError("NO_TRANSCRIPT", "아직 전사문이 없어요. 받아쓰기를 먼저 해 주세요.", { status: 404 });
  const to = body.to.trim();
  if (to === body.from) throw new AppError("SAME_SPEAKER", "새 이름이 지금 이름과 같아요.", { status: 400 });
  const renamed = current.segments.filter((s) => s.speaker === body.from).length;
  if (renamed === 0) throw new AppError("SPEAKER_NOT_FOUND", `‘${body.from}’ 화자의 문장이 없어요.`, { status: 404 });
  const transcript = renameSpeaker(id, body.from, to, body.baseVersion);
  touchProject(media.projectId);
  logEvent({
    projectId: media.projectId,
    mediaId: id,
    type: "transcript.speaker_renamed",
    level: "success",
    message: `${media.originalName} 화자 이름을 바꿨어요: ${body.from} → ${to || "(없음)"} · 문장 ${renamed}개`,
  });
  return json({ transcript, renamed });
});
