/**
 * 사람이 고친 줄 찾기·지키기 (순수 함수 — 화면과 서버가 같이 쓴다).
 *
 * 마지막 AI 결과와 지금 글을 줄 단위로 비교(최장 공통 부분열)해
 *  - 사람이 새로 쓰거나 고친 줄(added) — 앞 줄(anchor)과 함께
 *  - 사람이 지운 줄(removed)
 * 을 찾는다. 피드백 반영 결과에서 사람이 고친 줄이 바뀌었으면 되돌리고, 지운 줄이 다시 들어왔으면 뺀다.
 */

export interface HumanEdit {
  /** 사람이 쓴 줄 (원문 그대로) */
  line: string;
  /** 사람 글에서 바로 앞의 비어 있지 않은 줄 — 되돌릴 자리를 찾는 기준 (첫 줄이면 null) */
  anchor: string | null;
}

export interface HumanEdits {
  added: HumanEdit[];
  removed: string[];
}

/** 비교용 정규화: 앞뒤 공백·연속 공백, NFC */
export function normLine(s: string): string {
  return s.normalize("NFC").replace(/\s+/g, " ").trim();
}

function lines(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").split("\n");
}

/** a·b 의 최장 공통 부분열에 든 줄 표시 (정규화한 줄 기준, 빈 줄 제외) */
function lcsMarks(a: string[], b: string[]): { inA: boolean[]; inB: boolean[] } {
  const n = a.length;
  const m = b.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const inA = new Array<boolean>(n).fill(false);
  const inB = new Array<boolean>(m).fill(false);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      inA[i] = true;
      inB[j] = true;
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) i++;
    else j++;
  }
  return { inA, inB };
}

/** 너무 긴 글은 비교하지 않는다(줄 수 곱이 이보다 크면 빈 결과) — 원고 한 칸 6만 자 안에서는 넘지 않는다 */
const MAX_CELLS = 4_000_000;

/** 마지막 AI 결과(generated)와 지금 글(current)을 비교해 사람이 고친 줄을 찾는다 */
export function findHumanEdits(generated: string | null | undefined, current: string): HumanEdits {
  if (generated === null || generated === undefined) return { added: [], removed: [] };
  const genLines = lines(generated);
  const curLines = lines(current);
  const a = genLines.map(normLine);
  const b = curLines.map(normLine);
  if ((a.length + 1) * (b.length + 1) > MAX_CELLS) return { added: [], removed: [] };
  const { inA, inB } = lcsMarks(a, b);
  const added: HumanEdit[] = [];
  let anchor: string | null = null;
  for (let j = 0; j < b.length; j++) {
    if (!b[j]) continue;
    if (!inB[j]) added.push({ line: curLines[j]!.trim(), anchor });
    anchor = curLines[j]!.trim();
  }
  const kept = new Set(b.filter(Boolean));
  const removed: string[] = [];
  for (let i = 0; i < a.length; i++) {
    // 다른 자리로 옮긴 줄은 지운 것이 아니다
    if (a[i] && !inA[i] && !kept.has(a[i]!)) removed.push(genLines[i]!.trim());
  }
  return { added, removed };
}

/**
 * 사람이 고친 곳 수 — 한 줄을 고친 것(지운 줄과 비슷한 새 줄)은 한 곳으로 센다.
 * 새로 쓴 줄과 지운 줄은 각각 한 곳.
 */
export function countHumanEdits(generated: string | null | undefined, current: string): number {
  const e = findHumanEdits(generated, current);
  const left = [...e.removed];
  let pairs = 0;
  for (const a of e.added) {
    let best = -1;
    let bestScore = RESTORE_SIMILARITY;
    left.forEach((r, i) => {
      const score = lineSimilarity(a.line, r);
      if (score >= bestScore) {
        best = i;
        bestScore = score;
      }
    });
    if (best >= 0) {
      left.splice(best, 1);
      pairs++;
    }
  }
  return e.added.length + e.removed.length - pairs;
}

