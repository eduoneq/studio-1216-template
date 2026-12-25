"use client";

import * as React from "react";
import { Clapperboard, Download, ImageUp, LayoutTemplate, MoreHorizontal, RectangleVertical, RotateCcw, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/controls";
import { ConfirmDialog } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { EmptyState } from "@/components/common/empty-state";
import { DemoBadge, ErrorNotice, JobStatusBadge } from "@/components/common/status";
import { SectionTitle } from "@/components/common/page-header";
import { useCancelJob } from "@/lib/client/queries";
import { errorMessage } from "@/lib/client/api";
import { formatDuration, formatRelative, formatTimestamp } from "@/lib/format";
import type { CreateVisualBody, VisualModelInfo } from "@/lib/higgsfield/api-types";
import { SOURCE_LABEL } from "@/lib/higgsfield/source-labels";
import type { ProjectDTO, VisualDTO, VisualKind } from "@/lib/types";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { formatUsd } from "./generator-fields";
import { isVisualActive, useCreateVisual, useDeleteVisual, useSetProjectCover } from "./use-visuals";
import { isVideoKind, KIND_LABEL, VisualMedia, visualParams } from "./visual-media";

type Filter = "all" | "cover" | "card" | "shortform" | "article" | "motion";

const FILTERS: Array<{ id: Filter; label: string; kinds: VisualKind[] }> = [
  { id: "all", label: "전체", kinds: [] },
  { id: "cover", label: "커버", kinds: ["cover"] },
  { id: "card", label: "카드 배경", kinds: ["quote_card", "quote_card_story"] },
  { id: "shortform", label: "숏폼", kinds: ["shortform_cover", "shortform_vertical"] },
  { id: "article", label: "기사", kinds: ["article_hero"] },
  { id: "motion", label: "모션", kinds: ["motion"] },
];

/** 인터뷰 커버로 지정할 수 있는 종류 (가로·정사각 이미지 — 세로 표지·세로 카드·영상은 빼요) */
const COVER_KINDS: ReadonlySet<VisualKind> = new Set(["cover", "quote_card", "article_hero"]);

export function VisualGallery({
  project,
  visuals,
  models,
  onUseForCard,
  onUseForShortform,
  onUseForMotion,
}: {
  project: ProjectDTO;
  visuals: VisualDTO[];
  models: VisualModelInfo[];
  onUseForCard?: (v: VisualDTO) => void;
  onUseForShortform?: (v: VisualDTO) => void;
  onUseForMotion?: (v: VisualDTO) => void;
}) {
  const [filter, setFilter] = React.useState<Filter>("all");
  const kinds = FILTERS.find((f) => f.id === filter)?.kinds ?? [];
  const shown = kinds.length ? visuals.filter((v) => kinds.includes(v.kind)) : visuals;
  const active = visuals.filter(isVisualActive).length;
  const byId = new Map(visuals.map((v) => [v.id, v]));

  return (
    <section className="grid grid-cols-1 gap-3" aria-labelledby="visual-gallery-title" data-testid="visuals-gallery">
      <SectionTitle
        title={<span id="visual-gallery-title">생성 기록</span>}
        description={
          <>
            완성되면 바로 이 서버에 저장돼요(Higgsfield 원본은 약 7일 뒤 지워져요)
            {active ? <span className="tabular"> · 진행 중 {active}개</span> : ""}
          </>
        }
        actions={
          visuals.length ? (
            <div className="flex flex-wrap gap-1" role="group" aria-label="종류로 거르기">
              {FILTERS.map((f) => (
                <Button key={f.id} type="button" size="xs" variant={filter === f.id ? "secondary" : "ghost"} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                  {f.label}
                </Button>
              ))}
            </div>
          ) : null
        }
      />
      {shown.length ? (
        <ul className="enter-stagger grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((v, i) => (
            <VisualCard
              key={v.id}
              index={i}
              visual={v}
              project={project}
              modelLabel={models.find((m) => m.id === v.model)?.label ?? v.model ?? "Higgsfield"}
              source={v.sourceVisualId ? (byId.get(v.sourceVisualId) ?? null) : null}
              onUseForCard={onUseForCard}
              onUseForShortform={onUseForShortform}
              onUseForMotion={onUseForMotion}
            />
          ))}
        </ul>
      ) : (
        <EmptyState
          compact
          title={visuals.length ? "이 종류의 비주얼이 없어요" : "아직 만든 비주얼이 없어요"}
          description={visuals.length ? undefined : "위에서 커버·카드 배경·숏폼 표지·기사 대표 이미지·모션 클립·세로 숏폼을 만들면 여기에 진행 상황과 결과가 남아요"}
        />
      )}
    </section>
  );
}

