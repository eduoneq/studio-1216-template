"use client";

import * as React from "react";

export type SaveState = { status: "idle" | "saving" | "saved" | "error"; at: number | null; error: unknown };

interface Saver<P> {
  queue: (patch: Partial<P>, opts?: { now?: boolean }) => void;
  flush: () => Promise<void>;
  dirty: () => boolean;
  dispose: () => void;
}

/** 훅 밖의 저장기 — 고친 칸 모으기 · 잠깐 뒤 저장 · 저장 중 들어온 칸 이어 보내기 */
function createSaver<P extends Record<string, unknown>>(send: (patch: P) => Promise<void>, onState: (s: SaveState) => void, delayMs: number): Saver<P> {
  let pending: Partial<P> = {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;
  const has = () => Object.keys(pending).length > 0;
  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const flush = async (): Promise<void> => {
    clear();
    if (inFlight) await inFlight;
    if (!has()) return;
    const patch = pending;
    pending = {};
    onState({ status: "saving", at: null, error: null });
    let failed = false;
    inFlight = send(patch as P)
      .then(() => onState({ status: has() ? "saving" : "saved", at: Date.now(), error: null }))
      .catch((error: unknown) => {
        // 실패한 칸은 저장 중에 다시 고친 값이 없을 때만 되살린다
        pending = { ...patch, ...pending };
        failed = true;
        onState({ status: "error", at: null, error });
      })
      .finally(() => {
        inFlight = null;
      });
    await inFlight;
    // 저장 중에 '바로 저장'으로 들어온 칸은 이어서 보낸다. 실패했으면 다음 입력·다시 시도까지 기다린다(무한 재시도 없음)
    if (!failed && has() && !timer) void flush();
  };

  return {
    queue(patch, opts = {}) {
      pending = { ...pending, ...patch };
      clear();
      if (opts.now) void flush();
      else timer = setTimeout(() => void flush(), delayMs);
    },
    flush,
    dirty: has,
    dispose() {
      // 화면을 닫을 때 남은 것을 보낸다
      clear();
      if (has()) void send(pending as P).catch(() => undefined);
      pending = {};
    },
  };
}

/**
 * 고친 칸을 모아 잠깐 뒤(기본 700ms) 한 번에 저장한다. 칸을 떠나면(blur) 바로 저장하고, 화면을 닫을 때 남은 것을 보낸다.
 * 저장 중에 더 고친 칸은 다음 저장에 들어간다. 실패하면 그 칸들을 다시 남겨 두고 오류를 알린다.
 */
export function useAutosave<P extends Record<string, unknown>>(send: (patch: P) => Promise<void>, delayMs = 700) {
  const sendRef = React.useRef(send);
  React.useEffect(() => {
    sendRef.current = send;
  }, [send]);
  const [state, setState] = React.useState<SaveState>({ status: "idle", at: null, error: null });
  const saverRef = React.useRef<Saver<P> | null>(null);
  // 저장기는 처음 쓸 때 만든다(렌더 중에는 ref 를 읽지 않는다)
  const saver = React.useCallback(() => {
    if (!saverRef.current) saverRef.current = createSaver<P>((p) => sendRef.current(p), setState, delayMs);
    return saverRef.current;
  }, [delayMs]);
  React.useEffect(() => () => saverRef.current?.dispose(), []);
  const queue = React.useCallback((patch: Partial<P>, opts?: { now?: boolean }) => saver().queue(patch, opts), [saver]);
  const flush = React.useCallback(() => saver().flush(), [saver]);
  const dirty = React.useCallback(() => saver().dirty(), [saver]);
  return { queue, flush, dirty, state };
}
