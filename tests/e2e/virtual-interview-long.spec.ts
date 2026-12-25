import fs from "node:fs";
import path from "node:path";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { createProjectViaApi } from "./helpers";

/**
 * 화상 답변 — 실제 시간 장시간 답변 시험(선택 실행).
 * 답변 시간 600초 질문에 E2E_LONG_VIDEO_SEC(기본 330초) 동안 실제로 녹화한 뒤 '답변 마치기' → 올리기 → 준비(길이 확인) → 받아쓰기까지.
 * 설정·실행은 tests/e2e/live-recording-long.spec.ts 머리말과 같다(playwright.long.config.ts — 녹화가 수십 MB 라 올리기 한도를 넓힌다).
 */

const LONG_SEC = Number(process.env.E2E_LONG_VIDEO_SEC ?? (process.env.E2E_LONG_SEC ? 330 : 0));
const FAKE_AUDIO = process.env.E2E_FAKE_AUDIO;
const LOG_DIR = process.env.E2E_LONG_LOG;

test.skip(!LONG_SEC, "E2E_LONG_SEC 또는 E2E_LONG_VIDEO_SEC 를 줄 때만 도는 장시간 시험이에요");

test.use({
  channel: process.env.E2E_CHROME ? "chrome" : undefined,
  launchOptions: {
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", ...(FAKE_AUDIO ? [`--use-file-for-fake-audio-capture=${FAKE_AUDIO}`] : [])],
  },
});

interface Pack {
  sessions: Array<{ id: string; runs: Array<{ status: string; answers: Array<{ mediaId: string | null }> }> }>;
}

interface MediaDto {
  status: string;
  sizeBytes: number;
  durationMs: number | null;
  kind: string;
  ext: string;
  error: { code: string; message: string } | null;
  transcription: { status: string | null };
}

async function answerMedia(request: APIRequestContext, projectId: string): Promise<MediaDto | null> {
  const res = await request.get(`/api/projects/${projectId}/interviews`);
  expect(res.ok()).toBeTruthy();
  const mediaId = ((await res.json()) as Pack).sessions[0]?.runs[0]?.answers[0]?.mediaId;
  if (!mediaId) return null;
  const m = await request.get(`/api/media/${mediaId}`);
  if (!m.ok()) return null;
  return ((await m.json()) as { media: MediaDto }).media;
}

test(`화상 답변 장시간(${LONG_SEC}초, 답변 시간 600초): 끊기지 않고 보내져 준비·받아쓰기까지`, async ({ page, request }) => {
  test.setTimeout((LONG_SEC + 420) * 1000);
  const projectId = await createProjectViaApi(request, "장시간 화상 답변");
  const saved = await request.post(`/api/projects/${projectId}/interviews`, {
    data: { title: "장시간 답변", intro: "", questions: [{ prompt: "지금 하시는 일을 자세히 소개해 주세요", limitSec: 600 }] },
  });
  expect(saved.ok()).toBeTruthy();
  const sessionId = ((await saved.json()) as { sessions: Array<{ id: string }> }).sessions[0]!.id;
  const invite = await request.post(`/api/projects/${projectId}/interviews/${sessionId}/invites`, { data: { days: 1, once: true } });
  const token = ((await invite.json()) as { token: string }).token;

  await page.addInitScript(() => {
    const probe = { chunks: 0, bytes: 0, events: [] as string[] };
    (window as unknown as { __probe: typeof probe }).__probe = probe;
    const MR = window.MediaRecorder;
    class ProbeRecorder extends MR {
      constructor(stream: MediaStream, opts?: MediaRecorderOptions) {
        super(stream, opts);
        probe.events.push(`new ${opts?.mimeType ?? ""} v=${opts?.videoBitsPerSecond ?? ""} a=${opts?.audioBitsPerSecond ?? ""}`);
        this.addEventListener("dataavailable", (e) => {
          probe.chunks += 1;
          probe.bytes += (e as BlobEvent).data?.size ?? 0;
        });
        this.addEventListener("stop", () => probe.events.push("stop"));
        this.addEventListener("error", () => probe.events.push("error"));
      }
    }
    window.MediaRecorder = ProbeRecorder as typeof MediaRecorder;
  });
  const uploads: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.includes("/answers") || u.pathname.includes("/api/blob")) uploads.push(`${r.method()} ${u.pathname.replace(/\/i\/[^/]+/, "/i/:token")}`);
  });

  await page.goto(`/i/${token}`);
  await page.getByTestId("interview-name").fill("김응답");
  await page.getByTestId("interview-consent").check();
  await page.getByTestId("interview-join").click();
  await expect(page.getByTestId("interview-preview")).toBeVisible();
  await page.getByTestId("interview-start").click();
  await expect(page.getByTestId("interview-timer")).toContainText("10:00");

  const samples: Array<{ atSec: number; timer: string | null; recordError: number }> = [];
  const started = Date.now();
  let next = 30;
  while ((Date.now() - started) / 1000 < LONG_SEC) {
    await page.waitForTimeout(Math.max(0, Math.min(next * 1000 - (Date.now() - started), LONG_SEC * 1000 - (Date.now() - started))));
    const s = {
      atSec: Math.round((Date.now() - started) / 1000),
      timer: await page.getByTestId("interview-timer").textContent().catch(() => null),
      recordError: await page.getByTestId("interview-record-error").count(),
    };
    samples.push(s);
    console.log(`[video] ${JSON.stringify(s)}`);
    expect(s.recordError, `${s.atSec}초에 녹화 오류`).toBe(0);
    next += 30;
  }
  const t0 = Date.now();
  await page.getByTestId("interview-next").click();
  await expect(page.getByTestId("interview-done")).toBeVisible({ timeout: 240_000 });
  const sendSec = Math.round((Date.now() - t0) / 1000);
  const probe = await page.evaluate(() => (window as unknown as { __probe: unknown }).__probe);

  let media: MediaDto | null = null;
  await expect
    .poll(
      async () => {
        media = await answerMedia(request, projectId);
        if (media?.status === "failed") return `failed:${media.error?.code}`;
        return media?.status === "ready" ? (media.transcription.status ?? "ready") : (media?.status ?? null);
      },
      { timeout: 300_000, intervals: [2_000] },
    )
    .toBe("completed");
  const m = media as MediaDto | null;
  const result = { recordedSec: LONG_SEC, sendSec, probe, uploads, media: m, samples };
  console.log(`[video] RESULT ${JSON.stringify({ ...result, samples: undefined })}`);
  if (LOG_DIR) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.writeFileSync(path.join(LOG_DIR, "video-result.json"), JSON.stringify(result, null, 2));
  }
  expect(m?.kind).toBe("video");
  expect(m?.durationMs ?? 0).toBeGreaterThanOrEqual((LONG_SEC - 5) * 1000);
});
