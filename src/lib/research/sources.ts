/**
 * 수집 호출 응답에서 출처 모으기 (순수 모듈).
 *
 * 모으는 곳
 *  - web_search_tool_result: content 가 배열이면 각 web_search_result 의 url·title·page_age.
 *    content 가 오류 객체(web_search_tool_result_error)면 건너뛰고 오류 코드만 기록한다
 *    (서버 도구 오류는 예외가 아니라 HTTP 200 + 오류 블록으로 온다).
 *  - web_fetch_tool_result: web_fetch_result 의 url·문서 제목. 오류(web_fetch_tool_result_error)는 코드만 기록.
 *  - text 블록의 citations: web_search_result_location 의 url·title·cited_text(발췌).
 *  - 동적 필터링(caller 가 code_execution)으로 코드 실행 결과 안에 들어간 블록도 찾도록 응답 전체를 훑는다.
 * 주소는 정규화해(#조각·추적용 매개변수·www.·끝 / 제외) 중복을 없애고, 처음 나온 순서로 번호를 붙인다.
 * 담당자가 직접 넣은 자료가 앞 번호(1..M)를 쓰므로 웹 결과는 offset+1 부터 매긴다(한 목록으로 이어 매김).
 */
import type { ResearchSource } from "@/lib/types";
import { MAX_SOURCES_TOTAL, newResearchItemId } from "./shared";
import { displayUrl, domainOf, sourceKey } from "./url";

/** 웹 결과 수 한도 (직접 넣은 자료가 없을 때) — 인용·읽은 페이지·출연자 공개 링크를 먼저 남긴다 */
export const MAX_SOURCES = MAX_SOURCES_TOTAL;
const MAX_EXCERPTS = 3;
const MAX_EXCERPT_CHARS = 300;
const MAX_NOTES_CHARS = 40_000;

export interface CollectedSources {
  sources: ResearchSource[];
  /** 수집 호출이 쓴 메모 — 인용한 곳 뒤에 [번호] 를 붙인다 */
  notes: string;
  /** web_search 오류 코드 (예: max_uses_exceeded, unavailable) */
  searchErrors: string[];
  /** web_fetch 오류 코드 (예: url_not_accessible) */
  fetchErrors: string[];
  /** 응답 안의 web_search 호출 수 (usage 가 없을 때 쓴다) */
  searchCalls: number;
  /** 실제로 읽은 페이지 수 (web_fetch 성공) */
  pagesRead: number;
}

interface Candidate {
  key: string;
  url: string;
  title: string;
  pageAge: string | null;
  excerpts: string[];
  /** 인용됐거나 읽은 페이지 — 한도를 넘을 때 먼저 남긴다 */
  strong: boolean;
  order: number;
}

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  const chars = Array.from(t);
  return chars.length > max ? `${chars.slice(0, max).join("").trimEnd()}…` : t;
}

/** 응답 블록 전체를 깊이 우선으로 훑는다(배열·객체 안까지). visit 이 true 를 돌려주면 그 아래로 내려가지 않는다 */
function walk(node: unknown, visit: (o: Obj) => boolean, depth = 0): void {
  if (depth > 12) return;
  if (Array.isArray(node)) {
    for (const x of node) walk(x, visit, depth + 1);
    return;
  }
  if (!isObj(node)) return;
  if (visit(node)) return;
  for (const v of Object.values(node)) if (v !== null && typeof v === "object") walk(v, visit, depth + 1);
}

/**
 * 출처 모으기. blocks 는 수집 호출의 모든 응답(pause_turn 이어 보내기 포함)의 content 를 순서대로 이은 것.
 * providedUrls: 출연자 공개 링크 — 같은 주소에서 온 출처에 provided 표시
 * offset: 앞에 있는 직접 넣은 자료 수 — 웹 결과 번호는 offset+1 부터. limit: 웹 결과 최대 수
 */