function VisualCard({
  visual,
  index,
  project,
  modelLabel,
  source,
  onUseForCard,
  onUseForShortform,
  onUseForMotion,
}: {
  visual: VisualDTO;
  index: number;
  project: ProjectDTO;
  modelLabel: string;
  source: VisualDTO | null;
  onUseForCard?: (v: VisualDTO) => void;
  onUseForShortform?: (v: VisualDTO) => void;
  onUseForMotion?: (v: VisualDTO) => void;
}) {
  const [confirm, setConfirm] = React.useState(false);
  const del = useDeleteVisual(project.id);
  const setCover = useSetProjectCover(project.id);
  const cancel = useCancelJob();
  const retry = useCreateVisual(project.id);
  const p = visualParams(visual);
  const active = isVisualActive(visual);
  const completed = visual.status === "completed" && Boolean(visual.outputUrl);
  const isImage = !isVideoKind(visual.kind);
  const isCover = project.coverVisualId === visual.id;
  const canBeCover = COVER_KINDS.has(visual.kind);
  const cost = formatUsd(visual.costEstimateUsd);
  const origin = p.origin ?? null;
  const vertical = visual.kind === "shortform_vertical" ? (p.vertical ?? null) : null;
  const isLocal = visual.provider === "local";
  const isCardKind = visual.kind === "quote_card" || visual.kind === "quote_card_story";

  const retryBody = (): CreateVisualBody => {
    if (vertical) {
      return {
        kind: "shortform_vertical",
        prompt: visual.prompt,
        mediaId: vertical.mediaId,
        startMs: vertical.startMs,
        endMs: vertical.endMs,
        frame: vertical.frame,
        ...(origin && origin.kind !== "manual" && origin.id ? { sourceKind: origin.kind, sourceId: origin.id } : {}),
      };
    }
    const manual = origin?.kind === "manual";
    return {
      kind: visual.kind,
      model: visual.model ?? undefined,
      prompt: visual.prompt,
      ...((visual.kind === "cover" || visual.kind === "article_hero") && p.aspectRatio ? { aspectRatio: p.aspectRatio } : {}),
      ...(p.resolution ? { resolution: p.resolution } : {}),
      ...(p.durationSec ? { durationSec: p.durationSec } : {}),
      ...(p.negativePrompt ? { negativePrompt: p.negativePrompt } : {}),
      ...(visual.quoteId ? { quoteId: visual.quoteId } : {}),
      ...(visual.sourceVisualId ? { sourceVisualId: visual.sourceVisualId } : {}),
      ...(visual.sourceKind && visual.sourceKind !== "manual" && visual.sourceId ? { sourceKind: visual.sourceKind, sourceId: visual.sourceId } : {}),
      ...(manual ? { sourceKind: "manual" as const } : {}),
      ...(origin?.title ? { title: origin.title } : {}),
      ...(manual && origin?.reason ? { reason: origin.reason } : {}),
      ...(manual && origin?.subtitle ? { subtitle: origin.subtitle } : {}),
      ...(p.channel ? { channel: p.channel.slug ?? p.channel.name } : {}),
    };
  };

  return (
    <li
      className={cn("grid min-w-0 content-start overflow-hidden rounded-xl border bg-card", isCover && "border-primary")}
      style={{ "--i": index } as React.CSSProperties}
      data-testid="visual-card"
      data-visual-id={visual.id}
      data-kind={visual.kind}
      data-status={visual.status}
    >
      <VisualMedia visual={visual} posterUrl={source?.outputUrl} aspect={null} className="aspect-[4/3] border-b" fit={visual.kind === "cover" || visual.kind === "article_hero" ? "cover" : "contain"} />

      <div className="grid gap-2.5 p-3.5">
        <div className="flex flex-wrap items-center gap-2" role="status">
          <span className="text-sm font-medium">{KIND_LABEL[visual.kind]}</span>
          {isCover ? <Badge variant="success">현재 커버</Badge> : null}
          <JobStatusBadge status={visual.status} progress={visual.job?.progress} />
          <span className="ml-auto text-xs text-muted-foreground" title={new Date(visual.createdAt).toLocaleString("ko-KR")}>
            {formatRelative(visual.createdAt)}
          </span>
        </div>

        {active ? (
          <div className="grid gap-1.5">
            <Progress value={(visual.job?.progress ?? 0) * 100} indeterminate={!visual.job || visual.job.progress === 0} />
            <p className="text-xs text-muted-foreground" data-testid="visual-stage">
              {visual.job?.stage ?? "대기 중"}
            </p>
          </div>
        ) : null}

        {visual.status === "failed" && visual.error ? <ErrorNotice title="만들지 못했어요" error={visual.error} /> : null}
        {visual.status === "canceled" ? <p className="text-xs text-muted-foreground">취소한 생성이에요. 과금되지 않았거나(대기 중 취소) 결과를 받지 않았어요.</p> : null}

        {isCardKind && p.quote?.text ? (
          <p className="line-clamp-2 text-sm">
            {p.quote.isDemo ? <DemoBadge className="mr-1 align-middle" reason="데모 정리(데모 AI·데모 전사문 근거)의 발언으로 만든 카드 배경이에요." /> : null}
            &ldquo;{p.quote.text}&rdquo;{p.quote.speaker ? <span className="text-muted-foreground"> — {p.quote.speaker}</span> : null}
          </p>
        ) : null}
        {origin?.title && !isCardKind ? (
          <p className="line-clamp-2 text-sm" data-testid="visual-origin">
            {origin.isDemo ? <DemoBadge className="mr-1 align-middle" reason="데모 데이터(데모 정리·데모 후보)의 문구로 만든 결과예요." /> : null}
            {origin.title}
            {p.channel ? <span className="text-muted-foreground"> · {p.channel.name}</span> : null}
          </p>
        ) : null}
        {vertical ? (
          <div className="grid gap-1 text-xs text-muted-foreground" data-testid="visual-vertical-meta">
            <p className="flex flex-wrap items-center gap-1.5">
              <Badge variant="neutral">기본 변환</Badge>
              <span className="tabular">
                {formatTimestamp(vertical.startMs)}–{formatTimestamp(vertical.endMs)} · {vertical.frame === "pad" ? "종이색 여백" : "가운데 자르기"}
              </span>
            </p>
            <p className="truncate" title={vertical.mediaName}>
              원본 {vertical.mediaName}
            </p>
          </div>
        ) : (
          <p className="line-clamp-2 font-mono text-xs text-muted-foreground" title={visual.prompt}>
            {visual.prompt}
          </p>
        )}
        <dl className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          {visual.sourceKind && visual.sourceKind !== "manual" && SOURCE_LABEL[visual.sourceKind] ? (
            <div className="flex gap-1" data-testid="visual-source-label">
              <dt>출처</dt>
              <dd>{SOURCE_LABEL[visual.sourceKind]}</dd>
            </div>
          ) : null}
          <div className="flex gap-1">
            <dt className="sr-only">모델</dt>
            <dd>{isLocal ? "이 서버에서 변환" : modelLabel}</dd>
          </div>
          {cost ? (
            <div className="flex gap-1">
              <dt>예상</dt>
              <dd className="tabular">{cost}</dd>
            </div>
          ) : null}
          {visual.width && visual.height ? (
            <div className="flex gap-1">
              <dt className="sr-only">크기</dt>
              <dd className="tabular">
                {visual.width}×{visual.height}
              </dd>
            </div>
          ) : null}
          {visual.durationMs ? (
            <div className="flex gap-1">
              <dt className="sr-only">길이</dt>
              <dd className="tabular">{formatDuration(visual.durationMs)}</dd>
            </div>
          ) : null}
        </dl>

        <div className="flex flex-wrap items-center gap-1.5">
          {completed && canBeCover ? (
            <Button size="xs" variant={isCover ? "secondary" : "outline"} disabled={isCover} loading={setCover.isPending} onClick={() => setCover.mutate({ coverVisualId: visual.id })}>
              <ImageUp /> {isCover ? "현재 커버" : "커버로 지정"}
            </Button>
          ) : null}
          {completed ? (
            <Button asChild size="xs" variant="outline">
              <a href={`${visual.outputUrl}?download=1`} download>
                <Download /> 내려받기
              </a>
            </Button>
          ) : null}
          {active && visual.job ? (
            <Button
              size="xs"
              variant="ghost"
              loading={cancel.isPending}
              onClick={() => cancel.mutate(visual.job!.id, { onSuccess: () => toast.success("생성을 취소했어요."), onError: (e) => toast.error(errorMessage(e)) })}
            >
              <X /> 취소
            </Button>
          ) : null}
          {visual.status === "failed" || visual.status === "canceled" ? (
            <Button size="xs" variant="outline" loading={retry.isPending} onClick={() => retry.mutate(retryBody(), { onError: (e) => toast.error(errorMessage(e)) })}>
              <RotateCcw /> 다시 만들기
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-xs" variant="ghost" aria-label="비주얼 메뉴" className="ml-auto">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {completed && isCardKind && onUseForCard ? (
                <DropdownMenuItem onSelect={() => onUseForCard(visual)}>
                  <LayoutTemplate /> 카드로 만들기
                </DropdownMenuItem>
              ) : null}
              {completed && visual.kind === "shortform_cover" && onUseForShortform ? (
                <DropdownMenuItem onSelect={() => onUseForShortform(visual)}>
                  <RectangleVertical /> 표지로 만들기
                </DropdownMenuItem>
              ) : null}
              {completed && isImage && onUseForMotion ? (
                <DropdownMenuItem onSelect={() => onUseForMotion(visual)}>
                  <Clapperboard /> 모션 클립으로 만들기
                </DropdownMenuItem>
              ) : null}
              {completed && ((isCardKind && onUseForCard) || (visual.kind === "shortform_cover" && onUseForShortform) || (isImage && onUseForMotion)) ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem destructive onSelect={() => setConfirm(true)}>
                <Trash2 /> 삭제
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="비주얼을 삭제할까요?"
        description={`${KIND_LABEL[visual.kind]}과(와) 이 서버에 저장된 파일이 삭제돼요.${active ? " 진행 중인 생성은 취소해요." : ""}${isCover ? " 인터뷰 커버는 기본 이미지로 돌아가요." : ""}`}
        confirmLabel="삭제"
        destructive
        loading={del.isPending}
        onConfirm={() => del.mutate(visual.id, { onSuccess: () => setConfirm(false) })}
      />
    </li>
  );
}
