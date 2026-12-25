/**
 * 화면 꺼짐 방지(Screen Wake Lock) — 바로 녹음·화상 답변이 녹음하는 동안 쓴다.
 *
 * 휴대폰은 화면이 꺼지면(자동 잠금) 페이지를 멈추고 마이크·카메라도 멈출 수 있다. 그래서 녹음 중에는 화면을 켜 둔다.
 * 브라우저는 페이지가 가려지면(다른 앱·탭으로 이동, 화면 끄기) 잠금을 스스로 놓는다(release 사건).
 * 예전 코드는 놓인 잠금을 쥐고 있다고 여겨 돌아와도 다시 요청하지 않았다 — 한 번 다른 앱에 다녀오면
 * 그 뒤로는 자동 잠금 시간(보통 30초~5분)이 지나면 화면이 꺼지고 녹음이 멈출 수 있었다.
 * 이 모듈은 놓인 잠금을 잊고, 페이지가 다시 보이면(refresh) 다시 요청한다.
 *
 * 브라우저 API 를 바로 부르지 않고 넘겨받아 테스트에서 흉내 낼 수 있게 했다.
 */

export interface WakeLockSentinelLike {
  readonly released?: boolean;
  release(): Promise<void>;
  addEventListener?(type: "release", listener: () => void): void;
}

export interface WakeLockLike {
  request(type: "screen"): Promise<WakeLockSentinelLike>;
}

export interface ScreenKeeper {
  /** 화면을 켜 두기 시작(녹음 시작) */
  hold(): Promise<void>;
  /** 페이지가 다시 보일 때 — 놓인 잠금을 다시 요청한다 */
  refresh(): Promise<void>;
  /** 그만 켜 두기(녹음 끝) */
  release(): void;
  /** 지금 잠금을 쥐고 있는가 */
  readonly held: boolean;
  /** 요청한 횟수(테스트·진단용) */
  readonly requests: number;
}

export function browserWakeLock(): WakeLockLike | null {
  if (typeof navigator === "undefined") return null;
  const wl = (navigator as unknown as { wakeLock?: WakeLockLike }).wakeLock;
  return wl && typeof wl.request === "function" ? wl : null;
}

export function pageVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState === "visible";
}

export function createScreenKeeper(opts: { api?: () => WakeLockLike | null; visible?: () => boolean } = {}): ScreenKeeper {
  const api = opts.api ?? browserWakeLock;
  const visible = opts.visible ?? pageVisible;
  let wanted = false;
  let sentinel: WakeLockSentinelLike | null = null;
  let pending: Promise<void> | null = null;
  let requests = 0;

  const acquire = (): Promise<void> => {
    // 브라우저가 놓았는데 사건을 보내지 않은 경우(released 만 바뀜)도 놓인 것으로 본다
    if (sentinel?.released) sentinel = null;
    if (!wanted || sentinel || pending || !visible()) return pending ?? Promise.resolve();
    const wl = api();
    if (!wl) return Promise.resolve();
    requests += 1;
    pending = (async () => {
      try {
        const s = await wl.request("screen");
        if (!wanted) {
          // 기다리는 사이 녹음이 끝났다
          void s.release().catch(() => undefined);
          return;
        }
        sentinel = s;
        s.addEventListener?.("release", () => {
          if (sentinel === s) sentinel = null;
        });
      } catch {
        // 배터리 절약 모드·권한 정책 등으로 거절 — 화면이 꺼질 수 있다는 안내는 화면 쪽이 맡는다
        sentinel = null;
      } finally {
        pending = null;
      }
    })();
    return pending;
  };

  return {
    hold() {
      wanted = true;
      return acquire();
    },
    refresh() {
      return acquire();
    },
    release() {
      wanted = false;
      const s = sentinel;
      sentinel = null;
      if (s && !s.released) void s.release().catch(() => undefined);
    },
    get held() {
      return Boolean(sentinel && !sentinel.released);
    },
    get requests() {
      return requests;
    },
  };
}
