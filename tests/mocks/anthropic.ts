import http from "node:http";
import type { AddressInfo } from "node:net";
import { mockState, readBody, sendJson, type MockRequest } from "./shared";
import { mockScriptJson } from "./anthropic-script";

/**
 * Claude Messages API 목 — POST /anthropic/v1/messages (SDK 의 beta 호출은 ?beta=true 가 붙는다)
 *
 * 모드: POST /__mock/state {service:"anthropic", mode, delayMs?, failTimes?}
 *   ok(기본)          구조화 출력(output_config.format) 요청 → 요청 본문의 문장 ID(M1-S2…)로 만든 스키마 JSON
 *                     (촬영본 편집: 자막 줄 번호 [L12 | …] 로 만든 불필요 구간·하이라이트·원고 — mockEdit)
 *                     인용 문서(citations.enabled) 요청 → 실제 블록 번호·본문으로 만든 content_block_location 인용 답변
 *                     (응답 맨 앞에는 실제 Opus 5.5 처럼 내용이 빈 thinking 블록이 온다)
 *   auth_error        401 authentication_error
 *   permission_error  403 permission_error
 *   rate_limit        429 rate_limit_error + retry-after: 1
 *   spend_limit       429 rate_limit_error + details.error_code "enforced_spend_limit_reached" (월 사용 한도)
 *   billing           402 billing_error ("credit balance is too low")
 *   credit_low        400 invalid_request_error 로 오는 같은 크레딧 부족 메시지
 *   prompt_too_long   400 invalid_request_error "prompt is too long: … tokens > … maximum"
 *   reject_fallbacks  fallbacks·server-side-fallback beta 헤더가 있으면 400 ("Unexpected value(s) … anthropic-beta"), 없으면 정상
 *   overloaded        529 overloaded_error
 *   server_error      500 api_error
 *   stream_overloaded 스트리밍 요청이면 message_start 뒤에 `event: error`(overloaded_error) — 스트림 중 오류 (비스트리밍은 정상)
 *   stream_drop       스트리밍 요청이면 message_start 뒤에 연결을 끊는다 (비스트리밍은 정상)
 *   refusal           200 + stop_reason "refusal" (stop_details.category "cyber")
 *   no_citations      인용이 하나도 없는 답변 (근거 질의)
 *   max_tokens        stop_reason "max_tokens" + 잘린 출력
 *   bad_json          구조화 출력 요청에 JSON 이 아닌 텍스트
 *   research_pause    사전 리서치 수집(web_search 도구) 첫 요청에 stop_reason "pause_turn"(검색 블록만), 이어 보내면 메모·인용으로 마침
 *   web_search_error  사전 리서치 수집에 web_search_tool_result_error(error_code "unavailable") — 출처 없음
 *   web_disabled      web_search 도구가 있는 요청을 400 ("web_search tool is not enabled …")
 *   failTimes         처음 N 번만 위 실패 모드로 응답하고 그 뒤로는 정상 응답
 *   delayMs           응답 전 대기(취소 검증) — 클라이언트가 끊으면 응답하지 않는다
 *
 * 사전 리서치(작업 research):
 *   수집 — tools 에 web_search 가 있으면 server_tool_use(web_search) + web_search_tool_result(결과 3개) +
 *          공개 링크가 있으면 server_tool_use(web_fetch) + web_fetch_tool_result, 그리고 web_search_result_location 인용이 붙은 메모.
 *          usage.server_tool_use.web_search_requests 를 채운다. 인용 주소는 끝 / 를 붙여 중복 제거를 검증한다.
 *   정리 — 구조화 출력 스키마에 report·questions 가 있으면 리포트·질문 JSON (범위 밖 출처 번호 99, 출처 없는 요약 문장·사실 포함),
 *          questions 만 있으면 질문지만(질문지 초안 만들기). 질문 근거는 자료[1] · 신청서 · 번호 없음이 번갈아 나온다.
 *
 * 스트리밍(`stream: true`, SDK 의 messages.stream()): 같은 응답을 SSE 로 보낸다 —
 *   message_start → (ping) → content_block_start / content_block_delta(text_delta·citations_delta·signature_delta) / content_block_stop
 *   → message_delta(stop_reason·stop_details·usage) → message_stop
 *
 * 실제 API(claude-opus-5-5)처럼 400 으로 거절하는 요청: thinking 비활성·예산, temperature/top_p/top_k, assistant prefill,
 * 강제 tool_choice(any/tool), 구조화 출력 + 인용 동시 사용, beta 헤더 없는 fallbacks, 잘못된 effort, max_tokens 128000 초과
 *
 * 받은 요청 기록: GET /anthropic/__requests → { requests: [{ at, path, query, headers, body }] }  (/__mock/reset 으로 비워짐)
 */

