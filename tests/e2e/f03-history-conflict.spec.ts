import { test, expect, type Page } from "@playwright/test";
import { seed } from "./helpers";

/**
 * S12-F03 — 동시 수정 충돌, 버전 기록 되돌리기, 딥링크(근거 문장 이동), 긴 전사문, 편집 API.
 */
const SEGMENTS = [
  { startMs: 0, endMs: 2500, speaker: "인터뷰어", text: "오늘 인터뷰에 응해 주셔서 감사합니다." },
  { startMs: 2500, endMs: 5200, speaker: "김대표", text: "대학 때부터 지역 공방들이 판로가 없어 문을 닫는 걸 보고 플랫폼을 만들고 싶었습니다." },
  { startMs: 5200, endMs: 7400, speaker: "인터뷰어", text: "처음 1년 동안 가장 어려웠던 점은 무엇이었나요?" },
  { startMs: 7400, endMs: 9600, speaker: "김대표", text: "자금보다 사람을 구하는 게 더 어려웠어요." },
  { startMs: 9600, endMs: 11000, speaker: "김대표", text: "지금은 입점 공방이 120곳입니다." },
];

const row = (page: Page, n: number) => page.getByTestId("segment-row").nth(n - 1);

async function openEditor(page: Page, projectId: string, query = "") {
  await page.goto(`/projects/${projectId}?tab=editor${query}`);
  await expect(page.getByTestId("transcript-editor")).toBeVisible();
}

