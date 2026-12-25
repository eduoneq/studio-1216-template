import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProjectViaApi } from "./helpers";

/**
 * 녹음 탭 '바로 녹음' — 가짜 마이크(Chrome fake device)와 가짜 음성 인식(SpeechRecognition 흉내)으로
 * 녹음 → 질문 표시 → 일시정지·이어서 → 마치기 → 올리기 → 받아쓰기(목 STT) → 전사문 '질문' 구간 → 정리 자동 시작,
 * 그리고 새로 고침으로 끊긴 녹음 되살리기, 마이크 막힘, 브라우저 서버 자막 켜기를 확인한다.
 */
test.use({
  launchOptions: {
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  },
});

const SHOTS = process.env.E2E_SHOT_DIR;

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });
}

/** 가짜 음성 인식 — local: 기기 안 인식 상태, cloud: 서버 인식 상태 */
async function fakeSpeech(page: Page, opts: { local: string; cloud: string }) {
  await page.addInitScript((o) => {
    const PHRASES = ["안녕하세요 오늘 인터뷰를 시작할게요", "지금 하시는 일을 간단히 소개해 주세요", "네 저는 공방 판매를 돕고 있어요"];
    const w = window as unknown as Record<string, unknown>;
    w.__sr = { starts: 0, local: [] as boolean[], next: 0 };
    const mkList = (arr: Array<{ t: string; fin: boolean }>) => {
      const l: Record<string | number, unknown> = { length: arr.length };
      arr.forEach((r, i) => (l[i] = { isFinal: r.fin, length: 1, 0: { transcript: r.t, confidence: 0.9 } }));
      return l;
    };
    class FakeRecognition {
      lang = "";
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      processLocally = false;
      onstart: ((e: unknown) => void) | null = null;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: ((e: unknown) => void) | null = null;
      private timers: Array<ReturnType<typeof setTimeout>> = [];
      private ended = false;
      static async available(a: { processLocally: boolean }) {
        return a.processLocally ? o.local : o.cloud;
      }
      static async install() {
        return false;
      }
      start() {
        const sr = w.__sr as { starts: number; local: boolean[]; next: number };
        sr.starts += 1;
        sr.local.push(this.processLocally);
        this.timers.push(setTimeout(() => this.onstart?.({}), 10));
        const finals: string[] = [];
        let at = 300;
        // 세션마다 남은 문장을 하나씩: 중간 결과 → 확정
        for (let k = 0; k < 2 && sr.next < PHRASES.length; k++) {
          const phrase = PHRASES[sr.next++]!;
          const half = phrase.slice(0, Math.ceil(phrase.length / 2));
          this.timers.push(setTimeout(() => this.onresult?.({ resultIndex: finals.length, results: mkList([...finals.map((t) => ({ t, fin: true })), { t: half, fin: false }]) }), at));
          at += 500;
          this.timers.push(
            setTimeout(() => {
              finals.push(phrase);
              this.onresult?.({ resultIndex: finals.length - 1, results: mkList(finals.map((t) => ({ t, fin: true }))) });
            }, at),
          );
          at += 500;
        }
      }
      private end() {
        if (this.ended) return;
        this.ended = true;
        for (const t of this.timers) clearTimeout(t);
        setTimeout(() => this.onend?.({}), 10);
      }
      stop() {
        this.end();
      }
      abort() {
        this.end();
      }
    }
    w.SpeechRecognition = FakeRecognition;
    w.webkitSpeechRecognition = FakeRecognition;
  }, opts);
}

async function saveQuestions(request: APIRequestContext, projectId: string, prompts: string[]) {
  const res = await request.post(`/api/projects/${projectId}/interviews`, {
    data: { title: "녹음 질문", intro: "", questions: prompts.map((prompt) => ({ prompt, limitSec: 60 })) },
  });
  expect(res.ok()).toBeTruthy();
}

async function storedSessions(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const req = indexedDB.open("studio1216-live");
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("sessions")) return resolve(0);
          const c = db.transaction("sessions", "readonly").objectStore("sessions").count();
          c.onsuccess = () => resolve(c.result);
          c.onerror = () => resolve(-1);
        };
        req.onerror = () => resolve(-1);
      }),
  );
}