type FailMode = "auth_error" | "permission_error" | "rate_limit" | "spend_limit" | "billing" | "credit_low" | "prompt_too_long" | "overloaded" | "server_error";
type Mode =
  | "ok"
  | FailMode
  | "reject_fallbacks"
  | "stream_overloaded"
  | "stream_drop"
  | "refusal"
  | "no_citations"
  | "max_tokens"
  | "bad_json"
  | "research_pause"
  | "web_search_error"
  | "web_disabled";

interface AnthropicMockState {
  mode?: Mode;
  delayMs?: number;
  failTimes?: number;
  /** 지금까지 실패로 응답한 횟수 (failTimes 계산용) */
  failed?: number;
}

export interface RecordedAnthropicRequest {
  at: number;
  path: string;
  query: string;
  headers: { "anthropic-beta": string | null; "anthropic-version": string | null; hasApiKey: boolean; hasAuthToken: boolean };
  body: Record<string, unknown>;
}

const CREDIT_MESSAGE = "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.";

const FAIL: Record<FailMode, { status: number; type: string; message: string; headers?: Record<string, string>; details?: Record<string, unknown> }> = {
  auth_error: { status: 401, type: "authentication_error", message: "invalid x-api-key" },
  permission_error: { status: 403, type: "permission_error", message: "Your API key does not have permission to use the specified resource." },
  rate_limit: { status: 429, type: "rate_limit_error", message: "Number of request tokens has exceeded your per-minute rate limit.", headers: { "retry-after": "1" } },
  spend_limit: {
    status: 429,
    type: "rate_limit_error",
    message: "Your organization has reached its monthly usage limit for this API tier.",
    headers: { "retry-after": "1" },
    details: { error_code: "enforced_spend_limit_reached" },
  },
  billing: { status: 402, type: "billing_error", message: CREDIT_MESSAGE },
  credit_low: { status: 400, type: "invalid_request_error", message: CREDIT_MESSAGE },
  prompt_too_long: { status: 400, type: "invalid_request_error", message: "prompt is too long: 1043210 tokens > 1000000 maximum" },
  overloaded: { status: 529, type: "overloaded_error", message: "Overloaded" },
  server_error: { status: 500, type: "api_error", message: "Internal server error" },
};

let seq = 0;

function store(): RecordedAnthropicRequest[] {
  const s = (mockState["anthropic:requests"] ??= { items: [] }) as { items: RecordedAnthropicRequest[] };
  s.items ??= [];
  return s.items;
}

/** 단위 테스트용 — 기록된 요청 */
export function anthropicMockRequests(): RecordedAnthropicRequest[] {
  return store();
}

/** 단위 테스트용 — 모드·기록 초기화 */
export function resetAnthropicMock(state: AnthropicMockState = {}): void {
  mockState.anthropic = { ...state };
  mockState["anthropic:requests"] = { items: [] };
}

function header(req: MockRequest, name: string): string | null {
  const v = req.headers[name];
  return Array.isArray(v) ? v.join(",") : (v ?? null);
}

function requestId(): string {
  seq += 1;
  return `req_mock_${Date.now().toString(36)}_${seq}`;
}

function sendError(res: http.ServerResponse, status: number, type: string, message: string, extra: Record<string, string> = {}, details?: Record<string, unknown>): void {
  const id = requestId();
  sendJson(res, status, { type: "error", error: { type, message, ...(details ? { details } : {}) }, request_id: id }, { "request-id": id, ...extra });
}

function wait(ms: number, res: http.ServerResponse): Promise<boolean> {
  return new Promise((resolve) => {
    if (!ms || ms <= 0) return resolve(true);
    let done = false;
    const t = setTimeout(() => {
      done = true;
      resolve(true);
    }, ms);
    res.on("close", () => {
      if (!done) {
        clearTimeout(t);
        resolve(false);
      }
    });
  });
}

interface ContentBlock {
  type?: string;
  text?: string;
  source?: { type?: string; content?: unknown; data?: string };
  title?: string | null;
  citations?: { enabled?: boolean } | null;
  cache_control?: unknown;
}

interface Body {
  model?: string;
  max_tokens?: number;
  stream?: boolean;
  messages?: Array<{ role?: string; content?: string | ContentBlock[] }>;
  thinking?: { type?: string; budget_tokens?: number };
  tool_choice?: { type?: string };
  output_config?: { effort?: string; format?: { type?: string; schema?: { properties?: Record<string, unknown> } } };
  fallbacks?: unknown;
  [k: string]: unknown;
}

function blocksOf(body: Body): ContentBlock[] {
  return (body.messages ?? []).flatMap((m) => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : (m.content ?? [])));
}

interface CitedDoc {
  title: string | null;
  texts: string[];
}

function citationDocs(body: Body): CitedDoc[] {
  return blocksOf(body)
    .filter((b) => b.type === "document" && b.citations?.enabled)
    .map((b) => ({
      title: b.title ?? null,
      texts: Array.isArray(b.source?.content)
        ? (b.source!.content as ContentBlock[]).filter((c) => c.type === "text").map((c) => c.text ?? "")
        : [String(b.source?.data ?? b.source?.content ?? "")],
    }));
}

