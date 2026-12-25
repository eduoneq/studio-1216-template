"use client";

import * as React from "react";
import { Smartphone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/controls";
import { Input, Label } from "@/components/ui/input";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorNotice } from "@/components/common/status";
import { EMPTY_ART } from "@/lib/brand";
import { useWorkspaceNav } from "@/lib/client/workspace-nav";
import { formatDuration, formatTimestamp, parseTimestamp } from "@/lib/format";
import type { CreateVisualBody } from "@/lib/higgsfield/api-types";
import type { ErrorInfo, ProjectDTO, VisualDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { OptionSelect, SegmentedChoice } from "./generator-fields";
import { sourceKey } from "./shortform-generator";
import { approvalGroups, MANUAL_KEY, SourcePicker } from "./source-picker";
import { toErrorInfo, useCreateVisual, useVisualSources } from "./use-visuals";
import { VisualMedia, visualParams } from "./visual-media";

type Frame = "crop" | "pad";

const FRAMES: Array<{ value: Frame; label: string }> = [
  { value: "crop", label: "가운데 자르기" },
  { value: "pad", label: "종이색 여백" },
];

const FRAME_HINT: Record<Frame, string> = {
  crop: "가운데를 9:16으로 잘라 화면을 채워요. 말하는 사람이 가운데 있을 때 잘 맞아요",
  pad: "화면 전체를 줄여 넣고 위아래를 종이색으로 채워요. 잘리는 곳이 없어요",
};

/**
 * 세로 숏폼 — 숏폼 후보 구간(또는 직접 정한 구간)을 9:16(1080×1920) MP4 로.
 * Higgsfield 공개 API 에 영상 세로 변환이 없어(2026-12-23 확인) 이 서버의 '기본 변환'(ffmpeg)으로 만든다 — 생성 비용 없음.
 */
export function VerticalGenerator({ project, visuals }: { project: ProjectDTO; visuals: VisualDTO[] }) {
  const nav = useWorkspaceNav();
  const sourcesQ = useVisualSources(project.id);
  const data = sourcesQ.data;
  const candidates = React.useMemo(() => (data?.sources ?? []).filter((s) => s.kind === "shortform" && s.timeRange), [data]);
  const videos = React.useMemo(() => data?.videos ?? [], [data]);
  const maxSec = data?.verticalMaxSec ?? 90;

  const [pick, setPick] = React.useState<string | null>(null);
  const selectedKey = pick ?? (candidates[0] ? sourceKey(candidates[0]) : MANUAL_KEY);
  const candidate = candidates.find((c) => sourceKey(c) === selectedKey) ?? null;

  const [mediaPick, setMediaPick] = React.useState<string | null>(null);
  const candidateMedia = candidate?.timeRange?.mediaId && videos.some((v) => v.id === candidate.timeRange!.mediaId) ? candidate.timeRange.mediaId : null;
  const media = videos.find((v) => v.id === (mediaPick ?? candidateMedia)) ?? videos[0] ?? null;

  const [ranges, setRanges] = React.useState<Record<string, { start?: string; end?: string }>>({});
  const r = ranges[selectedKey] ?? {};
  const defaultEnd = media?.durationMs ? Math.min(media.durationMs, 15_000) : 15_000;
  const startText = r.start ?? formatTimestamp(candidate?.timeRange?.startMs ?? 0, { withMs: true });
  const endText = r.end ?? formatTimestamp(candidate?.timeRange?.endMs ?? defaultEnd, { withMs: true });
  const startMs = parseTimestamp(startText);
  const endMs = parseTimestamp(endText);
  const [frame, setFrame] = React.useState<Frame>("crop");

  const lengthMs = startMs !== null && endMs !== null ? endMs - startMs : null;
  const rangeError =
    startMs === null || endMs === null
      ? "시각은 0:19 또는 19.5 처럼 적어 주세요"
      : endMs <= startMs
        ? "끝이 시작보다 뒤여야 해요"
        : lengthMs! < 1000
          ? "1초 이상이어야 해요"
          : lengthMs! > maxSec * 1000
            ? `한 번에 ${maxSec}초까지 바꿀 수 있어요`
            : media?.durationMs && startMs >= media.durationMs
              ? "녹음 길이를 벗어났어요"
              : null;

  const body: CreateVisualBody | null =
    media && startMs !== null && endMs !== null && !rangeError
      ? {
          kind: "shortform_vertical",
          prompt: "",
          mediaId: media.id,
          startMs,
          endMs,
          frame,
          ...(candidate ? { sourceKind: "shortform" as const, sourceId: candidate.id, title: candidate.title ?? candidate.text } : {}),
        }
      : null;
  const create = useCreateVisual(project.id);
  const [createError, setCreateError] = React.useState<ErrorInfo | null>(null);

  const latest = visuals.find((v) => v.kind === "shortform_vertical" && visualParams(v).vertical?.mediaId === media?.id) ?? null;

  if (sourcesQ.isLoading) return <Skeleton className="h-80 rounded-xl" />;
  if (sourcesQ.error) return <ErrorNotice title="녹음 목록을 불러오지 못했어요" error={toErrorInfo(sourcesQ.error)} />;
  if (!videos.length) {
    return (
      <EmptyState
        compact
        image={EMPTY_ART.recording}
        title="영상 녹음이 필요해요"
        description="세로 숏폼은 이 인터뷰의 영상 녹음에서 한 구간을 9:16으로 바꿔요. 녹음 탭에서 영상 파일을 올리면 여기서 고를 수 있어요"
        action={
          <Button variant="outline" size="sm" onClick={() => nav.goTo({ tab: "files" })}>
            녹음으로 이동
          </Button>
        }
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
      <form
        className="grid min-w-0 content-start gap-4"
        aria-label="세로 숏폼 만들기"
        onSubmit={(e) => {
          e.preventDefault();
          if (!body) return;
          setCreateError(null);
          create.mutate(body, { onError: (err) => setCreateError(toErrorInfo(err)) });
        }}
      >
        <p className="flex flex-wrap items-start gap-x-2 gap-y-1 rounded-lg border bg-muted/50 px-3 py-2 text-sm" data-testid="vertical-basic-notice">
          <Badge variant="neutral">기본 변환</Badge>
          <span className="min-w-0 flex-1 basis-60 text-muted-foreground">
            Higgsfield에는 아직 영상을 세로로 바꾸는 기능이 없어 이 서버에서 9:16으로 바꿔요. 생성 비용이 없고 소리는 원본 그대로예요
          </span>
        </p>

        <SourcePicker
          label="바꿀 구간"
          groups={approvalGroups(
            "shortform",
            candidates,
            (c) => ({
              key: sourceKey(c),
              primary: c.title ?? c.text,
              secondary: [`${formatTimestamp(c.timeRange!.startMs)} ~ ${formatTimestamp(c.timeRange!.endMs)}`, c.reason].filter(Boolean).join(" · "),
              demo: c.isDemo,
            }),
            "아직 숏폼 후보가 없어요. 촬영본 편집에서 숏폼 후보를 만들면 구간이 여기에 나와요",
          )}
          value={selectedKey}
          onChange={setPick}
          manualLabel="구간을 직접 정하기"
          manualDescription="시작·끝 시각을 적어요"
        />

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <OptionSelect
              id="visual-vertical-media"
              label="영상 녹음"
              value={media?.id ?? ""}
              options={videos.map((v) => ({ value: v.id, label: `${v.name}${v.durationMs ? ` · ${formatDuration(v.durationMs)}` : ""}` }))}
              onChange={setMediaPick}
            />
          </div>
          <div className="grid content-start gap-1.5">
            <Label htmlFor="visual-vertical-start">시작</Label>
            <Input
              id="visual-vertical-start"
              inputMode="decimal"
              className="tabular"
              value={startText}
              onChange={(e) => setRanges((cur) => ({ ...cur, [selectedKey]: { ...cur[selectedKey], start: e.target.value } }))}
              aria-invalid={rangeError ? true : undefined}
              aria-describedby="visual-vertical-range-hint"
            />
          </div>
          <div className="grid content-start gap-1.5">
            <Label htmlFor="visual-vertical-end">끝</Label>
            <Input
              id="visual-vertical-end"
              inputMode="decimal"
              className="tabular"
              value={endText}
              onChange={(e) => setRanges((cur) => ({ ...cur, [selectedKey]: { ...cur[selectedKey], end: e.target.value } }))}
              aria-invalid={rangeError ? true : undefined}
              aria-describedby="visual-vertical-range-hint"
            />
          </div>
          <p id="visual-vertical-range-hint" className={cn("text-xs sm:col-span-2", rangeError ? "text-destructive" : "text-muted-foreground")} role={rangeError ? "alert" : undefined}>
            {rangeError ?? `길이 ${formatDuration(lengthMs ?? 0)} · 한 번에 ${maxSec}초까지${media?.durationMs ? ` · 녹음 길이 ${formatTimestamp(media.durationMs)}` : ""}`}
          </p>
        </div>

        <div className="grid gap-1.5">
          <SegmentedChoice label="9:16 맞추기" value={frame} options={FRAMES} onChange={setFrame} testId="visual-vertical-frame" />
          <p className="text-xs text-muted-foreground">{FRAME_HINT[frame]}</p>
        </div>

        {createError ? <ErrorNotice title="세로 숏폼을 요청하지 못했어요" error={createError} /> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={create.isPending} disabled={!body}>
            <Smartphone /> 세로 숏폼 만들기
          </Button>
        </div>
      </form>

      <div className="grid min-w-0 content-start gap-2">
        <p className="text-sm font-medium text-muted-foreground">{latest ? "이 녹음의 최근 세로 숏폼" : "결과 미리보기"}</p>
        <div className="mx-auto w-full max-w-[14rem]">
          {latest ? (
            <VisualMedia visual={latest} className="rounded-xl border" fit="contain" />
          ) : (
            <div className="flex aspect-[9/16] w-full items-center justify-center rounded-xl border border-dashed bg-muted/50 p-4 text-center text-sm text-muted-foreground">
              1080×1920 세로 영상이 여기에 나타나요
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground">완성된 MP4는 아래 생성 기록에서 내려받을 수 있어요</p>
      </div>
    </div>
  );
}
