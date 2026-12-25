"use client";

import * as React from "react";
import type { TranscriptDTO } from "@/lib/types";
import { draftFor, isDraftUsable, type Draft } from "./draft-model";
import { draftStore } from "./draft-store";
import type { PlayerState, PlayerStore } from "./player-store";

const noDraft = () => undefined;

/** 화면에 보일 초안: 저장소의 초안을 이어 쓸 수 있으면 그것, 아니면 서버 전사본으로 만든 새 초안 */
export function useDraft(mediaId: string, transcript: TranscriptDTO): Draft {
  const stored = React.useSyncExternalStore(draftStore.subscribe, () => draftStore.get(mediaId), noDraft);
  const fresh = draftFor(transcript);
  return isDraftUsable(stored, transcript) ? stored : fresh;
}

/** 이 파일에 저장하지 않은 초안이 있는지 (저장소 기준) */
export function useStoredDraft(mediaId: string): Draft | undefined {
  return React.useSyncExternalStore(draftStore.subscribe, () => draftStore.get(mediaId), noDraft);
}

/** 플레이어 상태 일부 구독 — selector 는 원시값(또는 같은 객체)을 돌려줘야 한다 */
export function usePlayerSelector<T>(store: PlayerStore, selector: (s: PlayerState) => T, serverValue: T): T {
  return React.useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => serverValue,
  );
}
