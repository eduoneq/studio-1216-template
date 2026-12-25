import "server-only";
import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { redactServerPaths } from "@/lib/server/redact";
import { parseFrameRate } from "@/lib/media/silence/timecode";

/**
 * FFmpeg / FFprobe 래퍼 (오픈소스 FFmpeg 사용).
 * 모든 함수는 AbortSignal 을 받아 작업 취소 시 하위 프로세스를 종료한다.
 *
 * 보안 (SEC-1): 업로드 원본은 신뢰할 수 없는 입력이다. FFmpeg 는 내용을 보고 형식을 고르는데,
 * 재생 목록·매니페스트·연결 목록 디먹서(hls, dash, concat, image2 …)는 파일 안에 적힌 **다른 파일·URL** 을 연다.
 * 그래서 모든 분석·추출에 `-format_whitelist`(허용 디먹서 목록)를 붙이고, 분석 결과의 형식 이름도 다시 확인한다.
 * `-protocol_whitelist file` 도 붙이지만 DASH 는 이를 지키지 않으므로 디먹서 허용 목록이 실제 방어선이다.
 */

/**
 * 업로드 원본(음성·영상)에 허용하는 디먹서 — 모두 입력 파일 하나만 읽는다.
 * 이름이 여럿인 디먹서("mov,mp4,m4a,3gp,3g2,mj2", "matroska,webm")는 그중 하나만 맞으면 허용된다(FFmpeg 규칙).
 * formats.ts 의 모든 업로드 확장자(mp3·m4a·aac·wav·flac·ogg·oga·opus·weba·wma·amr·aiff·aif·mp4·m4v·mov·mkv·webm·avi·wmv·mpeg·mpg·3gp·ts·mts)가
 * 이 목록으로 열린다 (tests/unit/g1-media-formats.test.ts).
 */
export const UPLOAD_DEMUXERS: readonly string[] = [
  "mov",
  "mp4",
  "m4a",
  "3gp",
  "3g2",
  "mj2",
  "mp3",
  "wav",
  "w64",
  "flac",
  "ogg",
  "matroska",
  "webm",
  "aac",
  "asf",
  "avi",
  "mpegts",
  "mpeg",
  "amr",
  "amrnb",
  "amrwb",
  "aiff",
  "caf",
];

/** 생성 결과(이미지) 크기 확인용 단일 이미지 디먹서 — Higgsfield 결과(webp·png·jpg·gif) */
export const IMAGE_DEMUXERS: readonly string[] = ["webp_pipe", "png_pipe", "jpeg_pipe", "gif"];

/** probeMedia 기본 허용 목록: 다른 파일·URL 을 열지 않는 디먹서만 (음성·영상 + 단일 이미지) */
export const SAFE_DEMUXERS: readonly string[] = [...UPLOAD_DEMUXERS, ...IMAGE_DEMUXERS];

/** ffprobe 의 format_name("mov,mp4,m4a,3gp,3g2,mj2" 등)이 허용 목록에 드는지 — 분석 결과의 2차 확인 */
export function isAllowedFormat(formatName: string | null | undefined, allowed: readonly string[] = SAFE_DEMUXERS): boolean {
  if (!formatName) return false;
  const set = new Set(allowed);
  return formatName.split(",").some((n) => set.has(n.trim()));
}

/** FFmpeg 입력 옵션: 허용 디먹서·프로토콜만 (입력 파일 앞에 둔다) */
export function inputGuard(formats: readonly string[]): string[] {
  return ["-protocol_whitelist", "file", "-format_whitelist", formats.join(",")];
}

/**
 * stderr 에서 "허용 목록에 없는 형식" 거절을 찾아 감지된 디먹서 이름을 돌려준다.
 * FFmpeg 6.1+ 는 확장자·MIME 이 m3u8 이 아닌 HLS 재생 목록을 감지하지 않고("Not detecting m3u8/hls …") 다른 디먹서로 열다 실패한다.
 * 그 경우도 HLS 로 알려 버전과 무관하게 같은 사유를 남긴다 — 실패(exit≠0)했을 때만 보므로 허용 디먹서가 읽은 파일에는 영향이 없다.
 */
function rejectedFormat(stderr: string): string | null {
  const m = /\[([^\]\s@]+) @ [^\]]*\] Format not on whitelist/.exec(stderr);
  if (m) return m[1]!;
  if (/Format not on whitelist/.test(stderr)) return "unknown";
  if (/Not detecting m3u8\/hls with non standard extension/.test(stderr)) return "hls";
  return null;
}

