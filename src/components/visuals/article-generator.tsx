"use client";

import * as React from "react";
import { ImagePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox, Skeleton } from "@/components/ui/controls";
import { Input, Label, Textarea } from "@/components/ui/input";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import { nearestAspectRatio } from "@/lib/higgsfield/aspect";
import type { CreateVisualBody, VisualModelInfo } from "@/lib/higgsfield/api-types";
import type { ErrorInfo, ProjectDTO, VisualDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ChannelSelect, EstimateButton, EstimateResult, ModelSelect, PromptField, useChannelChoice, useEstimate } from "./generator-fields";
import { sourceKey } from "./shortform-generator";
import { approvalGroups, MANUAL_KEY, SourcePicker } from "./source-picker";
import { toErrorInfo, useCreateVisual, useDebounced, useVisualSources, useVisualSuggestionWith } from "./use-visuals";
import { VisualMedia, visualParams } from "./visual-media";

const SIZES = [
  { ratio: "16:9", label: "16:9 가로", hint: "기사 머리·블로그" },
  { ratio: "1:1", label: "1:1 정사각형", hint: "뉴스레터·SNS" },
] as const;

const DEMO_SOURCE_REASON = "데모 데이터에서 온 기사 문구예요. 실제 인터뷰 내용이 아닐 수 있어요.";

