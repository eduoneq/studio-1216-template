import "server-only";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import type { SttProviderId } from "@/lib/types";

/**
 * 서버 설정 — 모두 환경 변수에서 읽는다 (API 키는 절대 브라우저로 보내지 않는다).
 * .env.example 에 각 항목 설명이 있다.
 */

function str(name: string): string | undefined {
  const v = process.env[name];
  if (v === undefined) return undefined;
  const t = v.trim();
  return t === "" ? undefined : t;
}

function int(name: string, fallback: number): number {
  const v = str(name);
  if (!v) return fallback;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

function bool(name: string, fallback: boolean): boolean {
  const v = str(name)?.toLowerCase();
  if (!v) return fallback;
  return ["1", "true", "yes", "on"].includes(v);
}

export interface SttServerConfig {
  /** OpenAI 호환 /v1/audio/transcriptions (OpenAI, Groq, 자체 호스팅 faster-whisper·Speaches 등) */
  openai: {
    configured: boolean;
    baseUrl: string;
    apiKey: string | undefined;
    model: string;
    label: string;
    /** verbose_json | diarized_json (모델명에 diarize 포함 시 자동) */
    responseFormat: "verbose_json" | "diarized_json";
    timeoutMs: number;
  };
  browserEnabled: boolean;
  demoEnabled: boolean;
  defaultProvider: SttProviderId;
  /** ISO-639-1 (ko, en, ja …) 또는 "auto" */
  language: string;
  chunkSeconds: number;
}

export interface LlmConfig {
  provider: "anthropic" | "openai-compatible" | "demo";
  anthropic: {
    apiKey: string | undefined;
    model: string;
    effort: "low" | "medium" | "high" | "xhigh" | "max";
    /** 서버 측 거절 폴백 ("default") 사용 여부 */
    fallbacks: boolean;
  };
  openaiCompatible: {
    baseUrl: string | undefined;
    apiKey: string | undefined;
    model: string;
  };
  qaFreeformEnabled: boolean;
  timeoutMs: number;
  /**
   * 키가 없을 때 규칙으로 만든 데모 결과(원고 뼈대·노트·편집 규칙)를 대신 내도 되는지.
   * 운영 빌드(NODE_ENV=production)에서는 LLM_PROVIDER=demo 를 직접 넣은 경우만 true — 실사용에서 데모로 조용히 바뀌지 않는다.
   */
  demoFallback: boolean;
}

export interface HiggsfieldConfig {
  configured: boolean;
  baseUrl: string;
  keyId: string | undefined;
  keySecret: string | undefined;
  imageModel: string;
  videoModel: string;
  /** 출력 보존 기간 단축(초, 3600 ~ 604800) — 미설정·잘못된 값이면 Higgsfield 기본 7일 */
  expiresAfterSec: number | undefined;
}

/** Hf-Expires-After 허용 범위: 3600초 ~ 계정 보존 기간(기본 7일) — 범위를 벗어나면 Higgsfield 가 모든 생성을 422 로 거부한다 */
export const HF_EXPIRES_MIN_SEC = 3600;
export const HF_EXPIRES_MAX_SEC = 7 * 86_400;

/**
 * HIGGSFIELD_EXPIRES_AFTER_SEC 검증 — 정수(초)만 받는다.
 *  - 3600 미만: 가장 짧은 허용값 3600 으로 올린다 (보존 기간을 줄이려는 뜻은 지킨다)
 *  - 7일(604800) 초과·숫자가 아닌 값('7d', 'abc'): 무시하고(Higgsfield 기본 보존 기간) 경고를 남긴다
 */
export function parseHfExpiresAfter(raw: string | undefined, warn: (message: string) => void = (m) => console.warn(m)): number | undefined {
  if (raw === undefined) return undefined;
  const v = raw.trim();
  if (!v) return undefined;
  if (!/^\d+$/.test(v)) {
    warn(`[config] HIGGSFIELD_EXPIRES_AFTER_SEC="${v.slice(0, 40)}" 는 초 단위 정수가 아니어서 무시합니다 (Higgsfield 기본 보존 기간 사용).`);
    return undefined;
  }
  const n = Number(v);
  if (n > HF_EXPIRES_MAX_SEC) {
    warn(`[config] HIGGSFIELD_EXPIRES_AFTER_SEC=${v} 는 Higgsfield 허용 범위(${HF_EXPIRES_MIN_SEC}~${HF_EXPIRES_MAX_SEC}초)를 넘어 무시합니다 (Higgsfield 기본 보존 기간 사용).`);
    return undefined;
  }
  if (n < HF_EXPIRES_MIN_SEC) {
    warn(`[config] HIGGSFIELD_EXPIRES_AFTER_SEC=${v} 는 최소값보다 작아 ${HF_EXPIRES_MIN_SEC}초로 올립니다.`);
    return HF_EXPIRES_MIN_SEC;
  }
  return n;
}

export interface AppConfig {
  dataDir: string;
  databaseFile: string;
  migrationsDir: string;
  maxUploadBytes: number;
  ffmpegPath: string;
  ffprobePath: string;
  auth: { enabled: boolean; password: string | undefined; sessionSecret: string | undefined };
  stt: SttServerConfig;
  llm: LlmConfig;
  higgsfield: HiggsfieldConfig;
  workerEnabled: boolean;
}

/**
 * 정적 바이너리 패키지 안에서 실행 파일이 놓이는 자리 (패키지 루트 기준).
 * next.config.ts 의 outputFileTracingIncludes 가 Vercel 함수에 같은 파일을 넣는다.
 */
export function staticBinaryRelPath(pkg: "ffmpeg-static" | "ffprobe-static", platform: string = process.platform, arch: string = process.arch): string {
  const exe = platform === "win32" ? ".exe" : "";
  return pkg === "ffmpeg-static" ? `ffmpeg${exe}` : path.join("bin", platform, arch, `ffprobe${exe}`);
}

/**
 * Vercel 에는 시스템 ffmpeg 가 없다. 배포에서만 ffmpeg-static·ffprobe-static 바이너리를 쓴다.
 * 로컬·테스트는 PATH 의 ffmpeg 를 유지한다 (FFMPEG_PATH 로 덮어쓸 수 있다).
 *
 * 패키지 이름을 변수로 require 하면 빌드의 파일 추적이 따라가지 못하므로, 패키지 해석이 실패해도
 * 함수 루트(process.cwd() — Vercel 은 /var/task)의 node_modules 에서 같은 실행 파일을 찾는다.
 */
function bundledBinary(envName: string, pkg: "ffmpeg-static" | "ffprobe-static", fallback: string): string {
  const fromEnv = str(envName);
  if (fromEnv) return fromEnv;
  if (!process.env.VERCEL && process.env.STUDIO_USE_BUNDLED_FFMPEG !== "1") return fallback;
  try {
    const require = createRequire(import.meta.url);
    const resolved = require(pkg) as string | { path?: string } | null;
    const bin = typeof resolved === "string" ? resolved : resolved?.path;
    if (bin && fs.existsSync(/*turbopackIgnore: true*/ bin)) return bin;
  } catch {
    /* 패키지 해석이 안 되면 아래의 고정 경로로 찾는다 */
  }
  const direct = path.join(/*turbopackIgnore: true*/ process.cwd(), "node_modules", pkg, staticBinaryRelPath(pkg));
  if (fs.existsSync(/*turbopackIgnore: true*/ direct)) return direct;
  return fallback;
}

let cached: AppConfig | null = null;

/** 운영 빌드(next start·Vercel·Docker)인지 — 데모 기본값을 끄는 기준. 개발(next dev)·단위 시험은 false */
export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production";
}