/** 감지된 형식·허용 범위는 기술 상세로 — 화면 문구에는 원인과 할 일만 */
function formatDetail(format: string, detail: string | null): string {
  return [
    `감지된 형식: ${format}`,
    "음성·영상 파일(MP3·M4A·WAV·MP4 등)만 처리하고, 재생 목록·매니페스트·연결 목록(HLS·DASH·concat 등)처럼 다른 파일을 가리키는 형식은 열지 않음",
    detail,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * ffprobe 빌드에 따라 재생 목록·매니페스트 디먹서(dash 등)가 아예 없으면 "허용 목록 밖" 대신 그냥 읽기 실패가 된다.
 * 그때도 같은 사유를 남기도록 파일 앞부분(4KB)의 표지만 확인한다 — 파일은 어느 쪽이든 거절된다.
 */
async function sniffPlaylist(absPath: string): Promise<string | null> {
  try {
    const fh = await fsp.open(absPath, "r");
    try {
      const buf = Buffer.alloc(4096);
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      const head = buf.subarray(0, bytesRead).toString("utf8");
      if (/<MPD[\s>]/.test(head)) return "dash";
      if (/^\uFEFF?#EXTM3U/m.test(head)) return "hls";
      if (/^ffconcat version/m.test(head)) return "concat";
      return null;
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

function unsupportedFormatError(format: string, detail: string | null): AppError {
  return new AppError(
    "UNSUPPORTED_FORMAT",
    "지원하지 않는 파일 형식이에요. 재생 목록처럼 다른 파일을 가리키는 파일은 열 수 없어요. 녹음·영상 파일 자체를 올려 주세요.",
    { detail: formatDetail(format, detail) },
  );
}

export interface RunResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

export function runProcess(
  bin: string,
  args: string[],
  opts: { signal?: AbortSignal; onStdout?: (chunk: Buffer) => void; collectStdout?: boolean; timeoutMs?: number } = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      return;
    }
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let err = "";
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
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          child.kill("SIGKILL");
          finish(() => reject(new AppError("FFMPEG_TIMEOUT", "녹음 처리가 너무 오래 걸려 멈췄어요.", { retryable: true, detail: `처리 시간 한도 ${Math.round((opts.timeoutMs ?? 0) / 1000)}초 초과` })));
        }, opts.timeoutMs)
      : undefined;
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (c: Buffer) => {
      if (opts.onStdout) opts.onStdout(c);
      if (opts.collectStdout !== false) out.push(c);
    });
    child.stderr.on("data", (c: Buffer) => {
      err += c.toString("utf8");
      if (err.length > 64_000) err = err.slice(-32_000);
    });
    child.on("error", (e: NodeJS.ErrnoException) => {
      finish(() =>
        reject(
          e.code === "ENOENT"
            ? new AppError(
                "FFMPEG_MISSING",
                "연결 필요: 서버에 녹음 처리 도구가 없어요. 관리자에게 알려 주세요.",
                { detail: `${bin}: ${e.message} · 관리자: FFmpeg 확인 — 로컬은 PATH 의 ffmpeg, Vercel 은 배포에 포함된 ffmpeg-static 바이너리를 사용`, status: 500 },
              )
            : e,
        ),
      );
    });
    child.on("close", (code) => finish(() => resolve({ code: code ?? -1, stdout: Buffer.concat(out), stderr: err })));
  });
}

export interface ProbeResult {
  durationMs: number | null;
  formatName: string | null;
  audio: { codec: string | null; sampleRate: number | null; channels: number | null } | null;
  video: { codec: string | null; width: number | null; height: number | null; frameRate: number | null } | null;
}

interface FfprobeJson {
  format?: { duration?: string; format_name?: string };
  streams?: Array<{
    codec_type?: string;
    codec_name?: string;
    sample_rate?: string;
    channels?: number;
    width?: number;
    height?: number;
    duration?: string;
    avg_frame_rate?: string;
    r_frame_rate?: string;
    disposition?: { attached_pic?: number };
  }>;
}

/**
 * ffprobe 로 형식·길이·스트림 확인.
 * `formats` — 허용 디먹서. 기본값은 SAFE_DEMUXERS(음성·영상 + 단일 이미지, 다른 파일을 열지 않음).
 * 업로드 원본은 UPLOAD_DEMUXERS 로 더 좁혀 부른다(process-job.ts).
 */
