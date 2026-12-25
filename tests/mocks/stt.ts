import type http from "node:http";
import { mockState, sendJson, type MockRequest } from "./shared";

/**
 * OpenAI 호환 STT 목 — POST /stt/v1/audio/transcriptions (multipart/form-data).
 *
 * 모드: POST /__mock/state {service:"stt", mode, delayMs?, failTimes?}
 *   ok(기본)        verbose_json(또는 요청한 형식) — 업로드 크기(48kbps)로 길이를 추정해 4초 간격 한국어 문장
 *   auth_error      401 (메시지에 받은 키를 그대로 넣어 앱의 키 가리기를 검증)
 *   rate_limit      429 + Retry-After: 1   (failTimes 만큼만 실패 후 정상 응답, 없으면 계속 실패)
 *   server_error    503                    (failTimes 지원)
 *   empty           빈 결과 (음성 없음)
 *   diarized        diarized_json (화자 A/B)
 *   text_only       {text} 만 (시간 정보 없음)
 *   bad_request     400 (제공자 메시지 포함)
 *   reject_verbose  verbose_json 요청은 400, json 은 정상 (형식 자동 낮춤 검증)
 *   delayMs         응답 전 대기(취소 검증) — 클라이언트가 끊으면 응답하지 않는다
 *   failAfter       처음 N 번만 정상 응답하고 그 뒤로는 503 (구간 결과 재사용·이어하기 검증)
 *
 * 받은 필드 기록: GET /stt/__requests → { requests: [{model, language, prompt, response_format, ...}] }
 */

interface Part {
  name: string;
  filename: string | null;
  contentType: string | null;
  data: Buffer;
}

export function parseMultipart(body: Buffer, contentType: string | undefined): Part[] {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType ?? "");
  if (!m) return [];
  const boundary = Buffer.from(`--${m[1] ?? m[2]}`);
  const parts: Part[] = [];
  let pos = body.indexOf(boundary);
  while (pos >= 0) {
    const start = pos + boundary.length;
    if (body.subarray(start, start + 2).toString() === "--") break;
    const next = body.indexOf(boundary, start);
    if (next < 0) break;
    // \r\n headers \r\n\r\n data \r\n
    const chunk = body.subarray(start + 2, next - 2);
    const sep = chunk.indexOf("\r\n\r\n");
    if (sep >= 0) {
      const head = chunk.subarray(0, sep).toString("utf8");
      const data = chunk.subarray(sep + 4);
      const name = /name="([^"]*)"/i.exec(head)?.[1] ?? "";
      const filename = /filename="([^"]*)"/i.exec(head)?.[1] ?? null;
      const ct = /content-type:\s*([^\r\n]+)/i.exec(head)?.[1]?.trim() ?? null;
      parts.push({ name, filename, contentType: ct, data });
    }
    pos = next;
  }
  return parts;
}

const LINES = [
  "안녕하세요, 오늘 인터뷰를 시작하겠습니다.",
  "먼저 지금 하고 계신 일을 간단히 소개해 주시겠어요?",
  "저는 지역 공방들과 함께 온라인 판매 플랫폼을 운영하고 있습니다.",
  "처음에는 판로가 없어 문을 닫는 공방이 많았습니다.",
  "그래서 공방의 이야기를 함께 소개하는 방식을 택했어요.",
  "가장 어려웠던 점은 함께 일할 사람을 찾는 것이었습니다.",
  "지금은 입점 공방이 백 곳이 넘습니다.",
  "내년에는 해외 판매도 준비하고 있습니다.",
];

function recordStore(): Array<Record<string, unknown>> {
  const s = (mockState["stt:requests"] ??= { items: [] }) as { items: Array<Record<string, unknown>> };
  s.items ??= [];
  return s.items;
}

function wait(ms: number, res: http.ServerResponse): Promise<boolean> {
  return new Promise((resolve) => {
    if (ms <= 0) return resolve(true);
    let done = false;
    const t = setTimeout(() => {
      done = true;
      resolve(true);
    }, ms);
    res.on("close", () => {
      if (!done) {
        clearTimeout(t);
        resolve(false);
      }
    });
  });
}

function segmentsFor(durationSec: number, startLine = 0) {
  const step = 4;
  const n = Math.max(1, Math.ceil(durationSec / step));
  return Array.from({ length: n }, (_, i) => {
    const start = Math.round(i * step * 100) / 100;
    const end = Math.round(Math.min(durationSec, (i + 1) * step - 0.2) * 100) / 100;
    return {
      id: i,
      seek: Math.round(start * 100),
      start,
      end: Math.max(start + 0.1, end),
      text: ` ${LINES[(startLine + i) % LINES.length]}`,
      tokens: [50364, 1000 + i],
      temperature: 0,
      avg_logprob: -0.21,
      compression_ratio: 1.3,
      no_speech_prob: 0.01,
    };
  });
}

