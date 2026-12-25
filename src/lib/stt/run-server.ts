import "server-only";
import fsp from "node:fs/promises";
import path from "node:path";
import type OpenAI from "openai";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { localFile, publishFile, removeTree, resolveDataPath, toRelative } from "@/lib/server/storage";
import type { NormalizedSegment } from "@/lib/transcripts/repo";
import { detectSilences, extractChunk, planChunks, type ChunkPlan } from "./chunking";
import { normalizeSttResponse, type SttResponseFormat } from "./normalize";
import { buildPrompt, createSttClient, sttSettingsFromConfig, transcribeChunkWithRetry, type OpenAiSttSettings, type SttWireFormat } from "./providers/openai";

/**
 * 서버 STT 실행 (OpenAI 호환): 분할 계획 → 구간별 전사(재시도) → 시간 보정·병합.
 *
 * 구간 결과는 DATA_DIR/tmp/stt/<jobId>/ 에 저장해 두므로, 작업이 일시적 오류로 대기열에 다시 들어가거나
 * 서버가 재시작돼도 끝난 구간은 다시 보내지 않는다(이용료 절감). 성공·최종 실패·취소 시 지운다.
 * 분할 계획이 바뀌면(STT_CHUNK_SECONDS 변경·파일 길이 변경) 이전 계획의 구간 결과는 시간 범위가 달라 버린다 —
 * 섞어 쓰면 문장이 중복되고 시간이 거꾸로 간다. 구간 결과에도 시간 범위를 남겨, 계획과 맞을 때만 다시 쓴다.
 */

export interface ServerRunInput {
  jobId: string;
  audioAbs: string;
  durationMs: number;
  /** ISO 코드 또는 "auto" */
  language: string;
  glossary: string;
  signal: AbortSignal;
  progress: (value: number, stage: string) => void;
}

export interface ServerRunOutput {
  segments: NormalizedSegment[];
  /** 확정 언어(요청 언어 또는 감지 결과) */
  language: string | null;
  chunks: number;
  resumedChunks: number;
  droppedSilent: number;
  format: SttWireFormat;
  hasTimestamps: boolean;
  model: string;
  label: string;
  plan: ChunkPlan[];
}

interface CachedChunk {
  /** 이 결과를 만든 구간 범위 (분할 계획과 맞을 때만 재사용) — 이 필드가 없는 이전 기록은 계획 파일이 맞을 때만 쓴다 */
  startMs?: number;
  endMs?: number;
  segments: NormalizedSegment[];
  text: string;
  language: string | null;
  droppedSilent: number;
  format: SttResponseFormat;
}

export interface ServerRunDeps {
  settings?: OpenAiSttSettings;
  client?: OpenAI;
  chunkMs?: number;
  retryBaseMs?: number;
  maxRetries?: number;
}

export function runCacheRel(jobId: string): string {
  if (!/^[\w-]{4,64}$/.test(jobId)) throw new AppError("BAD_ID", "작업 식별자가 올바르지 않아요.");
  return `tmp/stt/${jobId}`;
}

export async function clearRunCache(jobId: string): Promise<void> {
  await removeTree(runCacheRel(jobId));
}

async function readJson<T>(abs: string): Promise<T | null> {
  try {
    await localFile(toRelative(abs));
  } catch {
    /* 아직 없는 캐시 */
  }
  try {
    return JSON.parse(await fsp.readFile(abs, "utf8")) as T;
  } catch {
    return null;
  }
}

async function writeJsonAtomic(abs: string, data: unknown): Promise<void> {
  const tmp = `${abs}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data));
  await fsp.rename(tmp, abs);
  await publishFile(toRelative(abs));
}

/** 이전 분할 계획으로 만든 구간 결과·임시 오디오(chunk-*)를 지운다 */
async function clearChunkResults(cacheAbs: string): Promise<number> {
  let names: string[];
  try {
    names = await fsp.readdir(cacheAbs);
  } catch {
    return 0;
  }
  const stale = names.filter((n) => n.startsWith("chunk-"));
  await Promise.all(stale.map((n) => fsp.rm(path.join(cacheAbs, n), { force: true })));
  return stale.length;
}

function retryBaseFromEnv(): number | undefined {
  const v = process.env.STT_RETRY_BASE_MS;
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** 12초 / 1분 5초 */
export function elapsedLabel(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec}초`;
  const m = Math.floor(sec / 60);
  const r = sec % 60;
  return r ? `${m}분 ${r}초` : `${m}분`;
}

