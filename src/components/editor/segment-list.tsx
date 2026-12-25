"use client";

import * as React from "react";
import { findActiveIndex, type EditSegment, type TextMatch } from "@/lib/transcripts/edit-ops";
import { usePrefersReducedMotion } from "@/lib/client/hooks";
import { inputErrorId, type Draft } from "./draft-model";
import { rowElement } from "./editor-controller";
import type { PlayerStore } from "./player-store";
import { SegmentRow } from "./segment-row";

/** 재생 위치를 포함하는 문장 key (재생 위치가 문장 경계를 넘을 때만 바뀐다) */
export function useActiveSegmentKey(player: PlayerStore, segments: EditSegment[]): string | null {
  return React.useSyncExternalStore(
    player.subscribe,
    () => {
      const i = findActiveIndex(segments, player.getState().currentMs);
      return i >= 0 ? segments[i]!.key : null;
    },
    () => null,
  );
}

/**
 * 문장 목록 — 행은 React.memo + CSS content-visibility:auto 로 1,000개 이상도 가볍게 그린다
 * (바뀐 행만 다시 렌더하고, 화면 밖 행은 배치·그리기를 건너뛴다).
 */
export function SegmentList({
  draft,
  limit,
  player,
  follow,
  highlightKeys,
  matchesByKey,
  currentMatch,
}: {
  draft: Draft;
  player: PlayerStore;
  follow: boolean;
  /** 딥링크로 강조할 문장들 (여러 문장 출처면 첫 문장~마지막 문장) */
  highlightKeys: ReadonlySet<string>;
  matchesByKey: Map<string, TextMatch[]>;
  currentMatch: TextMatch | null;
  /** 처음 화면에 그릴 행 수 (나머지는 뒤이어 백그라운드 렌더) — 없으면 전부 */
  limit?: number;
}) {
  const segments = draft.segments;
  const activeKey = useActiveSegmentKey(player, segments);
  const playing = React.useSyncExternalStore(player.subscribe, () => player.getState().playing, () => false);
  const reducedMotion = usePrefersReducedMotion();

  // 재생 위치 따라가기: 재생 중 현재 문장이 바뀌면 화면 가운데로 (입력 중일 때는 화면을 끌고 가지 않는다)
  React.useEffect(() => {
    if (!follow || !activeKey || !player.getState().playing) return;
    const row = rowElement(activeKey);
    if (!row) return;
    const ae = document.activeElement as HTMLElement | null;
    if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA") && ae.closest("[data-seg-key]")) return;
    row.scrollIntoView({ block: "center", behavior: reducedMotion ? "auto" : "smooth" });
  }, [activeKey, follow, player, reducedMotion]);

  return (
    <ol className="grid gap-0.5 rounded-xl border bg-card p-1.5 sm:p-2" aria-label="전사 문장 목록" data-testid="segment-list">
      {(limit !== undefined && limit < segments.length ? segments.slice(0, limit) : segments).map((s, i) => {
        const prev = segments[i - 1];
        return (
          <SegmentRow
            key={s.key}
            segment={s}
            index={i}
            prevStartMs={prev?.startMs ?? null}
            prevEndMs={prev?.endMs ?? null}
            hasPrev={Boolean(prev)}
            isLast={i === segments.length - 1}
            canDelete={segments.length > 1}
            changed={draft.diff.changedKeys.has(s.key)}
            active={s.key === activeKey}
            playing={playing && s.key === activeKey}
            highlighted={highlightKeys.has(s.key)}
            matches={matchesByKey.get(s.key)}
            currentMatchStart={currentMatch && currentMatch.key === s.key ? currentMatch.start : null}
            startError={draft.inputErrors[inputErrorId(s.key, "startMs")]}
            endError={draft.inputErrors[inputErrorId(s.key, "endMs")]}
            serverIssues={draft.serverIssues[s.key]}
          />
        );
      })}
    </ol>
  );
}
