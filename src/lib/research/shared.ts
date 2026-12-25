/**
 * 과업1 준비 — 사전 리서치 공용(서버·화면) 정의: 라벨, 빈 값, 입력·공개자료·내용 검증 스키마, 정리 함수.
 * 이 파일은 server-only 를 가져오지 않는다(브라우저 번들에서도 쓴다).
 *
 * 화면 흐름(리서치·질문지): 출연자 정보 → 공개자료(직접 넣은 자료 + 웹 검색 결과, 한 목록 [1..N])
 * → 리서치 리포트(요약·타임라인·확인된 사실·인터뷰 포인트·출연자에게 확인할 것) → 질문지(단계 꼬리표·근거·채택).
 * 리포트와 질문지는 각각 승인 체크가 있고, 내용을 고치면 그 부분 승인이 풀린다.
 */
import { replaceContacts } from "@/lib/privacy/contacts";
import { customAlphabet } from "nanoid";
import { z } from "zod";
import type {
  ResearchApprovalPart,
  ResearchApprovalState,
  ResearchBasisKind,
  ResearchContent,
  ResearchFact,
  ResearchInput,
  ResearchQuestion,
  ResearchReport,
  ResearchSource,
  ResearchStage,
} from "@/lib/types";
import { MAX_RESEARCH_URLS, MAX_URL_LENGTH, checkResearchUrl, domainOf } from "./url";

export const RESEARCH_STAGES: ResearchStage[] = ["intro", "growth", "crisis", "present", "advice"];

export const STAGE_LABEL: Record<ResearchStage, string> = {
  intro: "도입",
  growth: "성장",
  crisis: "위기",
  present: "현재",
  advice: "조언",
};

export const QUESTION_COUNTS = [8, 12, 15] as const;
export const DEFAULT_QUESTION_COUNT = 8;

export const APPROVAL_PARTS: ResearchApprovalPart[] = ["report", "questions"];
export const APPROVAL_LABEL: Record<ResearchApprovalPart, string> = { report: "리포트", questions: "질문지" };
/** 승인 체크 문구 (대표님 화면 원문) */
export const APPROVAL_TEXT: Record<ResearchApprovalPart, string> = {
  report: "출처와 대조했고 리포트를 승인합니다",
  questions: "질문지를 검토했고 승인합니다",
};

/** 리포트 칸 이름 (화면·문서 공통) */
export const REPORT_LABEL = {
  summary: "요약",
  timeline: "타임라인",
  facts: "확인된 사실",
  angles: "인터뷰 포인트",
  toConfirm: "출연자에게 확인할 것",
  uncertain: "확인 필요",
} as const;

/** 웹 검색·페이지 읽기 최대 횟수 (A1) */
export const RESEARCH_MAX_SEARCHES = 8;
export const RESEARCH_MAX_FETCHES = 6;

/** 공개자료 한도 — 직접 넣은 자료 수·본문 길이, 전체(직접 + 웹) 수 */
export const MAX_MANUAL_SOURCES = 20;
export const MAX_SOURCE_BODY = 5000;
export const MAX_SOURCE_TITLE = 200;
export const MAX_SOURCES_TOTAL = 40;
/** 질문지 한도 (직접 추가 포함) */
export const MAX_QUESTIONS = 40;

export const CONTACT_NOTICE = "연락처는 AI에 보내지 않습니다.";
export const DEMO_NOTICE = "데모: AI를 쓰지 않았어요. 직접 넣은 공개자료의 문장을 그대로 옮기고, 질문은 틀로 만들었어요.";

// ───────────────────────── 빈 값 ─────────────────────────

export function emptyReport(): ResearchReport {
  return { summary: [], timeline: [], facts: [], angles: [], toConfirm: [], uncertain: [] };
}

export function emptyContent(): ResearchContent {
  return { report: emptyReport(), questions: [] };
}

export function emptyApproval(): ResearchApprovalState {
  return { report: null, questions: null };
}

/** 입력 화면의 기본값 */
export function emptyResearchInput(): ResearchInput {
  return { name: "", organization: "", field: "", topic: "", story: "", urls: [], curious: "", questionCount: DEFAULT_QUESTION_COUNT, webSearch: true };
}

