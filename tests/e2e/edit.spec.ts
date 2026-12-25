import fs from "node:fs";
import path from "node:path";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { seed } from "./helpers";

/**
 * 과업2 촬영본 편집 AI — 내보내기 탭 '촬영본 편집':
 *   줄 목록(숫자 칸·키보드로 유지/삭제) → 불필요 구간 찾기(AI, 없는 줄 번호는 버림) → 컷 승인 → 줄 삭제만 반영해 만들기
 *   (컷 리스트 CSV · 원본 시간 자막 · 컷 반영 자막 · 음성) → 하이라이트 찾기 → 숏폼 후보 승인·음성 만들기
 *   → 텍스트 원고 만들기('확인 필요')·고치기·저장·409 → 원고 승인 → 자막 붙여 넣기로 목록 바꾸기 → 390px.
 * AI 는 Claude 목 서버(tests/mocks/anthropic.ts). 캡처가 필요하면 EDIT_CAPTURE_DIR=<폴더> 로 실행한다.
 */

test.use({ launchOptions: { env: { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8" } } });

const CAPTURE_DIR = process.env.EDIT_CAPTURE_DIR ?? "";

/** jfk-speech.mp3(11.1초) 길이에 맞춘 촬영본 자막 줄 */
const SEGMENTS = [
  { startMs: 0, endMs: 1_500, speaker: "김대표", text: "음..." },
  { startMs: 1_500, endMs: 4_000, speaker: "김대표", text: "가게를 연 지 3년이 됐어요." },
  { startMs: 4_000, endMs: 6_500, speaker: "김대표", text: "처음에는 손님이 하루 10명이었어요." },
  { startMs: 6_500, endMs: 9_000, speaker: "김대표", text: "지금은 하루 120명이 찾아와요." },
  { startMs: 9_000, endMs: 10_000, speaker: "김대표", text: "다시 할게요" },
  { startMs: 10_000, endMs: 11_000, speaker: "진행자", text: "고맙습니다." },
];

function section(page: Page): Locator {
  return page.getByTestId("silence-section");
}

function rows(page: Page): Locator {
  return section(page).getByTestId("edit-line");
}

function archiveItem(page: Page, format: string): Locator {
  return page.getByTestId("archive-item").and(page.locator(`[data-scope="cut"][data-format="${format}"]`));
}

async function shot(page: Page, name: string, target?: Locator) {
  if (!CAPTURE_DIR) return;
  fs.mkdirSync(CAPTURE_DIR, { recursive: true });
  const el = target ?? section(page);
  await el.scrollIntoViewIfNeeded();
  await el.screenshot({ path: path.join(CAPTURE_DIR, `${name}.png`), animations: "disabled" });
}

async function approve(page: Page, key: "cut" | "highlights" | "scripts") {
  const box = section(page).getByTestId(`approve-${key}`);
  await box.getByRole("checkbox").click();
  await expect(box).toHaveAttribute("data-approved", "true");
}

async function closeViewer(page: Page) {
  await page.getByTestId("document-viewer").getByText("닫기", { exact: true }).click();
  await expect(page.getByTestId("document-viewer")).toHaveCount(0);
}

test.describe("과업2 촬영본 편집 AI", () => {
  test("줄 목록 → AI 불필요 구간 → 컷 승인 → 컷 반영 파일 → 숏폼 후보 → 텍스트 원고 → 불러오기", async ({ page, request }) => {
    const s = await seed(request, { title: "촬영본 편집 검수", audioFixture: "jfk-speech.mp3", segments: SEGMENTS });
    const mediaId = s.media!.id;
    await page.goto(`/projects/${s.project.id}?tab=archive`);
    await expect(section(page)).toBeVisible();
    await expect(section(page).getByRole("heading", { name: "촬영본 편집", level: 2 })).toBeVisible();

    // ── 1. 줄 목록과 숫자 칸 (기본은 전사문)
    await expect(section(page).getByTestId("edit-source")).toContainText("전사문");
    await expect(section(page).getByTestId("edit-import")).toContainText("불러오면 지금 목록을 바꿔요");
    await expect(rows(page)).toHaveCount(6);
    await expect(section(page).getByTestId("edit-stat-total")).toContainText("6줄");
    await expect(section(page).getByTestId("edit-stat-cut")).toContainText("0줄");
    await expect(section(page).getByTestId("edit-stat-speech")).toContainText("0:11");
    await expect(section(page).getByTestId("edit-table")).toContainText("시간");
    await expect(section(page).getByTestId("edit-table")).toContainText("자막 줄");
    await expect(section(page).getByTestId("edit-table")).toContainText("사유");
    await shot(page, "edit-1440-list", section(page).getByTestId("edit-list"));

    // ── 2. 불필요 구간 찾기 (Claude 목): '음...'(군말)·'다시 할게요'(NG), 없는 줄 번호는 버린다
    await section(page).getByTestId("edit-ai-cuts").click();
    await expect(rows(page).nth(0)).toHaveAttribute("data-cut", "true", { timeout: 30_000 });
    await expect(rows(page).nth(4)).toHaveAttribute("data-cut", "true");
    await expect(rows(page).nth(0).getByTestId("edit-line-reason")).toHaveText("군말");
    await expect(rows(page).nth(4).getByTestId("edit-line-reason")).toHaveText("NG");
    await expect(section(page).getByTestId("edit-stat-cut")).toContainText("2줄");
    await expect(section(page).getByTestId("edit-cut-meta")).toContainText("목록에 없는 줄 번호 1개는 버렸어요");
    await expect(page.getByText("불필요 구간을 표시했어요.")).toBeVisible();

    // 키보드: 둘째 줄에서 ↓ 로 셋째 줄 → Space 로 삭제 → 다시 Space 로 유지
    await rows(page).nth(1).focus();
    await page.keyboard.press("ArrowDown");
    await expect(rows(page).nth(2)).toBeFocused();
    await page.keyboard.press("Space");
    await expect(rows(page).nth(2)).toHaveAttribute("data-cut", "true");
    await expect(rows(page).nth(2)).toHaveAttribute("aria-pressed", "true");
    await expect(rows(page).nth(2).getByTestId("edit-line-reason")).toHaveText("직접 표시");
    await expect(section(page).getByTestId("edit-stat-cut")).toContainText("3줄");
    await page.keyboard.press("Space");
    await expect(rows(page).nth(2)).toHaveAttribute("data-cut", "false");
    await expect(section(page).getByTestId("edit-stat-cut")).toContainText("2줄");

    // ── 3. 컷 승인 전에는 줄 삭제가 들어간 파일을 만들 수 없다
    const cut = section(page).getByTestId("silence-cut");
    await cut.getByTestId("silence-mode").getByRole("radio", { name: "줄 삭제만" }).click();
    await expect(cut.getByTestId("silence-create")).toBeDisabled();
    await expect(cut.getByTestId("silence-create-hint")).toContainText("컷 구간을 확인했고 승인합니다");
    await approve(page, "cut");
    await expect(section(page).getByTestId("approve-cut")).toContainText(/\d{1,2}:\d{2}/);
    await expect(cut.getByTestId("silence-summary")).toContainText("삭제 줄 2곳");

    // 만들 파일: 줄 삭제가 들어가면 컷 리스트(CSV)·원본 시간 자막이 기본으로 골라져 있다
    const outputs = cut.getByTestId("silence-outputs");
    for (const o of ["csv", "srt_source", "srt", "audio"]) await expect(outputs.locator(`[data-output="${o}"]`).getByRole("checkbox")).toHaveAttribute("data-state", "checked");
    await expect(cut.getByTestId("silence-create")).toHaveText(/컷 반영해 만들기/);
    await shot(page, "edit-1440-cut", cut);
    await cut.getByTestId("silence-create").click();
    await expect(archiveItem(page, "csv")).toHaveCount(1);
    await expect(archiveItem(page, "srt")).toHaveCount(2);
    await expect(archiveItem(page, "m4a")).toHaveCount(1, { timeout: 60_000 });
    await expect(page.getByText("컷을 반영한 파일을 만들었어요.")).toBeVisible();
    await expect(archiveItem(page, "csv")).toContainText("촬영본 편집 검수_컷반영_jfk-speech.csv");

    // 컷 리스트 다시 열기: 시작·끝·길이·사유·유지/삭제
    await archiveItem(page, "csv").getByRole("button", { name: /다시 열기/ }).click();
    const viewer = page.getByTestId("document-viewer");
    await expect(viewer.getByTestId("viewer-content")).toContainText("시작,끝,길이,사유,유지/삭제");
    await expect(viewer.getByTestId("viewer-content")).toContainText("00:00:00.000,00:00:01.500,00:00:01.500,군말,삭제");
    await expect(viewer.getByTestId("viewer-content")).toContainText("NG,삭제");
    await closeViewer(page);

    // 줄을 바꾸면 컷 승인이 풀린다
    await rows(page).nth(5).click();
    await expect(section(page).getByTestId("approve-cut")).toHaveAttribute("data-approved", "false");
    await expect(cut.getByTestId("silence-create")).toBeDisabled();
    await rows(page).nth(5).click();

    // ── 4. 하이라이트 찾기 → 숏폼 후보 (목: 보낸 둘째~넷째 줄 + 없는 범위 1개는 버림)
    await section(page).getByTestId("edit-ai-highlights").click();
    const hl = section(page).getByTestId("edit-highlight");
    await expect(hl).toHaveCount(1, { timeout: 30_000 });
    await expect(hl.first()).toContainText("목 하이라이트");
    await expect(hl.first().getByTestId("edit-highlight-range")).toContainText("00:04 ~ 00:11");
    // 후보 안의 'NG' 줄(1초)은 숏폼에서 뺀다
    await expect(hl.first().getByTestId("edit-highlight-range")).toContainText("삭제 표시 줄 1초는 빼고 만들어요");
    await expect(section(page).getByTestId("edit-highlights")).toContainText("맞지 않는 후보 1개는 버렸어요");
    await expect(hl.first().getByTestId("edit-highlight-audio")).toBeDisabled();
    await expect(hl.first().getByTestId("edit-highlight-visuals")).toHaveAttribute("href", "?tab=archive#visuals");
    await approve(page, "highlights");
    await hl.first().getByTestId("edit-highlight-audio").click();
    await expect(archiveItem(page, "m4a")).toHaveCount(2, { timeout: 60_000 });
    await expect(page.getByText("숏폼 파일을 만들었어요.")).toBeVisible();
    await expect(archiveItem(page, "m4a").filter({ hasText: "숏폼" })).toHaveCount(1);

    // ── 5. 텍스트 원고 만들기: 전사에 없는 숫자(37%)·이름(목상호)은 '확인 필요'
    await section(page).getByTestId("edit-ai-scripts").click();
    const scripts = section(page).getByTestId("edit-scripts");
    const blog = scripts.getByTestId("edit-script-blog");
    await expect(blog).toHaveValue(/목상호는 매출이 37% 늘었다고 해요/, { timeout: 30_000 });
    const facts = scripts.getByTestId("edit-script-facts-blog");
    await expect(facts).toContainText("확인 필요");
    await expect(facts).toContainText("목상호");
    await expect(facts).toContainText("37%");
    await expect(scripts.getByTestId("edit-scripts-visuals")).toHaveAttribute("href", "?tab=archive#visuals");
    await shot(page, "edit-1440-scripts", scripts);

    // 고치면 저장 전에는 승인할 수 없고, 저장하면 확인 필요가 다시 계산된다
    await blog.fill("# 가게 이야기\n\n가게를 연 지 3년이 됐어요. 지금은 하루 120명이 찾아와요.");
    await expect(scripts.getByTestId("edit-scripts-status")).toContainText("고친 내용이 아직 저장되지 않았어요");
    await expect(section(page).getByTestId("approve-scripts").getByRole("checkbox")).toBeDisabled();
    await expect(facts).toHaveCount(0);
    await scripts.getByTestId("edit-scripts-save").click();
    await expect(scripts.getByTestId("edit-scripts-status")).toContainText("저장됨 · v2");
    await approve(page, "scripts");

    // 같은 탭 맨 위 검수·내보내기: 숏폼 후보·원고는 승인됨, 컷 리스트는 줄을 바꿔 승인이 풀려 '승인 전' → 다시 체크하면 승인됨
    const review = page.getByTestId("review-section");
    const reviewRow = (id: string) => review.locator(`[data-testid="review-item"][data-item="${id}"]`);
    await expect(reviewRow("edit.shortform")).toHaveAttribute("data-state", "approved");
    await expect(reviewRow("edit.texts")).toHaveAttribute("data-state", "approved");
    await expect(reviewRow("edit.texts").getByTestId("review-item-note")).toContainText("블로그·뉴스레터·스레드");
    await expect(reviewRow("edit.cutList")).toHaveAttribute("data-state", "pending");
    await expect(reviewRow("edit.cutList").getByTestId("review-item-reason")).toContainText("컷 구간을 확인했고 승인합니다");
    await expect(reviewRow("subtitles.cut")).toHaveAttribute("data-state", "missing");
    await approve(page, "cut");
    await expect(reviewRow("edit.cutList")).toHaveAttribute("data-state", "approved");
    await expect(reviewRow("edit.cutList").getByTestId("review-item-note")).toContainText("줄 삭제 ");
    await expect(reviewRow("subtitles.cut")).toHaveAttribute("data-state", "included");
    await shot(page, "review-1440-edit", review);

    // 다른 곳에서 먼저 저장하면 409 → 새 원고 불러오기
    const state = (await (await request.get(`/api/media/${mediaId}/edit`)).json()) as { edit: { scriptsVersion: number } };
    const other = await request.patch(`/api/media/${mediaId}/edit/scripts`, { data: { baseVersion: state.edit.scriptsVersion, scripts: { newsletter: "다른 곳에서 고친 뉴스레터예요." } } });
    expect(other.status()).toBe(200);
    await blog.fill("# 가게 이야기\n\n여기서 고친 문장이에요.");
    await scripts.getByTestId("edit-scripts-save").click();
    await expect(scripts).toContainText("다른 곳에서 먼저 저장한 내용이 있어요");
    await scripts.getByTestId("edit-scripts-reload").click();
    await scripts.getByTestId("edit-script-tab-newsletter").click();
    await expect(scripts.getByTestId("edit-script-newsletter")).toHaveValue("다른 곳에서 고친 뉴스레터예요.");
    await expect(section(page).getByTestId("approve-scripts")).toHaveAttribute("data-approved", "false");

    // ── 6. 휴대폰 너비(390px): 가로 넘침 0, 줄 버튼 높이
    await page.setViewportSize({ width: 390, height: 844 });
    const box = await section(page).evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, right: el.getBoundingClientRect().right }));
    expect(box.scroll).toBeLessThanOrEqual(box.client);
    expect(box.right).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    expect((await rows(page).first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // 휴대폰 너비에서 편집 영역 버튼은 44px (터치)
    for (const id of ["edit-ai-cuts", "edit-clear", "edit-import-file", "edit-highlight-play", "edit-highlight-audio", "edit-scripts-save"]) {
      expect((await section(page).getByTestId(id).first().boundingBox())!.height, id).toBeGreaterThanOrEqual(44);
    }
    await shot(page, "edit-390-list", section(page).getByTestId("edit-list"));
    await shot(page, "edit-390-highlights", section(page).getByTestId("edit-highlights"));
    await shot(page, "edit-390-scripts", scripts);
    await page.setViewportSize({ width: 1440, height: 960 });

    // ── 7. 자막 붙여 넣기로 목록 바꾸기: 컷 승인·숏폼 후보가 풀린다, 시간 없는 글은 받지 않는다
    await section(page).getByTestId("edit-import-paste").click();
    await section(page).getByTestId("edit-paste-text").fill("그냥 메모처럼 쓴 글이에요.");
    await section(page).getByTestId("edit-paste-submit").click();
    await expect(section(page).getByTestId("edit-import")).toContainText("시간이 없는 글이라 컷을 만들 수 없어요");
    await section(page).getByTestId("edit-paste-text").fill("1\n00:00:00,500 --> 00:00:03,000\n김대표: 붙여 넣은 첫 줄\n\n2\n00:00:03,000 --> 00:00:06,000\n붙여 넣은 둘째 줄\n");
    await section(page).getByTestId("edit-paste-submit").click();
    await expect(page.getByText("SRT 자막에서 자막 2줄을 불러왔어요")).toBeVisible();
    await expect(section(page).getByTestId("edit-source")).toContainText("붙여 넣은 SRT 자막");
    await expect(rows(page)).toHaveCount(2);
    await expect(section(page).getByTestId("edit-highlights-empty")).toBeVisible();
  });

  test("데모 모드(AI 키 없음): 규칙으로 표시하고 '데모'·사유를 보여 준다 — E2E_LLM_PROVIDER=demo 일 때", async ({ page, request }) => {
    test.skip(process.env.E2E_LLM_PROVIDER !== "demo", "데모 제공자로 실행할 때만");
    const s = await seed(request, { title: "촬영본 편집 데모", audioFixture: "jfk-speech.mp3", segments: SEGMENTS });
    await page.goto(`/projects/${s.project.id}?tab=archive`);
    await expect(section(page).getByTestId("edit-ai-demo-reason")).toContainText("실제 AI 판단이 아니에요");
    await section(page).getByTestId("edit-ai-cuts").click();
    await expect(rows(page).nth(0)).toHaveAttribute("data-cut", "true", { timeout: 30_000 });
    await expect(rows(page).nth(0).getByTestId("edit-line-reason")).toHaveText("군말");
    await expect(rows(page).nth(4).getByTestId("edit-line-reason")).toHaveText("NG");
    await expect(section(page).getByTestId("edit-cut-meta")).toContainText("데모 규칙");
    await section(page).getByTestId("edit-ai-scripts").click();
    const scripts = section(page).getByTestId("edit-scripts");
    await expect(scripts.getByTestId("edit-script-blog")).toHaveValue(/\[데모\] 규칙으로 전사 문장을 옮겨 만든 초안이에요/, { timeout: 30_000 });
    await expect(scripts.getByText("데모", { exact: true }).first()).toBeVisible();
    // 데모 원고는 전사 문장만 옮기므로 '확인 필요'가 없다
    await expect(scripts.getByTestId("edit-script-facts-blog")).toHaveCount(0);
    await shot(page, "edit-1440-demo", section(page).getByTestId("edit-list"));
  });

  test("나란히 비교 캡처: 전사문 편집(기존) · 촬영본 편집 줄 목록(새) — 1440px", async ({ page, request }) => {
    test.skip(!CAPTURE_DIR, "캡처할 때만");
    const s = await seed(request, { title: "촬영본 편집 비교", audioFixture: "jfk-speech.mp3", segments: SEGMENTS });
    await page.goto(`/projects/${s.project.id}?tab=editor`);
    await expect(page.getByTestId("transcript-editor")).toBeVisible();
    await shot(page, "compare-existing-editor", page.locator("main"));
    await page.goto(`/projects/${s.project.id}?tab=archive`);
    await expect(section(page).getByTestId("edit-list")).toBeVisible();
    await shot(page, "compare-new-edit", page.locator("main"));
  });
});
