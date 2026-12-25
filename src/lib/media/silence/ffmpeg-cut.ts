import "server-only";
import fsp from "node:fs/promises";
import path from "node:path";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { redactServerPaths } from "@/lib/server/redact";
import { inputGuard, runProcess } from "@/lib/media/ffmpeg";
import { XML_FALLBACK_HINT, videoTimeLimitMessage } from "./options";

/**
 * 무음 뺀 음성(M4A)·영상(MP4) 만들기 — ffmpeg 한 번 실행으로 남길 구간을 잘라 이어 붙인다.
 *
 * 필터 그래프(-filter_complex_script 파일):
 *   [0:V:0]trim=…,setpts=PTS-STARTPTS[v0]; [0:a:0]atrim=…,asetpts=PTS-STARTPTS[a0]; … [v0][a0][v1][a1]…concat=n=N:v=1:a=1
 * 구간마다 시각(타임스탬프)으로 자르므로 가변 프레임(VFR) 영상에서도 소리·화면이 어긋나지 않는다.
 * 입력은 업로드 원본이면 업로드 디먹서 허용 목록(UPLOAD_DEMUXERS), 받아쓰기용 음성이면 mp3 로만 연다(SEC-1).
 */

export interface SecRange {
  start: number;
  end: number;
}

function sec(n: number): string {
  return Math.max(0, n).toFixed(6);
}

/** 필터 스크립트 — video 가 있으면 영상+음성, 없으면 음성만 */
export function buildCutFilterScript(input: { audio: readonly SecRange[]; video?: readonly SecRange[] | null }): string {
  const parts: string[] = [];
  const n = input.audio.length;
  if (!n) throw new AppError("CUT_EMPTY", "남길 구간이 없어 파일을 만들 수 없어요.");
  const withVideo = Boolean(input.video);
  if (withVideo && input.video!.length !== n) throw new AppError("CUT_PLAN_MISMATCH", "영상과 소리의 구간 수가 맞지 않아요.");
  const pads: string[] = [];
  for (let i = 0; i < n; i += 1) {
    if (withVideo) {
      const v = input.video![i]!;
      parts.push(`[0:V:0]trim=start=${sec(v.start)}:end=${sec(v.end)},setpts=PTS-STARTPTS[v${i}]`);
      pads.push(`[v${i}]`);
    }
    const a = input.audio[i]!;
    parts.push(`[0:a:0]atrim=start=${sec(a.start)}:end=${sec(a.end)},asetpts=PTS-STARTPTS[a${i}]`);
    pads.push(`[a${i}]`);
  }
  if (withVideo) {
    parts.push(`${pads.join("")}concat=n=${n}:v=1:a=1[cv][outa]`);
    // yuv420p 는 짝수 크기만 — 홀수 크기 원본만 한 화소 줄인다(짝수면 그대로)
    parts.push(`[cv]scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p[outv]`);
  } else {
    parts.push(`${pads.join("")}concat=n=${n}:v=0:a=1[outa]`);
  }
  return `${parts.join(";\n")}\n`;
}

export interface CutEncodeInput {
  inputAbs: string;
  /** 입력이 받아쓰기용 음성(mp3)인지 — 그때는 mp3 디먹서로만 연다 */
  inputIsTranscriptionAudio: boolean;
  /** 업로드 원본 디먹서 허용 목록 */
  uploadDemuxers: readonly string[];
  outputAbs: string;
  kind: "audio" | "video";
  audioRanges: readonly SecRange[];
  /** kind=video 일 때 영상 구간 (프레임 경계에 맞춘 값) */
  videoRanges?: readonly SecRange[];
  /** 만들어질 길이(초) — 진행률·예상 시간 */
  expectedSec: number;
  /** 음성 비트레이트 (예: 128k) */
  audioBitrate: string;
  signal?: AbortSignal;
  onProgress?: (ratio: number) => void;
  /** 시간 예산: 작업 시작 시각부터 budgetSec 안에 끝나지 않을 것 같으면 멈추고 CUT_TIME_LIMIT */
  deadline?: { startedAt: number; budgetSec: number } | null;
  /** 임시 파일(필터 스크립트) 폴더 */
  workDir: string;
}

/** 진행 줄 해석: out_time_us(만든 길이) */
export function parseProgressBlock(text: string): { outSec: number | null; end: boolean } {
  let outSec: number | null = null;
  for (const m of text.matchAll(/^out_time_(?:us|ms)=(\d+)$/gm)) outSec = Number(m[1]) / 1_000_000;
  return { outSec, end: /^progress=end$/m.test(text) };
}