export function collectSources(
  blocks: unknown[],
  providedUrls: readonly string[] = [],
  opts: { offset?: number; limit?: number; skipKeys?: ReadonlySet<string> } = {},
): CollectedSources {
  const offset = opts.offset ?? 0;
  const limit = Math.max(0, opts.limit ?? MAX_SOURCES);
  const byKey = new Map<string, Candidate>();
  const searchErrors: string[] = [];
  const fetchErrors: string[] = [];
  let searchCalls = 0;
  let pagesRead = 0;
  let order = 0;

  const add = (rawUrl: string, info: { title?: string; pageAge?: string | null; excerpt?: string; strong?: boolean }) => {
    const key = sourceKey(rawUrl);
    if (!key) return;
    let c = byKey.get(key);
    if (!c) {
      c = { key, url: displayUrl(rawUrl), title: "", pageAge: null, excerpts: [], strong: false, order: order++ };
      byKey.set(key, c);
    }
    const title = clip(info.title ?? "", 200);
    if (title && !c.title) c.title = title;
    if (info.pageAge && !c.pageAge) c.pageAge = clip(info.pageAge, 60);
    if (info.strong) c.strong = true;
    const ex = info.excerpt ? clip(info.excerpt, MAX_EXCERPT_CHARS) : "";
    if (ex && c.excerpts.length < MAX_EXCERPTS && !c.excerpts.includes(ex)) c.excerpts.push(ex);
  };

  walk(blocks, (o) => {
    switch (o.type) {
      case "server_tool_use":
        if (o.name === "web_search") searchCalls += 1;
        return true;
      case "web_search_tool_result": {
        const content = o.content;
        if (Array.isArray(content)) {
          for (const r of content) {
            if (isObj(r) && r.type === "web_search_result") add(str(r.url), { title: str(r.title), pageAge: typeof r.page_age === "string" ? r.page_age : null });
          }
        } else if (isObj(content)) {
          searchErrors.push(str(content.error_code) || "unknown");
        }
        return true;
      }
      case "web_fetch_tool_result": {
        const content = o.content;
        if (isObj(content) && content.type === "web_fetch_result") {
          const doc = isObj(content.content) ? content.content : null;
          pagesRead += 1;
          add(str(content.url), { title: str(doc?.title), strong: true });
        } else if (isObj(content)) {
          fetchErrors.push(str(content.error_code) || "unknown");
        }
        return true;
      }
      case "text": {
        const citations = Array.isArray(o.citations) ? o.citations : [];
        for (const c of citations) {
          if (isObj(c) && c.type === "web_search_result_location") add(str(c.url), { title: str(c.title), excerpt: str(c.cited_text), strong: true });
        }
        return true;
      }
      default:
        return false;
    }
  });

  // 한도를 넘으면 인용·읽은 페이지·담당자 주소를 먼저 남기고, 나머지는 처음 나온 순서로 채운다
  const provided = new Set(providedUrls.map((u) => sourceKey(u)).filter((k): k is string => Boolean(k)));
  // 직접 넣은 자료와 같은 주소는 웹 결과로 다시 넣지 않는다(직접 넣은 자료 번호를 쓴다)
  let list = [...byKey.values()].filter((c) => !opts.skipKeys?.has(c.key));
  if (list.length > limit) {
    const keep = [...list.filter((c) => c.strong || provided.has(c.key)), ...list.filter((c) => !(c.strong || provided.has(c.key)))].slice(0, limit);
    list = keep.sort((a, b) => a.order - b.order);
  }
  const numbers = new Map<string, number>();
  const sources: ResearchSource[] = list.map((c, i) => {
    const n = offset + i + 1;
    numbers.set(c.key, n);
    return {
      id: newResearchItemId("rs"),
      n,
      kind: "web",
      url: c.url,
      title: c.title || domainOf(c.url) || c.url,
      domain: domainOf(c.url),
      pageAge: c.pageAge,
      body: c.excerpts.join("\n"),
      provided: provided.has(c.key),
    };
  });

  return { sources, notes: buildNotes(blocks, numbers), searchErrors, fetchErrors, searchCalls, pagesRead };
}

/** 맨 위 text 블록을 이어 메모로 — 인용이 붙은 조각 끝에 [번호] */
function buildNotes(blocks: unknown[], numbers: Map<string, number>): string {
  let out = "";
  for (const b of blocks) {
    if (!isObj(b) || b.type !== "text") continue;
    out += str(b.text);
    const marks: number[] = [];
    for (const c of Array.isArray(b.citations) ? b.citations : []) {
      if (!isObj(c) || c.type !== "web_search_result_location") continue;
      const key = sourceKey(str(c.url));
      const n = key ? numbers.get(key) : undefined;
      if (n && !marks.includes(n)) marks.push(n);
    }
    if (marks.length) out += marks.map((n) => ` [${n}]`).join("");
    if (out.length > MAX_NOTES_CHARS) break;
  }
  const trimmed = out.replace(/\n{3,}/g, "\n\n").trim();
  return trimmed.length > MAX_NOTES_CHARS ? `${trimmed.slice(0, MAX_NOTES_CHARS)}…` : trimmed;
}

const PROMPT_BODY_CHARS = 3000;

/** 정리 호출에 넣을 공개자료 목록 텍스트 — 직접 넣은 자료는 본문, 웹 결과는 인용 발췌 */
export function renderSourcesForPrompt(sources: readonly ResearchSource[]): string {
  if (!sources.length) return "(공개자료 없음)";
  return sources
    .map((s) => {
      const origin = s.kind === "manual" ? "담당자가 직접 넣은 자료" : s.provided ? "웹 · 출연자 공개 링크" : "웹 검색 결과";
      const head = `[${s.n}] ${s.title}${s.url ? ` — ${s.url}` : ""} (${origin}${s.pageAge ? ` · 날짜: ${s.pageAge}` : ""})`;
      const chars = Array.from(s.body.trim());
      const body = chars.length > PROMPT_BODY_CHARS ? `${chars.slice(0, PROMPT_BODY_CHARS).join("")}…` : chars.join("");
      if (!body) return head;
      const label = s.kind === "manual" ? "내용" : "발췌";
      return `${head}\n${body
        .split("\n")
        .filter((l) => l.trim())
        .map((l) => `    ${label}: ${l.trim()}`)
        .join("\n")}`;
    })
    .join("\n");
}
