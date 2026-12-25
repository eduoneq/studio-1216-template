/** 화면비 도우미 (서버·클라이언트 공용 순수 함수) */

export function parseRatio(r: string): number | null {
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(r.trim());
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  return w > 0 && h > 0 ? w / h : null;
}

/** 요청 화면비와 가장 가까운 지원 화면비 (예: Qwen 은 4:5 가 없어 7:9) */
export function nearestAspectRatio(requested: string, supported: string[]): string | null {
  if (supported.includes(requested)) return requested;
  const target = parseRatio(requested);
  if (target === null) return null;
  let best: string | null = null;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const s of supported) {
    const r = parseRatio(s);
    if (r === null) continue;
    const diff = Math.abs(Math.log(r / target));
    if (diff < bestDiff - 1e-9) {
      best = s;
      bestDiff = diff;
    }
  }
  return best;
}

/** "16:9" → CSS aspect-ratio 값 "16 / 9" */
export function cssAspectRatio(r: string | null | undefined): string | null {
  if (!r) return null;
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(r);
  return m ? `${m[1]} / ${m[2]}` : null;
}
