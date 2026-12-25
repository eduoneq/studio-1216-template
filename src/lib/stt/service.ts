import "server-only";
import type { JobRow } from "@/lib/db/schema";
import { completeJob, enqueueJob, failJob, getJob, hasActiveJob, heartbeatJob, requireJob, updateJobProgress } from "@/lib/jobs/queue";
import { requireMedia } from "@/lib/media/repo";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { continueInterviewPipeline, withQuestionSegment } from "@/lib/interview/pipeline";
import { continueLivePipeline, withLiveMarkers } from "@/lib/media/live";
import { fileExists } from "@/lib/server/storage";
import { writeTranscriptFromStt, type NormalizedSegment } from "@/lib/transcripts/repo";
import type { SttProviderId, TranscriptDTO } from "@/lib/types";
import { DEFAULT_BROWSER_MODEL, isValidLanguage, languageLabel } from "./options";
import { normalizeTimedSegments } from "./normalize";
import { transcribeHandler } from "./transcribe-job";

/**
 * [계약 · S12-F02] STT 작업 시작.
 *  - provider 미지정 시 설정의 기본 제공자.
 *  - "openai" | "demo": 서버 작업(jobs.type = "transcribe") 대기열에 넣는다 (maxAttempts 2).
 *  - "browser": 클라이언트가 진행하는 작업 — provider="browser", 즉시 processing 으로 생성(enqueueJob startProcessing).
 *  - 이미 진행 중이면 409 (TRANSCRIBE_ACTIVE).
 */
export async function startTranscription(mediaId: string, opts: { provider?: SttProviderId; language?: string; model?: string } = {}): Promise<JobRow> {
  const cfg = getConfig();
  const media = requireMedia(mediaId);
  if (media.status !== "ready") {
    throw new AppError("MEDIA_NOT_READY", "올리기와 확인이 끝난 녹음만 받아쓸 수 있어요.", { status: 409 });
  }
  if (!media.audioPath || !(await fileExists(media.audioPath))) {
    throw new AppError("AUDIO_NOT_READY", "받아쓰기용 소리가 아직 준비되지 않았어요. 녹음 확인이 끝난 뒤 다시 시도해 주세요.", { status: 409 });
  }
  const active = hasActiveJob({ mediaId, type: "transcribe" });
  if (active) {
    throw new AppError("TRANSCRIBE_ACTIVE", "이 녹음은 이미 받아쓰는 중이에요. 끝나거나 취소한 뒤 다시 시작해 주세요.", { status: 409, detail: active.id });
  }

  const provider: SttProviderId = opts.provider ?? cfg.stt.defaultProvider;
  if (!opts.provider && provider === "browser") {
    // 브라우저 Whisper 는 그 브라우저가 직접 실행해야 한다 — 제공자 없이(예: 업로드 후 자동 전사) 만들면 아무도 실행하지 않는 작업이 남는다
    throw new AppError("STT_PROVIDER_REQUIRED", "서버 받아쓰기가 연결되지 않아 자동으로 받아쓸 수 없어요. 녹음 탭에서 받아쓰기 시작을 눌러 이 브라우저에서 받아쓸 수 있어요.", {
      status: 400,
      detail: "기본 제공자가 브라우저 Whisper 라 서버가 자동으로 시작할 수 없음 · 관리자: 서버 STT(STT_BASE_URL·STT_API_KEY) 설정",
    });
  }
  if (provider === "openai" && !cfg.stt.openai.configured) {
    throw new AppError("STT_NOT_CONFIGURED", "서버 받아쓰기가 연결되지 않았어요. 이 브라우저에서 받아쓸 수 있어요.", {
      status: 400,
      detail: "관리자: 서버 STT 를 쓰려면 STT_BASE_URL·STT_API_KEY 설정",
    });
  }
  if (provider === "browser" && !cfg.stt.browserEnabled) {
    throw new AppError("STT_BROWSER_DISABLED", "브라우저 받아쓰기가 꺼져 있어요.", { status: 400, detail: "관리자: STT_BROWSER_ENABLED" });
  }
  if (provider === "demo" && !cfg.stt.demoEnabled) {
    throw new AppError("STT_DEMO_DISABLED", "데모 받아쓰기가 꺼져 있어요.", { status: 400, detail: "관리자: STT_DEMO_ENABLED" });
  }

  const language = opts.language ?? cfg.stt.language;
  if (!isValidLanguage(language)) {
    throw new AppError("BAD_LANGUAGE", "언어 설정이 올바르지 않아요.", { status: 400, detail: `언어 코드 ${String(language).slice(0, 20)} · 예: ko, en, ja, auto` });
  }
  let model: string | null = null;
  if (provider === "browser") {
    model = opts.model ?? DEFAULT_BROWSER_MODEL;
    if (!/^[\w.-]{1,60}\/[\w.-]{1,80}$/.test(model)) throw new AppError("BAD_MODEL", "브라우저 받아쓰기 모델 이름이 올바르지 않아요.", { status: 400, detail: model.slice(0, 160) });
  } else if (provider === "openai") {
    model = cfg.stt.openai.model;
  } else {
    model = "demo";
  }

  const project = requireProject(media.projectId);
  const job = enqueueJob({
    type: "transcribe",
    projectId: media.projectId,
    mediaId,
    provider,
    payload: { language, glossary: project.glossary, model },
    maxAttempts: provider === "browser" ? 1 : 2,
    startProcessing: provider === "browser",
    stage: provider === "browser" ? "브라우저에서 받아쓰기를 준비하는 중이에요" : "대기 중",
  });
  touchProject(media.projectId);
  // 활동 기록에는 모델·제공자 이름 대신 받아쓰는 곳(브라우저·데모)만 — 기술 정보는 data 에 남긴다
  const where = provider === "browser" ? "브라우저" : provider === "demo" ? "데모" : null;
  logEvent({
    projectId: media.projectId,
    mediaId,
    type: "transcribe.started",
    message: `${media.originalName} 받아쓰기를 시작했어요 — ${[where, languageLabel(language)].filter(Boolean).join(" · ")}`,
    data: { jobId: job.id, provider, model, language },
  });
  return job;
}

