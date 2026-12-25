import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProjectViaApi } from "./helpers";

test.use({
  launchOptions: {
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  },
});

test("화상 답변: 초대 링크, 시작 전 안내, 동의, 가짜 카메라 답변, 담당자 화면 완료", async ({ page, request }) => {
  const projectId = await createProjectViaApi(request, "가상 인터뷰 검수");
  await page.goto(`/projects/${projectId}?tab=interview`);
  await page.getByTestId("interview-question-input").fill("오늘 무엇을 하셨나요?");
  await page.getByTestId("interview-save").click();
  await expect(page.getByText("질문을 저장했어요")).toBeVisible();
  await expect(page.getByTestId("interview-invite")).toBeEnabled();
  await page.getByTestId("interview-invite").click();
  // 클립보드 권한이 없으면 "만들었어요" 쪽 문구가 뜬다 — 둘 다 링크가 만들어졌다는 뜻
  await expect(page.getByText(/초대 링크를 만들(고 복사했|었)어요/)).toBeVisible();
  const link = page.getByTestId("interview-link");
  await expect(link).toBeVisible();
  const token = ((await link.textContent()) ?? "").match(/\/i\/([A-Za-z0-9]+)/)?.[1];
  expect(token).toBeTruthy();

  await page.goto(`/i/${token}`);
  // 시작 전 안내: 질문 수와 걸리는 시간(어림)
  await expect(page.getByTestId("interview-summary")).toContainText("질문 1개");
  await expect(page.getByTestId("interview-summary")).toContainText(/약 \d+분/);
  await page.getByTestId("interview-name").fill("김응답");
  await page.getByTestId("interview-consent").check();
  await page.getByTestId("interview-join").click();
  await expect(page.getByTestId("interview-preview")).toBeVisible();
  await page.getByTestId("interview-start").click();
  await expect(page.getByTestId("interview-question")).toHaveText("오늘 무엇을 하셨나요?");
  await expect(page.getByTestId("interview-progress")).toContainText("질문 1 / 1");
  await page.waitForTimeout(1200);
  await page.getByTestId("interview-next").click();
  await expect(page.getByTestId("interview-done")).toBeVisible({ timeout: 20_000 });

  await page.goto(`/projects/${projectId}?tab=interview`);
  await expect(page.getByTestId("interview-run")).toHaveAttribute("data-status", "completed");
  await expect(page.getByTestId("interview-run")).toContainText("김응답");
});

/** 질문 1개짜리 화상 답변과 한 번만 쓰는 초대 링크를 API 로 만든다 */
async function onceInvite(request: APIRequestContext, title: string): Promise<{ projectId: string; token: string }> {
  const projectId = await createProjectViaApi(request, title);
  const saved = await request.post(`/api/projects/${projectId}/interviews`, {
    data: { title: "녹화 형식", intro: "", questions: [{ prompt: "오늘 무엇을 하셨나요?", limitSec: 30 }] },
  });
  expect(saved.ok()).toBeTruthy();
  const sessionId = ((await saved.json()) as { sessions: Array<{ id: string }> }).sessions[0]!.id;
  const invite = await request.post(`/api/projects/${projectId}/interviews/${sessionId}/invites`, { data: { days: 1, once: true } });
  expect(invite.status()).toBe(201);
  return { projectId, token: ((await invite.json()) as { token: string }).token };
}

interface InterviewPack {
  sessions: Array<{
    invites: Array<{ useCount: number; maxUses: number | null }>;
    runs: Array<{ status: string; answers: Array<{ mediaId: string | null; transcript: unknown }> }>;
  }>;
}

async function interviewPack(request: APIRequestContext, projectId: string): Promise<InterviewPack> {
  const res = await request.get(`/api/projects/${projectId}/interviews`);
  expect(res.ok()).toBeTruthy();
  return (await res.json()) as InterviewPack;
}

function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  return errors;
}