/** 실제 API 가 400 으로 거절하는 요청 형태 */
function validate(body: Body, req: MockRequest): string | null {
  if (typeof body.model !== "string" || !body.model) return "model: Field required";
  if (typeof body.max_tokens !== "number") return "max_tokens: Field required";
  if (body.max_tokens > 128_000) return `max_tokens: ${body.max_tokens} > 128000, which is the maximum allowed number of output tokens for ${body.model}`;
  if (body.stream !== undefined && typeof body.stream !== "boolean") return "stream: Input should be a valid boolean";
  if (!Array.isArray(body.messages) || body.messages.length === 0) return "messages: at least one message is required";
  if (body.thinking && body.thinking.type !== "adaptive") return `thinking.type "${body.thinking.type}" is not supported for this model. Omit thinking or use adaptive, and control depth with output_config.effort.`;
  if (body.thinking && "budget_tokens" in body.thinking) return "thinking.budget_tokens is not supported for this model.";
  for (const k of ["temperature", "top_p", "top_k"]) if (k in body) return `${k}: Extra inputs are not permitted`;
  // pause_turn 이어 보내기(서버 도구 블록이 든 assistant 응답을 그대로 붙임)는 허용, 그 밖의 assistant 끝맺음은 prefill 로 거절
  const last = body.messages[body.messages.length - 1];
  if (last?.role === "assistant" && !isPauseContinuation(last.content)) return "This model does not support assistant message prefill. The conversation must end with a user message.";
  if (body.tool_choice && (body.tool_choice.type === "any" || body.tool_choice.type === "tool")) return 'tool_choice: type "tool" and "any" are not supported for this model.';
  const effort = body.output_config?.effort;
  if (effort !== undefined && !["low", "medium", "high", "xhigh", "max"].includes(effort)) return `output_config.effort: Input should be 'low', 'medium', 'high', 'xhigh' or 'max'`;
  const format = body.output_config?.format;
  if (format && format.type !== "json_schema") return "output_config.format.type: Input should be 'json_schema'";
  if (format && citationDocs(body).length) return "Citations are not supported when output_config.format is set.";
  if (body.fallbacks !== undefined && !String(header(req, "anthropic-beta") ?? "").includes("server-side-fallback-2026-07-01")) {
    return "fallbacks: this parameter requires the anthropic-beta header server-side-fallback-2026-07-01";
  }
  for (const d of citationDocs(body)) if (d.texts.some((t) => !t.trim())) return "document content blocks must have non-empty text";
  return null;
}

function isPauseContinuation(content: string | ContentBlock[] | undefined): boolean {
  return Array.isArray(content) && content.some((b) => b.type === "server_tool_use" || b.type === "web_search_tool_result" || b.type === "web_fetch_tool_result");
}

// ───────────────────────── 사전 리서치 ─────────────────────────

function userText(body: Body): string {
  return (body.messages ?? [])
    .filter((m) => m.role === "user")
    .flatMap((m) => (typeof m.content === "string" ? [m.content] : (m.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "")))
    .join("\n");
}

function researchSubject(text: string): { who: string; org: string; urls: string[] } {
  const name = /^출연자 이름: (.+)$/m.exec(text)?.[1]?.trim() ?? "";
  const org = /^소속\(가게·회사·단체\): (.+)$/m.exec(text)?.[1]?.trim() ?? "";
  const urlBlock = /공개 링크:\n((?:- .+\n?)+)/.exec(text)?.[1] ?? "";
  const urls = [...urlBlock.matchAll(/^- (https?:\/\/\S+)$/gm)].map((m) => m[1]!);
  return { who: name || org || "출연자", org, urls };
}

const MOCK_RESULTS = (who: string) => [
  { url: "https://news.example.com/articles/1001", title: `${who}, 15년째 같은 자리 — 목 기사`, page_age: "2025년 3월 2일" },
  { url: "https://blog.example.org/posts/interview-2", title: `${who} 인터뷰: 처음 시작한 이야기`, page_age: "2026년 11월 20일" },
  // www.·추적용 매개변수 — 출처 주소 정규화 검증
  { url: "https://www.example.net/profile?utm_source=mock&id=7", title: `${who} 소개`, page_age: null },
];

function searchBlocks(who: string, org: string, errorCode?: string): Array<Record<string, unknown>> {
  const id = `srvtoolu_mock_search_${seq}`;
  return [
    { type: "server_tool_use", id, name: "web_search", input: { query: [who, org].filter(Boolean).join(" ") }, caller: { type: "direct" } },
    {
      type: "web_search_tool_result",
      tool_use_id: id,
      caller: { type: "direct" },
      content: errorCode
        ? { type: "web_search_tool_result_error", error_code: errorCode }
        : MOCK_RESULTS(who).map((r, i) => ({ type: "web_search_result", ...r, encrypted_content: `enc_mock_${i + 1}` })),
    },
  ];
}

