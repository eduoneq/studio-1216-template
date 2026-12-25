import "server-only";
import fsp from "node:fs/promises";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";

/**
 * Higgsfield 플랫폼 API 클라이언트 (fetch 기반, 테스트에서 fetch 주입 가능).
 *
 *   POST {base}/<endpoint-id>              → { status:'queued', request_id, status_url, cancel_url }
 *   GET  {base}/requests/{id}/status       → { status, images:[{url}], video:{url}, error, expires_at }
 *   POST {base}/requests/{id}/cancel       → 202 (대기 중일 때만)
 *   POST {base}/estimate/<endpoint-id>     → { usd: "0.094" }
 *   POST {base}/files/generate-upload-url  → { public_url, upload_url, upload_headers } → PUT 바이트
 *
 * 인증: "Authorization: Key <KEY_ID>:<KEY_SECRET>" — 서버에서만 사용하고 로그·오류 상세·브라우저로 내보내지 않는다.
 * 결과 파일(CDN)과 업로드 URL 에는 인증 헤더를 보내지 않는다.
 */

export type HfRequestStatus = "queued" | "in_progress" | "completed" | "failed" | "nsfw" | "canceled";

const TERMINAL: ReadonlySet<HfRequestStatus> = new Set(["completed", "failed", "nsfw", "canceled"]);

export function isTerminalStatus(s: HfRequestStatus): boolean {
  return TERMINAL.has(s);
}

export interface HfSubmitResult {
  requestId: string;
  status: HfRequestStatus;
  statusUrl: string | null;
  cancelUrl: string | null;
}

export interface HfStatusResult {
  requestId: string;
  status: HfRequestStatus;
  imageUrls: string[];
  videoUrl: string | null;
  error: string | null;
  expiresAt: string | null;
}

export interface HiggsfieldClientOptions {
  baseUrl: string;
  keyId: string;
  keySecret: string;
  /** "Hf-Expires-After" 헤더(초) — 생성 요청에만 붙인다 */
  expiresAfterSec?: number;
  fetch?: typeof fetch;
  /** API 호출 1회 제한 시간 */
  requestTimeoutMs?: number;
}

export interface PollOptions {
  signal?: AbortSignal;
  /** 앱 제한 시간 (이미지 5분 · 영상 15분) */
  timeoutMs: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  backoffFactor?: number;
  /** 지터(기본 지연의 비율, 0..1) */
  jitterRatio?: number;
  /** 상태 조회가 연속으로 이만큼 실패하면 마지막 오류를 던진다 (재시도 가능 오류만 견딘다) */
  maxConsecutiveErrors?: number;
  onStatus?: (status: HfStatusResult, info: { polls: number; elapsedMs: number }) => void;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
  random?: () => number;
}

export interface DownloadResult {
  /** 내려받은 임시 파일 (호출자가 최종 경로로 옮긴다) */
  tmpPath: string;
  bytes: number;
  mime: string;
  ext: string;
  kind: "image" | "video";
}

export const MAX_OUTPUT_BYTES = 200 * 1024 * 1024;

// ───────────────────────── 오류 ─────────────────────────

