/**
 * 사전 리서치 내보내기 (범위 research) — 리서치 리포트·질문지(채택한 질문만)·공개자료를 내보내기 중간 표현(ExportDocument)으로 조립한다.
 * DOCX·Markdown·TXT 는 기존 변환기가 그대로 그리고, JSON 은 renderResearchJson 이 만든다 (순수 모듈).
 * 데모면 제목·파일 이름·안내에 '데모'를 넣는다. 리포트·질문지마다 승인 상태를 적고, 문서 끝에 '출처'(번호·제목·주소)를 둔다.
 */
import { providerLabel } from "@/lib/ai/shared";
import { AppError } from "@/lib/server/errors";
import { APP_NAME, DEMO_LABEL, type DocBlock, type ExportDocument, type Inline } from "@/lib/exports/document";
import { cleanLine, type ExportContext } from "@/lib/exports/model";
import { formatDocDate, formatDocDateTime } from "@/lib/exports/time";
import type { ResearchApprovalPart, ResearchApprovalState, ResearchContent, ResearchInput, ResearchSource, ResearchStatus } from "@/lib/types";
import { DEMO_NOTICE, REPORT_LABEL, STAGE_LABEL, adoptedQuestions, basisText, hasResearchContent, reportHasContent } from "./shared";

export const RESEARCH_KIND_LABEL = "사전 리서치";
export const RESEARCH_EXPORT_SCHEMA = "studio1216.research/v2";

/** 내보내기에 쓰는 리서치 데이터 (저장소가 채운다) */
export interface ExportResearch {
  status: ResearchStatus;
  input: ResearchInput;
  content: ResearchContent;
  sources: ResearchSource[];
  isDemo: boolean;
  provider: string | null;
  model: string | null;
  searchCount: number;
  fetchCount: number;
  approval: ResearchApprovalState;
  generatedAt: number | null;
  updatedAt: number;
  errorMessage: string | null;
}

/** 내보낼 내용이 있는지 — 없으면 사유와 함께 400 (화면의 비활성 사유와 같은 문구) */
export function assertResearchExportable(r: ExportResearch | null | undefined): asserts r is ExportResearch {
  if (r && hasResearchContent(r.content)) return;
  if (!r) throw new AppError("NO_RESEARCH", "아직 사전 리서치가 없어요. ‘준비’ 탭에서 먼저 리포트를 만들어 주세요.", { status: 400 });
  if (r.status === "generating") throw new AppError("RESEARCH_GENERATING", "리포트를 만드는 중이에요. 끝난 뒤 다시 시도해 주세요.", { status: 400 });
  throw new AppError("NO_RESEARCH", "사전 리서치에 내보낼 내용이 없어요. ‘준비’ 탭에서 리포트를 만들어 주세요.", { status: 400 });
}

function refs(nums: number[], lead = " "): Inline[] {
  return nums.flatMap((n, i): Inline[] => [
    { text: i === 0 ? lead : " ", tone: "muted" },
    { text: String(n), bracket: true, tone: "accent" },
  ]);
}

function emptyNote(text: string): DocBlock {
  return { kind: "paragraph", inlines: [{ text, tone: "muted", italic: true }] };
}

const UNAPPROVED: Record<ResearchApprovalPart, string> = {
  report: "승인 전 · AI가 만든 초안이에요. 쓰기 전에 공개자료와 대조해 주세요.",
  questions: "승인 전 · AI가 만든 초안이에요. 촬영 전에 질문을 검토해 주세요.",
};

function approvalStatus(approval: ResearchApprovalState, part: ResearchApprovalPart, tz: string): DocBlock {
  const at = approval[part];
  if (at != null) return { kind: "status", reviewed: true, text: `승인됨 · ${formatDocDateTime(at, tz)} (담당자가 확인함)` };
  return { kind: "status", reviewed: false, text: UNAPPROVED[part] };
}

