"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { LocateFixed, Pause, Play, RotateCcw, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/controls";
import { Tooltip } from "@/components/ui/menu";
import { CapsuleBars, LOGO_BAR_RATIOS } from "@/components/common/capsule-bars";
import { ErrorNotice } from "@/components/common/status";
import { api } from "@/lib/client/api";
import { qk } from "@/lib/client/queries";
import { formatTimestamp } from "@/lib/format";
import { findActiveIndex, type EditSegment } from "@/lib/transcripts/edit-ops";
import { cn } from "@/lib/utils";
import { useMediaQuery, usePrefersReducedMotion } from "@/lib/client/hooks";
import type { MediaDTO } from "@/lib/types";
import { PLAYBACK_RATES, type PlayerStore } from "./player-store";
import { usePlayerSelector } from "./use-draft";
import { Waveform, type WaveRegion } from "./waveform";

interface PeaksResponse {
  peaks: number[] | null;
  durationMs: number | null;
}

function PlayerTime({ store }: { store: PlayerStore }) {
  const current = usePlayerSelector(store, (s) => Math.floor(s.currentMs / 10), 0);
  const duration = usePlayerSelector(store, (s) => s.durationMs, null);
  const full = formatTimestamp(current * 10, { withMs: true });
  const dot = full.lastIndexOf(".");
  return (
    <span className="whitespace-nowrap text-sm tabular">
      <span className="sr-only">재생 위치 </span>
      {/* 좁은 화면에서는 1/100초를 숨겨 조작 줄이 한 줄에 들어가게 한다 */}
      <span data-testid="player-time" className="font-medium text-foreground">
        {full.slice(0, dot)}
        <span className="hidden sm:inline">{full.slice(dot)}</span>
      </span>
      <span className="text-subtle-foreground"> / {formatTimestamp(duration)}</span>
    </span>
  );
}

/**
 * 음량 표시 — 로고의 캡슐 막대 5개가 지금 들리는 소리 크기를 따라 움직인다.
 * 미리 계산한 피크에서 재생 위치 앞뒤 값을 읽으므로 오디오를 따로 분석하지 않는다. 멈추면 로고 비율로 선다.
 */
function LevelMeter({ store, peaks, durationMs }: { store: PlayerStore; peaks: number[] | null; durationMs: number | null }) {
  // 움직임 줄이기 설정이면 막대는 로고 비율로 멈춰 있고 색만 바뀐다
  const reduced = usePrefersReducedMotion();
  const playing = usePlayerSelector(store, (s) => s.playing, false) && !reduced;
  const frame = usePlayerSelector(store, (s) => (s.playing && peaks && durationMs ? Math.floor((s.currentMs / durationMs) * peaks.length) : -1), -1);
  const max = React.useMemo(() => (peaks?.length ? peaks.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1 : 1), [peaks]);
  const levels =
    playing && peaks && frame >= 0
      ? [-4, -2, 0, 2, 4].map((d, i) => {
          const v = Math.abs(peaks[Math.min(peaks.length - 1, Math.max(0, frame + d))] ?? 0) / max;
          // 가운데 막대가 가장 크게 — 로고 모양을 유지한다
          return 0.2 + v * 0.8 * (LOGO_BAR_RATIOS[i]! * 0.5 + 0.5);
        })
      : undefined;
  return (
    <span className={cn("transition-colors", playing || (reduced && store.getState().playing) ? "text-primary" : "text-subtle-foreground/60")} data-testid="level-meter">
      <CapsuleBars levels={levels} size="sm" />
    </span>
  );
}

/** 파형이 없을 때의 간단한 재생 막대 (누르기·끌기로 이동) */
function SimpleBar({ store, region }: { store: PlayerStore; region: WaveRegion | null }) {
  const ratio = usePlayerSelector(store, (s) => (s.durationMs ? Math.round(Math.min(1, s.currentMs / s.durationMs) * 1000) / 1000 : 0), 0);
  const duration = usePlayerSelector(store, (s) => s.durationMs, null);
  const seekAt = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!duration) return;
    const r = e.currentTarget.getBoundingClientRect();
    store.seek(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration);
  };
  return (
    <div
      className="relative h-10 cursor-pointer overflow-hidden rounded-md bg-muted"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        seekAt(e);
      }}
      onPointerMove={(e) => {
        if (e.buttons & 1) seekAt(e);
      }}
      data-testid="simple-seekbar"
    >
      {region && duration ? (
        <div
          className="absolute inset-y-0 bg-highlight/40"
          style={{ left: `${(region.startMs / duration) * 100}%`, width: `${(Math.max(200, (region.endMs ?? region.startMs + 500) - region.startMs) / duration) * 100}%` }}
        />
      ) : null}
      <div className="absolute inset-0 origin-left bg-primary/25" style={{ transform: `scaleX(${ratio})` }} />
      <div className="absolute inset-y-0 w-0.5 bg-primary" style={{ left: `${ratio * 100}%` }} />
    </div>
  );
}