async function joinAndStart(page: Page, token: string) {
  await page.goto(`/i/${token}`);
  await page.getByTestId("interview-name").fill("김응답");
  await page.getByTestId("interview-consent").check();
  await page.getByTestId("interview-join").click();
  await expect(page.getByTestId("interview-preview")).toBeVisible();
  await page.getByTestId("interview-start").click();
  await expect(page.getByTestId("interview-question")).toHaveText("오늘 무엇을 하셨나요?");
}

test("화상 답변: WebM 을 못 하는 브라우저는 MP4 로 녹화하고, 서버가 original.mp4 로 저장·준비·재생·받아쓰기까지 잇는다", async ({ page, request }) => {
  const { projectId, token } = await onceInvite(request, "MP4 녹화 검수");
  // iOS 18.4 미만 Safari 흉내: WebM 은 isTypeSupported=false, WebM 으로 만들면 NotSupportedError (MP4 는 Chromium 이 실제로 녹화한다)
  await page.addInitScript(() => {
    const Orig = window.MediaRecorder;
    class NoWebm extends Orig {
      constructor(stream: MediaStream, opts?: MediaRecorderOptions) {
        if (opts && /webm/i.test(opts.mimeType ?? "")) throw new DOMException("Failed to construct 'MediaRecorder': mimeType is not supported.", "NotSupportedError");
        super(stream, opts);
      }
      static isTypeSupported(type: string) {
        return !/webm/i.test(type) && Orig.isTypeSupported(type);
      }
    }
    window.MediaRecorder = NoWebm;
  });
  const errors = collectPageErrors(page);
  await joinAndStart(page, token);
  await expect(page.getByTestId("interview-timer")).toBeVisible();
  await expect(page.getByTestId("interview-record-error")).toHaveCount(0);
  await page.waitForTimeout(2000);

  const answerReq = page.waitForRequest((r) => r.method() === "POST" && /\/runs\/[^/]+\/answers$/.test(new URL(r.url()).pathname));
  const putReq = page.waitForRequest((r) => r.method() === "PUT" && /\/answers\/[^/]+\/file$/.test(new URL(r.url()).pathname));
  await page.getByTestId("interview-next").click();
  // 업로드 API 에 실제 형식(mp4)을 알리고 Content-Type video/mp4 로 올린다(바이트가 MP4 인지는 아래 저장 원본에서 확인 — Blob 본문은 Playwright 가 보여 주지 않는다)
  expect(((await answerReq).postDataJSON() as { format?: string }).format).toBe("mp4");
  expect((await putReq).headers()["content-type"]).toBe("video/mp4");
  await expect(page.getByTestId("interview-done")).toBeVisible({ timeout: 20_000 });

  const mediaId = (await interviewPack(request, projectId)).sessions[0]!.runs[0]!.answers[0]!.mediaId!;
  expect(mediaId).toBeTruthy();
  // 서버 준비(ffprobe 허용 디먹서 → 오디오 추출)가 끝나 ready 가 된다
  await expect
    .poll(
      async () => {
        const list = ((await (await request.get(`/api/projects/${projectId}/media`)).json()) as { media: Array<Record<string, unknown>> }).media;
        const m = list.find((x) => x.id === mediaId)!;
        return { status: m.status, ext: m.ext, mimeType: m.mimeType, kind: m.kind, hasAudio: m.hasAudio, mp4Name: String(m.originalName).endsWith(".mp4") };
      },
      { timeout: 60_000 },
    )
    .toEqual({ status: "ready", ext: "mp4", mimeType: "video/mp4", kind: "video", hasAudio: true, mp4Name: true });
  // 담당자 재생: 원본을 video/mp4 로 돌려준다
  const file = await request.get(`/api/media/${mediaId}/file`, { headers: { range: "bytes=0-15" } });
  expect([200, 206]).toContain(file.status());
  expect(file.headers()["content-type"]).toBe("video/mp4");
  expect((await file.body()).subarray(4, 8).toString("latin1")).toBe("ftyp");
  // 받아쓰기(목 STT)까지 이어진다
  await expect.poll(async () => Boolean((await interviewPack(request, projectId)).sessions[0]!.runs[0]!.answers[0]!.transcript), { timeout: 60_000 }).toBe(true);
  expect(errors).toEqual([]);
});

