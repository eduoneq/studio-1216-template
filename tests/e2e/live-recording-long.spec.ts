import fs from "node:fs";
import path from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProjectViaApi } from "./helpers";

/**
 * 바로 녹음 — 실제 시간 장시간 녹음 시험(선택 실행).
 *
 * 녹음 길이를 바꿔 끼울 수 없으므로(MediaRecorder 는 실제 시간으로만 녹음한다) 기본 E2E 에서는 건너뛰고,
 * E2E_LONG_SEC 를 주면 그 길이(초)만큼 실제로 녹음한 뒤 마치기 → 올리기 → 준비(길이 확인) → 받아쓰기 → 정리 시작까지 확인한다.
 * 실시간 자막을 켠 상태·끈 상태를 함께(병렬) 돌린다.
 *
 *   E2E_LONG_SEC=630 E2E_FAKE_AUDIO=/abs/speech.wav E2E_CHROME=1 \
 *   E2E_PORT=3470 E2E_MOCK_PORT=3471 npx playwright test -c playwright.long.config.ts live-recording-long --workers=3
 *
 * - E2E_FAKE_AUDIO: 가짜 마이크로 쓸 WAV(반복 재생). 없으면 Chrome 기본 삐 소리.
 * - E2E_CHROME=1: 설치된 정식 Chrome(실제 브라우저 서버 자막). 없으면 번들 Chromium(서버 자막이 network 오류로 멈춤 — 자막 오류에도 녹음이 이어지는지 보는 시험이 된다).
 * - E2E_LONG_LOG: 30초마다 적은 상태 기록(JSON)을 둘 폴더.
 */

const LONG_SEC = Number(process.env.E2E_LONG_SEC ?? 0);
const FAKE_AUDIO = process.env.E2E_FAKE_AUDIO;
const LOG_DIR = process.env.E2E_LONG_LOG;

test.skip(!LONG_SEC, "E2E_LONG_SEC 를 줄 때만 도는 장시간 시험이에요");
test.describe.configure({ mode: "parallel" });

test.use({
  channel: process.env.E2E_CHROME ? "chrome" : undefined,
  launchOptions: {
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", ...(FAKE_AUDIO ? [`--use-file-for-fake-audio-capture=${FAKE_AUDIO}`] : [])],
  },
});

/** 녹음기·마이크·음성 인식 사건을 기록한다(앱 코드는 건드리지 않고 브라우저 API 를 감싼다) */
async function instrument(page: Page) {
  await page.addInitScript(() => {
    const t0 = performance.now();
    const probe = {
      events: [] as Array<{ t: number; what: string; detail?: string }>,
      chunks: 0,
      bytes: 0,
      lastChunkAt: 0,
      recorders: 0,
      srStarts: 0,
      srEnds: 0,
      srErrors: {} as Record<string, number>,
      tracks: [] as MediaStreamTrack[],
    };
    const now = () => Math.round((performance.now() - t0) / 100) / 10;
    const log = (what: string, detail?: string) => probe.events.push({ t: now(), what, detail });
    (window as unknown as { __probe: typeof probe }).__probe = probe;

    const md = navigator.mediaDevices;
    if (md?.getUserMedia) {
      const orig = md.getUserMedia.bind(md);
      md.getUserMedia = async (c) => {
        const s = await orig(c);
        for (const tr of s.getTracks()) {
          probe.tracks.push(tr);
          log("track:open", tr.kind);
          tr.addEventListener("ended", () => log("track:ended", tr.kind));
          tr.addEventListener("mute", () => log("track:mute", tr.kind));
          tr.addEventListener("unmute", () => log("track:unmute", tr.kind));
        }
        return s;
      };
    }

    const MR = window.MediaRecorder;
    if (MR) {
      class ProbeRecorder extends MR {
        constructor(stream: MediaStream, opts?: MediaRecorderOptions) {
          super(stream, opts);
          probe.recorders += 1;
          log("recorder:new", `${opts?.mimeType ?? ""} a=${opts?.audioBitsPerSecond ?? ""} v=${opts?.videoBitsPerSecond ?? ""}`);
          this.addEventListener("dataavailable", (e) => {
            const size = (e as BlobEvent).data?.size ?? 0;
            probe.chunks += 1;
            probe.bytes += size;
            probe.lastChunkAt = now();
          });
          this.addEventListener("start", () => log("recorder:start", this.mimeType));
          this.addEventListener("stop", () => log("recorder:stop"));
          this.addEventListener("error", () => log("recorder:error"));
          this.addEventListener("pause", () => log("recorder:pause"));
          this.addEventListener("resume", () => log("recorder:resume"));
        }
      }
      window.MediaRecorder = ProbeRecorder as typeof MediaRecorder;
    }

    const w = window as unknown as Record<string, unknown>;
    const SR = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as (new () => EventTarget) | undefined;
    if (SR) {
      class ProbeRecognition extends SR {
        constructor() {
          super();
          this.addEventListener("start", () => {
            probe.srStarts += 1;
          });
          this.addEventListener("end", () => {
            probe.srEnds += 1;
            const mic = probe.tracks.find((tr) => tr.kind === "audio" && tr.readyState === "live");
            if (probe.srEnds <= 3 || probe.srEnds % 20 === 0) log("sr:end", `n=${probe.srEnds} micLive=${Boolean(mic)}`);
          });
          this.addEventListener("error", (e) => {
            const code = (e as unknown as { error?: string }).error ?? "?";
            probe.srErrors[code] = (probe.srErrors[code] ?? 0) + 1;
            if (probe.srErrors[code] <= 3) log("sr:error", code);
          });
        }
      }
      w.SpeechRecognition = ProbeRecognition;
      w.webkitSpeechRecognition = ProbeRecognition;
    }
  });
}