/** 두 줄의 비슷한 정도(글자 2개씩 묶음의 Dice 계수, 0..1) */
export function lineSimilarity(x: string, y: string): number {
  const a = normLine(x).replace(/\s/g, "");
  const b = normLine(y).replace(/\s/g, "");
  if (!a || !b) return 0;
  if (a === b) return 1;
  const grams = (s: string) => {
    const out = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      out.set(g, (out.get(g) ?? 0) + 1);
    }
    return out;
  };
  const ga = grams(a);
  const gb = grams(b);
  let inter = 0;
  for (const [g, c] of ga) inter += Math.min(c, gb.get(g) ?? 0);
  const total = Math.max(1, a.length - 1) + Math.max(1, b.length - 1);
  return (2 * inter) / total;
}

/** 이보다 비슷하면 'AI 가 사람이 고친 줄을 바꾼 것'으로 보고 사람 줄로 되돌린다 */
export const RESTORE_SIMILARITY = 0.5;

export interface PreserveResult {
  text: string;
  /** 되돌리거나 다시 넣은 사람 줄, 다시 뺀 지운 줄 */
  restored: string[];
  /** 되돌릴 자리를 찾지 못한 사람 줄 */
  unrestored: string[];
}

/**
 * AI 가 고친 글(next)에서 사람이 고친 줄을 지킨다.
 * 1) 사람 줄이 그대로 있으면 둔다.
 * 2) 비슷한 줄(AI 가 사람 줄을 바꾼 것)이 있으면 사람 줄로 바꾼다.
 * 3) 없으면 사람 글의 앞 줄(anchor) 바로 뒤에 다시 넣는다.
 * 4) 앞 줄도 찾지 못하면 그대로 두고 '확인 필요' 목록에 남긴다.
 * 사람이 지운 줄이 그대로 다시 들어왔으면 뺀다.
 */
export function preserveHumanEdits(next: string, edits: HumanEdits): PreserveResult {
  const out = lines(next);
  const restored: string[] = [];
  const unrestored: string[] = [];
  const protectedIdx = new Set<number>();
  const has = (line: string) => out.findIndex((l, i) => !protectedIdx.has(i) && normLine(l) === normLine(line));

  for (const e of edits.added) {
    const at = has(e.line);
    if (at >= 0) {
      protectedIdx.add(at);
      continue;
    }
    // 2) 가장 비슷한 줄
    let best = -1;
    let bestScore = 0;
    for (let i = 0; i < out.length; i++) {
      if (protectedIdx.has(i) || !normLine(out[i]!)) continue;
      const score = lineSimilarity(out[i]!, e.line);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best >= 0 && bestScore >= RESTORE_SIMILARITY) {
      const indent = /^\s*/.exec(out[best]!)?.[0] ?? "";
      out[best] = `${indent}${e.line}`;
      protectedIdx.add(best);
      restored.push(e.line);
      continue;
    }
    // 3) 앞 줄 뒤에 다시 넣기
    const anchorAt = e.anchor === null ? -1 : out.findIndex((l) => normLine(l) === normLine(e.anchor!));
    if (e.anchor === null || anchorAt >= 0) {
      const pos = anchorAt + 1;
      out.splice(pos, 0, e.line);
      // 넣은 자리 뒤의 보호 번호를 한 칸씩 민다
      const shifted = [...protectedIdx].map((i) => (i >= pos ? i + 1 : i));
      protectedIdx.clear();
      for (const i of shifted) protectedIdx.add(i);
      protectedIdx.add(pos);
      restored.push(e.line);
      continue;
    }
    unrestored.push(e.line);
  }

  for (const r of edits.removed) {
    const at = out.findIndex((l, i) => !protectedIdx.has(i) && normLine(l) === normLine(r));
    if (at >= 0) {
      out.splice(at, 1);
      const shifted = [...protectedIdx].map((i) => (i > at ? i - 1 : i));
      protectedIdx.clear();
      for (const i of shifted) protectedIdx.add(i);
      restored.push(r);
    }
  }

  return { text: out.join("\n").replace(/\n{3,}/g, "\n\n").trim(), restored, unrestored };
}
