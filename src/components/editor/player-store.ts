/**
 * 편집기 플레이어 상태 — <audio>/<video> 요소를 감싼 외부 저장소.
 *
 * 재생 위치는 초당 수십 번 바뀌므로 React state 대신 여기에 두고, 필요한 컴포넌트만
 * useSyncExternalStore 로 구독한다(시간 표시·현재 문장 강조). 파형(wavesurfer)도 같은 미디어 요소를 쓴다.
 */
export interface PlayerState {
  currentMs: number;
  durationMs: number | null;
  playing: boolean;
  rate: number;
  /** 메타데이터를 읽어 재생할 수 있음 */
  ready: boolean;
  buffering: boolean;
  error: string | null;
}

export interface PlayerStore {
  getState(): PlayerState;
  subscribe(listener: () => void): () => void;
  /** 미디어 요소 연결 — 해제 함수를 돌려준다 */
  attach(media: HTMLMediaElement): () => void;
  getMedia(): HTMLMediaElement | null;
  /** 현재 재생 위치(ms) — 미디어 요소에서 바로 읽는다 */
  getCurrentMs(): number;
  play(): Promise<void>;
  pause(): void;
  toggle(): void;
  seek(ms: number): void;
  skip(deltaMs: number): void;
  setRate(rate: number): void;
  playFrom(ms: number): void;
}

export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export function describeMediaError(err: MediaError | null): string {
  switch (err?.code) {
    case 1:
      return "재생이 멈췄어요";
    case 2:
      return "네트워크 오류로 녹음을 불러오지 못했어요";
    case 3:
      return "녹음 파일을 읽을 수 없어 재생하지 못했어요";
    case 4:
      return "이 브라우저에서 재생할 수 없는 형식이거나 녹음을 불러오지 못했어요";
    default:
      return "녹음을 재생할 수 없어요";
  }
}

export function createPlayerStore(initialDurationMs: number | null): PlayerStore {
  let state: PlayerState = { currentMs: 0, durationMs: initialDurationMs, playing: false, rate: 1, ready: false, buffering: false, error: null };
  let el: HTMLMediaElement | null = null;
  let raf = 0;
  /** 요소가 붙기 전에 요청된 이동 */
  let pendingSeekMs: number | null = null;
  const listeners = new Set<() => void>();

  const emit = (patch: Partial<PlayerState>) => {
    let changed = false;
    for (const k of Object.keys(patch) as Array<keyof PlayerState>) {
      if (patch[k] !== undefined && patch[k] !== state[k]) changed = true;
    }
    if (!changed) return;
    state = { ...state, ...patch };
    for (const l of [...listeners]) l();
  };

  const clampMs = (ms: number) => {
    const max = state.durationMs ?? (el && Number.isFinite(el.duration) ? el.duration * 1000 : Infinity);
    return Math.max(0, Math.min(Number.isFinite(ms) ? ms : 0, max));
  };

  const stopLoop = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };

  const loop = () => {
    raf = 0;
    if (!el) return;
    emit({ currentMs: el.currentTime * 1000 });
    if (!el.paused) raf = requestAnimationFrame(loop);
  };

  const store: PlayerStore = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getMedia: () => el,
    attach(media) {
      el = media;
      const sync = () => emit({ currentMs: media.currentTime * 1000 });
      const onMeta = () => {
        const d = Number.isFinite(media.duration) && media.duration > 0 ? Math.round(media.duration * 1000) : state.durationMs;
        emit({ durationMs: d, ready: true, error: null });
      };
      const onPlay = () => {
        emit({ playing: true, error: null });
        stopLoop();
        raf = requestAnimationFrame(loop);
      };
      const onPause = () => {
        stopLoop();
        emit({ playing: false, currentMs: media.currentTime * 1000 });
      };
      const onRate = () => emit({ rate: media.playbackRate });
      const onWaiting = () => emit({ buffering: true });
      const onPlaying = () => emit({ buffering: false });
      const onError = () => {
        stopLoop();
        emit({ playing: false, buffering: false, error: describeMediaError(media.error) });
      };
      const events: Array<[string, () => void]> = [
        ["timeupdate", sync],
        ["seeked", sync],
        ["seeking", sync],
        ["loadedmetadata", onMeta],
        ["durationchange", onMeta],
        ["play", onPlay],
        ["pause", onPause],
        ["ended", onPause],
        ["ratechange", onRate],
        ["waiting", onWaiting],
        ["playing", onPlaying],
        ["canplay", onPlaying],
        ["error", onError],
      ];
      for (const [name, fn] of events) media.addEventListener(name, fn);
      media.playbackRate = state.rate;
      if (pendingSeekMs !== null) {
        media.currentTime = pendingSeekMs / 1000;
        pendingSeekMs = null;
      }
      if (media.readyState >= 1) onMeta();
      if (media.error) onError();
      return () => {
        for (const [name, fn] of events) media.removeEventListener(name, fn);
        stopLoop();
        if (el === media) {
          el = null;
          emit({ playing: false, ready: false, buffering: false });
        }
      };
    },
    getCurrentMs: () => (el ? el.currentTime * 1000 : state.currentMs),
    async play() {
      if (!el) return;
      try {
        await el.play();
      } catch (err) {
        const name = (err as Error)?.name;
        // 다른 재생 요청·일시정지로 끊긴 경우는 오류가 아니다
        if (name === "AbortError") return;
        emit({ playing: false, error: name === "NotAllowedError" ? "브라우저가 자동 재생을 막았어요. 재생 버튼을 다시 눌러 주세요" : describeMediaError(el.error) });
      }
    },
    pause() {
      el?.pause();
    },
    toggle() {
      if (!el) return;
      if (el.paused) void store.play();
      else el.pause();
    },
    seek(ms) {
      const t = clampMs(ms);
      if (el) el.currentTime = t / 1000;
      else pendingSeekMs = t;
      emit({ currentMs: t });
    },
    skip(deltaMs) {
      store.seek(store.getCurrentMs() + deltaMs);
    },
    setRate(rate) {
      if (el) el.playbackRate = rate;
      emit({ rate });
    },
    playFrom(ms) {
      store.seek(ms);
      void store.play();
    },
  };
  return store;
}
