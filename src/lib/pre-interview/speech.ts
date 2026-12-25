import "server-only";
import { toFile } from "openai";
import type { TranscriptionCreateParamsNonStreaming } from "openai/resources/audio/transcriptions";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { mapSttError } from "@/lib/stt/errors";
import { createSttClient, errorContext, sttSettingsFromConfig } from "@/lib/stt/providers/openai";

/**
 * 사전 인터뷰 '말로 답하기' — 출연자가 녹음한 짧은 답을 서버 받아쓰기(OpenAI 호환 STT)로 글로 바꾼다.
 *
 * 녹음은 저장하지 않는다: 요청 본문을 메모리에서 받아 받아쓰기 서버로 바로 넘기고, 디스크·Blob·녹음 목록(media_files)에
 * 쓰지 않는다. 응답이 끝나면 버퍼도 버려진다(출연자 화면의 '녹음 파일은 남지 않습니다'가 이 동작에 기대고 있다).
 * 받아쓰기 서버(OpenAI·Groq 등)의 보관 정책은 그 서비스 약관을 따른다.
 *
 * 서버 받아쓰기가 연결되지 않은 배포(데모·브라우저 Whisper 만 있음)에서는 쓰지 않는다 — 데모 전사로 답을 꾸며 내지 않기 위해.
 */

/** 한 번에 받는 녹음 크기 — Vercel 함수 본문 한도(4.5MB) 안. 화면은 3분에서 녹음을 멈춘다 */
export const SPEECH_MAX_BYTES = 4_000_000;
export const SPEECH_MAX_SECONDS = 180;

export function speechReady(): boolean {
  return getConfig().stt.openai.configured;
}

const MIME_EXT: Record<string, string> = {
  "audio/webm": "webm",
  "video/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "video/mp4": "mp4",
  "audio/x-m4a": "m4a",
  "audio/aac": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};

/** Content-Type → 받아쓰기 서버에 보낼 파일 이름·형식. 허용 목록 밖이면 null */
export function speechUpload(contentType: string | null | undefined): { fileName: string; type: string } | null {
  const base = (contentType ?? "").split(";")[0]!.trim().toLowerCase();
  const ext = MIME_EXT[base];
  return ext ? { fileName: `answer.${ext}`, type: base } : null;
}

/** 요청 본문을 maxBytes 까지 메모리로 읽는다(넘으면 413) */
export async function readSpeechBody(req: Request, maxBytes = SPEECH_MAX_BYTES): Promise<Buffer> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    await req.body?.cancel().catch(() => undefined);
    throw new AppError("SPEECH_TOO_LARGE", "녹음이 너무 길어요. 3분 안으로 나눠서 말해 주세요.", { status: 413 });
  }
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch {
      throw new AppError("BAD_BODY", "녹음을 끝까지 받지 못했어요. 다시 말해 주세요.", { status: 400 });
    }
    if (chunk.done) break;
    total += chunk.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new AppError("SPEECH_TOO_LARGE", "녹음이 너무 길어요. 3분 안으로 나눠서 말해 주세요.", { status: 413 });
    }
    chunks.push(chunk.value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)), total);
}

/** 녹음 버퍼 → 받아쓴 글. 녹음은 어디에도 쓰지 않는다 */
export async function transcribeSpeech(buffer: Buffer, contentType: string | null | undefined, signal?: AbortSignal): Promise<string> {
  if (!speechReady()) {
    throw new AppError("SPEECH_OFF", "지금은 말로 답하기를 쓸 수 없어요. 키보드의 마이크 버튼으로 말해도 돼요.", { status: 400 });
  }
  const upload = speechUpload(contentType);
  if (!upload) throw new AppError("SPEECH_FORMAT", "이 녹음 형식은 받아쓸 수 없어요. 글로 적어 주세요.", { status: 415 });
  if (buffer.byteLength < 200) throw new AppError("SPEECH_EMPTY", "녹음된 소리가 없어요. 다시 말해 주세요.", { status: 400 });
  const base = sttSettingsFromConfig();
  // 짧은 답 하나라 오래 기다리지 않는다(출연자가 화면 앞에서 기다린다)
  const s = { ...base, timeoutMs: Math.min(base.timeoutMs, 120_000) };
  const client = createSttClient(s);
  const params: Record<string, unknown> = {
    file: await toFile(buffer, upload.fileName, { type: upload.type }),
    model: s.model,
    response_format: "json",
  };
  const language = getConfig().stt.language;
  if (language && language !== "auto") params.language = language;
  try {
    const res = (await client.audio.transcriptions.create(params as unknown as TranscriptionCreateParamsNonStreaming, { signal })) as unknown as { text?: string };
    return (res.text ?? "").replace(/\s+/g, " ").trim();
  } catch (err) {
    throw mapSttError(err, errorContext(s));
  }
}
