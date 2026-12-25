import "server-only";
import OpenAI, { toFile } from "openai";
import type { TranscriptionCreateParamsNonStreaming } from "openai/resources/audio/transcriptions";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { isSttAbort, mapSttError, type SttErrorContext } from "../errors";
import { sttFetch } from "../http-fetch";

/**
 * OpenAI 호환 /v1/audio/transcriptions 제공자.
 * OpenAI(whisper-1 · gpt-4o-transcribe-diarize), Groq(whisper-large-v3-turbo), 자체 호스팅(stt-server · Speaches) 모두 같은 형식.
 */

export type SttWireFormat = "verbose_json" | "diarized_json" | "json";

export interface OpenAiSttSettings {
  baseUrl: string;
  apiKey: string | undefined;
  model: string;
  label: string;
  responseFormat: "verbose_json" | "diarized_json";
  timeoutMs: number;
}

export function sttSettingsFromConfig(): OpenAiSttSettings {
  const o = getConfig().stt.openai;
  return { baseUrl: o.baseUrl, apiKey: o.apiKey, model: o.model, label: o.label, responseFormat: o.responseFormat, timeoutMs: o.timeoutMs };
}

export function errorContext(s: OpenAiSttSettings): SttErrorContext {
  return { baseUrl: s.baseUrl, model: s.model, secrets: [s.apiKey], timeoutMs: s.timeoutMs };
}

/** 키가 필요 없는 자체 호스팅 서버용 자리 표시 값 (SDK 는 키 없이 생성되지 않는다) */
const NO_KEY = "sk-no-key-required";

export function createSttClient(s: OpenAiSttSettings): OpenAI {
  return new OpenAI({
    apiKey: s.apiKey || NO_KEY,
    baseURL: s.baseUrl,
    timeout: s.timeoutMs,
    // 재시도는 구간 단위로 직접 처리(Retry-After 반영·진행 표시)
    maxRetries: 0,
    // 환경의 OPENAI_ORG_ID 등이 다른 제공자(Groq 등)로 새어 나가지 않도록
    organization: null,
    project: null,
    fetch: sttFetch as unknown as typeof fetch,
    logLevel: "off",
  });
}

/** 단어 종류가 지나치게 적은(같은 구절 반복) 텍스트인지 */
export function isRepetitive(text: string): boolean {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length < 12) return false;
  return new Set(words).size / words.length < 0.45;
}

// ───────────────────────── Whisper prompt (용어 힌트 + 직전 구간 문맥) ─────────────────────────

/**
 * Whisper 는 prompt 의 **마지막 224토큰**만 쓰고(OpenAI 문서 · faster-whisper 는 223) 넘친 앞부분을 조용히 버린다.
 * 용어 힌트를 앞에 두므로 넘치면 가장 먼저 적은(가장 중요한) 용어부터 사라진다 → 글자 수가 아니라 토큰 어림값으로 예산을 맞춘다.
 * 어림값은 실제 Whisper 다국어 토크나이저로 잰 값보다 넉넉하게 잡았고(이름·고유명사 한글 ≈ 글자당 1.0~1.2토큰),
 * 어림 오차를 감안해 전체 예산을 224보다 작게 둔다.
 */
export const WHISPER_PROMPT_TOKEN_LIMIT = 224;
/** prompt 전체 예산 (어림값 기준) */
export const PROMPT_TOKEN_BUDGET = 200;
/** 용어 힌트 예산 — 나머지는 직전 구간 문맥 몫 */
export const GLOSSARY_TOKEN_BUDGET = 130;
/** 직전 구간 문맥 최대 글자 수 */
const PREVIOUS_TEXT_MAX_CHARS = 160;

