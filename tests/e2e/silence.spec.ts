import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { createProjectViaApi, JFK_SEGMENTS, mediaRow, seed } from "./helpers";

/**
 * 과업2 무음 빼기 — 내보내기 탭: 무음 찾기 → 줄어드는 길이·구간 막대 → 만들 파일 고르기 → 무음 빼고 만들기
 * → '내보낸 파일'에 XML·SRT·M4A(또는 MP4) → 다시 열기(재생·원문) → 내려받기.
 * 캡처가 필요하면 SILENCE_CAPTURE_DIR=<폴더> 로 실행한다(분석 전·분석 후·만드는 중 × 1440·390).
 */

test.use({ launchOptions: { env: { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8" } } });

const CAPTURE_DIR = process.env.SILENCE_CAPTURE_DIR ?? "";
const TMP = path.resolve(__dirname, "../.tmp/silence-e2e");
const PATTERN_AUDIO = "aevalsrc='if(lt(mod(t,6),4),0.4*sin(2*PI*440*t),0)|if(lt(mod(t,6),4),0.4*sin(2*PI*660*t),0)':s=48000:d=24";

async function capture(page: Page, name: string) {
  if (!CAPTURE_DIR) return;
  fs.mkdirSync(CAPTURE_DIR, { recursive: true });
  await page.getByTestId("silence-section").scrollIntoViewIfNeeded();
  await page.getByTestId("silence-section").screenshot({ path: path.join(CAPTURE_DIR, `${name}.png`), animations: "disabled" });
}

/** 소리 4초 + 무음 2초 × 4 (24초) 영상 — 테스트 때만 만든다(저장소에 넣지 않음) */
function makePatternVideo(): string {
  fs.mkdirSync(TMP, { recursive: true });
  const out = path.join(TMP, "무음 시험 영상.mp4");
  if (fs.existsSync(out)) return out;
  execFileSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-nostdin",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=640x360:rate=25:duration=24",
      "-f",
      "lavfi",
      "-i",
      PATTERN_AUDIO,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      out,
    ],
    { stdio: "pipe" },
  );
  return out;
}

function section(page: Page): Locator {
  return page.getByTestId("silence-section");
}

function archiveItem(page: Page, format: string): Locator {
  return page.getByTestId("archive-item").and(page.locator(`[data-scope="cut"][data-format="${format}"]`));
}

async function chip(page: Page, groupTestId: string, label: string) {
  await section(page).getByTestId(groupTestId).getByRole("radio", { name: label }).click();
  await expect(section(page).getByTestId(groupTestId).getByRole("radio", { name: label })).toHaveAttribute("data-state", "checked");
}

async function closeViewer(page: Page) {
  await page.getByTestId("document-viewer").getByText("닫기", { exact: true }).click();
  await expect(page.getByTestId("document-viewer")).toHaveCount(0);
}

async function expectNoOverflow(page: Page) {
  const box = await section(page).evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, right: el.getBoundingClientRect().right }));
  expect(box.scroll).toBeLessThanOrEqual(box.client);
  expect(box.right).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

