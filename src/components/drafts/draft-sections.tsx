"use client";

import * as React from "react";
import { ArrowDown, ArrowUp, CheckCircle2, ChevronRight, MoreHorizontal, Plus, RefreshCw, Trash2, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Select, Switch } from "@/components/ui/controls";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Tooltip } from "@/components/ui/menu";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { CATEGORY_HINT, CATEGORY_LABEL, QUESTION_CATEGORIES, newItemId } from "@/lib/ai/shared";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { DraftKeyQuote, DraftQuestion, DraftSection, DraftSummary, QuestionCategory, SegmentRef } from "@/lib/types";
import { QuoteMark, QuoteMoment } from "./highlights-card";

/** 화면에 보이는 섹션 이름 (용어집: 요약 · 핵심 발언 · 다음 질문) */
export const DRAFT_LABEL: Record<DraftSection, string> = {
  summary: "요약",
  keyQuotes: "핵심 발언",
  questionnaire: "다음 질문",
};

// ───────────────────────── 배열 유틸 ─────────────────────────

export function moveItem<T>(arr: T[], index: number, delta: number): T[] {
  const to = index + delta;
  if (to < 0 || to >= arr.length) return arr;
  const next = [...arr];
  const [item] = next.splice(index, 1);
  next.splice(to, 0, item!);
  return next;
}

export function replaceItem<T>(arr: T[], index: number, value: T): T[] {
  return arr.map((x, i) => (i === index ? value : x));
}

export function removeItem<T>(arr: T[], index: number): T[] {
  return arr.filter((_, i) => i !== index);
}

// ───────────────────────── 근거 칩 ─────────────────────────

export interface RefProps {
  mediaNames: Map<string, string>;
  multipleMedia: boolean;
  onOpenRef: (ref: SegmentRef) => void;
}

/** 작은 칩도 손가락으로 누를 수 있게 위아래로 누르는 자리를 넓힌다(보이는 크기는 그대로) */
const CHIP =
  "relative inline-flex h-7 max-w-full items-center gap-1 rounded-sm border bg-card px-2 text-xs font-medium text-muted-foreground transition-colors after:absolute after:inset-x-0 after:-inset-y-1 hover:border-primary/40 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50";

/**
 * 근거 칩 "근거 00:17" — 누르면 전사문의 그 문장(그 시간)으로 간다.
 * speaker 를 주면 핵심 발언용 "김대표 · 00:32" 칩이 된다(첫 근거에만).
 */
export function RefChips({ refs, mediaNames, multipleMedia, onOpen, speaker }: { refs: SegmentRef[]; mediaNames: Map<string, string>; multipleMedia: boolean; onOpen: (ref: SegmentRef) => void; speaker?: string | null }) {
  if (!refs.length) return null;
  return (
    <>
      {refs.map((r, i) => {
        const name = mediaNames.get(r.mediaId);
        const time = r.startMs !== null ? formatTimestamp(r.startMs) : "시간 없음";
        const who = i === 0 && speaker ? speaker : null;
        return (
          <Tooltip key={`${r.mediaId}:${r.segmentId}`} content={name ? `${name} · 전사문에서 이 문장 보기` : "녹음이 삭제되어 열 수 없어요"}>
            <button
              type="button"
              disabled={!name}
              onClick={() => onOpen(r)}
              data-testid="ref-chip"
              data-media-id={r.mediaId}
              data-segment-id={r.segmentId}
              className={CHIP}
            >
              {who ? <span className="max-w-32 truncate text-foreground">{who}</span> : <span>근거</span>}{" "}
              {who ? (
                <>
                  <span aria-hidden>·</span>{" "}
                </>
              ) : null}
              <span className="tabular">{time}</span>
              {multipleMedia && name ? (
                <>
                  {" "}
                  <span className="max-w-28 truncate font-normal text-subtle-foreground">{name}</span>
                </>
              ) : null}
            </button>
          </Tooltip>
        );
      })}
    </>
  );
}

// ───────────────────────── 섹션 카드 (접힘) ─────────────────────────

