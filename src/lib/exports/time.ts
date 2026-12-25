/**
 * 문서용 시각 표기 (순수 함수).
 *  - 자막: SRT `HH:MM:SS,mmm` / VTT `HH:MM:SS.mmm`
 *  - 본문: `[00:04]`, 1시간 이상 녹음은 문서 전체를 `[01:02:03]` 로 맞춘다
 *  - 생성 일시: 서버 시간대와 무관하게 지정 시간대(기본 Asia/Seoul)로 표기
 */

const HOUR = 3_600_000;

function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}

function split(ms: number): { h: number; m: number; s: number; milli: number } {
  let t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / HOUR);
  t -= h * HOUR;
  const m = Math.floor(t / 60_000);
  t -= m * 60_000;
  const s = Math.floor(t / 1000);
  return { h, m, s, milli: t - s * 1000 };
}

/** SRT 타임코드: 00:01:23,456 */
export function srtTimestamp(ms: number): string {
  const { h, m, s, milli } = split(ms);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(milli, 3)}`;
}

/** WebVTT 타임코드: 00:01:23.456 */
export function vttTimestamp(ms: number): string {
  const { h, m, s, milli } = split(ms);
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(milli, 3)}`;
}

/** 본문 시각: "00:04" 또는 (longForm) "00:00:04" */
export function clockTime(ms: number, longForm = false): string {
  const { h, m, s } = split(ms);
  return longForm || h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** 시간 범위: "00:04–00:11" */
export function clockRange(startMs: number | null, endMs: number | null, longForm = false): string | null {
  if (startMs === null) return null;
  if (endMs === null || endMs <= startMs) return clockTime(startMs, longForm);
  return `${clockTime(startMs, longForm)}–${clockTime(endMs, longForm)}`;
}

/** 녹음이 1시간 이상이면 문서 전체를 시:분:초 로 맞춘다 */
export function needsLongForm(maxMs: number): boolean {
  return maxMs >= HOUR;
}

export const DEFAULT_DOC_TIMEZONE = "Asia/Seoul";

/** 문서에 찍을 시간대 — STUDIO_TIMEZONE 환경 변수(IANA 이름), 기본 Asia/Seoul */
export function resolveTimeZone(value: string | undefined | null): string {
  const tz = value?.trim();
  if (!tz) return DEFAULT_DOC_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return DEFAULT_DOC_TIMEZONE;
  }
}

function parts(ms: number, timeZone: string): Record<string, string> {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const out: Record<string, string> = {};
  for (const p of fmt.formatToParts(new Date(ms))) out[p.type] = p.value;
  return out;
}

/** "2026.11.10 15:05" (화면의 formatDateTime 과 같은 모양) */
export function formatDocDateTime(ms: number, timeZone: string = DEFAULT_DOC_TIMEZONE): string {
  const p = parts(ms, timeZone);
  return `${p.year}.${p.month}.${p.day} ${p.hour}:${p.minute}`;
}

/** "2026년 11월 3일" — YYYY-MM-DD 문자열(시간대 무관) */
export function formatDocDate(isoDate: string | null | undefined): string | null {
  if (!isoDate) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return isoDate;
  return `${Number(m[1])}년 ${Number(m[2])}월 ${Number(m[3])}일`;
}

/** 재생 시간 → "1시간 2분", "3분 20초", "45초" */
export function formatDocDuration(ms: number | null | undefined): string | null {
  if (!ms || ms <= 0) return null;
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
  if (m > 0) return s > 0 && m < 10 ? `${m}분 ${s}초` : `${m}분`;
  return `${s}초`;
}
