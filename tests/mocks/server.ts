/**
 * E2E 용 외부 API 목 서버 (하나의 프로세스, 서비스별 경로 접두사).
 *   /anthropic/*   → tests/mocks/anthropic.ts   (Claude Messages API 흉내 — 구조화 출력·인용)
 *   /higgsfield/*  → tests/mocks/higgsfield.ts  (Higgsfield 비동기 생성 API 흉내)
 *   /stt/*         → tests/mocks/stt.ts         (OpenAI 호환 /v1/audio/transcriptions 흉내)
 *   /google/*      → tests/mocks/google.ts      (구글 OAuth·Drive·Gmail 흉내 — 구글 계정 연결)
 *   POST /__mock/state {service, mode, ...}     → 서비스별 동작 모드 변경 (실패 시뮬레이션 등)
 *   GET  /__mock/log?service=…                  → 받은 요청 기록 (검증용)
 *   GET  /health
 *
 * 실행: npx tsx tests/mocks/server.ts  (PORT 환경 변수, 기본 3901)
 */
import http from "node:http";
import { handleAnthropic } from "./anthropic";
import { handleHiggsfield } from "./higgsfield";
import { handleStt } from "./stt";
import { handleGoogle } from "./google";
import { mockState, readBody, sendJson, type MockRequest } from "./shared";

const PORT = Number(process.env.PORT ?? 3901);

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
    if (url.pathname === "/health") return sendJson(res, 200, { ok: true });
    if (url.pathname === "/__mock/state" && req.method === "POST") {
      const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as { service: string; [k: string]: unknown };
      mockState[body.service] = { ...(mockState[body.service] ?? {}), ...body };
      return sendJson(res, 200, { ok: true, state: mockState[body.service] });
    }
    if (url.pathname === "/__mock/reset" && req.method === "POST") {
      for (const k of Object.keys(mockState)) delete mockState[k];
      for (const k of Object.keys(mockLog)) delete mockLog[k];
      return sendJson(res, 200, { ok: true });
    }
    if (url.pathname === "/__mock/log") {
      const service = url.searchParams.get("service") ?? "";
      return sendJson(res, 200, { requests: mockLog[service] ?? [] });
    }
    const [, service, ...rest] = url.pathname.split("/");
    const mreq: MockRequest = { method: req.method ?? "GET", path: "/" + rest.join("/"), url, headers: req.headers, body: await readBody(req), port: PORT };
    (mockLog[service!] ??= []).push({ method: mreq.method, path: mreq.path, at: Date.now(), size: mreq.body.length });
    if (service === "anthropic") return await handleAnthropic(mreq, res);
    if (service === "higgsfield") return await handleHiggsfield(mreq, res);
    if (service === "stt") return await handleStt(mreq, res);
    if (service === "google") return await handleGoogle(mreq, res);
    sendJson(res, 404, { error: "unknown mock service" });
  } catch (err) {
    console.error("[mock]", err);
    sendJson(res, 500, { error: String(err) });
  }
});

const mockLog: Record<string, Array<{ method: string; path: string; at: number; size: number }>> = {};

server.listen(PORT, "127.0.0.1", () => console.log(`[mock] listening on ${PORT}`));