export async function probeMedia(absPath: string, signal?: AbortSignal, opts: { formats?: readonly string[] } = {}): Promise<ProbeResult> {
  const { ffprobePath } = getConfig();
  const formats = opts.formats?.length ? opts.formats : SAFE_DEMUXERS;
  const r = await runProcess(ffprobePath, ["-v", "error", ...inputGuard(formats), "-print_format", "json", "-show_format", "-show_streams", absPath], { signal, timeoutMs: 120_000 });
  const stderr = redactServerPaths(r.stderr.trim(), [absPath]);
  if (r.code !== 0) {
    const rejected = rejectedFormat(r.stderr) ?? (await sniffPlaylist(absPath));
    if (rejected) throw unsupportedFormatError(rejected, stderr.slice(0, 1000) || null);
    throw new AppError("MEDIA_UNREADABLE", "녹음을 읽지 못했어요. 파일이 손상됐거나 지원하지 않는 형식이에요.", {
      detail: stderr.slice(0, 1000) || `ffprobe exit ${r.code}`,
    });
  }
  let data: FfprobeJson;
  try {
    data = JSON.parse(r.stdout.toString("utf8")) as FfprobeJson;
  } catch {
    throw new AppError("MEDIA_UNREADABLE", "녹음을 읽지 못했어요. 파일이 손상됐거나 지원하지 않는 형식이에요.", { detail: "ffprobe 분석 결과(JSON) 해석 실패" });
  }
  // 2차 확인: 허용 목록을 우회한 형식이 분석되었다면 거절한다
  const formatName = data.format?.format_name ?? null;
  if (!isAllowedFormat(formatName, formats)) {
    throw unsupportedFormatError(formatName ?? "unknown", stderr.slice(0, 1000) || null);
  }
  const streams = data.streams ?? [];
  const a = streams.find((s) => s.codec_type === "audio");
  // 앨범 아트(attached_pic)는 영상으로 보지 않는다
  const v = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const durSec = Number(data.format?.duration ?? a?.duration ?? v?.duration);
  let durationMs = Number.isFinite(durSec) && durSec > 0 ? Math.round(durSec * 1000) : null;
  // 브라우저 녹음기(MediaRecorder)의 WebM 은 머리에 길이가 없다 — 패킷을 끝까지 읽어 잰다(디코딩 없이 복사만)
  if (durationMs === null && (a || v)) durationMs = await measureDuration(absPath, formats, a ? "a" : "v", signal);
  return {
    durationMs,
    formatName: data.format?.format_name ?? null,
    audio: a ? { codec: a.codec_name ?? null, sampleRate: a.sample_rate ? Number(a.sample_rate) : null, channels: a.channels ?? null } : null,
    video: v ? { codec: v.codec_name ?? null, width: v.width ?? null, height: v.height ?? null, frameRate: streamFrameRate(v.r_frame_rate, v.avg_frame_rate) } : null,
  };
}

/**
 * 영상 프레임레이트(초당 프레임) — 무음 빼기 컷 목록(XML·EDL)용.
 * 기준 프레임레이트(r_frame_rate)가 평균(avg_frame_rate)과 2% 안으로 맞으면 그 값을 쓴다(휴대폰의 가변 프레임 30fps → 30).
 * 아니면 평균을 쓰고, 둘 다 읽을 수 없으면("0/0", 1000fps 같은 시간 단위 값) null.
 */
export function streamFrameRate(rFrameRate: string | null | undefined, avgFrameRate: string | null | undefined): number | null {
  const r = parseFrameRate(rFrameRate);
  const avg = parseFrameRate(avgFrameRate);
  if (r !== null && (avg === null || Math.abs(r - avg) / avg < 0.02)) return r;
  return avg;
}

/**
 * 길이 정보가 없는 파일의 길이(ms) — 스트림을 디코딩하지 않고 복사로 끝까지 읽어 마지막 시각을 잰다.
 * 1시간 음성도 몇 초 안에 끝난다. 읽지 못하면 null.
 */
export async function measureDuration(absPath: string, formats: readonly string[], stream: "a" | "v", signal?: AbortSignal): Promise<number | null> {
  const { ffmpegPath } = getConfig();
  const r = await runProcess(
    ffmpegPath,
    ["-hide_banner", "-nostdin", "-v", "error", ...inputGuard(formats), "-i", absPath, "-map", `0:${stream}:0`, "-c", "copy", "-f", "null", "-progress", "pipe:1", "-nostats", "-"],
    { signal, timeoutMs: 300_000 },
  );
  if (r.code !== 0) return null;
  let us = -1;
  for (const m of r.stdout.toString("utf8").matchAll(/^out_time_us=(\d+)$/gm)) us = Number(m[1]);
  return us > 0 ? Math.round(us / 1000) : null;
}

/**
 * 전사용 오디오 추출: 16kHz mono MP3 (48kbps ≈ 21MB/시간).
 * Whisper 계열 모델의 입력 표준(16kHz)에 맞추고 STT API 업로드 크기를 줄인다.
 */