interface MediaItem {
  id: string;
  source: string;
  markerCount: number;
  status: string;
  transcription: { status: string | null };
}

async function mediaList(request: APIRequestContext, projectId: string): Promise<MediaItem[]> {
  const res = await request.get(`/api/projects/${projectId}/media`);
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { media: MediaItem[] }).media;
}

test("바로 녹음: 자막·질문 표시·일시정지 → 마치면 올리고 받아쓰기, 전사문에 질문 구간, 정리 자동 시작", async ({ page, request }) => {
  const projectId = await createProjectViaApi(request, "바로 녹음 검수");
  const QUESTION = "지금 하시는 일을 간단히 소개해 주세요";
  await saveQuestions(request, projectId, [QUESTION, "가장 어려웠던 순간은 언제였나요?"]);
  await fakeSpeech(page, { local: "available", cloud: "available" });
  await page.goto(`/projects/${projectId}?tab=files`);

  await page.getByTestId("live-open").click();
  const recorder = page.getByTestId("live-recorder");
  await expect(recorder).toHaveAttribute("data-phase", "ready");
  await expect(page.getByTestId("live-phase")).toHaveText("녹음 대기");
  // 기기 안 인식이 되면 그것으로(말소리가 밖으로 나가지 않음) — 서버 자막 스위치는 보이지 않는다
  await expect(page.getByTestId("live-captions")).toHaveAttribute("data-engine", "local");
  await expect(page.getByTestId("live-captions-cloud")).toHaveCount(0);
  await expect(page.getByTestId("live-questions")).toContainText(QUESTION);
  await shot(page, "live-ready");

  await page.getByTestId("live-start").click();
  await expect(recorder).toHaveAttribute("data-phase", "recording");
  await expect(page.getByTestId("live-phase")).toHaveText("녹음 중");
  await expect(page.getByTestId("tab-files-live")).toBeVisible();
  // 자막: 확정 줄이 쌓인다
  await expect(page.getByTestId("live-caption-lines")).toContainText("안녕하세요 오늘 인터뷰를 시작할게요");
  expect(await page.evaluate(() => (window as unknown as { __sr: { local: boolean[] } }).__sr.local[0])).toBe(true);

  // 질문 표시
  const row = page.getByTestId("live-question-row").filter({ hasText: QUESTION });
  await row.getByTestId("live-mark").click();
  await expect(page.getByText("질문을 표시했어요")).toBeVisible();
  await expect(page.getByTestId("live-marker-log")).toContainText("표시한 질문 1개");
  await expect(row).toHaveAttribute("data-current", "true");
  await page.waitForTimeout(2600);
  await shot(page, "live-recording");
  if (SHOTS) {
    // 모바일(390px): 녹음 → 질문 → 자막 순서로 쌓이고 가로 스크롤이 없다
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await shot(page, "live-recording-mobile");
    await page.getByTestId("live-questions").scrollIntoViewIfNeeded();
    await shot(page, "live-recording-mobile-2");
    await page.setViewportSize({ width: 1440, height: 960 });
  }

  // 일시정지 → 시계가 멈춘다 → 이어서
  await page.getByTestId("live-pause").click();
  await expect(page.getByTestId("live-phase")).toHaveText("일시정지");
  const paused = await page.getByTestId("live-timer").textContent();
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("live-timer")).toHaveText(paused ?? "");
  await page.getByTestId("live-resume").click();
  await expect(page.getByTestId("live-phase")).toHaveText("녹음 중");
  await page.waitForTimeout(2600);

  // 다른 탭으로 가도 녹음은 이어지고, 떠 있는 표시가 보인다
  await page.getByTestId("tab-drafts").click();
  await expect(page.getByTestId("live-pill")).toBeVisible();
  await expect(page.getByTestId("live-pill")).toContainText("바로 녹음 중");
  await page.getByTestId("live-pill").getByRole("link", { name: "녹음 탭으로" }).click();
  await expect(recorder).toHaveAttribute("data-phase", "recording");
  await expect(page.getByTestId("live-pill")).toHaveCount(0);

  await page.getByTestId("live-finish").click();
  await expect(page.getByTestId("live-recorder")).toHaveCount(0);
  const row1 = page.getByTestId("media-row").first();
  await expect(row1).toContainText("바로 녹음");
  await expect(row1).toContainText("질문 표시 1개");

  // 서버: source=live, 받아쓰기 끝 → 전사문 맨 앞쪽에 '질문' 구간, 정리 자동 시작
  let media: MediaItem | undefined;
  await expect
    .poll(
      async () => {
        media = (await mediaList(request, projectId))[0];
        return media?.transcription.status ?? null;
      },
      { timeout: 60_000 },
    )
    .toBe("completed");
  expect(media!.source).toBe("live");
  expect(media!.markerCount).toBe(1);
  const tr = await request.get(`/api/media/${media!.id}/transcript`);
  const segments = ((await tr.json()) as { transcript: { segments: Array<{ speaker: string | null; text: string; startMs: number | null }> } }).transcript.segments;
  const q = segments.find((s) => s.speaker === "질문");
  expect(q?.text).toBe(QUESTION);
  expect(q?.startMs).toBeGreaterThanOrEqual(0);
  await expect
    .poll(
      async () => {
        const d = await request.get(`/api/projects/${projectId}/drafts`);
        return ((await d.json()) as { draft: { status: string } | null }).draft?.status ?? null;
      },
      { timeout: 60_000 },
    )
    .toMatch(/generating|ready/);
  // 올리기가 끝나면 이 브라우저에 둔 사본은 지운다
  await expect.poll(() => storedSessions(page)).toBe(0);
  await shot(page, "live-uploaded");
});