export const HF_MESSAGES = {
  HF_NOT_CONFIGURED: "Higgsfield 연결이 필요해요. 설정 화면에서 연결 방법을 볼 수 있어요.",
  HF_AUTH: "Higgsfield 인증에 실패했어요. 설정 화면에서 연결 정보를 확인해 주세요.",
  HF_KEY_DISABLED: "Higgsfield 연결 키가 비활성화되었거나 만료됐어요. Higgsfield에서 키 상태를 확인하고 새 키로 바꿔 주세요.",
  HF_BALANCE: "Higgsfield 크레딧(잔액)이 부족해요. Higgsfield에서 충전한 뒤 다시 시도해 주세요.",
  HF_MODEL_UNAVAILABLE: "이 계정에서는 쓸 수 없는 모델이에요. 다른 모델을 골라 주세요.",
  HF_VALIDATION: "Higgsfield가 요청 값을 받지 않았어요. 프롬프트와 옵션을 확인해 주세요.",
  HF_MODEL_BLOCKED: "모델이 잠시 막혀 있어요. 조금 뒤 자동으로 다시 시도해요.",
  HF_QUEUE_FULL: "Higgsfield 대기열이 가득 찼어요. 조금 뒤 같은 요청으로 자동으로 다시 시도해요.",
  HF_UNAVAILABLE: "Higgsfield에 잠시 문제가 있어요. 조금 뒤 다시 시도해요.",
  HF_NSFW: "콘텐츠 정책에 걸려 만들지 못했어요(과금되지 않음). 프롬프트를 바꿔 다시 시도해 주세요.",
  HF_FAILED: "이미지를 만들지 못했어요(과금되지 않음). 조금 뒤 다시 시도하거나 프롬프트를 바꿔 보세요.",
  HF_CANCELED: "Higgsfield에서 요청이 취소됐어요.",
  HF_TIMEOUT: "제한 시간 안에 생성이 끝나지 않았어요.",
  HF_STILL_PROCESSING: "Higgsfield에서 아직 생성 중이에요. 다시 보내지 않고 같은 요청의 결과를 계속 확인해요.",
  HF_REQUEST_NOT_FOUND: "Higgsfield에서 요청을 찾을 수 없어요. 만료됐거나 지워졌을 수 있어요.",
  HF_BAD_RESPONSE: "Higgsfield 응답을 읽을 수 없어요.",
  HF_UPLOAD_FAILED: "원본 이미지를 Higgsfield에 올리지 못했어요.",
  HF_DOWNLOAD_FAILED: "결과 파일을 받지 못했어요. 조금 뒤 다시 시도해요.",
  HF_OUTPUT_EXPIRED: "결과 파일의 보존 기간이 지나 받을 수 없어요.",
  HF_OUTPUT_INVALID: "결과 파일이 올바른 이미지·영상이 아니에요.",
  HF_OUTPUT_TOO_LARGE: "결과 파일이 너무 커요(최대 200MB).",
} as const;

export type HfErrorCode = keyof typeof HF_MESSAGES;

export function hfError(code: HfErrorCode, opts: { status?: number; detail?: string | null; retryable?: boolean; retryAfterMs?: number | null; message?: string; cause?: unknown } = {}): AppError {
  return new AppError(code, opts.message ?? HF_MESSAGES[code], {
    status: opts.status ?? DEFAULT_STATUS[code],
    detail: opts.detail ?? null,
    retryable: opts.retryable ?? RETRYABLE.has(code),
    retryAfterMs: opts.retryAfterMs ?? null,
    cause: opts.cause,
  });
}

const DEFAULT_STATUS: Record<HfErrorCode, number> = {
  HF_NOT_CONFIGURED: 409,
  HF_AUTH: 502,
  HF_KEY_DISABLED: 502,
  HF_BALANCE: 402,
  HF_MODEL_UNAVAILABLE: 400,
  HF_VALIDATION: 400,
  HF_MODEL_BLOCKED: 503,
  HF_QUEUE_FULL: 429,
  HF_UNAVAILABLE: 503,
  HF_NSFW: 422,
  HF_FAILED: 502,
  HF_CANCELED: 409,
  HF_TIMEOUT: 504,
  HF_STILL_PROCESSING: 504,
  HF_REQUEST_NOT_FOUND: 404,
  HF_BAD_RESPONSE: 502,
  HF_UPLOAD_FAILED: 502,
  HF_DOWNLOAD_FAILED: 502,
  HF_OUTPUT_EXPIRED: 410,
  HF_OUTPUT_INVALID: 502,
  HF_OUTPUT_TOO_LARGE: 502,
};

const RETRYABLE: ReadonlySet<HfErrorCode> = new Set(["HF_MODEL_BLOCKED", "HF_QUEUE_FULL", "HF_UNAVAILABLE", "HF_DOWNLOAD_FAILED", "HF_STILL_PROCESSING"]);

/** 422 가 Hf-Expires-After(HIGGSFIELD_EXPIRES_AFTER_SEC) 때문일 때 — 프롬프트가 아니라 서버 설정 문제다 */
export const HF_EXPIRES_CONFIG_MESSAGE =
  "결과 보존 기간 설정이 Higgsfield 허용 범위(3600초 ~ 계정 보존 기간, 기본 7일)를 벗어났어요. 설정 화면에서 서버 설정을 확인해 주세요.";

