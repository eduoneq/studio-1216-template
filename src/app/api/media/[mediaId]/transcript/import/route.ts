import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { toJobDTO } from "@/lib/jobs/queue";
import { requireMedia, toMediaDTO } from "@/lib/media/repo";
import { importBrowserTranscript } from "@/lib/stt/service";
import { MAX_TOTAL_CHARS, TRANSCRIPT_BODY_MAX_BYTES } from "@/lib/transcripts/edit-ops";

type Ctx = RouteContext<"/api/media/[mediaId]/transcript/import">;

const Body = z.object({
  jobId: z.string().max(40),
  model: z.string().min(1).max(150),
  language: z.string().max(10).nullable().optional(),
  device: z.string().max(20).nullable().optional(),
  elapsedMs: z.number().nonnegative().nullable().optional(),
  segments: z
    .array(
      z.object({
        startMs: z.number().min(0).nullable(),
        endMs: z.number().min(0).nullable(),
        text: z.string().max(10_000),
      }),
    )
    .max(20_000)
    .refine((segs) => segs.reduce((n, s) => n + s.text.length, 0) <= MAX_TOTAL_CHARS, {
      message: `전사문 전체 글자 수는 ${MAX_TOTAL_CHARS.toLocaleString("ko-KR")}자를 넘을 수 없어요.`,
    }),
});

/**
 * 브라우저 Whisper 결과 등록 (S12-F02). 같은 파일의 진행 중인 브라우저 작업만 받는다.
 * 저장 후 작업을 완료 처리한다. 결과가 비어 있으면 작업을 실패(사유 포함)로 남기고 422.
 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  // 긴 녹음의 결과 전체가 한 번에 오므로 편집 저장과 같은 한도 (기본 1MB 로는 몇 시간짜리 한국어 전사가 413 이 될 수 있다)
  const body = await readJson(req, Body, { maxBytes: TRANSCRIPT_BODY_MAX_BYTES });
  requireId(body.jobId, "작업");
  const { job, transcript } = await importBrowserTranscript(id, {
    jobId: body.jobId,
    model: body.model,
    language: body.language ?? null,
    device: body.device ?? null,
    elapsedMs: body.elapsedMs ?? null,
    segments: body.segments,
  });
  return json({
    job: toJobDTO(job),
    media: toMediaDTO(requireMedia(id)),
    transcript: { id: transcript.id, version: transcript.version, segmentCount: transcript.segments.length },
  });
});