test("바로 녹음: 새로 고침으로 끊긴 녹음을 녹음 탭에서 되살려 올린다", async ({ page, request }) => {
  const projectId = await createProjectViaApi(request, "바로 녹음 되살리기");
  await fakeSpeech(page, { local: "available", cloud: "available" });
  await page.goto(`/projects/${projectId}?tab=files`);
  await page.getByTestId("live-open").click();
  await page.getByTestId("live-start").click();
  await expect(page.getByTestId("live-phase")).toHaveText("녹음 중");
  await page.getByTestId("live-question-new").click();
  await page.getByTestId("live-question-input").fill("오늘 준비한 질문이에요");
  await page.getByTestId("live-question-add").click();
  await expect(page.getByTestId("live-marker-log")).toContainText("표시한 질문 1개");
  await page.waitForTimeout(4500);
  // 녹음 중 나가기 경고를 받아들이고 새로 고침
  page.on("dialog", (d) => void d.accept());
  await page.reload();

  const card = page.getByTestId("live-recovery");
  await expect(card).toBeVisible();
  await expect(card.getByTestId("live-recovery-item")).toHaveCount(1);
  await expect(card).toContainText("녹음 도중 끊김");
  await expect(card).toContainText("질문 1개");
  // 직접 추가한 질문은 이 브라우저에 남는다
  await page.getByTestId("live-open").click();
  await expect(page.getByTestId("live-questions")).toContainText("오늘 준비한 질문이에요");
  await page.getByTestId("live-close").click();
  await shot(page, "live-recovery");

  await card.getByTestId("live-recovery-upload").click();
  await expect(page.getByTestId("live-recovery")).toHaveCount(0);
  await expect(page.getByTestId("media-row").first()).toContainText("바로 녹음");
  await expect.poll(async () => (await mediaList(request, projectId))[0]?.markerCount ?? -1).toBe(1);
  await expect.poll(() => storedSessions(page), { timeout: 30_000 }).toBe(0);
});