/**
 * 403 의 두 가지 뜻 (Higgsfield 문서): 잔액 부족, 또는 `Cache-Control: no-store` 와 함께 오는 비활성·만료 API 키.
 * 잔액 문구가 있으면 잔액 부족, 키 문구나 no-store 가 있으면 키 문제로 본다.
 */
function isKeyProblem403(text: string | null, headers: Headers): boolean {
  const t = text ?? "";
  if (/balance|credit|insufficient|fund|top[\s-]?up|잔액|크레딧/i.test(t)) return false;
  if (/api[\s_-]?key|\bkey\b|credential|disabled|expired|revoked|deactivated/i.test(t)) return true;
  return (headers.get("cache-control") ?? "").toLowerCase().includes("no-store");
}

export function notConfiguredError(): AppError {
  return hfError("HF_NOT_CONFIGURED");
}

/** Retry-After: 초 또는 HTTP 날짜 → ms (1초 ~ 15분) */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const v = value.trim();
  let ms: number | null = null;
  if (/^\d+(\.\d+)?$/.test(v)) ms = Math.round(Number(v) * 1000);
  else {
    const at = Date.parse(v);
    if (Number.isFinite(at)) ms = at - now;
  }
  if (ms === null || !Number.isFinite(ms)) return null;
  return Math.min(15 * 60_000, Math.max(1000, ms));
}

/** FastAPI 식 detail (문자열 · [{loc,msg}] · {code,message}) → 사람이 읽을 문자열 */
export function formatHfDetail(detail: unknown): string | null {
  if (detail === null || detail === undefined) return null;
  if (typeof detail === "string") return detail.trim() || null;
  if (Array.isArray(detail)) {
    const parts = detail.map((d) => {
      if (d && typeof d === "object") {
        const o = d as { loc?: unknown; msg?: unknown; message?: unknown };
        const loc = Array.isArray(o.loc) ? o.loc.filter((x) => x !== "body").join(".") : null;
        const msg = typeof o.msg === "string" ? o.msg : typeof o.message === "string" ? o.message : JSON.stringify(d);
        return loc ? `${loc}: ${msg}` : msg;
      }
      return String(d);
    });
    return parts.join("; ") || null;
  }
  if (typeof detail === "object") {
    const o = detail as { message?: unknown; msg?: unknown; code?: unknown };
    const msg = typeof o.message === "string" ? o.message : typeof o.msg === "string" ? o.msg : null;
    const code = typeof o.code === "string" ? o.code : null;
    if (msg || code) return [code, msg].filter(Boolean).join(": ");
    return JSON.stringify(detail);
  }
  return String(detail);
}

export type HfOperation = "submit" | "status" | "estimate" | "upload" | "cancel";

