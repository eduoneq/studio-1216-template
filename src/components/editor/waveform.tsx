"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import type WaveSurfer from "wavesurfer.js";
import type { Region } from "wavesurfer.js/dist/plugins/regions.esm.js";

type RegionsApi = { addRegion: (o: { start: number; end?: number; color?: string; drag?: boolean; resize?: boolean }) => Region; clearRegions: () => void };

export interface WaveRegion {
  startMs: number;
  endMs: number | null;
}

function token(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/** 로고의 캡슐 막대처럼: 둥근 막대 3px · 간격 2px. 들은 구간은 보라, 남은 구간은 중립 회색 */
function waveColors() {
  const dark = document.documentElement.classList.contains("dark");
  return {
    waveColor: token("--wave", dark ? "#475569" : "#bfc4cb"),
    progressColor: token("--primary", dark ? "#c4b5fd" : "#7a3bff"),
    cursorColor: token("--primary-pressed", dark ? "#a78bfa" : "#5a23cc"),
  };
}

function hoverColors() {
  const dark = document.documentElement.classList.contains("dark");
  return {
    lineColor: token("--foreground", dark ? "#f8fafc" : "#0f172a"),
    labelBackground: token("--foreground", dark ? "#f8fafc" : "#0f172a"),
    labelColor: token("--background", dark ? "#0f172a" : "#ffffff"),
  };
}

/** 지금 재생 중인 문장 구간 — 밝은 화면은 브랜드 '재생 중 문장 강조'(노랑)를 옅게, 어두운 화면은 중립 면 (globals.css --now-region) */
const REGION_COLOR = "var(--now-region)";

function formatHoverTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * 미리 계산한 피크(GET /api/media/:id/peaks)로 그린 파형 — 전체 오디오를 내려받아 디코딩하지 않는다.
 * 미디어 요소(<audio>/<video>)에 묶여 누르기·끌기로 재생 위치를 옮기고, 현재 문장 구간을 칠한다.
 * 마우스를 올리면 그 지점의 시각을 보여 준다(hover 플러그인). 처음 그릴 때 왼쪽부터 한 번 차오른다.
 */
export function Waveform({ media, peaks, durationMs, region, height = 72 }: { media: HTMLMediaElement; peaks: number[]; durationMs: number; region: WaveRegion | null; height?: number }) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const wsRef = React.useRef<WaveSurfer | null>(null);
  const regionsRef = React.useRef<RegionsApi | null>(null);
  const regionRef = React.useRef<Region | null>(null);
  const latestRegion = React.useRef<WaveRegion | null>(region);
  const [failed, setFailed] = React.useState(false);
  const [drawn, setDrawn] = React.useState(false);
  const { resolvedTheme } = useTheme();

  const applyRegion = React.useCallback(() => {
    const regions = regionsRef.current;
    if (!regions) return;
    const r = latestRegion.current;
    const current = regionRef.current && !regionRef.current.isRemoved ? regionRef.current : null;
    if (!r) {
      current?.remove();
      regionRef.current = null;
      return;
    }
    const start = r.startMs / 1000;
    const end = Math.max(start + 0.05, (r.endMs ?? r.startMs + 500) / 1000);
    if (current) {
      current.setOptions({ start, end });
      return;
    }
    const created = regions.addRegion({ start, end, color: REGION_COLOR, drag: false, resize: false });
    // 구간 위를 눌러도 파형 클릭(재생 위치 이동)이 되도록, 구간이 바뀔 때 부드럽게 옮겨 가도록
    if (created.element) {
      created.element.style.pointerEvents = "none";
      created.element.style.borderRadius = "6px";
      created.element.style.transition = "left 220ms cubic-bezier(0.22, 1, 0.36, 1), width 220ms cubic-bezier(0.22, 1, 0.36, 1)";
    }
    regionRef.current = created;
  }, []);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let cancelled = false;
    let ws: WaveSurfer | null = null;
    void (async () => {
      try {
        const [{ default: WaveSurferCtor }, { default: RegionsPlugin }, { default: HoverPlugin }] = await Promise.all([
          import("wavesurfer.js"),
          import("wavesurfer.js/dist/plugins/regions.esm.js"),
          import("wavesurfer.js/dist/plugins/hover.esm.js"),
        ]);
        if (cancelled) return;
        const regions = RegionsPlugin.create();
        const hover = HoverPlugin.create({ lineWidth: 1, labelSize: 11, formatTimeCallback: formatHoverTime, ...hoverColors() });
        ws = WaveSurferCtor.create({
          container: el,
          media,
          peaks: [peaks],
          duration: durationMs / 1000,
          height,
          barWidth: 3,
          barGap: 2,
          barRadius: 3,
          barHeight: 0.92,
          normalize: true,
          cursorWidth: 2,
          dragToSeek: true,
          hideScrollbar: true,
          plugins: [regions, hover],
          ...waveColors(),
        });
        wsRef.current = ws;
        regionsRef.current = regions;
        ws.on("ready", () => {
          applyRegion();
          setDrawn(true);
        });
        ws.on("error", () => setFailed(true));
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      ws?.destroy();
      wsRef.current = null;
      regionsRef.current = null;
      regionRef.current = null;
    };
  }, [media, peaks, durationMs, height, applyRegion]);

  // 현재 문장 구간
  React.useEffect(() => {
    latestRegion.current = region;
    applyRegion();
  }, [region, applyRegion]);

  // 밝은/어두운 화면 전환
  React.useEffect(() => {
    wsRef.current?.setOptions(waveColors());
  }, [resolvedTheme]);

  if (failed) {
    return <p className="flex h-full items-center justify-center text-sm text-muted-foreground">파형을 그리지 못했어요. 재생은 그대로 할 수 있어요.</p>;
  }
  return <div ref={containerRef} className={drawn ? "wave-enter w-full" : "w-full opacity-0"} style={{ height }} data-testid="waveform" />;
}
