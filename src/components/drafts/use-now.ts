"use client";

import { useSyncExternalStore } from "react";

/**
 * 1초마다 갱신되는 현재 시각 (경과 시간 표시용). 구독자가 있을 때만 타이머가 돈다.
 * 스냅샷은 캐시된 값을 돌려준다(useSyncExternalStore 규칙).
 */
let now = 0;
let timer: ReturnType<typeof setInterval> | null = null;
const subs = new Set<() => void>();

function subscribe(cb: () => void): () => void {
  subs.add(cb);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      for (const s of subs) s();
    }, 1000);
  }
  return () => {
    subs.delete(cb);
    if (subs.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

export function useNow(): number {
  return useSyncExternalStore(
    subscribe,
    () => now,
    () => 0,
  );
}