export function getConfig(): AppConfig {
  if (cached) return cached;
  const production = isProductionRuntime();

  // 런타임 경로(배포 환경마다 다름) — 빌드 시 파일 추적 대상이 아니다
  // Vercel 파일 시스템은 읽기 전용이고 /tmp 만 요청 동안 쓸 수 있다. 영속 데이터는 Postgres·Blob 이 맡는다.
  const dataDir = process.env.VERCEL
    ? path.join(os.tmpdir(), "studio-data")
    : path.resolve(/*turbopackIgnore: true*/ str("DATA_DIR") ?? path.join(/*turbopackIgnore: true*/ process.cwd(), "data"));

  // ── STT ──
  const sttKey = str("STT_API_KEY") ?? str("OPENAI_API_KEY");
  const sttBase = str("STT_BASE_URL") ?? (sttKey ? "https://api.openai.com/v1" : undefined);
  const sttModel = str("STT_MODEL") ?? "whisper-1";
  const sttConfigured = Boolean(sttBase);
  const browserEnabled = bool("STT_BROWSER_ENABLED", true);
  // 데모 받아쓰기(예시 문장)는 개발·시험용 — 운영 빌드에서는 STT_DEMO_ENABLED=true 를 직접 넣을 때만 켜진다
  const demoEnabled = bool("STT_DEMO_ENABLED", !production);
  const requestedDefault = str("STT_DEFAULT_PROVIDER") as SttProviderId | undefined;
  const defaultProvider: SttProviderId =
    requestedDefault && ["openai", "browser", "demo"].includes(requestedDefault)
      ? requestedDefault
      : sttConfigured
        ? "openai"
        : browserEnabled || !demoEnabled
          ? "browser"
          : "demo";

  // ── LLM ──
  const anthropicKey = str("ANTHROPIC_API_KEY") ?? str("ANTHROPIC_AUTH_TOKEN");
  const llmBase = str("LLM_BASE_URL");
  const requestedLlm = str("LLM_PROVIDER") as LlmConfig["provider"] | undefined;
  const llmProvider: LlmConfig["provider"] =
    requestedLlm && ["anthropic", "openai-compatible", "demo"].includes(requestedLlm)
      ? requestedLlm
      : anthropicKey
        ? "anthropic"
        : llmBase
          ? "openai-compatible"
          : // 운영 빌드에서 키가 없으면 데모로 바꾸지 않고 Claude '연결 필요'로 둔다
            production
            ? "anthropic"
            : "demo";
  const effort = (str("ANTHROPIC_EFFORT") ?? "medium") as LlmConfig["anthropic"]["effort"];

  // ── Higgsfield ──
  // 문서 표기(HF_API_KEY_ID / HF_API_KEY_SECRET), SDK 표기(HF_CREDENTIALS=id:secret) 모두 지원
  let hfId = str("HIGGSFIELD_API_KEY_ID") ?? str("HF_API_KEY_ID");
  let hfSecret = str("HIGGSFIELD_API_KEY_SECRET") ?? str("HF_API_KEY_SECRET");
  const hfCombined = str("HIGGSFIELD_CREDENTIALS") ?? str("HF_CREDENTIALS") ?? str("HF_KEY");
  if ((!hfId || !hfSecret) && hfCombined && hfCombined.includes(":")) {
    const i = hfCombined.indexOf(":");
    hfId = hfCombined.slice(0, i);
    hfSecret = hfCombined.slice(i + 1);
  }
  const hfExpires = str("HIGGSFIELD_EXPIRES_AFTER_SEC");

  cached = {
    dataDir,
    databaseFile: path.resolve(/*turbopackIgnore: true*/ str("DATABASE_FILE") ?? path.join(/*turbopackIgnore: true*/ dataDir, "studio.db")),
    // drizzle/ 는 next.config.ts 의 outputFileTracingIncludes 로 배포물에 포함된다
    migrationsDir: path.resolve(/*turbopackIgnore: true*/ str("MIGRATIONS_DIR") ?? path.join(/*turbopackIgnore: true*/ process.cwd(), "drizzle")),
    maxUploadBytes: int("MAX_UPLOAD_MB", 2048) * 1024 * 1024,
    ffmpegPath: bundledBinary("FFMPEG_PATH", "ffmpeg-static", "ffmpeg"),
    ffprobePath: bundledBinary("FFPROBE_PATH", "ffprobe-static", "ffprobe"),
    auth: {
      enabled: Boolean(str("STUDIO_PASSWORD")),
      password: str("STUDIO_PASSWORD"),
      sessionSecret: str("STUDIO_SESSION_SECRET"),
    },
    stt: {
      openai: {
        configured: sttConfigured,
        baseUrl: (sttBase ?? "https://api.openai.com/v1").replace(/\/+$/, ""),
        apiKey: sttKey,
        model: sttModel,
        label: str("STT_LABEL") ?? (sttBase?.includes("groq") ? "Groq Whisper" : sttBase?.includes("openai.com") ? "OpenAI" : "Whisper 서버"),
        responseFormat: sttModel.includes("diarize") ? "diarized_json" : "verbose_json",
        timeoutMs: int("STT_TIMEOUT_SEC", 900) * 1000,
      },
      browserEnabled,
      demoEnabled,
      defaultProvider,
      language: str("STT_LANGUAGE") ?? "ko",
      chunkSeconds: Math.max(60, int("STT_CHUNK_SECONDS", 600)),
    },
    llm: {
      provider: llmProvider,
      anthropic: {
        apiKey: anthropicKey,
        model: str("ANTHROPIC_MODEL") ?? "claude-opus-5-5",
        effort: ["low", "medium", "high", "xhigh", "max"].includes(effort) ? effort : "medium",
        fallbacks: str("ANTHROPIC_FALLBACKS")?.toLowerCase() !== "off",
      },
      openaiCompatible: {
        baseUrl: llmBase?.replace(/\/+$/, ""),
        apiKey: str("LLM_API_KEY"),
        model: str("LLM_MODEL") ?? "qwen3:14b",
      },
      qaFreeformEnabled: bool("QA_FREEFORM_ENABLED", true),
      timeoutMs: int("LLM_TIMEOUT_SEC", 600) * 1000,
      demoFallback: llmProvider === "demo" || !production,
    },
    higgsfield: {
      configured: Boolean(hfId && hfSecret),
      baseUrl: (str("HIGGSFIELD_BASE_URL") ?? "https://api.higgsfield.ai").replace(/\/+$/, ""),
      keyId: hfId,
      keySecret: hfSecret,
      imageModel: str("HIGGSFIELD_IMAGE_MODEL") ?? "recraft/v4.1/text-to-image",
      videoModel: str("HIGGSFIELD_VIDEO_MODEL") ?? "bytedance/seedance-2.0/image-to-video",
      expiresAfterSec: parseHfExpiresAfter(hfExpires),
    },
    workerEnabled: bool("JOB_WORKER_ENABLED", true),
  };
  return cached;
}

/** 테스트에서 환경 변수를 바꾼 뒤 다시 읽을 때 사용 */
export function resetConfigForTests(): void {
  cached = null;
}