export function SectionCard({
  section,
  count,
  reviewed,
  onReviewedChange,
  readOnly,
  open,
  onOpenChange,
  canRevert,
  onRevert,
  onRegenerate,
  onRegenerateAll,
  regenerating,
  preview,
  children,
}: {
  section: DraftSection;
  count: number;
  reviewed: boolean;
  onReviewedChange: (v: boolean) => void;
  readOnly: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canRevert: boolean;
  onRevert: () => void;
  onRegenerate: () => void;
  onRegenerateAll: () => void;
  regenerating: boolean;
  /** 접혀 있을 때 보이는 읽기용 미리 보기 */
  preview: React.ReactNode;
  children: React.ReactNode;
}) {
  const title = DRAFT_LABEL[section];
  const bodyId = `draft-section-${section}-body`;
  return (
    <section aria-label={title} data-testid={`draft-section-${section}`} data-open={open ? "true" : "false"} className={cn("rounded-xl border bg-card transition-colors", reviewed && "border-success/35")}>
      <div className="flex items-center gap-1 pr-2 sm:pr-3">
        <h3 className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => onOpenChange(!open)}
            data-testid="draft-section-toggle"
            className="flex min-h-12 w-full items-center gap-2 rounded-xl py-2 pl-3 pr-2 text-left transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:pl-4"
          >
            <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-200", open && "rotate-90")} aria-hidden />
            <span className="text-base font-semibold">{title}</span>
            <span className="text-sm text-muted-foreground tabular">{count}</span>
            {regenerating ? (
              <Badge variant="info">
                <CapsuleBars live size="xs" /> 다시 만드는 중
              </Badge>
            ) : reviewed ? (
              <Badge variant="success" className="max-sm:hidden">
                <CheckCircle2 /> 검토 완료
              </Badge>
            ) : (
              <Badge variant="neutral" dot className="max-sm:hidden">
                검토 전
              </Badge>
            )}
          </button>
        </h3>
        <label className={cn("flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm font-medium transition-colors hover:bg-muted", readOnly && "cursor-not-allowed opacity-60")}>
          <Switch checked={reviewed} onCheckedChange={onReviewedChange} disabled={readOnly} aria-label={`${title} 검토 완료`} />
          <span className="max-[359px]:sr-only">검토 완료</span>
        </label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="size-9 text-muted-foreground sm:size-8" aria-label={`${title} 메뉴`} disabled={readOnly}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="min-w-60">
            <DropdownMenuItem onSelect={onRegenerate}>
              <RefreshCw /> {title} 다시 만들기
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!canRevert} onSelect={onRevert}>
              <Undo2 /> 처음 만든 내용으로 되돌리기
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onRegenerateAll}>
              <RefreshCw /> 정리 전체 다시 만들기
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {open ? (
        <div id={bodyId} className="enter border-t px-3 py-4 sm:px-5 sm:py-5">
          {children}
        </div>
      ) : preview ? (
        <div className="px-4 pb-4 sm:pl-10 sm:pr-5">{preview}</div>
      ) : null}
    </section>
  );
}

// ───────────────────────── 접힌 섹션의 미리 보기 ─────────────────────────

export function SummaryPreview({ summary }: { summary: DraftSummary | null }) {
  if (!summary || (!summary.headline && !summary.overview)) return <p className="text-sm text-muted-foreground">요약이 비어 있어요. 펼쳐서 직접 쓸 수 있어요.</p>;
  return (
    <div className="grid max-w-[68ch] gap-1">
      {summary.headline ? <p className="text-md font-medium leading-relaxed [word-break:keep-all]">{summary.headline}</p> : null}
      {summary.overview ? <p className="line-clamp-2 text-sm text-muted-foreground [word-break:keep-all]">{summary.overview}</p> : null}
    </div>
  );
}

export function QuotesPreview({ quotes, ...refProps }: { quotes: DraftKeyQuote[] } & RefProps) {
  const lead = quotes.find((q) => q.quote.trim());
  if (!lead) return <p className="text-sm text-muted-foreground">핵심 발언이 비어 있어요. 펼쳐서 직접 쓸 수 있어요.</p>;
  const more = quotes.length - 1;
  return (
    <QuoteMoment
      quote={lead.quote}
      footer={
        <>
          {lead.refs.length ? (
            <RefChips refs={lead.refs.slice(0, 1)} speaker={lead.speaker} mediaNames={refProps.mediaNames} multipleMedia={refProps.multipleMedia} onOpen={refProps.onOpenRef} />
          ) : lead.speaker ? (
            <span>{lead.speaker}</span>
          ) : null}
          {more > 0 ? <span className="tabular">외 {more}개</span> : null}
        </>
      }
    />
  );
}