function fetchBlocks(url: string): Array<Record<string, unknown>> {
  const id = `srvtoolu_mock_fetch_${seq}`;
  return [
    { type: "server_tool_use", id, name: "web_fetch", input: { url }, caller: { type: "direct" } },
    {
      type: "web_fetch_tool_result",
      tool_use_id: id,
      caller: { type: "direct" },
      content: {
        type: "web_fetch_result",
        url,
        retrieved_at: new Date().toISOString(),
        content: { type: "document", source: { type: "text", media_type: "text/plain", data: "목 페이지 본문입니다." }, title: "목 홈페이지", citations: null },
      },
    },
  ];
}

function noteBlocks(who: string): Array<Record<string, unknown>> {
  const [a, b] = MOCK_RESULTS(who);
  return [
    { type: "text", text: "조사 메모\n- 기본 정보: ", citations: null },
    {
      type: "text",
      text: `${who}은(는) 15년째 같은 자리에서 가게를 운영하고 있다.`,
      // 끝 / 를 붙인 같은 주소 — 검색 결과와 같은 출처로 합쳐져야 한다
      citations: [{ type: "web_search_result_location", url: `${a!.url}/`, title: a!.title, cited_text: "15년째 같은 자리에서 가게를 지켜 왔다", encrypted_index: "ei_mock_1" }],
    },
    {
      type: "text",
      text: "\n- 최근 소식: 2026년 11월 지역 행사에 참여했다.",
      citations: [{ type: "web_search_result_location", url: b!.url, title: b!.title, cited_text: "지난달 지역 행사에서 시식회를 열었다", encrypted_index: "ei_mock_2" }],
    },
    { type: "text", text: "\n- 확인 필요: 이름이 같은 다른 사람이 있을 수 있다.", citations: null },
  ];
}

function researchCollect(body: Body, mode: Mode, size: number): MockMessage {
  const { who, org, urls } = researchSubject(userText(body));
  const continuing = body.messages?.[body.messages.length - 1]?.role === "assistant";
  let content: Array<Record<string, unknown>>;
  let stop = "end_turn";
  let searches = 1;
  if (mode === "web_search_error") {
    content = [...searchBlocks(who, org, "unavailable"), { type: "text", text: "웹 검색이 되지 않아 자료를 찾지 못했습니다.", citations: null }];
  } else if (mode === "research_pause" && !continuing) {
    content = searchBlocks(who, org);
    stop = "pause_turn";
  } else if (mode === "research_pause") {
    content = [...(urls[0] ? fetchBlocks(urls[0]) : []), ...noteBlocks(who)];
    searches = 0;
  } else {
    content = [...(urls[0] ? fetchBlocks(urls[0]) : []), ...searchBlocks(who, org), ...noteBlocks(who)];
  }
  const msg = message(body, content, stop, null, size);
  msg.usage.server_tool_use = { web_search_requests: searches, web_fetch_requests: content.filter((c) => c.type === "web_fetch_tool_result").length };
  return msg;
}

const STAGE_SPLIT: Record<number, string[]> = {
  8: ["intro", "intro", "growth", "crisis", "crisis", "present", "present", "advice"],
  12: ["intro", "intro", "growth", "growth", "growth", "crisis", "crisis", "crisis", "present", "present", "advice", "advice"],
  15: ["intro", "intro", "intro", "growth", "growth", "growth", "crisis", "crisis", "crisis", "crisis", "present", "present", "present", "advice", "advice"],
};
const STAGE_KO: Record<string, string> = { intro: "처음", growth: "가게가 자리 잡던", crisis: "가장 힘들던", present: "요즘", advice: "돌아보면" };

/** 질문 초안 — 세 개마다 자료 근거[1] · 신청서 근거 · 번호 없는 근거 */
function mockQuestions(who: string, count: number, s: (...nums: number[]) => number[]): Array<Record<string, unknown>> {
  const stages = STAGE_SPLIT[count] ?? STAGE_SPLIT[8]!;
  return stages.map((stage, i) => ({
    stage,
    question: `목 질문 ${i + 1}: ${who}님, ${STAGE_KO[stage]} 때 가장 기억에 남는 장면은 어떤 날이었나요?`,
    basis: i % 3 === 1 ? "퇴사 후 창업" : `목 근거 ${i + 1}`,
    basisFrom: i % 3 === 1 ? "application" : "source",
    sources: i % 3 === 0 ? s(1) : [],
  }));
}

function promptCounts(text: string): { n: number; count: number } {
  const sourcesBlock = /<sources>\n([\s\S]*?)\n<\/sources>/.exec(text)?.[1] ?? "";
  const n = [...sourcesBlock.matchAll(/^\[(\d+)\] /gm)].length;
  const count = Number(/질문 (\d+)개\(questions\)/.exec(text)?.[1] ?? 8);
  return { n, count };
}