test("바로 녹음: 마이크가 막히면 이유를 알리고, 기기 안 자막이 없으면 서버 자막은 켤 때만 쓴다", async ({ page, request }) => {
  const projectId = await createProjectViaApi(request, "바로 녹음 마이크");
  await fakeSpeech(page, { local: "unavailable", cloud: "available" });
  await page.addInitScript(() => {
    const w = window as unknown as { __blockMic?: boolean };
    const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c) => (w.__blockMic ? Promise.reject(new DOMException("blocked", "NotAllowedError")) : orig(c));
  });
  await page.goto(`/projects/${projectId}?tab=files`);

  await page.evaluate(() => ((window as unknown as { __blockMic?: boolean }).__blockMic = true));
  await page.getByTestId("live-open").click();
  await expect(page.getByTestId("live-blocked")).toContainText("마이크 권한이 막혀 있어요");
  await page.getByTestId("live-close").click();
  await expect(page.getByTestId("live-recorder")).toHaveCount(0);

  await page.evaluate(() => ((window as unknown as { __blockMic?: boolean }).__blockMic = false));
  await page.getByTestId("live-open").click();
  const captions = page.getByTestId("live-captions");
  await expect(captions).toHaveAttribute("data-engine", "off");
  await expect(page.getByTestId("live-captions-cloud")).toBeVisible();
  await expect(captions).toContainText("Google");
  await page.getByTestId("live-captions-cloud").click();
  await expect(captions).toHaveAttribute("data-engine", "cloud");
  expect(await page.evaluate(() => localStorage.getItem("studio:live-captions-cloud"))).toBe("on");
  await page.getByTestId("live-start").click();
  await expect(page.getByTestId("live-caption-lines")).toContainText("안녕하세요");
  expect(await page.evaluate(() => (window as unknown as { __sr: { local: boolean[] } }).__sr.local[0])).toBe(false);
  // 버리기: 확인 후 녹음과 사본이 사라진다
  await page.getByTestId("live-discard").click();
  await page.getByRole("button", { name: "버리기" }).click();
  await expect(page.getByTestId("live-recorder")).toHaveCount(0);
  await expect.poll(() => storedSessions(page)).toBe(0);
  expect(await mediaList(request, projectId)).toHaveLength(0);
});

// ───────────────────────── 녹음이 몇 분 뒤 끊기던 결함의 회귀 시험 ─────────────────────────

/** 마이크 트랙을 모아 두고(끊김 흉내용), 화면 꺼짐 방지(Wake Lock)·화면 가려짐을 흉내 낸다 */
async function deviceHooks(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __mic: MediaStreamTrack[];
      __wl: { requests: number; sentinels: Array<{ released: boolean; fire(): void }> };
      __vis: DocumentVisibilityState;
    };
    w.__mic = [];
    w.__vis = "visible";
    const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      const s = await orig(c);
      w.__mic.push(...s.getAudioTracks());
      return s;
    };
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
  });
}

/** 페이지가 가려졌다가(다른 앱) 돌아온다 — 가려질 때 브라우저가 화면 꺼짐 방지를 놓는 것까지 */
async function hideAndReturn(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __vis: string; __wl: { sentinels: Array<{ released: boolean; fire(): void }> } };
    w.__vis = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    for (const s of w.__wl.sentinels) if (!s.released) s.fire();
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    (window as unknown as { __vis: string }).__vis = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

async function wakeRequests(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __wl: { requests: number } }).__wl.requests);
}

interface LongMedia extends MediaItem {
  originalName: string;
  durationMs: number | null;
}

