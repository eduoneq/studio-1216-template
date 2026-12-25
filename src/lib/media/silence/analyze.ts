import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mediaFiles, type MediaRow } from "@/lib/db/schema";
import { requireMedia } from "@/lib/media/repo";
import { AppError, describeError } from "@/lib/server/errors";
import { localFile } from "@/lib/server/storage";
import { detectSilences } from "@/lib/stt/chunking";
import { DETECT_MIN_SILENCE_SEC, type NoiseDb, type SilenceAnalysis, type SilenceCache } from "./options";
import { normalizeSilences } from "./plan";

/**
 * 무음 구간 분석 — 받아쓰기용 음성(audio.mp3, 16kHz mono)을 ffmpeg silencedetect 로 읽는다(원본을 다시 열지 않는다).
 * 민감도(dB)별 결과를 media_files.silence_cache 에 저장해 같은 민감도는 다시 분석하지 않는다.
 */

const DETECT_MIN_MS = Math.round(DETECT_MIN_SILENCE_SEC * 1000);

/** 분석할 수 있는 녹음인지 — 준비가 끝나(ready) 받아쓰기용 음성이 있어야 한다 */
export function requireCuttableMedia(id: string): MediaRow & { audioPath: string; durationMs: number } {
  const media = requireMedia(id);
  if (media.status !== "ready" || !media.audioPath || !media.durationMs) {
    throw new AppError("MEDIA_NOT_READY", "녹음 준비가 아직 끝나지 않았어요. 녹음 준비가 끝나면 무음을 찾을 수 있어요.", { status: 400 });
  }
  return media as MediaRow & { audioPath: string; durationMs: number };
}

function readCache(mediaId: string): SilenceCache {
  const row = getDb().select({ cache: mediaFiles.silenceCache }).from(mediaFiles).where(eq(mediaFiles.id, mediaId)).get();
  const cache = row?.cache;
  return cache && typeof cache === "object" && !Array.isArray(cache) ? cache : {};
}

/** 분석 결과 저장 — 녹음의 수정 시각(updatedAt)은 바꾸지 않는다(녹음 목록 순서·상태와 무관한 보조 정보) */
function writeCache(mediaId: string, cache: SilenceCache): void {
  getDb().update(mediaFiles).set({ silenceCache: cache }).where(eq(mediaFiles.id, mediaId)).run();
}

export async function analyzeSilences(mediaId: string, noiseDb: NoiseDb, opts: { signal?: AbortSignal } = {}): Promise<SilenceAnalysis> {
  const media = requireCuttableMedia(mediaId);
  const key = String(noiseDb);
  const hit = readCache(media.id)[key];
  if (hit && hit.minDetectMs === DETECT_MIN_MS && Array.isArray(hit.silences)) {
    return { mediaId: media.id, noiseDb, durationMs: media.durationMs, silences: normalizeSilences(media.durationMs, hit.silences), analyzedAt: hit.analyzedAt, cached: true };
  }

  let silences;
  try {
    const audioAbs = await localFile(media.audioPath);
    silences = await detectSilences(audioAbs, { durationMs: media.durationMs, noiseDb, minSilenceSec: DETECT_MIN_SILENCE_SEC, signal: opts.signal, timeoutMs: 240_000 });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    const d = describeError(err);
    if (d.code === "FFMPEG_MISSING" || d.code === "FILE_MISSING") throw err;
    if (d.code === "SILENCE_DETECT_TIMEOUT") {
      throw new AppError("SILENCE_ANALYZE_TIMEOUT", "무음을 찾는 데 너무 오래 걸려 멈췄어요. 잠시 뒤 다시 시도해 주세요.", { status: 503, detail: d.detail });
    }
    throw new AppError("SILENCE_ANALYZE_FAILED", "무음을 찾지 못했어요. 녹음 탭에서 녹음을 다시 준비한 뒤 시도해 주세요.", { status: 500, detail: d.detail });
  }

  const clean = normalizeSilences(media.durationMs, silences);
  const analyzedAt = Date.now();
  // 다른 민감도 결과는 그대로 두고 이 민감도만 바꾼다
  writeCache(media.id, { ...readCache(media.id), [key]: { silences: clean, analyzedAt, minDetectMs: DETECT_MIN_MS } });
  return { mediaId: media.id, noiseDb, durationMs: media.durationMs, silences: clean, analyzedAt, cached: false };
}
