/**
 * 화상 답변 녹화 형식 — 인터뷰이 브라우저(MediaRecorder)와 서버가 함께 쓴다(순수 함수만, 브라우저 API 를 직접 부르지 않는다).
 *
 * 브라우저마다 녹화할 수 있는 형식이 다르다. Chrome·Edge·Firefox 는 WebM 을, iOS 18.4 미만 Safari 는 MP4 만 녹화한다.
 * 후보를 순서대로 물어 처음 되는 형식으로 녹화하고, 실제 녹화 형식(MediaRecorder.mimeType)에서 확장자를 정한다.
 * 서버는 확장자 허용 목록(webm·mp4)만 받는다 — 저장 경로·원본 이름·재생 Content-Type·받아쓰기 파일 이름이 이 확장자를 따른다.
 */

/**
 * 녹화 후보 — 앞에서부터 고른다.
 * 오디오 코덱이 빠진 후보('video/mp4;codecs=avc1' 등)는 소리 없이 녹화하는 브라우저가 있어 넣지 않는다 —
 * 매개변수 없는 'video/mp4' 는 브라우저 기본(영상+소리)으로 녹화한다.
 */
export const RECORDING_MIME_CANDIDATES = [
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4",
] as const;

/**
 * 녹화 비트레이트 상한 — 브라우저 기본값에 맡기면 기기마다 크기가 크게 달라진다(기본값이 높은 기기는 10분 답이 수백 MB).
 * 크면 휴대폰에서 올리는 시간이 길어지고 서버 준비(임시 폴더로 받아 분석)도 무거워진다. 얼굴·목소리 답변에는 이 정도면 충분하다.
 * 브라우저는 이 값을 목표치로 쓰고, 모르는 브라우저는 무시한다. 10분 답이 약 120MB.
 */
export const ANSWER_VIDEO_BITS_PER_SECOND = 1_500_000;
export const ANSWER_AUDIO_BITS_PER_SECOND = 96_000;

/** 서버가 받는 답변 녹화 확장자 */
export const ANSWER_FORMATS = ["webm", "mp4"] as const;
export type AnswerFormat = (typeof ANSWER_FORMATS)[number];

const MIME_BY_FORMAT: Record<AnswerFormat, string> = { webm: "video/webm", mp4: "video/mp4" };

export function isAnswerFormat(value: unknown): value is AnswerFormat {
  return typeof value === "string" && (ANSWER_FORMATS as readonly string[]).includes(value);
}

/** 형식의 기본 MIME (매개변수 없이) */
export function mimeForAnswerFormat(format: AnswerFormat): string {
  return MIME_BY_FORMAT[format];
}

/** MIME("video/mp4;codecs=…" 등) → 답변 확장자. 허용 목록 밖이면 null */
export function answerFormatForMime(mime: string | null | undefined): AnswerFormat | null {
  const base = (mime ?? "").split(";")[0]!.trim().toLowerCase();
  if (base === "video/webm" || base === "audio/webm") return "webm";
  if (base === "video/mp4" || base === "audio/mp4") return "mp4";
  return null;
}

type IsTypeSupported = ((type: string) => boolean) | null | undefined;

/** 이 브라우저가 녹화할 수 있다고 답한 후보들(순서 유지). isTypeSupported 가 없으면 빈 목록 */
export function supportedRecordingMimes(isTypeSupported: IsTypeSupported, candidates: readonly string[] = RECORDING_MIME_CANDIDATES): string[] {
  if (typeof isTypeSupported !== "function") return [];
  return candidates.filter((type) => {
    try {
      return isTypeSupported(type) === true;
    } catch {
      return false;
    }
  });
}

/** 처음 되는 녹화 후보. 하나도 없으면 null */
export function pickRecordingMime(isTypeSupported: IsTypeSupported, candidates: readonly string[] = RECORDING_MIME_CANDIDATES): string | null {
  return supportedRecordingMimes(isTypeSupported, candidates)[0] ?? null;
}

/** 녹화 도구가 없거나 녹화 형식을 만들지 못할 때 */
export class RecordingUnsupportedError extends Error {
  constructor(readonly reason: unknown = null) {
    super("RECORDING_UNSUPPORTED");
    this.name = "RecordingUnsupportedError";
  }
}

export type OpenRecorderOptions<R> = {
  /** 만든 녹화기를 시작한다 — 예외면 그 녹화기를 정리하고 다음 후보로 넘어간다 */
  start?: (recorder: R) => void;
  /** 시작한 녹화기가 알려 준 실제 형식 — 비어 있지 않은데 허용 목록(webm·mp4) 밖이면 다음 후보로 넘어간다 */
  actualMime?: (recorder: R) => string | null | undefined;
  /** 시작하지 못했거나 버리는 녹화기를 정리한다 */
  discard?: (recorder: R) => void;
  /** 앞서 실패한 후보 — 다른 후보가 남아 있으면 건너뛴다(모두 실패했던 후보뿐이면 처음부터 다시 묻는다) */
  skip?: ReadonlySet<string>;
  candidates?: readonly string[];
  /** 실제 형식을 받을지 — 기본은 답변 형식(webm·mp4). 녹음 탭 바로 녹음은 소리 형식(weba·m4a·ogg)을 받는다 */
  accept?: (mime: string) => boolean;
};

/**
 * 지원 후보를 순서대로 만들어(필요하면 시작까지) 보고 처음 되는 녹화기를 돌려준다.
 * isTypeSupported 가 '된다'고 답해도 생성자나 start() 가 거절하거나, 허용 목록 밖 형식으로 녹화하는 브라우저가 있어
 * 그런 후보는 정리하고 다음 후보로 넘긴다. failed 에는 이번에 넘긴 후보가 담긴다(다음 시도에서 skip 으로 넘긴다).
 * 모두 실패하면 RecordingUnsupportedError.
 */
export function openRecorder<R>(
  isTypeSupported: IsTypeSupported,
  construct: (mimeType: string) => R,
  options: OpenRecorderOptions<R> = {},
): { recorder: R; mime: string; failed: string[] } {
  const supported = supportedRecordingMimes(isTypeSupported, options.candidates);
  const fresh = options.skip ? supported.filter((mime) => !options.skip!.has(mime)) : supported;
  const order = fresh.length ? fresh : supported;
  const failed: string[] = [];
  let lastError: unknown = null;
  for (const mime of order) {
    let recorder: R | undefined;
    try {
      recorder = construct(mime);
      options.start?.(recorder);
      const actual = (options.actualMime?.(recorder) ?? "").trim();
      const accepts = options.accept ?? ((m: string) => answerFormatForMime(m) !== null);
      if (actual && !accepts(actual)) throw new RecordingUnsupportedError(actual);
      return { recorder, mime, failed };
    } catch (err) {
      lastError = err;
      failed.push(mime);
      if (recorder !== undefined) {
        try {
          options.discard?.(recorder);
        } catch {
          /* 이미 멈춘 녹화기 */
        }
      }
    }
  }
  throw new RecordingUnsupportedError(lastError);
}

/**
 * 실제 녹화 형식 — 녹화기가 알려 준 mimeType 이 기준이고, 비어 있으면 고른 후보로 정한다.
 * 허용 목록 밖 형식이면 null(서버가 받지 않는다).
 */
export function recordedAnswerFormat(recorderMime: string | null | undefined, picked: string | null | undefined): { mime: string; format: AnswerFormat } | null {
  const actual = (recorderMime ?? "").trim();
  const mime = actual || (picked ?? "").trim();
  const format = answerFormatForMime(mime);
  return format ? { mime, format } : null;
}
