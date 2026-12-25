/**
 * 녹음 시계 — 일시정지한 시간을 빼고 '녹음된 길이'만 센다.
 * MediaRecorder 도 일시정지 동안은 녹음하지 않으므로, 이 시계의 값이 녹음 파일 안의 시각과 같다.
 * 질문 표시·자막 시각이 이 값을 쓴다. now 를 바꿔 끼울 수 있게 해 테스트한다.
 */
export interface RecordingClock {
  start(): void;
  pause(): void;
  resume(): void;
  /** 녹음된 길이(ms) */
  elapsed(): number;
  readonly running: boolean;
}

export function createRecordingClock(now: () => number = () => performance.now()): RecordingClock {
  let accumulated = 0;
  let since: number | null = null;
  return {
    start() {
      accumulated = 0;
      since = now();
    },
    pause() {
      if (since === null) return;
      accumulated += Math.max(0, now() - since);
      since = null;
    },
    resume() {
      if (since !== null) return;
      since = now();
    },
    elapsed() {
      return Math.round(accumulated + (since === null ? 0 : Math.max(0, now() - since)));
    },
    get running() {
      return since !== null;
    },
  };
}

/** 12:48 · 1:02:03 — 한 시간이 넘으면 시:분:초 */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