/** 리포트 + 질문 (정리 호출) — 범위 밖 번호 99, 출처 없는 요약 문장·사실(→ 확인 필요)을 섞는다 */
function mockResearch(text: string): Record<string, unknown> {
  const { who } = researchSubject(text);
  const { n, count } = promptCounts(text);
  const s = (...nums: number[]) => (n ? nums.filter((x) => x <= n || x === 99) : []);
  return {
    report: {
      summary: [
        { text: `${who}은(는) 15년째 같은 자리에서 가게를 꾸려 왔어요.`, sources: s(1) },
        // 범위 밖 출처 번호 99 는 버려져야 한다
        { text: "최근 지역 행사에서 시식회를 열었어요.", sources: s(Math.min(2, n), 99) },
        // 출처 없는 문장 — '확인 필요'로 옮겨져야 한다
        { text: "목 출처 없는 요약 문장", sources: [] },
      ],
      timeline: [
        { period: "2011", event: "목: 지금 자리에서 가게를 열었어요", sources: s(1) },
        { period: "2026.11", event: "목: 지역 행사 시식회", sources: s(Math.min(2, n)) },
      ],
      facts: [
        { text: "목 확인된 사실: 같은 자리에서 15년째 운영", sources: s(1) },
        { text: "목 출처 없는 활동", sources: [] },
      ],
      angles: [{ text: "목 인터뷰 포인트: 15년을 버틴 비결", sources: s(1) }],
      toConfirm: [{ text: "목: 가게 이름과 얼굴을 영상에 그대로 내보내도 되는지", sources: [] }],
      uncertain: [{ text: "이름이 같은 다른 사람이 있을 수 있어요", reason: "목: 동명이인 확인 필요" }],
    },
    questions: mockQuestions(who, count, s),
  };
}

/** 질문지만 (질문지 초안 만들기) */
function mockQuestionsOnly(text: string): Record<string, unknown> {
  const { who } = researchSubject(text);
  const { n, count } = promptCounts(text);
  const s = (...nums: number[]) => (n ? nums.filter((x) => x <= n) : []);
  return { questions: mockQuestions(who, count, s).map((q, i) => ({ ...q, question: String(q.question).replace("목 질문", "목 새 질문"), basis: i % 3 === 1 ? q.basis : `목 새 근거 ${i + 1}` })) };
}

interface Line {
  key: string;
  speaker: string | null;
  text: string;
}

/** 초안 프롬프트의 "[M1-S2 | 00:04 | 김대표] 본문" 줄 */
function promptLines(body: Body): Line[] {
  const text = blocksOf(body)
    .filter((b) => b.type === "text")
    .map((b) => b.text ?? "")
    .join("\n");
  const out: Line[] = [];
  for (const m of text.matchAll(/^\[(M\d+-S\d+) \| [^|\]]+?(?: \| ([^\]]+?))?\] (.+)$/gm)) out.push({ key: m[1]!, speaker: m[2] ?? null, text: m[3]! });
  return out;
}

function mockDraft(lines: Line[], sections: string[]): Record<string, unknown> {
  const answers = lines.filter((l) => l.speaker && !/인터뷰어/.test(l.speaker));
  const pool = answers.length ? answers : lines;
  const out: Record<string, unknown> = {};
  if (sections.includes("summary")) {
    out.summary = {
      headline: "목 요약: 인터뷰 핵심 정리",
      overview: `목 응답입니다. 전사 문장 ${lines.length}개를 바탕으로 만든 개요입니다.`,
      // 첫 항목에는 전사에 없는 ID 를 섞어 '알 수 없는 ID 버리기'를 검증한다
      keyPoints: pool.slice(0, 3).map((l, i) => ({ text: `목 핵심 내용 ${i + 1}: ${l.text.slice(0, 30)}`, refs: i === 0 ? [l.key, "M9-S99"] : [l.key] })),
      topics: ["목 주제 1", "목 주제 2", "목 주제 3"],
    };
  }
  if (sections.includes("keyQuotes")) {
    out.keyQuotes = pool.slice(0, 2).map((l, i) => ({ quote: l.text, speaker: l.speaker ?? "", context: `목 맥락 ${i + 1}`, refs: [l.key] }));
  }
  if (sections.includes("questionnaire")) {
    out.questionnaire = [
      { question: "목 질문 1: 그 계기를 더 자세히 들려주실 수 있나요?", category: "deepen", rationale: "목 근거 1", refs: pool[0] ? [pool[0].key] : [] },
      { question: "목 질문 2: 언급하신 수치의 기준 시점은 언제인가요?", category: "verify", rationale: "목 근거 2", refs: pool[1] ? [pool[1].key] : [] },
      { question: "목 질문 3: 아직 이야기하지 않은 계획이 있나요?", category: "new", rationale: "목 근거 3", refs: [] },
    ];
  }
  return out;
}

interface EditLineRow {
  n: number;
  time: string;
  speaker: string;
  text: string;
}

/** 촬영본 편집 프롬프트의 "[L12 | 00:04 | 김대표] 문장" 줄 */
function editLines(body: Body): EditLineRow[] {
  const text = blocksOf(body)
    .filter((b) => b.type === "text")
    .map((b) => b.text ?? "")
    .join("\n");
  const out: EditLineRow[] = [];
  for (const m of text.matchAll(/^\[L(\d+) \| ([^|\]]+?) \| ([^\]]+?)\] (.+)$/gm)) out.push({ n: Number(m[1]), time: m[2]!, speaker: m[3]!, text: m[4]! });
  return out;
}