test("화상 답변: MediaRecorder 가 없는 브라우저는 '참여하기' 전에 안내하고 초대 링크를 쓰지 않는다", async ({ page, request }) => {
  const { projectId, token } = await onceInvite(request, "녹화 불가 안내 검수");
  await page.addInitScript(() => {
    Object.defineProperty(window, "MediaRecorder", { value: undefined, configurable: true, writable: true });
  });
  const errors = collectPageErrors(page);
  await page.goto(`/i/${token}`);
  const notice = page.getByTestId("interview-unsupported");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("이 브라우저는 화상 답변 녹화를 지원하지 않아요");
  await expect(notice).toContainText("Chrome·Safari·Edge");
  await expect(notice).toContainText("다른 브라우저로 열기");
  await expect(page.getByTestId("interview-join")).toHaveCount(0);
  await expect(page.getByTestId("interview-summary")).toContainText("질문 1개");
  // 링크는 그대로 열려 있다(참여 기록 없음)
  expect(((await (await request.get(`/api/i/${token}`)).json()) as { state: string }).state).toBe("open");
  const pack = await interviewPack(request, projectId);
  expect(pack.sessions[0]!.invites[0]!.useCount).toBe(0);
  expect(pack.sessions[0]!.runs).toHaveLength(0);
  expect(errors).toEqual([]);
});

test("화상 답변: 녹화기를 만들지 못하면 화면 안에 안내하고, 다시 시도로 이어서 답한다", async ({ page, request }) => {
  const { token } = await onceInvite(request, "녹화 오류 안내 검수");
  // 지원한다고 답하지만 첫 번째 '답변 시작'에서는 어떤 형식으로도 만들지 못하는 브라우저
  await page.addInitScript(() => {
    const Orig = window.MediaRecorder;
    let failures = 0;
    class Flaky extends Orig {
      constructor(stream: MediaStream, opts?: MediaRecorderOptions) {
        if ((window as { __failRecorder?: boolean }).__failRecorder !== false) {
          failures += 1;
          throw new DOMException(`Failed to construct 'MediaRecorder' (${failures})`, "NotSupportedError");
        }
        super(stream, opts);
      }
    }
    window.MediaRecorder = Flaky;
  });
  const errors = collectPageErrors(page);
  await joinAndStart(page, token);
  const alert = page.getByTestId("interview-record-error");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("녹화하지 못했어요");
  await expect(alert).toContainText("이 브라우저에서 녹화를 시작하지 못했어요");
  await expect(page.getByTestId("interview-next")).toBeDisabled();
  await expect(page.getByText("This page couldn't load")).toHaveCount(0);

  await page.evaluate(() => {
    (window as { __failRecorder?: boolean }).__failRecorder = false;
  });
  await page.getByTestId("interview-record-retry").click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByTestId("interview-timer")).toBeVisible();
  await page.waitForTimeout(1200);
  await page.getByTestId("interview-next").click();
  await expect(page.getByTestId("interview-done")).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});

test("화상 답변: 올리기가 한 번 실패해도 다시 누르면 같은 답변 자리로 보낸다('이미 보냈어요' 409 없이)", async ({ page, request }) => {
  const { projectId, token } = await onceInvite(request, "올리기 재시도 검수");
  const errors = collectPageErrors(page);
  let creates = 0;
  page.on("request", (req) => {
    if (req.method() === "POST" && /\/api\/i\/[^/]+\/runs\/[^/]+\/answers$/.test(new URL(req.url()).pathname)) creates += 1;
  });
  // 첫 번째 녹화 올리기만 실패시킨다(모바일 망 끊김 흉내)
  let failedOnce = false;
  await page.route(/\/api\/i\/[^/]+\/runs\/[^/]+\/answers\/[^/]+\/file$/, async (route) => {
    if (!failedOnce && route.request().method() === "PUT") {
      failedOnce = true;
      await route.fulfill({ status: 503, body: "" });
      return;
    }
    await route.continue();
  });
  await joinAndStart(page, token);
  await page.waitForTimeout(1200);
  await page.getByTestId("interview-next").click();
  await expect(page.getByText("녹화를 보내지 못했어요")).toBeVisible();
  await page.getByTestId("interview-next").click();
  await expect(page.getByTestId("interview-done")).toBeVisible({ timeout: 20_000 });
  expect(failedOnce).toBe(true);
  // 답변 자리는 한 번만 만들었다
  expect(creates).toBe(1);
  const pack = await interviewPack(request, projectId);
  expect(pack.sessions[0]!.runs[0]!.status).toBe("completed");
  expect(pack.sessions[0]!.runs[0]!.answers).toHaveLength(1);
  expect(pack.sessions[0]!.runs[0]!.answers[0]!.mediaId).toBeTruthy();
  expect(errors).toEqual([]);
});

