/**
 * 자막 (SRT · WebVTT). 시간 정보가 없는 문장은 건너뛰고, 하나도 없으면 오류.
 *  - SRT: 번호 / `HH:MM:SS,mmm --> HH:MM:SS,mmm` / 문장, CRLF, UTF-8 BOM (Windows 플레이어 한글 호환)
 *  - VTT: `WEBVTT` 머리말, `HH:MM:SS.mmm`, 선택적으로 `<v 화자>`, LF, BOM 없음
 *  - 데모 전사는 모든 자막 줄 앞에 "[데모]" 를 붙인다 (자막만 따로 쓰여도 데모임이 보이도록)
 */
import { AppError } from "@/lib/server/errors";
import { APP_NAME, DEMO_LABEL } from "../document";
import { cleanLine, type ExportTranscript } from "../model";
import { formatDocDateTime, srtTimestamp, vttTimestamp } from "../time";
import { UTF8_BOM } from "./plain";

export const NO_TIMESTAMPS_MESSAGE = "문장 시간이 없어 자막을 만들 수 없어요";

export interface SubtitleCue {
  startMs: number;
  endMs: number;
  speaker: string | null;
  text: string;
}

/** 끝 시간이 없거나 시작과 같을 때: 다음 문장 시작 또는 글자 수로 추정 (1.5~6초) */
function estimateEnd(startMs: number, text: string, nextStart: number | null): number {
  const guess = startMs + Math.min(6000, Math.max(1500, Array.from(text).length * 90));
  return nextStart !== null && nextStart > startMs ? Math.min(guess, nextStart) : guess;
}

export function buildCues(t: ExportTranscript): SubtitleCue[] {
  const timed = t.segments
    .filter((s): s is typeof s & { startMs: number } => s.startMs !== null && Number.isFinite(s.startMs))
    .map((s, i) => ({ s, i }))
    // 편집으로 순서가 바뀐 경우도 재생 순서로 정렬 (같은 시각이면 원래 순서)
    .sort((a, b) => a.s.startMs - b.s.startMs || a.i - b.i)
    .map(({ s }) => s);
  if (!timed.length) {
    throw new AppError("NO_TIMESTAMPS", `${NO_TIMESTAMPS_MESSAGE}. TXT·DOCX로 내보내거나 ‘전사문’에서 문장 시간을 넣어 주세요.`, { status: 400 });
  }
  return timed.map((s, i) => {
    const nextStart = timed[i + 1]?.startMs ?? null;
    const start = Math.max(0, Math.round(s.startMs));
    const end = s.endMs !== null && s.endMs > start ? Math.round(s.endMs) : estimateEnd(start, s.text, nextStart);
    return { startMs: start, endMs: end, speaker: s.speaker ? cleanLine(s.speaker) : null, text: cleanLine(s.text) };
  });
}

function cueText(c: SubtitleCue, opts: { speakers: boolean; demo: boolean }): string {
  const speaker = opts.speakers && c.speaker ? `${c.speaker}: ` : "";
  // "-->" 는 자막 시간 줄로 오인될 수 있다
  return `${opts.demo ? `[${DEMO_LABEL}] ` : ""}${speaker}${c.text}`.replace(/-->/g, "→");
}

export function renderSrt(t: ExportTranscript, opts: { speakers: boolean }): string {
  const cues = buildCues(t);
  const lines: string[] = [];
  cues.forEach((c, i) => {
    lines.push(String(i + 1), `${srtTimestamp(c.startMs)} --> ${srtTimestamp(c.endMs)}`, cueText(c, { speakers: opts.speakers, demo: t.isDemo }), "");
  });
  return UTF8_BOM + lines.join("\r\n");
}

function vttEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function noteLine(text: string): string {
  return text.replace(/-->/g, "→").replace(/\s*\n\s*/g, " ");
}

export function renderVtt(t: ExportTranscript, opts: { speakers: boolean; projectTitle: string; generatedAt: number; timeZone: string }): string {
  const cues = buildCues(t);
  const note = [
    `${APP_NAME} 전사문 자막 — ${noteLine(opts.projectTitle)} / ${noteLine(t.mediaName)} (전사문 v${t.version})`,
    `생성 일시 ${formatDocDateTime(opts.generatedAt, opts.timeZone)}`,
    ...(t.isDemo ? [`${DEMO_LABEL}: 데모 결과예요. 실제 받아쓰기가 아니에요.`] : []),
  ];
  const out: string[] = ["WEBVTT", "", "NOTE", ...note, ""];
  cues.forEach((c, i) => {
    const voice = opts.speakers && c.speaker ? `<v ${vttEscape(c.speaker)}>` : "";
    const text = vttEscape(cueText({ ...c, speaker: null }, { speakers: false, demo: t.isDemo }));
    out.push(String(i + 1), `${vttTimestamp(c.startMs)} --> ${vttTimestamp(c.endMs)}`, `${voice}${text}`, "");
  });
  return out.join("\n");
}
