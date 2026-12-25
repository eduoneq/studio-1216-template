import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { MOCK_URL, resetMocks, seed, setMock } from "./helpers";

/** 실패는 사유를 남기고(새로고침 후에도), 일시적 오류는 같은 요청으로 재시도하며, 취소·삭제할 수 있다 */

// ── 이 파일의 도우미 ──

async function openVisuals(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=visuals`);
  await expect(page.getByTestId("visuals-panel")).toHaveAttribute("data-configured", "true");
}

function visualCards(page: Page) {
  return page.locator('[data-testid="visual-card"]');
}

async function higgsfieldLog(request: APIRequestContext): Promise<Array<{ method: string; path: string; idempotencyKey: string | null; status: number }>> {
  const res = await request.get(`${MOCK_URL}/higgsfield/__requests`);
  expect(res.ok()).toBeTruthy();
  return (await res.json()).log;
}

async function higgsfieldGenerations(request: APIRequestContext): Promise<Array<{ id: string; polls: number; canceled: boolean; createdAt: number }>> {
  const res = await request.get(`${MOCK_URL}/higgsfield/__requests`);
  expect(res.ok()).toBeTruthy();
  return (await res.json()).generations;
}

test.describe("Higgsfield 비주얼 실패·재시도·취소", () => {
  test.beforeEach(async ({ request }) => {
    await resetMocks(request);
  });

  test("콘텐츠 정책 거부(nsfw): 실패 사유(과금되지 않음)가 새로고침 후에도 남고, 다시 생성할 수 있다", async ({ page, request }) => {
    await setMock(request, { service: "higgsfield", mode: "nsfw" });
    const s = await seed(request, { title: "비주얼 실패 검수" });
    await openVisuals(page, s.project.id);
    await page.getByRole("button", { name: "커버 생성" }).click();

    const item = visualCards(page).first();
    await expect(item).toHaveAttribute("data-status", "failed", { timeout: 60_000 });
    await expect(item.getByRole("alert")).toContainText("콘텐츠 정책에 걸려 만들지 못했어요(과금되지 않음)");
    await expect(item.getByRole("alert")).toContainText("HF_NSFW");

    await page.reload();
    const again = visualCards(page).first();
    await expect(again).toHaveAttribute("data-status", "failed");
    await expect(again.getByRole("alert")).toContainText("콘텐츠 정책에 걸려 만들지 못했어요(과금되지 않음)");
    const dto = (await (await request.get(`/api/projects/${s.project.id}/visuals`)).json()).visuals[0];
    expect(dto.error).toMatchObject({ code: "HF_NSFW" });

    // 정상으로 돌린 뒤 같은 설정으로 다시 생성 → 완료
    await setMock(request, { service: "higgsfield", mode: "ok" });
    await again.getByRole("button", { name: "다시 만들기" }).click();
    await expect(visualCards(page)).toHaveCount(2);
    await expect(visualCards(page).first()).toHaveAttribute("data-status", "completed", { timeout: 60_000 });
    await expect(visualCards(page).nth(1)).toHaveAttribute("data-status", "failed");
  });

  test("대기열 가득 참(429): 같은 Idempotency-Key 로 자동 재시도해 한 번만 생성된다", async ({ page, request }) => {
    await setMock(request, { service: "higgsfield", mode: "queue_full_once" });
    const s = await seed(request, { title: "비주얼 재시도 검수" });
    await openVisuals(page, s.project.id);
    await page.getByRole("button", { name: "커버 생성" }).click();
    await expect(visualCards(page).first()).toHaveAttribute("data-status", "completed", { timeout: 60_000 });

    const subs = (await higgsfieldLog(request)).filter((e) => e.method === "POST" && e.path === "/recraft/v4.1/text-to-image");
    expect(subs.map((e) => e.status)).toEqual([429, 200]);
    expect(subs[0]!.idempotencyKey).toBe(subs[1]!.idempotencyKey);
  });

  test("인증 실패(401): HF_AUTH 사유가 남는다", async ({ page, request }) => {
    await setMock(request, { service: "higgsfield", mode: "auth_error" });
    const s = await seed(request, { title: "비주얼 인증 검수" });
    await openVisuals(page, s.project.id);
    await page.getByRole("button", { name: "커버 생성" }).click();
    const item = visualCards(page).first();
    await expect(item).toHaveAttribute("data-status", "failed", { timeout: 60_000 });
    await expect(item.getByRole("alert")).toContainText("Higgsfield 인증에 실패했어요");
    await expect(item.getByRole("alert")).toContainText("HF_AUTH");
  });

  test("생성 중(Higgsfield 대기열)에 비주얼·인터뷰를 삭제하면 Higgsfield 요청도 취소하고(과금 없음) 폴링을 멈춘다", async ({ request }) => {
    test.setTimeout(90_000);
    // 요청이 Higgsfield 대기열에 계속 머문다 — 대기 중에는 취소가 받아들여진다
    await setMock(request, { service: "higgsfield", mode: "ok", queuedPolls: 100_000, pollsToComplete: 200_000 });
    for (const target of ["visual", "project"] as const) {
      const s = await seed(request, { title: `비주얼 삭제 시 취소 검수 (${target})` });
      const before = (await higgsfieldGenerations(request)).length;
      const created = await request.post(`/api/projects/${s.project.id}/visuals`, { data: { kind: "cover", prompt: "A matte cobalt ring. minimal 3D studio render, no text." } });
      expect(created.status(), await created.text()).toBe(201);
      const visualId = (await created.json()).visual.id as string;

      // Higgsfield 가 접수하고 상태 조회(대기열)가 시작될 때까지
      await expect.poll(async () => (await higgsfieldGenerations(request)).slice(before).find((g) => g.polls >= 1)?.id ?? null, { timeout: 30_000 }).not.toBeNull();
      const gen = (await higgsfieldGenerations(request)).slice(before)[0]!;
      expect(gen.canceled).toBe(false);

      const del = target === "visual" ? await request.delete(`/api/visuals/${visualId}`) : await request.delete(`/api/projects/${s.project.id}`);
      expect(del.ok(), await del.text()).toBeTruthy();

      // 행이 지워졌어도(프로젝트 삭제는 작업 행까지 연쇄 삭제) 같은 request_id 로 취소가 나가고 Higgsfield 가 받아들인다
      await expect.poll(async () => (await higgsfieldLog(request)).filter((e) => e.method === "POST" && e.path === `/requests/${gen.id}/cancel`).map((e) => e.status), { timeout: 15_000 }).toEqual([202]);
      expect((await higgsfieldGenerations(request)).find((g) => g.id === gen.id)?.canceled).toBe(true);
      // 폴링도 멈춘다 (다음 조회 간격 3초 이상 지나도 더 묻지 않는다)
      const polls = (await higgsfieldLog(request)).filter((e) => e.path === `/requests/${gen.id}/status`).length;
      await new Promise((r) => setTimeout(r, 4_500));
      expect((await higgsfieldLog(request)).filter((e) => e.path === `/requests/${gen.id}/status`)).toHaveLength(polls);
      expect((await request.get(`/api/visuals/${visualId}`)).status()).toBe(404);
    }
  });

  test("생성 중 취소 → 취소됨, 삭제하면 목록에서 사라진다", async ({ page, request }) => {
    await setMock(request, { service: "higgsfield", mode: "ok", pollsToComplete: 10_000 });
    const s = await seed(request, { title: "비주얼 취소 검수" });
    await openVisuals(page, s.project.id);
    await page.getByRole("button", { name: "커버 생성" }).click();
    const item = visualCards(page).first();
    await expect(item).toHaveAttribute("data-status", "processing", { timeout: 30_000 });
    // 단계 문구는 해요체 진행 문구(모델·서비스 이름은 넣지 않는다)
    await expect(item.getByTestId("visual-stage")).toContainText("만드는 중이에요", { timeout: 30_000 });
    await item.getByRole("button", { name: "취소" }).click();
    await expect(item).toHaveAttribute("data-status", "canceled", { timeout: 30_000 });
    await expect(item).toContainText("취소한 생성이에요");

    await item.getByRole("button", { name: "비주얼 메뉴" }).click();
    await page.getByRole("menuitem", { name: "삭제" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "삭제" }).click();
    await expect(visualCards(page)).toHaveCount(0);
    const list = (await (await request.get(`/api/projects/${s.project.id}/visuals`)).json()).visuals;
    expect(list).toHaveLength(0);
  });
});