test.describe("과업2 무음 빼기", () => {
  test("음성: 무음을 찾아 줄어드는 길이를 보고, 컷 목록·자막·무음 뺀 음성을 만들어 다시 열고 내려받는다", async ({ page, request }) => {
    const s = await seed(request, { title: "무음 빼기 음성 검수", audioFixture: "jfk-speech.mp3", segments: JFK_SEGMENTS });
    await page.goto(`/projects/${s.project.id}?tab=archive`);
    await expect(section(page)).toBeVisible();
    // 분석 전: 설정과 '무음 찾기'
    await expect(section(page).getByTestId("silence-analyze")).toBeVisible();
    await expect(section(page).getByTestId("silence-noise").getByRole("radio", { name: "보통" })).toHaveAttribute("data-state", "checked");
    await capture(page, "silence-1440-before");
    if (CAPTURE_DIR) {
      await page.setViewportSize({ width: 390, height: 844 });
      await capture(page, "silence-390-before");
      await page.setViewportSize({ width: 1440, height: 960 });
    }

    // 짧은 연설 녹음이라 '시끄러운 곳'·0.5초로 찾는다
    await chip(page, "silence-noise", "시끄러운 곳");
    await chip(page, "silence-min", "0.5초");
    await section(page).getByTestId("silence-analyze").click();
    const summary = section(page).getByTestId("silence-summary");
    await expect(summary).toContainText(/무음 2곳 · \d+초 줄어요/);
    await expect(summary).toContainText("(0:11 → 0:10)");
    await expect(section(page).getByTestId("silence-bar").locator("[data-silence-cut]")).toHaveCount(2);
    await capture(page, "silence-1440-after");

    // 최소 길이를 늘리면 다시 찾지 않고 바로 다시 계산한다
    await chip(page, "silence-min", "0.8초");
    await expect(section(page).getByText("이 설정으로는 뺄 무음이 없어요")).toBeVisible();
    await chip(page, "silence-min", "0.5초");
    await expect(summary).toContainText("무음 2곳");

    // 음성 녹음: 기본은 음성·자막, 영상 항목은 없다. XML 도 고른다
    const outputs = section(page).getByTestId("silence-outputs");
    await expect(outputs.locator('[data-output="video"]')).toHaveCount(0);
    await expect(outputs.locator('[data-output="audio"]').getByRole("checkbox")).toHaveAttribute("data-state", "checked");
    await expect(outputs.locator('[data-output="srt"]').getByRole("checkbox")).toHaveAttribute("data-state", "checked");
    await outputs.locator('[data-output="xml"]').getByText("편집용 컷 목록").click();
    await expect(outputs.locator('[data-output="xml"]').getByRole("checkbox")).toHaveAttribute("data-state", "checked");
    await expect(outputs.locator('[data-output="xml"]')).toContainText("Premiere Pro·DaVinci Resolve 에서 가져오기 — 원본 화질 그대로 편집");

    await section(page).getByTestId("silence-create").click();
    await expect(archiveItem(page, "xml")).toHaveCount(1);
    await expect(archiveItem(page, "srt")).toHaveCount(1);
    await expect(archiveItem(page, "m4a")).toHaveCount(1, { timeout: 60_000 });
    await expect(page.getByText("무음 뺀 파일을 만들었어요.")).toBeVisible();
    // 파일 이름: 인터뷰_무음뺌_녹음.확장자
    await expect(archiveItem(page, "m4a")).toContainText("무음 빼기 음성 검수_무음뺌_jfk-speech.m4a");
    // 바로 내려받기 아래, 내보낸 파일 위
    const order = await page.evaluate(() => {
      const all = Array.from(document.querySelectorAll("[data-testid]")).map((el) => el.getAttribute("data-testid"));
      return ["export-presets", "silence-section", "archive-list"].map((id) => all.indexOf(id));
    });
    expect(order[0]).toBeGreaterThanOrEqual(0);
    expect(order[0]).toBeLessThan(order[1]!);
    expect(order[1]).toBeLessThan(order[2]!);

    // 다시 열기: 무음 뺀 음성은 앱 안에서 재생된다
    await archiveItem(page, "m4a").getByRole("button", { name: /다시 열기/ }).click();
    const viewer = page.getByTestId("document-viewer");
    const audio = viewer.getByTestId("viewer-audio");
    await expect(audio).toBeVisible();
    await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.duration), { timeout: 20_000 }).toBeGreaterThan(9);
    const duration = await audio.evaluate((el: HTMLAudioElement) => el.duration);
    expect(duration).toBeLessThan(10.6);
    await expect(viewer).toContainText(/무음 2곳 · \d+초 뺐어요 · 길이 0:10/);
    const [download] = await Promise.all([page.waitForEvent("download"), viewer.getByRole("link", { name: "내려받기" }).click()]);
    expect(download.suggestedFilename()).toBe("무음 빼기 음성 검수_무음뺌_jfk-speech.m4a");
    await closeViewer(page);

    // 다시 열기: XML 은 원문으로 보인다
    await archiveItem(page, "xml").getByRole("button", { name: /다시 열기/ }).click();
    await expect(viewer.getByTestId("viewer-content")).toContainText("<xmeml version=\"5\">");
    await expect(viewer.getByTestId("viewer-content")).toContainText("jfk-speech.mp3");
    await closeViewer(page);

    // 자막: 무음을 뺀 시간으로 당겨졌다 (마지막 문장 끝이 원래 11초 → 10초대)
    await archiveItem(page, "srt").getByRole("button", { name: /다시 열기/ }).click();
    await expect(viewer.getByTestId("viewer-content")).toContainText("00:00:00,000 -->");
    await expect(viewer.getByTestId("viewer-content")).not.toContainText("00:00:11,000");
    await closeViewer(page);

    // 휴대폰 너비(390px)에서 가로로 넘치지 않는다
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoOverflow(page);
    await capture(page, "silence-390-after");
    const create = section(page).getByTestId("silence-create");
    expect((await create.boundingBox())!.height).toBeGreaterThanOrEqual(36);
  });

  test("영상: 올린 영상의 무음을 빼 MP4 를 만들고, 만드는 중 진행률을 보여 준 뒤 앱 안에서 재생한다", async ({ page, request }) => {
    const file = makePatternVideo();
    const projectId = await createProjectViaApi(request, "무음 빼기 영상 검수");
    await page.goto(`/projects/${projectId}?tab=files`);
    const advanced = page.getByTestId("upload-advanced");
    await advanced.getByRole("button", { name: "고급 설정" }).click();
    const auto = advanced.getByRole("switch", { name: "올리면 바로 받아쓰기" });
    if ((await auto.getAttribute("aria-checked")) === "true") await auto.click();
    await page.getByTestId("upload-input").setInputFiles(file);
    await expect(mediaRow(page, "무음 시험 영상.mp4")).toHaveAttribute("data-status", "ready", { timeout: 60_000 });

    await page.goto(`/projects/${projectId}?tab=archive`);
    await expect(section(page)).toBeVisible();
    await section(page).getByTestId("silence-analyze").click();
    await expect(section(page).getByTestId("silence-summary")).toContainText("무음 4곳 · 7초 줄어요 (0:24 → 0:17)");

    // 영상 기본: XML·자막·영상. 전사문이 없어 자막은 막히고 사유가 보인다
    const outputs = section(page).getByTestId("silence-outputs");
    await expect(outputs.locator('[data-output="xml"]').getByRole("checkbox")).toHaveAttribute("data-state", "checked");
    await expect(outputs.locator('[data-output="video"]').getByRole("checkbox")).toHaveAttribute("data-state", "checked");
    await expect(outputs.locator('[data-output="srt"]')).toHaveAttribute("data-blocked", "NO_TRANSCRIPT");
    await expect(outputs.locator('[data-output="srt"]')).toContainText("아직 전사문이 없어요");
    await expect(outputs.locator('[data-output="srt"]').getByRole("checkbox")).toBeDisabled();

    await section(page).getByTestId("silence-create").click();
    await expect(archiveItem(page, "xml")).toHaveCount(1);
    await expect(section(page).getByTestId("silence-progress")).toBeVisible();
    await capture(page, "silence-1440-making");
    await expect(archiveItem(page, "mp4")).toHaveCount(1, { timeout: 90_000 });
    await expect(section(page).getByTestId("silence-progress")).toHaveCount(0);

    await archiveItem(page, "mp4").getByRole("button", { name: /다시 열기/ }).click();
    const video = page.getByTestId("document-viewer").getByTestId("viewer-video");
    await expect(video).toBeVisible();
    await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.videoWidth), { timeout: 20_000 }).toBe(640);
    const duration = await video.evaluate((el: HTMLVideoElement) => el.duration);
    expect(Math.abs(duration - 17.4)).toBeLessThan(0.1);
    if (CAPTURE_DIR) await page.getByTestId("document-viewer").screenshot({ path: path.join(CAPTURE_DIR, "silence-1440-viewer-mp4.png"), animations: "disabled" });
    await closeViewer(page);

    // XML 에는 영상 트랙과 25fps 가 들어 있다
    await archiveItem(page, "xml").getByRole("button", { name: /다시 열기/ }).click();
    const content = page.getByTestId("document-viewer").getByTestId("viewer-content");
    await expect(content).toContainText("<timebase>25</timebase>");
    await expect(content).toContainText("<video>");
    await closeViewer(page);

    // 휴대폰 너비: 만드는 중 화면도 캡처한다(다시 만들기 → 진행률)
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoOverflow(page);
    if (CAPTURE_DIR) {
      await outputs.locator('[data-output="xml"]').getByText("편집용 컷 목록").click();
      await section(page).getByTestId("silence-create").click();
      await expect(section(page).getByTestId("silence-progress")).toBeVisible();
      await capture(page, "silence-390-making");
      await expect(archiveItem(page, "mp4")).toHaveCount(2, { timeout: 90_000 });
    }
  });
});
