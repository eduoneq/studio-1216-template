/**
 * 결과 문서의 중간 표현(블록 목록). Markdown·DOCX·TXT 가 같은 구조를 갖도록 한 번만 조립하고
 * 각 형식 변환기는 블록을 그리기만 한다 (순수 모듈).
 *
 * 구성: 제목 → 기본 정보 표 → (데모·다시 만들기 권장 안내) → 요약 → 핵심 발언 → 다음 질문 → 질문하기 기록 → 전사문 전체
 * 범위(scope)에 따라 필요한 부분만 넣는다.
 */
import { basedOnDemoSources, providerLabel } from "@/lib/ai/shared";
import type { DraftReviewState, DraftSection, ExportScope, QaCitation, QuestionCategory, SegmentRef, SourceRef } from "@/lib/types";
import { EXPORT_SCOPE_INFO, type ExportOptions } from "./catalog";
import { transcriptSourceParts } from "./labels";
import { cleanLine, type ExportContext, type ExportDraft, type ExportQaEntry, type ExportTranscript } from "./model";
import { clockRange, clockTime, formatDocDate, formatDocDateTime, formatDocDuration, needsLongForm } from "./time";

export const APP_NAME = "스튜디오1216";

export type InlineTone = "muted" | "accent";

export interface Inline {
  text: string;
  bold?: boolean;
  italic?: boolean;
  tone?: InlineTone;
  /**
   * 대괄호 참조 — 출처 구간 "[00:04]"·인용 번호 "[1]". text 는 괄호 안 내용.
   * Markdown 에서 괄호는 그대로 두고 안쪽(파일명 등 사용자 입력)만 이스케이프한다.
   */
  bracket?: boolean;
}

export interface TranscriptLine {
  time: string | null;
  speaker: string | null;
  text: string;
}

export type DocBlock =
  | { kind: "heading"; level: 2 | 3; text: string }
  | { kind: "paragraph"; inlines: Inline[] }
  | { kind: "notice"; tone: "demo" | "warning"; label: string; text: string }
  | { kind: "status"; reviewed: boolean; text: string }
  | { kind: "meta"; rows: Array<{ label: string; value: string }> }
  | { kind: "bullets"; items: Inline[][] }
  | { kind: "numbered"; items: Array<{ inlines: Inline[]; detail: Inline[] }> }
  | { kind: "quote"; text: string; attribution: Inline[]; context: string | null }
  | { kind: "sources"; items: Array<{ n: number; label: string; text: string }> }
  | { kind: "transcript"; lines: TranscriptLine[] };

export interface ExportDocument {
  /** "김대표 인터뷰 — 정리 보고서" */
  title: string;
  /** "정리 보고서" */
  kindLabel: string;
  /** "스튜디오1216 · 2026.11.10 15:05 생성" */
  subtitle: string;
  /** 문서 생성 일시 표기 */
  generatedLabel: string;
  blocks: DocBlock[];
  containsDemo: boolean;
}

export const DEMO_LABEL = "데모";

export const QUESTION_CATEGORY_LABELS: Record<QuestionCategory, string> = {
  deepen: "심화",
  clarify: "명확화",
  verify: "사실 확인",
  new: "새 주제",
};

const SECTION_LABELS: Record<DraftSection, string> = { summary: "요약", keyQuotes: "핵심 발언", questionnaire: "다음 질문" };

const KIND_LABELS: Record<ExportScope, string> = {
  transcript: "전사문",
  drafts: "정리",
  qa: "질문하기 기록",
  report: "정리 보고서",
  research: "사전 리서치",
  cut: "무음 빼기",
  review: "검수·내보내기",
  pre_interview_note: "사전 인터뷰 노트",
  script: "원고",
};

type Opts = Partial<ExportOptions>;

/** 문서에서 쓰는 조회 정보 (구간 id → 현재 시각·파일명) */
interface Lookup {
  longForm: boolean;
  multiFile: boolean;
  segments: Map<string, { startMs: number | null; mediaName: string }>;
  mediaNames: Map<string, string>;
  transcriptsById: Map<string, ExportTranscript>;
}

