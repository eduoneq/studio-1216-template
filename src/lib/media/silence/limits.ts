import "server-only";
import type { CutLimits } from "./options";

/**
 * 무음 빼기 서버 처리 한도 (환경 변수, .env.example 참고).
 * Vercel(서버리스)은 함수 시간(300초)·작업 예산(240초)·임시 공간(/tmp) 안에서 끝나야 하므로 기본 한도를 두고,
 * Docker(상시 서버)는 기본값이 '한도 없음'이다.
 *
 *  CUT_VIDEO_MAX_SECONDS     영상 만들기 예산(초). 0 = 한도 없음. 기본: Vercel 200 / 그 외 0
 *  CUT_VIDEO_SPEED           1080p 기준 예상 인코딩 속도(실시간 배수, 시작 전 예상 시간 계산). 기본 1
 *  CUT_VIDEO_SOURCE_MAX_MB   영상을 만들 수 있는 원본 크기(MB). 0 = 한도 없음. 기본: Vercel 200 / 그 외 0
 *  CUT_AUDIO_SOURCE_MAX_MB   음성을 원본에서 만들 수 있는 원본 크기(MB). 넘으면 받아쓰기용 음성으로. 기본: Vercel 300 / 그 외 0
 */

function num(name: string): number | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** 0 은 '한도 없음'(null) */
function limit(name: string, serverlessDefault: number): number | null {
  const v = num(name) ?? (process.env.VERCEL ? serverlessDefault : 0);
  return v > 0 ? v : null;
}

export function getCutLimits(): CutLimits {
  const sourceMb = limit("CUT_VIDEO_SOURCE_MAX_MB", 200);
  const audioMb = limit("CUT_AUDIO_SOURCE_MAX_MB", 300);
  const speed = num("CUT_VIDEO_SPEED");
  return {
    videoMaxSeconds: limit("CUT_VIDEO_MAX_SECONDS", 200),
    videoSpeed1080p: speed && speed > 0 ? speed : 1,
    videoSourceMaxBytes: sourceMb === null ? null : Math.round(sourceMb * 1024 * 1024),
    audioSourceMaxBytes: audioMb === null ? null : Math.round(audioMb * 1024 * 1024),
    serverless: Boolean(process.env.VERCEL),
  };
}
