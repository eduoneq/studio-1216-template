import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type http from "node:http";
import { mockState, sendJson, type MockRequest } from "./shared";

/**
 * Higgsfield 플랫폼 API 목 (docs.higgsfield.ai 의 비동기 수명 주기 흉내).
 *
 *   POST /<endpoint-id>                 → { status:'queued', request_id, status_url, cancel_url }  (Idempotency-Key 필수)
 *   GET  /requests/:id/status           → (queuedPolls 번까지) queued → in_progress → (pollsToComplete 번째) completed { images:[{url}] | video:{url} }
 *   POST /requests/:id/cancel           → 202 (대기 중일 때만 — 상태 조회가 queued 를 넘기 전), 그 뒤로는 400
 *   POST /estimate/<endpoint-id>        → { usd: "0.040" }
 *   POST /files/generate-upload-url     → { public_url, upload_url, upload_headers } → PUT /uploads/:uid (인증 헤더 금지)
 *   GET  /assets/:id.webp|.mp4          → public/brand 의 링 이미지·루프 영상 (공개 CDN 흉내, 인증 없음)
 *                                         요청 aspect_ratio 가 세로(높이/너비 1.5 이상)면 세로 이미지(576×1024), 1:1 이면 정사각형(768×768).
 *                                         영상은 원본(image_url)이 세로 이미지 픽스처면 세로 영상(540×960) — 그 밖은 가로(960×540)
 *   GET  /__requests                    → 받은 요청 기록 (검증용)
 *
 * 모드: POST /__mock/state { service:'higgsfield', mode, pollsToComplete?, queuedPolls? }
 *   ok · auth_error · balance · key_disabled · queue_full_once · nsfw · failed · model_unavailable · unavailable_once
 *   queuedPolls: 처음 N 번의 상태 조회는 queued (기본 0 — 첫 조회부터 in_progress). 이 동안은 취소가 받아들여진다.
 * 인증: "Authorization: Key <id>:<secret>" 형식이 아니면 401 {detail:"Invalid credentials"}
 * key_disabled: 비활성·만료 키 — 403 + Cache-Control: no-store (Higgsfield 문서의 형식)
 */

type Mode = "ok" | "auth_error" | "balance" | "key_disabled" | "queue_full_once" | "nsfw" | "failed" | "model_unavailable" | "unavailable_once";

interface MockGeneration {
  id: string;
  endpoint: string;
  kind: "image" | "video";
  /** 돌려줄 결과 파일 */
  asset: string;
  body: Record<string, unknown>;
  bodyJson: string;
  idempotencyKey: string;
  polls: number;
  mode: Mode;
  canceled: boolean;
  createdAt: number;
}

export interface MockLogEntry {
  method: string;
  path: string;
  hasAuth: boolean;
  authorization: string | null;
  idempotencyKey: string | null;
  expiresAfter: string | null;
  contentType: string | null;
  body: unknown;
  status: number;
  at: number;
}

interface Store {
  generations: Record<string, MockGeneration>;
  byIdempotencyKey: Record<string, string>;
  uploads: Record<string, { contentType: string; bytes: Buffer | null }>;
  log: MockLogEntry[];
  queueFullServed: boolean;
  unavailableServed: boolean;
}

const STORE_KEY = "higgsfield:store";
const AUTH_RE = /^Key [^:\s]+:\S+$/;
const ASSET_IMAGE = path.resolve(process.cwd(), "public/brand/covers/quotes-md.webp");
const ASSET_IMAGE_VERTICAL = path.resolve(process.cwd(), "tests/fixtures/hf-vertical.webp");
const ASSET_IMAGE_SQUARE = path.resolve(process.cwd(), "tests/fixtures/hf-square.webp");
const ASSET_VIDEO = path.resolve(process.cwd(), "tests/fixtures/motion-loop.mp4");
const ASSET_VIDEO_VERTICAL = path.resolve(process.cwd(), "tests/fixtures/motion-loop-vertical.mp4");

