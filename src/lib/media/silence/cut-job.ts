import "server-only";
import fsp from "node:fs/promises";
import type { JobHandler } from "@/lib/jobs/types";
import { getMedia } from "@/lib/media/repo";
import { UPLOAD_DEMUXERS } from "@/lib/media/ffmpeg";
import { requireProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { blobEnabled, ensureDirFor, localFile, resolveDataPath, tmpDir } from "@/lib/server/storage";
import { runCutEncode, type SecRange } from "./ffmpeg-cut";
import { getCutLimits } from "./limits";
import { XML_FALLBACK_HINT, audioUsesTranscriptionCopy, cutOutputBlockReason, isCutMode, isNoiseDb, type CutJobPayload, type CutVariant } from "./options";
import { cutTargetFor, resolveMediaFrameRate } from "./service";
import { cutExportPath, formatsMadeByJob, saveCutExport } from "./store";
import { frameClips, timelineFrames } from "./timecode";
import type { TimeRange } from "./plan";

/**
 * 작업 media_cut — 무음 뺀 · 컷 반영 · 숏폼 후보 음성(M4A)·영상(MP4)을 만든다 (payload.variant).
 *  - 음성: AAC 128k, 원본 채널 그대로, 원본에서. 서버리스에서 원본이 한도보다 크면 받아쓰기용 음성(16kHz mono)으로 만들고 '받아쓰기용 음질'로 표시
 *  - 영상: H.264(libx264 veryfast CRF 20, yuv420p) + AAC 160k, +faststart. 구간은 프레임 경계에 맞춘다(컷 목록과 같은 길이)
 *  - 서버리스: 영상은 예상 시간이 예산을 넘으면 시작하지 않고, 만드는 중에도 넘을 것 같으면 멈추고 사유와 함께 실패(재시도 없음)
 *  - 취소 신호로 ffmpeg 를 바로 멈춘다
 */

function payloadOf(raw: Record<string, unknown>): CutJobPayload & { variant: CutVariant } {
  const p = raw as Partial<CutJobPayload>;
  const variant: CutVariant = p.variant === "clip" ? "clip" : isCutMode(p.variant) ? p.variant : "silence";
  const keeps = Array.isArray(p.keeps) ? p.keeps.filter((k): k is TimeRange => Number.isFinite(k?.startMs) && Number.isFinite(k?.endMs) && k.endMs > k.startMs) : [];
  const outputs = Array.isArray(p.outputs) ? p.outputs.filter((o): o is "audio" | "video" => o === "audio" || o === "video") : [];
  // 무음을 뺄 때만 민감도가 있다 (줄 삭제만·숏폼 후보는 없음)
  const needsNoise = variant === "silence" || variant === "both";
  const clip = variant === "clip" && p.clip && typeof p.clip.title === "string" ? { highlightId: String(p.clip.highlightId ?? ""), title: p.clip.title, index: Number(p.clip.index) || 1 } : null;
  if (!keeps.length || !outputs.length || (needsNoise && !isNoiseDb(p.noiseDb)) || (variant === "clip" && !clip)) {
    throw new AppError("CUT_BAD_PAYLOAD", "파일 만들기 설정을 읽지 못했어요. 다시 만들어 주세요.");
  }
  return {
    variant,
    clip,
    noiseDb: isNoiseDb(p.noiseDb) ? p.noiseDb : null,
    minSilenceMs: Number(p.minSilenceMs) || 0,
    paddingMs: Number(p.paddingMs) || 0,
    outputs,
    keeps,
    durationMs: Number(p.durationMs) || 0,
    keptMs: Number(p.keptMs) || 0,
    removedMs: Number(p.removedMs) || 0,
    cutCount: Number(p.cutCount) || 0,
  };
}

export const cutHandler: JobHandler = {
  type: "media_cut",
  concurrency: 1,
  defaultMaxAttempts: 1,
  async run(ctx) {
    const startedAt = Date.now();
    const media = getMedia(ctx.job.mediaId ?? "");
    if (!media) throw new AppError("NOT_FOUND", "녹음이 삭제됐어요.");
    const project = requireProject(media.projectId);
    const payload = payloadOf(ctx.job.payload);
    const variant = payload.variant;
    // 단계 문구의 이름: 무음 뺀 · 컷 반영 · 숏폼
    const noun = variant === "silence" ? "무음 뺀" : variant === "clip" ? "숏폼" : "컷 반영";
    const limits = getCutLimits();
    // 서버리스에서 함수 시간이 끝나 끊긴 작업은 다시 집혀도 한 번만 더 시도한다 (무한 재시도 금지)
    if (limits.serverless && ctx.job.attempts > 2) {
      throw new AppError("CUT_INTERRUPTED", `서버 처리 시간이 끝나 ${noun} 파일을 다 만들지 못했어요. ${XML_FALLBACK_HINT}.`, { detail: `시도 ${ctx.job.attempts}회` });
    }
    const made = formatsMadeByJob(project.id, ctx.job.id);
    const todo = payload.outputs.filter((o) => !made.has(o === "audio" ? "m4a" : "mp4"));
    const summary = {
      ...(variant === "clip" ? {} : { mode: variant }),
      ...(payload.clip ? { highlightId: payload.clip.highlightId, clipTitle: payload.clip.title, startMs: payload.keeps[0]!.startMs, endMs: payload.keeps.at(-1)!.endMs } : {}),
      noiseDb: payload.noiseDb,
      minSilenceMs: payload.minSilenceMs,
      paddingMs: payload.paddingMs,
      removedMs: payload.removedMs,
      keptMs: payload.keptMs,
      cutCount: payload.cutCount,
      jobId: ctx.job.id,
    };
    // 진행률: 음성은 가볍다 — 영상과 같이 만들면 앞 15%
    const weights = todo.length === 2 ? { audio: [0, 0.15], video: [0.15, 1] } : { audio: [0, 1], video: [0, 1] };
    const created: string[] = [];
    const downloads = new Set<string>();

    async function sourceFile(rel: string): Promise<string> {
      const had = await fsp.access(resolveDataPath(rel)).then(() => true, () => false);
      const abs = await localFile(rel);
      if (!had && blobEnabled()) downloads.add(abs);
      return abs;
    }

    try {
      for (const output of todo) {
        const [from, to] = weights[output] as [number, number];
        const progress = (r: number, stage: string) => ctx.progress(from + (to - from) * r, stage);

        if (output === "audio") {
          const lowQuality = !media.storagePath || audioUsesTranscriptionCopy(media, limits);
          progress(0.02, lowQuality ? "받아쓰기용 음성을 준비하는 중이에요" : "원본을 준비하는 중이에요");
          const rel0 = lowQuality ? media.audioPath : media.storagePath;
          if (!rel0) throw new AppError("NO_FILE", "녹음 파일이 없어 음성을 만들 수 없어요. 녹음을 다시 올려 주세요.");
          const inputAbs = await sourceFile(rel0);
          const { id, rel } = cutExportPath(project.id, "m4a");
          const outAbs = await ensureDirFor(rel);
          const ranges: SecRange[] = payload.keeps.map((k) => ({ start: k.startMs / 1000, end: k.endMs / 1000 }));
          await runCutEncode({
            inputAbs,
            inputIsTranscriptionAudio: lowQuality,
            uploadDemuxers: UPLOAD_DEMUXERS,
            outputAbs: outAbs,
            kind: "audio",
            audioRanges: ranges,
            expectedSec: payload.keptMs / 1000,
            // 받아쓰기용 음성(16kHz mono)은 AAC 64k 로 충분하다(그 이상은 인코더가 받지 않는다)
            audioBitrate: lowQuality ? "64k" : "128k",
            signal: ctx.signal,
            onProgress: (r) => progress(0.05 + r * 0.9, `${noun} 음성을 만드는 중이에요 (${Math.round(r * 100)}%)`),
            deadline: limits.videoMaxSeconds !== null ? { startedAt, budgetSec: limits.videoMaxSeconds } : null,
            workDir: tmpDir(),
          });
          progress(0.97, `${noun} 음성을 저장하는 중이에요`);
          const exp = await saveCutExport({ project, media, format: "m4a", fromFile: outAbs, id, options: summary, lowQuality, variant, clip: payload.clip });
          created.push(exp.id);
          continue;
        }

        // 영상
        if (!media.storagePath) throw new AppError("NO_FILE", "원본 영상 파일이 없어 영상을 만들 수 없어요.");
        const block = cutOutputBlockReason("video", cutTargetFor(media, null), { keptMs: payload.keptMs }, limits);
        if (block) throw new AppError(block.code, block.message);
        progress(0.01, "원본 영상을 준비하는 중이에요");
        const inputAbs = await sourceFile(media.storagePath);
        const fr = await resolveMediaFrameRate(media, limits, { localOriginal: inputAbs, signal: ctx.signal });
        const clips = frameClips(payload.keeps, fr, payload.durationMs || media.durationMs || 0);
        if (!clips.length) throw new AppError("CUT_EMPTY", "남길 구간이 없어 영상을 만들 수 없어요.");
        // 영상은 프레임 경계로 자른다: 반 프레임 앞당긴 창으로 in..out-1 프레임만 고른다. 소리는 같은 시각(in/fps ~ out/fps)
        const videoRanges = clips.map((c) => ({ start: Math.max(0, (c.srcIn - 0.5) / fr.fps), end: (c.srcOut - 0.5) / fr.fps }));
        const audioRanges = clips.map((c) => ({ start: c.srcIn / fr.fps, end: c.srcOut / fr.fps }));
        const { id, rel } = cutExportPath(project.id, "mp4");
        const outAbs = await ensureDirFor(rel);
        await runCutEncode({
          inputAbs,
          inputIsTranscriptionAudio: false,
          uploadDemuxers: UPLOAD_DEMUXERS,
          outputAbs: outAbs,
          kind: "video",
          audioRanges,
          videoRanges,
          expectedSec: timelineFrames(clips) / fr.fps,
          audioBitrate: "160k",
          signal: ctx.signal,
          onProgress: (r) => progress(0.03 + r * 0.92, `${noun} 영상을 만드는 중이에요 (${Math.round(r * 100)}%)`),
          deadline: limits.videoMaxSeconds !== null ? { startedAt, budgetSec: limits.videoMaxSeconds } : null,
          workDir: tmpDir(),
        });
        progress(0.97, `${noun} 영상을 저장하는 중이에요`);
        const exp = await saveCutExport({ project, media, format: "mp4", fromFile: outAbs, id, options: { ...summary, assumedFrameRate: fr.assumed }, variant, clip: payload.clip });
        created.push(exp.id);
      }
    } finally {
      // 서버리스: 함수 임시 공간에 받은 원본은 지운다 (Blob 에 그대로 있다)
      for (const abs of downloads) await fsp.rm(abs, { force: true });
    }

    logEvent({
      projectId: project.id,
      mediaId: media.id,
      type: "cut.completed",
      level: "success",
      message: `${media.originalName}: ${noun} ${payload.outputs.map((o) => (o === "audio" ? "음성" : "영상")).join("·")} 파일을 만들었어요`,
    });
    return { exportIds: created };
  },
  onFail(job, error) {
    logEvent({ projectId: job.projectId, mediaId: job.mediaId, type: "cut.failed", level: "error", message: `음성·영상 파일을 만들지 못했어요 — ${error.message}` });
  },
};