/** 눈금 간격: 칸이 5개를 넘지 않는 가장 촘촘한 간격(5·10·15·30초·1·2·5·10·15·30·60분) */
function rulerStep(totalSec: number): number {
  const steps = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  return steps.find((s) => totalSec / s <= 5) ?? 3600;
}

/** 파형 아래 시간 눈금 — 같은 간격(예: 15초)으로, 위치는 실제 시각에 맞춘다 */
function TimeRuler({ durationMs }: { durationMs: number | null }) {
  if (!durationMs || durationMs < 1000) return null;
  const total = durationMs / 1000;
  const step = rulerStep(total);
  const ticks: number[] = [];
  for (let t = 0; t <= total + 0.001; t += step) ticks.push(t);
  return (
    <div className="relative hidden h-4 text-xs tabular text-subtle-foreground sm:block" aria-hidden>
      {ticks.map((t) => {
        const pct = (t / total) * 100;
        const shift = t === 0 ? "0" : pct > 94 ? "-100%" : "-50%";
        return (
          <span key={t} className="absolute top-0 whitespace-nowrap" style={{ left: `${pct}%`, transform: `translateX(${shift})` }}>
            {formatTimestamp(t * 1000)}
          </span>
        );
      })}
    </div>
  );
}

/** 키보드로도 움직일 수 있는 재생 위치 (파형 또는 막대를 감싼다) */
function SeekArea({ store, children }: { store: PlayerStore; children: React.ReactNode }) {
  const sec = usePlayerSelector(store, (s) => Math.floor(s.currentMs / 1000), 0);
  const duration = usePlayerSelector(store, (s) => s.durationMs, null);
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="재생 위치 (←/→ 1초, Shift 5초, Home/End)"
      aria-valuemin={0}
      aria-valuemax={Math.round((duration ?? 0) / 1000)}
      aria-valuenow={sec}
      aria-valuetext={`${formatTimestamp(sec * 1000)} / ${formatTimestamp(duration)}`}
      data-testid="player-seek"
      className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
      onKeyDown={(e) => {
        const step = e.shiftKey ? 5000 : 1000;
        const map: Record<string, () => void> = {
          ArrowLeft: () => store.skip(-step),
          ArrowDown: () => store.skip(-step),
          ArrowRight: () => store.skip(step),
          ArrowUp: () => store.skip(step),
          PageDown: () => store.skip(-10_000),
          PageUp: () => store.skip(10_000),
          Home: () => store.seek(0),
          End: () => store.seek(duration ?? store.getCurrentMs()),
        };
        const fn = map[e.key];
        if (!fn || e.altKey || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        fn();
      }}
    >
      {children}
    </div>
  );
}

/** 재생/일시정지 — 두 아이콘이 겹쳐 있다가 크기·투명도로 바뀐다 */
function PlayButton({ store }: { store: PlayerStore }) {
  const playing = usePlayerSelector(store, (s) => s.playing, false);
  const buffering = usePlayerSelector(store, (s) => s.buffering, false);
  const icon = "absolute size-[18px] transition-[transform,opacity] duration-200";
  return (
    <Button
      size="icon"
      className="relative size-10 rounded-full"
      aria-label={playing ? "일시정지" : "재생"}
      title="재생/일시정지 (Alt+K)"
      onClick={() => store.toggle()}
      data-testid="player-toggle"
      data-playing={playing ? "true" : "false"}
    >
      {buffering && playing ? (
        <CapsuleBars live size="sm" />
      ) : (
        <>
          <Play className={cn(icon, "translate-x-px fill-current", playing ? "scale-50 opacity-0" : "scale-100 opacity-100")} aria-hidden />
          <Pause className={cn(icon, "fill-current", playing ? "scale-100 opacity-100" : "scale-50 opacity-0")} aria-hidden />
        </>
      )}
    </Button>
  );
}

/**
 * 전사문 위의 재생 덱: 파형(캡슐 막대) · 시간 눈금 · 재생 조작 · 음량 표시 · 속도 · 따라가기.
 * 음성은 추출 오디오(/audio), 영상은 원본(/file) — 영상을 브라우저가 못 틀면 오디오로 바꾼다.
 */
