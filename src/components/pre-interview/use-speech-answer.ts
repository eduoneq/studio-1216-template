"use client";

import * as React from "react";
import { ApiError } from "@/lib/client/api";

/** 한 번에 받는 말 — 서버 한도(SPEECH_MAX_SECONDS)와 같다 */
export const SPEECH_LIMIT_SEC = 180;
const AUDIO_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"] as const;

/** 이 브라우저가 마이크 녹음을 할 수 있는지 */
export function canRecordAudio(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  if (typeof navigator.mediaDevices?.getUserMedia !== "function") return false;
  const Recorder = (window as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
  if (typeof Recorder !== "function") return false;
  return typeof Recorder.isTypeSupported !== "function" || AUDIO_CANDIDATES.some((t) => Recorder.isTypeSupported(t));
}

function pickAudioMime(): string | undefined {
  const Recorder = window.MediaRecorder;
  if (typeof Recorder.isTypeSupported !== "function") return undefined;
  return AUDIO_CANDIDATES.find((t) => Recorder.isTypeSupported(t));
}

function micErrorMessage(err: unknown): string {
  const name = err instanceof DOMException || err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "마이크 사용을 허용해야 말로 답할 수 있어요. 주소창 옆 권한 설정에서 허용하거나 글로 적어 주세요.";
  if (name === "NotFoundError") return "마이크를 찾지 못했어요. 연결을 확인하거나 글로 적어 주세요.";
  if (name === "NotReadableError") return "다른 앱이 마이크를 쓰고 있어요. 그 앱을 닫고 다시 눌러 주세요.";
  return "녹음을 시작하지 못했어요. 다시 누르거나 글로 적어 주세요.";
}

function uploadErrorMessage(err: unknown): string {
  if (err instanceof ApiError && !err.code.startsWith("HTTP_") && /[가-힣]/.test(err.message)) return err.message;
  return "받아쓰지 못했어요. 다시 말하거나 글로 적어 주세요.";
}

export type SpeechPhase = "idle" | "recording" | "transcribing";

/**
 * '말로 답하기' — 마이크로 녹음(32kbps, 최대 3분)하고, 멈추면 서버 받아쓰기로 보내 글을 돌려준다.
 * 녹음은 브라우저 메모리에만 있다가 받아쓰기 요청 하나로 보내고 버린다(기기·서버 어디에도 파일로 남기지 않는다).
 */
export function useSpeechAnswer(opts: { upload: (audio: Blob, signal: AbortSignal) => Promise<{ text: string }>; onText: (text: string) => void }) {
  const [phase, setPhase] = React.useState<SpeechPhase>("idle");
  const [elapsed, setElapsed] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const recRef = React.useRef<MediaRecorder | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const chunks = React.useRef<Blob[]>([]);
  const abortRef = React.useRef<AbortController | null>(null);
  const optsRef = React.useRef(opts);
  React.useEffect(() => {
    optsRef.current = opts;
  });

  const release = React.useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  /** 녹음을 버린다(화면을 떠날 때) — 받아쓰기도 보내지 않는다 */
  const cancel = React.useCallback(() => {
    const rec = recRef.current;
    recRef.current = null;
    if (rec) {
      rec.ondataavailable = null;
      rec.onstop = null;
      if (rec.state !== "inactive") rec.stop();
    }
    abortRef.current?.abort();
    chunks.current = [];
    release();
    setPhase("idle");
    setElapsed(0);
  }, [release]);

  React.useEffect(() => cancel, [cancel]);

  const stop = React.useCallback(() => {
    const rec = recRef.current;
    if (!rec || rec.state === "inactive") return;
    rec.stop();
  }, []);

  React.useEffect(() => {
    if (phase !== "recording") return;
    const timer = window.setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  React.useEffect(() => {
    if (phase === "recording" && elapsed >= SPEECH_LIMIT_SEC) stop();
  }, [elapsed, phase, stop]);

  const start = React.useCallback(async () => {
    if (recRef.current) return;
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setError(micErrorMessage(err));
      return;
    }
    streamRef.current = stream;
    const mime = pickAudioMime();
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32_000 });
      rec.start(1000);
    } catch (err) {
      release();
      setError(micErrorMessage(err));
      return;
    }
    chunks.current = [];
    recRef.current = rec;
    rec.ondataavailable = (ev) => {
      if (ev.data.size) chunks.current.push(ev.data);
    };
    rec.onstop = () => {
      if (recRef.current !== rec) return;
      recRef.current = null;
      release();
      const type = (rec.mimeType || mime || "audio/webm").split(";")[0]!;
      const audio = new Blob(chunks.current, { type });
      chunks.current = [];
      if (audio.size < 200) {
        setPhase("idle");
        setElapsed(0);
        setError("녹음된 소리가 없어요. 다시 눌러 말해 주세요.");
        return;
      }
      setPhase("transcribing");
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      optsRef.current
        .upload(audio, ctrl.signal)
        .then((res) => {
          if (ctrl.signal.aborted) return;
          const text = res.text.trim();
          if (text) optsRef.current.onText(text);
          else setError("말소리를 알아듣지 못했어요. 조금 더 가까이에서 다시 말해 주세요.");
        })
        .catch((err) => {
          if (!ctrl.signal.aborted) setError(uploadErrorMessage(err));
        })
        .finally(() => {
          if (abortRef.current === ctrl) abortRef.current = null;
          if (!ctrl.signal.aborted) {
            setPhase("idle");
            setElapsed(0);
          }
        });
    };
    setElapsed(0);
    setPhase("recording");
  }, [release]);

  return { phase, elapsed, error, start, stop, cancel, clearError: () => setError(null) };
}