interface ProbeSample {
  atSec: number;
  phase: string | null;
  timer: string | null;
  chunks: number;
  bytes: number;
  lastChunkAt: number;
  liveTracks: number;
  srStarts: number;
  srEnds: number;
  srErrors: Record<string, number>;
  captions: string | null;
  captionLines: number;
  captionInterim: number;
}

async function sample(page: Page, atSec: number): Promise<ProbeSample> {
  const p = await page.evaluate(() => {
    const pr = (window as unknown as { __probe: { chunks: number; bytes: number; lastChunkAt: number; srStarts: number; srEnds: number; srErrors: Record<string, number>; tracks: MediaStreamTrack[] } }).__probe;
    return {
      chunks: pr.chunks,
      bytes: pr.bytes,
      lastChunkAt: pr.lastChunkAt,
      liveTracks: pr.tracks.filter((t) => t.readyState === "live").length,
      srStarts: pr.srStarts,
      srEnds: pr.srEnds,
      srErrors: pr.srErrors,
      captionLines: document.querySelectorAll("[data-testid=live-caption-lines] [role=log] > *").length,
      captionInterim: document.querySelector("[data-testid=live-caption-lines] [data-interim=true]")?.textContent?.length ?? 0,
    };
  });
  return {
    atSec,
    phase: await page.getByTestId("live-phase").textContent().catch(() => null),
    timer: await page.getByTestId("live-timer").textContent().catch(() => null),
    captions: await page.getByTestId("live-captions").getAttribute("data-engine").catch(() => null),
    ...p,
  };
}

async function probeEvents(page: Page) {
  return page.evaluate(() => (window as unknown as { __probe: { events: unknown[] } }).__probe.events);
}

function writeLog(name: string, data: unknown) {
  if (!LOG_DIR) return;
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.writeFileSync(path.join(LOG_DIR, `${name}.json`), JSON.stringify(data, null, 2));
}

interface MediaItem {
  id: string;
  originalName: string;
  status: string;
  sizeBytes: number;
  durationMs: number | null;
  source: string;
  error: { code: string; message: string } | null;
  transcription: { status: string | null };
}

async function mediaList(request: APIRequestContext, projectId: string): Promise<MediaItem[]> {
  const res = await request.get(`/api/projects/${projectId}/media`);
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { media: MediaItem[] }).media;
}