function mostCommon(values: Array<string | null>): string | null {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: string | null = null;
  let n = 0;
  for (const [k, c] of counts) {
    if (c > n) {
      best = k;
      n = c;
    }
  }
  return best;
}

export async function runOpenAiTranscription(input: ServerRunInput, deps: ServerRunDeps = {}): Promise<ServerRunOutput> {
  const cfg = getConfig();
  if (!deps.settings && !cfg.stt.openai.configured) {
    throw new AppError("STT_NOT_CONFIGURED", "서버 받아쓰기가 연결되지 않았어요. 이 브라우저에서 받아쓸 수 있어요.", { detail: "관리자: 서버 STT 를 쓰려면 STT_BASE_URL·STT_API_KEY 설정" });
  }
  const settings = deps.settings ?? sttSettingsFromConfig();
  const client = deps.client ?? createSttClient(settings);
  const chunkMs = deps.chunkMs ?? cfg.stt.chunkSeconds * 1000;
  const retryBaseMs = deps.retryBaseMs ?? retryBaseFromEnv() ?? 1_000;
  const { signal, progress } = input;

  const cacheAbs = resolveDataPath(runCacheRel(input.jobId));
  await fsp.mkdir(cacheAbs, { recursive: true });

  // 1) 분할 계획 (재시도 시 같은 계획을 쓴다)
  const planFile = path.join(cacheAbs, "plan.json");
  const saved = await readJson<{ durationMs: number; chunkMs: number; plan: ChunkPlan[] }>(planFile);
  let plan: ChunkPlan[];
  if (saved && saved.durationMs === input.durationMs && saved.chunkMs === chunkMs && saved.plan.length) {
    plan = saved.plan;
  } else {
    // 새 계획 — 이전 계획(다른 구간 길이)의 결과가 남아 있으면 지운다 (같은 번호의 다른 시간 범위가 끼어들지 않게)
    const cleared = await clearChunkResults(cacheAbs);
    if (cleared && saved) console.info(`[stt] ${input.jobId}: 분할 계획이 바뀌어 이전 구간 결과 ${cleared}개를 버립니다.`);
    if (input.durationMs > chunkMs * 1.2) {
      progress(0.03, "긴 녹음이라 나눌 곳을 찾는 중이에요");
      const silences = await detectSilences(input.audioAbs, { signal, durationMs: input.durationMs });
      plan = planChunks(input.durationMs, chunkMs, silences);
    } else {
      plan = planChunks(input.durationMs, chunkMs, []);
    }
    await writeJsonAtomic(planFile, { durationMs: input.durationMs, chunkMs, plan });
  }
  const n = plan.length;

  // 2) 구간별 전사
  const state: { format: SttWireFormat } = { format: settings.responseFormat };
  const results: CachedChunk[] = [];
  let resumed = 0;
  let previousText = "";
  for (const chunk of plan) {
    if (signal.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    const cacheFile = path.join(cacheAbs, `chunk-${chunk.index}.json`);
    const cached = await readJson<CachedChunk>(cacheFile);
    // 시간 범위가 기록된 결과는 이 구간과 같을 때만 쓴다 (어긋나면 다시 전사)
    const fits = cached !== null && (cached.startMs === undefined || (cached.startMs === chunk.startMs && cached.endMs === chunk.endMs));
    if (cached && fits) {
      results.push(cached);
      resumed += 1;
      previousText = cached.text;
      continue;
    }
    const label = n > 1 ? `${chunk.index + 1}/${n} 구간` : "";
    const base = 0.05 + 0.9 * (chunk.index / n);
    // 단계 문구에는 제공자·모델 이름을 넣지 않는다(작업 화면에 그대로 보인다)
    const stage = n > 1 ? `받아쓰는 중이에요 (${label})` : "받아쓰는 중이에요";
    progress(base, stage);

    let buffer: Buffer;
    let tmpAudio: string | null = null;
    if (n === 1) {
      buffer = await fsp.readFile(input.audioAbs);
    } else {
      tmpAudio = path.join(cacheAbs, `chunk-${chunk.index}.mp3`);
      await extractChunk(input.audioAbs, tmpAudio, chunk.startMs, chunk.endMs - chunk.startMs, signal);
      buffer = await fsp.readFile(tmpAudio);
    }
    // 한 구간 응답을 기다리는 동안 경과 시간을 보여 준다(멈춘 것처럼 보이지 않게)
    const sentAt = Date.now();
    let waiting = true;
    const ticker = setInterval(() => {
      if (waiting) progress(base, `${stage} · ${elapsedLabel(Date.now() - sentAt)} 지남`);
    }, 5_000);
    ticker.unref?.();
    try {
      const { raw } = await transcribeChunkWithRetry(
        client,
        settings,
        {
          buffer,
          fileName: n > 1 ? `chunk-${chunk.index + 1}.mp3` : "audio.mp3",
          language: input.language,
          prompt: buildPrompt({ glossary: input.glossary, previousText, language: input.language, model: settings.model }),
          signal,
        },
        state,
        {
          baseDelayMs: retryBaseMs,
          maxRetries: deps.maxRetries,
          onRetry: (info) => {
            waiting = false;
            progress(base, `재시도를 기다리는 중이에요 (${label ? `${label} · ` : ""}${info.attempt}/${info.maxRetries} · ${Math.max(1, Math.round(info.waitMs / 1000))}초 뒤) — ${info.error.message}`);
            setTimeout(() => {
              waiting = true;
            }, info.waitMs).unref?.();
          },
        },
      );
      const norm = normalizeSttResponse(raw, { offsetMs: chunk.startMs, chunkDurationMs: chunk.endMs - chunk.startMs });
      const item: CachedChunk = {
        startMs: chunk.startMs,
        endMs: chunk.endMs,
        segments: norm.segments,
        text: norm.text,
        language: norm.language,
        droppedSilent: norm.droppedSilent,
        format: norm.format,
      };
      await writeJsonAtomic(cacheFile, item);
      results.push(item);
      previousText = norm.text;
    } finally {
      clearInterval(ticker);
      if (tmpAudio) await fsp.rm(tmpAudio, { force: true });
    }
    progress(0.05 + 0.9 * ((chunk.index + 1) / n), n > 1 ? `받아쓰는 중이에요 (${label} 끝)` : "받아쓴 결과를 정리하는 중이에요");
  }

  // 3) 병합 (구간 순서 = 시간 순서)
  const segments = results.flatMap((r) => r.segments);
  const droppedSilent = results.reduce((s, r) => s + (r.droppedSilent ?? 0), 0);
  if (!segments.length) {
    throw new AppError("STT_EMPTY", "녹음에서 말소리를 찾지 못했어요. 조용하거나 알아들을 수 없는 소리일 수 있어요.", {
      detail: `구간 ${n}개의 받아쓰기 결과가 비어 있음${droppedSilent ? ` (무음으로 판단해 뺀 문장 ${droppedSilent}개)` : ""} · 언어 설정(${input.language})도 확인`,
    });
  }
  const detected = mostCommon(results.map((r) => r.language));
  return {
    segments,
    language: input.language !== "auto" ? input.language : detected,
    chunks: n,
    resumedChunks: resumed,
    droppedSilent,
    format: state.format,
    hasTimestamps: segments.some((s) => s.startMs !== null),
    model: settings.model,
    label: settings.label,
    plan,
  };
}