test("바로 녹음: 실시간 자막이 받은 마이크 트랙을 멈추고 계속 실패해도 녹음은 이어지고, 자막만 다시 켤 수 있다", async ({ page, request }) => {
  const projectId = await createProjectViaApi(request, "자막 오류에도 녹음");
  await deviceHooks(page);
  // 음성 인식 흉내: 받은 트랙을 멈추고(브라우저 구현이 입력을 끝내는 경우) 곧바로 no-speech 로 끝난다 — 30초 안에 8번이면 자막만 멈춘다
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown> & { __sr: { starts: number; stopped: number } };
    w.__sr = { starts: 0, stopped: 0 };
    class HostileRecognition {
      lang = "";
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      processLocally = false;
      onstart: ((e: unknown) => void) | null = null;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: ((e: unknown) => void) | null = null;
      static async available() {
        return "available";
      }
      start(track?: MediaStreamTrack) {
        w.__sr.starts += 1;
        setTimeout(() => this.onstart?.({}), 10);
        setTimeout(() => {
          if (track && track.readyState === "live") {
            track.stop();
            w.__sr.stopped += 1;
          }
          this.onerror?.({ error: "no-speech" });
          this.onend?.({});
        }, 120);
      }
      stop() {}
      abort() {}
    }
    w.SpeechRecognition = HostileRecognition;
    w.webkitSpeechRecognition = HostileRecognition;
  });
  await page.goto(`/projects/${projectId}?tab=files`);
  await page.getByTestId("live-open").click();
  await page.getByTestId("live-start").click();
  await expect(page.getByTestId("live-phase")).toHaveText("녹음 중");
  await expect(page.getByTestId("live-captions")).toContainText("실시간 자막을 이어 가지 못했어요. 녹음은 계속돼요.", { timeout: 20_000 });
  const sr = await page.evaluate(() => (window as unknown as { __sr: { starts: number; stopped: number } }).__sr);
  expect(sr.starts).toBeGreaterThanOrEqual(8);
  expect(sr.stopped).toBeGreaterThan(0);
  // 녹음 트랙은 살아 있고, 녹음은 끊기지 않았다(앞부분을 따로 올리지 않음)
  expect(await page.evaluate(() => (window as unknown as { __mic: MediaStreamTrack[] }).__mic.at(-1)?.readyState)).toBe("live");
  await expect(page.getByTestId("live-phase")).toHaveText("녹음 중");
  expect(await mediaList(request, projectId)).toHaveLength(0);
  await shot(page, "live-captions-error");

  await page.getByTestId("live-captions-retry").click();
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __sr: { starts: number } }).__sr.starts)) > sr.starts).toBe(true);
  await page.getByTestId("live-finish").click();
  await expect(page.getByTestId("live-recorder")).toHaveCount(0);
  await expect.poll(async () => (await mediaList(request, projectId))[0]?.status ?? null, { timeout: 60_000 }).toBe("ready");
  const media = (await mediaList(request, projectId)) as LongMedia[];
  expect(media).toHaveLength(1);
  expect(media[0]!.durationMs ?? 0).toBeGreaterThan(5_000);
});

test("바로 녹음: 마이크가 끊기면 앞부분을 저장해 올리고, 마이크를 다시 열어 새 파일로 이어서 녹음한다", async ({ page, request }) => {
  const projectId = await createProjectViaApi(request, "마이크 끊김 이어 녹음");
  await deviceHooks(page);
  await fakeSpeech(page, { local: "available", cloud: "available" });
  await page.goto(`/projects/${projectId}?tab=files`);
  await page.getByTestId("live-open").click();
  await page.getByTestId("live-start").click();
  await expect(page.getByTestId("live-phase")).toHaveText("녹음 중");
  expect(await wakeRequests(page)).toBe(1);
  await page.waitForTimeout(4_500);

  // 블루투스 이어폰이 빠지는 등으로 마이크 트랙이 끝난다
  await page.evaluate(() => {
    const t = (window as unknown as { __mic: MediaStreamTrack[] }).__mic.at(-1)!;
    t.stop();
    t.dispatchEvent(new Event("ended"));
  });
  await expect(page.getByText(/마이크 연결이 끊겨서 앞부분\(00:0\d\)은 저장했어요\. 이어서 새 파일로 녹음하고 있어요\./)).toBeVisible();
  await expect(page.getByTestId("live-phase")).toHaveText("녹음 중");
  await expect(page.getByTestId("live-resumed")).toContainText("2번째 파일");
  // 마이크를 다시 열었다(새 트랙) · 화면 꺼짐 방지도 다시 요청
  expect(await page.evaluate(() => (window as unknown as { __mic: MediaStreamTrack[] }).__mic.at(-1)?.readyState)).toBe("live");
  await expect.poll(() => wakeRequests(page)).toBe(2);
  // 앞부분은 녹음 목록에 올라간다
  await expect.poll(async () => (await mediaList(request, projectId)).length).toBe(1);
  await shot(page, "live-resumed");
  if (SHOTS) {
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await shot(page, "live-resumed-mobile");
    await page.setViewportSize({ width: 1440, height: 960 });
  }

  await page.waitForTimeout(3_000);
  await page.getByTestId("live-finish").click();
  await expect(page.getByTestId("live-recorder")).toHaveCount(0);
  await expect
    .poll(async () => (await mediaList(request, projectId)).map((m) => m.transcription.status).join(","), { timeout: 90_000 })
    .toBe("completed,completed");
  const media = (await mediaList(request, projectId)) as LongMedia[];
  const names = media.map((m) => m.originalName);
  expect(names.filter((n) => /^바로 녹음 \d{4}-\d{2}-\d{2} \d{2}-\d{2} 이어서 2\.weba$/.test(n))).toHaveLength(1);
  expect(names.filter((n) => /^바로 녹음 \d{4}-\d{2}-\d{2} \d{2}-\d{2}\.weba$/.test(n))).toHaveLength(1);
  for (const m of media) {
    expect(m.source).toBe("live");
    expect(m.durationMs ?? 0).toBeGreaterThan(1_500);
  }
  await expect.poll(() => storedSessions(page)).toBe(0);
});