export function PlayerCard({
  media,
  store,
  segments,
  follow,
  onFollowChange,
}: {
  media: MediaDTO;
  store: PlayerStore;
  segments: EditSegment[];
  follow: boolean;
  onFollowChange: (v: boolean) => void;
}) {
  const [el, setEl] = React.useState<HTMLMediaElement | null>(null);
  const [videoFailed, setVideoFailed] = React.useState(false);
  // 휴대폰에서는 고정되는 재생 덱을 낮게(파형 52px) — 전사문이 화면을 더 차지하게
  const wide = useMediaQuery("(min-width: 640px)");
  const rate = usePlayerSelector(store, (s) => s.rate, 1);
  const error = usePlayerSelector(store, (s) => s.error, null);
  const duration = usePlayerSelector(store, (s) => s.durationMs, null);
  const ready = usePlayerSelector(store, (s) => s.ready, false);
  const activeSeg = React.useSyncExternalStore(
    store.subscribe,
    () => {
      const i = findActiveIndex(segments, store.getState().currentMs);
      return i >= 0 ? segments[i]! : null;
    },
    () => null,
  );
  const regionStart = activeSeg?.startMs ?? null;
  const regionEnd = activeSeg?.endMs ?? null;
  const region = React.useMemo<WaveRegion | null>(() => (regionStart === null ? null : { startMs: regionStart, endMs: regionEnd }), [regionStart, regionEnd]);

  React.useEffect(() => (el ? store.attach(el) : undefined), [el, store]);

  const peaksQuery = useQuery({
    queryKey: [...qk.mediaItem(media.id), "peaks"],
    queryFn: () => api<PeaksResponse>(`/api/media/${media.id}/peaks`),
    enabled: media.hasPeaks,
    staleTime: Infinity,
  });
  const peaks = peaksQuery.data?.peaks?.length ? peaksQuery.data.peaks : null;
  const peaksDuration = peaksQuery.data?.durationMs ?? duration ?? media.durationMs;

  const showVideo = media.kind === "video" && !videoFailed;
  const src = showVideo ? `/api/media/${media.id}/file` : media.hasAudio ? `/api/media/${media.id}/audio` : `/api/media/${media.id}/file`;

  return (
    <section
      aria-label="재생"
      className="grid gap-2.5 rounded-xl border bg-card px-3 pb-2.5 pt-3 sm:gap-3 sm:px-4 sm:pb-3 sm:pt-4"
      data-testid="editor-player"
      data-ready={ready ? "true" : "false"}
      data-kind={showVideo ? "video" : "audio"}
    >
      <div className={cn("grid gap-3", showVideo && "md:grid-cols-[minmax(0,240px)_minmax(0,1fr)]")}>
        {showVideo ? (
          <video
            ref={setEl}
            src={src}
            preload="metadata"
            playsInline
            className="aspect-video max-h-48 w-full rounded-lg bg-navy-950 object-contain md:max-h-36"
            onError={() => {
              if (media.hasAudio) setVideoFailed(true);
            }}
          />
        ) : (
          // 화면에는 파형과 조작 버튼만 보인다 (자막 역할은 아래 전사문이 한다)
          <audio ref={setEl} src={src} preload="metadata" className="hidden" />
        )}
        <div className="grid min-w-0 content-center gap-1.5">
          <SeekArea store={store}>
            {peaksQuery.isLoading && media.hasPeaks ? (
              <div className="shimmer h-13 rounded-md sm:h-18" aria-hidden />
            ) : peaks && el && peaksDuration ? (
              <Waveform media={el} peaks={peaks} durationMs={peaksDuration} region={region} height={wide ? 72 : 52} />
            ) : (
              <SimpleBar store={store} region={region} />
            )}
          </SeekArea>
          <TimeRuler durationMs={peaksDuration ?? null} />
          {!peaks && !peaksQuery.isLoading ? <p className="text-xs text-muted-foreground">파형 정보가 없어 간단한 재생 막대로 보여 줘요.</p> : null}
          {videoFailed ? <p className="text-xs text-muted-foreground">이 영상 형식은 브라우저에서 재생할 수 없어 소리만 재생해요.</p> : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-2 sm:gap-x-3">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label="5초 뒤로" title="5초 뒤로 (Alt+J)" onClick={() => store.skip(-5000)}>
            <RotateCcw />
          </Button>
          <PlayButton store={store} />
          <Button variant="ghost" size="icon-sm" aria-label="5초 앞으로" title="5초 앞으로 (Alt+L)" onClick={() => store.skip(5000)}>
            <RotateCw />
          </Button>
        </div>
        <PlayerTime store={store} />
        <span className="hidden sm:inline-flex">
          <LevelMeter store={store} peaks={peaks} durationMs={peaksDuration ?? null} />
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <Select
            value={String(rate)}
            onValueChange={(v) => store.setRate(Number(v))}
            options={PLAYBACK_RATES.map((r) => ({ value: String(r), label: `${r}×` }))}
            aria-label="재생 속도"
            className="h-8 w-16 px-2.5 text-sm sm:w-[4.75rem] sm:px-3"
          />
          <Tooltip content={follow ? "재생 위치를 따라 전사문이 움직여요" : "전사문이 재생 위치를 따라가지 않아요"}>
            <Button
              variant={follow ? "secondary" : "ghost"}
              size="sm"
              role="switch"
              aria-checked={follow}
              aria-label="재생 위치 따라가기"
              onClick={() => onFollowChange(!follow)}
              data-testid="follow-toggle"
            >
              <LocateFixed /> <span className="hidden sm:inline">따라가기</span>
            </Button>
          </Tooltip>
        </div>
      </div>
      {error ? <ErrorNotice error={{ code: "PLAYBACK_ERROR", message: error, detail: src }} /> : null}
    </section>
  );
}