// ───────────────────────── 브라우저 Whisper 작업 (클라이언트가 진행) ─────────────────────────

function requireBrowserJob(jobId: string, mediaId?: string): JobRow {
  const job = requireJob(jobId);
  if (job.type !== "transcribe" || job.provider !== "browser") {
    throw new AppError("NOT_BROWSER_JOB", "브라우저 받아쓰기 작업이 아니에요.", { status: 400 });
  }
  if (mediaId && job.mediaId !== mediaId) {
    throw new AppError("JOB_MEDIA_MISMATCH", "이 녹음의 받아쓰기 작업이 아니에요.", { status: 400 });
  }
  if (job.status !== "processing") {
    const msg =
      job.status === "canceled"
        ? "받아쓰기를 취소했어요."
        : job.status === "failed"
          ? "받아쓰기가 이미 실패로 끝났어요."
          : "이미 끝난 받아쓰기예요.";
    throw new AppError("JOB_NOT_ACTIVE", msg, { status: 409, detail: [job.status, job.status === "failed" ? job.errorMessage : null].filter(Boolean).join(" · ") });
  }
  return job;
}

/** 진행률·단계 보고 겸 생존 신호(heartbeat). 15초 안쪽으로 계속 보내야 중단 처리되지 않는다. */
export function reportBrowserProgress(jobId: string, input: { progress?: number; stage?: string }): JobRow {
  const job = requireBrowserJob(jobId);
  heartbeatJob(job.id);
  if (input.progress !== undefined || input.stage !== undefined) {
    updateJobProgress(job.id, input.progress ?? job.progress, input.stage === undefined ? undefined : input.stage.slice(0, 200), true);
  }
  return getJob(job.id) ?? job;
}