export function QuestionsPreview({ questions }: { questions: DraftQuestion[] }) {
  const shown = questions.filter((q) => q.question.trim()).slice(0, 3);
  if (!shown.length) return <p className="text-sm text-muted-foreground">다음 질문이 비어 있어요. 펼쳐서 직접 쓸 수 있어요.</p>;
  const more = questions.length - shown.length;
  return (
    <ol className="grid max-w-[68ch] gap-1 text-sm">
      {shown.map((q, i) => (
        <li key={q.id} className="flex min-w-0 gap-2">
          <span className="w-5 shrink-0 text-muted-foreground tabular">{i + 1}.</span>
          <span className="min-w-0 truncate">{q.question}</span>
        </li>
      ))}
      {more > 0 ? <li className="pl-7 text-muted-foreground tabular">외 {more}개</li> : null}
    </ol>
  );
}

// ───────────────────────── 항목 메뉴 (순서·삭제) ─────────────────────────

function ItemMenu({ label, index, count, readOnly, onMove, onRemove }: { label: string; index: number; count: number; readOnly: boolean; onMove: (delta: number) => void; onRemove: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="size-9 text-muted-foreground sm:size-8" aria-label={`${label} 메뉴`} disabled={readOnly}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem disabled={index === 0} onSelect={() => onMove(-1)}>
          <ArrowUp /> 위로 옮기기
        </DropdownMenuItem>
        <DropdownMenuItem disabled={index === count - 1} onSelect={() => onMove(1)}>
          <ArrowDown /> 아래로 옮기기
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive onSelect={onRemove}>
          <Trash2 /> {label} 삭제
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 내용 길이에 맞춰 늘어나는 입력칸 (지원하지 않는 브라우저는 rows 높이 + 스크롤) */
const AUTO_GROW = "[field-sizing:content] max-h-96";
/** 읽을 때는 글처럼, 누르면 입력칸 테두리가 보인다 */
const QUIET_FIELD = "resize-none border-transparent bg-transparent shadow-none hover:border-input focus-visible:border-ring";

function EmptyLine({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">{children}</p>;
}

function AddButton({ disabled, onClick, children }: { disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <div>
      <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground" disabled={disabled} onClick={onClick}>
        <Plus /> {children}
      </Button>
    </div>
  );
}

// ───────────────────────── 요약 ─────────────────────────

function TopicInput({ disabled, onAdd }: { disabled: boolean; onAdd: (topic: string) => void }) {
  const [value, setValue] = React.useState("");
  const commit = () => {
    const t = value.replace(/^#/, "").trim();
    if (t) onAdd(t.slice(0, 40));
    setValue("");
  };
  return (
    <div className="flex gap-2">
      <Input
        id="draft-topic-input"
        value={value}
        disabled={disabled}
        maxLength={40}
        placeholder="주제어를 적고 Enter"
        className="max-w-60"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === ",") && !e.nativeEvent.isComposing) {
            e.preventDefault();
            commit();
          }
        }}
      />
      <Button type="button" variant="outline" disabled={disabled || !value.trim()} onClick={commit}>
        추가
      </Button>
    </div>
  );
}

