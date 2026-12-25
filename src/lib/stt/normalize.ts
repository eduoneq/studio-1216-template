import type { NormalizedSegment } from "@/lib/transcripts/repo";

/**
 * STT 제공자 응답 정규화 (S12-F02).
 *  - OpenAI 호환 verbose_json (Whisper·Groq·faster-whisper/Speaches): segments[{start,end,text,avg_logprob,no_speech_prob}]
 *  - diarized_json (gpt-4o-transcribe-diarize): segments[{start,end,text,speaker}]
 *  - words 만 있는 응답: 단어를 문장 단위로 묶음
 *  - SRT·VTT 문자열: 자막 큐를 문장으로
 *  - json / text: 시간 정보 없는 문장 목록 (hasTimestamps=false)
 * 시간은 모두 밀리초, offsetMs(구간 시작 시각)를 더해 원본 기준으로 맞춘다.
 */

export type SttResponseFormat = "verbose_json" | "diarized_json" | "words" | "srt" | "vtt" | "json" | "text" | "empty";

export interface NormalizedResult {
  segments: NormalizedSegment[];
  text: string;
  /** ISO-639-1 코드 (알 수 없으면 null) */
  language: string | null;
  durationMs: number | null;
  hasTimestamps: boolean;
  format: SttResponseFormat;
  /** 무음 환각(no_speech_prob 높고 avg_logprob 낮음)으로 제외한 구간 수 */
  droppedSilent: number;
}

export interface NormalizeOptions {
  /** 이 응답이 원본 오디오의 어느 시각부터인지 (분할 전사) */
  offsetMs?: number;
  /** 이 구간의 길이 — 끝 시각을 구간 안으로 제한 */
  chunkDurationMs?: number | null;
}

interface RawSegment {
  id?: unknown;
  start?: unknown;
  end?: unknown;
  text?: unknown;
  speaker?: unknown;
  avg_logprob?: unknown;
  no_speech_prob?: unknown;
  type?: unknown;
}

interface RawWord {
  start?: unknown;
  end?: unknown;
  word?: unknown;
}

const LANGUAGE_NAMES: Record<string, string> = {
  korean: "ko",
  english: "en",
  japanese: "ja",
  chinese: "zh",
  mandarin: "zh",
  cantonese: "yue",
  spanish: "es",
  french: "fr",
  german: "de",
  italian: "it",
  portuguese: "pt",
  russian: "ru",
  vietnamese: "vi",
  thai: "th",
  indonesian: "id",
  malay: "ms",
  arabic: "ar",
  hindi: "hi",
  turkish: "tr",
  dutch: "nl",
  polish: "pl",
  ukrainian: "uk",
  swedish: "sv",
  tagalog: "tl",
  filipino: "tl",
  mongolian: "mn",
};

