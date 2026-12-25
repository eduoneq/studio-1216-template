import { afterEach, describe, expect, it, vi } from "vitest";

// 라우트의 apiRoute()·Blob 토큰 라우트는 요청 범위에서만 동작하는 connection() 을 부른다 — 단위 테스트에서는 바로 통과시킨다
vi.mock("next/server", () => ({ connection: async () => undefined }));
// 올리기 경로의 Vercel 분기(process.env.VERCEL)만 보려는 시험 — DB 는 테스트 SQLite 를 그대로 쓴다(Vercel 의 'Postgres 필요' 가드만 비켜 간다)
vi.mock("@/lib/db/client", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/db/client")>();
  return {
    ...mod,
    getDb: () => {
      const v = process.env.VERCEL;
      delete process.env.VERCEL;
      try {
        return mod.getDb();
      } finally {
        if (v !== undefined) process.env.VERCEL = v;
      }
    },
  };
});

import { POST as createSlotRoute } from "@/app/api/projects/[projectId]/media/route";
import { POST as blobTokenRoute } from "@/app/api/blob/upload/route";
import { formatAnswerLimit, totalAnswerLimit } from "@/lib/interview/answer-time";
import { ANSWER_AUDIO_BITS_PER_SECOND, ANSWER_VIDEO_BITS_PER_SECOND } from "@/lib/interview/recording-format";
import { LIVE_AUDIO_BITS_PER_SECOND, liveFileName } from "@/lib/live/audio-format";
import { AUTO_CONTINUE_MAX, interruptCause, isStalled, LIVE_STALL_MS, shouldAutoContinue } from "@/lib/live/recorder-health";
import { createScreenKeeper, type WakeLockLike, type WakeLockSentinelLike } from "@/lib/live/screen-keeper";
import { createProject } from "@/lib/projects/repo";
import { SERVERLESS_BODY_LIMIT } from "@/lib/server/storage";
import type { MediaDTO } from "@/lib/types";

/**
 * 녹음이 몇 분 뒤 끊기는 결함(바로 녹음·화상 답변) 회귀 시험 —
 * 화면 꺼짐 방지 다시 요청, 녹음기 멈춤 판단·자동 이어 가기 한도, 이어 녹음 파일 이름, 답변 시간 표시,
 * 그리고 4.5MB 를 넘는 바로 녹음이 Vercel 에서 Blob 직접 올리기로 가는지(올리기 경로).
 */

/** 브라우저 Wake Lock 흉내 — 요청마다 잠금을 주고, 테스트가 브라우저처럼 잠금을 놓을 수 있다 */
function fakeWakeLock() {
  const sentinels: Array<WakeLockSentinelLike & { fire(): void }> = [];
  let reject = false;
  const api: WakeLockLike = {
    async request() {
      if (reject) throw new DOMException("배터리 절약", "NotAllowedError");
      const listeners: Array<() => void> = [];
      const s = {
        released: false,
        async release() {
          if (s.released) return;
          s.released = true;
          for (const l of listeners) l();
        },
        addEventListener(_type: "release", l: () => void) {
          listeners.push(l);
        },
        /** 브라우저가 스스로 놓음(페이지가 가려짐) */
        fire() {
          s.released = true;
          for (const l of listeners) l();
        },
      };
      sentinels.push(s);
      return s;
    },
  };
  return { api, sentinels, rejectNext: (v: boolean) => (reject = v) };
}

describe("화면 꺼짐 방지(createScreenKeeper)", () => {
  it("브라우저가 잠금을 놓으면(다른 앱에 다녀옴) 페이지가 다시 보일 때 다시 요청한다", async () => {
    const wl = fakeWakeLock();
    let visible = true;
    const keeper = createScreenKeeper({ api: () => wl.api, visible: () => visible });
    await keeper.hold();
    expect(keeper.held).toBe(true);
    expect(wl.sentinels).toHaveLength(1);

    // 다른 앱으로 감 → 브라우저가 잠금을 놓는다
    visible = false;
    wl.sentinels[0]!.fire();
    expect(keeper.held).toBe(false);
    await keeper.refresh(); // 가려진 동안은 요청하지 않는다
    expect(wl.sentinels).toHaveLength(1);

    // 돌아옴 → 다시 요청(예전 코드는 놓인 잠금을 쥐고 있다고 여겨 다시 요청하지 않았다)
    visible = true;
    await keeper.refresh();
    expect(wl.sentinels).toHaveLength(2);
    expect(keeper.held).toBe(true);
    // 쥐고 있으면 또 요청하지 않는다
    await keeper.refresh();
    expect(wl.sentinels).toHaveLength(2);
  });

  it("사건 없이 released 만 바뀐 잠금도 놓인 것으로 보고 다시 요청한다", async () => {
    const wl = fakeWakeLock();
    const keeper = createScreenKeeper({ api: () => wl.api, visible: () => true });
    await keeper.hold();
    (wl.sentinels[0] as { released: boolean }).released = true;
    await keeper.refresh();
    expect(wl.sentinels).toHaveLength(2);
  });

  it("녹음을 마치면 놓고, 기다리는 사이 마쳤으면 받은 잠금도 바로 놓는다", async () => {
    const wl = fakeWakeLock();
    const keeper = createScreenKeeper({ api: () => wl.api, visible: () => true });
    await keeper.hold();
    keeper.release();
    expect(wl.sentinels[0]!.released).toBe(true);
    expect(keeper.held).toBe(false);
    await keeper.refresh(); // 마친 뒤에는 다시 요청하지 않는다
    expect(wl.sentinels).toHaveLength(1);

    const late = keeper.hold();
    keeper.release();
    await late;
    expect(wl.sentinels[1]!.released).toBe(true);
    expect(keeper.held).toBe(false);
  });

  it("Wake Lock 이 없거나 거절돼도 오류 없이 넘어간다(녹음은 그대로)", async () => {
    await expect(createScreenKeeper({ api: () => null, visible: () => true }).hold()).resolves.toBeUndefined();
    const wl = fakeWakeLock();
    wl.rejectNext(true);
    const keeper = createScreenKeeper({ api: () => wl.api, visible: () => true });
    await expect(keeper.hold()).resolves.toBeUndefined();
    expect(keeper.held).toBe(false);
    wl.rejectNext(false);
    await keeper.refresh();
    expect(keeper.held).toBe(true);
  });
});

