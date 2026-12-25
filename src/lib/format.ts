import { format, formatDistanceToNowStrict } from "date-fns";
import { ko } from "date-fns/locale";

/** 밀리초 → "MM:SS" 또는 "H:MM:SS" (전사 타임코드) */
export function formatTimestamp(ms: number | null | undefined, opts: { withMs?: boolean; forceHours?: boolean } = {}): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "--:--";
  const neg = ms < 0;
  let t = Math.abs(Math.round(ms));
  const h = Math.floor(t / 3_600_000);
  t -= h * 3_600_000;
  const m = Math.floor(t / 60_000);
  t -= m * 60_000;
  const s = Math.floor(t / 1000);
  const rest = t - s * 1000;
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  const base = h > 0 || opts.forceHours ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  const withMs = opts.withMs ? `${base}.${pad(Math.floor(rest / 10))}` : base;
  return neg ? `-${withMs}` : withMs;
}

/**
 * "1:02:03.5", "02:03", "123.4", "2m3s" 같은 입력 → 밀리초. 해석 실패 시 null.
 */
export function parseTimestamp(input: string): number | null {
  const s = input.trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
  const hms = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(s);
  if (hms) {
    const h = Number(hms[1] ?? 0);
    const m = Number(hms[2]);
    const sec = Number(hms[3]);
    if (m >= 60 || sec >= 60) return null;
    const frac = hms[4] ? Number(hms[4].padEnd(3, "0")) : 0;
    return ((h * 60 + m) * 60 + sec) * 1000 + frac;
  }
  const unit = /^(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+(?:\.\d+)?)s)?$/i.exec(s);
  if (unit && (unit[1] || unit[2] || unit[3])) {
    return Math.round(((Number(unit[1] ?? 0) * 60 + Number(unit[2] ?? 0)) * 60 + Number(unit[3] ?? 0)) * 1000);
  }
  return null;
}

/** 재생 시간 → "1시간 2분", "3분 20초", "45초" */
export function formatDuration(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return "0초";
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
  if (m > 0) return s > 0 && m < 10 ? `${m}분 ${s}초` : `${m}분`;
  return `${s}초`;
}

export function formatDateTime(epochMs: number): string {
  return format(epochMs, "yyyy.MM.dd HH:mm", { locale: ko });
}

export function formatDate(value: number | string): string {
  const d = typeof value === "string" ? new Date(`${value}T00:00:00`) : new Date(value);
  return format(d, "yyyy년 M월 d일", { locale: ko });
}

export function formatRelative(epochMs: number): string {
  const diff = Date.now() - epochMs;
  if (diff < 45_000) return "방금 전";
  return `${formatDistanceToNowStrict(epochMs, { locale: ko })} 전`;
}

/** 숫자 0~9 의 한국어 읽기에 받침이 있는지 (영·일·삼·육·칠·팔) */
const DIGIT_BATCHIM = [true, true, false, true, false, false, true, true, true, false];

/**
 * 받침 유무로 조사를 고른다 — particle("인터뷰", "을", "를") → "를".
 * 끝 글자(따옴표·괄호는 건너뜀)가 한글·숫자가 아니면 "을(를)" 형태로 둘 다 적는다.
 */
export function particle(word: string, withBatchim: string, without: string): string {
  const last = word.trim().replace(/['"’”」』)\]]+$/u, "").slice(-1);
  if (/[0-9]/.test(last)) return DIGIT_BATCHIM[Number(last)] ? withBatchim : without;
  const code = last.charCodeAt(0);
  if (!(code >= 0xac00 && code <= 0xd7a3)) return `${withBatchim}(${without})`;
  return (code - 0xac00) % 28 !== 0 ? withBatchim : without;
}

export { formatBytes } from "@/lib/media/formats";
