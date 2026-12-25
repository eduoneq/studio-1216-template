import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { requireMedia } from "@/lib/media/repo";
import { getTranscriptDTO, saveTranscriptEdits } from "@/lib/transcripts/repo";
import { logEvent } from "@/lib/server/events";
import { touchProject } from "@/lib/projects/repo";
import { MAX_TOTAL_CHARS, TRANSCRIPT_BODY_MAX_BYTES } from "@/lib/transcripts/edit-ops";

type Ctx = RouteContext<"/api/media/[mediaId]/transcript">;

// 저장 본문 한도 (SEC-4): 전사본 전체를 한 번에 보내므로 기본 1MB 보다 크게 두되 끝이 있게 한다 (edit-ops 의 공용 한도)

const SaveBody = z.object({
  baseVersion: z.number().int().min(1),
  segments: z
    .array(
      z.object({
        id: z.string().max(40).optional(),
        startMs: z.number().int().min(0).nullable(),
        endMs: z.number().int().min(0).nullable(),
        speaker: z.string().max(60).nullable(),
        text: z.string().max(10_000),
      }),
    )
    .min(1)
    .max(20_000)
    .refine((segs) => segs.reduce((n, s) => n + s.text.length, 0) <= MAX_TOTAL_CHARS, {
      message: `전사문 전체 글자 수는 ${MAX_TOTAL_CHARS.toLocaleString("ko-KR")}자를 넘을 수 없어요.`,
    }),
});

/** 전사본 + 문장별 시간 정보 (S12-F02 결과 / S12-F03 편집 대상) */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  requireMedia(id);
  return json({ transcript: getTranscriptDTO(id) });
});

/** 수정 저장 (S12-F03) — baseVersion 불일치 시 409 */
export const PUT = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const media = requireMedia(id);
  const body = await readJson(req, SaveBody, { maxBytes: TRANSCRIPT_BODY_MAX_BYTES });
  const transcript = saveTranscriptEdits(id, body);
  touchProject(media.projectId);
  logEvent({ projectId: media.projectId, mediaId: id, type: "transcript.saved", level: "success", message: `${media.originalName} 전사문을 저장했어요` });
  return json({ transcript });
});