/** "9:16" → 높이/너비. 형식이 아니면 null */
function ratioOf(v: unknown): number | null {
  const m = typeof v === "string" ? /^(\d+):(\d+)$/.exec(v) : null;
  return m ? Number(m[2]) / Number(m[1]) : null;
}

/** 요청 본문에 맞는 결과 파일 — 이미지는 화면비, 영상은 올린 원본 이미지의 방향 */
function pickAsset(s: Store, isVideo: boolean, body: Record<string, unknown>): string {
  if (!isVideo) {
    const r = ratioOf(body.aspect_ratio);
    if (r !== null && r >= 1.5) return ASSET_IMAGE_VERTICAL;
    if (r === 1) return ASSET_IMAGE_SQUARE;
    return ASSET_IMAGE;
  }
  const url = typeof body.image_url === "string" ? body.image_url : "";
  const uid = /\/assets\/uploads\/([^/?#]+)/.exec(url)?.[1];
  const up = uid ? s.uploads[uid] : undefined;
  if (up?.bytes && up.bytes.equals(fs.readFileSync(ASSET_IMAGE_VERTICAL))) return ASSET_VIDEO_VERTICAL;
  return ASSET_VIDEO;
}

/** /__mock/reset 이 mockState 를 비우면 기록도 함께 비워진다 */
function store(): Store {
  const existing = mockState[STORE_KEY] as unknown as Store | undefined;
  if (existing) return existing;
  const fresh: Store = { generations: {}, byIdempotencyKey: {}, uploads: {}, log: [], queueFullServed: false, unavailableServed: false };
  mockState[STORE_KEY] = fresh as unknown as Record<string, unknown>;
  return fresh;
}

function currentMode(): Mode {
  return ((mockState.higgsfield?.mode as Mode | undefined) ?? "ok") as Mode;
}

function pollsToComplete(): number {
  const n = Number(mockState.higgsfield?.pollsToComplete);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 2;
}

function queuedPolls(): number {
  const n = Number(mockState.higgsfield?.queuedPolls);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

/** 아직 대기열에 있는지 — 상태 조회가 queued 를 넘기기 전까지 (queuedPolls 0 이면 첫 조회 전까지만) */
function isQueued(g: MockGeneration): boolean {
  return !g.canceled && g.polls <= queuedPolls();
}

function header(req: MockRequest, name: string): string | null {
  const v = req.headers[name.toLowerCase()];
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

function parseJson(buf: Buffer): unknown {
  if (!buf.length) return null;
  try {
    return JSON.parse(buf.toString("utf8"));
  } catch {
    return undefined;
  }
}

export async function handleHiggsfield(req: MockRequest, res: http.ServerResponse): Promise<void> {
  const s = store();
  const base = `http://127.0.0.1:${req.port}/higgsfield`;
  const auth = header(req, "authorization");
  const contentType = header(req, "content-type");
  const isJson = (contentType ?? "").includes("json");
  const entry: MockLogEntry = {
    method: req.method,
    path: req.path,
    hasAuth: Boolean(auth),
    authorization: auth,
    idempotencyKey: header(req, "idempotency-key"),
    expiresAfter: header(req, "hf-expires-after"),
    contentType,
    body: isJson ? parseJson(req.body) : { bytes: req.body.length },
    status: 0,
    at: Date.now(),
  };
  if (req.path !== "/__requests") s.log.push(entry);
  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    entry.status = status;
    sendJson(res, status, body, headers);
  };

  // ── 검증용 기록 ──
  if (req.path === "/__requests" && req.method === "GET") {
    return sendJson(res, 200, { log: s.log, generations: Object.values(s.generations) });
  }

  // ── 공개 자산 (CDN 흉내) — 인증 불필요 ──
  if (req.method === "GET" && req.path.startsWith("/assets/")) {
    const name = req.path.slice("/assets/".length);
    if (name.startsWith("uploads/")) {
      const up = s.uploads[name.slice("uploads/".length)];
      if (!up?.bytes) return reply(404, { detail: "Not found" });
      entry.status = 200;
      res.writeHead(200, { "content-type": up.contentType, "content-length": String(up.bytes.length) });
      res.end(up.bytes);
      return;
    }
    const id = name.replace(/\.(mp4|webp)$/, "");
    const g = s.generations[id];
    const ext = name.endsWith(".mp4") ? "mp4" : name.endsWith(".webp") ? "webp" : null;
    const file = g && ext && (ext === "mp4") === (g.kind === "video") ? g.asset : null;
    if (!file) return reply(404, { detail: "Not found" });
    const bytes = fs.readFileSync(file);
    entry.status = 200;
    res.writeHead(200, { "content-type": file.endsWith(".mp4") ? "video/mp4" : "image/webp", "content-length": String(bytes.length) });
    res.end(bytes);
    return;
  }

  // ── 사전 서명 업로드 (S3 흉내) — 인증 헤더를 보내면 안 되고, Content-Type 은 발급한 값과 같아야 한다 ──
  if (req.method === "PUT" && req.path.startsWith("/uploads/")) {
    const uid = req.path.slice("/uploads/".length);
    const up = s.uploads[uid];
    if (!up) return reply(404, { detail: "Unknown upload" });
    if (auth) return reply(400, { detail: "Credentials must not be sent to the upload URL" });
    if (contentType !== up.contentType) return reply(403, { detail: `SignatureDoesNotMatch: content-type ${contentType} != ${up.contentType}` });
    if (!req.body.length) return reply(400, { detail: "Empty upload" });
    up.bytes = req.body;
    entry.status = 200;
    res.writeHead(200);
    res.end();
    return;
  }

  // ── 이하 API — 인증 필요 ──
  if (!auth || !AUTH_RE.test(auth) || currentMode() === "auth_error") {
    return reply(401, { detail: "Invalid credentials" });
  }
  if (currentMode() === "key_disabled") {
    return reply(403, { detail: "API key is disabled" }, { "Cache-Control": "no-store", "X-Correlation-ID": `mock-${randomUUID().slice(0, 8)}` });
  }

  if (req.method === "POST" && req.path === "/files/generate-upload-url") {
    const body = parseJson(req.body) as { content_type?: unknown } | null | undefined;
    const ct = typeof body?.content_type === "string" ? body.content_type : null;
    if (!ct || !/^image\//.test(ct)) return reply(422, { detail: [{ loc: ["body", "content_type"], msg: "Unsupported content type" }] });
    const uid = randomUUID();
    s.uploads[uid] = { contentType: ct, bytes: null };
    return reply(200, { public_url: `${base}/assets/uploads/${uid}`, upload_url: `${base}/uploads/${uid}`, upload_headers: { "Content-Type": ct } });
  }

  if (req.method === "POST" && req.path.startsWith("/estimate/")) {
    const body = parseJson(req.body);
    if (!body || typeof body !== "object") return reply(400, { detail: "JSON body required" });
    return reply(200, { usd: "0.040" });
  }

  const statusMatch = /^\/requests\/([^/]+)\/status$/.exec(req.path);
  if (req.method === "GET" && statusMatch) {
    const g = s.generations[statusMatch[1]!];
    if (!g) return reply(404, { detail: "Request not found" });
    g.polls += 1;
    if (g.canceled) return reply(200, { status: "canceled", request_id: g.id });
    if (g.polls <= queuedPolls()) return reply(200, { status: "queued", request_id: g.id });
    if (g.polls < pollsToComplete()) return reply(200, { status: "in_progress", request_id: g.id });
    if (g.mode === "nsfw") return reply(200, { status: "nsfw", request_id: g.id, error: "Content flagged by safety filter" });
    if (g.mode === "failed") return reply(200, { status: "failed", request_id: g.id, error: "Generation failed (mock)" });
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    return g.kind === "video"
      ? reply(200, { status: "completed", request_id: g.id, video: { url: `${base}/assets/${g.id}.mp4` }, expires_at: expiresAt })
      : reply(200, { status: "completed", request_id: g.id, images: [{ url: `${base}/assets/${g.id}.webp` }], expires_at: expiresAt });
  }

  const cancelMatch = /^\/requests\/([^/]+)\/cancel$/.exec(req.path);
  if (req.method === "POST" && cancelMatch) {
    const g = s.generations[cancelMatch[1]!];
    if (!g) return reply(404, { detail: "Request not found" });
    if (!isQueued(g)) return reply(400, { detail: "Only queued requests can be canceled" });
    g.canceled = true;
    return reply(202, { status: "canceled" });
  }

  const deleteMatch = /^\/requests\/([^/]+)$/.exec(req.path);
  if (req.method === "DELETE" && deleteMatch) {
    delete s.generations[deleteMatch[1]!];
    entry.status = 204;
    res.writeHead(204);
    res.end();
    return;
  }

  // ── 생성 요청: POST /<endpoint-id> ──
  if (req.method === "POST") {
    const endpoint = req.path.replace(/^\//, "");
    if (!/^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)+$/i.test(endpoint)) return reply(404, { detail: "Unknown endpoint" });
    const idem = header(req, "idempotency-key");
    if (!idem) return reply(400, { detail: "Idempotency-Key header is required" });
    const body = parseJson(req.body) as Record<string, unknown> | null | undefined;
    if (!body || typeof body !== "object") return reply(400, { detail: "JSON body required" });
    const mode = currentMode();
    const correlation = { "X-Correlation-ID": `mock-${randomUUID().slice(0, 8)}` };
    if (mode === "balance") return reply(403, { detail: "Not enough credits" }, correlation);
    if (mode === "model_unavailable") return reply(404, { detail: "Model is not available for this account" }, correlation);
    if (mode === "queue_full_once" && !s.queueFullServed) {
      s.queueFullServed = true;
      return reply(429, { detail: { code: "account_queue_full", retry_after_seconds: 1 } }, { ...correlation, "Retry-After": "1" });
    }
    if (mode === "unavailable_once" && !s.unavailableServed) {
      s.unavailableServed = true;
      return reply(503, { detail: "Service temporarily unavailable" }, correlation);
    }
    const isVideo = endpoint.includes("video");
    const issues: Array<{ loc: string[]; msg: string }> = [];
    if (isVideo) {
      if (typeof body.image_url !== "string" || !body.image_url) issues.push({ loc: ["body", "image_url"], msg: "Field required" });
      if (body.duration !== undefined && !Number.isInteger(body.duration)) issues.push({ loc: ["body", "duration"], msg: "Input should be a valid integer" });
    } else if (typeof body.prompt !== "string" || !body.prompt.trim()) {
      issues.push({ loc: ["body", "prompt"], msg: "Field required" });
    }
    if (endpoint.startsWith("recraft/")) {
      const colors = body.colors;
      const okColors = Array.isArray(colors) && colors.every((c) => Array.isArray((c as { rgb?: unknown }).rgb) && (c as { rgb: unknown[] }).rgb.length === 3);
      if (colors !== undefined && !okColors) issues.push({ loc: ["body", "colors"], msg: "Invalid color list" });
    }
    if (issues.length) return reply(422, { detail: issues }, correlation);

    const bodyJson = JSON.stringify(body);
    const existingId = s.byIdempotencyKey[idem];
    if (existingId) {
      const g = s.generations[existingId];
      if (g && g.bodyJson !== bodyJson) return reply(422, { detail: "Idempotency key was reused with a different payload" }, correlation);
      if (g) return reply(200, { status: "queued", request_id: g.id, status_url: `${base}/requests/${g.id}/status`, cancel_url: `${base}/requests/${g.id}/cancel` }, correlation);
    }
    const id = randomUUID();
    s.generations[id] = { id, endpoint, kind: isVideo ? "video" : "image", asset: pickAsset(s, isVideo, body), body, bodyJson, idempotencyKey: idem, polls: 0, mode, canceled: false, createdAt: Date.now() };
    s.byIdempotencyKey[idem] = id;
    return reply(200, { status: "queued", request_id: id, status_url: `${base}/requests/${id}/status`, cancel_url: `${base}/requests/${id}/cancel` }, correlation);
  }

  reply(404, { detail: "Not found" });
}
