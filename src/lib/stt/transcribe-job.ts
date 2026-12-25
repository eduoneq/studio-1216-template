import "server-only";
import type { JobContext, JobHandler } from "@/lib/jobs/types";
import type { JobRow } from "@/lib/db/schema";
import { getMedia } from "@/lib/media/repo";
import { probeMedia } from "@/lib/media/ffmpeg";
import { touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { fileExists, localFile } from "@/lib/server/storage";
import { writeTranscriptFromStt } from "@/lib/transcripts/repo";
import { continueInterviewPipeline, withQuestionSegment } from "@/lib/interview/pipeline";
import { continueLivePipeline, withLiveMarkers } from "@/lib/media/live";
import { languageLabel } from "./options";
import { buildDemoSegments } from "./providers/demo";
import { sleep } from "./providers/openai";
import { clearRunCache, runOpenAiTranscription } from "./run-server";

/**
 * [S12-F02] jobs.type = "transcribe" 처리기 — 서버 제공자: "openai"(OpenAI 호환 STT), "demo".
 * ("browser" 작업은 서버가 집어가지 않는다 — 브라우저가 진행·보고·결과 등록)
 * 실패 사유는 작업(jobs.error_*)에 저장되고 파일 목록·편집기에서 그대로 보인다.
 */

export interface TranscribePayload {
  language: string;
  glossary: string;
  model: string | null;
}

export function parsePayload(p: Record<string, unknown> | null | undefined): TranscribePayload {
  const language = typeof p?.language === "string" && p.language ? p.language : "ko";
  const glossary = typeof p?.glossary === "string" ? p.glossary : "";
  const model = typeof p?.model === "string" && p.model ? p.model : null;
  return { language, glossary, model };
}

function demoDelayMs(): number {
  const n = Number(process.env.STT_DEMO_DELAY_MS ?? 2_400);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 60_000) : 2_400;
}

function abortError(): Error {
  return Object.assign(new Error("aborted"), { name: "AbortError" });
}

/**
 * 진행 보고: 작업 대기열은 0.5초 안의 연속 기록을 건너뛰므로, 마지막 상태를 0.65초 뒤 한 번 더 기록해
 * 단계 표시가 이전 단계("받아쓰기를 준비하는 중이에요")에 멈춰 보이지 않게 한다.
 */
export function createProgressReporter(ctx: Pick<JobContext, "progress">) {
  let last: { v: number; s: string } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    report(v: number, s: string) {
      last = { v, s };
      ctx.progress(v, s);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (last) ctx.progress(last.v, last.s);
      }, 650);
      timer.unref?.();
    },
    dispose() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