/** 브라우저 전사 실패 보고 → 사유를 작업에 남긴다 */
export async function failBrowserJob(jobId: string, input: { message: string; detail?: string | null; code?: string | null }): Promise<JobRow> {
  const job = requireBrowserJob(jobId);
  const reason = input.message.trim().slice(0, 500);
  const error = {
    code: input.code && /^[A-Z][A-Z0-9_]{2,40}$/.test(input.code) ? input.code : "BROWSER_STT_FAILED",
    message: reason ? `브라우저에서 받아쓰지 못했어요. ${reason}` : "브라우저에서 받아쓰지 못했어요.",
    detail: input.detail ? input.detail.slice(0, 2000) : null,
  };
  failJob(job.id, error);
  await transcribeHandler.onFail?.(getJob(job.id) ?? job, { ...error, detail: error.detail });
  return getJob(job.id) ?? job;
}

export interface BrowserImportInput {
  jobId: string;
  model: string;
  language: string | null;
  segments: Array<{ startMs: number | null; endMs: number | null; text: string }>;
  /** 브라우저 쪽 처리 정보(장치·소요 시간) — 기록용 */
  device?: string | null;
  elapsedMs?: number | null;
}

/** 브라우저 Whisper 결과 등록 → 전사본 저장 + 작업 완료 */
export async function importBrowserTranscript(mediaId: string, input: BrowserImportInput): Promise<{ job: JobRow; transcript: TranscriptDTO }> {
  const media = requireMedia(mediaId);
  const job = requireBrowserJob(input.jobId, mediaId);
  const segments: NormalizedSegment[] = normalizeTimedSegments(input.segments, media.durationMs);
  const language = input.language && isValidLanguage(input.language) && input.language !== "auto" ? input.language : null;
  let transcript: TranscriptDTO;
  try {
    transcript = writeTranscriptFromStt({
      projectId: media.projectId,
      mediaId,
      source: "browser",
      provider: "browser",
      model: input.model.slice(0, 100),
      language,
      isDemo: false,
      durationMs: media.durationMs,
      // 화상 답변 녹화면 질문 문장을 첫 구간으로, 바로 녹음이면 표시한 질문을 그 시각에 넣는다 (서버 받아쓰기와 같은 모양 — transcribe-job.ts)
      segments: withLiveMarkers(mediaId, withQuestionSegment(mediaId, segments)),
    });
  } catch (err) {
    if (err instanceof AppError) {
      // 예: STT_EMPTY — 사유를 작업에 남긴다
      failJob(job.id, { code: err.code, message: err.message, detail: err.detail });
      await transcribeHandler.onFail?.(getJob(job.id) ?? job, { code: err.code, message: err.message, detail: err.detail });
      throw new AppError(err.code, err.message, { status: 422, detail: err.detail });
    }
    throw err;
  }
  completeJob(job.id, {
    segmentCount: transcript.segments.length,
    durationMs: media.durationMs,
    provider: "browser",
    model: input.model,
    language,
    device: input.device ?? null,
    elapsedMs: input.elapsedMs ?? null,
    transcriptVersion: transcript.version,
  });
  // 화상 답변이면 한 응답자의 답변이 모두 받아써졌을 때 정리를 시작한다 (서버 받아쓰기와 같은 흐름)
  await continueInterviewPipeline(mediaId);
  // 바로 녹음이면 정리를 시작한다(정리가 아직 없을 때만)
  await continueLivePipeline(mediaId);
  touchProject(media.projectId);
  logEvent({
    projectId: media.projectId,
    mediaId,
    type: "transcribe.completed",
    level: "success",
    message: `${media.originalName} 받아쓰기를 마쳤어요 — 문장 ${transcript.segments.length}개 · 브라우저 · ${languageLabel(language)}`,
    data: { jobId: job.id, provider: "browser", model: input.model },
  });
  return { job: getJob(job.id) ?? job, transcript };
}