test("화상 답변: 녹화 중 카메라·마이크가 끊기면 잘린 답을 보내지 않고, 다시 시도로 카메라를 다시 켜 이어서 답한다", async ({ page, request }) => {
  const { projectId, token } = await onceInvite(request, "장치 끊김 검수");
  const errors = collectPageErrors(page);
  await joinAndStart(page, token);
  await expect(page.getByTestId("interview-timer")).toBeVisible();
  // 장치 분리 흉내: 트랙을 끝내고(ended) 끝났다고 알린다
  await page.evaluate(() => {
    const media = document.querySelector("video")?.srcObject as MediaStream | null;
    media?.getTracks().forEach((track) => {
      track.stop();
      track.dispatchEvent(new Event("ended"));
    });
  });
  const alert = page.getByTestId("interview-record-error");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("카메라나 마이크 연결이 끊겼어요");
  await expect(page.getByTestId("interview-next")).toBeDisabled();
  await page.getByTestId("interview-record-retry").click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByTestId("interview-timer")).toBeVisible();
  // 다시 켠 카메라가 살아 있다
  expect(await page.evaluate(() => (document.querySelector("video")?.srcObject as MediaStream | null)?.getTracks().every((t) => t.readyState === "live"))).toBe(true);
  await page.waitForTimeout(1200);
  await page.getByTestId("interview-next").click();
  await expect(page.getByTestId("interview-done")).toBeVisible({ timeout: 20_000 });
  const pack = await interviewPack(request, projectId);
  expect(pack.sessions[0]!.runs[0]!.status).toBe("completed");
  expect(pack.sessions[0]!.runs[0]!.answers).toHaveLength(1);
  expect(errors).toEqual([]);
});