function buildLookup(ctx: ExportContext): Lookup {
  let max = 0;
  const segments = new Map<string, { startMs: number | null; mediaName: string }>();
  const mediaNames = new Map<string, string>();
  const transcriptsById = new Map<string, ExportTranscript>();
  for (const t of ctx.transcripts) {
    mediaNames.set(t.mediaId, t.mediaName);
    transcriptsById.set(t.transcriptId, t);
    max = Math.max(max, t.durationMs ?? 0);
    for (const s of t.segments) {
      segments.set(s.id, { startMs: s.startMs, mediaName: t.mediaName });
      max = Math.max(max, s.endMs ?? 0, s.startMs ?? 0);
    }
  }
  return { longForm: needsLongForm(max), multiFile: ctx.transcripts.length > 1, segments, mediaNames, transcriptsById };
}

// ───────────────────────── 조각 ─────────────────────────

/** 출처 구간 괄호 안 내용: "00:04" (여러 파일이면 "interview-1.m4a 00:04") */
function refLabel(ref: SegmentRef, lk: Lookup): string | null {
  const seg = ref.segmentId ? lk.segments.get(ref.segmentId) : undefined;
  // 이후 문장 시간이 수정되었으면 현재 시간을 쓴다 (구간이 지워졌으면 생성 당시 시간)
  const start = seg ? (seg.startMs ?? ref.startMs) : ref.startMs;
  if (start === null) return null;
  const file = lk.multiFile ? (seg?.mediaName ?? lk.mediaNames.get(ref.mediaId) ?? null) : null;
  return `${file ? `${file} ` : ""}${clockTime(start, lk.longForm)}`;
}

/** 출처 구간 표기 "[00:04] [00:11]" — 앞에 공백 하나를 둔 조각 목록 */
function refInlines(refs: SegmentRef[], lk: Lookup, lead = " "): Inline[] {
  const labels: string[] = [];
  for (const r of refs) {
    const label = refLabel(r, lk);
    if (label && !labels.includes(label)) labels.push(label);
  }
  return labels
    .flatMap((label, i): Inline[] => [
      { text: i === 0 ? lead : " ", tone: "muted" },
      { text: label, bracket: true, tone: "muted" },
    ])
    .filter((x) => x.bracket || x.text);
}

function withRefs(text: string, refs: SegmentRef[], lk: Lookup): Inline[] {
  return [{ text }, ...refInlines(refs, lk)];
}

function reviewStatus(review: DraftReviewState, section: DraftSection, tz: string): DocBlock {
  const r = review[section];
  if (r.reviewed) {
    return { kind: "status", reviewed: true, text: `검토 완료${r.reviewedAt ? ` · ${formatDocDateTime(r.reviewedAt, tz)}` : ""} (담당자가 확인함)` };
  }
  return { kind: "status", reviewed: false, text: "검토 전 · AI가 만든 그대로예요. 쓰기 전에 내용을 확인해 주세요." };
}

function paragraphs(text: string, tone?: InlineTone): DocBlock[] {
  return text
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean)
    .map((p) => ({ kind: "paragraph", inlines: [{ text: p, tone }] }) as DocBlock);
}

function emptyNote(text: string): DocBlock {
  return { kind: "paragraph", inlines: [{ text, tone: "muted", italic: true }] };
}

function headingText(text: string, demo: boolean): string {
  return demo ? `${text} (${DEMO_LABEL})` : text;
}

export function transcriptLines(t: ExportTranscript, opts: Opts, longForm: boolean): TranscriptLine[] {
  const showTime = Boolean(opts.timestamps) && t.hasTimestamps;
  const blank = longForm ? "--:--:--" : "--:--";
  return t.segments.map((s) => ({
    time: showTime ? (s.startMs !== null ? clockTime(s.startMs, longForm) : blank) : null,
    speaker: opts.speakers && s.speaker ? cleanLine(s.speaker) : null,
    text: s.text,
  }));
}

/** "전사문 v3 · 문장 5개 · 2분 · Mock Whisper · whisper-1 · 한국어" — 내부 제공자 id·언어 코드 대신 화면과 같은 표시 이름 */
function transcriptMetaLine(t: ExportTranscript, opts: { prefix: boolean; duration: boolean } = { prefix: true, duration: true }): string {
  return [
    `${opts.prefix ? "전사문 " : ""}v${t.version}`,
    `문장 ${t.segments.length}개`,
    opts.duration ? formatDocDuration(t.durationMs) : null,
    t.hasTimestamps ? null : "문장 시간 없음",
    ...transcriptSourceParts(t, t.sttLabel),
  ]
    .filter(Boolean)
    .join(" · ");
}

