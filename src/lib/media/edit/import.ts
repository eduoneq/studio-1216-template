/**
 * 자막·텍스트 불러오기 (순수 모듈) — 프리미어 '자막 만들기', 클로바노트, Whisper 결과를 그대로 받는다.
 *
 * 받는 형식
 *  - SRT · WebVTT: `00:00:04,000 --> 00:00:07,500` (번호 줄·`<v 화자>`·서식 태그는 정리)
 *  - Whisper 텍스트: `[00:04.000 --> 00:07.500] 문장`
 *  - 시간 붙은 텍스트: `[00:04] 화자: 문장`, `00:04 문장`, `(00:01:02) 문장`
 *  - 클로바노트: `참석자 1 00:04` 머리 줄 + 다음 줄들이 그 사람의 말
 * 시간이 하나도 없는 글은 받지 않는다(컷을 만들 수 없다).
 */
import { cleanLine } from "@/lib/exports/model";
import { MAX_EDIT_LINES, MAX_IMPORT_CHARS, type EditLine } from "./model";

export type ImportFormat = "srt" | "vtt" | "whisper" | "timed-text" | "clova";

export const IMPORT_FORMAT_LABEL: Record<ImportFormat, string> = {
  srt: "SRT 자막",
  vtt: "VTT 자막",
  whisper: "Whisper 텍스트",
  "timed-text": "시간이 붙은 텍스트",
  clova: "클로바노트 텍스트",
};

export type ImportResult =
  | { ok: true; format: ImportFormat; lines: EditLine[]; skipped: number }
  | { ok: false; code: string; message: string };

const TIME = String.raw`(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?`;
const ARROW_LINE = new RegExp(String.raw`^\s*${TIME}\s*-->\s*${TIME}`);
const WHISPER_LINE = new RegExp(String.raw`^\s*\[\s*${TIME}\s*-->\s*${TIME}\s*\]\s*(.*)$`);
const TIMED_LINE = new RegExp(String.raw`^\s*[\[(]?\s*${TIME}\s*[\])]?\s*[-–:]?\s+(.+)$`);
const CLOVA_HEADER = new RegExp(String.raw`^\s*(.{1,30}?)\s+${TIME}\s*$`);

function toMs(h: string | undefined, m: string | undefined, s: string | undefined, frac: string | undefined): number | null {
  const mm = Number(m);
  const ss = Number(s);
  if (!Number.isFinite(mm) || !Number.isFinite(ss) || ss >= 60) return null;
  const hh = h ? Number(h) : 0;
  const ms = frac ? Number(frac.padEnd(3, "0")) : 0;
  return ((hh * 60 + mm) * 60 + ss) * 1000 + ms;
}

/** "김대표: 문장" → 화자·문장 (화자 자리가 짧은 이름일 때만) */
export function splitSpeaker(text: string): { speaker: string | null; text: string } {
  const m = /^([^:：\s][^:：]{0,15}?)\s*[:：]\s+(.+)$/.exec(text);
  if (m && !/\d{2}$/.test(m[1]!) && m[1]!.split(/\s+/).length <= 3) return { speaker: cleanLine(m[1]), text: cleanLine(m[2]) };
  return { speaker: null, text: cleanLine(text) };
}

function stripTags(s: string): { speaker: string | null; text: string } {
  const voice = /<v(?:\.[^\s>]+)?\s+([^>]+)>/.exec(s);
  const text = s.replace(/<[^>]+>/g, "").replace(/\{\\[^}]*\}/g, "");
  if (voice) return { speaker: cleanLine(voice[1]), text: cleanLine(text) };
  return splitSpeaker(text);
}

interface RawLine {
  startMs: number;
  endMs: number | null;
  speaker: string | null;
  text: string;
}

function parseCues(text: string): RawLine[] {
  const out: RawLine[] = [];
  const blocks = text.split(/\n\s*\n/);
  for (const block of blocks) {
    const rows = block.split("\n");
    const at = rows.findIndex((r) => ARROW_LINE.test(r));
    if (at < 0) continue;
    const m = ARROW_LINE.exec(rows[at]!)!;
    const start = toMs(m[1], m[2], m[3], m[4]);
    const end = toMs(m[5], m[6], m[7], m[8]);
    if (start === null) continue;
    const body = rows.slice(at + 1).map((r) => r.trim()).filter(Boolean).join(" ");
    const { speaker, text: t } = stripTags(body);
    if (!t) continue;
    out.push({ startMs: start, endMs: end !== null && end > start ? end : null, speaker, text: t });
  }
  return out;
}

function parseWhisper(rows: string[]): RawLine[] {
  const out: RawLine[] = [];
  for (const r of rows) {
    const m = WHISPER_LINE.exec(r);
    if (!m) continue;
    const start = toMs(m[1], m[2], m[3], m[4]);
    const end = toMs(m[5], m[6], m[7], m[8]);
    const { speaker, text } = splitSpeaker(m[9] ?? "");
    if (start === null || !text) continue;
    out.push({ startMs: start, endMs: end !== null && end > start ? end : null, speaker, text });
  }
  return out;
}

