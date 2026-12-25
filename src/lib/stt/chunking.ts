import "server-only";
import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { redactServerPaths } from "@/lib/server/redact";
import { inputGuard, runProcess } from "@/lib/media/ffmpeg";

/**
 * 긴 녹음 분할 (S12-F02).
 * STT API 의 업로드 한도(OpenAI 25MB)·요청 시간 한도를 피하려고 ~STT_CHUNK_SECONDS 단위로 자르되,
 * 말이 끊기지 않도록 경계 ±20% 범위 안의 무음 구간 한가운데에서 자른다(없으면 그 지점에서 자른다).
 */

export interface Silence {
  startMs: number;
  endMs: number;
}

export interface ChunkPlan {
  index: number;
  startMs: number;
  endMs: number;
  /** 어떻게 끝을 정했는지: 무음 한가운데 / 강제 절단 / 파일 끝 */
  cut: "silence" | "hard" | "end";
}

/** ffmpeg silencedetect 출력을 줄 단위로 해석하는 상태 기계 */
export function createSilenceParser() {
  const silences: Silence[] = [];
  let open: number | null = null;
  return {
    push(line: string): void {
      const s = /silence_start:\s*(-?\d+(?:\.\d+)?)/.exec(line);
      if (s) {
        open = Math.max(0, Math.round(Number(s[1]) * 1000));
        return;
      }
      const e = /silence_end:\s*(\d+(?:\.\d+)?)/.exec(line);
      if (e && open !== null) {
        const end = Math.round(Number(e[1]) * 1000);
        if (end > open) silences.push({ startMs: open, endMs: end });
        open = null;
      }
    },
    /** 파일 끝까지 이어진 무음은 durationMs 로 닫는다 */
    finish(durationMs?: number | null): Silence[] {
      if (open !== null && durationMs && durationMs > open) silences.push({ startMs: open, endMs: durationMs });
      open = null;
      return silences;
    },
  };
}

/** ffmpeg silencedetect 출력(stderr) 전체 해석 */
export function parseSilenceDetect(stderr: string, durationMs?: number | null): Silence[] {
  const parser = createSilenceParser();
  for (const line of stderr.split(/\r?\n/)) parser.push(line);
  return parser.finish(durationMs);
}

/**
 * 분할 계획. 남은 길이가 chunkMs×(1+windowRatio) 이하이면 마지막 구간으로 묶어 아주 짧은 꼬리 구간을 만들지 않는다.
 * 경계 후보: 목표 지점(cursor+chunkMs) ±windowRatio×chunkMs 안에 한가운데가 있는 무음.
 * 점수 = |무음 중앙 − 목표| − 2×min(무음 길이, 1.5초) — 목표에 가깝고 긴 무음을 고른다.
 */
export function planChunks(durationMs: number, chunkMs: number, silences: Silence[], opts: { windowRatio?: number } = {}): ChunkPlan[] {
  const ratio = opts.windowRatio ?? 0.2;
  if (!Number.isFinite(durationMs) || durationMs <= 0) return [];
  if (!Number.isFinite(chunkMs) || chunkMs <= 0 || durationMs <= chunkMs * (1 + ratio)) {
    return [{ index: 0, startMs: 0, endMs: Math.round(durationMs), cut: "end" }];
  }
  const sorted = [...silences].filter((s) => s.endMs > s.startMs).sort((a, b) => a.startMs - b.startMs);
  const plan: ChunkPlan[] = [];
  let cursor = 0;
  while (durationMs - cursor > chunkMs * (1 + ratio)) {
    const target = cursor + chunkMs;
    const lo = target - chunkMs * ratio;
    const hi = target + chunkMs * ratio;
    let best: { mid: number; score: number } | null = null;
    for (const s of sorted) {
      const mid = (s.startMs + s.endMs) / 2;
      if (mid < lo) continue;
      if (mid > hi) break;
      if (mid <= cursor) continue;
      const score = Math.abs(mid - target) - 2 * Math.min(s.endMs - s.startMs, 1_500);
      if (!best || score < best.score) best = { mid, score };
    }
    const cutAt = Math.round(best ? best.mid : target);
    plan.push({ index: plan.length, startMs: Math.round(cursor), endMs: cutAt, cut: best ? "silence" : "hard" });
    cursor = cutAt;
  }
  plan.push({ index: plan.length, startMs: Math.round(cursor), endMs: Math.round(durationMs), cut: "end" });
  return plan;
}

