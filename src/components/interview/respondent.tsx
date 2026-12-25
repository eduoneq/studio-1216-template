"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, Info } from "lucide-react";
import { Logo } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox, Skeleton } from "@/components/ui/controls";
import { Field, Input } from "@/components/ui/input";
import { CapsuleBars, LOGO_BAR_RATIOS } from "@/components/common/capsule-bars";
import { api, ApiError } from "@/lib/client/api";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import { LEGAL_PATHS, PRE_INTERVIEW_PATH } from "@/lib/public-paths";
import {
  ANSWER_AUDIO_BITS_PER_SECOND,
  ANSWER_VIDEO_BITS_PER_SECOND,
  mimeForAnswerFormat,
  openRecorder,
  pickRecordingMime,
  recordedAnswerFormat,
  RecordingUnsupportedError,
  type AnswerFormat,
} from "@/lib/interview/recording-format";
import { formatAnswerLimit } from "@/lib/interview/answer-time";
import { createScreenKeeper } from "@/lib/live/screen-keeper";

interface Question {
  id: string | null;
  prompt: string;
  limitSec: number;
  kind: "script" | "followup";
}

/** POST /api/i/[token]/runs/[runId]/answers — 답변 자리(올릴 곳) */
interface CreatedAnswer {
  answerId: string;
  mediaId: string;
  uploadMode: "put" | "blob";
  uploadUrl: string | null;
  blobPath: string | null;
}

/** GET /api/i/[token] — 참여 전에 보이는 정보 */
interface InviteInfo {
  state: string;
  title: string;
  intro: string;
  questions: Array<{ id: string; prompt: string; limitSec: number }>;
  followupEnabled: boolean;
  followupMax: number;
  followupReady: boolean;
}

interface Joined {
  runId: string;
  title: string;
  intro: string;
  questions: Array<{ id: string; prompt: string; limitSec: number }>;
  followupEnabled: boolean;
  followupMax: number;
  followupLabel: string | null;
  tts: "openai" | "browser";
}

/** 걸리는 시간 어림 — 질문마다 답변 제한 시간 + 질문을 듣는 시간(약 20초) */
function estimateMinutes(questions: Array<{ limitSec: number }>) {
  const seconds = questions.reduce((sum, q) => sum + q.limitSec + 20, 0);
  return Math.max(1, Math.ceil(seconds / 60));
}

/** 카메라·마이크를 켜지 못한 까닭을 인터뷰이가 할 수 있는 일과 함께 한 줄로 */
/** 서버가 준 한국어 안내는 그대로, 브라우저가 낸 영어 오류(Failed to fetch 등)는 상황에 맞는 한국어 안내로 바꾼다 */
function readableError(err: unknown, fallback: string): string {
  // 서버가 본문 없이 실패하면(게이트웨이 오류 등) 일반 문장만 담기므로 상황에 맞는 안내를 쓴다
  if (err instanceof ApiError && err.code.startsWith("HTTP_")) return fallback;
  const message = err instanceof Error ? err.message : "";
  return /[가-힣]/.test(message) ? message : fallback;
}

function deviceErrorMessage(err: unknown) {
  const name = err instanceof DOMException || err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "카메라와 마이크 사용을 허용해야 답할 수 있어요. 주소창 옆 권한 설정에서 허용한 뒤 다시 눌러 주세요.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "카메라나 마이크를 찾지 못했어요. 연결을 확인한 뒤 다시 눌러 주세요.";
  if (name === "NotReadableError") return "다른 앱이 카메라나 마이크를 쓰고 있어요. 그 앱을 닫고 다시 눌러 주세요.";
  return readableError(err, "카메라와 마이크를 켜지 못했어요. 다시 눌러 주세요.");
}

/**
 * 이 브라우저에서 화상 답변을 녹화할 수 있는지 — 카메라·마이크 API 와 MediaRecorder 가 있고, 녹화 후보(WebM·MP4) 중 하나라도 되면.
 * 한 번만 쓰는 초대 링크는 '참여하기'에서 사용 처리되므로, 이 확인은 참여 전에 한다.
 */