/** Higgsfield HTTP 오류 → AppError (한국어 메시지 + 기술 상세에 X-Correlation-ID) */
export function mapHttpError(status: number, rawBody: string, headers: Headers, op: HfOperation = "submit", now = Date.now()): AppError {
  let parsed: unknown = null;
  try {
    parsed = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    parsed = null;
  }
  const detailField = parsed && typeof parsed === "object" && "detail" in parsed ? (parsed as { detail: unknown }).detail : undefined;
  const text = formatHfDetail(detailField ?? (parsed && typeof parsed === "object" && "error" in parsed ? (parsed as { error: unknown }).error : null)) ?? (rawBody ? rawBody.slice(0, 500) : null);
  const correlationId = headers.get("x-correlation-id");
  const detail = [`HTTP ${status}`, correlationId ? `X-Correlation-ID: ${correlationId}` : null, text].filter(Boolean).join(" · ").slice(0, 2000);
  const retryAfterHeader = parseRetryAfter(headers.get("retry-after"), now);

  if (status === 400 || status === 409 || status === 422) {
    // 보존 기간 헤더(Hf-Expires-After)가 범위를 벗어나면 모든 생성이 거부된다 — 프롬프트가 아니라 설정을 가리킨다
    // 설정 이름(환경 변수)은 화면 문구가 아니라 접힌 기술 상세에 둔다
    if (op === "submit" && /expires/i.test(text ?? "")) return hfError("HF_VALIDATION", { detail: `HIGGSFIELD_EXPIRES_AFTER_SEC · ${detail}`, message: HF_EXPIRES_CONFIG_MESSAGE });
    return hfError("HF_VALIDATION", { detail });
  }
  if (status === 401) return hfError("HF_AUTH", { detail });
  if (status === 402) return hfError("HF_BALANCE", { detail });
  if (status === 403) return isKeyProblem403(text, headers) ? hfError("HF_KEY_DISABLED", { detail }) : hfError("HF_BALANCE", { detail });
  if (status === 404) return op === "status" || op === "cancel" ? hfError("HF_REQUEST_NOT_FOUND", { detail }) : hfError("HF_MODEL_UNAVAILABLE", { detail });
  if (status === 423) return hfError("HF_MODEL_BLOCKED", { detail, retryAfterMs: retryAfterHeader ?? 60_000 });
  if (status === 429) {
    let fromBody: number | null = null;
    if (detailField && typeof detailField === "object" && !Array.isArray(detailField)) {
      const s = Number((detailField as { retry_after_seconds?: unknown }).retry_after_seconds);
      if (Number.isFinite(s) && s > 0) fromBody = Math.min(15 * 60_000, Math.max(1000, Math.round(s * 1000)));
    }
    return hfError("HF_QUEUE_FULL", { detail, retryAfterMs: fromBody ?? retryAfterHeader ?? 30_000 });
  }
  if (status >= 500) return hfError("HF_UNAVAILABLE", { detail, retryAfterMs: retryAfterHeader });
  return hfError("HF_FAILED", { detail });
}

// ───────────────────────── 보조 ─────────────────────────

function abortError(): Error {
  return Object.assign(new Error("aborted"), { name: "AbortError" });
}

/** 취소 가능한 대기 */
export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** n번째(0부터) 대기의 기본 지연: initial·factor^n, 최대 maxDelay */
export function basePollDelay(n: number, opts: { initialDelayMs?: number; maxDelayMs?: number; backoffFactor?: number } = {}): number {
  const initial = opts.initialDelayMs ?? 2000;
  const max = Math.max(initial, opts.maxDelayMs ?? 10_000);
  const factor = opts.backoffFactor ?? 1.5;
  return Math.min(max, Math.round(initial * factor ** Math.max(0, n)));
}

const ENDPOINT_RE = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/i;
const REQUEST_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export function isValidEndpointId(id: string): boolean {
  return ENDPOINT_RE.test(id) && !id.includes("..") && id.length <= 200;
}

function assertEndpoint(id: string): void {
  if (!isValidEndpointId(id)) throw new AppError("VISUAL_BAD_MODEL", "모델 식별자가 올바르지 않아요.", { status: 400, detail: id.slice(0, 200) });
}

function assertRequestId(id: string): void {
  if (!REQUEST_ID_RE.test(id)) throw hfError("HF_BAD_RESPONSE", { detail: `invalid request_id: ${id.slice(0, 80)}` });
}

function normalizeStatus(raw: unknown): HfRequestStatus | null {
  if (typeof raw !== "string") return null;
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (s === "queued" || s === "pending" || s === "waiting") return "queued";
  if (s === "in_progress" || s === "processing" || s === "running" || s === "started") return "in_progress";
  if (s === "completed" || s === "succeeded" || s === "success" || s === "done") return "completed";
  if (s === "failed" || s === "error") return "failed";
  if (s === "nsfw") return "nsfw";
  if (s === "canceled" || s === "cancelled") return "canceled";
  return null;
}

function urlOf(v: unknown): string | null {
  if (typeof v === "string" && v) return v;
  if (v && typeof v === "object" && typeof (v as { url?: unknown }).url === "string") return (v as { url: string }).url || null;
  return null;
}

