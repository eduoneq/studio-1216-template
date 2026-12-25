import type http from "node:http";

export interface MockRequest {
  method: string;
  /** 서비스 접두사를 뺀 경로 (예: /v1/messages) */
  path: string;
  url: URL;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  port: number;
}

/** 서비스별 모드 — POST /__mock/state 로 테스트가 바꾼다 */
export const mockState: Record<string, Record<string, unknown> | undefined> = {};

export function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export function sendJson(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

export function notImplemented(res: http.ServerResponse, service: string): void {
  sendJson(res, 501, { error: `${service} mock not implemented` });
}
