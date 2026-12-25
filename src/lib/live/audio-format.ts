/**
 * 바로 녹음 형식 (순수 함수 — 브라우저 API 를 직접 부르지 않는다).
 *
 * 녹음 탭의 바로 녹음은 소리만 녹음한다. 브라우저마다 녹음할 수 있는 형식이 달라
 * 후보를 차례로 물어 처음 되는 형식을 쓰고, 실제 녹음 형식(MediaRecorder.mimeType)으로 확장자를 정한다.
 * 확장자는 올리기 허용 목록(src/lib/media/formats.ts AUDIO_EXTS)에 있는 것만 쓴다.
 *  - Chrome·Edge: audio/webm(Opus) → .weba
 *  - Safari: audio/mp4(AAC) → .m4a
 *  - Firefox: audio/ogg(Opus) → .ogg
 */
export const LIVE_AUDIO_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/ogg;codecs=opus",
] as const;

export type LiveAudioExt = "weba" | "m4a" | "ogg";

/** 음성 64kbps — 1시간에 약 29MB. 받아쓰기(16kHz)에는 충분하고 오래 녹음해도 가볍다 */
export const LIVE_AUDIO_BITS_PER_SECOND = 64_000;

/** 녹음 조각 간격 — 이만큼마다 이 브라우저 저장소에 조각을 적어 둔다(탭이 닫혀도 그 앞까지는 남는다) */
export const LIVE_CHUNK_MS = 2_000;

/** MIME → 확장자. 소리만 녹음하는 형식이 아니면(영상 포함 등) 허용 목록 밖으로 보고 null */
export function liveAudioExt(mime: string | null | undefined): LiveAudioExt | null {
  const base = (mime ?? "").split(";")[0]!.trim().toLowerCase();
  if (base === "audio/webm") return "weba";
  if (base === "audio/mp4" || base === "audio/aac" || base === "audio/x-m4a") return "m4a";
  if (base === "audio/ogg") return "ogg";
  return null;
}

/** 녹음 파일의 기본 MIME (Blob type) */
export function liveAudioMime(ext: LiveAudioExt): string {
  return ext === "weba" ? "audio/webm" : ext === "m4a" ? "audio/mp4" : "audio/ogg";
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * '바로 녹음 2026-12-13 14-05.weba' — 목록에서 날짜·시각으로 구분된다(파일 이름에 콜론을 쓰지 않는다).
 * 마이크가 끊겨 새 파일로 이어서 녹음하면 두 번째 파일부터 ' 이어서 2' 처럼 몇 번째인지 붙인다.
 */
export function liveFileName(startedAt: number, ext: LiveAudioExt, part = 1): string {
  const d = new Date(startedAt);
  const suffix = part > 1 ? ` 이어서 ${Math.floor(part)}` : "";
  return `바로 녹음 ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}${suffix}.${ext}`;
}