describe("녹음기 상태 판단(recorder-health)", () => {
  it("조각이 기준 시간 넘게 오지 않으면 멈춘 것으로 본다", () => {
    const base = { lastDataAtMs: 1_000, sinceMs: 0, visible: true, muted: false };
    expect(isStalled({ ...base, nowMs: 1_000 + LIVE_STALL_MS - 1 })).toBe(false);
    expect(isStalled({ ...base, nowMs: 1_000 + LIVE_STALL_MS + 1 })).toBe(true);
  });

  it("화면이 가려져 있거나 마이크가 음소거된 동안은 판단하지 않고, 돌아온 때부터 다시 센다", () => {
    const now = 100_000;
    expect(isStalled({ nowMs: now, lastDataAtMs: 0, sinceMs: 0, visible: false, muted: false })).toBe(false);
    expect(isStalled({ nowMs: now, lastDataAtMs: 0, sinceMs: 0, visible: true, muted: true })).toBe(false);
    // 화면이 막 돌아왔다(sinceMs) — 조각이 오래전이어도 바로 멈춤으로 보지 않는다
    expect(isStalled({ nowMs: now, lastDataAtMs: 0, sinceMs: now - 2_000, visible: true, muted: false })).toBe(false);
    expect(isStalled({ nowMs: now, lastDataAtMs: 0, sinceMs: now - LIVE_STALL_MS - 1, visible: true, muted: false })).toBe(true);
  });

  it("1분 안에 여러 번 끊기면 자동으로 이어 가지 않는다", () => {
    const t = 1_000_000;
    expect(shouldAutoContinue([t], t)).toBe(true);
    expect(shouldAutoContinue([t - 30_000, t], t)).toBe(true);
    const burst = Array.from({ length: AUTO_CONTINUE_MAX }, (_, i) => t - i * 10_000);
    expect(shouldAutoContinue(burst, t)).toBe(false);
    // 오래된 끊김은 세지 않는다
    expect(shouldAutoContinue([t - 10 * 60_000, t - 5 * 60_000, t], t)).toBe(true);
  });

  it("끊긴 까닭은 담당자가 알아들을 말로", () => {
    expect(interruptCause("track")).toBe("마이크 연결이 끊겨서");
    expect(interruptCause("recorder")).toBe("녹음이 저절로 멈춰서");
    expect(interruptCause("stalled")).toBe("녹음이 이어지지 않아서");
  });
});

describe("이어서 녹음한 파일 이름 · 답변 시간 표시 · 녹화 크기", () => {
  it("두 번째 파일부터 '이어서 N' 을 붙인다", () => {
    const at = new Date(2026, 11, 23, 17, 8).getTime();
    expect(liveFileName(at, "weba")).toBe("바로 녹음 2026-12-23 17-08.weba");
    expect(liveFileName(at, "weba", 1)).toBe("바로 녹음 2026-12-23 17-08.weba");
    expect(liveFileName(at, "m4a", 2)).toBe("바로 녹음 2026-12-23 17-08 이어서 2.m4a");
  });

  it("답변 시간을 분·초로", () => {
    expect(formatAnswerLimit(90)).toBe("1분 30초");
    expect(formatAnswerLimit(600)).toBe("10분");
    expect(formatAnswerLimit(45)).toBe("45초");
    expect(formatAnswerLimit(Number.NaN)).toBe("0초");
    expect(totalAnswerLimit([{ limitSec: 90 }, { limitSec: 300 }, { limitSec: Number.NaN }])).toBe(390);
  });

  it("화상 답변 녹화 비트레이트 상한 — 10분 답이 200MB 를 넘지 않는다", () => {
    const tenMinutesBytes = ((ANSWER_VIDEO_BITS_PER_SECOND + ANSWER_AUDIO_BITS_PER_SECOND) * 600) / 8;
    expect(tenMinutesBytes).toBeLessThan(200 * 1024 * 1024);
  });

  it("바로 녹음 64kbps 는 4.5MB 에 약 9분 — '3~5분' 끊김은 크기 경계와 맞지 않는다", () => {
    const secondsAtLimit = (SERVERLESS_BODY_LIMIT * 8) / LIVE_AUDIO_BITS_PER_SECOND;
    expect(secondsAtLimit / 60).toBeGreaterThan(9);
  });
});

