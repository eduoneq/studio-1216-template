import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

// 라우트의 apiRoute() 는 요청 범위에서만 동작하는 connection() 을 부른다 — 단위 테스트에서는 바로 통과시킨다
vi.mock("next/server", () => ({ connection: async () => undefined }));

import { PUT as saveTranscriptRoute } from "@/app/api/media/[mediaId]/transcript/route";
import { POST as createProjectRoute } from "@/app/api/projects/route";
import { DEFAULT_JSON_MAX_BYTES, readJson } from "@/lib/server/http";
import { AppError } from "@/lib/server/errors";
import { getTranscriptDTO } from "@/lib/transcripts/repo";
import { SAMPLE_SEGMENTS, seedProject } from "./helpers";

/**
 * SEC-4 — JSON 본문 크기 제한. Content-Length 로 먼저 막고, 길이를 알리지 않는(chunked) 본문은 읽으면서 세다가 멈춘다.
 */

const Any = z.unknown();
const url = "http://127.0.0.1/api/test";

/** 64KB 조각을 total 바이트까지 내보내는 스트림 — 얼마나 읽혔는지·취소되었는지 기록 */
function trackedStream(total: number, chunk = 64 * 1024) {
  const state = { pulled: 0, canceled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      if (state.pulled * chunk >= total) {
        c.close();
        return;
      }
      state.pulled += 1;
      // 큰 JSON 문자열의 일부처럼 보이게
      c.enqueue(new TextEncoder().encode((state.pulled === 1 ? '{"title":"' : "") + "가".repeat(Math.floor(chunk / 3))));
    },
    cancel() {
      state.canceled = true;
    },
  });
  return { stream, state };
}

async function errorOf(p: Promise<unknown>): Promise<AppError> {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(AppError);
  return e as AppError;
}

describe("SEC-4 readJson 본문 한도", () => {
  it("기본 한도는 1MB", () => {
    expect(DEFAULT_JSON_MAX_BYTES).toBe(1024 * 1024);
  });

  it("Content-Length 가 한도를 넘으면 본문을 읽지 않고 413", async () => {
    const { stream, state } = trackedStream(10 * 1024 * 1024);
    const req = new Request(url, { method: "POST", body: stream, duplex: "half", headers: { "content-length": String(10 * 1024 * 1024) } } as RequestInit);
    const err = await errorOf(readJson(req, Any));
    expect(err.status).toBe(413);
    expect(err.code).toBe("PAYLOAD_TOO_LARGE");
    expect(err.message).toContain("1MB");
    // 스트림 생성 시 미리 당겨 오는 한 조각 외에는 읽지 않았다
    expect(state.pulled).toBeLessThanOrEqual(1);
  });

  it("길이를 알리지 않는 본문(chunked)은 한도를 넘는 순간 스트림을 취소하고 413", async () => {
    const { stream, state } = trackedStream(50 * 1024 * 1024);
    const req = new Request(url, { method: "POST", body: stream, duplex: "half" } as RequestInit);
    expect(req.headers.get("content-length")).toBeNull();
    const err = await errorOf(readJson(req, Any, { maxBytes: 256 * 1024 }));
    expect(err.status).toBe(413);
    expect(err.message).toContain("256KB");
    expect(state.canceled).toBe(true);
    // 50MB 중 한도(256KB) 언저리까지만 읽었다
    expect(state.pulled * 64 * 1024).toBeLessThan(512 * 1024);
  });

  it("한도 안의 본문은 그대로 읽는다 (한글 포함), 잘못된 JSON 은 400", async () => {
    const ok = await readJson(new Request(url, { method: "POST", body: JSON.stringify({ title: "김대표 인터뷰" }) }), z.object({ title: z.string() }));
    expect(ok.title).toBe("김대표 인터뷰");
    const bad = await errorOf(readJson(new Request(url, { method: "POST", body: "{not json" }), Any));
    expect([bad.status, bad.code]).toEqual([400, "BAD_JSON"]);
    const badLen = await errorOf(readJson(new Request(url, { method: "POST", body: "{}", headers: { "content-length": "abc" } }), Any));
    expect(badLen.status).toBe(400);
  });

  it("일반 JSON 라우트(프로젝트 만들기)는 1MB 를 넘는 본문을 413 으로 거절한다", async () => {
    const body = JSON.stringify({ title: "큰 본문", description: "x".repeat(2 * 1024 * 1024) });
    const res = await createProjectRoute(new Request(url, { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": String(body.length) }, body }), undefined as never);
    expect(res.status).toBe(413);
    const chunked = trackedStream(5 * 1024 * 1024);
    const res2 = await createProjectRoute(new Request(url, { method: "POST", body: chunked.stream, duplex: "half" } as RequestInit), undefined as never);
    expect(res2.status).toBe(413);
    expect(chunked.state.canceled).toBe(true);
  });
});

describe("SEC-4 전사본 저장 — 크지만 끝이 있는 한도", () => {
  const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });
  const put = (body: string, headers: Record<string, string> = {}) =>
    new Request(url, { method: "PUT", headers: { "Content-Type": "application/json", ...headers }, body });

  it("1MB 를 넘는 정상 전사본(긴 녹음)은 저장된다", async () => {
    const { media, transcript } = seedProject({ segments: SAMPLE_SEGMENTS, durationMs: 10 * 3600_000 });
    // 3,000 구간 × 약 600바이트(한글 200자) ≈ 1.8MB
    const segments = Array.from({ length: 3000 }, (_, i) => ({ startMs: i * 1000, endMs: i * 1000 + 900, speaker: "김대표", text: `${i}번째 문장 `.padEnd(200, "가") }));
    const body = JSON.stringify({ baseVersion: transcript!.version, segments });
    expect(Buffer.byteLength(body)).toBeGreaterThan(DEFAULT_JSON_MAX_BYTES);
    const res = await saveTranscriptRoute(put(body), p({ mediaId: media.id }));
    expect(res.status).toBe(200);
    expect(getTranscriptDTO(media.id)!.segments).toHaveLength(3000);
  });

  it("전체 글자 수 200만 자를 넘으면 검증 오류, 24MB 를 넘는 본문은 413", async () => {
    const { media, transcript } = seedProject({ segments: SAMPLE_SEGMENTS, durationMs: 10 * 3600_000 });
    const segments = Array.from({ length: 250 }, (_, i) => ({ startMs: i * 1000, endMs: i * 1000 + 900, speaker: null, text: "a".repeat(9000) }));
    const tooMuchText = await saveTranscriptRoute(put(JSON.stringify({ baseVersion: transcript!.version, segments })), p({ mediaId: media.id }));
    expect(tooMuchText.status).toBe(400);
    expect(((await tooMuchText.json()) as { error: { code: string } }).error.code).toBe("VALIDATION");

    const huge = await saveTranscriptRoute(put("{}", { "Content-Length": String(30 * 1024 * 1024) }), p({ mediaId: media.id }));
    expect(huge.status).toBe(413);
  });
});
