/**
 * 데모(규칙) 촬영본 편집 — AI 키가 없거나 데모 제공자일 때 쓰는 결정적 규칙 (순수 모듈).
 * 결과에는 항상 '데모'가 붙는다. 전사 줄에 있는 말만 옮기고 새 사실을 만들지 않는다.
 *
 *  - 불필요 구간: 짧은 감탄사만 있는 줄(군말), '음… 그러니까' 같은 말더듬, 바로 앞 줄과 같은 말(반복),
 *    '다시 할게요'(NG), 앞부분의 마이크·시작 확인(준비 멘트), '잠깐만요'(사담)
 *  - 하이라이트: 숫자·강조 표현이 많은 20~60초 구간 3곳
 *  - 원고: 남길 줄을 그대로 옮긴 블로그·뉴스레터·스레드 초안
 */
import { cleanLine } from "@/lib/exports/model";
import { DEMO_LABEL } from "@/lib/exports/document";
import { timedLines, type CutPick, type CutReason, type EditLine, type EditScripts } from "./model";

const FILLER_WORDS = new Set(["음", "어", "아", "에", "으", "흠", "네", "예", "응", "그", "저", "뭐", "막", "이제", "약간", "그러니까", "그니까", "뭐랄까", "근데", "자"]);

function words(text: string): string[] {
  return text
    .normalize("NFC")
    .replace(/[.,…~!?·\-"'“”‘’()[\]]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    // 음음음·어어 같은 늘인 소리는 한 낱자로
    .map((w) => w.replace(/^(.)\1+$/u, "$1").replace(/^(음|어|아|에|으|흠|네|예|응)+$/u, "$1"));
}

function compact(text: string): string {
  return text.normalize("NFC").replace(/[\s.,…~!?·\-"'“”‘’()[\]]+/g, "").toLowerCase();
}

const NG_RE = /다시\s*(?:할게요|할께요|갈게요|하겠습니다|해\s*볼게요|할게|갈게|찍을게요)|엔지|(?:^|[\s,.])NG(?:$|[\s,.])|죄송합니다[,.\s]*다시/i;
const WARMUP_RE = /녹음\s*(?:시작|들어|되고|됐|돼)|녹화\s*(?:시작|들어|되고|됐|돼)|마이크|들리(?:세요|시나요|나요|시죠)|준비\s*(?:됐|되셨|되면|되었)|시작\s*(?:할게요|하겠습니다|해\s*볼게요|합니다|할까요)|카메라|화면\s*(?:보이|나오)/;
const CHITCHAT_RE = /잠깐만요|잠시만요|물\s*좀|화장실/;
const STUTTER_START_RE = /^(?:음+|어+|아+|그+|저+)\s*[.…,~]+\s*(?:그러니까|그니까|뭐랄까|어떻게|그게|그|저)/;

/** 줄 하나의 규칙 사유 (next: 바로 다음 줄 — 같은 말을 다시 했는지) */
export function demoReasonFor(line: EditLine, next: EditLine | null, opts: { early: boolean }): CutReason | null {
  const text = cleanLine(line.text);
  const len = Array.from(compact(text)).length;
  if (!len) return null;
  const ws = words(text);
  if (len <= 12 && ws.length > 0 && ws.every((w) => FILLER_WORDS.has(w))) return "filler";
  if (NG_RE.test(text)) return "ng";
  if (opts.early && len <= 40 && WARMUP_RE.test(text)) return "warmup";
  if (len <= 25 && STUTTER_START_RE.test(text)) return "stutter";
  if (len <= 25 && ws.length >= 3 && ws[0] === ws[1] && ws[1] === ws[2]) return "stutter";
  // 같은 말을 다시 했으면 앞의 것을 뺀다(뒤가 고쳐 말한 것)
  if (next && len >= 4 && compact(next.text) === compact(text)) return "repeat";
  if (len <= 20 && CHITCHAT_RE.test(text)) return "chitchat";
  return null;
}

/** 앞부분(준비 멘트를 찾는 범위): 처음 90초 또는 처음 3줄 */
const EARLY_MS = 90_000;

export function demoCutPicks(lines: readonly EditLine[]): CutPick[] {
  const picks: CutPick[] = [];
  lines.forEach((line, i) => {
    const early = i < 3 || (line.startMs !== null && line.startMs < EARLY_MS);
    const reason = demoReasonFor(line, lines[i + 1] ?? null, { early });
    if (reason) picks.push({ line: i + 1, reason });
  });
  return picks;
}

const EMPHASIS_RE = /가장|처음|핵심|비결|중요|덕분|바뀌|이유|결국|사실|진짜|제일|꼭|덕에|달라|시작했|성공|실패|고민/g;

function lineScore(text: string): number {
  const digits = (text.match(/\d+/g) ?? []).length;
  const emphasis = (text.match(EMPHASIS_RE) ?? []).length;
  return digits * 2 + emphasis;
}

function shortTitle(text: string, max = 24): string {
  const t = cleanLine(text).replace(/[.,…~!?]+$/u, "");
  const chars = Array.from(t);
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : t;
}

export interface DemoHighlightPick {
  startLine: number;
  endLine: number;
  title: string;
  reason: string;
}

/** 숫자·강조 표현이 많은 20~60초 구간 (삭제 표시 줄은 넣지 않는다) */
export function demoHighlightPicks(lines: readonly EditLine[], durationMs?: number | null, count = 3): DemoHighlightPick[] {
  const timed = timedLines(lines, durationMs).filter((t) => !t.line.cut);
  const windows: Array<{ s: number; e: number; score: number; startMs: number; endMs: number }> = [];
  for (let a = 0; a < timed.length; a++) {
    let score = 0;
    for (let b = a; b < timed.length; b++) {
      // 사이에 삭제 줄이 끼면(원래 줄 번호가 이어지지 않으면) 창을 끊는다
      if (b > a && timed[b]!.index !== timed[b - 1]!.index + 1) break;
      score += lineScore(timed[b]!.line.text);
      const span = timed[b]!.endMs - timed[a]!.startMs;
      if (span > 60_000) break;
      if (span >= 20_000) {
        windows.push({ s: timed[a]!.index + 1, e: timed[b]!.index + 1, score, startMs: timed[a]!.startMs, endMs: timed[b]!.endMs });
        break;
      }
    }
  }
  windows.sort((x, y) => y.score - x.score || x.startMs - y.startMs);
  const out: Array<(typeof windows)[number]> = [];
  for (const w of windows) {
    if (out.length >= count) break;
    if (out.some((o) => o.startMs < w.endMs && w.startMs < o.endMs)) continue;
    out.push(w);
  }
  out.sort((x, y) => x.startMs - y.startMs);
  return out.map((w) => ({
    startLine: w.s,
    endLine: w.e,
    title: shortTitle(lines[w.s - 1]!.text),
    reason: w.score > 0 ? `${DEMO_LABEL} 규칙: 숫자·강조 표현이 ${w.score}번 나오는 구간이에요` : `${DEMO_LABEL} 규칙: 20초 이상 이어지는 구간이에요`,
  }));
}

/** 데모 원고 — 남길 줄을 그대로 옮긴다 (새 사실을 쓰지 않는다) */
export function demoScripts(lines: readonly EditLine[], title: string): EditScripts {
  const kept = lines.filter((l) => !l.cut && cleanLine(l.text)).map((l) => cleanLine(l.text));
  const note = `[${DEMO_LABEL}] 규칙으로 전사 문장을 옮겨 만든 초안이에요. AI를 연결하면 글로 다듬어 만들어요.`;
  const scored = kept.map((t, i) => ({ t, i, s: lineScore(t) })).sort((a, b) => b.s - a.s || a.i - b.i);
  const top = scored.slice(0, 5).sort((a, b) => a.i - b.i).map((x) => x.t);

  const paragraphs: string[] = [];
  for (let i = 0; i < Math.min(kept.length, 32); i += 4) paragraphs.push(kept.slice(i, i + 4).join(" "));
  const blog = [note, "", `# ${title}`, "", ...paragraphs.flatMap((p) => [p, ""])].join("\n").trim();

  const newsletter = [note, "", `${title}에서 나온 이야기를 정리했어요.`, "", ...top.map((t) => `- ${t}`), "", "전체 이야기는 영상에서 볼 수 있어요."].join("\n").trim();

  const posts = top.length ? top : kept.slice(0, 3);
  const thread = [note, "", ...posts.map((t, i) => `${i + 1}/${posts.length} ${shortTitle(t, 130)}`)].join("\n\n").trim();

  return { blog, newsletter, thread };
}
