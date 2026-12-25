/**
 * 업로드 허용 형식 (S12-F01). 클라이언트·서버 공용 — 서버는 업로드 후 ffprobe 로 최종 검증한다.
 *
 * 보안: 형식은 **확장자만으로** 판단한다. 브라우저·클라이언트가 보낸 MIME(`file.type`)은 위조할 수 있으므로
 * 알 수 없는 확장자를 음성·영상으로 올려 주지 않고(재생 목록 `.m3u8` 등), 응답 Content-Type 에도 쓰지 않는다.
 */

export const AUDIO_EXTS = ["mp3", "m4a", "aac", "wav", "flac", "ogg", "oga", "opus", "weba", "wma", "amr", "aiff", "aif"] as const;
export const VIDEO_EXTS = ["mp4", "m4v", "mov", "mkv", "webm", "avi", "wmv", "mpeg", "mpg", "3gp", "ts", "mts"] as const;

export type MediaExt = (typeof AUDIO_EXTS)[number] | (typeof VIDEO_EXTS)[number];

const AUDIO_SET = new Set<string>(AUDIO_EXTS);
const VIDEO_SET = new Set<string>(VIDEO_EXTS);

/**
 * 확장자 → 서버가 내보내는 Content-Type (고정 표). 저장된 원본을 돌려줄 때 클라이언트가 보낸 MIME 대신 쓴다.
 * 모든 허용 확장자가 빠짐없이 들어 있어야 한다(타입으로 강제).
 */
const MIME_BY_EXT: Record<MediaExt, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  wav: "audio/wav",
  flac: "audio/flac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  weba: "audio/webm",
  wma: "audio/x-ms-wma",
  amr: "audio/amr",
  aiff: "audio/aiff",
  aif: "audio/aiff",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  webm: "video/webm",
  avi: "video/x-msvideo",
  wmv: "video/x-ms-wmv",
  mpeg: "video/mpeg",
  mpg: "video/mpeg",
  "3gp": "video/3gpp",
  ts: "video/mp2t",
  mts: "video/mp2t",
};

export function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i + 1).toLowerCase() : "";
}

export function isMediaExt(ext: string | null | undefined): ext is MediaExt {
  return typeof ext === "string" && Object.hasOwn(MIME_BY_EXT, ext.toLowerCase());
}

/** 허용 확장자면 그 형식의 MIME, 아니면 application/octet-stream (클라이언트 MIME 은 보지 않는다) */
export function mediaMimeForExt(ext: string | null | undefined): string {
  const e = (ext ?? "").toLowerCase();
  return isMediaExt(e) ? MIME_BY_EXT[e] : "application/octet-stream";
}

/** 파일 이름(확장자)으로만 판단한다 — MIME 으로 알 수 없는 확장자를 음성·영상으로 올리지 않는다 */
export function guessKind(name: string): "audio" | "video" | "unknown" {
  const ext = extOf(name);
  if (VIDEO_SET.has(ext)) return "video";
  if (AUDIO_SET.has(ext)) return "audio";
  return "unknown";
}

export const ACCEPT_ATTR: Record<string, string[]> = {
  "audio/*": AUDIO_EXTS.map((e) => `.${e}`),
  "video/*": VIDEO_EXTS.map((e) => `.${e}`),
};

export const SUPPORTED_LABEL = "음성(MP3·M4A·WAV·FLAC·OGG 등), 영상(MP4·MOV·MKV·WEBM·AVI 등)";

export interface ValidationFailure {
  code: "UNSUPPORTED_TYPE" | "TOO_LARGE" | "EMPTY_FILE" | "BAD_NAME";
  message: string;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const v = bytes / 1024 ** i;
  return `${v >= 10 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function validateUpload(file: { name: string; size: number; type?: string | null }, maxBytes: number): ValidationFailure | null {
  const name = file.name?.trim() ?? "";
  if (!name || name.length > 255) return { code: "BAD_NAME", message: "파일 이름이 비어 있거나 너무 길어요(255자 이하)." };
  if (file.size <= 0) return { code: "EMPTY_FILE", message: "빈 파일이에요(0바이트). 녹음이 제대로 저장됐는지 확인해 주세요." };
  if (file.size > maxBytes) {
    return { code: "TOO_LARGE", message: `파일 크기(${formatBytes(file.size)})가 올리기 한도(${formatBytes(maxBytes)})를 넘었어요.` };
  }
  // file.type(MIME)은 판단에 쓰지 않는다 — 확장자가 허용 목록에 있어야 한다
  const kind = guessKind(name);
  if (kind === "unknown") {
    const ext = extOf(name);
    return {
      code: "UNSUPPORTED_TYPE",
      message: `지원하지 않는 파일 형식이에요${ext ? ` (.${ext})` : ""}. 올릴 수 있는 형식: ${SUPPORTED_LABEL}`,
    };
  }
  return null;
}
