/**
 * 바로 녹음 녹음기 상태 판단 (순수 함수).
 *
 * 녹음이 끊기는 길은 세 가지다.
 *  - 마이크 트랙이 끝남(ended): 블루투스·USB 마이크 분리, 권한 회수, 다른 앱이 마이크를 가져감, 휴대폰 백그라운드
 *  - 녹음기가 스스로 멈춤(stop·error): 브라우저 내부 오류
 *  - 녹음기가 멈추지는 않았는데 조각이 오지 않음(stalled): 휴대폰이 화면을 끈 뒤 돌아왔는데 녹음이 이어지지 않는 등
 * 어느 경우든 그때까지 녹음한 것은 파일로 남기고(올리기), 마이크를 다시 열어 새 파일로 이어서 녹음한다.
 * 짧은 시간에 계속 끊기면(마이크 고장·연결 불량) 자동으로 이어 가지 않고 담당자에게 맡긴다.
 */

export type InterruptKind = "track" | "recorder" | "stalled";

/** 조각(2초마다)이 이만큼 오지 않으면 녹음기가 멈춘 것으로 본다 */
export const LIVE_STALL_MS = 12_000;

/** 이 시간 안에 이만큼 끊기면 자동으로 이어 가지 않는다 */
export const AUTO_CONTINUE_WINDOW_MS = 60_000;
export const AUTO_CONTINUE_MAX = 3;

/**
 * 녹음기가 조각을 내지 않고 멈춰 있는가.
 * 화면이 가려져 있거나(브라우저가 타이머를 늦춤) 마이크가 잠시 음소거된 동안은 판단하지 않는다 — 돌아오면 sinceMs 를 새로 잡는다.
 */
export function isStalled(input: { nowMs: number; lastDataAtMs: number; sinceMs: number; visible: boolean; muted: boolean; thresholdMs?: number }): boolean {
  if (!input.visible || input.muted) return false;
  const threshold = input.thresholdMs ?? LIVE_STALL_MS;
  const from = Math.max(input.lastDataAtMs, input.sinceMs);
  return input.nowMs - from > threshold;
}

/** 지난 끊김 시각들(ms)과 지금으로 자동 이어 가기를 할지 정한다. 지금 끊김은 history 에 이미 들어 있다. */
export function shouldAutoContinue(history: readonly number[], nowMs: number, opts: { windowMs?: number; max?: number } = {}): boolean {
  const windowMs = opts.windowMs ?? AUTO_CONTINUE_WINDOW_MS;
  const max = opts.max ?? AUTO_CONTINUE_MAX;
  const recent = history.filter((t) => nowMs - t <= windowMs).length;
  return recent < max;
}

/** 끊긴 까닭 — 알림 문장의 앞부분 */
export function interruptCause(kind: InterruptKind): string {
  if (kind === "track") return "마이크 연결이 끊겨서";
  if (kind === "stalled") return "녹음이 이어지지 않아서";
  return "녹음이 저절로 멈춰서";
}
