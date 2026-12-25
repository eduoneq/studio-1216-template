"use client";

import * as React from "react";
import { Download, ImagePlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/controls";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { EmptyState } from "@/components/common/empty-state";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import { BRAND_COVERS, EMPTY_ART, brandCoverUrl } from "@/lib/brand";
import { useWorkspaceNav } from "@/lib/client/workspace-nav";
import { nearestAspectRatio } from "@/lib/higgsfield/aspect";
import type { CreateVisualBody, VisualModelInfo } from "@/lib/higgsfield/api-types";
import { sourceGroupLabel } from "@/lib/higgsfield/source-labels";
import type { ErrorInfo, ProjectDTO, VisualDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { EstimateButton, EstimateResult, ModelSelect, PromptField, SegmentedChoice, useEstimate } from "./generator-fields";
import { safeFileName, saveNodeAsPng } from "./png-export";
import { QuoteCard } from "./quote-card";
import { SourcePicker } from "./source-picker";
import { isVisualActive, toErrorInfo, useCreateVisual, useVisualSources, useVisualSuggestion, useVisualSuggestionWith } from "./use-visuals";
import { visualParams } from "./visual-media";

/** 카드 크기: 4:5 게시물 · 9:16 스토리(숏폼 표지) */
export type CardFormat = "post" | "story";
const FORMAT_SIZE: Record<CardFormat, { width: number; height: number; ratio: string; label: string }> = {
  post: { width: 1080, height: 1350, ratio: "4:5", label: "4:5 세로 (1080×1350)" },
  story: { width: 1080, height: 1920, ratio: "9:16", label: "9:16 스토리 (1080×1920)" },
};

/** 카드 발언의 출처 — 정리 핵심 발언 · 사전 인터뷰 노트 · 원고 기사 초안 인용 */
type CardQuoteKind = "quote" | "pre_quote" | "script_quote";
const CARD_QUOTE_KINDS: readonly CardQuoteKind[] = ["quote", "pre_quote", "script_quote"];

/** 카드에 넣을 수 있는 발언 — 정리 핵심 발언(key = id) · 사전 인터뷰 노트(key = "pre_quote:<id>") · 원고 인용(key = "script_quote:<id>") */
interface CardQuote {
  key: string;
  kind: CardQuoteKind;
  id: string;
  quote: string;
  speaker: string | null;
  context: string;
  approved: boolean;
  isDemo: boolean;
}

export function cardQuoteKey(kind: string | null | undefined, id: string): string {
  return kind === "pre_quote" || kind === "script_quote" ? `${kind}:${id}` : id;
}

/** 배경 선택값: null = 자동(이 발언의 최신 배경, 없으면 흰 바탕), "white" = 흰 바탕, "cover:<키>" = 브랜드 사진, 그 밖 = 생성한 배경(비주얼 id) */
export type CardBackgroundChoice = string | null;
export const WHITE_BACKGROUND = "white";
export const COVER_PREFIX = "cover:";
/** 브랜드 사진은 사물이 오른쪽 1/3 에 있어, 4:5 카드에서는 오른쪽으로 맞춰 사물이 보이게 한다 */
export const COVER_POSITION = "78% 50%";

const DEMO_QUOTE_REASON = "데모 AI로 만들었거나 데모 전사문(실제 받아쓰기 아님)을 근거로 만든 정리의 발언이에요. 실제 인터뷰 발언이 아닐 수 있어요.";

export function QuoteCardGenerator({
  project,
  models,
  defaultModel,
  visuals,
  quoteId,
  onQuoteChange,
  backgroundId,
  onBackgroundChange,
  format = "post",
  onFormatChange,
}: {
  project: ProjectDTO;
  models: VisualModelInfo[];
  defaultModel: string;
  visuals: VisualDTO[];
  quoteId: string | null;
  onQuoteChange: (id: string) => void;
  backgroundId: CardBackgroundChoice;
  onBackgroundChange: (id: CardBackgroundChoice) => void;
  format?: CardFormat;
  onFormatChange?: (f: CardFormat) => void;
}) {
  const nav = useWorkspaceNav();
  const base = useVisualSuggestion(project.id, "quote_card", null);
  const sourcesQ = useVisualSources(project.id);
  const sources = sourcesQ.data?.sources;
  // 검수에서 '핵심 발언'을 승인했는지 (출처 목록의 승인 — 승인은 묶음 단위)
  const quoteApproved = (sources ?? []).some((s) => s.kind === "quote" && s.approved);
  /** 묶음: 출처 이름 + 승인 상태. 승인한 묶음이 먼저 (출처 목록 순서 = 승인한 것 먼저), 처음 고르는 발언도 승인한 묶음의 첫 발언 */
  const groups = React.useMemo(() => {
    const fromDraft: CardQuote[] = (base.data?.quotes ?? []).map((q) => ({ key: q.id, kind: "quote", id: q.id, quote: q.quote, speaker: q.speaker, context: q.context, approved: quoteApproved, isDemo: q.isDemo }));
    const fromSources = (kind: "pre_quote" | "script_quote"): CardQuote[] =>
      (sources ?? [])
        .filter((s) => s.kind === kind)
        .map((s) => ({ key: cardQuoteKey(kind, s.id), kind, id: s.id, quote: s.text, speaker: s.speaker ?? null, context: s.reason ?? "", approved: s.approved, isDemo: s.isDemo }));
    const byKind: Record<CardQuoteKind, CardQuote[]> = { quote: fromDraft, pre_quote: fromSources("pre_quote"), script_quote: fromSources("script_quote") };
    const firstIndex = (kind: CardQuoteKind) => {
      const i = (sources ?? []).findIndex((s) => s.kind === kind);
      return i < 0 ? Number.MAX_SAFE_INTEGER : i;
    };
    return CARD_QUOTE_KINDS.map((kind, order) => ({ kind, order, items: byKind[kind], approved: byKind[kind].some((q) => q.approved) }))
      .filter((g) => g.items.length)
      .sort((a, b) => Number(b.approved) - Number(a.approved) || firstIndex(a.kind) - firstIndex(b.kind) || a.order - b.order);
  }, [base.data, sources, quoteApproved]);
  const quotes = React.useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const selected = quotes.find((q) => q.key === quoteId) ?? quotes[0] ?? null;
  const selectedId = selected?.id ?? null;
  const selectedKey = selected?.key ?? null;
  const kind = format === "story" ? "quote_card_story" : "quote_card";
  const size = FORMAT_SIZE[format];
  // 4:5 게시물 + 정리 발언은 기존 추천 경로, 세로판·사전 인터뷰·원고 인용은 출처를 넘기는 추천
  const legacy = kind === "quote_card" && selected?.kind === "quote";
  const suggLegacy = useVisualSuggestion(project.id, "quote_card", selectedId, Boolean(selectedId) && legacy);
  const suggWith = useVisualSuggestionWith(project.id, kind, { sourceKind: selected?.kind ?? null, sourceId: selectedId }, Boolean(selectedId) && !legacy);
  const sugg = legacy ? suggLegacy : suggWith;
  const firstDraftId = base.data?.quotes[0]?.id;
  const suggested = sugg.data?.suggestion.prompt ?? (legacy && selectedId && selectedId === firstDraftId ? base.data?.suggestion.prompt : undefined) ?? "";
  const [edits, setEdits] = React.useState<Record<string, string>>({});
  const editKey = selectedKey ? `${kind}:${selectedKey}` : null;
  const edit = editKey ? edits[editKey] : undefined;
  const prompt = edit ?? suggested;

  const imageModels = models.filter((m) => m.kind === "image");
  const [modelPick, setModelPick] = React.useState<string | null>(null);
  const model = imageModels.find((m) => m.id === modelPick) ?? imageModels.find((m) => m.id === defaultModel) ?? imageModels[0];
  const modelRatio = model ? nearestAspectRatio(size.ratio, model.aspectRatios) : null;

  const body: CreateVisualBody | null =
    model && selected ? { kind, model: model.id, prompt: prompt.trim(), quoteId: selected.id, sourceKind: selected.kind, sourceId: selected.id } : null;
  const estimate = useEstimate(body ? { ...body, projectId: project.id } : null);
  const create = useCreateVisual(project.id);
  const [createError, setCreateError] = React.useState<ErrorInfo | null>(null);
  const canSubmit = Boolean(body && prompt.trim() && model && prompt.trim().length <= model.maxPromptLength);

  // 배경: 지금 크기의 완성된 카드 배경 — 선택한 발언의 것을 앞에
  const backgrounds = visuals.filter((v) => v.kind === kind && v.status === "completed" && v.outputUrl);
  const ordered = [...backgrounds.filter((v) => v.quoteId === selectedId), ...backgrounds.filter((v) => v.quoteId !== selectedId)];
  const coverKey = backgroundId?.startsWith(COVER_PREFIX) ? backgroundId.slice(COVER_PREFIX.length) : null;
  const cover = coverKey ? (BRAND_COVERS.find((c) => c.key === coverKey) ?? null) : null;
  const background = backgroundId === WHITE_BACKGROUND || cover ? null : (backgrounds.find((v) => v.id === backgroundId) ?? backgrounds.find((v) => v.quoteId === selectedId) ?? null);
  const backgroundUrl = cover ? brandCoverUrl(cover.key, "lg") : (background?.outputUrl ?? null);
  const activeForQuote = visuals.find((v) => v.kind === kind && v.quoteId === selectedId && isVisualActive(v)) ?? null;

  // 카드 문구: 정리의 현재 발언 (정리를 다시 만들어 발언이 없어졌다면 배경 생성 당시 문구)
  const snapshot = background ? visualParams(background).quote : null;
  const cardText = selected
    ? { text: selected.quote, speaker: selected.speaker, demo: Boolean(selected.isDemo) }
    : snapshot
      ? { text: snapshot.text, speaker: snapshot.speaker, demo: Boolean(snapshot.isDemo) }
      : null;
  const anyDemoQuote = quotes.some((q) => q.isDemo);

  const cardRef = React.useRef<HTMLDivElement>(null);
  const [saving, setSaving] = React.useState(false);
  const savePng = async () => {
    if (!cardRef.current) return;
    setSaving(true);
    try {
      await saveNodeAsPng(cardRef.current, `${safeFileName(project.title)}-핵심발언-${format === "story" ? "세로카드" : "카드"}.png`, { width: size.width, height: size.height, backgroundColor: "white" });
      toast.success(`카드를 PNG(${size.width}×${size.height})로 저장했어요.`);
    } catch (err) {
      console.error(err);
      toast.error("PNG로 저장하지 못했어요. 배경 이미지를 불러온 뒤 다시 시도해 주세요.");
    } finally {
      setSaving(false);
    }
  };

  if (base.isLoading) return <Skeleton className="h-80 rounded-xl" />;
  if (base.error) return <ErrorNotice title="핵심 발언을 불러오지 못했어요" error={toErrorInfo(base.error)} />;
  if (!quotes.length && !backgrounds.length) {
    return (
      <EmptyState
        compact
        image={EMPTY_ART.summary}
        title="카드에 넣을 핵심 발언이 필요해요"
        description={
          <>
            카드에는 정리 핵심 발언, 승인한 사전 인터뷰 노트, 원고 기사 초안의 인용이 그대로 들어가요. &lsquo;정리&rsquo; 탭에서 요약·핵심 발언·다음 질문을 만든 뒤 다시 와 주세요
            {base.data?.draftAvailable ? " (지금 정리에는 핵심 발언이 없어요)" : ""}
          </>
        }
        action={
          <Button variant="outline" size="sm" onClick={() => nav.goTo({ tab: "drafts" })}>
            정리로 이동
          </Button>
        }
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <div className="grid min-w-0 content-start gap-4">
        {onFormatChange ? (
          <SegmentedChoice
            label="카드 크기"
            value={format}
            options={[
              { value: "post", label: "4:5 게시물" },
              { value: "story", label: "9:16 스토리" },
            ]}
            onChange={(f) => {
              onFormatChange(f);
              onBackgroundChange(null);
            }}
            testId="quote-card-format"
          />
        ) : null}
        {quotes.length ? (
          <div className="grid min-w-0 gap-2">
            {anyDemoQuote ? (
              <p className="flex items-start gap-2 text-sm" data-demo="true" data-testid="quote-demo-notice">
                <DemoBadge className="mt-0.5" />
                <span>{DEMO_QUOTE_REASON} 카드 미리보기와 저장한 PNG에 &lsquo;데모&rsquo; 표시가 들어가요</span>
              </p>
            ) : null}
            <SourcePicker
              label="카드에 넣을 핵심 발언"
              groups={groups.map((g) => ({ id: g.kind, label: sourceGroupLabel(g.kind, g.approved), items: g.items.map(toPickerItem) }))}
              value={selectedKey}
              onChange={onQuoteChange}
              optionTestId="quote-option"
              demoReason={DEMO_QUOTE_REASON}
            />
          </div>
        ) : (
          <p className="rounded-lg border border-dashed px-3.5 py-2.5 text-sm text-muted-foreground">
            지금 정리에 핵심 발언이 없어서 배경을 만들 때 저장해 둔 문구로 카드를 보여 줘요. 새 배경을 만들려면 정리에서 핵심 발언을 추가해 주세요.
          </p>
        )}

        {selectedId && model && editKey ? (
          <form
            className="grid gap-4"
            aria-label="핵심 발언 카드 배경 생성"
            onSubmit={(e) => {
              e.preventDefault();
              if (!body || !canSubmit) return;
              setCreateError(null);
              create.mutate(body, { onError: (err) => setCreateError(toErrorInfo(err)) });
            }}
          >
            <PromptField
              id="visual-card-prompt"
              value={prompt}
              onChange={(v) => setEdits((cur) => ({ ...cur, [editKey]: v }))}
              maxLength={model.maxPromptLength}
              edited={edit !== undefined && edit !== suggested}
              onReset={() =>
                setEdits((cur) => {
                  const next = { ...cur };
                  delete next[editKey];
                  return next;
                })
              }
              basedOn={sugg.data?.suggestion.basedOn}
              loading={sugg.isLoading}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <ModelSelect id="visual-card-model" models={imageModels} value={model.id} onChange={setModelPick} />
              <div className="grid content-start gap-1.5">
                <span className="text-sm font-medium leading-none">카드 비율</span>
                <p className="tabular flex h-9 items-center rounded-lg border bg-muted/50 px-3 text-base">{size.label}</p>
                <p className="text-xs text-muted-foreground">
                  {modelRatio && modelRatio !== size.ratio
                    ? `${model.label}은(는) ${size.ratio}를 지원하지 않아 가장 가까운 ${modelRatio}로 만들고 카드에 맞게 잘라 써요`
                    : "배경은 카드 비율 그대로 만들어요"}
                </p>
              </div>
            </div>
            <EstimateResult result={estimate.result} />
            {createError ? <ErrorNotice title="생성을 요청하지 못했어요" error={createError} /> : null}
            <div className="flex flex-wrap gap-2">
              <EstimateButton onClick={estimate.run} pending={estimate.pending} disabled={!canSubmit} />
              <Button type="submit" variant="secondary" loading={create.isPending} disabled={!canSubmit}>
                <ImagePlus /> 카드 배경 생성
              </Button>
            </div>
          </form>
        ) : null}
      </div>

      <div className="grid min-w-0 content-start gap-3 lg:sticky lg:top-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
            카드 미리보기
            {cardText?.demo ? <DemoBadge reason={DEMO_QUOTE_REASON} /> : null}
          </p>
          {activeForQuote ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-primary" role="status">
              <CapsuleBars live size="xs" /> 배경 만드는 중 · {activeForQuote.job?.stage ?? "대기 중"}
            </span>
          ) : null}
        </div>
        {cardText ? (
          <div className={cn(format === "story" && "mx-auto w-full max-w-[18rem]")}>
          <QuoteCard
            ref={cardRef}
            format={format}
            quote={cardText.text}
            speaker={cardText.speaker}
            projectTitle={project.title}
            backgroundUrl={backgroundUrl}
            backgroundPosition={cover ? COVER_POSITION : undefined}
            demo={cardText.demo}
            className="border"
          />
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground" data-testid="quote-card-background-source">
          배경:{" "}
          {background
            ? `Higgsfield 생성 (${models.find((m) => m.id === background.model)?.label ?? background.model ?? "모델 정보 없음"})`
            : cover
              ? `브랜드 사진 · ${cover.label}`
              : backgrounds.length
                ? "흰 바탕"
                : "흰 바탕 — 배경을 만들면 자동으로 바뀌어요"}
        </p>

        <div role="radiogroup" aria-label="카드 배경 선택" className="flex flex-wrap gap-2">
          <BackgroundOption label="흰 바탕" checked={!background && !cover} onSelect={() => onBackgroundChange(WHITE_BACKGROUND)} testId="card-background-white">
            <span className="block size-full bg-white" />
          </BackgroundOption>
          {ordered.map((v) => (
            <BackgroundOption
              key={v.id}
              label={`생성한 배경 ${v.quoteId === selectedId ? "(이 발언)" : "(다른 발언)"}`}
              checked={background?.id === v.id}
              onSelect={() => onBackgroundChange(v.id)}
              testId="card-background-option"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={v.outputUrl!} alt="" className="size-full object-cover" loading="lazy" />
            </BackgroundOption>
          ))}
          {BRAND_COVERS.map((c) => (
            <BackgroundOption key={c.key} label={`브랜드 사진 · ${c.label}`} checked={cover?.key === c.key} onSelect={() => onBackgroundChange(`${COVER_PREFIX}${c.key}`)} testId="card-background-cover">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={brandCoverUrl(c.key)} alt="" className="size-full object-cover" style={{ objectPosition: COVER_POSITION }} loading="lazy" />
            </BackgroundOption>
          ))}
        </div>

        <Button type="button" onClick={() => void savePng()} loading={saving} disabled={!cardText} data-testid="quote-card-save">
          <Download /> PNG 저장
        </Button>
        <p className="text-xs text-muted-foreground">
          PNG는 이 브라우저에서 카드(배경 + 발언 + 화자 + 인터뷰 이름{cardText?.demo ? " + 데모 표시" : ""})를 합쳐 {size.width}×{size.height}으로 저장해요
        </p>
      </div>
    </div>
  );
}

function toPickerItem(q: CardQuote) {
  return { key: q.key, primary: `\u201c${q.quote}\u201d`, secondary: `${q.speaker ?? "화자 미상"}${q.context ? ` · ${q.context}` : ""}`, demo: q.isDemo };
}

/** 카드 배경 고르기 칸 하나 — 고른 칸만 보라 테두리(outline) */
export function BackgroundOption({ label, checked, onSelect, testId, children }: { label: string; checked: boolean; onSelect: () => void; testId: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={label}
      title={label}
      onClick={onSelect}
      className={cn(
        "press relative size-12 overflow-hidden rounded-lg border bg-muted outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
        checked && "outline-2 outline-primary",
      )}
      data-testid={testId}
    >
      {children}
    </button>
  );
}