function citationLabel(c: QaCitation, lk: Lookup): string {
  if (c.label) return c.label;
  const name = lk.mediaNames.get(c.mediaId) ?? "전사문";
  const range = clockRange(c.startMs, c.endMs, lk.longForm);
  return range ? `${name} · ${range}` : name;
}

function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max).join("").trimEnd()}…` : text;
}

/** 답변 블록 → 출처 번호 [1] 이 붙은 문단(조각 목록) + 출처 목록 */
function answerWithCitations(entry: ExportQaEntry, lk: Lookup): { paragraphs: Inline[][]; sources: Array<{ n: number; label: string; text: string }> } {
  const numbering = new Map<string, number>();
  const sources: Array<{ n: number; label: string; text: string }> = [];
  const paras: Inline[][] = [[]];
  const pushText = (text: string) => {
    // 빈 줄 = 문단 나눔, 한 줄 바꿈 = 공백
    text.split(/\n{2,}/).forEach((piece, i) => {
      if (i > 0) paras.push([]);
      const t = piece.replace(/\s*\n\s*/g, " ");
      if (t) paras[paras.length - 1]!.push({ text: t });
    });
  };
  for (const b of entry.answer.blocks) {
    const marks: number[] = [];
    for (const c of b.citations) {
      const key = `${c.mediaId}|${c.segmentIds.join(",")}|${c.startMs ?? ""}|${c.citedText}`;
      let n = numbering.get(key);
      if (!n) {
        n = numbering.size + 1;
        numbering.set(key, n);
        sources.push({ n, label: citationLabel(c, lk), text: truncate(cleanLine(c.citedText), 240) });
      }
      if (!marks.includes(n)) marks.push(n);
    }
    // 번호는 문장 끝 공백·줄바꿈 앞에 붙인다
    const trailing = /\s*$/.exec(b.text)?.[0] ?? "";
    pushText(b.text.slice(0, b.text.length - trailing.length));
    for (const n of marks) paras[paras.length - 1]!.push({ text: String(n), bracket: true, tone: "accent" });
    pushText(trailing);
  }
  const cleaned = paras
    .map((p) => {
      // 문단 앞뒤 공백 정리
      const out = p.filter((i) => i.bracket || i.text);
      if (out[0] && !out[0].bracket) out[0] = { ...out[0], text: out[0].text.trimStart() };
      const last = out[out.length - 1];
      if (last && !last.bracket) out[out.length - 1] = { ...last, text: last.text.trimEnd() };
      return out.filter((i) => i.bracket || i.text);
    })
    .filter((p) => p.length > 0);
  return { paragraphs: cleaned, sources };
}

// ───────────────────────── 섹션 ─────────────────────────

function summarySection(draft: ExportDraft, lk: Lookup, tz: string): DocBlock[] {
  const out: DocBlock[] = [{ kind: "heading", level: 2, text: headingText(SECTION_LABELS.summary, draft.isDemo) }, reviewStatus(draft.review, "summary", tz)];
  const s = draft.content.summary;
  if (!s) return [...out, emptyNote("요약이 아직 없어요.")];
  if (s.headline) out.push({ kind: "paragraph", inlines: [{ text: s.headline, bold: true }] });
  if (s.overview) out.push(...paragraphs(s.overview));
  if (s.keyPoints.length) {
    out.push({ kind: "heading", level: 3, text: "핵심 내용" });
    out.push({ kind: "bullets", items: s.keyPoints.map((p) => withRefs(p.text.replace(/\s*\n\s*/g, " "), p.refs, lk)) });
  }
  if (s.topics.length) out.push({ kind: "paragraph", inlines: [{ text: "주제: ", bold: true }, { text: s.topics.join(" · ") }] });
  return out;
}

function quotesSection(draft: ExportDraft, lk: Lookup, tz: string): DocBlock[] {
  const out: DocBlock[] = [{ kind: "heading", level: 2, text: headingText(SECTION_LABELS.keyQuotes, draft.isDemo) }, reviewStatus(draft.review, "keyQuotes", tz)];
  if (!draft.content.keyQuotes.length) return [...out, emptyNote("핵심 발언이 아직 없어요.")];
  for (const q of draft.content.keyQuotes) {
    const attribution: Inline[] = [{ text: q.speaker ?? "화자 미상", bold: true }, ...refInlines(q.refs, lk, " · ")];
    out.push({ kind: "quote", text: q.quote.replace(/\s*\n\s*/g, " "), attribution, context: q.context ? q.context.replace(/\s*\n\s*/g, " ") : null });
  }
  return out;
}

function questionnaireSection(draft: ExportDraft, lk: Lookup, tz: string): DocBlock[] {
  const out: DocBlock[] = [
    { kind: "heading", level: 2, text: headingText(SECTION_LABELS.questionnaire, draft.isDemo) },
    reviewStatus(draft.review, "questionnaire", tz),
  ];
  const qs = draft.content.questionnaire;
  if (!qs.length) return [...out, emptyNote("다음 질문이 아직 없어요.")];
  for (const cat of Object.keys(QUESTION_CATEGORY_LABELS) as QuestionCategory[]) {
    const items = qs.filter((q) => q.category === cat);
    if (!items.length) continue;
    out.push({ kind: "heading", level: 3, text: `${QUESTION_CATEGORY_LABELS[cat]} 질문 (${items.length})` });
    out.push({
      kind: "numbered",
      items: items.map((q) => {
        const detail: Inline[] = [];
        if (q.rationale) detail.push({ text: `의도: ${q.rationale.replace(/\s*\n\s*/g, " ")}`, tone: "muted" });
        detail.push(...refInlines(q.refs, lk, detail.length ? " " : ""));
        return { inlines: [{ text: q.question.replace(/\s*\n\s*/g, " ") }], detail };
      }),
    });
  }
  return out;
}

function qaSection(qa: ExportQaEntry[], lk: Lookup, tz: string): DocBlock[] {
  const out: DocBlock[] = [{ kind: "heading", level: 2, text: "질문하기 기록" }];
  if (!qa.length) return [...out, emptyNote("질문하기 기록이 아직 없어요.")];
  qa.forEach((q, i) => {
    out.push({ kind: "heading", level: 3, text: headingText(`Q${i + 1}. ${cleanLine(q.question)}`, q.isDemo) });
    out.push({ kind: "paragraph", inlines: [{ text: `${q.presetKey ? "추천 질문" : "직접 질문"} · ${formatDocDateTime(q.createdAt, tz)}`, tone: "muted" }] });
    const { paragraphs: paras, sources } = answerWithCitations(q, lk);
    if (!paras.length) out.push(emptyNote("답변이 비어 있어요."));
    for (const p of paras) out.push({ kind: "paragraph", inlines: p });
    if (sources.length) out.push({ kind: "sources", items: sources });
    else out.push(emptyNote("연결된 근거가 없어요."));
  });
  return out;
}

function transcriptSections(ts: ExportTranscript[], opts: Opts, lk: Lookup, withSectionHeading: boolean): DocBlock[] {
  const out: DocBlock[] = [];
  const perFileLevel: 2 | 3 = withSectionHeading ? 3 : 2;
  if (withSectionHeading) out.push({ kind: "heading", level: 2, text: "전사문 전체" });
  const showFileHeadings = withSectionHeading || ts.length > 1;
  for (const t of ts) {
    if (showFileHeadings) {
      out.push({ kind: "heading", level: perFileLevel, text: headingText(t.mediaName, t.isDemo) });
      out.push({ kind: "paragraph", inlines: [{ text: transcriptMetaLine(t), tone: "muted" }] });
    }
    out.push({ kind: "transcript", lines: transcriptLines(t, opts, lk.longForm) });
  }
  return out;
}

// ───────────────────────── 조립 ─────────────────────────

function sourceTranscriptsLabel(sources: Array<{ transcriptId: string; mediaId: string; version: number }>, lk: Lookup): string | null {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const s of sources) {
    const key = `${s.transcriptId}:${s.version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = lk.transcriptsById.get(s.transcriptId)?.mediaName ?? lk.mediaNames.get(s.mediaId) ?? "삭제된 녹음";
    parts.push(`${name} (전사문 v${s.version})`);
  }
  return parts.length ? parts.join(", ") : null;
}