test("화상 답변: 마치기 요청이 한 번 실패해도 다시 누르면 녹화를 다시 올리지 않고 끝내며, 올린 답에는 다시 답하기를 막는다", async ({ page, request }) => {
  const { projectId, token } = await onceInvite(request, "마치기 재시도 검수");
  const errors = collectPageErrors(page);
  let creates = 0;
  let puts = 0;
  page.on("request", (req) => {
    const pathname = new URL(req.url()).pathname;
    if (req.method() === "POST" && /\/api\/i\/[^/]+\/runs\/[^/]+\/answers$/.test(pathname)) creates += 1;
    if (req.method() === "PUT" && /\/answers\/[^/]+\/file$/.test(pathname)) puts += 1;
  });
  let failedOnce = false;
  await page.route(/\/api\/i\/[^/]+\/runs\/[^/]+\/finish$/, async (route) => {
    if (!failedOnce) {
      failedOnce = true;
      await route.fulfill({ status: 503, body: "" });
      return;
    }
    await route.continue();
  });
  await joinAndStart(page, token);
  await page.waitForTimeout(1200);
  await page.getByTestId("interview-next").click();
  await expect(page.getByText("답변을 보내지 못했어요")).toBeVisible();
  // 이미 올린 답에는 다시 답하기를 막는다(같은 질문에 답이 두 개 생기지 않게)
  await expect(page.getByTestId("interview-redo")).toBeDisabled();
  await page.getByTestId("interview-next").click();
  await expect(page.getByTestId("interview-done")).toBeVisible({ timeout: 20_000 });
  expect(failedOnce).toBe(true);
  expect(creates).toBe(1);
  expect(puts).toBe(1);
  const pack = await interviewPack(request, projectId);
  expect(pack.sessions[0]!.runs[0]!.status).toBe("completed");
  expect(pack.sessions[0]!.runs[0]!.answers).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("화상 답변: 답하는 동안 화면 꺼짐 방지를 쥐고(다른 앱에 다녀오면 다시 요청), 답변 시간과 자동 보내기를 알리며, 녹화 비트레이트 상한을 건다", async ({ page, request }) => {
  const { projectId, token } = await onceInvite(request, "화면 꺼짐 방지 검수");
  const errors = collectPageErrors(page);
  await page.addInitScript(() => {
    const w = window as unknown as {
      __vis: DocumentVisibilityState;
      __wl: { requests: number; sentinels: Array<{ released: boolean; fire(): void }> };
      __recOpts: Array<MediaRecorderOptions | undefined>;
    };
    w.__vis = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => w.__vis });
    w.__wl = { requests: 0, sentinels: [] };
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: {
        async request() {
          w.__wl.requests += 1;
          const listeners: Array<() => void> = [];
          const s = {
            released: false,
            async release() {
              s.released = true;
              listeners.forEach((l) => l());
            },
            addEventListener(_t: string, l: () => void) {
              listeners.push(l);
            },
            fire() {
              s.released = true;
              listeners.forEach((l) => l());
            },
          };
          w.__wl.sentinels.push(s);
          return s;
        },
      },
    });
    w.__recOpts = [];
    const MR = window.MediaRecorder;
    class OptsRecorder extends MR {
      constructor(s: MediaStream, o?: MediaRecorderOptions) {
        super(s, o);
        w.__recOpts.push(o);
      }
    }
    window.MediaRecorder = OptsRecorder as typeof MediaRecorder;
  });
  const wl = () => page.evaluate(() => (window as unknown as { __wl: { requests: number; sentinels: Array<{ released: boolean }> } }).__wl);

  // 담당자 화면: 답변 시간 합계와 '시간이 끝나면 저절로 넘어감' 안내
  await page.goto(`/projects/${projectId}?tab=interview`);
  await expect(page.getByTestId("interview-limit-note")).toContainText("답변 시간 합계 30초");
  await expect(page.getByTestId("interview-limit-note")).toContainText("600초(10분)");

  await joinAndStart(page, token);
  await expect(page.getByTestId("interview-time-note")).toHaveText("답변 시간 30초 · 시간이 끝나면 여기까지 녹화한 답을 저절로 보내요");
  await expect.poll(async () => (await wl()).requests).toBeGreaterThanOrEqual(1);
  const before = (await wl()).requests;
  // 다른 앱에 다녀옴: 브라우저가 잠금을 놓고, 돌아오면 다시 요청한다
  await page.evaluate(() => {
    const w = window as unknown as { __vis: string; __wl: { sentinels: Array<{ released: boolean; fire(): void }> } };
    w.__vis = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    for (const s of w.__wl.sentinels) if (!s.released) s.fire();
  });
  await page.evaluate(() => {
    (window as unknown as { __vis: string }).__vis = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await wl()).requests).toBe(before + 1);
  const opts = await page.evaluate(() => (window as unknown as { __recOpts: Array<MediaRecorderOptions | undefined> }).__recOpts.at(-1));
  expect(opts).toMatchObject({ videoBitsPerSecond: 1_500_000, audioBitsPerSecond: 96_000 });

  await page.waitForTimeout(1200);
  await page.getByTestId("interview-next").click();
  await expect(page.getByTestId("interview-done")).toBeVisible({ timeout: 20_000 });
  // 답을 마치면 잠금을 놓는다
  await expect.poll(async () => (await wl()).sentinels.every((s) => s.released)).toBe(true);
  const pack = await interviewPack(request, projectId);
  expect(pack.sessions[0]!.runs[0]!.status).toBe("completed");
  expect(errors).toEqual([]);
});