/**
 * 촬영본 편집 구조화 출력 (스키마 최상위 키로 구분)
 *  - picks: 짧은 감탄사·'다시 할게요' 줄 + 목록에 없는 번호 하나(서버가 버리는지 검증)
 *  - highlights: 둘째~넷째 줄 + 없는 번호 범위 하나
 *  - blog/newsletter/thread/facts: 전사에 없는 숫자(37%)와 이름(목상호)을 섞어 '확인 필요'를 검증
 */
function mockEdit(lines: EditLineRow[], sections: string[]): Record<string, unknown> | null {
  const last = lines.at(-1)?.n ?? 0;
  if (sections.includes("picks")) {
    const picks = lines
      .filter((l) => /^(음+|어+|아+|네)[\s.…,]*$/.test(l.text.trim()) || /다시 할게요/.test(l.text))
      .map((l) => ({ line: l.n, reason: /다시 할게요/.test(l.text) ? "ng" : "filler" }));
    picks.push({ line: last + 50, reason: "chitchat" });
    return { picks };
  }
  if (sections.includes("highlights")) {
    const a = lines[1] ?? lines[0];
    const b = lines[Math.min(3, lines.length - 1)] ?? a;
    const highlights = a && b ? [{ title: `목 하이라이트: ${a.text.slice(0, 16)}`, startLine: a.n, endLine: b.n, reason: "목 이유: 핵심 경험을 한 번에 말하는 구간이에요" }] : [];
    highlights.push({ title: "목 없는 구간", startLine: last + 10, endLine: last + 12, reason: "목 이유: 없는 줄" });
    return { highlights };
  }
  if (sections.includes("blog") && sections.includes("thread")) {
    const first = lines[0]?.text ?? "";
    return {
      blog: `# 목 블로그 제목\n\n${first}\n\n목상호는 매출이 37% 늘었다고 해요.`,
      newsletter: `목 뉴스레터: ${first}`,
      thread: `1/2 목 스레드 첫 글: ${first.slice(0, 40)}\n\n2/2 목 스레드 둘째 글`,
      facts: ["목상호"],
    };
  }
  return null;
}

function cite(docs: CitedDoc[], docIndex: number, start: number, end: number) {
  return {
    type: "content_block_location",
    cited_text: docs[docIndex]!.texts.slice(start, end).join(""),
    document_index: docIndex,
    document_title: docs[docIndex]!.title,
    start_block_index: start,
    end_block_index: end,
    file_id: null,
  };
}

/** 문서 0 의 블록 [1,3) 과 [3,4) 를 인용 (블록이 적으면 범위를 줄인다), 문서가 둘 이상이면 문서 1 의 첫 블록도 인용 */
function citedAnswer(docs: CitedDoc[]): unknown[] {
  const n = docs[0]!.texts.length;
  const s1 = n >= 2 ? 1 : 0;
  const e1 = Math.min(n, s1 + 2);
  const content: unknown[] = [
    { type: "text", text: "목 답변: 인터뷰이는 ", citations: null },
    { type: "text", text: "관련 내용을 이렇게 설명했습니다", citations: [cite(docs, 0, s1, e1)] },
    { type: "text", text: ". ", citations: null },
  ];
  if (e1 < n) content.push({ type: "text", text: "이어서 구체적인 사례도 들었습니다.", citations: [cite(docs, 0, e1, e1 + 1)] });
  if (docs[1]?.texts.length) content.push({ type: "text", text: " 다른 파일에서도 같은 이야기가 나옵니다.", citations: [cite(docs, 1, 0, 1)] });
  return content;
}

/** Opus 5.5 는 사고가 항상 켜져 있고 기본 display 는 omitted → 내용이 빈 thinking 블록(+서명)이 먼저 온다 */
function thinkingBlock() {
  return { type: "thinking", thinking: "", signature: `sig_mock_${seq}` };
}

interface MockMessage {
  id: string;
  type: "message";
  role: "assistant";
  model: string | undefined;
  content: Array<Record<string, unknown>>;
  stop_reason: string;
  stop_sequence: null;
  stop_details: unknown;
  container: null;
  context_management: null;
  diagnostics: null;
  usage: Record<string, unknown> & { input_tokens: number; output_tokens: number };
}

function message(body: Body, content: unknown[], stopReason = "end_turn", stopDetails: unknown = null, size = 0): MockMessage {
  seq += 1;
  const blocks = [thinkingBlock(), ...(content as Array<Record<string, unknown>>)];
  return {
    id: `msg_mock_${seq}`,
    type: "message",
    role: "assistant",
    model: body.model,
    content: blocks,
    stop_reason: stopReason,
    stop_sequence: null,
    stop_details: stopDetails,
    container: null,
    context_management: null,
    diagnostics: null,
    usage: {
      input_tokens: Math.max(1, Math.ceil(size / 4)),
      output_tokens: Math.max(1, Math.ceil(JSON.stringify(blocks).length / 4)),
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      server_tool_use: null,
      service_tier: "standard",
      output_tokens_details: { thinking_tokens: 1 },
    },
  };
}