/**
 * AI 결과의 근거 전사가 데모였는지 — 생성 시점에 기록한 SourceRef.isDemo 를 쓰고(나중에 실제 STT 로 다시 전사해도 유지),
 * 기록이 없는 예전 결과만 현재 전사본 상태로 판단한다 (화면 DraftDTO/QaDTO.basedOnDemo 와 같은 규칙).
 */
function basedOnDemo(sources: SourceRef[], lk: Lookup): boolean {
  return basedOnDemoSources(sources, (id) => Boolean(lk.transcriptsById.get(id)?.isDemo));
}

export function buildExportDocument(ctx: ExportContext, scope: ExportScope, opts: Opts): ExportDocument {
  const lk = buildLookup(ctx);
  const tz = ctx.timeZone;
  const includeTranscripts = scope === "transcript" || (scope === "report" && Boolean(opts.includeTranscript));
  const includeDraft = scope === "drafts" || scope === "report";
  const includeQa = scope === "qa" || scope === "report";
  const shownTranscripts = includeTranscripts ? ctx.transcripts : [];
  const draft = includeDraft ? ctx.draft : null;
  const qa = includeQa ? ctx.qa : [];

  // ── 데모 표시 (구현 원칙: 모형 결과는 문서에서도 '데모'로 표시) ──
  const demoParts: string[] = [];
  for (const t of shownTranscripts) if (t.isDemo) demoParts.push(`전사문(${t.mediaName})`);
  const draftDemoBasis = Boolean(draft && basedOnDemo(draft.sources, lk));
  if (draft) {
    if (draft.isDemo) demoParts.push("정리");
    else if (draftDemoBasis) demoParts.push("정리의 근거 전사문(데모)");
  }
  const qaDemoBasis = new Set(qa.filter((q) => basedOnDemo(q.sources, lk)).map((q) => q.id));
  const demoQa = qa.filter((q) => q.isDemo).length;
  if (demoQa) demoParts.push(`질문하기 ${demoQa}건`);
  if (qa.some((q) => !q.isDemo && qaDemoBasis.has(q.id))) demoParts.push("질문하기의 근거 전사문(데모)");
  const containsDemo = demoParts.length > 0;

  const kindLabel = KIND_LABELS[scope];
  const generatedLabel = formatDocDateTime(ctx.generatedAt, tz);
  const title = `${ctx.project.title} — ${kindLabel}${containsDemo ? ` (${DEMO_LABEL})` : ""}`;
  const subtitle = `${APP_NAME} · ${generatedLabel} 생성`;

  // ── 기본 정보 ──
  const rows: Array<{ label: string; value: string }> = [{ label: "인터뷰", value: ctx.project.title }];
  if (ctx.project.interviewee) rows.push({ label: "인터뷰이", value: ctx.project.interviewee });
  if (ctx.project.interviewer) rows.push({ label: "진행자", value: ctx.project.interviewer });
  const date = formatDocDate(ctx.project.interviewDate);
  if (date) rows.push({ label: "인터뷰 날짜", value: date });
  if (ctx.project.tags.length) rows.push({ label: "태그", value: ctx.project.tags.map((t) => `#${t}`).join(" ") });
  rows.push({ label: "문서 종류", value: `${kindLabel} · ${EXPORT_SCOPE_INFO[scope].description}` });
  if (shownTranscripts.length) {
    rows.push({
      label: shownTranscripts.length > 1 ? `녹음 (${shownTranscripts.length}개)` : "녹음",
      value: shownTranscripts.map((t) => `${t.mediaName}${t.durationMs ? ` (${formatDocDuration(t.durationMs)})` : ""}`).join(", "),
    });
    const line = (t: ExportTranscript) => transcriptMetaLine(t, { prefix: false, duration: false });
    rows.push({ label: "전사문", value: shownTranscripts.map((t) => (shownTranscripts.length > 1 ? `${t.mediaName}: ${line(t)}` : line(t))).join(" / ") });
  }
  if (draft) {
    const reviewed = (["summary", "keyQuotes", "questionnaire"] as DraftSection[]).filter((k) => draft.review[k].reviewed).length;
    // 내부 제공자 id(anthropic) 대신 화면과 같은 이름(Claude)
    const by = [draft.provider ? providerLabel(draft.provider) : null, draft.model].filter(Boolean).join(" · ");
    rows.push({
      label: "정리",
      value: [by || null, draft.generatedAt ? `${formatDocDateTime(draft.generatedAt, tz)} 생성` : null, `검토 완료 ${reviewed}/3개 항목`].filter(Boolean).join(" · "),
    });
    const basis = sourceTranscriptsLabel(draft.sources, lk);
    if (basis && !includeTranscripts) rows.push({ label: "정리 근거", value: basis });
  }
  if (includeQa) {
    rows.push({ label: "질문하기", value: `${qa.length}건` });
    const basis = sourceTranscriptsLabel(qa.flatMap((q) => q.sources), lk);
    if (basis && !includeTranscripts && scope === "qa") rows.push({ label: "질문하기 근거", value: basis });
  }
  rows.push({ label: "문서 생성", value: `${generatedLabel} · ${APP_NAME}` });
  if (containsDemo) rows.push({ label: DEMO_LABEL, value: `포함 — ${demoParts.join(", ")}` });

  const blocks: DocBlock[] = [{ kind: "meta", rows }];
  if (containsDemo) {
    blocks.push({
      kind: "notice",
      tone: "demo",
      label: DEMO_LABEL,
      text: `이 문서에는 데모 결과가 들어 있어요(${demoParts.join(", ")}). 실제 받아쓰기·AI 결과가 아니니 검수나 배포에 쓰지 마세요.`,
    });
  }
  if (draft?.stale) {
    blocks.push({
      kind: "notice",
      tone: "warning",
      label: "다시 만들기 권장",
      text: "정리를 만든 뒤 전사문이 바뀌었어요. 바뀐 전사문을 반영하려면 ‘정리’ 탭에서 다시 만들어 주세요.",
    });
  }

  if (draft) {
    // 섹션 제목의 (데모): 데모 제공자가 만들었거나 데모 전사를 근거로 만든 초안
    const d = { ...draft, isDemo: draft.isDemo || draftDemoBasis };
    blocks.push(...summarySection(d, lk, tz), ...quotesSection(d, lk, tz), ...questionnaireSection(d, lk, tz));
  } else if (scope === "report") {
    blocks.push({ kind: "heading", level: 2, text: "정리" }, emptyNote("정리(요약·핵심 발언·다음 질문)를 아직 만들지 않았어요."));
  }
  if (includeQa) blocks.push(...qaSection(qa.map((q) => (qaDemoBasis.has(q.id) ? { ...q, isDemo: true } : q)), lk, tz));
  if (shownTranscripts.length) blocks.push(...transcriptSections(shownTranscripts, opts, lk, scope === "report"));

  return { title, kindLabel, subtitle, generatedLabel, blocks, containsDemo };
}

