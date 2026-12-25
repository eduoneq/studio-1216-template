"use client";

import type { CaptionEngine, CaptionSupport, LocalAvailability, ResultListLike } from "@/lib/live/captions";

/**
 * 브라우저 음성 인식(Web Speech API) 연결 — 실시간 자막용.
 * 표준 이름(SpeechRecognition)과 옛 이름(webkitSpeechRecognition)을 모두 찾는다.
 * available()·install()·processLocally·start(track) 는 최신 Chrome 에만 있어서 있으면 쓰고 없으면 건너뛴다.
 */

interface RecognitionEventLike {
  resultIndex: number;
  results: ResultListLike;
}

interface RecognitionErrorLike {
  error: string;
  message?: string;
}

export interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  processLocally?: boolean;
  onresult: ((e: RecognitionEventLike) => void) | null;
  onerror: ((e: RecognitionErrorLike) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  start(track?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
}

interface AvailabilityOptions {
  langs: string[];
  processLocally: boolean;
}

export interface RecognitionConstructor {
  new (): RecognitionLike;
  available?: (opts: AvailabilityOptions) => Promise<string>;
  install?: (opts: AvailabilityOptions) => Promise<boolean>;
}

export function getRecognition(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const KNOWN: ReadonlySet<string> = new Set(["available", "downloadable", "downloading", "unavailable"]);

async function availability(SR: RecognitionConstructor, lang: string, local: boolean): Promise<string | null> {
  if (typeof SR.available !== "function") return null;
  try {
    return await SR.available({ langs: [lang], processLocally: local });
  } catch {
    return null;
  }
}

/** 이 브라우저가 실시간 자막을 어떤 방식으로 할 수 있는지 */
export async function detectCaptionSupport(lang: string): Promise<CaptionSupport> {
  const SR = getRecognition();
  if (!SR) return { api: false, local: "unavailable", cloud: false };
  const [local, cloud] = await Promise.all([availability(SR, lang, true), availability(SR, lang, false)]);
  return {
    api: true,
    local: local && KNOWN.has(local) ? (local as LocalAvailability) : "unknown",
    // available() 이 없는 브라우저(Safari 등)는 서버 인식이 된다고 보고 시작해 본다(안 되면 오류로 알린다)
    cloud: cloud === null ? true : cloud === "available" || cloud === "downloadable",
  };
}

/** 기기 안 언어 팩 내려받기 시작 — 끝날 때까지 오래 걸릴 수 있어 결과를 기다리지 않고 상태는 available() 로 다시 묻는다 */
export function installLocalLanguage(lang: string): Promise<boolean> {
  const SR = getRecognition();
  if (!SR || typeof SR.install !== "function") return Promise.resolve(false);
  try {
    return SR.install({ langs: [lang], processLocally: true }).then(
      (ok) => ok === true,
      () => false,
    );
  } catch {
    return Promise.resolve(false);
  }
}

export async function localAvailability(lang: string): Promise<LocalAvailability> {
  const SR = getRecognition();
  if (!SR) return "unavailable";
  const v = await availability(SR, lang, true);
  return v && KNOWN.has(v) ? (v as LocalAvailability) : "unknown";
}

export type CaptionErrorKind = "denied" | "language" | "network" | "other";

export interface CaptionSessionHandlers {
  /** 새 인식 세션이 시작됐다(결과 번호가 0부터 다시) */
  onSessionStart: () => void;
  onResult: (results: ResultListLike, resultIndex: number) => void;
  /** 세션이 끝났다(다시 시작하기 전) — 확정되지 않은 말을 줄로 넣을 때 */
  onSessionEnd: () => void;
  /** 더 이어 갈 수 없는 오류 */
  onFatal: (kind: CaptionErrorKind) => void;
}

export interface CaptionSession {
  stop(): void;
}

/**
 * 자막 세션 — 브라우저는 조용하거나 오래되면 인식을 스스로 끝내므로, 멈추라고 하기 전까지 다시 시작한다.
 * 짧은 시간에 계속 끝나면(네트워크 등) 잠깐 쉬었다 다시 시작한다. 권한·언어 오류는 멈추고 알린다.
 */
export function startCaptionSession(opts: { lang: string; engine: CaptionEngine; track: MediaStreamTrack | null }, handlers: CaptionSessionHandlers): CaptionSession {
  const SR = getRecognition();
  if (!SR) {
    handlers.onFatal("other");
    return { stop() {} };
  }
  let active = true;
  let rec: RecognitionLike | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const recentEnds: number[] = [];
  let lastError: string | null = null;

  const launch = () => {
    if (!active) return;
    const r = new SR();
    rec = r;
    r.lang = opts.lang;
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    if (opts.engine === "local") r.processLocally = true;
    else if ("processLocally" in r) r.processLocally = false;
    lastError = null;
    r.onstart = () => handlers.onSessionStart();
    r.onresult = (e) => handlers.onResult(e.results, e.resultIndex);
    r.onerror = (e) => {
      lastError = e.error;
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        active = false;
        handlers.onFatal("denied");
      } else if (e.error === "language-not-supported") {
        active = false;
        handlers.onFatal("language");
      }
    };
    r.onend = () => {
      handlers.onSessionEnd();
      if (rec === r) rec = null;
      if (!active) return;
      const now = Date.now();
      recentEnds.push(now);
      while (recentEnds.length && now - recentEnds[0]! > 30_000) recentEnds.shift();
      if (recentEnds.length >= 8) {
        // 30초 안에 8번 넘게 끊기면 더 하지 않는다(서버에 닿지 않는 등)
        active = false;
        handlers.onFatal(lastError === "network" ? "network" : "other");
        return;
      }
      const wait = lastError === "network" ? 3_000 : recentEnds.length > 3 ? 1_500 : 250;
      timer = setTimeout(launch, wait);
    };
    try {
      if (opts.track && opts.track.readyState === "live") {
        try {
          r.start(opts.track);
          return;
        } catch {
          /* start(track) 를 모르는 브라우저 — 마이크를 직접 연다 */
        }
      }
      r.start();
    } catch {
      active = false;
      handlers.onFatal("other");
    }
  };

  launch();
  return {
    stop() {
      active = false;
      if (timer) clearTimeout(timer);
      const r = rec;
      rec = null;
      if (r) {
        try {
          r.stop();
        } catch {
          /* 이미 끝남 */
        }
      }
    },
  };
}