/** 문자열을 몇 조각으로 (스트림 text_delta) */
function pieces(text: string, n = 3): string[] {
  if (text.length <= n) return [text];
  const size = Math.ceil(text.length / n);
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

/** 같은 메시지를 SSE 이벤트로 보낸다 (실제 Messages API 스트리밍 순서) */
function sendStream(
  res: http.ServerResponse,
  msg: MockMessage,
  headers: Record<string, string>,
  opts: { errorAfterStart?: { type: string; message: string }; dropAfterStart?: boolean } = {},
): void {
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", connection: "keep-alive", ...headers });
  const send = (event: string, data: Record<string, unknown>) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
  const { content, stop_reason, stop_sequence, stop_details, usage, ...rest } = msg;
  send("message_start", {
    message: { ...rest, content: [], stop_reason: null, stop_sequence: null, stop_details: null, usage: { ...usage, output_tokens: 1 } },
  });
  if (opts.errorAfterStart) {
    send("error", { error: opts.errorAfterStart });
    res.end();
    return;
  }
  if (opts.dropAfterStart) {
    // 응답 도중 연결이 끊긴 경우 (프록시 시간 제한·네트워크 문제)
    setTimeout(() => res.socket?.destroy(), 20);
    return;
  }
  res.write("event: ping\ndata: {\"type\": \"ping\"}\n\n");
  content.forEach((block, index) => {
    if (block.type === "thinking") {
      send("content_block_start", { index, content_block: { type: "thinking", thinking: "", signature: "" } });
      send("content_block_delta", { index, delta: { type: "signature_delta", signature: String(block.signature ?? "") } });
      send("content_block_stop", { index });
      return;
    }
    if (block.type === "server_tool_use") {
      send("content_block_start", { index, content_block: { ...block, input: {} } });
      send("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input ?? {}) } });
      send("content_block_stop", { index });
      return;
    }
    if (block.type === "web_search_tool_result" || block.type === "web_fetch_tool_result") {
      // 서버 도구 결과는 시작 이벤트에 블록 전체가 온다
      send("content_block_start", { index, content_block: block });
      send("content_block_stop", { index });
      return;
    }
    if (block.type !== "text") return;
    const citations = Array.isArray(block.citations) ? (block.citations as unknown[]) : null;
    send("content_block_start", { index, content_block: { type: "text", text: "", citations: citations ? [] : null } });
    for (const p of pieces(String(block.text ?? ""))) send("content_block_delta", { index, delta: { type: "text_delta", text: p } });
    for (const c of citations ?? []) send("content_block_delta", { index, delta: { type: "citations_delta", citation: c } });
    send("content_block_stop", { index });
  });
  send("message_delta", {
    delta: { stop_reason, stop_sequence, stop_details, container: null },
    usage: {
      output_tokens: usage.output_tokens,
      input_tokens: usage.input_tokens,
      cache_creation_input_tokens: usage.cache_creation_input_tokens,
      cache_read_input_tokens: usage.cache_read_input_tokens,
      server_tool_use: usage.server_tool_use ?? null,
      output_tokens_details: usage.output_tokens_details,
    },
  });
  send("message_stop", {});
  res.end();
}

export async function handleAnthropic(req: MockRequest, res: http.ServerResponse): Promise<void> {
  if (req.path === "/__requests") return sendJson(res, 200, { requests: store() });
  if (req.method !== "POST" || req.path !== "/v1/messages") return sendError(res, 404, "not_found_error", `Unknown route ${req.method} ${req.path}`);

  let body: Body;
  try {
    body = JSON.parse(req.body.toString("utf8") || "{}") as Body;
  } catch {
    return sendError(res, 400, "invalid_request_error", "Request body is not valid JSON");
  }
  store().push({
    at: Date.now(),
    path: req.path,
    query: req.url.search,
    headers: {
      "anthropic-beta": header(req, "anthropic-beta"),
      "anthropic-version": header(req, "anthropic-version"),
      hasApiKey: Boolean(header(req, "x-api-key")),
      hasAuthToken: Boolean(header(req, "authorization")),
    },
    body,
  });

  const st = (mockState.anthropic ??= {}) as AnthropicMockState;
  if (st.delayMs && !(await wait(st.delayMs, res))) return;

  if (!header(req, "x-api-key") && !header(req, "authorization")) {
    return sendError(res, 401, "authentication_error", "x-api-key header is required");
  }
  const mode: Mode = st.mode ?? "ok";
  if (mode === "reject_fallbacks" && (body.fallbacks !== undefined || String(header(req, "anthropic-beta") ?? "").includes("server-side-fallback"))) {
    return sendError(
      res,
      400,
      "invalid_request_error",
      "Unexpected value(s) `server-side-fallback-2026-07-01` for the `anthropic-beta` header. Please consult our documentation at docs.claude.com or try again without the header.",
    );
  }
  const invalid = validate(body, req);
  if (invalid) return sendError(res, 400, "invalid_request_error", invalid);
  const webTools = Array.isArray(body.tools) && (body.tools as Array<{ name?: string }>).some((t) => t.name === "web_search");
  if (mode === "web_disabled" && webTools) {
    return sendError(res, 400, "invalid_request_error", "web_search tool is not enabled for this organization. An administrator can enable web search in the Claude Console privacy settings.");
  }

  if (mode in FAIL) {
    const failing = st.failTimes === undefined || (st.failed ?? 0) < st.failTimes;
    if (failing) {
      st.failed = (st.failed ?? 0) + 1;
      const f = FAIL[mode as FailMode];
      return sendError(res, f.status, f.type, f.message, f.headers, f.details);
    }
  }

  const size = req.body.length;
  const id = requestId();
  const respond = (msg: MockMessage) => {
    if (body.stream === true) {
      return sendStream(res, msg, { "request-id": id }, {
        errorAfterStart: mode === "stream_overloaded" ? { type: "overloaded_error", message: "Overloaded" } : undefined,
        dropAfterStart: mode === "stream_drop",
      });
    }
    return sendJson(res, 200, msg, { "request-id": id });
  };
  // ④ 원고(촬영 대본·기사 초안) — tests/mocks/anthropic-script.ts
  const scriptJson = mode === "refusal" ? null : mockScriptJson(body.output_config?.format?.schema?.properties, blocksOf(body).filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n"));
  if (scriptJson) {
    if (mode === "max_tokens") return respond(message(body, [{ type: "text", text: scriptJson.slice(0, Math.floor(scriptJson.length / 2)), citations: null }], "max_tokens", null, size));
    if (mode === "bad_json") return respond(message(body, [{ type: "text", text: "이것은 JSON 이 아닙니다.", citations: null }], "end_turn", null, size));
    return respond(message(body, [{ type: "text", text: scriptJson, citations: null }], "end_turn", null, size));
  }

  if (mode === "refusal") {
    return respond(message(body, [], "refusal", { type: "refusal", category: "cyber", explanation: "목 거절: 정책상 처리하지 않는 요청입니다." }, size));
  }

  if (webTools) {
    const failing = mode === "web_search_error" && (st.failTimes === undefined || (st.failed ?? 0) < st.failTimes);
    if (failing) st.failed = (st.failed ?? 0) + 1;
    return respond(researchCollect(body, failing ? "web_search_error" : mode === "web_search_error" ? "ok" : mode, size));
  }

  const format = body.output_config?.format;
  if (format) {
    const sections = Object.keys(format.schema?.properties ?? {});
    const research = sections.includes("report") && sections.includes("questions");
    const questionsOnly = sections.length === 1 && sections[0] === "questions";
    const json = JSON.stringify(mockEdit(editLines(body), sections) ?? (research ? mockResearch(userText(body)) : questionsOnly ? mockQuestionsOnly(userText(body)) : mockDraft(promptLines(body), sections)));
    if (mode === "max_tokens") return respond(message(body, [{ type: "text", text: json.slice(0, Math.floor(json.length / 2)), citations: null }], "max_tokens", null, size));
    if (mode === "bad_json") return respond(message(body, [{ type: "text", text: "이것은 JSON 이 아닙니다.", citations: null }], "end_turn", null, size));
    return respond(message(body, [{ type: "text", text: json, citations: null }], "end_turn", null, size));
  }

  const docs = citationDocs(body);
  if (docs.length && docs[0]!.texts.length) {
    if (mode === "max_tokens") return respond(message(body, [{ type: "text", text: "목 답변: 인터뷰이는", citations: null }], "max_tokens", null, size));
    if (mode === "no_citations") return respond(message(body, [{ type: "text", text: "목 답변: 전사에서 관련 내용을 찾지 못했습니다.", citations: null }], "end_turn", null, size));
    return respond(message(body, citedAnswer(docs), "end_turn", null, size));
  }

  return respond(message(body, [{ type: "text", text: "목 응답입니다.", citations: null }], "end_turn", null, size));
}

/**
 * 단위 테스트용 독립 목 서버 (임의 포트). 반환 url 을 ANTHROPIC_BASE_URL 로 쓰면 된다.
 */
export async function startAnthropicMockServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const [, service, ...rest] = url.pathname.split("/");
      if (service !== "anthropic") return sendJson(res, 404, { error: "unknown mock service" });
      const mreq: MockRequest = { method: req.method ?? "GET", path: "/" + rest.join("/"), url, headers: req.headers, body: await readBody(req), port: 0 };
      await handleAnthropic(mreq, res);
    } catch (err) {
      sendJson(res, 500, { error: String(err) });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/anthropic`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