/** 인터뷰 기사 대표 이미지 (16:9 · 1:1) — 기사 제목·부제의 상징 오브젝트, 글자를 얹지 않는 깨끗한 사진 */
export function ArticleGenerator({ project, models, defaultModel, visuals }: { project: ProjectDTO; models: VisualModelInfo[]; defaultModel: string; visuals: VisualDTO[] }) {
  const sourcesQ = useVisualSources(project.id);
  const articles = React.useMemo(() => (sourcesQ.data?.sources ?? []).filter((s) => s.kind === "article"), [sourcesQ.data]);
  const { channels, selected: selectedChannel, setChannel } = useChannelChoice(sourcesQ.data);
  const [pick, setPick] = React.useState<string | null>(null);
  const selectedKey = pick ?? (articles[0] ? sourceKey(articles[0]) : MANUAL_KEY);
  const article = articles.find((a) => sourceKey(a) === selectedKey) ?? null;

  const [texts, setTexts] = React.useState<Record<string, { title?: string; subtitle?: string }>>({});
  const t = texts[selectedKey] ?? {};
  const title = t.title ?? article?.title ?? "";
  const subtitle = t.subtitle ?? article?.subtitle ?? "";
  const setText = (patch: { title?: string; subtitle?: string }) => setTexts((cur) => ({ ...cur, [selectedKey]: { ...cur[selectedKey], ...patch } }));
  const [sizes, setSizes] = React.useState<Record<string, boolean>>({ "16:9": true, "1:1": true });
  const chosen = SIZES.filter((s) => sizes[s.ratio]).map((s) => s.ratio);

  const dTitle = useDebounced(title.trim());
  const dSubtitle = useDebounced(subtitle.trim());
  const sugg = useVisualSuggestionWith(
    project.id,
    "article_hero",
    { sourceKind: article ? "article" : null, sourceId: article?.id ?? null, title: dTitle, subtitle: dSubtitle, channel: selectedChannel?.slug ?? null },
    Boolean(dTitle),
  );
  const suggested = dTitle ? (sugg.data?.suggestion.prompt ?? "") : "";
  const [edits, setEdits] = React.useState<Record<string, string>>({});
  const edit = edits[selectedKey];
  const prompt = edit ?? suggested;

  const imageModels = models.filter((m) => m.kind === "image");
  const [modelPick, setModelPick] = React.useState<string | null>(null);
  const model = imageModels.find((m) => m.id === modelPick) ?? imageModels.find((m) => m.id === defaultModel) ?? imageModels[0];

  const bodyFor = (ratio: string): CreateVisualBody | null =>
    model
      ? {
          kind: "article_hero",
          model: model.id,
          prompt: prompt.trim(),
          aspectRatio: ratio,
          sourceKind: article ? "article" : "manual",
          ...(article ? { sourceId: article.id } : {}),
          title: title.trim(),
          ...(subtitle.trim() ? { subtitle: subtitle.trim() } : {}),
          ...(selectedChannel ? { channel: selectedChannel.slug } : {}),
        }
      : null;
  const wideBody = sizes["16:9"] ? bodyFor("16:9") : null;
  const squareBody = sizes["1:1"] ? bodyFor("1:1") : null;
  const wideEstimate = useEstimate(wideBody ? { ...wideBody, projectId: project.id } : null);
  const squareEstimate = useEstimate(squareBody ? { ...squareBody, projectId: project.id } : null);
  const create = useCreateVisual(project.id);
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<ErrorInfo | null>(null);
  const canSubmit = Boolean(model && title.trim() && prompt.trim() && chosen.length && prompt.trim().length <= (model?.maxPromptLength ?? 0));

  const submit = async () => {
    setCreateError(null);
    setCreating(true);
    try {
      for (const ratio of chosen) {
        const b = bodyFor(ratio);
        if (b) await create.mutateAsync(b);
      }
    } catch (err) {
      setCreateError(toErrorInfo(err));
    } finally {
      setCreating(false);
    }
  };

  const latestFor = (ratio: string) => visuals.find((v) => v.kind === "article_hero" && visualParams(v).aspectRatio === ratio) ?? null;
  const nearest = (ratio: string) => (model ? nearestAspectRatio(ratio, model.aspectRatios) : null);

  if (sourcesQ.isLoading) return <Skeleton className="h-80 rounded-xl" />;
  if (sourcesQ.error) return <ErrorNotice title="기사 초안을 불러오지 못했어요" error={toErrorInfo(sourcesQ.error)} />;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <form
        className="grid min-w-0 content-start gap-4"
        aria-label="기사 대표 이미지 생성"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) void submit();
        }}
      >
        <SourcePicker
          label="대표 이미지를 만들 기사"
          groups={approvalGroups(
            "article",
            articles,
            (a) => ({
              key: sourceKey(a),
              primary: a.title ?? a.text,
              secondary: [a.subtitle, a.approved ? null : "승인 전 원고예요 — 승인 뒤 문구가 바뀔 수 있어요"].filter(Boolean).join(" · ") || null,
              demo: a.isDemo,
            }),
            "아직 기사 초안이 없어요. 원고·전달에서 인터뷰 기사 초안을 만들면 여기에 나와요",
          )}
          value={selectedKey}
          onChange={setPick}
          manualLabel="제목을 직접 적어 만들기"
          manualDescription="기사 초안 없이 제목과 부제를 적어요"
          demoReason={DEMO_SOURCE_REASON}
        />
        {article?.isDemo ? (
          <p className="flex items-start gap-2 text-sm" data-demo="true">
            <DemoBadge className="mt-0.5" />
            <span>{DEMO_SOURCE_REASON}</span>
          </p>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid content-start gap-1.5 sm:col-span-2">
            <Label htmlFor="visual-article-title">기사 제목</Label>
            <Input id="visual-article-title" value={title} maxLength={200} onChange={(e) => setText({ title: e.target.value })} placeholder="예: 버스에서 쓴 사표, 동네 빵집이 되다" />
          </div>
          <div className="grid content-start gap-1.5 sm:col-span-2">
            <Label htmlFor="visual-article-subtitle">부제 (선택)</Label>
            <Textarea id="visual-article-subtitle" rows={2} value={subtitle} maxLength={600} onChange={(e) => setText({ subtitle: e.target.value })} />
            <p className="text-xs text-muted-foreground">대표 이미지에는 글자를 얹지 않아요. 제목·부제는 상징 오브젝트를 고르는 데만 써요</p>
          </div>
          <ChannelSelect id="visual-article-channel" channels={channels} value={selectedChannel?.slug ?? ""} onChange={setChannel} />
          {model ? <ModelSelect id="visual-article-model" models={imageModels} value={model.id} onChange={setModelPick} /> : null}
        </div>

        <fieldset className="grid gap-1.5">
          <legend className="mb-1 text-sm font-medium">크기</legend>
          <div className="flex flex-wrap gap-2">
            {SIZES.map((s) => {
              const id = `visual-article-size-${s.ratio.replace(":", "-")}`;
              const near = nearest(s.ratio);
              return (
                <label
                  key={s.ratio}
                  htmlFor={id}
                  className={cn("flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border bg-card px-3 py-2 transition-colors hover:bg-muted", sizes[s.ratio] && "border-primary bg-secondary")}
                >
                  <Checkbox id={id} checked={Boolean(sizes[s.ratio])} onCheckedChange={(v) => setSizes((cur) => ({ ...cur, [s.ratio]: v === true }))} aria-label={s.label} />
                  <span className="grid">
                    <span className="tabular text-sm font-medium">{s.label}</span>
                    <span className="text-xs text-muted-foreground">{near && near !== s.ratio ? `${model?.label}은(는) 가장 가까운 ${near}로 만들어요` : s.hint}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        {model ? (
          <PromptField
            id="visual-article-prompt"
            value={prompt}
            onChange={(v) => setEdits((cur) => ({ ...cur, [selectedKey]: v }))}
            maxLength={model.maxPromptLength}
            edited={edit !== undefined && edit !== suggested}
            onReset={() =>
              setEdits((cur) => {
                const next = { ...cur };
                delete next[selectedKey];
                return next;
              })
            }
            basedOn={dTitle ? sugg.data?.suggestion.basedOn : ["제목을 적으면 추천 프롬프트를 만들어요"]}
            loading={sugg.isLoading}
          />
        ) : (
          <p className="text-sm text-muted-foreground">쓸 수 있는 이미지 모델이 없어요.</p>
        )}
        <EstimateResult result={wideEstimate.result} note="16:9" />
        <EstimateResult result={squareEstimate.result} note="1:1" />
        {createError ? <ErrorNotice title="생성을 요청하지 못했어요" error={createError} /> : null}
        <div className="flex flex-wrap gap-2">
          <EstimateButton
            onClick={() => {
              if (wideBody) wideEstimate.run();
              if (squareBody) squareEstimate.run();
            }}
            pending={wideEstimate.pending || squareEstimate.pending}
            disabled={!canSubmit}
          />
          <Button type="submit" loading={creating} disabled={!canSubmit}>
            <ImagePlus /> 대표 이미지 생성{chosen.length > 1 ? ` (${chosen.length}장)` : ""}
          </Button>
        </div>
      </form>

      <div className="grid min-w-0 content-start gap-3" data-testid="article-latest">
        <p className="text-sm font-medium text-muted-foreground">최근 대표 이미지</p>
        {SIZES.map((s) => {
          const v = latestFor(s.ratio);
          return (
            <div key={s.ratio} className="grid gap-1.5">
              <span className="tabular text-xs text-muted-foreground">{s.label}</span>
              {v ? (
                <VisualMedia visual={v} className="rounded-xl border" fit="cover" aspect={s.ratio === "1:1" ? "1 / 1" : "16 / 9"} />
              ) : (
                <div
                  className={cn("flex w-full min-w-0 items-center justify-center rounded-xl border border-dashed bg-muted/50 p-4 text-center text-sm text-muted-foreground", s.ratio === "1:1" ? "mx-auto aspect-square max-w-[12rem]" : "aspect-video")}
                >
                  아직 없어요
                </div>
              )}
            </div>
          );
        })}
        <p className="text-xs text-muted-foreground">완성되면 아래 생성 기록에서 내려받을 수 있어요. 두 크기 모두 인터뷰 커버로도 지정할 수 있어요</p>
      </div>
    </div>
  );
}
