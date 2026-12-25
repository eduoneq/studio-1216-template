import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { MOCK_URL, resetMocks, SAMPLE_SEGMENTS, seed } from "./helpers";

/**
 * 비주얼 넓히기 — 숏폼 표지(9:16 PNG) · 모션 9:16 · 기사 대표 이미지 2크기 · 세로 숏폼(기본 변환) · 키 없을 때 · 390px.
 * Higgsfield 는 tests/mocks/higgsfield.ts 목 서버(세로 요청 → 576×1024, 1:1 → 768×768, 세로 원본 모션 → 540×960).
 */

const DRAFT = {
  summary: { headline: "지역 공방의 판로를 연 플랫폼 창업기", overview: "개요", keyPoints: [], topics: ["해외 진출", "인재 채용"] },
  keyQuotes: [{ id: "kq_people", quote: "자금보다 사람을 구하는 게 더 어려웠어요.", speaker: "김대표", context: "창업 초기", refs: [] }],
  questionnaire: [],
};

const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;

interface HiggsfieldLogEntry {
  method: string;
  path: string;
  body: Record<string, unknown>;
  status: number;
}

async function higgsfieldLog(request: APIRequestContext): Promise<HiggsfieldLogEntry[]> {
  const res = await request.get(`${MOCK_URL}/higgsfield/__requests`);
  expect(res.ok()).toBeTruthy();
  return (await res.json()).log as HiggsfieldLogEntry[];
}

const submissions = (log: HiggsfieldLogEntry[], endpoint: string) => log.filter((e) => e.method === "POST" && e.path === `/${endpoint}`);