/**
 * 파일 전체의 무음 구간 검출 (ffmpeg silencedetect). stderr 를 줄 단위로 바로 해석해
 * 긴 녹음에서도 출력이 잘리지 않게 한다.
 */
export function detectSilences(
  audioAbs: string,
  opts: { signal?: AbortSignal; durationMs?: number | null; noiseDb?: number; minSilenceSec?: number; timeoutMs?: number } = {},
): Promise<Silence[]> {
  const { ffmpegPath } = getConfig();
  const noise = opts.noiseDb ?? -35;
  const d = opts.minSilenceSec ?? 0.35;
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      return;
    }
    // 입력은 항상 미디어 분석 단계가 만든 audio.mp3 — 디먹서를 mp3 로 고정한다 (업로드 원본을 다시 열지 않음)
    const args = ["-hide_banner", "-nostdin", "-nostats", ...inputGuard(["mp3"]), "-f", "mp3", "-i", audioAbs, "-vn", "-af", `silencedetect=noise=${noise}dB:d=${d}`, "-f", "null", "-"];
    const child = spawn(ffmpegPath, args, {
      stdio: ["ignore", "ignore", "pipe"],
    });
    const parser = createSilenceParser();
    let partial = "";
    let tail = "";
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () => {
      child.kill("SIGKILL");
      finish(() => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => reject(new AppError("SILENCE_DETECT_TIMEOUT", "긴 녹음을 나눌 곳을 찾는 데 너무 오래 걸렸어요.", { retryable: true, detail: "무음 구간 검출 시간 한도 초과" })));
    }, opts.timeoutMs ?? 10 * 60_000);
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    child.stderr.on("data", (c: Buffer) => {
      const text = partial + c.toString("utf8");
      const lines = text.split(/\r?\n/);
      partial = lines.pop() ?? "";
      for (const l of lines) parser.push(l);
      tail = (tail + c.toString("utf8")).slice(-2_000);
    });
    child.on("error", (e: NodeJS.ErrnoException) => {
      finish(() =>
        reject(
          e.code === "ENOENT"
            ? new AppError("FFMPEG_MISSING", "연결 필요: 서버에 녹음 처리 도구가 없어요. 관리자에게 알려 주세요.", { detail: `${ffmpegPath}: ${e.message} · 관리자: FFmpeg 설치 확인`, status: 500 })
            : e,
        ),
      );
    });
    child.on("close", (code) => {
      if (partial) parser.push(partial);
      if (code !== 0) {
        // 기술 상세에 서버 절대 경로를 남기지 않는다 (ffmpeg.ts 의 다른 래퍼와 같게)
        const detail = redactServerPaths(tail.trim(), [audioAbs]).slice(-800);
        finish(() => reject(new AppError("SILENCE_DETECT_FAILED", "긴 녹음을 나눌 곳을 찾지 못했어요.", { detail: ["무음 구간 검출 실패", detail].filter(Boolean).join("\n") })));
        return;
      }
      finish(() => resolve(parser.finish(opts.durationMs)));
    });
  });
}

/** 구간 추출: 16kHz mono MP3 로 다시 인코딩(정확한 시작 시각) */
export async function extractChunk(audioAbs: string, outAbs: string, startMs: number, durationMs: number, signal?: AbortSignal): Promise<void> {
  const { ffmpegPath } = getConfig();
  const r = await runProcess(
    ffmpegPath,
    [
      "-hide_banner",
      "-nostdin",
      "-y",
      "-ss",
      (startMs / 1000).toFixed(3),
      ...inputGuard(["mp3"]),
      "-f",
      "mp3",
      "-i",
      audioAbs,
      "-t",
      (durationMs / 1000).toFixed(3),
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "48k",
      outAbs,
    ],
    { signal, collectStdout: false, timeoutMs: 10 * 60_000 },
  );
  if (r.code !== 0) {
    await fsp.rm(outAbs, { force: true });
    const detail = redactServerPaths(r.stderr.trim(), [audioAbs, outAbs]).split("\n").slice(-6).join("\n").slice(0, 1500);
    throw new AppError("CHUNK_EXTRACT_FAILED", "받아쓸 녹음 조각을 만들지 못했어요.", { detail });
  }
}
