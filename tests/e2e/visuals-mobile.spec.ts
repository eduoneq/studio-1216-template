import { test, expect, type Page } from "@playwright/test";
import { resetMocks, SAMPLE_SEGMENTS, seed } from "./helpers";

/**
 * 비주얼(내보내기 탭 아래 섹션, 예전 ?tab=visuals 는 펼친 상태) — 휴대폰 폭(390px)에서 가로로 밀리지 않는다.
 * (커버가 아직 없는 기본 상태에서 aspect-video 자리표시가 열 너비를 최소 내용 폭으로 넓혀 화면이 726px 로 밀리던 문제)
 */

const DRAFT = {
  summary: { headline: "지역 공방의 판로를 연 플랫폼 창업기", overview: "개요", keyPoints: [], topics: ["해외 진출"] },
  keyQuotes: [{ id: "kq_m", quote: "해외 판매를 시작하는 것입니다.", speaker: "김대표", context: "3년 목표", refs: [] }],
  questionnaire: [],
};

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

test.describe("Higgsfield 비주얼 — 모바일 폭", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ request }) => {
    await resetMocks(request);
  });

  test("390px: 커버(기본 상태)·핵심 발언 카드·모션 클립 탭 모두 가로 스크롤이 생기지 않는다", async ({ page, request }) => {
    const s = await seed(request, { title: "비주얼 모바일 검수", segments: SAMPLE_SEGMENTS, draft: DRAFT });
    await page.goto(`/projects/${s.project.id}?tab=visuals`);
    await expect(page.getByTestId("visuals-panel")).toHaveAttribute("data-configured", "true");

    // 기본(커버) 탭 — 아직 생성한 커버가 없어 자리표시가 보이는 상태
    await expect(page.getByText("아직 만든 커버가 없어요")).toBeVisible();
    await expect(page.getByRole("button", { name: "커버 생성" })).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    const placeholder = page.getByTestId("cover-latest");
    expect((await placeholder.boundingBox())!.width).toBeLessThanOrEqual(390);

    await page.getByRole("tab", { name: "핵심 발언 카드" }).click();
    await expect(page.getByTestId("quote-card-preview")).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    await page.getByRole("tab", { name: "모션 클립" }).click();
    await expect(page.getByText("먼저 이미지를 만들어 주세요")).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    // 커버를 만든 뒤(최근 커버 미리보기 + 생성 기록 카드)에도 그대로
    const created = await request.post(`/api/projects/${s.project.id}/visuals`, { data: { kind: "cover", prompt: "A matte cobalt ring. minimal 3D studio render, no text." } });
    expect(created.status(), await created.text()).toBe(201);
    const id = (await created.json()).visual.id as string;
    await expect.poll(async () => (await (await request.get(`/api/visuals/${id}`)).json()).visual.status, { timeout: 60_000, intervals: [500, 1000, 1500] }).toBe("completed");
    await page.reload();
    await expect(page.locator(`[data-testid="visual-card"][data-visual-id="${id}"]`)).toHaveAttribute("data-status", "completed");
    await expect(page.getByTestId("cover-latest").getByTestId("visual-image")).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByRole("tab", { name: "모션 클립" }).click();
    await expect(page.getByTestId("motion-source-option")).toHaveCount(1);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });
});