function browserCanRecord(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return true;
  if (typeof navigator.mediaDevices?.getUserMedia !== "function") return false;
  const Recorder = (window as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
  if (typeof Recorder !== "function" || typeof Recorder.isTypeSupported !== "function") return false;
  return pickRecordingMime((type) => Recorder.isTypeSupported(type)) !== null;
}

/** 녹화를 시작하지 못한 까닭을 인터뷰이가 할 수 있는 일과 함께 */
function recordErrorMessage(err: unknown) {
  if (err instanceof RecordingUnsupportedError) return "이 브라우저에서 녹화를 시작하지 못했어요. 다시 시도해도 같으면 스튜디오1216에 알려 주세요.";
  return "녹화를 시작하지 못했어요. 카메라와 마이크가 켜져 있는지 확인하고 다시 시도해 주세요.";
}

const RECORDING_STOPPED = "녹화가 중간에 멈췄어요. 다시 시도를 누르면 이 질문을 처음부터 다시 녹화해요.";
const DEVICE_STOPPED = "카메라나 마이크 연결이 끊겼어요. 다시 시도를 누르면 카메라를 다시 켜고 이 질문을 처음부터 녹화해요.";
const EMPTY_RECORDING = "녹화된 내용이 없어요. 다시 시도를 누르면 이 질문을 처음부터 다시 녹화해요.";
const FORMAT_REJECTED = "이 브라우저가 만든 녹화 형식은 보낼 수 없어요. 다시 시도를 누르면 다른 형식으로 녹화해요.";

/** 카메라·마이크가 아직 살아 있는지(장치 분리·권한 회수·통화 중단이면 트랙이 끝난다) */
function streamLive(media: MediaStream | null): boolean {
  return Boolean(media && media.active && media.getTracks().every((track) => track.readyState === "live"));
}

/**
 * 녹화를 시작한다. 형식은 후보 순서대로(WebM → MP4) 고른다 — WebM 을 못 하는 브라우저(iOS 18.4 미만 Safari 등)는 MP4 로 녹화한다.
 * 생성자·start() 가 거절하거나 허용 목록 밖 형식으로 녹화하면 다음 후보로 넘어가고, 앞서 실패한 후보(skip)는 건너뛴다.
 * 예외는 화면에 보일 문장으로 바꿔 돌려준다(예외가 화면 밖으로 나가 기본 오류 화면이 뜨지 않게).
 */
function startRecording(
  media: MediaStream,
  handlers: { onData: (data: Blob, rec: MediaRecorder) => void; onError: (rec: MediaRecorder) => void },
  skip: ReadonlySet<string>,
): { rec: MediaRecorder; mime: string; failed: string[]; error: null } | { rec: null; mime: null; failed: string[]; error: string } {
  try {
    const Recorder = (window as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
    if (typeof Recorder !== "function" || typeof Recorder.isTypeSupported !== "function") throw new RecordingUnsupportedError();
    const { recorder: rec, mime, failed } = openRecorder(
      (type) => Recorder.isTypeSupported(type),
      (mimeType) => {
        // 비트레이트 상한 — 기기 기본값이 높으면 긴 답이 수백 MB 가 되어 올리기·준비가 무거워진다(recording-format.ts)
        const created = new Recorder(media, { mimeType, videoBitsPerSecond: ANSWER_VIDEO_BITS_PER_SECOND, audioBitsPerSecond: ANSWER_AUDIO_BITS_PER_SECOND });
        created.ondataavailable = (ev) => {
          if (ev.data.size) handlers.onData(ev.data, created);
        };
        created.onerror = () => handlers.onError(created);
        return created;
      },
      {
        start: (created) => created.start(),
        actualMime: (created) => created.mimeType,
        discard: (created) => {
          created.ondataavailable = null;
          created.onerror = null;
          if (created.state !== "inactive") created.stop();
        },
        skip,
      },
    );
    return { rec, mime, failed, error: null };
  } catch (err) {
    return { rec: null, mime: null, failed: [], error: recordErrorMessage(err) };
  }
}

/**
 * 녹화 중 표시 — 마이크 소리 크기를 로고의 캡슐 막대 높이로 보여 준다.
 * 소리 크기를 읽지 못하는 브라우저에서는 막대가 일정하게 움직인다(live).
 */
function VoiceBars({ stream }: { stream: MediaStream | null }) {
  const [levels, setLevels] = React.useState<number[] | null>(null);
  React.useEffect(() => {
    if (!stream || !stream.getAudioTracks().length || typeof window.AudioContext === "undefined") return;
    let ctx: AudioContext;
    try {
      ctx = new window.AudioContext();
    } catch {
      return;
    }
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < 80) return;
      last = now;
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) {
        const x = (v - 128) / 128;
        sum += x * x;
      }
      const level = Math.min(1, Math.sqrt(sum / data.length) * 5);
      // 조용할 때도 로고 모양(작게)을 지키고, 목소리가 커지면 로고 높이까지 선다
      setLevels(LOGO_BAR_RATIOS.map((r) => r * (0.45 + level * 0.55)));
    };
    void ctx.resume().catch(() => undefined);
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      source.disconnect();
      void ctx.close().catch(() => undefined);
    };
  }, [stream]);
  return <CapsuleBars size="lg" levels={levels ?? undefined} live={!levels} className="text-primary" />;
}