export function SummaryEditor({ summary, readOnly, onChange, ...refProps }: { summary: DraftSummary | null; readOnly: boolean; onChange: (s: DraftSummary | null) => void } & RefProps) {
  if (!summary) {
    return (
      <div className="grid justify-items-center gap-2">
        <EmptyLine>요약이 비어 있어요. 메뉴의 ‘요약 다시 만들기’로 만들거나 직접 쓸 수 있어요.</EmptyLine>
        <Button variant="outline" size="sm" disabled={readOnly} onClick={() => onChange({ headline: "", overview: "", keyPoints: [], topics: [] })}>
          <Plus /> 직접 쓰기
        </Button>
      </div>
    );
  }
  const set = (patch: Partial<DraftSummary>) => onChange({ ...summary, ...patch });
  const points = summary.keyPoints;
  return (
    <div className="grid gap-6">
      <div className="grid gap-1.5">
        <Label htmlFor="draft-headline">한 줄 요약</Label>
        <Input id="draft-headline" value={summary.headline} readOnly={readOnly} maxLength={300} onChange={(e) => set({ headline: e.target.value })} className="h-10 text-md font-medium" />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="draft-overview">개요</Label>
        <Textarea id="draft-overview" value={summary.overview} readOnly={readOnly} rows={4} maxLength={6000} className={cn(AUTO_GROW, "min-h-24")} onChange={(e) => set({ overview: e.target.value })} />
      </div>
      <div className="grid gap-2">
        <p className="text-sm font-medium">
          핵심 내용 <span className="font-normal text-muted-foreground tabular">{points.length}</span>
        </p>
        {points.length ? (
          <ol className="grid divide-y">
            {points.map((kp, i) => (
              <li key={kp.id} className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-start gap-x-2 gap-y-1.5 py-3 first:pt-0">
                <span className="pt-2 text-sm text-muted-foreground tabular">{i + 1}.</span>
                <Textarea
                  aria-label={`핵심 내용 ${i + 1}`}
                  value={kp.text}
                  readOnly={readOnly}
                  rows={2}
                  maxLength={2000}
                  className={cn(AUTO_GROW, QUIET_FIELD, "-mx-2 min-h-9 px-2 py-1.5")}
                  onChange={(e) => set({ keyPoints: replaceItem(points, i, { ...kp, text: e.target.value }) })}
                />
                <ItemMenu
                  label={`핵심 내용 ${i + 1}`}
                  index={i}
                  count={points.length}
                  readOnly={readOnly}
                  onMove={(d) => set({ keyPoints: moveItem(points, i, d) })}
                  onRemove={() => set({ keyPoints: removeItem(points, i) })}
                />
                {kp.refs.length ? (
                  <div className="col-start-2 flex flex-wrap gap-1.5">
                    <RefChips refs={kp.refs} mediaNames={refProps.mediaNames} multipleMedia={refProps.multipleMedia} onOpen={refProps.onOpenRef} />
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <EmptyLine>핵심 내용이 없어요</EmptyLine>
        )}
        <AddButton disabled={readOnly} onClick={() => set({ keyPoints: [...points, { id: newItemId("kp"), text: "", refs: [] }] })}>
          핵심 내용 추가
        </AddButton>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="draft-topic-input">주제어</Label>
        {summary.topics.length ? (
          <ul className="flex flex-wrap gap-1.5" aria-label="주제어 목록">
            {summary.topics.map((t, i) => (
              <li key={`${t}-${i}`} className="inline-flex h-7 items-center gap-0.5 rounded-sm bg-muted pl-2 text-sm text-foreground">
                #{t}
                <button
                  type="button"
                  disabled={readOnly}
                  aria-label={`주제어 ${t} 삭제`}
                  className="grid h-7 w-6 place-items-center rounded-sm text-muted-foreground hover:text-foreground disabled:opacity-50"
                  onClick={() => set({ topics: removeItem(summary.topics, i) })}
                >
                  <X className="size-3" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <TopicInput disabled={readOnly} onAdd={(t) => set({ topics: summary.topics.includes(t) ? summary.topics : [...summary.topics, t] })} />
      </div>
    </div>
  );
}

// ───────────────────────── 핵심 발언 ─────────────────────────

export function QuotesEditor({
  quotes,
  originals,
  readOnly,
  onChange,
  ...refProps
}: { quotes: DraftKeyQuote[]; originals: Map<string, string>; readOnly: boolean; onChange: (q: DraftKeyQuote[]) => void } & RefProps) {
  return (
    <div className="grid gap-3">
      {quotes.length ? (
        <ol className="grid divide-y">
          {quotes.map((q, i) => {
            const original = originals.get(q.id);
            const changed = original !== undefined && original.trim() !== q.quote.trim();
            return (
              <li key={q.id} className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-start gap-x-2 gap-y-2 py-5 first:pt-0 last:pb-1" data-testid="draft-quote">
                <QuoteMark className="pt-1" />
                <Textarea
                  aria-label={`핵심 발언 ${i + 1} 인용문`}
                  value={q.quote}
                  readOnly={readOnly}
                  rows={2}
                  maxLength={3000}
                  className={cn(AUTO_GROW, QUIET_FIELD, "-mx-2 min-h-14 px-2 text-md font-medium leading-relaxed")}
                  onChange={(e) => onChange(replaceItem(quotes, i, { ...q, quote: e.target.value }))}
                />
                <ItemMenu
                  label={`핵심 발언 ${i + 1}`}
                  index={i}
                  count={quotes.length}
                  readOnly={readOnly}
                  onMove={(d) => onChange(moveItem(quotes, i, d))}
                  onRemove={() => onChange(removeItem(quotes, i))}
                />
                {changed ? <p className="col-start-2 text-xs text-warning">전사문 원문과 달라진 인용이에요. 쓰기 전에 원문과 맞춰 봐야 해요.</p> : null}
                {q.refs.length ? (
                  <div className="col-start-2 flex flex-wrap gap-1.5">
                    <RefChips refs={q.refs} speaker={q.speaker} mediaNames={refProps.mediaNames} multipleMedia={refProps.multipleMedia} onOpen={refProps.onOpenRef} />
                  </div>
                ) : null}
                <div className="col-start-2 grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)]">
                  <Input
                    aria-label={`핵심 발언 ${i + 1} 화자`}
                    placeholder="화자"
                    value={q.speaker ?? ""}
                    readOnly={readOnly}
                    maxLength={60}
                    className="h-9 text-sm"
                    onChange={(e) => onChange(replaceItem(quotes, i, { ...q, speaker: e.target.value || null }))}
                  />
                  <Input
                    aria-label={`핵심 발언 ${i + 1} 맥락`}
                    placeholder="어떤 맥락에서 한 말인지"
                    value={q.context}
                    readOnly={readOnly}
                    maxLength={2000}
                    className="h-9 text-sm"
                    onChange={(e) => onChange(replaceItem(quotes, i, { ...q, context: e.target.value }))}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <EmptyLine>핵심 발언이 없어요</EmptyLine>
      )}
      <AddButton disabled={readOnly} onClick={() => onChange([...quotes, { id: newItemId("kq"), quote: "", speaker: null, context: "", refs: [] }])}>
        핵심 발언 추가
      </AddButton>
    </div>
  );
}

// ───────────────────────── 다음 질문 ─────────────────────────

const CATEGORY_OPTIONS = QUESTION_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c], description: CATEGORY_HINT[c] }));

export function QuestionsEditor({ questions, readOnly, onChange, ...refProps }: { questions: DraftQuestion[]; readOnly: boolean; onChange: (q: DraftQuestion[]) => void } & RefProps) {
  return (
    <div className="grid gap-3">
      {questions.length ? (
        <ol className="grid divide-y">
          {questions.map((q, i) => (
            <li key={q.id} className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-start gap-x-2 gap-y-2 py-4 first:pt-0" data-testid="draft-question">
              <span className="pt-2 text-sm text-muted-foreground tabular">{i + 1}.</span>
              <Textarea
                aria-label={`질문 ${i + 1}`}
                value={q.question}
                readOnly={readOnly}
                rows={2}
                maxLength={1000}
                className={cn(AUTO_GROW, QUIET_FIELD, "-mx-2 min-h-9 px-2 py-1.5 font-medium")}
                onChange={(e) => onChange(replaceItem(questions, i, { ...q, question: e.target.value }))}
              />
              <ItemMenu
                label={`질문 ${i + 1}`}
                index={i}
                count={questions.length}
                readOnly={readOnly}
                onMove={(d) => onChange(moveItem(questions, i, d))}
                onRemove={() => onChange(removeItem(questions, i))}
              />
              <div className="col-start-2 grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)]">
                <Select
                  aria-label={`질문 ${i + 1} 유형`}
                  value={q.category}
                  disabled={readOnly}
                  options={CATEGORY_OPTIONS}
                  className="h-9 text-sm"
                  onValueChange={(v) => onChange(replaceItem(questions, i, { ...q, category: v as QuestionCategory }))}
                />
                <Input
                  aria-label={`질문 ${i + 1} 의도`}
                  placeholder="왜 묻는지"
                  value={q.rationale}
                  readOnly={readOnly}
                  maxLength={2000}
                  className="h-9 text-sm"
                  onChange={(e) => onChange(replaceItem(questions, i, { ...q, rationale: e.target.value }))}
                />
              </div>
              {q.refs.length ? (
                <div className="col-start-2 flex flex-wrap gap-1.5">
                  <RefChips refs={q.refs} mediaNames={refProps.mediaNames} multipleMedia={refProps.multipleMedia} onOpen={refProps.onOpenRef} />
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      ) : (
        <EmptyLine>다음 질문이 없어요</EmptyLine>
      )}
      <AddButton disabled={readOnly} onClick={() => onChange([...questions, { id: newItemId("qn"), question: "", category: "deepen", rationale: "", refs: [] }])}>
        질문 추가
      </AddButton>
    </div>
  );
}