// ───────────────────────── 올리기 경로(Vercel Blob) ─────────────────────────

const base = "http://127.0.0.1";
const params = <T extends Record<string, string>>(v: T) => ({ params: Promise.resolve(v) });
const FAKE_BLOB_TOKEN = "vercel_blob_rw_teststore123_secretsecretsecret";

async function createSlot(projectId: string, body: Record<string, unknown>) {
  const res = await createSlotRoute(
    new Request(`${base}/api/projects/${projectId}/media`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    params({ projectId }),
  );
  return { status: res.status, json: (await res.json()) as { media: MediaDTO; uploadMode: string | null; uploadUrl: string | null; blobPath: string | null } };
}

afterEach(() => {
  delete process.env.VERCEL;
  delete process.env.BLOB_READ_WRITE_TOKEN;
});

describe("바로 녹음 올리기 경로 — 크기와 Vercel Blob", () => {
  const LIVE = (size: number) => ({ name: "바로 녹음 2026-12-23 17-08.weba", size, type: "audio/webm", source: "live", markers: [] });

  it("Vercel + Blob: 4.5MB 를 넘는 바로 녹음(10분 · 약 4.8MB)도 Blob 직접 올리기로 간다", async () => {
    process.env.VERCEL = "1";
    process.env.BLOB_READ_WRITE_TOKEN = FAKE_BLOB_TOKEN;
    const project = createProject({ title: "긴 바로 녹음" });
    for (const size of [400_000, 4_838_278, 60_000_000]) {
      const { status, json } = await createSlot(project.id, LIVE(size));
      expect(status).toBe(201);
      expect(json.media.status).toBe("pending");
      expect(json).toMatchObject({ uploadMode: "blob", uploadUrl: null });
      expect(json.blobPath).toBe(`studio/media/${project.id}/${json.media.id}/original.weba`);
    }
  });

  it("Vercel 인데 Blob 이 없으면 4.5MB 넘는 녹음은 '연결 필요'로 남고, 넘지 않으면 서버로 바로 올린다", async () => {
    process.env.VERCEL = "1";
    const project = createProject({ title: "Blob 없음" });
    const big = await createSlot(project.id, LIVE(SERVERLESS_BODY_LIMIT + 1));
    expect(big.json.media.status).toBe("failed");
    expect(big.json.media.error?.code).toBe("NEEDS_BLOB");
    expect(big.json.uploadMode).toBeNull();
    const small = await createSlot(project.id, LIVE(SERVERLESS_BODY_LIMIT));
    expect(small.json).toMatchObject({ uploadMode: "put", uploadUrl: `/api/media/${small.json.media.id}/upload` });
  });

  it("자체 서버(Vercel 아님)는 크기와 관계없이 서버로 바로 올린다", async () => {
    const project = createProject({ title: "자체 서버" });
    const { json } = await createSlot(project.id, LIVE(60_000_000));
    expect(json.uploadMode).toBe("put");
  });

  it("Blob 토큰: 바로 녹음(.weba) 자리에 올리기 한도까지 토큰을 주고, 다른 경로는 거절한다", async () => {
    process.env.VERCEL = "1";
    process.env.BLOB_READ_WRITE_TOKEN = FAKE_BLOB_TOKEN;
    const project = createProject({ title: "Blob 토큰" });
    const { json } = await createSlot(project.id, LIVE(4_838_278));
    const ask = (pathname: string) =>
      blobTokenRoute(
        new Request(`${base}/api/blob/upload`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "blob.generate-client-token", payload: { pathname, clientPayload: JSON.stringify({ mediaId: json.media.id }), multipart: false } }),
        }),
      );
    const ok = await ask(json.blobPath!);
    expect(ok.status).toBe(200);
    const token = ((await ok.json()) as { clientToken: string }).clientToken;
    expect(token.startsWith("vercel_blob_client_teststore123_")).toBe(true);
    const encoded = token.split("_")[4]!;
    const payload = JSON.parse(Buffer.from(Buffer.from(encoded, "base64").toString().split(".")[1]!, "base64").toString()) as { pathname: string; maximumSizeInBytes: number; allowOverwrite: boolean };
    expect(payload.pathname).toBe(json.blobPath);
    expect(payload.maximumSizeInBytes).toBeGreaterThanOrEqual(1024 * 1024 * 1024);
    expect(payload.allowOverwrite).toBe(true);

    const wrong = await ask(`studio/media/${project.id}/${json.media.id}/original.mp3`);
    expect(wrong.status).toBe(400);
  });
});