function reportBlocks(r: ExportResearch, tz: string): DocBlock[] {
  const rep = r.content.report;
  const out: DocBlock[] = [{ kind: "heading", level: 2, text: r.isDemo ? `리서치 리포트 (${DEMO_LABEL})` : "리서치 리포트" }, approvalStatus(r.approval, "report", tz)];
  if (!reportHasContent(rep)) {
    out.push(emptyNote(r.isDemo ? "데모에서 공개자료를 넣지 않아 리포트 내용이 없어요." : "공개자료에서 확인된 내용이 없어요."));
    return out;
  }
  if (rep.summary.length) {
    out.push({ kind: "heading", level: 3, text: REPORT_LABEL.summary });
    out.push({ kind: "paragraph", inlines: rep.summary.flatMap((f, i): Inline[] => [{ text: `${i ? " " : ""}${cleanLine(f.text)}` }, ...refs(f.sources, "")]) });
  }
  if (rep.timeline.length) {
    out.push({ kind: "heading", level: 3, text: REPORT_LABEL.timeline });
    out.push({ kind: "bullets", items: rep.timeline.map((t) => [...(t.period ? [{ text: `${cleanLine(t.period)} | `, bold: true }] : []), { text: cleanLine(t.event) }, ...refs(t.sources)]) });
  }
  if (rep.facts.length) {
    out.push({ kind: "heading", level: 3, text: REPORT_LABEL.facts });
    out.push({ kind: "bullets", items: rep.facts.map((f) => [{ text: cleanLine(f.text) }, ...refs(f.sources)]) });
  }
  if (rep.angles.length) {
    out.push({ kind: "heading", level: 3, text: REPORT_LABEL.angles });
    out.push({ kind: "bullets", items: rep.angles.map((f) => [{ text: cleanLine(f.text) }, ...refs(f.sources)]) });
  }
  if (rep.toConfirm.length) {
    out.push({ kind: "heading", level: 3, text: REPORT_LABEL.toConfirm });
    out.push({ kind: "bullets", items: rep.toConfirm.map((f) => [{ text: cleanLine(f.text) }, ...refs(f.sources)]) });
  }
  if (rep.uncertain.length) {
    out.push({ kind: "heading", level: 3, text: REPORT_LABEL.uncertain });
    out.push({
      kind: "bullets",
      items: rep.uncertain.map((u) => [{ text: cleanLine(u.text) }, ...(u.reason ? [{ text: ` — ${cleanLine(u.reason)}`, tone: "muted" as const }] : [])]),
    });
  }
  return out;
}

function questionBlocks(r: ExportResearch, tz: string): DocBlock[] {
  const adopted = adoptedQuestions(r.content.questions);
  const total = r.content.questions.filter((q) => q.question.trim()).length;
  const out: DocBlock[] = [
    { kind: "heading", level: 2, text: `${r.isDemo ? `질문지 (${DEMO_LABEL})` : "질문지"} · 채택 ${adopted.length}/${total}` },
    approvalStatus(r.approval, "questions", tz),
  ];
  if (!adopted.length) return [...out, emptyNote(total ? "채택한 질문이 없어요." : "질문이 아직 없어요.")];
  out.push({
    kind: "numbered",
    items: adopted.map((q) => {
      const detail: Inline[] = [];
      const basis = basisText(q);
      if (basis) detail.push({ text: `근거: ${cleanLine(basis)}`, tone: "muted" });
      detail.push(...refs(q.basisKind === "source" ? q.sources : [], detail.length ? " " : ""));
      return { inlines: [{ text: `[${STAGE_LABEL[q.stage]}] `, tone: "muted" }, { text: cleanLine(q.question) }], detail };
    }),
  });
  return out;
}

function sourceBlocks(r: ExportResearch): DocBlock[] {
  const out: DocBlock[] = [{ kind: "heading", level: 2, text: "출처" }];
  out.push({ kind: "paragraph", inlines: [{ text: searchSummary(r), tone: "muted" }] });
  if (!r.sources.length) return [...out, emptyNote("공개자료가 없어요.")];
  out.push({
    kind: "bullets",
    items: r.sources.map((s): Inline[] => [
      { text: String(s.n), bracket: true, tone: "accent" },
      { text: ` ${cleanLine(s.title) || s.domain}` },
      { text: `${s.kind === "manual" ? " · 직접 넣은 자료" : s.provided ? " · 출연자 공개 링크" : " · 웹 검색"}${s.pageAge ? ` · ${cleanLine(s.pageAge)}` : ""}`, tone: "muted" },
      ...(s.url ? [{ text: ` — ${s.url}`, tone: "muted" as const }] : []),
    ]),
  });
  return out;
}

function searchSummary(r: ExportResearch): string {
  const manual = r.sources.filter((s) => s.kind === "manual").length;
  const web = r.sources.length - manual;
  if (r.isDemo) return `데모 — AI·웹 검색 없이 만들었어요 · 직접 넣은 자료 ${manual}개`;
  const parts = [`공개자료 ${r.sources.length}개 (직접 넣은 자료 ${manual}개 · 웹 ${web}개)`];
  if (r.searchCount || r.fetchCount) parts.push(`웹 검색 ${r.searchCount}회 · 페이지 ${r.fetchCount}개 읽음`);
  return parts.join(" · ");
}

/** 한 부분만 담은 문서(검수·내보내기 항목) — 리포트 또는 채택한 질문. 둘 다 끝에 '출처'를 둔다 */
const PART_DOC: Record<ResearchApprovalPart, { kind: string; label: string }> = {
  report: { kind: "리서치 리포트", label: "리서치 리포트와 출처" },
  questions: { kind: "질문지 (채택한 질문)", label: "질문지(채택한 질문)와 출처" },
};