export function parseStatusResponse(requestId: string, data: unknown): HfStatusResult {
  if (!data || typeof data !== "object") throw hfError("HF_BAD_RESPONSE", { detail: "status 응답이 객체가 아님" });
  const d = data as Record<string, unknown>;
  const status = normalizeStatus(d.status);
  if (!status) throw hfError("HF_BAD_RESPONSE", { detail: `알 수 없는 상태: ${String(d.status).slice(0, 60)}` });
  const images = Array.isArray(d.images) ? d.images.map(urlOf).filter((u): u is string => Boolean(u)) : [];
  const single = urlOf(d.image);
  if (single && !images.includes(single)) images.push(single);
  const video = urlOf(d.video) ?? (Array.isArray(d.videos) ? urlOf(d.videos[0]) : null);
  const err = d.error;
  const error = err === null || err === undefined ? null : typeof err === "string" ? err : formatHfDetail(err);
  return {
    requestId: typeof d.request_id === "string" && d.request_id ? d.request_id : requestId,
    status,
    imageUrls: images,
    videoUrl: video,
    error: error ? error.slice(0, 1000) : null,
    expiresAt: typeof d.expires_at === "string" ? d.expires_at : null,
  };
}

/** 파일 앞부분으로 실제 형식 판별 (확장자·Content-Type 을 믿지 않는다) */
export function sniffMediaType(head: Uint8Array): { mime: string; ext: string; kind: "image" | "video" } | null {
  const b = head;
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length >= 8 && b[0] === 0x89 && ascii(1, 4) === "PNG") return { mime: "image/png", ext: "png", kind: "image" };
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg", kind: "image" };
  if (b.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { mime: "image/webp", ext: "webp", kind: "image" };
  if (b.length >= 6 && (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a")) return { mime: "image/gif", ext: "gif", kind: "image" };
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { mime: "video/webm", ext: "webm", kind: "video" };
  if (b.length >= 12 && ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12);
    if (brand === "avif" || brand === "avis") return { mime: "image/avif", ext: "avif", kind: "image" };
    if (["heic", "heix", "mif1", "msf1"].includes(brand)) return { mime: "image/heic", ext: "heic", kind: "image" };
    if (brand === "qt  ") return { mime: "video/quicktime", ext: "mov", kind: "video" };
    return { mime: "video/mp4", ext: "mp4", kind: "video" };
  }
  return null;
}

// ───────────────────────── 클라이언트 ─────────────────────────

export class HiggsfieldClient {
  readonly baseUrl: string;
  private readonly authHeader: string;
  private readonly expiresAfterSec: number | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly requestTimeoutMs: number;
  private readonly baseHost: string;

  constructor(opts: HiggsfieldClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.baseHost = new URL(this.baseUrl).host;
    this.authHeader = `Key ${opts.keyId}:${opts.keySecret}`;
    this.expiresAfterSec = opts.expiresAfterSec;
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 60_000;
  }

  /** 결과·업로드 URL 검사: https 만 허용 (API 와 같은 호스트의 http 는 로컬 목·사설 프록시용으로 허용) */
  assertSafeUrl(raw: string, purpose: "output" | "upload"): URL {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      throw hfError(purpose === "output" ? "HF_OUTPUT_INVALID" : "HF_UPLOAD_FAILED", { detail: `잘못된 URL: ${raw.slice(0, 200)}` });
    }
    const ok = !u.username && !u.password && (u.protocol === "https:" || (u.protocol === "http:" && u.host === this.baseHost));
    if (!ok) throw hfError(purpose === "output" ? "HF_OUTPUT_INVALID" : "HF_UPLOAD_FAILED", { detail: `허용되지 않은 주소(https 아님): ${u.protocol}//${u.host}` });
    return u;
  }

  private withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
    const t = AbortSignal.timeout(ms);
    return signal ? AbortSignal.any([signal, t]) : t;
  }

  private networkError(err: unknown, signal: AbortSignal | undefined, op: HfOperation | "download"): Error {
    if (signal?.aborted) return abortError();
    const e = err as { name?: string; message?: string; cause?: { code?: string; message?: string } };
    if (e?.name === "AbortError") return abortError();
    const timeout = e?.name === "TimeoutError";
    const detail = [timeout ? "응답 시간 초과" : "연결 실패", e?.cause?.code, e?.cause?.message ?? e?.message].filter(Boolean).join(" · ").slice(0, 500);
    if (op === "download") return hfError("HF_DOWNLOAD_FAILED", { detail });
    if (op === "upload") return hfError("HF_UPLOAD_FAILED", { detail, retryable: true });
    return hfError("HF_UNAVAILABLE", { detail, message: timeout ? "Higgsfield 응답이 너무 늦어요. 조금 뒤 다시 시도해요." : "Higgsfield에 연결할 수 없어요. 조금 뒤 다시 시도해요." });
  }

  private async requestJson<T = Record<string, unknown>>(
    method: "GET" | "POST",
    path: string,
    opts: { op: HfOperation; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal },
  ): Promise<{ data: T; status: number }> {
    const url = `${this.baseUrl}/${path.replace(/^\/+/, "")}`;
    const headers: Record<string, string> = {
      Authorization: this.authHeader,
      Accept: "application/json",
      "User-Agent": "studio-1216",
      ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(opts.headers ?? {}),
    };
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: this.withTimeout(opts.signal, this.requestTimeoutMs),
        redirect: "error",
      });
    } catch (err) {
      throw this.networkError(err, opts.signal, opts.op);
    }
    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      throw this.networkError(err, opts.signal, opts.op);
    }
    if (!res.ok) throw mapHttpError(res.status, text, res.headers, opts.op);
    if (!text) return { data: {} as T, status: res.status };
    try {
      return { data: JSON.parse(text) as T, status: res.status };
    } catch {
      throw hfError("HF_BAD_RESPONSE", { detail: `HTTP ${res.status} · JSON 아님: ${text.slice(0, 200)}` });
    }
  }

  /** 생성 요청 — 같은 Idempotency-Key 로 다시 보내면 Higgsfield 가 같은 요청으로 처리한다(중복 과금 없음) */
  async submit(endpointId: string, body: Record<string, unknown>, opts: { idempotencyKey: string; signal?: AbortSignal }): Promise<HfSubmitResult> {
    assertEndpoint(endpointId);
    const headers: Record<string, string> = { "Idempotency-Key": opts.idempotencyKey };
    if (this.expiresAfterSec) headers["Hf-Expires-After"] = String(this.expiresAfterSec);
    const { data } = await this.requestJson<Record<string, unknown>>("POST", endpointId, { op: "submit", body, headers, signal: opts.signal });
    const requestId = typeof data.request_id === "string" ? data.request_id : typeof data.id === "string" ? data.id : null;
    if (!requestId) throw hfError("HF_BAD_RESPONSE", { detail: "request_id 가 없어요." });
    assertRequestId(requestId);
    return {
      requestId,
      status: normalizeStatus(data.status) ?? "queued",
      statusUrl: typeof data.status_url === "string" ? data.status_url : null,
      cancelUrl: typeof data.cancel_url === "string" ? data.cancel_url : null,
    };
  }

  async status(requestId: string, opts: { signal?: AbortSignal } = {}): Promise<HfStatusResult> {
    assertRequestId(requestId);
    const { data } = await this.requestJson("GET", `requests/${encodeURIComponent(requestId)}/status`, { op: "status", signal: opts.signal });
    return parseStatusResponse(requestId, data);
  }

  /** 대기 중인 요청 취소 (202). 이미 처리 중이면 Higgsfield 가 거절하므로 false. 실패해도 던지지 않는다. */
  async cancel(requestId: string, opts: { signal?: AbortSignal } = {}): Promise<boolean> {
    try {
      assertRequestId(requestId);
      const { status } = await this.requestJson("POST", `requests/${encodeURIComponent(requestId)}/cancel`, { op: "cancel", signal: opts.signal });
      return status >= 200 && status < 300;
    } catch {
      return false;
    }
  }

  /** 예상 비용 (USD 문자열) */
  async estimate(endpointId: string, body: Record<string, unknown>, opts: { signal?: AbortSignal } = {}): Promise<{ usd: string }> {
    assertEndpoint(endpointId);
    const { data } = await this.requestJson<Record<string, unknown>>("POST", `estimate/${endpointId}`, { op: "estimate", body, signal: opts.signal });
    const raw = data.usd ?? data.cost_usd ?? data.price_usd;
    const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN;
    if (!Number.isFinite(n) || n < 0) throw hfError("HF_BAD_RESPONSE", { detail: `예상 비용 형식 오류: ${String(raw).slice(0, 40)}` });
    return { usd: typeof raw === "string" ? raw.trim() : String(raw) };
  }

  /** 파일 입력: 업로드 URL 발급 → upload_headers 그대로 PUT(인증 없음) → public_url */
  async uploadFile(bytes: Uint8Array, contentType: string, opts: { signal?: AbortSignal } = {}): Promise<string> {
    const { data } = await this.requestJson<Record<string, unknown>>("POST", "files/generate-upload-url", { op: "upload", body: { content_type: contentType }, signal: opts.signal });
    const publicUrl = typeof data.public_url === "string" ? data.public_url : null;
    const uploadUrl = typeof data.upload_url === "string" ? data.upload_url : null;
    if (!publicUrl || !uploadUrl) throw hfError("HF_BAD_RESPONSE", { detail: "업로드 URL 응답에 public_url / upload_url 이 없어요." });
    this.assertSafeUrl(uploadUrl, "upload");
    this.assertSafeUrl(publicUrl, "upload");
    const uploadHeaders: Record<string, string> = {};
    if (data.upload_headers && typeof data.upload_headers === "object") {
      for (const [k, v] of Object.entries(data.upload_headers as Record<string, unknown>)) {
        if (typeof v === "string") uploadHeaders[k] = v;
      }
    }
    let res: Response;
    try {
      res = await this.fetchImpl(uploadUrl, {
        method: "PUT",
        headers: uploadHeaders,
        body: new Uint8Array(bytes),
        signal: this.withTimeout(opts.signal, 120_000),
        redirect: "error",
      });
      await res.arrayBuffer().catch(() => undefined);
    } catch (err) {
      throw this.networkError(err, opts.signal, "upload");
    }
    if (!res.ok) throw hfError("HF_UPLOAD_FAILED", { detail: `PUT HTTP ${res.status}`, retryable: res.status >= 500 || res.status === 429 });
    return publicUrl;
  }

  /**
   * 완료(또는 실패·nsfw·취소)까지 상태를 폴링한다. 2초에서 시작해 10초까지 늘리는 지수 백오프 + 지터.
   * 일시적 조회 오류는 maxConsecutiveErrors 번까지 견딘다. 제한 시간을 넘기면 HF_TIMEOUT.
   */
  async pollUntilDone(requestId: string, opts: PollOptions): Promise<HfStatusResult> {
    const now = opts.now ?? Date.now;
    const sleep = opts.sleep ?? abortableSleep;
    const random = opts.random ?? Math.random;
    const jitter = Math.max(0, Math.min(1, opts.jitterRatio ?? 0.2));
    const maxErrors = opts.maxConsecutiveErrors ?? 5;
    const started = now();
    let polls = 0;
    let consecutiveErrors = 0;
    for (let n = 0; ; n++) {
      if (opts.signal?.aborted) throw abortError();
      const elapsed = now() - started;
      if (elapsed >= opts.timeoutMs) {
        throw hfError("HF_TIMEOUT", { detail: `request_id ${requestId} · ${Math.round(elapsed / 1000)}초 경과` });
      }
      const base = basePollDelay(n, opts);
      const wait = Math.min(base + Math.round(base * jitter * random()), Math.max(0, opts.timeoutMs - elapsed));
      await sleep(wait, opts.signal);
      let s: HfStatusResult;
      try {
        s = await this.status(requestId, { signal: opts.signal });
        consecutiveErrors = 0;
      } catch (err) {
        if (opts.signal?.aborted || (err as Error)?.name === "AbortError") throw err;
        consecutiveErrors += 1;
        if (!(err instanceof AppError) || !err.retryable || consecutiveErrors >= maxErrors) throw err;
        continue;
      }
      polls += 1;
      opts.onStatus?.(s, { polls, elapsedMs: now() - started });
      if (isTerminalStatus(s.status)) return s;
    }
  }

  /**
   * 결과 파일을 임시 파일로 내려받는다 (인증 헤더 없음, https 만, 최대 200MB, 실제 바이트로 형식 확인).
   */
  async downloadOutput(url: string, destTmpAbs: string, opts: { signal?: AbortSignal; expect: "image" | "video"; maxBytes?: number }): Promise<DownloadResult> {
    const maxBytes = opts.maxBytes ?? MAX_OUTPUT_BYTES;
    this.assertSafeUrl(url, "output");
    let res: Response;
    try {
      res = await this.fetchImpl(url, { method: "GET", signal: this.withTimeout(opts.signal, 10 * 60_000), redirect: "follow" });
    } catch (err) {
      throw this.networkError(err, opts.signal, "download");
    }
    if (res.url) this.assertSafeUrl(res.url, "output");
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 404 || res.status === 410 || res.status === 403) throw hfError("HF_OUTPUT_EXPIRED", { detail: `HTTP ${res.status}` });
      throw hfError("HF_DOWNLOAD_FAILED", { detail: `HTTP ${res.status}`, retryable: res.status >= 500 || res.status === 429 });
    }
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => undefined);
      throw hfError("HF_OUTPUT_TOO_LARGE", { detail: `Content-Length ${declared}` });
    }
    const ctype = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    const typeOk = ctype === "" || ctype.startsWith("image/") || ctype.startsWith("video/") || ctype === "application/octet-stream" || ctype === "binary/octet-stream";
    if (!typeOk) {
      await res.body?.cancel().catch(() => undefined);
      throw hfError("HF_OUTPUT_INVALID", { detail: `Content-Type ${ctype}` });
    }
    if (!res.body) throw hfError("HF_DOWNLOAD_FAILED", { detail: "본문 없음" });

    const fh = await fsp.open(destTmpAbs, "w");
    let total = 0;
    const headChunks: Uint8Array[] = [];
    let headLen = 0;
    try {
      const reader = res.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value?.byteLength) continue;
          total += value.byteLength;
          if (total > maxBytes) throw hfError("HF_OUTPUT_TOO_LARGE", { detail: `${total} bytes 초과` });
          if (headLen < 64) {
            const part = value.slice(0, 64 - headLen);
            headChunks.push(part);
            headLen += part.byteLength;
          }
          await fh.write(value);
        }
      } catch (err) {
        await reader.cancel().catch(() => undefined);
        if (err instanceof AppError) throw err;
        throw this.networkError(err, opts.signal, "download");
      }
    } catch (err) {
      await fh.close().catch(() => undefined);
      await fsp.rm(destTmpAbs, { force: true });
      throw err;
    }
    await fh.close();
    const head = new Uint8Array(headLen);
    let off = 0;
    for (const c of headChunks) {
      head.set(c, off);
      off += c.byteLength;
    }
    const sniffed = sniffMediaType(head);
    if (!sniffed || sniffed.kind !== opts.expect || total === 0) {
      await fsp.rm(destTmpAbs, { force: true });
      throw hfError("HF_OUTPUT_INVALID", { detail: sniffed ? `${opts.expect} 가 아닌 ${sniffed.mime}` : `알 수 없는 형식 (Content-Type ${ctype || "없음"}, ${total} bytes)` });
    }
    return { tmpPath: destTmpAbs, bytes: total, mime: sniffed.mime, ext: sniffed.ext, kind: sniffed.kind };
  }
}

/** 환경 변수 설정으로 클라이언트 생성 — 키가 없으면 HF_NOT_CONFIGURED(409) */
export function getHiggsfieldClient(opts: { fetch?: typeof fetch } = {}): HiggsfieldClient {
  const cfg = getConfig().higgsfield;
  if (!cfg.configured || !cfg.keyId || !cfg.keySecret) throw notConfiguredError();
  return new HiggsfieldClient({ baseUrl: cfg.baseUrl, keyId: cfg.keyId, keySecret: cfg.keySecret, expiresAfterSec: cfg.expiresAfterSec, fetch: opts.fetch });
}

export function isHiggsfieldConfigured(): boolean {
  return getConfig().higgsfield.configured;
}