async function openVisuals(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=visuals`);
  await expect(page.getByTestId("visuals-panel")).toHaveAttribute("data-configured", "true");
}

function visualCards(page: Page, kind: string) {
  return page.locator(`[data-testid="visual-card"][data-kind="${kind}"]`);
}

async function createCompletedVisual(request: APIRequestContext, projectId: string, body: Record<string, unknown>): Promise<string> {
  const res = await request.post(`/api/projects/${projectId}/visuals`, { data: body });
  expect(res.status(), await res.text()).toBe(201);
  const id = (await res.json()).visual.id as string;
  await expect.poll(async () => (await (await request.get(`/api/visuals/${id}`)).json()).visual.status, { timeout: 60_000, intervals: [500, 1000, 1500] }).toBe("completed");
  return id;
}

async function getVisual(request: APIRequestContext, id: string) {
  return (await (await request.get(`/api/visuals/${id}`)).json()).visual as { width: number; height: number; outputMime: string; durationMs: number | null; provider: string; params: Record<string, unknown> };
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/** ffprobe 로 영상 크기 (PATH 의 ffprobe) */
function probeSize(file: string): [number, number] {
  const r = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file], { encoding: "utf8" });
  const [w, h] = r.stdout.trim().split(",").map(Number);
  return [w!, h!];
}

// 한글 다운로드 파일 이름이 "download" 로 바뀌지 않게 UTF-8 로캘로 띄운다 (visuals-generate 와 같은 이유)
test.use({ launchOptions: { env: { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8" } } });

test.describe("비주얼 넓히기", () => {
  test.beforeEach(async ({ request }) => {
    await resetMocks(request);
  });

  test("숏폼 표지: 제목 직접 적기 + 채널 → 9:16 배경 생성 → 완료 → 제목·채널 이름을 얹은 PNG 1080×1920", async ({ page, request }) => {
    const s = await seed(request, { title: "숏폼 표지 검수", segments: SAMPLE_SEGMENTS, draft: DRAFT });
    await openVisuals(page, s.project.id);
    await page.getByTestId("visual-tab-shortform").click();

    // 숏폼 후보가 아직 없으면 '직접 적기'가 골라져 있다
    await expect(page.getByTestId("visual-source-group-shortform")).toContainText("아직 숏폼 후보가 없어요");
    await expect(page.getByTestId("visual-source-manual")).toHaveAttribute("aria-checked", "true");

    const title = "책 한 권이 바꾼 가게";
    await page.locator("#visual-shortform-title").fill(title);
    await page.locator("#visual-shortform-channel").click();
    await page.getByRole("option", { name: /북톡/ }).click();

    // 추천 프롬프트: 영어 · 한국어 원문 없음 · 북톡 소품(책갈피)
    const prompt = page.locator("#visual-shortform-prompt");
    await expect(prompt).toHaveValue(/bookmark/i, { timeout: 15_000 });
    expect(await prompt.inputValue()).not.toMatch(HANGUL);

    // 미리보기: 흰 바탕 위 제목·채널 이름(글자) — 채널 사진으로 바꿀 수 있다
    const preview = page.getByTestId("shortform-cover-preview");
    await expect(preview.getByTestId("shortform-cover-title")).toHaveText(title);
    await expect(preview.getByTestId("shortform-cover-channel")).toHaveText("북톡");
    await page.getByTestId("shortform-background-channel").click();
    await expect(preview.getByTestId("shortform-cover-photo")).toHaveAttribute("src", /\/brand\/channels\/booktalk-lg\.webp/);
    await expect(page.getByTestId("shortform-background-source")).toContainText("북톡 채널 사진");

    await page.getByRole("button", { name: "예상 비용 확인" }).click();
    await expect(page.getByTestId("visual-estimate")).toContainText("US$0.040");
    await page.getByRole("button", { name: "표지 배경 생성" }).click();
    const item = visualCards(page, "shortform_cover").first();
    await expect(item).toHaveAttribute("data-status", "completed", { timeout: 60_000 });
    const id = (await item.getAttribute("data-visual-id"))!;
    await expect(item.getByTestId("visual-origin")).toContainText(title);
    await expect(item.getByTestId("visual-origin")).toContainText("북톡");
    // 세로 표지는 인터뷰 커버로 지정하지 않는다
    await expect(item.getByRole("button", { name: "커버로 지정" })).toHaveCount(0);

    // 생성한 배경을 고르면 미리보기 사진이 바뀐다
    await page.getByTestId("shortform-background-option").first().click();
    await expect(preview.getByTestId("shortform-cover-photo")).toHaveAttribute("src", `/api/visuals/${id}/file`);
    await expect(page.getByTestId("shortform-background-source")).toContainText("Higgsfield 생성");
    const v = await getVisual(request, id);
    expect([v.width, v.height]).toEqual([576, 1024]);
    expect(v.params.origin).toMatchObject({ kind: "manual", title });
    expect(v.params.channel).toEqual({ slug: "booktalk", name: "북톡" });

    // PNG 저장: 1080×1920
    const downloading = page.waitForEvent("download");
    await page.getByTestId("shortform-cover-save").click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe(`${title}-숏폼표지.png`);
    const png = fs.readFileSync((await download.path())!);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(png.readUInt32BE(16)).toBe(1080);
    expect(png.readUInt32BE(20)).toBe(1920);

    const sub = submissions(await higgsfieldLog(request), "recraft/v4.1/text-to-image");
    expect(sub).toHaveLength(1);
    expect(sub[0]!.body.aspect_ratio).toBe("9:16");
    expect(String(sub[0]!.body.prompt)).not.toMatch(HANGUL);
  });

  test("모션 9:16: 세로 표지를 원본으로 → 세로 영상(540×960), Seedance 본문은 소리 없음", async ({ page, request }) => {
    const s = await seed(request, { title: "모션 세로 검수", segments: SAMPLE_SEGMENTS });
    const coverId = await createCompletedVisual(request, s.project.id, { kind: "shortform_cover", prompt: "Calm studio still life with a violet bookmark, no text.", sourceKind: "manual", title: "책 한 권이 바꾼 가게" });

    await openVisuals(page, s.project.id);
    await page.getByTestId("visual-tab-motion").click();
    await expect(page.getByTestId("motion-source-option")).toHaveCount(1);
    await expect(page.getByTestId("motion-orientation")).toContainText("세로(9:16) 원본");
    await expect(page.locator("#visual-motion-prompt")).toHaveValue(/vertical/i);

    await page.getByRole("button", { name: "모션 클립 생성" }).click();
    const item = visualCards(page, "motion").first();
    await expect(item).toHaveAttribute("data-status", "completed", { timeout: 90_000 });
    const id = (await item.getAttribute("data-visual-id"))!;
    await expect(item.getByTestId("visual-video")).toHaveAttribute("poster", `/api/visuals/${coverId}/file`);

    const v = await getVisual(request, id);
    expect(v.outputMime).toBe("video/mp4");
    expect([v.width, v.height]).toEqual([540, 960]);
    expect(v.params.source).toMatchObject({ kind: "shortform_cover", aspectRatio: "9:16", width: 576, height: 1024 });
    const sub = submissions(await higgsfieldLog(request), "bytedance/seedance-2.0/image-to-video");
    expect(sub).toHaveLength(1);
    expect(sub[0]!.body).toMatchObject({ generate_audio: false });
    expect(sub[0]!.body).not.toHaveProperty("aspect_ratio");
  });

  test("기사 대표 이미지: 16:9 와 1:1 두 장을 한 번에, 글자 없이", async ({ page, request }) => {
    const s = await seed(request, { title: "기사 이미지 검수", segments: SAMPLE_SEGMENTS, draft: DRAFT });
    await openVisuals(page, s.project.id);
    await page.getByTestId("visual-tab-article").click();
    await expect(page.getByTestId("visual-source-manual")).toHaveAttribute("aria-checked", "true");

    await page.locator("#visual-article-title").fill("판로를 연 사람들");
    await page.locator("#visual-article-subtitle").fill("공방 120곳과 함께 연 온라인 판로");
    await expect(page.locator("#visual-article-size-16-9")).toBeChecked();
    await expect(page.locator("#visual-article-size-1-1")).toBeChecked();
    const prompt = page.locator("#visual-article-prompt");
    await expect(prompt).toHaveValue(/crops well to both wide and square/i, { timeout: 15_000 });
    expect(await prompt.inputValue()).not.toMatch(HANGUL);

    await page.getByRole("button", { name: /대표 이미지 생성 \(2장\)/ }).click();
    const items = visualCards(page, "article_hero");
    await expect(items).toHaveCount(2, { timeout: 30_000 });
    for (const item of await items.all()) await expect(item).toHaveAttribute("data-status", "completed", { timeout: 60_000 });

    const ids = await items.evaluateAll((els) => els.map((el) => el.getAttribute("data-visual-id")!));
    const sizes = (await Promise.all(ids.map((id) => getVisual(request, id)))).map((v) => `${v.width}x${v.height}`).sort();
    expect(sizes).toEqual(["720x403", "768x768"]);
    // 기사 이미지는 인터뷰 커버로 지정할 수 있다
    await expect(items.first().getByRole("button", { name: "커버로 지정" })).toBeVisible();
    await expect(page.getByTestId("article-latest").getByTestId("visual-image")).toHaveCount(2);

    const ratios = submissions(await higgsfieldLog(request), "recraft/v4.1/text-to-image").map((e) => e.body.aspect_ratio).sort();
    expect(ratios).toEqual(["16:9", "1:1"]);
  });

  test("세로 숏폼(기본 변환): 영상 녹음 구간 → 종이색 여백 → 1080×1920 MP4, Higgsfield 호출 없음", async ({ page, request }) => {
    const s = await seed(request, { title: "세로 숏폼 검수", audioFixture: "video-with-audio.mp4" });
    await openVisuals(page, s.project.id);
    await page.getByTestId("visual-tab-vertical").click();

    await expect(page.getByTestId("vertical-basic-notice")).toContainText("기본 변환");
    await expect(page.getByTestId("vertical-basic-notice")).toContainText("Higgsfield에는 아직 영상을 세로로 바꾸는 기능이 없어");
    await expect(page.getByTestId("visual-source-manual")).toHaveAttribute("aria-checked", "true");

    await page.locator("#visual-vertical-start").fill("0.5");
    await page.locator("#visual-vertical-end").fill("0.7");
    await expect(page.locator("#visual-vertical-range-hint")).toHaveText("1초 이상이어야 해요");
    await expect(page.getByRole("button", { name: "세로 숏폼 만들기" })).toBeDisabled();
    await page.locator("#visual-vertical-end").fill("2.5");
    await expect(page.locator("#visual-vertical-range-hint")).toContainText("길이 2초");
    await page.getByTestId("visual-vertical-frame").getByRole("radio", { name: "종이색 여백" }).click();
    await page.getByRole("button", { name: "세로 숏폼 만들기" }).click();

    const item = visualCards(page, "shortform_vertical").first();
    await expect(item).toHaveAttribute("data-status", "completed", { timeout: 90_000 });
    const id = (await item.getAttribute("data-visual-id"))!;
    await expect(item.getByTestId("visual-vertical-meta")).toContainText("기본 변환");
    await expect(item.getByTestId("visual-vertical-meta")).toContainText("종이색 여백");
    await expect(item).toContainText("이 서버에서 변환");
    await expect(item.getByTestId("visual-video")).toHaveAttribute("src", `/api/visuals/${id}/file`);
    await expect(item.getByRole("button", { name: "커버로 지정" })).toHaveCount(0);

    const v = await getVisual(request, id);
    expect(v.provider).toBe("local");
    expect(v.outputMime).toBe("video/mp4");
    expect([v.width, v.height]).toEqual([1080, 1920]);
    const file = await request.get(`/api/visuals/${id}/file?download=1`);
    expect(file.ok()).toBeTruthy();
    const out = test.info().outputPath("vertical.mp4");
    fs.writeFileSync(out, await file.body());
    expect(probeSize(out)).toEqual([1080, 1920]);

    const log = await higgsfieldLog(request);
    expect(log.filter((e) => e.method === "POST")).toHaveLength(0);
  });

  test("세 출처: 원고를 만들면 카드에 '원고 기사 초안 인용', 기사에 '원고 기사 초안'이 출처 이름과 함께 보이고, 승인하면 앞으로 온다", async ({ page, request }) => {
    test.skip(process.env.E2E_LLM_PROVIDER === "demo", "목 Claude 원고가 필요하다 (데모 모드는 단위 시험이 확인)");
    const s = await seed(request, { title: "세 출처 검수", segments: SAMPLE_SEGMENTS, draft: DRAFT });
    const started = await request.post(`/api/projects/${s.project.id}/script`);
    expect(started.status(), await started.text()).toBe(202);
    const scriptOf = async () => (await (await request.get(`/api/projects/${s.project.id}/script`)).json()).script as { status: string; version: number; article: string } | null;
    await expect.poll(async () => (await scriptOf())?.status, { timeout: 60_000, intervals: [500, 1000, 1500] }).toBe("ready");

    // 승인 전: 정리 핵심 발언(검토 전) → 원고 기사 초안 인용(승인 전) 순서, 처음 고른 발언은 정리 발언
    await openVisuals(page, s.project.id);
    await page.getByRole("tab", { name: "핵심 발언 카드" }).click();
    const quoteGroup = page.getByTestId("visual-source-group-quote");
    const scriptGroup = page.getByTestId("visual-source-group-script_quote");
    await expect(quoteGroup).toContainText("정리 핵심 발언 · 검토 전");
    await expect(scriptGroup).toContainText("원고 기사 초안 인용 · 승인 전");
    const groupOrder = () => page.locator('[data-testid^="visual-source-group-"]').evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
    expect(await groupOrder()).toEqual(["visual-source-group-quote", "visual-source-group-script_quote"]);
    await expect(quoteGroup.getByTestId("quote-option").first()).toHaveAttribute("aria-checked", "true");

    await page.getByTestId("visual-tab-article").click();
    const articleGroup = page.getByTestId("visual-source-group-article");
    await expect(articleGroup).toContainText("원고 기사 초안 · 승인 전");
    await expect(articleGroup).toContainText("목 부제: 작은 가게가 단골을 만든 방법");
    await expect(articleGroup.getByTestId("visual-source-option")).toHaveAttribute("aria-checked", "true");
    expect(await page.locator("#visual-article-title").inputValue()).not.toBe("");

    // 원고 승인 → 원고 출처가 앞으로, 처음 고른 발언도 원고 인용
    const cur = (await scriptOf())!;
    const approved = await request.patch(`/api/projects/${s.project.id}/script`, { data: { baseVersion: cur.version, approved: true } });
    expect(approved.status(), await approved.text()).toBe(200);
    await openVisuals(page, s.project.id);
    await page.getByRole("tab", { name: "핵심 발언 카드" }).click();
    await expect(scriptGroup).toContainText("원고 기사 초안 인용 · 승인 완료");
    expect(await groupOrder()).toEqual(["visual-source-group-script_quote", "visual-source-group-quote"]);
    await expect(scriptGroup.getByTestId("quote-option").first()).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("visual-tab-article").click();
    await expect(articleGroup).toContainText("원고 기사 초안 · 승인 완료");
  });

  test("촬영본 편집 숏폼 후보: 하이라이트를 찾고 승인하면 숏폼 표지·세로 숏폼에 '촬영본 편집 숏폼 후보 · 승인 완료' 묶음, 처음 선택·제목이 그 후보", async ({ page, request }) => {
    const s = await seed(request, { title: "숏폼 후보 출처", segments: SAMPLE_SEGMENTS, draft: DRAFT });
    const mediaId = s.media!.id;
    const started = await request.post(`/api/media/${mediaId}/edit/ai`, { data: { kind: "highlights" } });
    expect(started.status(), await started.text()).toBe(202);
    const stateOf = async () => (await (await request.get(`/api/media/${mediaId}/edit`)).json()) as { edit: { version: number; highlights: Array<{ id: string; title: string }> } };
    await expect.poll(async () => (await stateOf()).edit.highlights.length, { timeout: 60_000, intervals: [500, 1000, 1500] }).toBeGreaterThan(0);
    const first = (await stateOf()).edit.highlights[0]!;

    // 승인 전
    await openVisuals(page, s.project.id);
    await page.getByTestId("visual-tab-shortform").click();
    const group = page.getByTestId("visual-source-group-shortform");
    await expect(group).toContainText("촬영본 편집 숏폼 후보 · 승인 전");
    await expect(group).toContainText(first.title);
    await expect(group.getByTestId("visual-source-option").first()).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("#visual-shortform-title")).toHaveValue(first.title);

    // 숏폼 후보 승인 → 묶음 이름이 승인 완료, 세로 숏폼 탭도 같은 후보
    const approved = await request.post(`/api/media/${mediaId}/edit/approve`, { data: { key: "highlights", approved: true, version: (await stateOf()).edit.version } });
    expect(approved.status(), await approved.text()).toBe(200);
    await openVisuals(page, s.project.id);
    await page.getByTestId("visual-tab-shortform").click();
    await expect(group).toContainText("촬영본 편집 숏폼 후보 · 승인 완료");
    await expect(group.getByTestId("visual-source-option").first()).toHaveAttribute("aria-checked", "true");
    const sources = (await (await request.get(`/api/projects/${s.project.id}/visuals/sources`)).json()).sources as Array<{ kind: string; id: string; approved: boolean; sourceLabel: string }>;
    expect(sources[0]).toMatchObject({ kind: "shortform", id: `${mediaId}:${first.id}`, approved: true, sourceLabel: "촬영본 편집 숏폼 후보" });
  });

  test("검수 화면의 '비주얼 만들기' 링크(?tab=archive#visuals)로 들어오면 비주얼 섹션이 펼쳐진다", async ({ page, request }) => {
    const s = await seed(request, { title: "비주얼 앵커 검수", segments: SAMPLE_SEGMENTS, draft: DRAFT });
    await page.goto(`/projects/${s.project.id}?tab=archive#visuals`);
    const panel = page.locator("#visuals");
    await expect(panel).toHaveAttribute("data-testid", "visuals-panel");
    await expect(panel).toHaveAttribute("data-configured", "true");
    await expect(page.getByTestId("visuals-toggle")).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("visual-tab-shortform")).toBeVisible();
    await expect(panel).toBeInViewport();
  });

  test("Higgsfield 키가 없으면 '연결 필요' 한 줄만 — 새 생성기·가짜 결과 없음", async ({ page, request }) => {
    const s = await seed(request, { title: "비주얼 키 없음 검수", segments: SAMPLE_SEGMENTS, draft: DRAFT });
    // E2E 서버는 목 키로 떠 있으므로, 연결 상태 응답만 '키 없음'으로 바꿔 화면을 확인한다 (서버 쪽 키 없음은 단위 시험)
    await page.route("**/api/visuals/models", async (route) => {
      const res = await route.fetch();
      const json = await res.json();
      await route.fulfill({ response: res, json: { ...json, configured: false } });
    });
    await page.goto(`/projects/${s.project.id}?tab=visuals`);
    const panel = page.getByTestId("visuals-panel");
    await expect(panel).toHaveAttribute("data-configured", "false");
    await expect(page.getByTestId("visuals-not-configured")).toContainText("연결 필요");
    await expect(page.getByTestId("visuals-toggle")).toHaveCount(0);
    for (const t of ["shortform", "article", "vertical"]) await expect(page.getByTestId(`visual-tab-${t}`)).toHaveCount(0);
    await expect(page.getByTestId("visual-card")).toHaveCount(0);
  });
});

