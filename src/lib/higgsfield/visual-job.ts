import "server-only";
import fsp from "node:fs/promises";
import type { JobRow } from "@/lib/db/schema";
import type { JobContext, JobHandler } from "@/lib/jobs/types";
import { probeMedia } from "@/lib/media/ffmpeg";
import { touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { particle } from "@/lib/format";
import { logEvent } from "@/lib/server/events";
import { getMedia } from "@/lib/media/repo";
import { UPLOAD_DEMUXERS } from "@/lib/media/ffmpeg";
import type { VisualRow } from "@/lib/db/schema";
import { ensureDirFor, fileExists, localFile, publishFile, removeDataPath, resolveDataPath, visualPath } from "@/lib/server/storage";
import type { VisualParams } from "./api-types";
import { getHiggsfieldClient, hfError, isHiggsfieldConfigured, type HfRequestStatus, type HfStatusResult, type HiggsfieldClient } from "./client";
import { findModel } from "./models";
import { getVisual, keepVisualJobAttempt, KIND_LABEL, mergeVisualParams, paramsOf, updateVisual } from "./repo";
import { buildRequestBody, ensureSourceImageUrl, modelDefaults } from "./service";
import { runVerticalEncode, VERTICAL_FRAME_LABEL } from "./vertical";

/**
 * jobs.type = "visual" 처리기 (targetId = visuals.id)
 *
 *  1) 저장된 request_id 가 있으면(서버 재시작·재시도·'아직 생성 중' 재확인) 제출을 건너뛰고 이어서 폴링
 *  2) 모션: 원본 이미지를 사전 서명 URL 로 업로드 → public_url 을 image_url 로
 *  3) 제출(Idempotency-Key = 작업의 idempotencyKey → 재시도해도 중복 생성·과금 없음) → request_id 저장
 *  4) 2초→10초 백오프 폴링 (취소 신호 존중). 한 번의 확인 구간은 이미지 5분·영상 15분이고, 그때 결과가 없으면
 *     - 아직 대기열(queued)이면 취소해 과금을 막는다
 *     - 생성 중(in_progress)이면 실패로 끝내지 않는다 — '아직 생성 중'(재시도 가능, 시도 횟수를 쓰지 않음)으로 대기열에 돌아가
 *       다시 제출하지 않고 같은 request_id 로 이어서 확인한다
 *     - 접수 후 이미지 30분·영상 60분이 지나면 확인을 멈추고 실패로 남긴다 (Higgsfield 에서 계속 처리되어 과금될 수 있음을 알린다)
 *  5) 완료 → 결과를 즉시 이 서버로 내려받음(Higgsfield 는 약 7일 뒤 삭제) → ffprobe 로 크기·길이 → 완료
 *  실패·취소 사유는 visuals 행(errorCode/errorMessage)에 남긴다.
 *  취소·삭제(비주얼·프로젝트) 시에는 행이 이미 지워졌어도 request_id 로 Higgsfield 요청을 취소한다(대기 중이면 과금 없음).
 */

/** 한 번의 확인 구간(작업 시도 1회) 제한 */
export const IMAGE_TIMEOUT_MS = 5 * 60_000;
export const VIDEO_TIMEOUT_MS = 15 * 60_000;
/** 접수(submittedAt)부터 결과를 기다리는 최대 시간 — 지나면 확인을 멈추고 실패로 남긴다 */
export const IMAGE_MAX_WAIT_MS = 30 * 60_000;
export const VIDEO_MAX_WAIT_MS = 60 * 60_000;
/** '아직 생성 중'으로 대기열에 돌아간 뒤 다시 확인하기까지 */
export const STILL_PROCESSING_RETRY_MS = { image: 30_000, video: 60_000 } as const;
/** 재시작 후처럼 최대 대기 시간이 거의(또는 이미) 지났어도 이만큼은 확인한다 — 그사이 끝났을 수 있다 */
const MIN_POLL_WINDOW_MS = 20_000;
/** Higgsfield 취소 요청 제한 시간 (작업 신호와 별개) */
const CANCEL_TIMEOUT_MS = 10_000;

/** 12초 / 7분 5초 */
function elapsedText(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec}초`;
  const m = Math.floor(sec / 60);
  const r = sec % 60;
  return r ? `${m}분 ${r}초` : `${m}분`;
}

/** 폴링 간격 (운영 기본 2초→10초). 테스트·특수 환경은 환경 변수로 줄일 수 있다. */
function pollTiming(): { initialDelayMs: number; maxDelayMs: number } {
  const num = (name: string, fallback: number) => {
    const v = Number.parseInt(process.env[name] ?? "", 10);
    return Number.isFinite(v) && v >= 10 ? v : fallback;
  };
  const initialDelayMs = num("HIGGSFIELD_POLL_INITIAL_MS", 2000);
  return { initialDelayMs, maxDelayMs: Math.max(initialDelayMs, num("HIGGSFIELD_POLL_MAX_MS", 10_000)) };
}

function abortError(): Error {
  return Object.assign(new Error("aborted"), { name: "AbortError" });
}

function statusError(s: HfStatusResult): AppError {
  const detail = [`request_id ${s.requestId}`, s.error].filter(Boolean).join(" · ");
  if (s.status === "nsfw") return hfError("HF_NSFW", { detail });
  if (s.status === "canceled") return hfError("HF_CANCELED", { detail });
  return hfError("HF_FAILED", { detail });
}

/**
 * Higgsfield 요청 취소 (대기 중일 때만 받아들여진다 — 처리 중이면 Higgsfield 가 거절). 실패해도 던지지 않는다.
 * 작업 신호는 넘기지 않는다: 취소된 작업의 신호는 이미 abort 상태라 요청이 나가지 않는다.
 */
async function cancelHiggsfieldRequest(requestId: string, client?: HiggsfieldClient): Promise<boolean> {
  try {
    const c = client ?? (isHiggsfieldConfigured() ? getHiggsfieldClient() : null);
    if (!c) return false;
    return await c.cancel(requestId, { signal: AbortSignal.timeout(CANCEL_TIMEOUT_MS) });
  } catch {
    return false;
  }
}

/**
 * 확인 구간이 끝났는데 결과가 없을 때 던질 오류:
 *  - 아직 대기열(또는 상태를 받지 못함)이면 취소를 시도한다 → 받아들여지면 과금 없이 실패로 끝낸다
 *  - 생성 중(또는 취소가 거절됨)이면 접수 후 최대 대기 시간 전까지는 '아직 생성 중'(재시도 가능)으로 대기열에 돌아간다.
 *    이 시도는 시도 횟수에 넣지 않는다(최대 시도 횟수 +1).
 *  - 최대 대기 시간이 지났으면 확인을 멈추고 실패로 남긴다 (Higgsfield 에서 계속 처리되어 과금될 수 있다)
 */
async function afterPollWindow(
  client: HiggsfieldClient,
  o: { jobId: string; requestId: string; lastStatus: HfRequestStatus | null; submittedAt: number; maxWaitMs: number; isVideo: boolean; signal: AbortSignal },
): Promise<Error> {
  const waited = Date.now() - o.submittedAt;
  const detail = `request_id ${o.requestId} · 마지막 상태 ${o.lastStatus ?? "확인하지 못함"} · 접수 후 ${elapsedText(waited)}`;
  if (o.lastStatus === null || o.lastStatus === "queued") {
    const canceled = await cancelHiggsfieldRequest(o.requestId, client);
    if (o.signal.aborted) return abortError();
    if (canceled) {
      return hfError("HF_TIMEOUT", {
        message: `Higgsfield 대기열에서 ${elapsedText(waited)} 동안 순서가 오지 않아 요청을 취소했어요(과금되지 않음). 조금 뒤 다시 만들어 주세요.`,
        detail: `${detail} · 대기 중 취소됨`,
      });
    }
  }
  if (waited >= o.maxWaitMs) {
    return hfError("HF_TIMEOUT", {
      message: `접수 후 ${Math.round(o.maxWaitMs / 60_000)}분 안에 생성이 끝나지 않아 결과 확인을 멈췄어요. 요청(request_id ${o.requestId})은 Higgsfield에서 계속 처리되어 과금될 수 있어요.`,
      detail,
    });
  }
  keepVisualJobAttempt(o.jobId);
  return hfError("HF_STILL_PROCESSING", { detail, retryAfterMs: o.isVideo ? STILL_PROCESSING_RETRY_MS.video : STILL_PROCESSING_RETRY_MS.image });
}

async function runVisualJob(ctx: JobContext): Promise<Record<string, unknown>> {
  const { job, signal } = ctx;
  const visualId = job.targetId;
  const visual = visualId ? getVisual(visualId) : undefined;
  if (!visual) throw new AppError("VISUAL_NOT_FOUND", "비주얼을 찾을 수 없어요(지워졌을 수 있어요).", { status: 404 });

  // 이미 완료된 레코드(완료 직후 서버가 멈춘 경우 등)는 다시 받지 않는다
  if (visual.status === "completed" && (await fileExists(visual.outputPath))) {
    return { visualId: visual.id, requestId: visual.requestId, outputPath: visual.outputPath, resumed: true };
  }

  if (visual.kind === "shortform_vertical") return runVerticalJob(ctx, visual);

  const client = getHiggsfieldClient();
  const model = findModel(visual.model ?? "", modelDefaults());
  if (!model) throw new AppError("VISUAL_BAD_MODEL", "등록되지 않은 모델이에요.", { detail: visual.model });
  const label = KIND_LABEL[visual.kind];
  updateVisual(visual.id, { status: "processing", errorCode: null, errorMessage: null });

  let params: VisualParams = paramsOf(visual);
  let requestId = visual.requestId ?? job.externalId ?? null;
  let submittedAt = typeof params.submittedAt === "number" ? params.submittedAt : null;

  if (requestId) {
    ctx.progress(0.2, "이전 요청을 이어서 확인하는 중이에요");
    if (!visual.requestId) updateVisual(visual.id, { requestId });
    // 취소·삭제 때 Higgsfield 요청을 찾을 수 있게 작업에도 남긴다 (작업 행이 지워져도 메모리의 작업 사본에 남는다)
    if (job.externalId !== requestId) ctx.setExternalId(requestId);
    if (submittedAt === null) {
      // 접수 시각을 모르는 이전 기록 — 지금부터 최대 대기 시간을 잰다
      submittedAt = Date.now();
      mergeVisualParams(visual.id, { submittedAt });
    }
  } else {
    // 재시도(예: 대기열 가득 참) 때는 저장해 둔 같은 본문을 같은 Idempotency-Key 로 다시 보낸다
    let body = params.body ?? null;
    if (!body) {
      let imageUrl: string | null = null;
      if (model.kind === "video") {
        const source = visual.sourceVisualId ? getVisual(visual.sourceVisualId) : undefined;
        if (!source) throw new AppError("VISUAL_SOURCE_MISSING", "모션 원본 이미지가 지워졌어요. 다른 이미지로 다시 만들어 주세요.");
        ctx.progress(0.05, "원본 이미지를 올리는 중이에요");
        imageUrl = await ensureSourceImageUrl(client, source, signal);
      }
      body = buildRequestBody(model, visual.prompt, params, imageUrl);
      params = mergeVisualParams(visual.id, { body }) ?? { ...params, body };
    }

    if (!visual.costEstimateUsd) {
      ctx.progress(0.08, "예상 비용을 확인하는 중이에요");
      const timeout = AbortSignal.timeout(8000);
      try {
        const est = await client.estimate(model.id, body, { signal: AbortSignal.any([signal, timeout]) });
        updateVisual(visual.id, { costEstimateUsd: est.usd });
      } catch (err) {
        if (signal.aborted) throw abortError();
        // 예상 비용은 참고용 — 실패해도 생성은 진행한다
        console.warn("[visual] estimate failed", (err as Error).message);
      }
    }

    ctx.progress(0.1, "만들기를 요청하는 중이에요");
    const submitted = await client.submit(model.id, body, { idempotencyKey: job.idempotencyKey ?? job.id, signal });
    requestId = submitted.requestId;
    ctx.setExternalId(requestId);
    updateVisual(visual.id, { requestId });
    submittedAt = Date.now();
    mergeVisualParams(visual.id, { submittedAt });
  }

  const isVideo = model.kind === "video";
  const since = submittedAt ?? Date.now();
  const maxWaitMs = isVideo ? VIDEO_MAX_WAIT_MS : IMAGE_MAX_WAIT_MS;
  // 이번 확인 구간: 시도당 제한(이미지 5분·영상 15분)과 접수 후 남은 시간 중 짧은 쪽 (최소 20초는 확인)
  const windowMs = Math.max(MIN_POLL_WINDOW_MS, Math.min(isVideo ? VIDEO_TIMEOUT_MS : IMAGE_TIMEOUT_MS, since + maxWaitMs - Date.now()));
  const expectedMs = isVideo ? 120_000 : 40_000;
  const seen: { status: HfRequestStatus | null } = { status: null };
  let final: HfStatusResult;
  try {
    final = await client.pollUntilDone(requestId, {
      signal,
      timeoutMs: windowMs,
      ...pollTiming(),
      onStatus: (s) => {
        seen.status = s.status;
        // 재확인(다음 시도)에서도 이어지도록 경과 시간은 접수 시각부터 잰다
        const waited = Date.now() - since;
        if (s.status === "queued") ctx.progress(0.15, `차례를 기다리는 중이에요 · ${elapsedText(waited)} 지남`);
        else if (s.status === "in_progress") ctx.progress(0.2 + 0.6 * Math.min(1, waited / expectedMs), `${label}${particle(label, "을", "를")} 만드는 중이에요 · ${elapsedText(waited)} 지남`);
      },
    });
  } catch (err) {
    if (err instanceof AppError && err.code === "HF_TIMEOUT") {
      throw await afterPollWindow(client, { jobId: job.id, requestId, lastStatus: seen.status, submittedAt: since, maxWaitMs, isVideo, signal });
    }
    throw err;
  }
  if (final.status !== "completed") throw statusError(final);

  const url = model.kind === "video" ? final.videoUrl : final.imageUrls[0];
  if (!url) throw hfError("HF_BAD_RESPONSE", { detail: `request_id ${requestId} · 완료 응답에 결과 URL 이 없어요.` });

  ctx.progress(0.85, "결과 파일을 저장하는 중이에요");
  const tmpRel = visualPath(visual.projectId, visual.id, "part");
  const tmpAbs = await ensureDirFor(tmpRel);
  const dl = await client.downloadOutput(url, tmpAbs, { signal, expect: model.kind === "video" ? "video" : "image" });
  const finalRel = visualPath(visual.projectId, visual.id, dl.ext);
  const finalAbs = resolveDataPath(finalRel);
  await fsp.rename(dl.tmpPath, finalAbs);
  await publishFile(finalRel);

  ctx.progress(0.95, "결과 파일을 확인하는 중이에요");
  let width: number | null = null;
  let height: number | null = null;
  let durationMs: number | null = null;
  try {
    const probe = await probeMedia(finalAbs, signal);
    width = probe.video?.width ?? null;
    height = probe.video?.height ?? null;
    durationMs = model.kind === "video" ? probe.durationMs : null;
  } catch (err) {
    if (signal.aborted) {
      await removeDataPath(finalRel);
      throw abortError();
    }
    // 크기 정보는 표시용 — 형식은 이미 바이트로 확인했다
    console.warn("[visual] probe failed", (err as Error).message);
  }

  if (signal.aborted) {
    await removeDataPath(finalRel);
    throw abortError();
  }
  const current = getVisual(visual.id);
  if (!current) {
    // 생성 중에 삭제됨 → 받은 파일도 지운다
    await removeDataPath(finalRel);
    return { visualId: visual.id, deleted: true };
  }
  if (current.outputPath && current.outputPath !== finalRel) await removeDataPath(current.outputPath);
  updateVisual(visual.id, { status: "completed", outputPath: finalRel, outputMime: dl.mime, width, height, durationMs, errorCode: null, errorMessage: null });
  touchProject(visual.projectId);
  logEvent({ projectId: visual.projectId, type: "visual.completed", level: "success", message: `${label}${particle(label, "을", "를")} 만들었어요 (${model.label}).`, data: { visualId: visual.id } });
  return { visualId: visual.id, requestId, outputPath: finalRel, bytes: dl.bytes, mime: dl.mime };
}

/**
 * 세로 숏폼 기본 변환 (Higgsfield 를 부르지 않는다) — 녹음 원본을 /tmp 로 받아(Blob 이면 내려받기) 구간을 잘라 1080×1920 MP4 로.
 * 제한 시간(VERTICAL_TIMEOUT_MS)을 넘기면 재시도하지 않고 '구간을 줄여 주세요'로 끝난다.
 */
async function runVerticalJob(ctx: JobContext, visual: VisualRow): Promise<Record<string, unknown>> {
  const { signal } = ctx;
  const v = paramsOf(visual).vertical;
  if (!v) throw new AppError("VISUAL_BAD_PARAMS", "세로 숏폼 설정이 없어요. 다시 만들어 주세요.");
  const media = getMedia(v.mediaId);
  if (!media?.storagePath) throw new AppError("VERTICAL_SOURCE_MISSING", "원본 녹음이 지워졌거나 아직 준비되지 않았어요.");
  updateVisual(visual.id, { status: "processing", errorCode: null, errorMessage: null });
  ctx.progress(0.05, "원본 녹음을 준비하는 중이에요");
  const inputAbs = await localFile(media.storagePath);
  const probe = await probeMedia(inputAbs, signal, { formats: UPLOAD_DEMUXERS });
  if (!probe.video) throw new AppError("VERTICAL_NO_VIDEO", "이 녹음에는 영상이 없어 세로 숏폼으로 바꿀 수 없어요.");

  const finalRel = visualPath(visual.projectId, visual.id, "mp4");
  const finalAbs = await ensureDirFor(finalRel);
  const frameLabel = VERTICAL_FRAME_LABEL[v.frame];
  ctx.progress(0.1, `세로로 바꾸는 중이에요 · ${frameLabel}`);
  await runVerticalEncode({
    inputAbs,
    outputAbs: finalAbs,
    startMs: v.startMs,
    endMs: v.endMs,
    frame: v.frame,
    signal,
    onProgress: (r) => ctx.progress(0.1 + 0.8 * r, `세로로 바꾸는 중이에요 · ${frameLabel} ${Math.round(r * 100)}%`),
  });
  ctx.progress(0.92, "결과 파일을 확인하는 중이에요");
  const out = await probeMedia(finalAbs, signal);
  if (signal.aborted) {
    await removeDataPath(finalRel);
    throw abortError();
  }
  await publishFile(finalRel);
  const current = getVisual(visual.id);
  if (!current) {
    await removeDataPath(finalRel);
    return { visualId: visual.id, deleted: true };
  }
  updateVisual(visual.id, {
    status: "completed",
    outputPath: finalRel,
    outputMime: "video/mp4",
    width: out.video?.width ?? null,
    height: out.video?.height ?? null,
    durationMs: out.durationMs,
    errorCode: null,
    errorMessage: null,
  });
  touchProject(visual.projectId);
  logEvent({ projectId: visual.projectId, type: "visual.completed", level: "success", message: `세로 숏폼을 만들었어요 (기본 변환 · ${frameLabel}).`, data: { visualId: visual.id } });
  return { visualId: visual.id, outputPath: finalRel, width: out.video?.width ?? null, height: out.video?.height ?? null, durationMs: out.durationMs };
}

async function failVisual(job: JobRow, error: { code: string; message: string }): Promise<void> {
  const v = job.targetId ? getVisual(job.targetId) : undefined;
  if (!v || v.status === "completed") return;
  updateVisual(v.id, { status: "failed", errorCode: error.code, errorMessage: error.message });
  await removeDataPath(visualPath(v.projectId, v.id, "part"));
  if (v.kind === "shortform_vertical") await removeDataPath(visualPath(v.projectId, v.id, "mp4"));
  logEvent({ projectId: v.projectId, type: "visual.failed", level: "error", message: `${KIND_LABEL[v.kind]}${particle(KIND_LABEL[v.kind], "을", "를")} 만들지 못했어요: ${error.message}`, data: { visualId: v.id, code: error.code } });
}

export const visualHandler: JobHandler = {
  type: "visual",
  concurrency: 2,
  defaultMaxAttempts: 3,
  run: runVisualJob,
  onFail: failVisual,
  async onCancel(job) {
    const v = job.targetId ? getVisual(job.targetId) : undefined;
    // 비주얼 삭제·프로젝트 삭제로 행이 이미 지워졌을 수 있다 — 그래도 Higgsfield 요청은 취소해야 과금·고아 요청이 남지 않는다.
    // request_id 는 비주얼 행 → 작업(행이 지워졌으면 실행기가 들고 있던 메모리 사본의 externalId) 순으로 찾는다.
    const requestId = v?.requestId ?? job.externalId ?? null;
    if (v && v.status !== "completed") updateVisual(v.id, { status: "canceled", errorCode: "CANCELED", errorMessage: "생성을 취소했어요." });
    // 대기 중이면 Higgsfield 가 취소를 받아 과금되지 않는다 (이미 생성 중이면 거절되며, 이때는 결과를 받지 않는다)
    if (requestId) await cancelHiggsfieldRequest(requestId);
    if (!v) return;
    await removeDataPath(visualPath(v.projectId, v.id, "part"));
    logEvent({ projectId: v.projectId, type: "visual.canceled", level: "warning", message: `${KIND_LABEL[v.kind]} 생성을 취소했어요.`, data: { visualId: v.id } });
  },
};