/** 글자 하나의 Whisper 토큰 어림값 (보수적으로 — 실제보다 약간 많게) */
function charTokens(cp: number): number {
  if (cp < 0x80) {
    if (cp === 0x20 || cp < 0x20) return 0.1; // 공백은 대개 다음 낱말 토큰에 붙는다
    if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a)) return 0.35; // 영문 (≈ 3~4글자에 1토큰)
    if (cp >= 0x30 && cp <= 0x39) return 0.6; // 숫자는 잘게 쪼개진다
    return 1; // 문장부호
  }
  if (cp >= 0xac00 && cp <= 0xd7a3) return 1.25; // 한글 음절 (고유명사·이름은 글자당 1토큰 이상)
  if ((cp >= 0x1100 && cp <= 0x11ff) || (cp >= 0x3130 && cp <= 0x318f) || (cp >= 0xa960 && cp <= 0xa97f) || (cp >= 0xd7b0 && cp <= 0xd7ff)) return 2; // 한글 자모
  if ((cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0x31f0 && cp <= 0x31ff)) return 1; // 가나
  if ((cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0xf900 && cp <= 0xfaff)) return 1.6; // 한자
  if (cp > 0xffff) return 2.5; // 이모지 등
  return 1;
}

/** Whisper prompt 토큰 수 어림값 */
export function estimateWhisperTokens(text: string): number {
  let n = 0;
  for (const ch of text) n += charTokens(ch.codePointAt(0)!);
  return n;
}

/** 앞에서부터 토큰 예산 안의 글자만 (긴 용어 하나가 예산을 넘을 때) */
function headWithin(text: string, maxTokens: number): string {
  let n = 0;
  let out = "";
  for (const ch of text) {
    n += charTokens(ch.codePointAt(0)!);
    if (n > maxTokens) break;
    out += ch;
  }
  return out.trim();
}

/** 끝에서부터 글자 수·토큰 예산 안의 부분 — 잘렸으면 앞쪽의 잘린 낱말은 버린다 */
function tailWithin(text: string, maxChars: number, maxTokens: number): string {
  const chars = [...text];
  let units = 0;
  let tokens = 0;
  let start = chars.length;
  while (start > 0) {
    const ch = chars[start - 1]!;
    const t = charTokens(ch.codePointAt(0)!);
    if (units + ch.length > maxChars || tokens + t > maxTokens) break;
    units += ch.length;
    tokens += t;
    start -= 1;
  }
  if (start === 0) return text;
  let tail = chars.slice(start).join("");
  const sp = tail.indexOf(" ");
  if (sp >= 0 && sp < 40) tail = tail.slice(sp + 1);
  return tail.trim();
}

/**
 * 용어 힌트(프로젝트 glossary) + 직전 구간의 끝부분 → Whisper prompt. diarize 모델은 prompt 를 지원하지 않는다.
 *  - 용어 힌트: 적은 순서대로(앞쪽이 중요) 넣되 GLOSSARY_TOKEN_BUDGET 을 넘기 전에 멈춘다 — 뒤쪽 용어가 빠지고 앞쪽 용어는 남는다
 *  - 직전 구간 문맥: 남은 예산(전체 PROMPT_TOKEN_BUDGET) 안에서 끝부분만 (최대 160자)
 */