for (const captionsOn of [true, false]) {
  const label = captionsOn ? "captions-on" : "captions-off";
  test(`바로 녹음 장시간(${LONG_SEC}초, 실시간 자막 ${captionsOn ? "켬" : "끔"}): 끊기지 않고 올라가 준비·받아쓰기·정리까지`, async ({ page, request }) => {
    test.setTimeout((LONG_SEC + 420) * 1000);
    const projectId = await createProjectViaApi(request, `장시간 바로 녹음 ${label}`);
    await instrument(page);
    const uploads: string[] = [];
    page.on("request", (r) => {
      const u = r.url();
      if (/\/api\/media\/[^/]+\/upload/.test(u) || u.includes("/api/blob/upload") || u.includes("vercel")) uploads.push(`${r.method()} ${new URL(u).pathname}`);
    });
    let uploadMode: string | null = null;
    page.on("response", async (r) => {
      if (r.request().method() === "POST" && /\/api\/projects\/[^/]+\/media$/.test(new URL(r.url()).pathname)) {
        uploadMode = ((await r.json().catch(() => ({}))) as { uploadMode?: string }).uploadMode ?? null;
      }
    });
    if (!captionsOn) await page.addInitScript(() => localStorage.removeItem("studio:live-captions-cloud"));
    await page.goto(`/projects/${projectId}?tab=files`);
    await page.getByTestId("live-open").click();
    await expect(page.getByTestId("live-recorder")).toHaveAttribute("data-phase", "ready", { timeout: 30_000 });
    const captions = page.getByTestId("live-captions");
    if (captionsOn && (await captions.getAttribute("data-engine")) === "off") {
      await page.getByTestId("live-captions-cloud").click();
    }
    if (!captionsOn && (await page.getByTestId("live-captions-cloud").count())) {
      await expect(page.getByTestId("live-captions-cloud")).not.toBeChecked();
    }
    const engineAtStart = await captions.getAttribute("data-engine");
    await page.getByTestId("live-start").click();
    await expect(page.getByTestId("live-phase")).toHaveText("녹음 중");

    const samples: ProbeSample[] = [];
    const started = Date.now();
    let next = 30;
    while ((Date.now() - started) / 1000 < LONG_SEC) {
      await page.waitForTimeout(Math.max(0, Math.min(next * 1000 - (Date.now() - started), LONG_SEC * 1000 - (Date.now() - started))));
      const s = await sample(page, Math.round((Date.now() - started) / 1000));
      samples.push(s);
      console.log(`[${label}] ${JSON.stringify(s)}`);
      writeLog(`${label}-samples`, { engineAtStart, samples });
      // 녹음이 이어지는지: 녹음 중 상태, 조각이 계속 들어옴(마지막 조각이 10초 안)
      expect(s.phase, `${s.atSec}초에 녹음 상태`).toBe("녹음 중");
      expect(s.liveTracks, `${s.atSec}초에 마이크 트랙`).toBeGreaterThan(0);
      next += 30;
    }
    const before = await sample(page, Math.round((Date.now() - started) / 1000));
    await page.getByTestId("live-finish").click();
    await expect(page.getByTestId("live-recorder")).toHaveCount(0, { timeout: 30_000 });

    let media: MediaItem | undefined;
    await expect
      .poll(
        async () => {
          media = (await mediaList(request, projectId))[0];
          if (media?.status === "failed") return `failed:${media.error?.code}`;
          return media?.status === "ready" ? (media.transcription.status ?? "ready") : (media?.status ?? null);
        },
        { timeout: 300_000, intervals: [2_000] },
      )
      .toBe("completed");
    const events = await probeEvents(page);
    const result = {
      label,
      engineAtStart,
      recordedSec: LONG_SEC,
      recorderBytes: before.bytes,
      chunks: before.chunks,
      uploadMode,
      uploads,
      media: { name: media!.originalName, status: media!.status, sizeBytes: media!.sizeBytes, durationMs: media!.durationMs, transcription: media!.transcription.status },
      srStarts: before.srStarts,
      srEnds: before.srEnds,
      srErrors: before.srErrors,
      events,
    };
    console.log(`[${label}] RESULT ${JSON.stringify({ ...result, events: undefined })}`);
    writeLog(`${label}-result`, { ...result, samples });
    expect(media!.source).toBe("live");
    expect(media!.durationMs ?? 0).toBeGreaterThanOrEqual((LONG_SEC - 5) * 1000);
    await expect
      .poll(
        async () => {
          const d = await request.get(`/api/projects/${projectId}/drafts`);
          return ((await d.json()) as { draft: { status: string } | null }).draft?.status ?? null;
        },
        { timeout: 120_000 },
      )
      .toMatch(/generating|ready/);
  });
}