/** 출연자 정보에서 리서치로 넘기는 칸 — 이름·인터뷰 주제·하고 싶은 이야기·공개 링크만 (guestForAi 와 같은 4칸, 연락처·이메일은 받지 않는다) */
export interface GuestResearchFields {
  name: string;
  topic: string;
  story: string;
  links: readonly string[];
}

/**
 * 출연자 정보가 있는 인터뷰는 이름·주제·하고 싶은 이야기·공개 링크를 출연자 정보에서 쓴다(준비 탭 한 화면에 같은 칸을 두 벌 두지 않는다).
 * 공개 링크는 공개 웹 주소만 앞에서부터 최대 MAX_RESEARCH_URLS 개 — 빠진 수를 skippedLinks 로 알려 준다.
 * 화면(미리 보기·만들기 전 검사)과 서버(미리 채움·만들기 시작)가 같은 함수를 쓴다.
 */
/** 리서치에 넘기는 '하고 싶은 이야기' 최대 글자 수(출연자 정보는 더 길 수 있어 앞부분만 쓴다) */
export const RESEARCH_STORY_MAX = 1000;

export function applyGuestFields(input: ResearchInput, guest: GuestResearchFields): { input: ResearchInput; skippedLinks: number; storyCut: boolean } {
  const urls: string[] = [];
  let skippedLinks = 0;
  for (const raw of guest.links) {
    const r = checkResearchUrl(raw);
    if (!r.ok || urls.length >= MAX_RESEARCH_URLS) {
      skippedLinks += 1;
      continue;
    }
    if (!urls.includes(r.url)) urls.push(r.url);
  }
  const story = guest.story.replace(/\r\n?/g, "\n").trim();
  return {
    input: {
      ...input,
      name: guest.name.replace(/\s+/g, " ").trim().slice(0, 60),
      topic: guest.topic.replace(/\r\n?/g, "\n").trim().slice(0, 500),
      story: story.slice(0, RESEARCH_STORY_MAX),
      urls,
    },
    skippedLinks,
    storyCut: story.length > RESEARCH_STORY_MAX,
  };
}

export function reportHasFacts(r: ResearchReport): boolean {
  return r.summary.length + r.timeline.length + r.facts.length + r.angles.length + r.toConfirm.length > 0;
}

export function reportHasContent(r: ResearchReport): boolean {
  return reportHasFacts(r) || r.uncertain.length > 0;
}

export function hasResearchContent(c: ResearchContent | null | undefined): boolean {
  return Boolean(c && (c.questions.length > 0 || reportHasContent(c.report)));
}

// ───────────────────────── 항목 id ─────────────────────────

const idGen = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 10);

/** 항목 id (rq_ 질문, rf_ 리포트 항목, rs_ 공개자료) — 브라우저·서버 공용 */
export function newResearchItemId(prefix: "rq" | "rf" | "rs" = "rq"): string {
  return `${prefix}_${idGen()}`;
}

// ───────────────────────── 연락처 가림 ─────────────────────────

/** AI 에 보내기 전 연락처·이메일을 가린다 (붙여넣은 자료·입력에 섞여 들어온 경우) — 정규식은 privacy/contacts 하나를 함께 쓴다 */
export function redactContacts(text: string): string {
  return replaceContacts(text, { email: "(이메일 가림)", phone: "(연락처 가림)" });
}

// ───────────────────────── 입력 ─────────────────────────

const line = (max: number) => z.string().max(max).transform((s) => s.replace(/\s+/g, " ").trim());
const text = (max: number) => z.string().max(max).transform((s) => s.replace(/\r\n?/g, "\n").trim());

