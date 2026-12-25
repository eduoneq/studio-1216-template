import "server-only";
import fs from "node:fs";
import { getConfig } from "@/lib/server/config";
import { localFile, sanitizeExt } from "@/lib/server/storage";
import { requireMedia } from "@/lib/media/repo";
import { mediaMimeForExt } from "@/lib/media/formats";
import type { SttProviderId } from "@/lib/types";

/** 꼬리질문은 실제 STT 키와 Anthropic 키가 있을 때만 켠다. */
export function followupReady(): boolean {
  const cfg = getConfig();
  return Boolean(cfg.stt.openai.configured && cfg.stt.openai.apiKey && cfg.llm.provider === "anthropic" && cfg.llm.anthropic.apiKey);
}

/** OpenAI TTS. 없으면 브라우저 speechSynthesis. */
export function ttsReady(): boolean {
  return Boolean(ttsAuth());
}

function ttsAuth(): { key: string; base: string } | null {
  const cfg = getConfig();
  const key = process.env.TTS_API_KEY?.trim() || (cfg.stt.openai.baseUrl.includes("openai.com") ? cfg.stt.openai.apiKey : null) || process.env.OPENAI_API_KEY?.trim() || null;
  if (!key) return null;
  const base = (process.env.TTS_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, "");
  return { key, base };
}

/**
 * 화상 답변 녹화를 서버가 바로 받아쓸 방법.
 * - 서버 받아쓰기(STT)가 있으면 그걸로.
 * - 데모 전사는 관리자가 기본 방법을 데모로 정한 배포(시연·테스트용)에서만 쓴다. 실제 답변이 예시 문장으로 바뀌지 않게.
 * - 그 밖에는 서버가 받아쓰지 않고, 담당자가 화상 답변 화면을 열면 브라우저 Whisper 가 이어서 받아쓴다
 *   (components/interview/use-answer-transcription.ts).
 */
export function autoSttProvider(): SttProviderId | null {
  const cfg = getConfig();
  if (cfg.stt.openai.configured && cfg.stt.openai.apiKey) return "openai";
  if (cfg.stt.defaultProvider === "demo" && cfg.stt.demoEnabled) return "demo";
  return null;
}

export async function speakMp3(text: string): Promise<Buffer | null> {
  const auth = ttsAuth();
  if (!auth) return null;
  const res = await fetch(`${auth.base}/audio/speech`, {
    method: "POST",
    headers: { authorization: `Bearer ${auth.key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.TTS_MODEL?.trim() || "tts-1", voice: process.env.TTS_VOICE?.trim() || "nova", input: text.slice(0, 500), response_format: "mp3" }),
  });
  if (!res.ok) return null;
  return Buffer.from(await res.arrayBuffer());
}

/** 답변 녹화 원본을 OpenAI 호환 STT 에 보낼 때의 파일 이름·형식 — 서버는 확장자로 형식을 판단하므로 저장된 확장자(webm·mp4)를 따른다 */
export function clipUpload(ext: string): { fileName: string; type: string } {
  const safe = sanitizeExt(ext || "webm");
  return { fileName: `answer.${safe}`, type: mediaMimeForExt(safe) };
}

async function transcribeClip(abs: string, ext: string): Promise<string> {
  const cfg = getConfig();
  const key = cfg.stt.openai.apiKey;
  if (!key) return "";
  const body = new FormData();
  body.set("model", cfg.stt.openai.model || "whisper-1");
  body.set("language", "ko");
  body.set("response_format", "json");
  const clip = clipUpload(ext);
  body.set("file", new Blob([fs.readFileSync(abs)], { type: clip.type }), clip.fileName);
  const res = await fetch(`${cfg.stt.openai.baseUrl}/audio/transcriptions`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body,
  });
  if (!res.ok) return "";
  const json = (await res.json()) as { text?: string };
  return (json.text ?? "").trim();
}

export async function makeFollowup(question: string, mediaId: string): Promise<string | null> {
  if (!followupReady()) return null;
  const media = requireMedia(mediaId);
  if (!media.storagePath) return null;
  const abs = await localFile(media.storagePath);
  const heard = await transcribeClip(abs, media.ext);
  if (heard.length < 2) return null;
  const cfg = getConfig();
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": cfg.llm.anthropic.apiKey!,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: cfg.llm.anthropic.model,
      max_tokens: 120,
      messages: [
        {
          role: "user",
          content: `인터뷰 질문: ${question}\n답변: ${heard.slice(0, 800)}\n답변을 한 문장으로 더 깊게 묻는 한국어 꼬리질문만 출력하세요.`,
        },
      ],
    }),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { content?: Array<{ text?: string }> };
  const text = json.content?.map((b) => b.text ?? "").join("").trim();
  return text ? text.slice(0, 300) : null;
}