export async function extractAudio(
  inputAbs: string,
  outputAbs: string,
  opts: { durationMs?: number | null; signal?: AbortSignal; onProgress?: (ratio: number) => void } = {},
): Promise<void> {
  const { ffmpegPath } = getConfig();
  const tmp = `${outputAbs}.part.mp3`;
  let buf = "";
  const r = await runProcess(
    ffmpegPath,
    ["-hide_banner", "-nostdin", "-y", ...inputGuard(UPLOAD_DEMUXERS), "-i", inputAbs, "-vn", "-sn", "-dn", "-ac", "1", "-ar", "16000", "-c:a", "libmp3lame", "-b:a", "48k", "-progress", "pipe:1", "-nostats", tmp],
    {
      signal: opts.signal,
      collectStdout: false,
      onStdout: (chunk) => {
        if (!opts.onProgress || !opts.durationMs) return;
        buf += chunk.toString("utf8");
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          const m = /^out_time_(?:us|ms)=(\d+)/.exec(line.trim());
          if (m) opts.onProgress(Math.min(1, Number(m[1]) / 1000 / opts.durationMs));
        }
      },
    },
  );
  if (r.code !== 0) {
    await fsp.rm(tmp, { force: true });
    const detail = redactServerPaths(r.stderr.trim(), [inputAbs, tmp, outputAbs]).split("\n").slice(-6).join("\n").slice(0, 1500);
    const rejected = rejectedFormat(r.stderr);
    if (rejected) {
      throw new AppError("AUDIO_EXTRACT_FAILED", "소리를 꺼내지 못했어요. 지원하지 않는 파일 형식이에요.", { detail: formatDetail(rejected, detail) });
    }
    throw new AppError("AUDIO_EXTRACT_FAILED", "소리를 꺼내지 못했어요. 파일이 손상됐거나 지원하지 않는 소리 형식이에요.", { detail });
  }
  await fsp.rename(tmp, outputAbs);
}

/**
 * 파형 피크 계산 (wavesurfer.js 에 전달). 8kHz PCM 을 읽어 구간별 최대 진폭(0..1)을 구한다.
 * 긴 녹음도 브라우저에서 전체 디코딩 없이 파형을 그릴 수 있게 한다.
 */
export async function computePeaks(
  audioAbs: string,
  durationMs: number,
  opts: { signal?: AbortSignal; perSecond?: number; maxPeaks?: number } = {},
): Promise<{ peaks: number[]; durationMs: number }> {
  const { ffmpegPath } = getConfig();
  const sampleRate = 8000;
  const targetPeaks = Math.max(200, Math.min(opts.maxPeaks ?? 12_000, Math.round((durationMs / 1000) * (opts.perSecond ?? 25))));
  const totalSamples = Math.max(1, Math.round((durationMs / 1000) * sampleRate));
  const bucket = Math.max(1, Math.floor(totalSamples / targetPeaks));
  const peaks: number[] = [];
  let current = 0;
  let count = 0;
  let leftover: Buffer | null = null;

  // 입력은 extractAudio 가 만든 MP3 — 형식을 고정해 분석(형식 추측)을 건너뛴다
  const r = await runProcess(ffmpegPath, ["-hide_banner", "-nostdin", ...inputGuard(["mp3"]), "-f", "mp3", "-i", audioAbs, "-ac", "1", "-ar", String(sampleRate), "-f", "s16le", "pipe:1"], {
    signal: opts.signal,
    collectStdout: false,
    onStdout: (chunk) => {
      let data = chunk;
      if (leftover) {
        data = Buffer.concat([leftover, chunk]);
        leftover = null;
      }
      const usable = data.length - (data.length % 2);
      if (usable < data.length) leftover = data.subarray(usable);
      for (let i = 0; i < usable; i += 2) {
        const v = Math.abs(data.readInt16LE(i)) / 32768;
        if (v > current) current = v;
        count += 1;
        if (count >= bucket) {
          peaks.push(Math.round(current * 1000) / 1000);
          current = 0;
          count = 0;
        }
      }
    },
  });
  if (r.code !== 0) {
    throw new AppError("PEAKS_FAILED", "파형을 그리지 못했어요.", { detail: redactServerPaths(r.stderr, [audioAbs]).slice(-800) });
  }
  if (count > 0) peaks.push(Math.round(current * 1000) / 1000);
  return { peaks, durationMs };
}

export async function ffmpegVersion(): Promise<string | null> {
  try {
    const r = await runProcess(getConfig().ffmpegPath, ["-version"], { timeoutMs: 10_000 });
    if (r.code !== 0) return null;
    return r.stdout.toString("utf8").split("\n")[0]?.replace(/^ffmpeg version\s*/, "").split(" ")[0] ?? null;
  } catch {
    return null;
  }
}