/** 공개 링크 칸(여러 줄) → 주소 목록 — 줄바꿈·쉼표·공백으로 나눈다 */
export function parseLinks(raw: string): string[] {
  return raw
    .split(/[\n,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const InputFields = z.object({
  name: line(60).default(""),
  organization: line(80).default(""),
  field: line(120).default(""),
  topic: text(500).default(""),
  story: text(RESEARCH_STORY_MAX).default(""),
  urls: z.array(z.string().max(MAX_URL_LENGTH + 20)).max(MAX_RESEARCH_URLS, `공개 링크는 ${MAX_RESEARCH_URLS}개까지 넣을 수 있어요.`).default([]),
  curious: text(500).default(""),
  questionCount: z
    .number()
    .int()
    .refine((n) => (QUESTION_COUNTS as readonly number[]).includes(n), "질문 수는 8·12·15 중 하나예요.")
    .default(DEFAULT_QUESTION_COUNT),
  webSearch: z.boolean().default(true),
});

function checkUrls(urls: string[], ctx: z.RefinementCtx): void {
  urls.forEach((u, i) => {
    if (!u.trim()) return;
    const r = checkResearchUrl(u);
    if (!r.ok) ctx.addIssue({ code: "custom", path: ["urls", i], message: r.message });
  });
}

function normalizeUrls(v: z.output<typeof InputFields>): ResearchInput {
  return {
    ...v,
    urls: [
      ...new Set(
        v.urls
          .map((u) => u.trim())
          .filter(Boolean)
          .map((u) => {
            const r = checkResearchUrl(u);
            return r.ok ? r.url : u;
          }),
      ),
    ],
  };
}

/** 저장(PUT)용 — 아직 다 채우지 않아도 된다. 주소 형식만 검사 */
export const ResearchInputDraftSchema = InputFields.superRefine((v, ctx) => checkUrls(v.urls, ctx)).transform(normalizeUrls);

/** 리포트·질문지 만들기(POST)용 — 이름이나 소속, 주제가 있어야 한다 */
export const ResearchInputSchema = InputFields.superRefine((v, ctx) => {
  if (!v.name && !v.organization) ctx.addIssue({ code: "custom", path: ["name"], message: "출연자 이름이나 소속 중 하나는 넣어 주세요." });
  if (!v.topic) ctx.addIssue({ code: "custom", path: ["topic"], message: "인터뷰 주제를 적어 주세요." });
  checkUrls(v.urls, ctx);
}).transform(normalizeUrls);

export type ResearchInputBody = z.input<typeof ResearchInputSchema>;

// ───────────────────────── 공개자료 ─────────────────────────

const ItemId = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[A-Za-z0-9_-]+$/, "항목 id 형식이 올바르지 않아요.");
const SourceNums = z.array(z.number().int().min(1).max(999)).max(30);

export const ResearchSourceSchema = z.object({
  id: ItemId,
  n: z.number().int().min(1).max(999),
  kind: z.enum(["manual", "web"]),
  title: z.string().max(MAX_SOURCE_TITLE + 50),
  url: z.string().max(MAX_URL_LENGTH + 20),
  domain: z.string().max(200).default(""),
  pageAge: z.string().max(60).nullable().default(null),
  body: z.string().max(MAX_SOURCE_BODY + 200),
  provided: z.boolean().default(false),
});

export const ResearchSourcesSchema = z
  .array(ResearchSourceSchema)
  .max(MAX_SOURCES_TOTAL + MAX_MANUAL_SOURCES)
  .superRefine((list, ctx) => {
    if (list.filter((s) => s.kind === "manual").length > MAX_MANUAL_SOURCES) {
      ctx.addIssue({ code: "custom", message: `직접 넣는 자료는 ${MAX_MANUAL_SOURCES}개까지예요.` });
    }
    list.forEach((s, i) => {
      if (!s.url.trim()) return;
      const r = checkResearchUrl(s.url);
      if (!r.ok) ctx.addIssue({ code: "custom", path: [i, "url"], message: r.message });
    });
  });

function clipChars(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max).join("") : s;
}

/** 공개자료를 저장할 모양으로 — 번호를 지금 순서대로 1..N 으로 다시 매기고, 예전 번호 → 새 번호 표를 돌려준다 */
export function normalizeSources(list: readonly ResearchSource[]): { sources: ResearchSource[]; remap: Map<number, number> } {
  const remap = new Map<number, number>();
  const seen = new Set<string>();
  const sources: ResearchSource[] = [];
  for (const s of list) {
    const title = clipChars(s.title.replace(/\s+/g, " ").trim(), MAX_SOURCE_TITLE);
    const body = clipChars(s.body.replace(/\r\n?/g, "\n").trim(), MAX_SOURCE_BODY);
    const checked = s.url.trim() ? checkResearchUrl(s.url) : null;
    const url = checked && checked.ok ? checked.url : "";
    if (!title && !body && !url) continue;
    let id = s.id;
    if (!id || seen.has(id)) id = newResearchItemId("rs");
    seen.add(id);
    const n = sources.length + 1;
    if (!remap.has(s.n)) remap.set(s.n, n);
    sources.push({
      id,
      n,
      kind: s.kind === "web" ? "web" : "manual",
      title: title || (url ? domainOf(url) : "") || `자료 ${n}`,
      url,
      domain: url ? domainOf(url) : "",
      pageAge: s.pageAge ? s.pageAge.trim().slice(0, 60) || null : null,
      body,
      provided: s.kind === "web" && Boolean(s.provided),
    });
  }
  return { sources, remap };
}

/** 직접 넣는 자료 하나 (자료 추가) — 목록 끝에 붙여 이미 매긴 번호가 바뀌지 않게 한다 */
export function addManualSource(list: readonly ResearchSource[], item: { title: string; url: string; body: string }): ResearchSource[] {
  const url = item.url.trim();
  const checked = url ? checkResearchUrl(url) : null;
  const finalUrl = checked && checked.ok ? checked.url : "";
  return [
    ...list,
    {
      id: newResearchItemId("rs"),
      n: list.length + 1,
      kind: "manual",
      title: item.title.replace(/\s+/g, " ").trim(),
      url: finalUrl,
      domain: finalUrl ? domainOf(finalUrl) : "",
      pageAge: null,
      body: item.body.replace(/\r\n?/g, "\n").trim(),
      provided: false,
    },
  ];
}

/** 출처 번호 바꾸기 — remap 에 없는 번호(지운 자료)는 버린다 */
function remapNums(nums: readonly number[], remap: Map<number, number>): number[] {
  return [...new Set(nums.flatMap((n) => (remap.has(n) ? [remap.get(n)!] : [])))].sort((a, b) => a - b);
}

/** 리포트·질문 근거의 출처 번호를 새 번호로 바꾼다 (공개자료를 지우거나 순서가 바뀐 뒤) */
export function remapContent(content: ResearchContent, remap: Map<number, number>): ResearchContent {
  const facts = (items: ResearchFact[]) => items.map((f) => ({ ...f, sources: remapNums(f.sources, remap) }));
  const r = content.report;
  return {
    report: {
      summary: facts(r.summary),
      timeline: r.timeline.map((t) => ({ ...t, sources: remapNums(t.sources, remap) })),
      facts: facts(r.facts),
      angles: facts(r.angles),
      toConfirm: facts(r.toConfirm),
      uncertain: r.uncertain,
    },
    questions: content.questions.map((q) => {
      const sources = remapNums(q.sources, remap);
      return { ...q, sources, basisKind: q.basisKind === "source" && !sources.length && q.sources.length ? ("none" as const) : q.basisKind };
    }),
  };
}

/** 공개자료 하나 지우기 — 뒤 번호를 당기고 리포트·질문 근거 번호도 맞춘다 */
export function removeSource(sources: readonly ResearchSource[], content: ResearchContent, id: string): { sources: ResearchSource[]; content: ResearchContent } {
  const kept = sources.filter((s) => s.id !== id);
  const { sources: next, remap } = normalizeSources(kept);
  return { sources: next, content: remapContent(content, remap) };
}

/** 번호로 출처 찾기 */
export function sourceByNumber(sources: readonly ResearchSource[]): Map<number, ResearchSource> {
  return new Map(sources.map((s) => [s.n, s]));
}

export function manualSources(sources: readonly ResearchSource[]): ResearchSource[] {
  return sources.filter((s) => s.kind === "manual" && (s.body.trim() || s.title.trim()));
}

// ───────────────────────── 내용 (PUT) ─────────────────────────

const Fact = z.object({ id: ItemId, text: z.string().max(2000), sources: SourceNums });

export const ResearchQuestionSchema = z.object({
  id: ItemId,
  stage: z.enum(RESEARCH_STAGES as [ResearchStage, ...ResearchStage[]]),
  question: z.string().max(1000),
  basis: z.string().max(500).default(""),
  basisKind: z.enum(["source", "application", "none"]).default("none"),
  sources: SourceNums.default([]),
  adopted: z.boolean().default(true),
  origin: z.enum(["ai", "manual"]).default("manual"),
});

export const ResearchReportSchema = z.object({
  summary: z.array(Fact).max(20),
  timeline: z.array(z.object({ id: ItemId, period: z.string().max(60), event: z.string().max(1000), sources: SourceNums })).max(40),
  facts: z.array(Fact).max(40),
  angles: z.array(Fact).max(20),
  toConfirm: z.array(Fact).max(20),
  uncertain: z.array(z.object({ id: ItemId, text: z.string().max(2000), reason: z.string().max(500) })).max(40),
});

export const ResearchContentSchema = z.object({
  report: ResearchReportSchema,
  questions: z.array(ResearchQuestionSchema).max(MAX_QUESTIONS),
});

function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function uniqueIds<T extends { id: string }>(items: T[], prefix: "rq" | "rf"): T[] {
  const seen = new Set<string>();
  return items.map((it) => {
    let id = it.id;
    if (!id || seen.has(id)) id = newResearchItemId(prefix);
    seen.add(id);
    return { ...it, id };
  });
}

/** 출처 번호 정리 — 출처 목록 범위(1..max) 안의 번호만, 중복 없이 오름차순 */
export function cleanSourceNums(nums: readonly number[] | null | undefined, max: number): number[] {
  return [...new Set((nums ?? []).filter((n) => Number.isInteger(n) && n >= 1 && n <= max))].sort((a, b) => a - b);
}

/**
 * 저장 전 정리 — 빈 질문·빈 항목을 지우고, 출처 번호를 공개자료 범위로 자르고, id 중복을 고친다.
 * maxSource: 공개자료 개수(없으면 0 → 모든 출처 번호를 지운다)
 */
export function normalizeResearchContent(input: ResearchContent, maxSource: number): ResearchContent {
  const nums = (s: readonly number[]) => cleanSourceNums(s, maxSource);
  const facts = (items: ResearchFact[]) => uniqueIds(items.map((f) => ({ ...f, text: oneLine(f.text), sources: nums(f.sources) })).filter((f) => f.text), "rf");
  const r = input.report;
  const report: ResearchReport = {
    summary: facts(r.summary),
    timeline: uniqueIds(
      r.timeline.map((t) => ({ ...t, period: oneLine(t.period), event: oneLine(t.event), sources: nums(t.sources) })).filter((t) => t.event),
      "rf",
    ),
    facts: facts(r.facts),
    angles: facts(r.angles),
    toConfirm: facts(r.toConfirm),
    uncertain: uniqueIds(r.uncertain.map((u) => ({ ...u, text: oneLine(u.text), reason: oneLine(u.reason) })).filter((u) => u.text), "rf"),
  };
  const questions: ResearchQuestion[] = uniqueIds(
    input.questions
      .map((q) => {
        const sources = q.basisKind === "source" ? nums(q.sources) : [];
        // 출처 번호가 하나도 남지 않은 '자료 근거'는 번호 없는 근거로 (번호는 실제 출처에만)
        const basisKind: ResearchBasisKind = q.basisKind === "source" && !sources.length ? "none" : q.basisKind;
        return { ...q, question: q.question.replace(/\s+/g, " ").trim(), basis: oneLine(q.basis), basisKind, sources };
      })
      .filter((q) => q.question),
    "rq",
  );
  return { report, questions };
}

// ───────────────────────── 질문 ─────────────────────────

/** 단계 순서로 펼친 질문 목록 (같은 단계 안에서는 지금 순서 유지) */
export function questionsInStageOrder<T extends { stage: ResearchStage }>(questions: readonly T[]): T[] {
  return RESEARCH_STAGES.flatMap((stage) => questions.filter((q) => q.stage === stage));
}

/** 채택한 질문만 단계 순서로 — 바로 녹음·화상 답변·내보내기가 같은 목록을 쓴다 */
export function adoptedQuestions(questions: readonly ResearchQuestion[]): ResearchQuestion[] {
  return questionsInStageOrder(questions.filter((q) => q.adopted && q.question.trim()));
}

/** 근거 한 줄 (출처 번호 제외) — '신청서: 퇴사 후 창업' · '2023년 12평 개업' */
export function basisText(q: Pick<ResearchQuestion, "basis" | "basisKind">): string {
  if (q.basisKind === "application") return q.basis ? `신청서: ${q.basis}` : "신청서";
  return q.basis;
}

/** 질문 직접 추가 — 빈 질문 하나 (단계는 현재) */
export function newManualQuestion(stage: ResearchStage = "present"): ResearchQuestion {
  return { id: newResearchItemId("rq"), stage, question: "", basis: "", basisKind: "none", sources: [], adopted: true, origin: "manual" };
}
