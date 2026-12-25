"use client";

import * as React from "react";
import { Clapperboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorNotice } from "@/components/common/status";
import { EMPTY_ART } from "@/lib/brand";
import type { CreateVisualBody, VisualModelInfo } from "@/lib/higgsfield/api-types";
import type { ErrorInfo, ProjectDTO, VisualDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { EstimateButton, EstimateResult, ModelSelect, OptionSelect, PromptField, useEstimate } from "./generator-fields";
import { toErrorInfo, useCreateVisual, useVisualSuggestionWith } from "./use-visuals";
import { isVideoKind, KIND_LABEL, VisualMedia, visualAspect } from "./visual-media";

/** 원본 이미지가 세로(9:16 계열)인지 — 파일 크기 > 모델에 보낸 비율 순으로 본다 */
function isPortrait(v: VisualDTO): boolean {
  if (v.width && v.height) return v.height > v.width;
  return v.kind === "shortform_cover" || v.kind === "quote_card_story";
}

/** 완성된 이미지(커버·카드 배경·숏폼 표지·기사 대표 이미지) → 짧은 모션 클립 (이미지 → 영상, 소리 없음) */
export function MotionGenerator({
  project,
  models,
  defaultModel,
  visuals,
  sourceId,
  onSourceChange,
  onGoCover,
}: {
  project: ProjectDTO;
  models: VisualModelInfo[];
  defaultModel: string;
  visuals: VisualDTO[];
  sourceId: string | null;
  onSourceChange: (id: string) => void;
  onGoCover: () => void;
}) {
  const videoModels = models.filter((m) => m.kind === "video");
  const images = visuals.filter((v) => !isVideoKind(v.kind) && v.status === "completed" && v.outputUrl);
  // 기본 원본: 직접 고른 이미지 > 지금 프로젝트 커버로 쓰는 생성 이미지 > 가장 최근 이미지
  const source = images.find((v) => v.id === sourceId) ?? images.find((v) => v.id === project.coverVisualId) ?? images[0] ?? null;

  const suggest = useVisualSuggestionWith(project.id, "motion", { sourceVisualId: source?.id ?? null });
  const suggested = suggest.data?.suggestion.prompt ?? "";
  const [promptEdit, setPromptEdit] = React.useState<string | null>(null);
  const prompt = promptEdit ?? suggested;

  const [modelPick, setModelPick] = React.useState<string | null>(null);
  const model = videoModels.find((m) => m.id === modelPick) ?? videoModels.find((m) => m.id === defaultModel) ?? videoModels[0];
  const [durationPick, setDurationPick] = React.useState<number | null>(null);
  const duration = model && durationPick !== null && model.durations.includes(durationPick) ? durationPick : (model?.defaultDuration ?? null);
  const [resPick, setResPick] = React.useState<string | null>(null);
  const resolution = model && resPick && model.resolutions.includes(resPick) ? resPick : (model?.defaultResolution ?? undefined);

  const body: CreateVisualBody | null =
    model && source && duration ? { kind: "motion", model: model.id, prompt: prompt.trim(), sourceVisualId: source.id, durationSec: duration, ...(resolution ? { resolution } : {}) } : null;
  const estimate = useEstimate(body ? { ...body, projectId: project.id } : null);
  const create = useCreateVisual(project.id);
  const [createError, setCreateError] = React.useState<ErrorInfo | null>(null);
  const canSubmit = Boolean(body && model && prompt.trim().length <= model.maxPromptLength && (!model.promptRequired || prompt.trim()));

  const latest = source ? (visuals.find((v) => v.kind === "motion" && v.sourceVisualId === source.id) ?? null) : null;
  const portrait = source ? isPortrait(source) : false;

  if (!images.length) {
    return (
      <EmptyState
        compact
        image={EMPTY_ART.interviews}
        title="먼저 이미지를 만들어 주세요"
        description="모션 클립은 완성된 커버·카드 배경·숏폼 표지·기사 대표 이미지를 짧은 영상으로 움직여요"
        action={
          <Button size="sm" variant="outline" onClick={onGoCover}>
            커버 이미지 만들기
          </Button>
        }
      />
    );
  }
  if (!model) return <p className="text-sm text-muted-foreground">쓸 수 있는 영상 모델이 없어요.</p>;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <form
        className="grid min-w-0 content-start gap-4"
        aria-label="모션 클립 생성"
        onSubmit={(e) => {
          e.preventDefault();
          if (!body || !canSubmit) return;
          setCreateError(null);
          create.mutate(body, { onError: (err) => setCreateError(toErrorInfo(err)) });
        }}
      >
        <fieldset className="grid min-w-0 gap-2">
          <legend className="mb-1 text-sm font-medium">움직일 이미지</legend>
          <div role="radiogroup" aria-label="모션 원본 이미지" className="flex flex-wrap gap-2">
            {images.map((v) => {
              const checked = v.id === source?.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  aria-label={`${KIND_LABEL[v.kind]} — ${v.prompt.slice(0, 60)}`}
                  onClick={() => onSourceChange(v.id)}
                  className={cn("press relative h-16 overflow-hidden rounded-lg bg-muted outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring", checked && "outline-2 outline-primary")}
                  style={{ aspectRatio: visualAspect(v) }}
                  data-testid="motion-source-option"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={v.outputUrl!} alt="" className="size-full object-cover" loading="lazy" />
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground" data-testid="motion-orientation">
            {portrait ? "세로(9:16) 원본이에요. " : ""}영상 비율은 따로 보내지 않고 모델이 원본 이미지를 보고 정해요
          </p>
        </fieldset>

        <PromptField
          id="visual-motion-prompt"
          value={prompt}
          onChange={setPromptEdit}
          maxLength={model.maxPromptLength}
          edited={promptEdit !== null && promptEdit !== suggested}
          onReset={() => setPromptEdit(null)}
          basedOn={suggest.data?.suggestion.basedOn}
          loading={suggest.isLoading}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <ModelSelect id="visual-motion-model" models={videoModels} value={model.id} onChange={setModelPick} />
          {duration !== null ? (
            <OptionSelect
              id="visual-motion-duration"
              label="길이"
              value={String(duration)}
              options={model.durations.map((d) => ({ value: String(d), label: `${d}초` }))}
              onChange={(v) => setDurationPick(Number(v))}
              hint="소리 없는 클립으로 만들어요"
            />
          ) : null}
          {model.resolutions.length > 1 && resolution ? (
            <OptionSelect
              id="visual-motion-resolution"
              label="해상도"
              value={resolution}
              options={model.resolutions.map((r) => ({ value: r, label: r }))}
              onChange={setResPick}
              hint="해상도가 높을수록 비용이 커요"
            />
          ) : null}
        </div>
        <EstimateResult result={estimate.result} note="원본 이미지를 올려 계산" />
        {createError ? <ErrorNotice title="생성을 요청하지 못했어요" error={createError} /> : null}
        <div className="flex flex-wrap gap-2">
          <EstimateButton onClick={estimate.run} pending={estimate.pending} disabled={!canSubmit} />
          <Button type="submit" loading={create.isPending} disabled={!canSubmit}>
            <Clapperboard /> 모션 클립 생성
          </Button>
        </div>
      </form>

      <div className="grid min-w-0 content-start gap-2">
        <p className="text-sm font-medium text-muted-foreground">{latest ? "이 이미지의 최근 모션" : "원본 이미지"}</p>
        {latest ? (
          <VisualMedia visual={latest} posterUrl={source?.outputUrl} className="rounded-xl border" fit="contain" />
        ) : source ? (
          <div className="overflow-hidden rounded-xl border bg-muted" style={{ aspectRatio: visualAspect(source) }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={source.outputUrl!} alt="모션 원본 이미지" className="size-full object-cover" />
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">
          만들 때 원본 이미지를 Higgsfield에 올려요. 완성된 영상은 이 서버에 저장돼 Higgsfield 보존 기간(7일)이 지나도 남아요
        </p>
      </div>
    </div>
  );
}