export function buildPrompt(opts: { glossary?: string | null; previousText?: string | null; language?: string | null; model: string }): string | undefined {
  if (opts.model.includes("diarize")) return undefined;
  const terms = [
    ...new Set(
      (opts.glossary ?? "")
        .split(/[\n,;、·]+/)
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ];
  let glossaryPart = "";
  if (terms.length) {
    const prefix = opts.language === "ko" || !opts.language || opts.language === "auto" ? "용어: " : "";
    const wrap = (joined: string) => `${prefix}${joined}.`;
    let joined = "";
    for (const t of terms) {
      const next = joined ? `${joined}, ${t}` : t;
      if (estimateWhisperTokens(wrap(next)) > GLOSSARY_TOKEN_BUDGET) break;
      joined = next;
    }
    // 첫 용어 하나가 예산보다 길면 그 앞부분만
    if (!joined) joined = headWithin(terms[0]!, GLOSSARY_TOKEN_BUDGET - estimateWhisperTokens(wrap("")));
    if (joined) glossaryPart = wrap(joined);
  }
  const remaining = PROMPT_TOKEN_BUDGET - (glossaryPart ? estimateWhisperTokens(`${glossaryPart} `) : 0);
  let prev = (opts.previousText ?? "").replace(/\s+/g, " ").trim();
  prev = remaining > 0 ? tailWithin(prev, PREVIOUS_TEXT_MAX_CHARS, remaining) : "";
  // 직전 구간이 같은 말을 되풀이(환각 루프)했다면 문맥으로 넘기지 않는다 — 다음 구간으로 번지는 것을 막는다
  if (isRepetitive(prev)) prev = "";
  const prompt = [glossaryPart, prev].filter(Boolean).join(" ").trim();
  return prompt || undefined;
}

export interface ChunkRequest {
  buffer: Buffer;
  fileName?: string;
  language: string | null | undefined;
  prompt?: string;
  signal?: AbortSignal;
  /** verbose_json 을 거부하는 모델(gpt-4o-transcribe 등)이면 json 으로 내려 재요청 */
  format: SttWireFormat;
}

export async function requestTranscription(client: OpenAI, s: OpenAiSttSettings, req: ChunkRequest): Promise<unknown> {
  const params: Record<string, unknown> = {
    file: await toFile(req.buffer, req.fileName ?? "chunk.mp3", { type: "audio/mpeg" }),
    model: s.model,
    response_format: req.format,
  };
  if (req.format === "verbose_json") params.timestamp_granularities = ["segment"];
  if (req.format === "diarized_json") params.chunking_strategy = "auto";
  if (req.language && req.language !== "auto") params.language = req.language;
  if (req.prompt && req.format !== "diarized_json") params.prompt = req.prompt;
  return (await client.audio.transcriptions.create(params as unknown as TranscriptionCreateParamsNonStreaming, { signal: req.signal })) as unknown;
}

function abortError(): Error {
  return Object.assign(new Error("aborted"), { name: "AbortError" });
}

/** 취소 가능한 대기 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export interface RetryInfo {
  attempt: number;
  maxRetries: number;
  waitMs: number;
  error: AppError;
}

/** 400 오류가 응답 형식(verbose_json·timestamp_granularities) 때문인지 */
function isFormatRejection(err: AppError): boolean {
  return err.code === "STT_BAD_REQUEST" && /response_format|verbose_json|diarized_json|timestamp_granularities|unsupported.*format/i.test(`${err.message} ${err.detail ?? ""}`);
}

/**
 * 한 구간 전사 — 일시적 오류(429·5xx·연결·시간 초과)는 지수 백오프(Retry-After 우선)로 최대 maxRetries 번 다시 시도.
 * 그래도 실패하면 retryable AppError 를 던져 작업 단위 재시도(대기열)로 넘긴다.
 * state.format 은 형식 거부 시 json 으로 바뀌고 다음 구간에도 유지된다.
 */
export async function transcribeChunkWithRetry(
  client: OpenAI,
  s: OpenAiSttSettings,
  req: Omit<ChunkRequest, "format">,
  state: { format: SttWireFormat },
  opts: { maxRetries?: number; baseDelayMs?: number; maxDelayMs?: number; onRetry?: (info: RetryInfo) => void } = {},
): Promise<{ raw: unknown; format: SttWireFormat }> {
  const maxRetries = opts.maxRetries ?? 3;
  const base = opts.baseDelayMs ?? 1_000;
  const cap = opts.maxDelayMs ?? 60_000;
  const ctx = errorContext(s);
  for (let attempt = 0; ; attempt += 1) {
    if (req.signal?.aborted) throw abortError();
    try {
      const raw = await requestTranscription(client, s, { ...req, format: state.format });
      return { raw, format: state.format };
    } catch (err) {
      if (req.signal?.aborted || isSttAbort(err)) throw abortError();
      const mapped = mapSttError(err, ctx);
      if (state.format === "verbose_json" && isFormatRejection(mapped)) {
        // 이 모델은 시간 정보 형식을 지원하지 않음 → 본문만(json) 받는다
        state.format = "json";
        continue;
      }
      if (!mapped.retryable || attempt >= maxRetries) throw mapped;
      const backoff = Math.min(cap, base * 2 ** attempt) + Math.floor(Math.random() * Math.min(250, base));
      const waitMs = Math.min(Math.max(mapped.retryAfterMs ?? backoff, 0), 120_000);
      opts.onRetry?.({ attempt: attempt + 1, maxRetries, waitMs, error: mapped });
      await sleep(waitMs, req.signal);
    }
  }
}
