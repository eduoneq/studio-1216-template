import "server-only";
import fsp from "node:fs/promises";
import { inputGuard, runProcess, UPLOAD_DEMUXERS } from "@/lib/media/ffmpeg";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { redactServerPaths } from "@/lib/server/redact";
import { BRAND_PALETTE } from "./models";

/**
 * 세로 숏폼 '기본 변환' — 이 서버의 ffmpeg 로 녹음(영상)의 한 구간을 잘라 9:16(1080×1920) MP4 로 만든다.
 *
 * Higgsfield 공개 API(docs.higgsfield.ai, 2026-12-23 확인)에는 영상 세로 변환(reframe)·확장(outpaint) 워크플로가 없다.
 * 그래서 외부 호출 없이 두 가지 방식만 제공한다(흐림 배경은 쓰지 않는다):
 *   - crop: 가운데를 9:16 으로 잘라 화면을 채운다 (얼굴이 가운데인 인터뷰에 맞다)
 *   - pad : 원본 전체를 줄여 넣고 위아래를 종이색(--palette-surface 와 같은 BRAND_PALETTE.paper)으로 채운다
 * 소리는 원본 그대로 둔다(인터뷰 숏폼). 원본은 업로드 디먹서 허용 목록으로만 연다(SEC-1, process-job.ts 와 같은 기준).
 */

export const VERTICAL_WIDTH = 1080;
export const VERTICAL_HEIGHT = 1920;
/** 한 번에 바꿀 수 있는 구간 길이 — Vercel 함수 시간(작업 예산 240초) 안에서 끝나도록 */
export const VERTICAL_MIN_SEC = 1;
export const VERTICAL_MAX_SEC = 90;
/** 인코딩 제한 시간 — 넘으면 재시도하지 않고 '구간을 줄여 주세요'로 끝낸다 */
export const VERTICAL_TIMEOUT_MS = 200_000;

export type VerticalFrame = "crop" | "pad";

export const VERTICAL_FRAME_LABEL: Record<VerticalFrame, string> = {
  crop: "가운데 자르기",
  pad: "종이색 여백",
};

/** ffmpeg 색 표기 (0xRRGGBB) — 브랜드 종이색에서 계산한다 */
export function paperColorForFfmpeg(): string {
  return `0x${BRAND_PALETTE.paper.map((c) => c.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

/** 9:16 로 맞추는 영상 필터 */
export function buildVerticalFilter(frame: VerticalFrame): string {
  const w = VERTICAL_WIDTH;
  const h = VERTICAL_HEIGHT;
  if (frame === "pad") {
    return `scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=${paperColorForFfmpeg()},setsar=1,format=yuv420p`;
  }
  return `scale=${w}:${h}:force_original_aspect_ratio=increase:force_divisible_by=2,crop=${w}:${h},setsar=1,format=yuv420p`;
}

function sec(ms: number): string {
  return (Math.max(0, ms) / 1000).toFixed(3);
}

export interface VerticalEncodeInput {
  inputAbs: string;
  outputAbs: string;
  startMs: number;
  endMs: number;
  frame: VerticalFrame;
  signal?: AbortSignal;
  /** 0~1 */
  onProgress?: (ratio: number) => void;
  timeoutMs?: number;
}

export function buildVerticalArgs(input: Pick<VerticalEncodeInput, "inputAbs" | "startMs" | "endMs" | "frame">, outputAbs: string): string[] {
  return [
    "-hide_banner",
    "-nostdin",
    "-y",
    ...inputGuard(UPLOAD_DEMUXERS),
    "-ss",
    sec(input.startMs),
    "-i",
    input.inputAbs,
    "-t",
    sec(input.endMs - input.startMs),
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-vf",
    buildVerticalFilter(input.frame),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "21",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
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
    outputAbs,
  ];
}

/** 원본 구간 → 1080×1920 MP4. 끝나면 outputAbs 에 파일이 있다(실패하면 남기지 않는다) */
export async function runVerticalEncode(input: VerticalEncodeInput): Promise<void> {
  const { ffmpegPath } = getConfig();
  const durationSec = Math.max(0.001, (input.endMs - input.startMs) / 1000);
  const tmpOut = `${input.outputAbs}.part.mp4`;
  let buf = "";
  try {
    const r = await runProcess(ffmpegPath, buildVerticalArgs(input, tmpOut), {
      signal: input.signal,
      collectStdout: false,
      timeoutMs: input.timeoutMs ?? VERTICAL_TIMEOUT_MS,
      onStdout: (chunk) => {
        buf += chunk.toString("utf8");
        const matches = [...buf.matchAll(/^out_time_(?:us|ms)=(\d+)$/gm)];
        if (matches.length) {
          const outSec = Number(matches[matches.length - 1]![1]) / 1_000_000;
          input.onProgress?.(Math.max(0, Math.min(1, outSec / durationSec)));
        }
        if (buf.length > 8000) buf = buf.slice(-2000);
      },
    });
    if (r.code !== 0) {
      throw new AppError("VERTICAL_ENCODE_FAILED", "세로 숏폼을 만들지 못했어요. 녹음 파일을 확인해 주세요.", {
        detail: redactServerPaths(r.stderr.trim(), [input.inputAbs, tmpOut]).slice(-1500) || `ffmpeg exit ${r.code}`,
      });
    }
    await fsp.rename(tmpOut, input.outputAbs);
  } catch (err) {
    await fsp.rm(tmpOut, { force: true }).catch(() => undefined);
    if (err instanceof AppError && err.code === "FFMPEG_TIMEOUT") {
      // 다시 해도 같은 시간이 걸린다 — 재시도하지 않는다
      throw new AppError("VERTICAL_TIME_LIMIT", `변환이 ${Math.round((input.timeoutMs ?? VERTICAL_TIMEOUT_MS) / 1000)}초 안에 끝나지 않아 멈췄어요. 구간을 짧게 해서 다시 만들어 주세요.`, {
        detail: err.detail,
        retryable: false,
      });
    }
    throw err;
  }
}