async function speak(token: string, text: string, mode: "openai" | "browser") {
  if (mode === "openai") {
    const res = await fetch(`/api/i/${token}/speak`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
    if (res.ok && res.headers.get("content-type")?.includes("audio")) {
      const url = URL.createObjectURL(await res.blob());
      const audio = new Audio(url);
      await audio.play().catch(() => undefined);
      return;
    }
  }
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = "ko-KR";
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utter);
}

export function RespondentFlow({ token }: { token: string }) {
  const [phase, setPhase] = React.useState<"loading" | "gate" | "devices" | "ask" | "done" | "closed" | "unavailable">("loading");
  const [info, setInfo] = React.useState<InviteInfo | null>(null);
  /** 녹화할 수 있는 브라우저인지 — 확인 전 null */
  const [recordable, setRecordable] = React.useState<boolean | null>(null);
  const [name, setName] = React.useState("");
  const [consent, setConsent] = React.useState(false);
  const [joining, setJoining] = React.useState(false);
  const [joined, setJoined] = React.useState<Joined | null>(null);
  const [queue, setQueue] = React.useState<Question[]>([]);
  const [index, setIndex] = React.useState(0);
  const [left, setLeft] = React.useState(0);
  const [redos, setRedos] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** 녹화를 시작하지 못했거나 중간에 멈춘 까닭 — 있으면 '다시 시도'를 보인다 */
  const [recordError, setRecordError] = React.useState<string | null>(null);
  const [followLabel, setFollowLabel] = React.useState<string | null>(null);
  const [stream, setStream] = React.useState<MediaStream | null>(null);
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const recRef = React.useRef<MediaRecorder | null>(null);
  /** 화면이 멈추게 한 녹화기 — 이 녹화기의 멈춤·장치 끊김은 오류로 보지 않는다 */
  const expectedStop = React.useRef<MediaRecorder | null>(null);
  /** 녹화기를 만들 때 고른 후보 — 녹화기가 mimeType 을 비워 두면 이것으로 형식을 정한다 */
  const pickedMime = React.useRef<string | null>(null);
  /** 이 기기에서 녹화하다 실패한 후보 — 다시 시도할 때 다른 형식을 먼저 고른다 */
  const failedMimes = React.useRef(new Set<string>());
  const chunks = React.useRef<Blob[]>([]);
  /**
   * 보낸 단계 기억 — 올리기·마치기 요청이 실패해 다시 누를 때 이미 만든 답변 자리를 다시 쓴다
   * (같은 질문으로 자리를 새로 만들면 서버가 '이미 보냈어요'(409)로 막는다).
   */
  const sent = React.useRef<{
    key: string;
    size: number;
    format: AnswerFormat;
    created: CreatedAnswer;
    /** 녹화 파일을 올렸다 */
    uploaded: boolean;
    /** 서버가 받은 것으로 처리했다(Blob 모드는 '다 올렸어요' 요청, PUT 모드는 올리기와 함께) */
    completed: boolean;
    /** 꼬리질문 결과 — 다시 보낼 때 또 묻지 않는다 */
    follow: { followup: string | null; label: string | null } | null;
  } | null>(null);
  /** 녹화를 이미 올린 질문·시도(키) — 이 답에는 '다시 답하기'를 막는다(같은 질문에 답이 두 개 생기지 않게) */
  const [uploadedKey, setUploadedKey] = React.useState<string | null>(null);

  React.useEffect(() => {
    void api<InviteInfo>(`/api/i/${token}`)
      .then((res) => {
        setInfo(res);
        setRecordable(browserCanRecord());
        if (res.state !== "open") setPhase("closed");
        else setPhase("gate");
      })
      .catch(() => setPhase("unavailable"));
  }, [token]);

  React.useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    window.speechSynthesis?.cancel();
  }, []);

  React.useLayoutEffect(() => {
    const video = videoRef.current;
    const media = streamRef.current;
    if (!video || !media) return;
    if (video.srcObject !== media) video.srcObject = media;
    void video.play().catch(() => undefined);
  });

  const current = queue[index];

  // 카메라를 켠 뒤부터 답을 마칠 때까지 화면을 켜 둔다 — 휴대폰은 화면에 손을 대지 않으면 자동 잠금으로 화면이 꺼지고,
  // 꺼지면 녹화가 멈출 수 있다. 다른 앱에 다녀오면 브라우저가 놓은 잠금을 다시 요청한다(screen-keeper.ts).
  const keepAwake = phase === "devices" || phase === "ask";
  React.useEffect(() => {
    if (!keepAwake) return;
    const keeper = createScreenKeeper();
    void keeper.hold();
    const onVisible = () => {
      if (document.visibilityState === "visible") void keeper.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      keeper.release();
    };
  }, [keepAwake]);

  const startDevices = async () => {
    const media = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    streamRef.current = media;
    setStream(media);
    if (videoRef.current) videoRef.current.srcObject = media;
    setPhase("devices");
  };

  const join = async () => {
    // 녹화를 못 하는 브라우저에서는 참여 기록을 만들지 않는다(한 번만 쓰는 링크를 아끼려고)
    if (recordable === false) return;
    setError(null);
    setJoining(true);
    try {
      // 참여 기록은 한 번만 만든다. 카메라만 실패했다면 다시 누를 때 카메라만 다시 켠다
      if (!joined) {
        const res = await api<Joined>(`/api/i/${token}/join`, { method: "POST", json: { name, consent } });
        setJoined(res);
        setFollowLabel(res.followupLabel);
      }
      try {
        await startDevices();
      } catch (err) {
        setError(deviceErrorMessage(err));
      }
    } catch (err) {
      setError(readableError(err, "참여하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."));
    } finally {
      setJoining(false);
    }
  };

  const begin = async () => {
    if (!joined) return;
    setPhase("ask");
    setQueue(joined.questions.map((q) => ({ ...q, kind: "script" as const })));
    setIndex(0);
    setRedos(0);
  };

  const record = React.useCallback(() => {
    const media = streamRef.current;
    const q = queue[index];
    if (!media || !q) return;
    chunks.current = [];
    // 앞 질문에서 카메라·마이크가 이미 끊겼다면 녹화기를 만들어 보지 않고 다시 시도를 보인다
    if (!streamLive(media)) {
      recRef.current = null;
      setRecordError(DEVICE_STOPPED);
      setLeft(0);
      return;
    }
    const started = startRecording(
      media,
      {
        // 앞서 멈춘 녹화기가 늦게 넘긴 조각은 섞지 않는다
        onData: (data, rec) => {
          if (recRef.current === rec) chunks.current.push(data);
        },
        onError: (rec) => {
          if (recRef.current !== rec) return;
          // 장치는 살아 있는데 녹화기가 멈췄다면 형식 문제일 수 있어 다시 시도할 때 다른 형식을 먼저 고른다
          if (pickedMime.current && streamLive(streamRef.current)) failedMimes.current.add(pickedMime.current);
          setRecordError(streamLive(streamRef.current) ? RECORDING_STOPPED : DEVICE_STOPPED);
          setLeft(0);
        },
      },
      failedMimes.current,
    );
    started.failed.forEach((mime) => failedMimes.current.add(mime));
    recRef.current = started.rec;
    pickedMime.current = started.mime;
    setRecordError(started.error);
    setLeft(started.error ? 0 : q.limitSec);
    if (started.rec) {
      const rec = started.rec;
      // 화면이 멈추지 않았는데 녹화기가 멈추거나 카메라·마이크가 끊기면(장치 분리·권한 회수·통화)
      // 잘린 답을 보내지 않고 다시 시도를 보인다
      const onUnexpectedStop = () => {
        if (recRef.current !== rec || expectedStop.current === rec) return;
        setRecordError(streamLive(streamRef.current) ? RECORDING_STOPPED : DEVICE_STOPPED);
        setLeft(0);
      };
      rec.addEventListener("stop", onUnexpectedStop);
      media.getTracks().forEach((track) => track.addEventListener("ended", onUnexpectedStop, { once: true }));
    }
  }, [index, queue]);

  React.useEffect(() => {
    if (phase !== "ask" || !current) return;
    void speak(token, current.prompt, joined?.tts ?? "browser");
    record();
  }, [phase, current, joined?.tts, record, token]);

  React.useEffect(() => {
    if (phase !== "ask" || left <= 0) return;
    const timer = window.setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [phase, left]);

  /** 녹화를 멈추고 실제 녹화 형식(녹화기의 mimeType, 비어 있으면 고른 후보)으로 묶는다 */
  const stopRecording = () =>
    new Promise<{ blob: Blob; format: AnswerFormat | null }>((resolve) => {
      const rec = recRef.current;
      const finish = () => {
        const recorded = recordedAnswerFormat(rec?.mimeType, pickedMime.current);
        resolve({ blob: new Blob(chunks.current, recorded ? { type: recorded.mime } : undefined), format: recorded?.format ?? null });
      };
      if (!rec || rec.state === "inactive") {
        finish();
        return;
      }
      expectedStop.current = rec;
      rec.onstop = finish;
      try {
        rec.stop();
      } catch {
        finish();
      }
    });

  /** 답변 자리를 만든다(질문·시도마다 한 번) */
  const createAnswer = (blob: Blob, format: AnswerFormat, q: Question, attempt: number) =>
    api<CreatedAnswer>(`/api/i/${token}/runs/${joined!.runId}/answers`, {
      method: "POST",
      json: { prompt: q.prompt, limitSec: q.limitSec, kind: q.kind, questionId: q.id, attempt, size: blob.size, format },
    });

  /**
   * 만든 자리에 녹화 파일을 올린다. Blob 모드는 덮어쓰기라 실패하면 같은 자리로 다시 올릴 수 있다.
   * PUT 모드(자체 서버)는 올리기와 '받았어요' 처리가 한 요청이다.
   */
  const uploadRecording = async (created: CreatedAnswer, blob: Blob, format: AnswerFormat) => {
    const contentType = mimeForAnswerFormat(format);
    if (created.uploadMode === "blob" && created.blobPath) {
      const { upload: blobUpload } = await import("@vercel/blob/client");
      await blobUpload(created.blobPath, blob, {
        access: "private",
        contentType,
        handleUploadUrl: "/api/blob/upload",
        clientPayload: JSON.stringify({ mediaId: created.mediaId, inviteToken: token }),
        multipart: blob.size > 8 * 1024 * 1024,
      });
    } else if (created.uploadUrl) {
      const res = await fetch(created.uploadUrl, { method: "PUT", body: blob, headers: { "content-type": contentType } });
      if (!res.ok) throw new Error("녹화를 보내지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.");
    }
  };

  const lock = React.useRef(false);
  const next = async () => {
    if (!joined || !current || busy || lock.current || recordError) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const { blob, format } = await stopRecording();
      // 빈 녹화·받을 수 없는 형식은 보내지 않고 이 질문을 다시 녹화하게 한다(다시 답하기 횟수는 쓰지 않는다)
      if (!blob.size) {
        setRecordError(EMPTY_RECORDING);
        setLeft(0);
        return;
      }
      if (!format) {
        if (pickedMime.current) failedMimes.current.add(pickedMime.current);
        setRecordError(FORMAT_REJECTED);
        setLeft(0);
        return;
      }
      const attempt = redos > 0 ? 2 : 1;
      const key = `${index}:${attempt}`;
      let slot = sent.current;
      if (!slot || slot.key !== key || slot.size !== blob.size || slot.format !== format) {
        slot = { key, size: blob.size, format, created: await createAnswer(blob, format, current, attempt), uploaded: false, completed: false, follow: null };
        sent.current = slot;
      }
      // 단계마다 기억해 두고, 실패해 다시 누르면 끝난 단계는 건너뛴다(올리기 → 받았어요 → 꼬리질문 → 마치기)
      if (!slot.uploaded) {
        await uploadRecording(slot.created, blob, format);
        slot.uploaded = true;
        if (slot.created.uploadMode !== "blob") slot.completed = true;
        setUploadedKey(slot.key);
      }
      const answerId = slot.created.answerId;
      if (!slot.completed) {
        await api(`/api/i/${token}/runs/${joined.runId}/answers/${answerId}/complete`, { method: "POST", json: { size: blob.size } });
        slot.completed = true;
      }
      let extra: Question | null = null;
      if (joined.followupEnabled && current.kind === "script") {
        if (!slot.follow) {
          const follow = await api<{ followup: string | null; label: string | null }>(`/api/i/${token}/runs/${joined.runId}/followup`, {
            method: "POST",
            json: { answerId },
          });
          slot.follow = { followup: follow.followup, label: follow.label };
        }
        if (slot.follow.label) setFollowLabel(slot.follow.label);
        if (slot.follow.followup) extra = { id: null, prompt: slot.follow.followup, limitSec: current.limitSec, kind: "followup" };
      }
      const rest = queue.slice(index + 1);
      const upcoming = extra ? [extra, ...rest] : rest;
      if (!upcoming.length) {
        await api(`/api/i/${token}/runs/${joined.runId}/finish`, { method: "POST" });
        streamRef.current?.getTracks().forEach((track) => track.stop());
        setPhase("done");
      } else {
        setQueue([...queue.slice(0, index + 1), ...upcoming]);
        setIndex(index + 1);
        setRedos(0);
      }
    } catch (err) {
      setError(readableError(err, "답변을 보내지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const nextRef = React.useRef(next);
  React.useEffect(() => {
    nextRef.current = next;
  });
  const leftRef = React.useRef(left);
  React.useEffect(() => {
    const previous = leftRef.current;
    leftRef.current = left;
    if (phase === "ask" && previous === 1 && left === 0 && !busy) void nextRef.current();
  }, [left, phase, busy]);

  const redo = async () => {
    if (redos >= 1 || busy || uploadedKey === `${index}:1`) return;
    setRedos(1);
    await stopRecording();
    record();
    if (current) void speak(token, current.prompt, joined?.tts ?? "browser");
  };

  /**
   * 녹화를 시작하지 못했거나 중간에 멈췄을 때 — 같은 질문을 처음부터 다시 녹화한다(다시 답하기 횟수는 쓰지 않는다).
   * 카메라·마이크가 끊겼다면 장치를 다시 켠 뒤 녹화한다.
   */
  const retryRecording = async () => {
    if (busy || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      await stopRecording();
      if (!streamLive(streamRef.current)) {
        streamRef.current?.getTracks().forEach((track) => track.stop());
        try {
          const media = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
          streamRef.current = media;
          setStream(media);
          if (videoRef.current) videoRef.current.srcObject = media;
        } catch (err) {
          setRecordError(deviceErrorMessage(err));
          return;
        }
      }
      record();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  if (phase === "loading") {
    return (
      <Shell>
        <div className="grid gap-3" aria-busy="true" aria-label="초대 링크를 확인하는 중">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="mt-4 h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      </Shell>
    );
  }
  if (phase === "unavailable") {
    return (
      <Shell>
        <div className="grid gap-3">
          <h1 className="text-xl font-semibold">초대 링크를 열 수 없어요</h1>
          <p className="text-md text-muted-foreground">
            주소가 잘못됐거나 연결이 잠시 끊겼을 수 있어요. 주소를 다시 확인하거나 조금 뒤에 새로고침해 주세요. 아직 신청 전이면{" "}
            <Link href={PRE_INTERVIEW_PATH} className="font-medium text-primary underline-offset-4 hover:underline">
              사전 신청
            </Link>
            에서 주제와 연락처를 남길 수 있어요.
          </p>
        </div>
      </Shell>
    );
  }
  if (phase === "closed") {
    return (
      <Shell>
        <div className="grid gap-3">
          <h1 className="text-xl font-semibold">이 초대 링크는 쓸 수 없어요</h1>
          <p className="text-md text-muted-foreground">
            기간이 지났거나 이미 참여가 끝난 링크예요. 새 링크가 필요하면 스튜디오1216에 알려 주세요. 주제만 남기려면{" "}
            <Link href={PRE_INTERVIEW_PATH} className="font-medium text-primary underline-offset-4 hover:underline">
              사전 신청
            </Link>
            을 이용할 수 있어요.
          </p>
        </div>
      </Shell>
    );
  }
  if (phase === "done") {
    return (
      <Shell>
        <div className="enter grid justify-items-center gap-4 pt-6 text-center">
          <span className="text-primary">
            <CapsuleBars size="xl" />
          </span>
          <h1 className="text-xl font-semibold" data-testid="interview-done">
            답변을 모두 보냈어요
          </h1>
          <p className="text-md text-muted-foreground">참여해 주셔서 감사해요. 보내 주신 녹화는 스튜디오1216 담당자만 봐요. 이 창은 닫아도 돼요.</p>
        </div>
      </Shell>
    );
  }

  if (phase === "gate") {
    const questions = info?.questions ?? [];
    const followupMax = info?.followupEnabled && info.followupReady ? info.followupMax : 0;
    return (
      <Shell>
        <div className="grid gap-3">
          <h1 className="text-xl font-semibold">{info?.title || "화상 답변"}</h1>
          <p className="flex flex-wrap items-center gap-x-2 text-sm font-medium text-muted-foreground" data-testid="interview-summary">
            <span className="tabular">질문 {questions.length}개</span>
            <span aria-hidden>·</span>
            <span className="tabular">약 {estimateMinutes(questions)}분</span>
          </p>
          <p className="text-md">
            질문을 소리로 들은 뒤 카메라 앞에서 바로 답해요. 질문마다 한 번 다시 답할 수 있어요.
            {followupMax ? ` 답에 따라 질문이 최대 ${followupMax}개 더 나올 수 있어요.` : null}
          </p>
          {info?.intro ? <p className="whitespace-pre-line text-md text-muted-foreground">{info.intro}</p> : null}
        </div>
        {recordable === false ? (
          <div className="border-t pt-6">
            <div role="status" data-testid="interview-unsupported" className="flex items-start gap-2.5 rounded-lg border bg-muted/50 px-3 py-2.5 text-sm">
              <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="grid min-w-0 gap-1">
                <p className="font-medium">이 브라우저는 화상 답변 녹화를 지원하지 않아요</p>
                <p className="text-muted-foreground">
                  Chrome·Safari·Edge 최신 버전으로 이 링크를 다시 열어 주세요. 카카오톡 같은 앱 안에서 열었다면 메뉴에서 다른 브라우저로 열기를 눌러 주세요. 아직 참여 전이라 같은 링크를 그대로 쓸 수 있어요.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <form
            className="grid gap-5 border-t pt-6"
            onSubmit={(e) => {
              e.preventDefault();
              void join();
            }}
          >
            <Field label="이름" htmlFor="interview-name">
              <Input id="interview-name" autoComplete="name" className="h-11 text-md" value={name} onChange={(e) => setName(e.target.value)} placeholder="홍길동" disabled={Boolean(joined)} data-testid="interview-name" />
            </Field>
            <div className="flex items-start gap-3">
              <Checkbox id="interview-consent" className="mt-1 size-5" checked={consent} onCheckedChange={(v) => setConsent(v === true)} disabled={Boolean(joined)} data-testid="interview-consent" />
              <div className="grid gap-1">
                <label htmlFor="interview-consent" className="cursor-pointer text-base leading-relaxed">
                  카메라·마이크 녹화와 받아쓰기, 요약에 동의해요
                </label>
                <p className="text-sm text-muted-foreground">
                  녹화는 스튜디오1216 담당자만 봐요.{" "}
                  <Link href={LEGAL_PATHS.voice} className="font-medium text-primary underline-offset-4 hover:underline">
                    음성·영상 동의
                  </Link>
                  {" · "}
                  <Link href={LEGAL_PATHS.privacy} className="font-medium text-primary underline-offset-4 hover:underline">
                    개인정보 처리 안내
                  </Link>
                </p>
              </div>
            </div>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <Button type="submit" size="lg" className="w-full" loading={joining} disabled={!consent || !name.trim()} data-testid="interview-join">
              {joined ? "카메라 다시 켜기" : "참여하기"}
            </Button>
          </form>
        )}
      </Shell>
    );
  }

  if (phase === "devices") {
    return (
      <Shell>
        <div className="grid gap-1">
          <h1 className="text-xl font-semibold">카메라와 소리를 확인해요</h1>
          <p className="text-md text-muted-foreground">얼굴이 화면 가운데 오면 답변을 시작해요.</p>
        </div>
        <video ref={videoRef} autoPlay muted playsInline className="aspect-video w-full -scale-x-100 rounded-xl bg-navy-950 object-cover" data-testid="interview-preview" />
        {joined?.tts === "browser" || followLabel ? (
          <ul className="grid gap-1.5 text-sm text-muted-foreground">
            {joined?.tts === "browser" ? (
              <li className="flex flex-wrap items-center gap-2">
                질문은 브라우저 기본 음성으로 읽어요 <Badge variant="warning">연결 필요</Badge>
              </li>
            ) : null}
            {followLabel ? (
              <li className="flex flex-wrap items-center gap-2">
                AI 꼬리질문 <Badge variant="warning">{followLabel}</Badge>
              </li>
            ) : null}
          </ul>
        ) : null}
        <Button size="lg" className="w-full" onClick={() => void begin()} data-testid="interview-start">
          답변 시작
        </Button>
      </Shell>
    );
  }

  const isLast = index === queue.length - 1 && !(joined?.followupEnabled && current?.kind === "script");
  return (
    <Shell>
      <div className="grid justify-items-center gap-3 text-center">
        <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="interview-progress">
          <span className="tabular">
            질문 {index + 1} / {queue.length}
          </span>
          {current?.kind === "followup" ? <Badge variant="neutral">꼬리질문</Badge> : null}
        </p>
        <h1 className="text-xl font-semibold" data-testid="interview-question">
          {current?.prompt}
        </h1>
      </div>
      {recordError ? (
        <div role="alert" data-testid="interview-record-error" className="flex items-start gap-2.5 rounded-lg border border-destructive/25 bg-destructive-soft px-3.5 py-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <div className="grid min-w-0 flex-1 gap-2">
            <p className="font-semibold text-destructive">녹화하지 못했어요</p>
            <p className="text-foreground">{recordError}</p>
            <Button variant="outline" size="sm" className="w-fit" disabled={busy} onClick={() => void retryRecording()} data-testid="interview-record-retry">
              다시 시도
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid justify-items-center gap-1.5">
          <div className="flex items-center justify-center gap-3">
            <VoiceBars stream={stream} />
            <span className="text-sm text-muted-foreground">녹화 중</span>
            <span className={cn("tabular text-2xl font-medium", left <= 10 && "text-warning")} aria-label={`남은 시간 ${left}초`} data-testid="interview-timer">
              {formatTimestamp(left * 1000)}
            </span>
          </div>
          {current ? (
            <p className="text-center text-sm text-muted-foreground [word-break:keep-all]" data-testid="interview-time-note">
              답변 시간 {formatAnswerLimit(current.limitSec)} · 시간이 끝나면 여기까지 녹화한 답을 저절로 보내요
            </p>
          ) : null}
        </div>
      )}
      <video ref={videoRef} autoPlay muted playsInline className="aspect-video w-full -scale-x-100 rounded-xl bg-navy-950 object-cover" />
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {followLabel ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          AI 꼬리질문 <Badge variant="warning">{followLabel}</Badge>
        </p>
      ) : null}
      <div className="flex w-full gap-2">
        <Button variant="outline" size="lg" className="flex-1" disabled={redos >= 1 || busy || Boolean(recordError) || uploadedKey === `${index}:1`} onClick={() => void redo()} data-testid="interview-redo">
          다시 답하기
        </Button>
        <Button size="lg" className="flex-1" loading={busy} disabled={Boolean(recordError)} onClick={() => void next()} data-testid="interview-next">
          {busy ? "보내는 중" : isLast ? "답변 마치기" : "다음 질문"}
        </Button>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="mx-auto w-full max-w-5xl px-4 py-5 sm:px-8">
        <Logo height={20} />
      </header>
      <main className="mx-auto grid w-full max-w-xl flex-1 content-start gap-6 px-4 pb-12 pt-4 sm:pt-10">{children}</main>
    </div>
  );
}