/** "korean" / "ko" / "ko-KR" → "ko" */
export function normalizeLanguage(lang: unknown): string | null {
  if (typeof lang !== "string") return null;
  const s = lang.trim().toLowerCase();
  if (!s) return null;
  if (LANGUAGE_NAMES[s]) return LANGUAGE_NAMES[s]!;
  const m = /^([a-z]{2,3})(?:[-_][a-z0-9]+)?$/.exec(s);
  return m ? m[1]! : null;
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function cleanText(s: unknown): string {
  return typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "";
}

/** 화자 표시: "A" → "화자 A", "SPEAKER_01" → "화자 2" */
export function speakerLabel(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const s = String(raw).trim();
  if (!s) return null;
  const sp = /^speaker[_\s-]?(\d+)$/i.exec(s);
  if (sp) return `화자 ${Number(sp[1]) + 1}`;
  if (/^[A-Z]$/.test(s) || /^\d{1,2}$/.test(s)) return `화자 ${s}`;
  return s.slice(0, 60);
}

function toConfidence(avgLogprob: number | null): number | null {
  if (avgLogprob === null) return null;
  const p = Math.exp(Math.min(0, avgLogprob));
  return Math.round(Math.max(0, Math.min(1, p)) * 1000) / 1000;
}

function clampTimes(startSec: number | null, endSec: number | null, opts: NormalizeOptions): { startMs: number | null; endMs: number | null } {
  const offset = opts.offsetMs ?? 0;
  const limit = opts.chunkDurationMs ? opts.chunkDurationMs + 1_000 : null;
  const conv = (sec: number | null) => {
    if (sec === null || sec < 0) return null;
    let ms = sec * 1000;
    if (limit !== null) ms = Math.min(ms, limit);
    return Math.round(offset + ms);
  };
  const startMs = conv(startSec);
  let endMs = conv(endSec);
  if (startMs !== null && endMs !== null && endMs < startMs) endMs = startMs;
  return { startMs, endMs };
}

/** 시간 정보 없는 본문 → 문장 목록 */
export function splitSentences(text: string, maxLen = 300): string[] {
  const t = cleanText(text);
  if (!t) return [];
  const rough = t.split(/(?<=[.!?。？！…])\s+/u).flatMap((s) => s.split(/\n+/));
  const out: string[] = [];
  for (const piece of rough) {
    let p = piece.trim();
    while (p.length > maxLen) {
      // 너무 긴 문장은 쉼표·공백 근처에서 자른다
      let cut = p.lastIndexOf(", ", maxLen);
      if (cut < maxLen * 0.5) cut = p.lastIndexOf(" ", maxLen);
      if (cut < maxLen * 0.5) cut = maxLen;
      out.push(p.slice(0, cut + (p[cut] === "," ? 1 : 0)).trim());
      p = p.slice(cut + 1).trim();
    }
    if (p) {
      // 아주 짧은 조각(예: "네.")은 앞 문장과 합치지 않고 그대로 둔다 — 인터뷰 응답은 짧을 수 있다
      out.push(p);
    }
  }
  return out;
}

function fromPlainText(text: string): NormalizedSegment[] {
  return splitSentences(text).map((t) => ({ startMs: null, endMs: null, speaker: null, text: t, confidence: null }));
}

const TS = String.raw`(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?`;
const CUE_RE = new RegExp(`^\\s*${TS}\\s*-->\\s*${TS}`);

function tsToSec(h: string | undefined, m: string, s: string, frac: string | undefined): number {
  return (Number(h ?? 0) * 60 + Number(m)) * 60 + Number(s) + (frac ? Number(frac.padEnd(3, "0")) / 1000 : 0);
}

/** SRT / WebVTT 문자열 → 구간 */
export function parseSubtitles(input: string, opts: NormalizeOptions = {}): NormalizedSegment[] {
  const blocks = input.replace(/\r\n?/g, "\n").split(/\n{2,}/);
  const out: NormalizedSegment[] = [];
  for (const block of blocks) {
    const lines = block.split("\n");
    const idx = lines.findIndex((l) => CUE_RE.test(l));
    if (idx < 0) continue;
    const m = CUE_RE.exec(lines[idx]!)!;
    const start = tsToSec(m[1], m[2]!, m[3]!, m[4]);
    const end = tsToSec(m[5], m[6]!, m[7]!, m[8]);
    let speaker: string | null = null;
    const textLines = lines.slice(idx + 1).map((l) => {
      const v = /<v(?:\.[^\s>]+)*\s+([^>]+)>/.exec(l);
      if (v && !speaker) speaker = speakerLabel(v[1]);
      return l.replace(/<[^>]+>/g, "");
    });
    const text = cleanText(textLines.join(" "));
    if (!text) continue;
    out.push({ ...clampTimes(start, end, opts), speaker, text, confidence: null });
  }
  return out;
}

/** 단어 타임스탬프만 있는 응답 → 문장(문장부호·1초 이상 쉼·15초 초과 시 끊음) */
function fromWords(words: RawWord[], opts: NormalizeOptions): NormalizedSegment[] {
  const out: NormalizedSegment[] = [];
  let buf: string[] = [];
  let start: number | null = null;
  let lastEnd: number | null = null;
  const flush = () => {
    const text = cleanText(buf.join(" ").replace(/\s+([,.!?])/g, "$1"));
    if (text) out.push({ ...clampTimes(start, lastEnd, opts), speaker: null, text, confidence: null });
    buf = [];
    start = null;
  };
  for (const w of words) {
    const word = cleanText(w.word);
    const ws = num(w.start);
    const we = num(w.end);
    if (!word) continue;
    if (start !== null && ws !== null && lastEnd !== null && (ws - lastEnd > 1.0 || ws - start > 15)) flush();
    if (start === null) start = ws;
    buf.push(word);
    lastEnd = we ?? ws ?? lastEnd;
    if (/[.!?。？！]$/.test(word)) flush();
  }
  flush();
  return out;
}

/**
 * 제공자 응답(JSON 객체 또는 문자열)을 정규화한다.
 */
export function normalizeSttResponse(raw: unknown, opts: NormalizeOptions = {}): NormalizedResult {
  const empty = (format: SttResponseFormat, extra: Partial<NormalizedResult> = {}): NormalizedResult => ({
    segments: [],
    text: "",
    language: null,
    durationMs: null,
    hasTimestamps: false,
    format,
    droppedSilent: 0,
    ...extra,
  });

  if (raw === null || raw === undefined) return empty("empty");

  if (typeof raw === "string") {
    const s = raw.trim();
    if (!s) return empty("empty");
    // JSON 문자열로 온 경우(일부 서버는 content-type 없이 응답)
    if (s.startsWith("{")) {
      try {
        return normalizeSttResponse(JSON.parse(s), opts);
      } catch {
        /* 일반 텍스트로 처리 */
      }
    }
    if (s.includes("-->")) {
      const segments = parseSubtitles(s, opts);
      return {
        ...empty(s.startsWith("WEBVTT") ? "vtt" : "srt"),
        segments,
        text: segments.map((x) => x.text).join(" "),
        hasTimestamps: segments.some((x) => x.startMs !== null),
      };
    }
    const segments = fromPlainText(s);
    return { ...empty("text"), segments, text: cleanText(s) };
  }

  if (typeof raw !== "object") return empty("empty");
  const obj = raw as { text?: unknown; language?: unknown; duration?: unknown; segments?: unknown; words?: unknown };
  const language = normalizeLanguage(obj.language);
  const durSec = num(obj.duration);
  const durationMs = durSec !== null ? Math.round(durSec * 1000) : null;
  const text = cleanText(obj.text);

  if (Array.isArray(obj.segments) && obj.segments.length > 0) {
    const segs = obj.segments as RawSegment[];
    const diarized = segs.some((s) => s && (s.speaker !== undefined || s.type === "transcript.text.segment"));
    let dropped = 0;
    const out: NormalizedSegment[] = [];
    for (const s of segs) {
      if (!s || typeof s !== "object") continue;
      const t = cleanText(s.text);
      if (!t) continue;
      const avg = num(s.avg_logprob);
      const ns = num(s.no_speech_prob);
      // Whisper 자체 기준(no_speech_threshold 0.6, logprob_threshold -1.0)과 같은 무음 환각 제거
      if (ns !== null && avg !== null && ns >= 0.6 && avg <= -1.0) {
        dropped += 1;
        continue;
      }
      out.push({ ...clampTimes(num(s.start), num(s.end), opts), speaker: diarized ? speakerLabel(s.speaker) : null, text: t, confidence: toConfidence(avg) });
    }
    return {
      segments: out,
      text: text || out.map((x) => x.text).join(" "),
      language,
      durationMs,
      hasTimestamps: out.some((x) => x.startMs !== null),
      format: diarized ? "diarized_json" : "verbose_json",
      droppedSilent: dropped,
    };
  }

  if (Array.isArray(obj.words) && obj.words.length > 0) {
    const segments = fromWords(obj.words as RawWord[], opts);
    return { ...empty("words"), segments, text: text || segments.map((x) => x.text).join(" "), language, durationMs, hasTimestamps: segments.some((x) => x.startMs !== null) };
  }

  if (text) {
    return { ...empty("json"), segments: fromPlainText(text), text, language, durationMs };
  }
  return empty("empty", { language, durationMs });
}

/**
 * 브라우저 Whisper 결과(transformers.js chunks) → 구간.
 * 끝 시각이 없으면 다음 구간 시작 또는 파일 길이로 채운다.
 */
export function normalizeTimedSegments(
  input: Array<{ startMs: number | null; endMs: number | null; text: string; speaker?: string | null }>,
  durationMs: number | null,
): NormalizedSegment[] {
  const limit = durationMs && durationMs > 0 ? durationMs + 1_000 : Number.POSITIVE_INFINITY;
  const cleaned = input
    .map((s) => ({ ...s, text: cleanText(s.text) }))
    .filter((s) => s.text.length > 0)
    .map((s) => ({
      startMs: s.startMs === null || !Number.isFinite(s.startMs) || s.startMs < 0 ? null : Math.min(Math.round(s.startMs), limit),
      endMs: s.endMs === null || !Number.isFinite(s.endMs) || s.endMs < 0 ? null : Math.min(Math.round(s.endMs), limit),
      speaker: s.speaker?.trim() ? s.speaker.trim().slice(0, 60) : null,
      text: s.text,
      confidence: null,
    }));
  return cleaned.map((s, i) => {
    let endMs = s.endMs;
    if (endMs === null && s.startMs !== null) {
      const next = cleaned.slice(i + 1).find((n) => n.startMs !== null)?.startMs ?? null;
      endMs = next ?? (durationMs && durationMs > 0 ? Math.max(s.startMs, durationMs) : null);
    }
    if (endMs !== null && s.startMs !== null && endMs < s.startMs) endMs = s.startMs;
    return { ...s, endMs };
  });
}
