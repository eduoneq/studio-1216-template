"use client";

import * as React from "react";

/**
 * 구간 듣기 — 받아쓰기용 음성을 숏폼 후보의 시작부터 끝까지만 재생한다(파일을 새로 만들지 않는다).
 * 한 번에 한 구간만 재생하고, 끝에 닿으면 멈춘다.
 */
export function useRangePlayer(src: string) {
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const rangeRef = React.useRef<{ id: string; startMs: number; endMs: number } | null>(null);
  const [playingId, setPlayingId] = React.useState<string | null>(null);
  const [positionMs, setPositionMs] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!playingId) return;
    let raf = 0;
    const loop = () => {
      const a = audioRef.current;
      const r = rangeRef.current;
      if (!a || !r) return;
      const t = a.currentTime * 1000;
      if (t >= r.endMs) {
        a.pause();
        setPositionMs(null);
        return;
      }
      setPositionMs(t);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playingId]);

  const ensureAudio = React.useCallback(() => {
    if (audioRef.current) return audioRef.current;
    const a = new Audio();
    a.preload = "auto";
    a.src = src;
    a.addEventListener("play", () => {
      setPlayingId(rangeRef.current?.id ?? null);
      setError(null);
    });
    a.addEventListener("pause", () => setPlayingId(null));
    a.addEventListener("ended", () => setPlayingId(null));
    a.addEventListener("error", () => {
      setPlayingId(null);
      setError("녹음을 불러오지 못했어요. 잠시 뒤 다시 들어 보세요.");
    });
    audioRef.current = a;
    return a;
  }, [src]);

  const toggle = React.useCallback(
    (id: string, startMs: number, endMs: number) => {
      const a = ensureAudio();
      if (!a.paused && rangeRef.current?.id === id) {
        a.pause();
        return;
      }
      rangeRef.current = { id, startMs, endMs };
      a.currentTime = startMs / 1000;
      setPlayingId(null);
      void a.play().catch(() => setError("브라우저가 재생을 막았어요. 다시 눌러 주세요."));
    },
    [ensureAudio],
  );

  React.useEffect(
    () => () => {
      const a = audioRef.current;
      if (a) {
        a.pause();
        a.removeAttribute("src");
        a.load();
      }
      audioRef.current = null;
    },
    [src],
  );

  return { playingId, positionMs, error, toggle };
}
