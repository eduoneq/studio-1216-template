"use client";

import * as React from "react";
import { ImagePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/common/status";
import type { CreateVisualBody, VisualModelInfo } from "@/lib/higgsfield/api-types";
import { parseRatio } from "@/lib/higgsfield/aspect";
import type { ErrorInfo, ProjectDTO, VisualDTO } from "@/lib/types";
import { EstimateButton, EstimateResult, ModelSelect, OptionSelect, PromptField, useEstimate } from "./generator-fields";
import { toErrorInfo, useCreateVisual, useVisualSuggestion } from "./use-visuals";
import { VisualMedia } from "./visual-media";

export function ratioLabel(r: string): string {
  const v = parseRatio(r);
  if (v === null) return r;
  return `${r} ${Math.abs(v - 1) < 0.01 ? "정사각형" : v > 1 ? "가로" : "세로"}`;
}

/** 인터뷰 커버 이미지 생성 (기본 16:9) */
export function CoverGenerator({ project, models, defaultModel, latest }: { project: ProjectDTO; models: VisualModelInfo[]; defaultModel: string; latest: VisualDTO | null }) {
  const imageModels = models.filter((m) => m.kind === "image");
  const suggest = useVisualSuggestion(project.id, "cover");
  const suggested = suggest.data?.suggestion.prompt ?? "";
  const [promptEdit, setPromptEdit] = React.useState<string | null>(null);
  const prompt = promptEdit ?? suggested;

  const [modelPick, setModelPick] = React.useState<string | null>(null);
  const model = imageModels.find((m) => m.id === modelPick) ?? imageModels.find((m) => m.id === defaultModel) ?? imageModels[0];
  const [ratioPick, setRatioPick] = React.useState<string | null>(null);
  const ratio = model && ratioPick && model.aspectRatios.includes(ratioPick) ? ratioPick : model?.aspectRatios.includes("16:9") ? "16:9" : (model?.defaultAspectRatio ?? "16:9");
  const [resPick, setResPick] = React.useState<string | null>(null);
  const resolution = model && resPick && model.resolutions.includes(resPick) ? resPick : (model?.defaultResolution ?? undefined);

  const body: CreateVisualBody | null = model ? { kind: "cover", model: model.id, prompt: prompt.trim(), aspectRatio: ratio, ...(resolution ? { resolution } : {}) } : null;
  const estimate = useEstimate(body ? { ...body, projectId: project.id } : null);
  const create = useCreateVisual(project.id);
  const [createError, setCreateError] = React.useState<ErrorInfo | null>(null);
  const tooLong = model ? prompt.trim().length > model.maxPromptLength : false;
  const canSubmit = Boolean(body && prompt.trim() && !tooLong);

  if (!model) return <p className="text-sm text-muted-foreground">쓸 수 있는 이미지 모델이 없어요.</p>;

  return (
    // 좁은 화면: grid-cols-1(= minmax(0,1fr)) — 열 너비를 정하지 않으면 aspect-video 자리표시가 최소 내용 폭(660px)으로 열을 넓혀 화면이 가로로 밀린다
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <form
        className="grid min-w-0 content-start gap-4"
        aria-label="커버 이미지 생성"
        onSubmit={(e) => {
          e.preventDefault();
          if (!body || !canSubmit) return;
          setCreateError(null);
          create.mutate(body, { onError: (err) => setCreateError(toErrorInfo(err)) });
        }}
      >
        <PromptField
          id="visual-cover-prompt"
          value={prompt}
          onChange={setPromptEdit}
          maxLength={model.maxPromptLength}
          edited={promptEdit !== null && promptEdit !== suggested}
          onReset={() => setPromptEdit(null)}
          basedOn={suggest.data?.suggestion.basedOn}
          loading={suggest.isLoading}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <ModelSelect id="visual-cover-model" models={imageModels} value={model.id} onChange={setModelPick} />
          <OptionSelect
            id="visual-cover-ratio"
            label="화면비"
            value={ratio}
            options={model.aspectRatios.map((r) => ({ value: r, label: ratioLabel(r) }))}
            onChange={setRatioPick}
            hint="인터뷰 목록 카드에는 16:9가 잘 맞아요"
          />
          {model.resolutions.length > 1 && resolution ? (
            <OptionSelect id="visual-cover-resolution" label="해상도" value={resolution} options={model.resolutions.map((r) => ({ value: r, label: r.toUpperCase() }))} onChange={setResPick} />
          ) : null}
        </div>
        <EstimateResult result={estimate.result} />
        {createError ? <ErrorNotice title="생성을 요청하지 못했어요" error={createError} /> : null}
        <div className="flex flex-wrap gap-2">
          <EstimateButton onClick={estimate.run} pending={estimate.pending} disabled={!canSubmit} />
          <Button type="submit" loading={create.isPending} disabled={!canSubmit}>
            <ImagePlus /> 커버 생성
          </Button>
        </div>
      </form>

      <div className="grid min-w-0 content-start gap-2" data-testid="cover-latest">
        <p className="text-sm font-medium text-muted-foreground">최근 커버</p>
        {latest ? (
          <VisualMedia visual={latest} className="rounded-xl border" fit="cover" />
        ) : (
          <div className="flex aspect-video w-full min-w-0 items-center justify-center rounded-xl border border-dashed bg-muted/50 p-4 text-center text-sm text-muted-foreground">
            아직 만든 커버가 없어요. 만들면 여기와 아래 생성 기록에 나타나요
          </div>
        )}
        {latest ? <p className="text-xs text-muted-foreground">완성되면 아래 생성 기록의 &lsquo;커버로 지정&rsquo;으로 인터뷰 목록 카드 이미지를 바꿀 수 있어요</p> : null}
      </div>
    </div>
  );
}
