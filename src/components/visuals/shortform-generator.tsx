"use client";

import * as React from "react";
import { Clapperboard, Download, ImagePlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/controls";
import { Input, Label, Textarea } from "@/components/ui/input";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import { BRAND_COVERS, brandCoverUrl } from "@/lib/brand";
import { formatTimestamp } from "@/lib/format";
import { nearestAspectRatio } from "@/lib/higgsfield/aspect";
import type { CreateVisualBody, VisualModelInfo, VisualSource } from "@/lib/higgsfield/api-types";
import { channelPhoto } from "@/lib/higgsfield/channel-style";
import type { ErrorInfo, ProjectDTO, VisualDTO } from "@/lib/types";
import { ChannelSelect, EstimateButton, EstimateResult, ModelSelect, PromptField, useChannelChoice, useEstimate } from "./generator-fields";
import { safeFileName, saveNodeAsPng } from "./png-export";
import { BackgroundOption, COVER_POSITION, COVER_PREFIX, WHITE_BACKGROUND, type CardBackgroundChoice } from "./quote-card-generator";
import { ShortformCover } from "./shortform-cover";
import { approvalGroups, MANUAL_KEY, SourcePicker } from "./source-picker";
import { isVisualActive, toErrorInfo, useCreateVisual, useDebounced, useVisualSources, useVisualSuggestionWith } from "./use-visuals";
import { visualParams } from "./visual-media";

const CHANNEL_PREFIX = "channel:";
const DEMO_SOURCE_REASON = "데모 데이터에서 온 문구예요. 실제 인터뷰 내용이 아닐 수 있고, 저장한 PNG에 '데모' 표시가 들어가요.";

/** 출처 키: "shortform:<id>" 또는 직접 적기 */
export function sourceKey(s: Pick<VisualSource, "kind" | "id">): string {
  return `${s.kind}:${s.id}`;
}

/** 숏폼 표지 (9:16) — 숏폼 후보(또는 직접 적은 제목)의 상징 오브젝트 배경 + 채널 이름·제목·워드마크를 얹은 PNG */
export function ShortformGenerator({
  project,
  models,
  defaultModel,
  visuals,
  backgroundId,
  onBackgroundChange,
  onUseForMotion,
}: {
  project: ProjectDTO;
  models: VisualModelInfo[];
  defaultModel: string;
  visuals: VisualDTO[];
  backgroundId: CardBackgroundChoice;
  onBackgroundChange: (id: CardBackgroundChoice) => void;
  onUseForMotion: (v: VisualDTO) => void;
}) {
  const sourcesQ = useVisualSources(project.id);
  const candidates = React.useMemo(() => (sourcesQ.data?.sources ?? []).filter((s) => s.kind === "shortform"), [sourcesQ.data]);
  const { channels, selected: selectedChannel, style, setChannel } = useChannelChoice(sourcesQ.data);
  const [pick, setPick] = React.useState<string | null>(null);
  const selectedKey = pick ?? (candidates[0] ? sourceKey(candidates[0]) : MANUAL_KEY);
  const candidate = candidates.find((c) => sourceKey(c) === selectedKey) ?? null;

  // 제목·이유: 후보에서 가져와 고칠 수 있다 (후보마다 따로 기억)
  const [texts, setTexts] = React.useState<Record<string, { title?: string; reason?: string }>>({});
  const t = texts[selectedKey] ?? {};
  const title = t.title ?? candidate?.title ?? candidate?.text ?? "";
  const reason = t.reason ?? candidate?.reason ?? "";
  const setText = (patch: { title?: string; reason?: string }) => setTexts((cur) => ({ ...cur, [selectedKey]: { ...cur[selectedKey], ...patch } }));

  const dTitle = useDebounced(title.trim());
  const dReason = useDebounced(reason.trim());
  const sugg = useVisualSuggestionWith(
    project.id,
    "shortform_cover",
    { sourceKind: candidate ? "shortform" : null, sourceId: candidate?.id ?? null, title: dTitle, reason: dReason, channel: selectedChannel?.slug ?? null },
    Boolean(dTitle),
  );
  const suggested = dTitle ? (sugg.data?.suggestion.prompt ?? "") : "";
  const [edits, setEdits] = React.useState<Record<string, string>>({});
  const edit = edits[selectedKey];
  const prompt = edit ?? suggested;

  const imageModels = models.filter((m) => m.kind === "image");
  const [modelPick, setModelPick] = React.useState<string | null>(null);
  const model = imageModels.find((m) => m.id === modelPick) ?? imageModels.find((m) => m.id === defaultModel) ?? imageModels[0];
  const modelRatio = model ? nearestAspectRatio("9:16", model.aspectRatios) : null;

  const body: CreateVisualBody | null = model
    ? {
        kind: "shortform_cover",
        model: model.id,
        prompt: prompt.trim(),
        sourceKind: candidate ? "shortform" : "manual",
        ...(candidate ? { sourceId: candidate.id } : {}),
        title: title.trim(),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(selectedChannel ? { channel: selectedChannel.slug } : {}),
      }
    : null;
  const estimate = useEstimate(body ? { ...body, projectId: project.id } : null);
  const create = useCreateVisual(project.id);
  const [createError, setCreateError] = React.useState<ErrorInfo | null>(null);
  const canSubmit = Boolean(body && title.trim() && prompt.trim() && model && prompt.trim().length <= model.maxPromptLength);

  // 배경: 완성된 숏폼 표지 배경(이 후보 것 먼저) · 세로 카드 배경 · 채널 사진 · 브랜드 사진 · 흰 바탕
  const backgrounds = visuals.filter((v) => (v.kind === "shortform_cover" || v.kind === "quote_card_story") && v.status === "completed" && v.outputUrl);
  const mine = (v: VisualDTO) => v.kind === "shortform_cover" && (candidate ? v.sourceId === candidate.id : v.sourceKind === "manual" && visualParams(v).origin?.title === title.trim());
  const ordered = [...backgrounds.filter(mine), ...backgrounds.filter((v) => !mine(v))];
  const coverKey = backgroundId?.startsWith(COVER_PREFIX) ? backgroundId.slice(COVER_PREFIX.length) : null;
  const cover = coverKey ? (BRAND_COVERS.find((c) => c.key === coverKey) ?? null) : null;
  const useChannelPhoto = Boolean(backgroundId?.startsWith(CHANNEL_PREFIX) && style);
  const chPhoto = style ? channelPhoto(style, "lg") : null;
  const background =
    backgroundId === WHITE_BACKGROUND || cover || useChannelPhoto ? null : (backgrounds.find((v) => v.id === backgroundId) ?? backgrounds.find(mine) ?? null);
  const backgroundUrl = cover ? brandCoverUrl(cover.key, "lg") : useChannelPhoto && chPhoto ? chPhoto.url : (background?.outputUrl ?? null);
  const active = visuals.find((v) => v.kind === "shortform_cover" && isVisualActive(v) && (candidate ? v.sourceId === candidate.id : v.sourceKind === "manual")) ?? null;
  const demo = Boolean(candidate?.isDemo) || Boolean(background && visualParams(background).origin?.isDemo && mine(background));

  const coverRef = React.useRef<HTMLDivElement>(null);
  const [saving, setSaving] = React.useState(false);
  const savePng = async () => {
    if (!coverRef.current) return;
    setSaving(true);
    try {
      await saveNodeAsPng(coverRef.current, `${safeFileName(title.trim() || project.title)}-숏폼표지.png`, { width: 1080, height: 1920, backgroundColor: "white" });
      toast.success("숏폼 표지를 PNG(1080×1920)로 저장했어요.");
    } catch (err) {
      console.error(err);
      toast.error("PNG로 저장하지 못했어요. 배경 이미지를 불러온 뒤 다시 시도해 주세요.");
    } finally {
      setSaving(false);
    }
  };

  if (sourcesQ.isLoading) return <Skeleton className="h-80 rounded-xl" />;
  if (sourcesQ.error) return <ErrorNotice title="숏폼 후보를 불러오지 못했어요" error={toErrorInfo(sourcesQ.error)} />;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
      <div className="grid min-w-0 content-start gap-4">
        <SourcePicker
          label="표지에 쓸 숏폼"
          groups={approvalGroups(
            "shortform",
            candidates,
            (c) => ({
              key: sourceKey(c),
              primary: c.title ?? c.text,
              secondary: [c.timeRange ? `${formatTimestamp(c.timeRange.startMs)} ~ ${formatTimestamp(c.timeRange.endMs)}` : null, c.reason].filter(Boolean).join(" · ") || null,
              demo: c.isDemo,
            }),
            "아직 숏폼 후보가 없어요. 촬영본 편집에서 숏폼 후보를 만들면 여기에 나와요",
          )}
          value={selectedKey}
          onChange={(k) => {
            setPick(k);
            onBackgroundChange(null);
          }}
          manualLabel="제목을 직접 적어 만들기"
          manualDescription="숏폼 후보 없이 제목과 이유를 적어요"
          demoReason={DEMO_SOURCE_REASON}
        />

        <form
          className="grid gap-4"
          aria-label="숏폼 표지 배경 생성"
          onSubmit={(e) => {
            e.preventDefault();
            if (!body || !canSubmit) return;
            setCreateError(null);
            create.mutate(body, { onError: (err) => setCreateError(toErrorInfo(err)) });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid content-start gap-1.5 sm:col-span-2">
              <Label htmlFor="visual-shortform-title">숏폼 제목</Label>
              <Input id="visual-shortform-title" value={title} maxLength={200} onChange={(e) => setText({ title: e.target.value })} placeholder="예: 퇴사하던 날 버스에서 쓴 사표" />
              <p className="text-xs text-muted-foreground">표지에 큰 글자로 들어가요. 이미지 생성에는 한국어 원문을 보내지 않고 상징 오브젝트로 바꿔 보내요</p>
            </div>
            <div className="grid content-start gap-1.5 sm:col-span-2">
              <Label htmlFor="visual-shortform-reason">이유 (선택)</Label>
              <Textarea id="visual-shortform-reason" rows={2} value={reason} maxLength={600} onChange={(e) => setText({ reason: e.target.value })} placeholder="예: 실패를 유머로 전하는 장면" />
            </div>
            <ChannelSelect id="visual-shortform-channel" channels={channels} value={selectedChannel?.slug ?? ""} onChange={setChannel} hint="채널 이름이 표지 위에 글자로 들어가고, 채널 분위기의 소품이 프롬프트에 들어가요" />
            {model ? <ModelSelect id="visual-shortform-model" models={imageModels} value={model.id} onChange={setModelPick} /> : null}
          </div>

          {model ? (
            <>
              <PromptField
                id="visual-shortform-prompt"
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
              <div className="grid content-start gap-1.5">
                <span className="text-sm font-medium leading-none">표지 비율</span>
                <p className="tabular flex h-9 items-center rounded-lg border bg-muted/50 px-3 text-base">9:16 세로 (1080×1920)</p>
                <p className="text-xs text-muted-foreground">
                  {modelRatio && modelRatio !== "9:16" ? `${model.label}은(는) 9:16을 지원하지 않아 가장 가까운 ${modelRatio}로 만들고 표지에 맞게 잘라 써요` : "배경은 표지 비율 그대로 만들어요"}
                </p>
              </div>
              <EstimateResult result={estimate.result} />
              {createError ? <ErrorNotice title="생성을 요청하지 못했어요" error={createError} /> : null}
              <div className="flex flex-wrap gap-2">
                <EstimateButton onClick={estimate.run} pending={estimate.pending} disabled={!canSubmit} />
                <Button type="submit" variant="secondary" loading={create.isPending} disabled={!canSubmit}>
                  <ImagePlus /> 표지 배경 생성
                </Button>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">쓸 수 있는 이미지 모델이 없어요.</p>
          )}
        </form>
      </div>

      <div className="grid min-w-0 content-start gap-3 lg:sticky lg:top-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
            표지 미리보기
            {demo ? <DemoBadge reason={DEMO_SOURCE_REASON} /> : null}
          </p>
          {active ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-primary" role="status">
              <CapsuleBars live size="xs" /> 배경 만드는 중 · {active.job?.stage ?? "대기 중"}
            </span>
          ) : null}
        </div>
        <div className="mx-auto w-full max-w-[18rem]">
          <ShortformCover
            ref={coverRef}
            title={title.trim() || "숏폼 제목"}
            channelName={selectedChannel?.name ?? null}
            backgroundUrl={backgroundUrl}
            backgroundPosition={cover || useChannelPhoto ? COVER_POSITION : undefined}
            fallbackUrl={useChannelPhoto ? chPhoto?.fallbackUrl : null}
            demo={demo}
            className="border"
          />
        </div>
        <p className="text-xs text-muted-foreground" data-testid="shortform-background-source">
          배경:{" "}
          {background
            ? `Higgsfield 생성 (${models.find((m) => m.id === background.model)?.label ?? background.model ?? "모델 정보 없음"})`
            : useChannelPhoto && chPhoto
              ? chPhoto.label
              : cover
                ? `브랜드 사진 · ${cover.label}`
                : "흰 바탕 — 배경을 만들거나 아래에서 고를 수 있어요"}
        </p>

        <div role="radiogroup" aria-label="표지 배경 선택" className="flex flex-wrap gap-2">
          <BackgroundOption label="흰 바탕" checked={!background && !cover && !useChannelPhoto} onSelect={() => onBackgroundChange(WHITE_BACKGROUND)} testId="shortform-background-white">
            <span className="block size-full bg-white" />
          </BackgroundOption>
          {ordered.map((v) => (
            <BackgroundOption key={v.id} label={`생성한 배경 ${mine(v) ? "(이 숏폼)" : "(다른 비주얼)"}`} checked={background?.id === v.id} onSelect={() => onBackgroundChange(v.id)} testId="shortform-background-option">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={v.outputUrl!} alt="" className="size-full object-cover" loading="lazy" />
            </BackgroundOption>
          ))}
          {style && chPhoto ? (
            <BackgroundOption label={chPhoto.label} checked={useChannelPhoto} onSelect={() => onBackgroundChange(`${CHANNEL_PREFIX}${style.slug}`)} testId="shortform-background-channel">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={channelPhoto(style, "md").url}
                alt=""
                className="size-full object-cover"
                style={{ objectPosition: COVER_POSITION }}
                loading="lazy"
                onError={(e) => {
                  e.currentTarget.src = channelPhoto(style, "md").fallbackUrl;
                }}
              />
            </BackgroundOption>
          ) : null}
          {BRAND_COVERS.map((c) => (
            <BackgroundOption key={c.key} label={`브랜드 사진 · ${c.label}`} checked={cover?.key === c.key} onSelect={() => onBackgroundChange(`${COVER_PREFIX}${c.key}`)} testId="shortform-background-cover">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={brandCoverUrl(c.key)} alt="" className="size-full object-cover" style={{ objectPosition: COVER_POSITION }} loading="lazy" />
            </BackgroundOption>
          ))}
        </div>

        <Button type="button" onClick={() => void savePng()} loading={saving} disabled={!title.trim()} data-testid="shortform-cover-save">
          <Download /> PNG 저장
        </Button>
        {background ? (
          <Button type="button" variant="outline" onClick={() => onUseForMotion(background)} data-testid="shortform-to-motion">
            <Clapperboard /> 이 배경으로 모션 클립
          </Button>
        ) : null}
        <p className="text-xs text-muted-foreground">
          PNG는 이 브라우저에서 표지(배경 + {style ? "채널 이름 + " : ""}제목 + 워드마크{demo ? " + 데모 표시" : ""})를 합쳐 1080×1920으로 저장해요
        </p>
      </div>
    </div>
  );
}