/**
 * 시간 예산 판단 — 인코딩 시작 뒤 8초가 지나 속도를 잴 수 있으면, (지금까지 걸린 시간 + 남은 길이/속도)가 예산을 넘는지 본다.
 * 예산 자체를 넘으면 바로 멈춘다.
 */
export function overBudget(input: { now: number; startedAt: number; encodeStartedAt: number; outSec: number; expectedSec: number; budgetSec: number }): boolean {
  const elapsed = (input.now - input.startedAt) / 1000;
  if (elapsed > input.budgetSec) return true;
  const encodeWall = (input.now - input.encodeStartedAt) / 1000;
  if (encodeWall < 8 || input.outSec <= 0) return false;
  const speed = input.outSec / encodeWall;
  const remaining = Math.max(0, input.expectedSec - input.outSec) / speed;
  return elapsed + remaining > input.budgetSec;
}

export async function runCutEncode(input: CutEncodeInput): Promise<void> {
  const { ffmpegPath } = getConfig();
  const script = path.join(input.workDir, `cut-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`);
  await fsp.mkdir(input.workDir, { recursive: true });
  await fsp.writeFile(script, buildCutFilterScript({ audio: input.audioRanges, video: input.kind === "video" ? (input.videoRanges ?? null) : null }));
  const tmpOut = `${input.outputAbs}.part`;

  const own = new AbortController();
  let timeLimited = false;
  const onAbort = () => own.abort();
  input.signal?.addEventListener("abort", onAbort, { once: true });
  if (input.signal?.aborted) own.abort();

  const inputArgs = input.inputIsTranscriptionAudio ? [...inputGuard(["mp3"]), "-f", "mp3", "-i", input.inputAbs] : [...inputGuard(input.uploadDemuxers), "-i", input.inputAbs];
  const outputArgs =
    input.kind === "video"
      ? ["-map", "[outv]", "-map", "[outa]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", input.audioBitrate]
      : ["-map", "[outa]", "-vn", "-c:a", "aac", "-b:a", input.audioBitrate];
  const args = [
    "-hide_banner",
    "-nostdin",
    "-y",
    ...inputArgs,
    "-filter_complex_script",
    script,
    ...outputArgs,
    "-sn",
    "-dn",
    "-map_metadata",
    "-1",
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
    "-progress",
    "pipe:1",
    "-nostats",
    tmpOut,
  ];

  const encodeStartedAt = Date.now();
  let buf = "";
  try {
    const r = await runProcess(ffmpegPath, args, {
      signal: own.signal,
      collectStdout: false,
      onStdout: (chunk) => {
        buf += chunk.toString("utf8");
        const idx = buf.lastIndexOf("progress=");
        if (idx < 0) return;
        const lineEnd = buf.indexOf("\n", idx);
        if (lineEnd < 0) return;
        const block = buf.slice(0, lineEnd + 1);
        buf = buf.slice(lineEnd + 1);
        const { outSec } = parseProgressBlock(block);
        if (outSec === null) return;
        if (input.expectedSec > 0) input.onProgress?.(Math.min(1, outSec / input.expectedSec));
        if (input.deadline && !timeLimited) {
          if (overBudget({ now: Date.now(), startedAt: input.deadline.startedAt, encodeStartedAt, outSec, expectedSec: input.expectedSec, budgetSec: input.deadline.budgetSec })) {
            timeLimited = true;
            own.abort();
          }
        }
      },
    });
    if (r.code !== 0) {
      const detail = redactServerPaths(r.stderr.trim(), [input.inputAbs, tmpOut, input.outputAbs, script]).split("\n").slice(-8).join("\n").slice(0, 1500);
      throw new AppError("CUT_ENCODE_FAILED", input.kind === "video" ? "무음 뺀 영상을 만들지 못했어요." : "무음 뺀 음성을 만들지 못했어요.", { status: 500, detail });
    }
    await fsp.rename(tmpOut, input.outputAbs);
  } catch (err) {
    await fsp.rm(tmpOut, { force: true });
    if (timeLimited && !input.signal?.aborted) {
      const budget = input.deadline!.budgetSec;
      const message = input.kind === "video" ? videoTimeLimitMessage(budget) : `무음 뺀 음성이 서버 처리 시간 한도(약 ${budget}초) 안에 끝나지 않아 멈췄어요. ${XML_FALLBACK_HINT}.`;
      throw new AppError("CUT_TIME_LIMIT", message, {
        status: 400,
        detail: `만들던 중 예상 완료 시간이 서버 처리 시간 예산(${input.deadline!.budgetSec}초)을 넘어 멈춤 · 관리자: CUT_VIDEO_MAX_SECONDS`,
      });
    }
    throw err;
  } finally {
    input.signal?.removeEventListener("abort", onAbort);
    await fsp.rm(script, { force: true });
  }
}
