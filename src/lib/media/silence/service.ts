import "server-only";
import fsp from "node:fs/promises";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mediaFiles, type MediaRow } from "@/lib/db/schema";
import { buildCues, renderSrt, renderVtt } from "@/lib/exports/formatters/subtitles";
import type { ExportTranscript } from "@/lib/exports/model";
import { enqueueJob, hasActiveJob, latestJobFor, toJobDTO } from "@/lib/jobs/queue";
import { probeMedia, UPLOAD_DEMUXERS } from "@/lib/media/ffmpeg";
import { requireProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { blobEnabled, localFile, resolveDataPath } from "@/lib/server/storage";
import type { ExportDTO } from "@/lib/types";
import { analyzeSilences, requireCuttableMedia } from "./analyze";
import { buildEdl } from "./edl";
import { getCutLimits } from "./limits";
import {
  CUT_OUTPUTS,
  CUT_OUTPUT_FORMAT,
  cutOutputBlockReason,
  isCutMode,
  type CutInfo,
  type CutJobPayload,
  type CutLimits,
  type CutMode,
  type CutOutput,
  type CutRequestBody,
  type CutResponse,
  type CutTarget,
  type NoiseDb,
} from "./options";
import { combineCutPlan, planCut, remapSegments, type CutPlan, type TimeRange } from "./plan";
import { cutSubtitleSource, linesToTranscript, type CutSubtitleSource } from "@/lib/media/edit/cut-source";
import { lineCutRanges, type LineCut } from "@/lib/media/edit/model";
import { buildCutCsv, labelCutSegments } from "@/lib/media/edit/render";
import { saveCutExport } from "./store";
import { DEFAULT_FRAME_RATE, formatFps, resolveFrameRate, type FrameRateInfo } from "./timecode";
import { buildFcpXml, type CutListSource } from "./xml";

/**
 * 무음 빼기 · 촬영본 편집 결과물 만들기 (POST /api/media/:id/cut).
 *  - 컷 계획 종류(mode): 무음만 · 삭제 표시 줄만 · 둘 다 (줄 삭제가 들어가면 컷 승인 뒤에만)
 *  - 바로 만드는 것: 편집용 컷 목록(XML·EDL), 컷 리스트(CSV), 자막(뺀 뒤 시간 SRT·VTT, 원본 시간 SRT)
 *  - 작업(media_cut)으로 만드는 것: 무음 뺀 음성(M4A)·영상(MP4)
 * 모두 '내보낸 파일'(범위 cut)에 남는다.
 */

export const ASSUMED_FPS_NOTE = "녹음에서 프레임레이트를 읽지 못해 30fps 로 가정했어요. 편집 프로그램에서 시퀀스 프레임레이트를 원본에 맞춰 주세요.";

export function cutTargetFor(media: MediaRow, transcript: { hasTimestamps: boolean; isDemo: boolean } | null): CutTarget {
  return { kind: media.kind, sizeBytes: media.sizeBytes, width: media.width, height: media.height, transcript };
}

export function cutSource(media: MediaRow): CutListSource {
  return {
    fileName: media.originalName,
    durationMs: media.durationMs ?? 0,
    hasVideo: media.kind === "video",
    width: media.width,
    height: media.height,
    channels: media.channels,
    sampleRate: media.sampleRate,
  };
}

/** 프레임레이트 저장 — 녹음의 수정 시각은 바꾸지 않는다 */
export function saveFrameRate(mediaId: string, fps: number): void {
  getDb().update(mediaFiles).set({ frameRate: fps }).where(eq(mediaFiles.id, mediaId)).run();
}

/**
 * 컷 목록에 쓸 프레임레이트. 영상인데 저장된 값이 없으면(이 기능 전에 올린 녹음) 원본을 다시 분석해 채운다.
 * 원본이 없거나 서버리스에서 원본이 너무 크면 다시 받지 않고 30fps 로 가정한다(파일 안에 안내).
 */
export async function resolveMediaFrameRate(media: MediaRow, limits: CutLimits, opts: { localOriginal?: string; signal?: AbortSignal } = {}): Promise<FrameRateInfo> {
  if (media.kind !== "video") return { ...DEFAULT_FRAME_RATE, assumed: false };
  if (media.frameRate) return resolveFrameRate(media.frameRate);
  if (!media.storagePath) return DEFAULT_FRAME_RATE;
  if (!opts.localOriginal && limits.serverless && limits.videoSourceMaxBytes !== null && media.sizeBytes > limits.videoSourceMaxBytes) return DEFAULT_FRAME_RATE;
  let downloaded: string | null = null;
  try {
    let abs = opts.localOriginal ?? null;
    if (!abs) {
      const had = await fsp.access(resolveDataPath(media.storagePath)).then(() => true, () => false);
      abs = await localFile(media.storagePath);
      if (!had && blobEnabled()) downloaded = abs;
    }
    const probe = await probeMedia(abs, opts.signal, { formats: UPLOAD_DEMUXERS });
    const fps = probe.video?.frameRate ?? null;
    if (!fps) return DEFAULT_FRAME_RATE;
    saveFrameRate(media.id, fps);
    return resolveFrameRate(fps);
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    console.warn("[silence] 프레임레이트를 다시 읽지 못했습니다", (err as Error).message);
    return DEFAULT_FRAME_RATE;
  } finally {
    if (downloaded) await fsp.rm(downloaded, { force: true });
  }
}

/** 무음 뺀 시간축으로 옮긴 전사문 — 자막 변환기(SRT·VTT)를 그대로 쓴다 */
export function remapTranscriptForCut(t: ExportTranscript, plan: Pick<CutPlan, "keeps">, label = "무음 뺀 시간"): ExportTranscript {
  const cues = buildCues(t);
  const moved = remapSegments(cues, plan.keeps);
  if (!moved.length) throw new AppError("NO_CUES_AFTER_CUT", "빼고 나면 남는 자막 문장이 없어요. 최소 무음 길이나 민감도, 삭제 표시를 바꿔 보세요.", { status: 400 });
  return {
    ...t,
    mediaName: `${t.mediaName} · ${label}`,
    segments: moved.map((c, i) => ({ id: `cut-${i}`, idx: i, startMs: c.startMs, endMs: c.endMs, speaker: c.speaker, text: c.text, edited: false })),
  };
}

function uniqueOutputs(list: readonly CutOutput[]): CutOutput[] {
  const set = new Set(list);
  return CUT_OUTPUTS.filter((o) => set.has(o));
}

export async function getCutInfo(mediaId: string): Promise<CutInfo> {
  const job = latestJobFor({ mediaId, type: "media_cut" });
  return { job: job ? toJobDTO(job) : null, limits: getCutLimits() };
}

/** 컷 계획을 만드는 설정 — 무음 설정은 mode 가 lines 이면 쓰지 않는다 */
export interface CutPlanSettings {
  mode: CutMode;
  noiseDb: NoiseDb | null;
  minSilenceMs: number;
  paddingMs: number;
}

/**
 * 컷 계획 — 무음 분석(저장해 둔 결과를 다시 씀)과 삭제 표시 줄을 합친다.
 * createCut 과 검수·내보내기(컷 리스트·컷 반영 자막을 마지막 컷 결과물의 설정으로 다시 계산)가 같이 쓴다.
 */
export async function planCutFor(
  media: MediaRow & { durationMs: number },
  subtitle: CutSubtitleSource,
  s: CutPlanSettings,
): Promise<{ plan: CutPlan; silencePlan: CutPlan | null; lineCuts: LineCut[] }> {
  let silencePlan: CutPlan | null = null;
  let quiet: TimeRange[] = [];
  if (s.mode !== "lines") {
    if (!s.noiseDb) throw new AppError("BAD_REQUEST", "무음 민감도를 골라 주세요.", { status: 400 });
    const analysis = await analyzeSilences(media.id, s.noiseDb);
    silencePlan = planCut(analysis.durationMs, analysis.silences, { minSilenceMs: s.minSilenceMs, paddingMs: s.paddingMs });
    quiet = analysis.silences;
  }
  const lineCuts = s.mode !== "silence" ? lineCutRanges(subtitle.lines, media.durationMs) : [];
  if (s.mode !== "silence" && !lineCuts.length) throw new AppError("NO_LINE_CUTS", "삭제 표시한 줄 중 시간이 있는 줄이 없어요. 시간이 있는 줄을 표시해 주세요.", { status: 400 });
  const plan: CutPlan = s.mode === "silence" ? silencePlan! : combineCutPlan(silencePlan?.durationMs ?? media.durationMs, [silencePlan?.removed ?? [], lineCuts], { quiet });
  return { plan, silencePlan, lineCuts };
}

/** 컷 반영 자막(SRT·VTT 의 바탕) — 줄 삭제가 들어가면 지운 줄을 빼고 시간을 옮긴다 */
export function cutSubtitleTranscript(subtitle: CutSubtitleSource, plan: Pick<CutPlan, "keeps">, mode: CutMode): ExportTranscript | null {
  const t = linesToTranscript(subtitle, { dropCut: mode !== "silence" });
  return t ? remapTranscriptForCut(t, plan, mode === "silence" ? "무음 뺀 시간" : "컷 반영 시간") : null;
}

const CUT_NOT_APPROVED_MESSAGE = "‘컷 구간을 확인했고 승인합니다’를 체크한 뒤 만들 수 있어요.";

export async function createCut(mediaId: string, body: CutRequestBody): Promise<CutResponse> {
  const media = requireCuttableMedia(mediaId);
  const project = requireProject(media.projectId);
  const mode: CutMode = body.mode === undefined ? "silence" : isCutMode(body.mode) ? body.mode : "silence";
  const outputs = uniqueOutputs(body.outputs);
  if (!outputs.length) throw new AppError("NO_OUTPUT", "만들 결과물을 하나 이상 골라 주세요.", { status: 400 });

  // 자막·삭제 줄 원본 (줄 삭제가 들어가면 승인 확인)
  const subtitle = cutSubtitleSource(project, media, mode);
  if (mode !== "silence") {
    const row = subtitle.row;
    if (!row) throw new AppError("NO_LINE_CUTS", "삭제 표시한 줄이 없어요. ‘촬영본 편집’ 목록에서 뺄 줄을 표시해 주세요.", { status: 400 });
    if (body.editVersion !== undefined && body.editVersion !== row.version) {
      throw new AppError("EDIT_CHANGED", "그 사이 편집 목록이 바뀌었어요. 바뀐 내용을 확인한 뒤 다시 만들어 주세요.", { status: 409, detail: `base=${body.editVersion} current=${row.version}` });
    }
    if (!row.cutApprovedAt) throw new AppError("CUT_NOT_APPROVED", CUT_NOT_APPROVED_MESSAGE, { status: 400 });
  }

  const { plan, silencePlan, lineCuts } = await planCutFor(media, subtitle, { mode, noiseDb: body.noiseDb, minSilenceMs: body.minSilenceMs, paddingMs: body.paddingMs });
  if (!plan.keeps.length) {
    throw new AppError("ALL_SILENT", mode === "silence" ? "녹음 전체가 무음으로 보여요. 민감도를 ‘조용한 곳’으로 바꿔 보세요." : "빼고 나면 남는 구간이 없어요. 삭제 표시나 민감도를 바꿔 보세요.", { status: 400 });
  }
  if (!plan.cutCount) throw new AppError("NOTHING_TO_CUT", "뺄 무음이 없어요. 최소 무음 길이를 줄이거나 민감도를 바꿔 보세요.", { status: 400 });

  const limits = getCutLimits();
  const target = cutTargetFor(media, subtitle.transcript ? { hasTimestamps: subtitle.transcript.hasTimestamps, isDemo: subtitle.isDemo } : null);
  for (const o of outputs) {
    const block = cutOutputBlockReason(o, target, plan, limits);
    if (block) throw new AppError(block.code, block.message, { status: 400 });
  }
  const jobOutputs = outputs.filter((o): o is "audio" | "video" => o === "audio" || o === "video");
  if (jobOutputs.length && hasActiveJob({ mediaId: media.id, type: "media_cut" })) {
    throw new AppError("CUT_IN_PROGRESS", "이 녹음의 음성·영상을 만드는 중이에요. 끝난 뒤 다시 만들어 주세요.", { status: 409 });
  }

  const withSilence = mode !== "lines";
  const summary = {
    mode,
    noiseDb: withSilence ? body.noiseDb : null,
    minSilenceMs: withSilence ? body.minSilenceMs : null,
    paddingMs: withSilence ? body.paddingMs : null,
    removedMs: plan.removedMs,
    keptMs: plan.keptMs,
    cutCount: plan.cutCount,
    ...(mode !== "silence" ? { cutLines: subtitle.lines.filter((l) => l.cut).length, editVersion: subtitle.row?.version ?? null } : {}),
  };
  const variant = mode;
  const exports: ExportDTO[] = [];

  // 컷 목록: 프레임레이트가 필요하다
  if (outputs.includes("xml") || outputs.includes("edl")) {
    const fr = await resolveMediaFrameRate(media, limits);
    const notes = fr.assumed ? [ASSUMED_FPS_NOTE] : [];
    const source = cutSource(media);
    const sequenceName = `${project.title} · ${mode === "silence" ? "무음 뺌" : "컷 반영"} · ${media.originalName}`;
    const fpsOptions = { frameRate: media.kind === "video" ? formatFps(fr) : null, assumedFrameRate: fr.assumed };
    if (outputs.includes("xml")) {
      const xml = buildFcpXml({ sequenceName, source, frameRate: fr, keeps: plan.keeps, notes });
      exports.push(await saveCutExport({ project, media, format: CUT_OUTPUT_FORMAT.xml, body: Buffer.from(xml, "utf8"), options: { ...summary, ...fpsOptions }, variant }));
    }
    if (outputs.includes("edl")) {
      const edl = buildEdl({ title: sequenceName, source, frameRate: fr, keeps: plan.keeps, notes });
      exports.push(await saveCutExport({ project, media, format: CUT_OUTPUT_FORMAT.edl, body: Buffer.from(edl, "utf8"), options: { ...summary, ...fpsOptions }, variant }));
    }
  }

  // 컷 리스트: 시간 순서의 유지/삭제 구간과 사유
  if (outputs.includes("csv")) {
    const csv = buildCutCsv(labelCutSegments(plan, { silences: silencePlan?.removed ?? [], lineCuts }));
    exports.push(await saveCutExport({ project, media, format: "csv", body: Buffer.from(csv, "utf8"), options: summary, variant }));
  }

  // 자막: 기존 SRT·VTT 변환기로. 컷 반영 자막은 시간을 뺀 뒤 시간축으로 옮기고, 원본 시간 자막은 그대로 둔다
  const wantsSubtitle = outputs.some((o) => o === "srt" || o === "vtt" || o === "srt_source");
  const subtitleT = wantsSubtitle ? linesToTranscript(subtitle, { dropCut: mode !== "silence" }) : null;
  if (subtitleT) {
    const sources = subtitle.sources;
    const demo = subtitle.isDemo;
    if (outputs.includes("srt_source")) {
      const text = renderSrt(subtitleT, { speakers: true });
      exports.push(await saveCutExport({ project, media, format: "srt", body: Buffer.from(text, "utf8"), options: { ...summary, speakers: true, subtitle: "source" }, sources, demo, variant, sourceSubtitle: true }));
    }
    if (outputs.includes("srt") || outputs.includes("vtt")) {
      const moved = remapTranscriptForCut(subtitleT, plan, mode === "silence" ? "무음 뺀 시간" : "컷 반영 시간");
      if (outputs.includes("srt")) {
        const text = renderSrt(moved, { speakers: true });
        exports.push(await saveCutExport({ project, media, format: "srt", body: Buffer.from(text, "utf8"), options: { ...summary, speakers: true, subtitle: "cut" }, sources, demo, variant }));
      }
      if (outputs.includes("vtt")) {
        const text = renderVtt(moved, { speakers: true, projectTitle: project.title, generatedAt: subtitle.generatedAt, timeZone: subtitle.timeZone });
        exports.push(await saveCutExport({ project, media, format: "vtt", body: Buffer.from(text, "utf8"), options: { ...summary, speakers: true, subtitle: "cut" }, sources, demo, variant }));
      }
    }
  }

  let job = null;
  if (jobOutputs.length) {
    const payload: CutJobPayload = {
      variant,
      noiseDb: withSilence ? body.noiseDb : null,
      minSilenceMs: withSilence ? body.minSilenceMs : 0,
      paddingMs: withSilence ? body.paddingMs : 0,
      outputs: jobOutputs,
      keeps: plan.keeps,
      durationMs: plan.durationMs,
      keptMs: plan.keptMs,
      removedMs: plan.removedMs,
      cutCount: plan.cutCount,
    };
    job = enqueueJob({
      type: "media_cut",
      projectId: project.id,
      mediaId: media.id,
      payload: payload as unknown as Record<string, unknown>,
      maxAttempts: 1,
      stage: mode === "silence" ? "무음 뺀 파일을 만들 차례를 기다리는 중이에요" : "컷 반영 파일을 만들 차례를 기다리는 중이에요",
    });
  }

  return {
    exports,
    job: job ? toJobDTO(job) : null,
    plan: { durationMs: plan.durationMs, keptMs: plan.keptMs, removedMs: plan.removedMs, cutCount: plan.cutCount },
  };
}