export function buildResearchDocument(ctx: ExportContext, part?: ResearchApprovalPart): ExportDocument {
  const r = ctx.research;
  assertResearchExportable(r);
  const tz = ctx.timeZone;
  const containsDemo = r.isDemo;
  const generatedLabel = formatDocDateTime(ctx.generatedAt, tz);
  const kindLabel = part ? PART_DOC[part].kind : RESEARCH_KIND_LABEL;
  const title = `${ctx.project.title} — ${kindLabel}${containsDemo ? ` (${DEMO_LABEL})` : ""}`;
  const subtitle = `${APP_NAME} · ${generatedLabel} 생성`;

  const input = r.input;
  const rows: Array<{ label: string; value: string }> = [{ label: "인터뷰", value: ctx.project.title }];
  if (input.name) rows.push({ label: "출연자", value: cleanLine(input.name) });
  if (input.organization) rows.push({ label: "소속", value: cleanLine(input.organization) });
  if (input.field) rows.push({ label: "하는 일·분야", value: cleanLine(input.field) });
  const date = formatDocDate(ctx.project.interviewDate);
  if (date) rows.push({ label: "인터뷰 날짜", value: date });
  if (input.topic) rows.push({ label: "인터뷰 주제", value: cleanLine(input.topic) });
  if (input.story) rows.push({ label: "하고 싶은 이야기", value: cleanLine(input.story) });
  if (input.curious) rows.push({ label: "더 알고 싶은 점", value: cleanLine(input.curious) });
  if (input.urls.length) rows.push({ label: "공개 링크", value: input.urls.join(", ") });
  rows.push({ label: "문서 종류", value: `${RESEARCH_KIND_LABEL} · ${part ? PART_DOC[part].label : "리서치 리포트·질문지(채택한 질문)와 출처"}` });
  const by = [r.provider ? providerLabel(r.provider) : null, r.model].filter(Boolean).join(" · ");
  rows.push({
    label: "만든 곳",
    value: [by || null, r.generatedAt ? `${formatDocDateTime(r.generatedAt, tz)} 만듦` : null, searchSummary(r)].filter(Boolean).join(" · "),
  });
  rows.push({ label: "문서 생성", value: `${generatedLabel} · ${APP_NAME}` });
  if (containsDemo) rows.push({ label: DEMO_LABEL, value: "포함 — AI 없이 자료 문장을 옮기고 질문 틀로 만듦" });

  const blocks: DocBlock[] = [{ kind: "meta", rows }];
  if (containsDemo) {
    blocks.push({ kind: "notice", tone: "demo", label: DEMO_LABEL, text: `${DEMO_NOTICE} 실제 조사 결과가 아니라서 검수·배포용으로는 쓸 수 없어요.` });
  }
  if (part !== "questions") blocks.push(...reportBlocks(r, tz));
  if (part !== "report") blocks.push(...questionBlocks(r, tz));
  blocks.push(...sourceBlocks(r));
  return { title, kindLabel, subtitle, generatedLabel, blocks, containsDemo };
}

/** JSON — 다른 프로그램 연동용 전체 데이터 */
export function renderResearchJson(ctx: ExportContext): string {
  const r = ctx.research;
  assertResearchExportable(r);
  const body = {
    schema: RESEARCH_EXPORT_SCHEMA,
    generator: APP_NAME,
    generatedAt: new Date(ctx.generatedAt).toISOString(),
    generatedAtLocal: `${formatDocDateTime(ctx.generatedAt, ctx.timeZone)} (${ctx.timeZone})`,
    scope: "research",
    containsDemo: r.isDemo,
    ...(r.isDemo ? { demoNotice: DEMO_NOTICE } : {}),
    project: {
      id: ctx.project.id,
      title: ctx.project.title,
      interviewee: ctx.project.interviewee,
      interviewDate: ctx.project.interviewDate,
    },
    research: {
      status: r.status,
      isDemo: r.isDemo,
      provider: r.provider,
      model: r.model,
      searchCount: r.searchCount,
      fetchCount: r.fetchCount,
      generatedAt: r.generatedAt ? new Date(r.generatedAt).toISOString() : null,
      updatedAt: new Date(r.updatedAt).toISOString(),
      approval: {
        report: r.approval.report ? new Date(r.approval.report).toISOString() : null,
        questions: r.approval.questions ? new Date(r.approval.questions).toISOString() : null,
      },
      input: r.input,
      report: r.content.report,
      questions: adoptedQuestions(r.content.questions),
      sources: r.sources,
    },
  };
  return `${JSON.stringify(body, null, 2)}\n`;
}
