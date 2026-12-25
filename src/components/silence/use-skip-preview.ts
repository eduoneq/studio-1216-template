"use client";

import * as React from "react";
import type { TimeRange } from "@/lib/media/silence/plan";

/**
 * 들어 보기 — 원본(받아쓰기용 음성)을 재생하면서 뺄 부분에 닿으면 그 끝으로 건너뛴다.
 * 파일을 새로 만들지 않고 미리 들어 볼 수 있다. 끝 무음에 닿으면 멈춘다.
 */
export function useSkipPreview(src: string, removed: readonly TimeRange[], durationMs: number) {
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const removedRef = React.useRef(removed);
  const [playing, setPlaying] = React.useState(false);
  const [positionMs, setPositionMs] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    removedRef.current = removed;
  }, [removed]);

  // 재생하는 동안 화면 주기마다 위치를 보고, 뺄 부분이면 그 끝으로 옮긴다
  React.useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const loop = () => {
      const a = audioRef.current;
      if (!a) return;
      const t = a.currentTime * 1000;
      const hit = removedRef.current.find((r) => t >= r.startMs && t < r.endMs - 15);
      if (hit) {
        if (hit.endMs >= durationMs - 50) {
          a.pause();
          a.currentTime = 0;
          setPositionMs(0);
          return;
        }
        a.currentTime = hit.endMs / 1000;
      }
      setPositionMs(a.currentTime * 1000);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, durationMs]);

  const ensureAudio = React.useCallback(() => {
    if (audioRef.current) return audioRef.current;
    const a = new Audio();
    a.preload = "auto";
    a.src = src;
    a.addEventListener("play", () => {
      setPlaying(true);
      setError(null);
    });
    a.addEventListener("pause", () => setPlaying(false));
    a.addEventListener("ended", () => {
      setPlaying(false);
      setPositionMs(0);
    });
    a.addEventListener("error", () => {
      setPlaying(false);
      setError("녹음을 불러오지 못했어요. 잠시 뒤 다시 들어 보세요.");
    });
    audioRef.current = a;
    return a;
  }, [src]);

  const toggle = React.useCallback(() => {
    const a = ensureAudio();
    if (!a.paused) {
      a.pause();
      return;
    }
    void a.play().catch(() => setError("브라우저가 재생을 막았어요. 다시 눌러 주세요."));
  }, [ensureAudio]);

  // 녹음을 바꾸거나 화면을 떠나면 멈추고 정리한다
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

  return { playing, positionMs, error, toggle };
}