test("바로 녹음: 음소거를 알리고, 녹음기가 조각을 내지 않으면 앞부분을 저장하고 이어서 녹음한다 · 다른 앱에 다녀오면 화면 꺼짐 방지를 다시 요청한다", async ({ page, request }) => {
  const projectId = await createProjectViaApi(request, "녹음기 멈춤 이어 녹음");
  await deviceHooks(page);
  await fakeSpeech(page, { local: "available", cloud: "available" });
  // 첫 녹음기만 window.__stall 이 켜지면 조각을 내지 않는다(브라우저가 녹음을 멈춘 채 두는 경우)
  await page.addInitScript(() => {
    const w = window as unknown as { __stall: boolean; __recorders: number };
    w.__stall = false;
    w.__recorders = 0;
    const MR = window.MediaRecorder;
    class StallRecorder extends MR {
      private n: number;
      constructor(s: MediaStream, o?: MediaRecorderOptions) {
        super(s, o);
        this.n = ++w.__recorders;
      }
      set ondataavailable(fn: ((e: BlobEvent) => void) | null) {
        super.ondataavailable = fn ? (e: BlobEvent) => (w.__stall && this.n === 1 ? undefined : fn(e)) : null;
      }
      get ondataavailable() {
        return super.ondataavailable;
      }
    }
    window.MediaRecorder = StallRecorder as typeof MediaRecorder;
  });
  await page.goto(`/projects/${projectId}?tab=files`);
  await page.getByTestId("live-open").click();
  await page.getByTestId("live-start").click();
  await expect(page.getByTestId("live-phase")).toHaveText("녹음 중");

  // 다른 앱에 다녀오면(브라우저가 화면 꺼짐 방지를 놓음) 다시 요청한다
  expect(await wakeRequests(page)).toBe(1);
  await hideAndReturn(page);
  await expect.poll(() => wakeRequests(page)).toBe(2);

  // 음소거(다른 앱이 마이크를 가져감 등) → 안내, 풀리면 지운다
  const setMuted = (muted: boolean) =>
    page.evaluate((m) => {
      const t = (window as unknown as { __mic: MediaStreamTrack[] }).__mic.at(-1)!;
      Object.defineProperty(t, "muted", { configurable: true, get: () => m });
      t.dispatchEvent(new Event(m ? "mute" : "unmute"));
    }, muted);
  await setMuted(true);
  await expect(page.getByTestId("live-muted")).toContainText("마이크 소리가 들어오지 않아요");
  await shot(page, "live-muted");
  await setMuted(false);
  await expect(page.getByTestId("live-muted")).toHaveCount(0);

  await page.waitForTimeout(2_500);
  await page.evaluate(() => ((window as unknown as { __stall: boolean }).__stall = true));
  await expect(page.getByText(/녹음이 이어지지 않아서 앞부분\(00:\d\d\)은 저장했어요\. 이어서 새 파일로 녹음하고 있어요\./)).toBeVisible({ timeout: 25_000 });
  await expect(page.getByTestId("live-phase")).toHaveText("녹음 중");
  await expect(page.getByTestId("live-resumed")).toContainText("2번째 파일");
  await expect.poll(async () => (await mediaList(request, projectId)).length).toBe(1);
  await page.waitForTimeout(2_500);
  await page.getByTestId("live-finish").click();
  await expect.poll(async () => (await mediaList(request, projectId)).filter((m) => m.status === "ready").length, { timeout: 60_000 }).toBe(2);
});