function parseClova(rows: string[]): RawLine[] {
  const out: RawLine[] = [];
  let current: RawLine | null = null;
  for (const r of rows) {
    const h = CLOVA_HEADER.exec(r);
    if (h && !TIMED_LINE.test(r)) {
      const start = toMs(h[2], h[3], h[4], h[5]);
      if (start !== null) {
        current = { startMs: start, endMs: null, speaker: cleanLine(h[1]), text: "" };
        out.push(current);
        continue;
      }
    }
    const t = r.trim();
    if (!t || !current) continue;
    current.text = current.text ? `${current.text} ${t}` : t;
  }
  return out.filter((l) => l.text).map((l) => ({ ...l, text: cleanLine(l.text) }));
}

function parseTimedText(rows: string[]): RawLine[] {
  const out: RawLine[] = [];
  for (const r of rows) {
    const m = TIMED_LINE.exec(r);
    if (!m) {
      // 시간 없는 줄은 앞 줄에 이어 붙인다 (한 문장이 여러 줄로 나뉜 경우)
      const t = r.trim();
      const last = out.at(-1);
      if (t && last) last.text = `${last.text} ${cleanLine(t)}`;
      continue;
    }
    const start = toMs(m[1], m[2], m[3], m[4]);
    const { speaker, text } = splitSpeaker(m[5] ?? "");
    if (start === null || !text) continue;
    out.push({ startMs: start, endMs: null, speaker, text });
  }
  return out;
}

/** 형식 고르기: 줄 모양을 세어 가장 많이 맞는 것 */
export function detectImportFormat(text: string): ImportFormat | null {
  const rows = text.split("\n");
  const count = (re: RegExp) => rows.filter((r) => re.test(r)).length;
  const whisper = count(WHISPER_LINE);
  const arrows = count(ARROW_LINE);
  if (whisper > 0 && whisper >= arrows) return "whisper";
  if (arrows > 0) return /^\s*WEBVTT/.test(text) ? "vtt" : "srt";
  const clova = rows.filter((r) => CLOVA_HEADER.test(r) && !TIMED_LINE.test(r)).length;
  const timed = count(TIMED_LINE);
  if (clova > 0 && clova >= timed) return "clova";
  if (timed > 0) return "timed-text";
  return null;
}

export function parseImport(input: string): ImportResult {
  if (input.length > MAX_IMPORT_CHARS) return { ok: false, code: "IMPORT_TOO_LARGE", message: "글이 너무 길어요. 1MB 이하의 자막·텍스트로 불러와 주세요." };
  const text = input.normalize("NFC").replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (!text.trim()) return { ok: false, code: "IMPORT_EMPTY", message: "불러올 내용이 비어 있어요." };
  const format = detectImportFormat(text);
  if (!format) {
    return {
      ok: false,
      code: "IMPORT_NO_TIMES",
      message: "시간이 없는 글이라 컷을 만들 수 없어요. SRT·VTT 자막이나 ‘[00:04] 문장’처럼 시간이 붙은 텍스트로 불러와 주세요.",
    };
  }
  const rows = text.split("\n");
  const raw = format === "srt" || format === "vtt" ? parseCues(text) : format === "whisper" ? parseWhisper(rows) : format === "clova" ? parseClova(rows) : parseTimedText(rows);
  if (!raw.length) return { ok: false, code: "IMPORT_NO_LINES", message: "자막 줄을 하나도 읽지 못했어요. 파일 형식을 확인해 주세요." };
  if (raw.length > MAX_EDIT_LINES) return { ok: false, code: "IMPORT_TOO_MANY", message: `자막 줄이 너무 많아요(${raw.length}줄). ${MAX_EDIT_LINES}줄 이하로 나눠 불러와 주세요.` };
  const lines: EditLine[] = raw.map((r, i) => ({
    id: `i${i + 1}`,
    startMs: r.startMs,
    endMs: r.endMs,
    speaker: r.speaker,
    text: r.text,
    cut: false,
    reason: null,
    by: null,
  }));
  return { ok: true, format, lines, skipped: 0 };
}

/**
 * 녹음 길이에 맞춘다: 녹음 끝 뒤에서 시작하는 줄은 버리고, 끝 시각은 녹음 끝까지로 자른다.
 * 남는 줄이 없으면 null (다른 녹음의 자막을 고른 경우).
 */
export function fitToDuration(lines: EditLine[], durationMs: number): { lines: EditLine[]; skipped: number } | null {
  if (!(durationMs > 0)) return { lines, skipped: 0 };
  const kept = lines.filter((l) => l.startMs === null || l.startMs < durationMs);
  if (!kept.length) return null;
  return {
    lines: kept.map((l, i) => ({ ...l, id: `i${i + 1}`, endMs: l.endMs !== null ? Math.min(l.endMs, durationMs) : null })),
    skipped: lines.length - kept.length,
  };
}