export async function handleStt(req: MockRequest, res: http.ServerResponse): Promise<void> {
  if (req.path === "/__requests") {
    return sendJson(res, 200, { requests: recordStore() });
  }
  if (req.method === "GET" && req.path === "/v1/models") {
    return sendJson(res, 200, { object: "list", data: [{ id: "whisper-1", object: "model", owned_by: "mock" }] });
  }
  if (req.method !== "POST" || req.path !== "/v1/audio/transcriptions") {
    return sendJson(res, 404, { error: { message: `Unknown STT mock route ${req.method} ${req.path}`, type: "invalid_request_error" } });
  }

  const state = (mockState.stt ?? {}) as { mode?: string; delayMs?: number; failTimes?: number; failAfter?: number };
  const mode = state.mode ?? "ok";
  const parts = parseMultipart(req.body, req.headers["content-type"]);
  const field = (n: string) => parts.find((p) => p.name === n && p.filename === null)?.data.toString("utf8") ?? null;
  const file = parts.find((p) => p.filename !== null);
  const fmt = field("response_format") ?? "json";
  const auth = String(req.headers.authorization ?? "");
  const record = {
    at: Date.now(),
    mode,
    model: field("model"),
    language: field("language"),
    prompt: field("prompt"),
    response_format: fmt,
    timestamp_granularities: parts.filter((p) => p.name.startsWith("timestamp_granularities")).map((p) => p.data.toString("utf8")),
    chunking_strategy: field("chunking_strategy"),
    fileName: file?.filename ?? null,
    fileType: file?.contentType ?? null,
    fileBytes: file?.data.length ?? 0,
    hasAuth: auth.startsWith("Bearer "),
  };
  recordStore().push(record);

  if (state.delayMs) {
    const alive = await wait(Number(state.delayMs), res);
    if (!alive) return; // 클라이언트가 취소함
  }

  const failing = (m: string) => {
    if (mode !== m) return false;
    if (typeof state.failTimes === "number") {
      if (state.failTimes <= 0) return false;
      state.failTimes -= 1;
    }
    return true;
  };

  if (typeof state.failAfter === "number") {
    if (state.failAfter <= 0) return sendJson(res, 503, { error: { message: "Service temporarily unavailable", type: "server_error" } });
    state.failAfter -= 1;
  }
  if (mode === "auth_error") {
    const key = auth.replace(/^Bearer\s+/, "");
    return sendJson(res, 401, { error: { message: `Incorrect API key provided: ${key}. You can find your API key at https://platform.example.com.`, type: "invalid_request_error", code: "invalid_api_key" } });
  }
  if (failing("rate_limit")) {
    return sendJson(res, 429, { error: { message: "Rate limit reached for requests", type: "requests", code: "rate_limit_exceeded" } }, { "retry-after": "1" });
  }
  if (failing("server_error")) {
    return sendJson(res, 503, { error: { message: "The server is overloaded", type: "server_error" } });
  }
  if (mode === "bad_request") {
    return sendJson(res, 400, { error: { message: "Invalid file format. Supported formats: ['flac', 'mp3', 'wav']", type: "invalid_request_error", param: "file" } });
  }
  if (mode === "reject_verbose" && fmt === "verbose_json") {
    return sendJson(res, 400, { error: { message: "response_format 'verbose_json' is not compatible with model 'gpt-4o-transcribe'. Use 'json' or 'text' instead.", type: "invalid_request_error", param: "response_format" } });
  }
  if (!file || file.data.length === 0) {
    return sendJson(res, 400, { error: { message: "file is required", type: "invalid_request_error", param: "file" } });
  }

  // 16kHz mono 48kbps MP3 → 길이 추정
  const durationSec = Math.max(1, Math.round(((file.data.length * 8) / 48_000) * 100) / 100);
  const language = record.language ?? "korean";

  if (mode === "empty") {
    return sendJson(res, 200, { task: "transcribe", language, duration: durationSec, text: "", segments: [] });
  }
  const segs = segmentsFor(durationSec);
  const text = segs.map((s) => s.text.trim()).join(" ");
  if (mode === "diarized" || fmt === "diarized_json") {
    return sendJson(res, 200, {
      task: "transcribe",
      duration: durationSec,
      text,
      segments: segs.map((s, i) => ({ id: `seg_${i}`, type: "transcript.text.segment", start: s.start, end: s.end, speaker: i % 2 === 0 ? "A" : "B", text: s.text })),
    });
  }
  if (mode === "text_only" || fmt === "json") {
    return sendJson(res, 200, { text });
  }
  if (fmt === "text") {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end(text);
    return;
  }
  return sendJson(res, 200, { task: "transcribe", language, duration: durationSec, text, segments: segs });
}
