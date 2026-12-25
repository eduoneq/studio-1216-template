import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { MOCK_URL, resetMocks, seed } from "./helpers";

/** 브랜드 사진: Higgsfield 로 미리 만들어 둔 실제 이미지 8장 — 생성 없이 커버 지정 */

// ── 이 파일의 도우미 ──

async function openVisuals(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=visuals`);
  await expect(page.getByTestId("visuals-panel")).toHaveAttribute("data-configured", "true");
}

/**
 * 지금 커버가 화면에 반영됐는지 — 작업공간 머리에는 커버가 없으므로 '정보' 시트의 커버 선택으로 확인한다.
 * label: 커버로 고른 브랜드 사진 이름, null 이면 브랜드 사진이 아닌 커버(생성 이미지·기본 이미지)라 아무것도 고르지 않은 상태.
 */
async function expectInfoCover(page: Page, label: string | null) {
  await page.getByTestId("open-info").click();
  const sheet = page.getByTestId("info-sheet");
  await expect(sheet).toBeVisible();
  if (label) await expect(sheet.getByRole("radio", { name: label, exact: true })).toHaveAttribute("aria-checked", "true");
  else await expect(sheet.locator('[role="radio"][aria-checked="true"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
}

/** 인터뷰 목록 카드의 커버 이미지 (생성 이미지 커버는 목록 카드에서 보인다) */
async function listCoverSrc(page: Page, projectId: string): Promise<string | null> {
  await page.goto("/projects");
  const img = page.locator(`a[href="/projects/${projectId}"] img`).first();
  await expect(img).toBeVisible();
  return img.getAttribute("src");
}

async function higgsfieldLog(request: APIRequestContext): Promise<Array<{ method: string; path: string }>> {
  const res = await request.get(`${MOCK_URL}/higgsfield/__requests`);
  expect(res.ok()).toBeTruthy();
  return (await res.json()).log;
}

async function createCompletedVisual(request: APIRequestContext, projectId: string, body: Record<string, unknown>): Promise<string> {
  const res = await request.post(`/api/projects/${projectId}/visuals`, { data: body });
  expect(res.status(), await res.text()).toBe(201);
  const id = (await res.json()).visual.id as string;
  await expect.poll(async () => (await (await request.get(`/api/visuals/${id}`)).json()).visual.status, { timeout: 60_000, intervals: [500, 1000, 1500] }).toBe("completed");
  return id;
}

test.describe("Higgsfield 브랜드 사진", () => {
  test.beforeEach(async ({ request }) => {
    await resetMocks(request);
  });

  test("내보내기 아래 '비주얼'은 접혀 있고, 예전 주소(?tab=visuals)는 펼친 상태로 연다", async ({ page, request }) => {
    const s = await seed(request, { title: "비주얼 접힘 검수" });
    await page.goto(`/projects/${s.project.id}?tab=archive`);
    const panel = page.getByTestId("visuals-panel");
    await expect(panel).toHaveAttribute("data-configured", "true");
    const toggle = panel.getByTestId("visuals-toggle");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId("brand-cover")).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("brand-cover")).toHaveCount(8);
    // 예전 비주얼 탭 주소는 내보내기 탭 + 비주얼 펼침
    await openVisuals(page, s.project.id);
    await expect(page.getByTestId("tab-archive")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("visuals-toggle")).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("brand-cover")).toHaveCount(8);
  });

  test("생성 없이 브랜드 사진으로 인터뷰 커버를 지정한다 (Higgsfield 호출 없음)", async ({ page, request }) => {
    const title = "브랜드 커버 검수";
    const s = await seed(request, { title });
    await openVisuals(page, s.project.id);

    const quotesCover = page.locator('[data-testid="brand-cover"][data-key="quotes"]');
    await expect(quotesCover).toHaveAttribute("aria-checked", "false");
    await quotesCover.click();
    await expect(quotesCover).toHaveAttribute("aria-checked", "true");
    // '정보' 시트의 커버 선택에도 같은 사진이 골라져 있다
    await expectInfoCover(page, "따옴표");

    await page.reload();
    await expect(page.locator('[data-testid="brand-cover"][data-key="quotes"]')).toHaveAttribute("aria-checked", "true");
    const project = (await (await request.get(`/api/projects/${s.project.id}`)).json()).project;
    expect(project.coverPreset).toBe("quotes");
    expect(project.coverUrl).toBe("/brand/covers/quotes-md.webp");
    // 프리셋 지정은 비용이 들지 않는다 (Higgsfield 로 아무것도 보내지 않음)
    expect((await higgsfieldLog(request)).filter((e) => e.method === "POST")).toHaveLength(0);
  });

  test("생성 커버 ↔ 브랜드 이미지 전환, 생성 커버를 삭제하면 기본 커버로 돌아간다", async ({ page, request }) => {
    const title = "커버 전환 검수";
    const s = await seed(request, { title });
    const id = await createCompletedVisual(request, s.project.id, { kind: "cover", prompt: "A matte cobalt key. minimal 3D studio render, no text." });
    const patched = await request.patch(`/api/projects/${s.project.id}`, { data: { coverVisualId: id } });
    expect(patched.ok()).toBeTruthy();

    // 생성 커버: 인터뷰 목록 카드 이미지 = 생성 결과, '정보' 시트에서는 브랜드 사진을 고르지 않은 상태
    expect(await listCoverSrc(page, s.project.id)).toBe(`/api/visuals/${id}/file`);
    await openVisuals(page, s.project.id);
    const card = page.locator(`[data-testid="visual-card"][data-visual-id="${id}"]`);
    await expect(card.getByRole("button", { name: "현재 커버" })).toBeDisabled();
    await expectInfoCover(page, null);

    // 브랜드 사진으로 바꾸기
    await page.locator('[data-testid="brand-cover"][data-key="mic"]').click();
    await expect(page.locator('[data-testid="brand-cover"][data-key="mic"]')).toHaveAttribute("aria-checked", "true");
    await expect(card.getByRole("button", { name: "커버로 지정" })).toBeEnabled();
    await expectInfoCover(page, "마이크와 원고");

    // 다시 생성 커버로 → 삭제하면 커버 해제(기본 이미지)
    await card.getByRole("button", { name: "커버로 지정" }).click();
    await expect(card.getByRole("button", { name: "현재 커버" })).toBeDisabled();
    await expectInfoCover(page, null);
    await card.getByRole("button", { name: "비주얼 메뉴" }).click();
    await page.getByRole("menuitem", { name: "삭제" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "삭제" }).click();
    await expect(card).toHaveCount(0);
    // 목록 줄에는 지워진 생성 커버가 더 이상 보이지 않는다 (고른 커버가 없으면 그림 없이 아이콘 칸)
    await page.goto("/projects");
    const row = page.locator(`a[href="/projects/${s.project.id}"]`).first();
    await expect(row).toBeVisible();
    await expect(row.locator(`img[src="/api/visuals/${id}/file"]`)).toHaveCount(0);
    const project = (await (await request.get(`/api/projects/${s.project.id}`)).json()).project;
    expect(project.coverVisualId).toBeNull();
    expect((await request.get(`/api/visuals/${id}/file`)).status()).toBe(404);
  });
});