async function runTranscription(ctx: JobContext, progress: (value: number, stage: string) => void): Promise<Record<string, unknown>> {
  const job = ctx.job;
  const media = job.mediaId ? getMedia(job.mediaId) : undefined;
  if (!media) throw new AppError("NOT_FOUND", "녹음이 지워져 받아쓸 수 없어요.");
  if (!media.audioPath || !(await fileExists(media.audioPath))) {
    throw new AppError("AUDIO_MISSING", "받아쓰기용 소리 파일을 찾을 수 없어요. 녹음 준비를 다시 하거나 다시 올려 주세요.");
  }
  const audioAbs = await localFile(media.audioPath);
  const payload = parsePayload(job.payload);
  const provider = job.provider ?? "openai";

  progress(0.01, "받아쓰기를 준비하는 중이에요");
  let durationMs = media.durationMs;
  if (!durationMs) durationMs = (await probeMedia(audioAbs, ctx.signal)).durationMs;
  if (!durationMs) throw new AppError("MEDIA_UNREADABLE", "녹음 길이를 확인하지 못해 받아쓰지 못했어요.");

  let result: {
    segments: Parameters<typeof writeTranscriptFromStt>[0]["segments"];
    source: "stt" | "demo";
    model: string | null;
    language: string | null;
    isDemo: boolean;
    extra: Record<string, unknown>;
  };

  if (provider === "demo") {
    // 실제 인식이 아님 — 진행 상태만 보여 주고 예시 문장을 만든다
    const total = demoDelayMs();
    const steps = 8;
    for (let i = 0; i < steps; i += 1) {
      progress(0.05 + (0.9 * i) / steps, `데모 받아쓰기를 만드는 중이에요 (${i + 1}/${steps})`);
      if (total) await sleep(total / steps, ctx.signal);
    }
    result = {
      segments: buildDemoSegments(durationMs),
      source: "demo",
      model: "demo",
      language: payload.language === "auto" ? "ko" : payload.language,
      isDemo: true,
      extra: { chunks: 1 },
    };
  } else if (provider === "openai") {
    const out = await runOpenAiTranscription({
      jobId: job.id,
      audioAbs,
      durationMs,
      language: payload.language,
      glossary: payload.glossary,
      signal: ctx.signal,
      progress,
    });
    result = {
      segments: out.segments,
      source: "stt",
      model: out.model,
      language: out.language,
      isDemo: false,
      extra: { chunks: out.chunks, resumedChunks: out.resumedChunks, droppedSilent: out.droppedSilent, format: out.format, label: out.label },
    };
  } else {
    throw new AppError("BAD_PROVIDER", "이 서버에서는 고른 받아쓰기 방법을 쓸 수 없어요.", { detail: `provider ${provider}` });
  }

  if (ctx.signal.aborted) throw abortError();
  progress(0.97, "받아쓴 결과를 저장하는 중이에요");
  const transcript = writeTranscriptFromStt({
    projectId: media.projectId,
    mediaId: media.id,
    source: result.source,
    provider,
    model: result.model,
    language: result.language,
    isDemo: result.isDemo,
    durationMs,
    // 화상 답변이면 질문 문장을 첫 구간으로, 바로 녹음이면 표시한 질문을 그 시각에 넣는다
    segments: withLiveMarkers(media.id, withQuestionSegment(media.id, result.segments)),
  });
  await continueInterviewPipeline(media.id);
  await continueLivePipeline(media.id);
  touchProject(media.projectId);
  logEvent({
    projectId: media.projectId,
    mediaId: media.id,
    type: "transcribe.completed",
    level: "success",
    message: `${media.originalName} 받아쓰기를 마쳤어요 — ${[`문장 ${transcript.segments.length}개`, result.isDemo ? "데모" : null, languageLabel(result.language)].filter(Boolean).join(" · ")}`,
    data: { jobId: job.id, provider, model: result.model, isDemo: result.isDemo },
  });
  await clearRunCache(job.id);
  return {
    segmentCount: transcript.segments.length,
    durationMs,
    provider,
    model: result.model,
    language: result.language,
    isDemo: result.isDemo,
    transcriptVersion: transcript.version,
    ...result.extra,
  };
}

export const transcribeHandler: JobHandler = {
  type: "transcribe",
  concurrency: 1,
  defaultMaxAttempts: 2,

  async run(ctx) {
    const reporter = createProgressReporter(ctx);
    try {
      return await runTranscription(ctx, reporter.report);
    } finally {
      reporter.dispose();
    }
  },

  async onFail(job: JobRow, error) {
    await clearRunCache(job.id);
    const media = job.mediaId ? getMedia(job.mediaId) : undefined;
    logEvent({
      projectId: job.projectId,
      mediaId: job.mediaId,
      type: "transcribe.failed",
      level: "error",
      message: `${media?.originalName ?? "녹음"} 받아쓰지 못했어요: ${error.message}`,
      data: { jobId: job.id, code: error.code, provider: job.provider },
    });
  },

  async onCancel(job: JobRow) {
    await clearRunCache(job.id);
    const media = job.mediaId ? getMedia(job.mediaId) : undefined;
    logEvent({
      projectId: job.projectId,
      mediaId: job.mediaId,
      type: "transcribe.canceled",
      level: "warning",
      message: `${media?.originalName ?? "녹음"} 받아쓰기를 취소했어요.`,
      data: { jobId: job.id, provider: job.provider },
    });
  },
};