test.describe("비주얼 넓히기 — 390px", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ request }) => {
    await resetMocks(request);
  });

  test("숏폼 표지·세로 카드·기사·세로 숏폼 탭과 새 생성 기록 카드에서 가로 스크롤이 생기지 않는다", async ({ page, request }) => {
    const s = await seed(request, { title: "비주얼 넓히기 모바일 검수", audioFixture: "video-with-audio.mp4", segments: SAMPLE_SEGMENTS, draft: DRAFT });
    await createCompletedVisual(request, s.project.id, { kind: "shortform_cover", prompt: "Calm studio still life, no text.", sourceKind: "manual", title: "아주 긴 숏폼 제목이 표지와 생성 기록에서 줄바꿈되는지 확인하는 문장", channel: "우리집인테리어" });
    await openVisuals(page, s.project.id);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    await page.getByTestId("visual-tab-shortform").click();
    await expect(page.getByTestId("shortform-cover-preview")).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    await page.getByTestId("visual-tab-quote_card").click();
    await page.getByTestId("quote-card-format").getByRole("radio", { name: "9:16 스토리" }).click();
    await expect(page.getByTestId("quote-card-preview")).toHaveAttribute("data-format", "story");
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    await page.getByTestId("visual-tab-article").click();
    await expect(page.locator("#visual-article-title")).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    await page.getByTestId("visual-tab-vertical").click();
    await expect(page.getByTestId("vertical-basic-notice")).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    // 생성 기록: 숏폼으로 거르기
    await page.getByRole("group", { name: "종류로 거르기" }).getByRole("button", { name: "숏폼" }).click();
    await expect(page.locator('[data-testid="visual-card"][data-kind="shortform_cover"]')).toHaveCount(1);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    // 터치 크기: 새 생성기의 고르기 칸·출처 항목은 휴대폰 폭에서 44px 이상
    await page.getByTestId("visual-tab-vertical").click();
    for (const target of [page.getByTestId("visual-vertical-frame").getByRole("radio", { name: "종이색 여백" }), page.getByTestId("visual-source-manual")]) {
      expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
  });
});