const SECTION_BUILDERS: Record<DraftSection, (draft: ExportDraft, lk: Lookup, tz: string) => DocBlock[]> = {
  summary: summarySection,
  keyQuotes: quotesSection,
  questionnaire: questionnaireSection,
};

/**
 * 검수·내보내기(⑥): 정리의 한 구역만 담은 문서. 기본 정보·데모·다시 만들기 안내는 '정리' 문서와 같고,
 * 본문에는 고른 구역(요약·핵심 발언·다음 질문)만 들어간다.
 */
export function buildDraftSectionDocument(ctx: ExportContext, section: DraftSection): ExportDocument {
  const doc = buildExportDocument(ctx, "drafts", {});
  const draft = ctx.draft;
  if (!draft) return doc;
  const lk = buildLookup(ctx);
  const kindLabel = `${KIND_LABELS.drafts} · ${SECTION_LABELS[section]}`;
  const firstHeading = doc.blocks.findIndex((b) => b.kind === "heading");
  const head = (firstHeading < 0 ? doc.blocks : doc.blocks.slice(0, firstHeading)).map((b) =>
    b.kind === "meta" ? { ...b, rows: b.rows.map((r) => (r.label === "문서 종류" ? { ...r, value: kindLabel } : r)) } : b,
  );
  const d = { ...draft, isDemo: draft.isDemo || basedOnDemo(draft.sources, lk) };
  return {
    ...doc,
    kindLabel,
    title: `${ctx.project.title} — ${kindLabel}${doc.containsDemo ? ` (${DEMO_LABEL})` : ""}`,
    blocks: [...head, ...SECTION_BUILDERS[section](d, lk, ctx.timeZone)],
  };
}