test.describe("S12-F03 충돌·이력·딥링크", () => {
  test("다른 창에서 먼저 저장하면 충돌 창이 뜨고, 덮어쓰기 또는 최신 내용 불러오기를 고를 수 있다", async ({ context, request }) => {
    const s = await seed(request, { title: "F03 충돌", audioFixture: "jfk-speech.mp3", segments: SEGMENTS });
    const pageA = await context.newPage();
    const pageB = await context.newPage();
    await openEditor(pageA, s.project.id);
    await openEditor(pageB, s.project.id);

    // B 가 먼저 고치기 시작(아직 저장 안 함, v1 기준)
    await row(pageB, 2).getByTestId("segment-text").fill("B 창에서 고친 둘째 문장입니다.");
    // A 가 1번 문장을 고쳐 먼저 저장 → v2
    await row(pageA, 1).getByTestId("segment-text").fill("A 창에서 고친 첫 문장입니다.");
    await pageA.getByTestId("save-button").click();
    await expect(pageA.getByTestId("editor-version")).toHaveText("v2");

    // B 저장 → 409 → 충돌 창
    await pageB.getByTestId("save-button").click();
    const dialog = pageB.getByTestId("conflict-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("다른 곳에서 먼저 저장했어요");
    await expect(dialog).toContainText("v2");
    await dialog.getByRole("button", { name: /내가 고친 내용으로 덮어쓰기/ }).click();
    await expect(dialog).toBeHidden();
    await expect(pageB.getByText("내가 고친 내용으로 덮어썼어요 · v3")).toBeVisible();
    await expect(pageB.getByTestId("editor-version")).toHaveText("v3");

    let t = (await (await request.get(`/api/media/${s.media!.id}/transcript`)).json()).transcript;
    expect(t.version).toBe(3);
    expect(t.segments[1].text).toBe("B 창에서 고친 둘째 문장입니다.");
    // 덮어쓴 A 의 내용(v2)은 버전 기록에 남는다
    const revs = (await (await request.get(`/api/media/${s.media!.id}/transcript/revisions`)).json()).revisions as Array<{ id: string; version: number }>;
    const v2 = revs.find((r) => r.version === 2)!;
    const v2segs = (await (await request.get(`/api/media/${s.media!.id}/transcript/revisions/${v2.id}`)).json()).segments;
    expect(v2segs[0].text).toBe("A 창에서 고친 첫 문장입니다.");

    // A 가 (v2 기준으로) 또 고치고 저장 → 충돌 → 최신 내용 불러오기 (여기서 고친 내용은 버린다)
    await row(pageA, 3).getByTestId("segment-text").fill("A 가 다시 고친 문장");
    await pageA.getByTestId("save-button").click();
    const dialogA = pageA.getByTestId("conflict-dialog");
    await expect(dialogA).toBeVisible();
    await dialogA.getByRole("button", { name: /최신 내용 불러오기/ }).click();
    await expect(dialogA).toBeHidden();
    await expect(pageA.getByTestId("editor-version")).toHaveText("v3");
    await expect(row(pageA, 2).getByTestId("segment-text")).toHaveValue("B 창에서 고친 둘째 문장입니다.");
    await expect(row(pageA, 3).getByTestId("segment-text")).toHaveValue(SEGMENTS[2]!.text);
    await expect(pageA.getByTestId("dirty-status")).toContainText("모든 변경 저장됨");

    // B 새로고침 후에도 B 의 수정이 남아 있다
    await pageB.reload();
    await expect(row(pageB, 2).getByTestId("segment-text")).toHaveValue("B 창에서 고친 둘째 문장입니다.");
    t = (await (await request.get(`/api/media/${s.media!.id}/transcript`)).json()).transcript;
    expect(t.version).toBe(3);
  });

  test("버전 기록에서 처음 받아쓴 버전을 지금과 비교해 보고 되돌리면 원래 문장이 돌아온다", async ({ page, request }) => {
    const s = await seed(request, { title: "F03 이력 복원", audioFixture: "jfk-speech.mp3", segments: SEGMENTS });
    await openEditor(page, s.project.id);
    await row(page, 1).getByTestId("segment-text").fill("잘못 고친 첫 문장");
    await page.getByTestId("save-button").click();
    await expect(page.getByTestId("editor-version")).toHaveText("v2");

    await page.getByRole("button", { name: "버전 기록" }).click();
    const dlg = page.getByTestId("history-dialog");
    await expect(dlg.getByRole("heading", { name: "버전 기록" })).toBeVisible();
    await expect(dlg.getByTestId("revision-item")).toHaveCount(2);
    await expect(dlg.locator('[data-testid="revision-item"][data-version="2"]')).toContainText("지금");
    const v1 = dlg.locator('[data-testid="revision-item"][data-version="1"]');
    await expect(v1).toContainText("처음 받아쓰기");
    // 목록에는 시각과 문장 수가 보인다
    await expect(v1).toContainText("문장 5개");
    await v1.click();
    await expect(v1).toHaveAttribute("aria-pressed", "true");
    // 비교 미리보기: 지금과 다른 문장 수 + 다른 문장 표시 + 지금 문장
    await expect(dlg.getByTestId("revision-preview")).toContainText(SEGMENTS[0]!.text);
    await expect(dlg.getByTestId("revision-preview")).toContainText("지금과 다름");
    await expect(dlg.getByTestId("revision-preview")).toContainText("잘못 고친 첫 문장");
    await expect(dlg.getByTestId("revision-diff-count")).toContainText("지금과 다른 문장 1개");
    await dlg.getByRole("button", { name: "이 버전으로 되돌리기" }).click();
    await expect(dlg).toBeHidden();
    await expect(page.getByText("v1 내용으로 되돌렸어요 · v3")).toBeVisible();
    await expect(row(page, 1).getByTestId("segment-text")).toHaveValue(SEGMENTS[0]!.text);
    await expect(page.getByTestId("editor-version")).toHaveText("v3");

    await page.reload();
    await expect(row(page, 1).getByTestId("segment-text")).toHaveValue(SEGMENTS[0]!.text);
    await page.getByRole("button", { name: "버전 기록" }).click();
    await expect(dlg.getByTestId("revision-item")).toHaveCount(3);
    await expect(dlg.locator('[data-testid="revision-item"][data-version="3"]')).toContainText("되돌리기");
    await expect(dlg.locator('[data-testid="revision-item"][data-version="2"]')).toContainText("저장");
    // 되돌리기 전 내용(v2)도 남아 있어 다시 되돌릴 수 있다
    await dlg.locator('[data-testid="revision-item"][data-version="2"]').click();
    await expect(dlg.getByTestId("revision-preview")).toContainText("잘못 고친 첫 문장");
  });

  test("저장하지 않은 고친 내용이 있으면 되돌리기 전에 한 번 더 확인한다", async ({ page, request }) => {
    const s = await seed(request, { title: "F03 복원 확인", audioFixture: "jfk-speech.mp3", segments: SEGMENTS });
    await openEditor(page, s.project.id);
    await row(page, 2).getByTestId("segment-text").fill("저장한 수정");
    await page.getByTestId("save-button").click();
    await expect(page.getByTestId("editor-version")).toHaveText("v2");
    await row(page, 3).getByTestId("segment-text").fill("아직 저장하지 않은 수정");
    await page.getByRole("button", { name: "버전 기록" }).click();
    const dlg = page.getByTestId("history-dialog");
    await dlg.locator('[data-testid="revision-item"][data-version="1"]').click();
    await dlg.getByRole("button", { name: "이 버전으로 되돌리기" }).click();
    await expect(dlg.getByRole("alert")).toContainText("아직 저장하지 않은 고친 내용 1곳이 사라져요");
    await dlg.getByRole("button", { name: "버리고 되돌리기" }).click();
    await expect(dlg).toBeHidden();
    await expect(row(page, 2).getByTestId("segment-text")).toHaveValue(SEGMENTS[1]!.text);
    await expect(row(page, 3).getByTestId("segment-text")).toHaveValue(SEGMENTS[2]!.text);
    await expect(page.getByTestId("dirty-status")).toContainText("모든 변경 저장됨 · v3");
  });

  test("딥링크(?seg=&t=)로 들어오면 그 문장을 화면에 보이고 강조하며 재생 위치를 옮긴다", async ({ page, request }) => {
    // 긴 목록: 60문장 (대상 문장은 처음 화면 밖)
    const many = Array.from({ length: 60 }, (_, i) => ({ startMs: i * 180, endMs: i * 180 + 180, speaker: i % 2 ? "김대표" : "인터뷰어", text: `${i + 1}번째 문장입니다. 근거 구간 이동을 확인합니다.` }));
    const s = await seed(request, { title: "F03 딥링크", audioFixture: "jfk-speech.mp3", segments: many });
    const target = s.transcript!.segments[49]!;
    await openEditor(page, s.project.id, `&media=${s.media!.id}&seg=${target.id}&t=${target.startMs}`);
    const r = page.locator(`[data-testid="segment-row"][data-segment-id="${target.id}"]`);
    await expect(r).toHaveAttribute("data-highlighted", "true");
    await expect(r).toBeInViewport();
    // 50번째 문장(0부터 49) 시작 = 49 × 0.18초 = 8.82초
    await expect(page.getByTestId("player-time")).toHaveText("00:08.82");
    await expect(r).toHaveAttribute("data-active-segment", "true");
    await expect(page.locator('[data-highlighted="true"]')).toHaveCount(1);
    await expect(page.getByTestId("deeplink-fallback")).toHaveCount(0);

    // 문장이 고쳐지거나 삭제되어 id 가 없으면 시간 위치로 대신 이동 + 안내
    await openEditor(page, s.project.id, `&media=${s.media!.id}&seg=sg_doesnotexist0000&t=5400`);
    await expect(page.getByTestId("deeplink-fallback")).toContainText("근거 문장이 바뀌어서 그 시간 위치로 옮겼어요");
    const fallback = page.locator(`[data-testid="segment-row"][data-segment-id="${s.transcript!.segments[30]!.id}"]`);
    await expect(fallback).toHaveAttribute("data-highlighted", "true");
    await expect(fallback).toBeInViewport();
    await expect(page.getByTestId("player-time")).toHaveText("00:05.40");
    // 안내 닫기 → 딥링크 파라미터 정리
    await page.getByRole("button", { name: "알림 닫기" }).click();
    await expect(page.getByTestId("deeplink-fallback")).toHaveCount(0);
    await expect(page).not.toHaveURL(/seg=/);
  });

  test("1,200문장 전사문도 열고 고쳐 저장할 수 있다", async ({ page, request }) => {
    const big = Array.from({ length: 1200 }, (_, i) => ({ startMs: i * 9, endMs: i * 9 + 9, speaker: `화자${i % 3}`, text: `${i + 1}번 문장 — 긴 전사본 성능 확인용 예시 문장입니다.` }));
    const s = await seed(request, { title: "F03 긴 전사본", audioFixture: "jfk-speech.mp3", segments: big });
    const started = Date.now();
    await openEditor(page, s.project.id);
    await expect(page.getByTestId("segment-row")).toHaveCount(1200);
    expect(Date.now() - started).toBeLessThan(30_000);
    const last = row(page, 1200);
    await last.getByTestId("segment-text").fill("마지막 문장을 고쳤습니다.");
    await expect(page.getByTestId("dirty-status")).toContainText("고친 내용 1곳이 아직 저장되지 않았어요");
    await page.getByTestId("save-button").click();
    await expect(page.getByTestId("editor-version")).toHaveText("v2");
    const t = (await (await request.get(`/api/media/${s.media!.id}/transcript`)).json()).transcript;
    expect(t.segments).toHaveLength(1200);
    expect(t.segments[1199].text).toBe("마지막 문장을 고쳤습니다.");
  });

  test("편집 API: 버전 기록 목록·미리보기·되돌리기, 화자 일괄 변경", async ({ request }) => {
    const s = await seed(request, { title: "F03 API", audioFixture: "jfk-speech.mp3", segments: SEGMENTS });
    const mediaId = s.media!.id;
    const renamed = await request.post(`/api/media/${mediaId}/transcript/speakers`, { data: { from: "김대표", to: "김민지 대표", baseVersion: 1 } });
    expect(renamed.ok()).toBeTruthy();
    const body = await renamed.json();
    expect(body.renamed).toBe(3);
    expect(body.transcript.version).toBe(2);

    const stale = await request.post(`/api/media/${mediaId}/transcript/speakers`, { data: { from: "인터뷰어", to: "PD", baseVersion: 1 } });
    expect(stale.status()).toBe(409);
    expect((await stale.json()).error.code).toBe("VERSION_CONFLICT");

    const revs = (await (await request.get(`/api/media/${mediaId}/transcript/revisions`)).json()).revisions as Array<{ id: string; version: number; reason: string }>;
    const initial = revs.find((r) => r.reason === "initial")!;
    const preview = await (await request.get(`/api/media/${mediaId}/transcript/revisions/${initial.id}`)).json();
    expect(preview.segments[1].speaker).toBe("김대표");
    const restored = await request.post(`/api/media/${mediaId}/transcript/revisions/${initial.id}/restore`, { data: { baseVersion: 2 } });
    expect(restored.ok()).toBeTruthy();
    const rt = (await restored.json()).transcript;
    expect(rt.version).toBe(3);
    expect(rt.segments[1].speaker).toBe("김대표");
  });
});
