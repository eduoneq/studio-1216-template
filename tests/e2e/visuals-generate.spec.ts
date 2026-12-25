import fs from "node:fs";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { MOCK_URL, resetMocks, SAMPLE_SEGMENTS, seed } from "./helpers";

/**
 * Higgsfield 비주얼 (선택 기능 — 후속 '다매체 발행' 대비)
 * 키가 설정되면 실제로 Higgsfield API 를 호출한다 (E2E 는 tests/mocks/higgsfield.ts 목 서버).
 */

// ── 이 파일의 도우미 ──

/** 핵심 발언이 있는 정리 (시드용 — "$media"/"$seg:N" 은 시드 API 가 실제 id 로 바꾼다) */
const VISUAL_DRAFT = {
  summary: {
    headline: "지역 공방의 판로를 연 플랫폼 창업기",
    overview: "지역 공방의 온라인 판로 문제에서 출발한 창업 과정과 인재 확보, 해외 진출 계획을 다룬 인터뷰.",
    keyPoints: [],
    topics: ["해외 진출", "인재 채용", "재구매율"],
  },
  keyQuotes: [
    { id: "kq_people", quote: "자금보다 사람을 구하는 게 더 어려웠어요.", speaker: "김대표", context: "창업 초기 1년의 어려움", refs: [{ mediaId: "$media", segmentId: "$seg:3", startMs: 17500, endMs: 26000 }] },
    { id: "kq_global", quote: "해외 판매를 시작하는 것입니다.", speaker: "김대표", context: "앞으로 3년의 목표", refs: [{ mediaId: "$media", segmentId: "$seg:6", startMs: 40500, endMs: 49000 }] },
  ],
  questionnaire: [],
};

async function openVisuals(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=visuals`);
  await expect(page.getByTestId("visuals-panel")).toHaveAttribute("data-configured", "true");
}

function visualCards(page: Page, kind?: "cover" | "quote_card" | "motion") {
  return page.locator(kind ? `[data-testid="visual-card"][data-kind="${kind}"]` : '[data-testid="visual-card"]');
}

/** 인터뷰 목록 카드의 커버 이미지 — 작업공간 머리에는 커버가 없고, 생성 이미지 커버는 목록 카드에서 보인다 */
async function listCoverSrc(page: Page, projectId: string): Promise<string | null> {
  await page.goto("/projects");
  const img = page.locator(`a[href="/projects/${projectId}"] img`).first();
  await expect(img).toBeVisible();
  return img.getAttribute("src");
}

interface HiggsfieldLogEntry {
  method: string;
  path: string;
  hasAuth: boolean;
  authorization: string | null;
  idempotencyKey: string | null;
  body: Record<string, unknown>;
  status: number;
}

async function higgsfieldLog(request: APIRequestContext): Promise<HiggsfieldLogEntry[]> {
  const res = await request.get(`${MOCK_URL}/higgsfield/__requests`);
  expect(res.ok()).toBeTruthy();
  return (await res.json()).log as HiggsfieldLogEntry[];
}

/**
 * 저장한 카드 PNG 의 오른쪽 위(데모 도장 자리)에 있는 데모 보라색(#7a3fd1 계열) 픽셀 수.
 * 브라우저에서 PNG 를 디코딩해 센다 (Blob → createImageBitmap — 이미지 출처 정책과 무관).
 */
async function demoPurplePixels(page: Page, png: Buffer): Promise<number> {
  return page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    // 도장: 카드 오른쪽 위 (가로 60~96%, 세로 3~17%)
    const x0 = Math.floor(bitmap.width * 0.6);
    const y0 = Math.floor(bitmap.height * 0.03);
    const data = ctx.getImageData(x0, y0, Math.floor(bitmap.width * 0.36), Math.floor(bitmap.height * 0.14)).data;
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      if (r >= 90 && r <= 175 && g < 115 && b > 170) n += 1;
    }
    return n;
  }, png.toString("base64"));
}

/** API 로 비주얼 생성 후 완료까지 기다린다 (다른 검수 항목의 준비용) */
async function createCompletedVisual(request: APIRequestContext, projectId: string, body: Record<string, unknown>): Promise<string> {
  const res = await request.post(`/api/projects/${projectId}/visuals`, { data: body });
  expect(res.status(), await res.text()).toBe(201);
  const id = (await res.json()).visual.id as string;
  await expect.poll(async () => (await (await request.get(`/api/visuals/${id}`)).json()).visual.status, { timeout: 60_000, intervals: [500, 1000, 1500] }).toBe("completed");
  return id;
}

// 컨테이너·CI 기본 로캘(POSIX)에서는 Chromium 이 한글 다운로드 파일명을 "download" 로 바꾼다 — 실제 사용자 환경과 같게 UTF-8 로캘로 띄운다
test.use({ launchOptions: { env: { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8" } } });

test.describe("Higgsfield 비주얼 생성", () => {
  test.beforeEach(async ({ request }) => {
    await resetMocks(request);
  });

  test("커버: 추천 프롬프트 → 예상 비용 → 생성 → 갤러리 → 커버로 지정하면 인터뷰 목록 카드 이미지가 바뀐다", async ({ page, request }) => {
    const title = "비주얼 커버 검수";
    const s = await seed(request, { title, segments: SAMPLE_SEGMENTS, draft: VISUAL_DRAFT });
    await openVisuals(page, s.project.id);

    // 추천 프롬프트: 영어 · 글자 금지 · 정리 주제 근거
    const prompt = page.getByLabel("프롬프트 (영어 권장)");
    await expect(prompt).toHaveValue(/no text/);
    await expect(page.getByText(/추천 근거 — 정리 주제: 해외 진출/)).toBeVisible();

    await page.getByRole("button", { name: "예상 비용 확인" }).click();
    await expect(page.getByTestId("visual-estimate")).toContainText("US$0.040");

    await page.getByRole("button", { name: "커버 생성" }).click();
    const item = visualCards(page, "cover").first();
    await expect(item).toBeVisible();
    await expect(item).toHaveAttribute("data-status", "completed", { timeout: 60_000 });
    const id = (await item.getAttribute("data-visual-id"))!;
    const img = item.getByTestId("visual-image");
    await expect(img).toHaveAttribute("src", `/api/visuals/${id}/file`);
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    await expect(item).toContainText("Recraft V4.1");
    await expect(item).toContainText("US$0.040");

    // 커버로 지정 → '현재 커버'(새로고침 후에도) · 인터뷰 목록 카드 이미지 = /api/visuals/<id>/file
    await item.getByRole("button", { name: "커버로 지정" }).click();
    await expect(item.getByRole("button", { name: "현재 커버" })).toBeDisabled();
    await expect(item).toContainText("현재 커버");
    await page.reload();
    await expect(visualCards(page, "cover").first().getByRole("button", { name: "현재 커버" })).toBeDisabled();
    expect(await listCoverSrc(page, s.project.id)).toBe(`/api/visuals/${id}/file`);
    const project = (await (await request.get(`/api/projects/${s.project.id}`)).json()).project;
    expect(project.coverVisualId).toBe(id);
    expect(project.coverUrl).toBe(`/api/visuals/${id}/file`);

    // 다운로드: 이 서버에 저장된 사본 (Range 지원)
    const file = await request.get(`/api/visuals/${id}/file?download=1`);
    expect(file.ok()).toBeTruthy();
    expect(file.headers()["content-type"]).toBe("image/webp");
    expect(file.headers()["content-disposition"]).toContain("attachment");
    const partial = await request.get(`/api/visuals/${id}/file`, { headers: { Range: "bytes=0-15" } });
    expect(partial.status()).toBe(206);

    // Higgsfield 로 보낸 요청: Key 인증 · Idempotency-Key · 브랜드 팔레트, 결과 파일에는 인증을 보내지 않음
    const log = await higgsfieldLog(request);
    const sub = log.find((e) => e.method === "POST" && e.path === "/recraft/v4.1/text-to-image");
    expect(sub?.authorization).toBe("Key test-key-id:test-key-secret");
    expect(sub?.idempotencyKey).toMatch(/^idem_/);
    expect(sub?.body).toMatchObject({ aspect_ratio: "16:9", resolution: "1k", background_color: { rgb: [245, 245, 245] } });
    expect(sub?.body.colors).toContainEqual({ rgb: [122, 59, 255] });
    const assets = log.filter((e) => e.path.startsWith("/assets/"));
    expect(assets.length).toBeGreaterThan(0);
    expect(assets.every((e) => !e.hasAuth)).toBe(true);
  });

  test("핵심 발언 카드: 발언 선택 → 4:5 배경 생성 → 미리보기에 로고 따옴표·발언·화자·인터뷰 이름·워드마크 → PNG 저장", async ({ page, request }) => {
    const title = "비주얼 카드 검수";
    const s = await seed(request, { title, segments: SAMPLE_SEGMENTS, draft: VISUAL_DRAFT });
    await openVisuals(page, s.project.id);
    await page.getByRole("tab", { name: "핵심 발언 카드" }).click();

    const options = page.getByTestId("quote-option");
    await expect(options).toHaveCount(2);
    const globalQuote = options.filter({ hasText: "해외 판매를 시작하는 것입니다." });
    await globalQuote.click();
    await expect(globalQuote).toHaveAttribute("aria-checked", "true");
    // 발언 주제(해외)에서 고른 상징 오브젝트 + 글자를 올릴 여백
    const prompt = page.getByLabel("프롬프트 (영어 권장)");
    await expect(prompt).toHaveValue(/globe/);
    await expect(prompt).toHaveValue(/negative space/);

    // 배경 생성 전에도 미리보기는 실제 발언으로 구성된다 — 흰 바탕 + 로고의 큰 따옴표 + STUDIO 1216 워드마크
    const preview = page.getByTestId("quote-card-preview");
    await expect(preview.getByTestId("quote-card-text")).toHaveText("해외 판매를 시작하는 것입니다.");
    await expect(preview).toHaveAttribute("data-background", "white");
    await expect(preview.getByTestId("quote-card-mark")).toBeVisible();
    await expect(preview.getByTestId("quote-card-wordmark")).toBeVisible();
    await expect(preview.getByTestId("quote-card-photo")).toHaveCount(0);
    // 실제 전사·실제 초안의 발언이므로 데모 표시가 없다
    await expect(preview.getByTestId("quote-card-demo-stamp")).toHaveCount(0);
    await expect(page.getByTestId("quote-demo-notice")).toHaveCount(0);

    await page.getByRole("button", { name: "카드 배경 생성" }).click();
    const item = visualCards(page, "quote_card").first();
    await expect(item).toHaveAttribute("data-status", "completed", { timeout: 60_000 });
    const id = (await item.getAttribute("data-visual-id"))!;
    await expect(item).toContainText("해외 판매를 시작하는 것입니다.");

    // 미리보기: 생성된 배경(사진) + 발언 + 화자 + 인터뷰 이름
    await expect(preview).toHaveAttribute("data-background", "photo");
    await expect(preview.getByTestId("quote-card-photo")).toHaveAttribute("src", `/api/visuals/${id}/file`);
    await expect(preview.getByTestId("quote-card-text")).toHaveText("해외 판매를 시작하는 것입니다.");
    await expect(preview.getByTestId("quote-card-speaker")).toContainText("김대표");
    await expect(preview.getByTestId("quote-card-project")).toHaveText(title);
    await expect(page.getByTestId("quote-card-background-source")).toContainText("Higgsfield 생성");

    // PNG 저장 (1080×1350)
    const downloading = page.waitForEvent("download");
    await page.getByTestId("quote-card-save").click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe(`${title}-핵심발언-카드.png`);
    const png = fs.readFileSync((await download.path())!);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(png.readUInt32BE(16)).toBe(1080);
    expect(png.readUInt32BE(20)).toBe(1350);
    expect(png.length).toBeGreaterThan(20_000);
    expect(await demoPurplePixels(page, png)).toBeLessThan(30);

    // 브랜드 사진 배경 ↔ 흰 바탕 (생성 비용 없음)
    await page.getByRole("radio", { name: "브랜드 사진 · 따옴표" }).click();
    await expect(preview.getByTestId("quote-card-photo")).toHaveAttribute("src", /\/brand\/covers\/quotes-lg\.webp/);
    await expect(page.getByTestId("quote-card-background-source")).toContainText("브랜드 사진 · 따옴표");
    await page.getByRole("radio", { name: "흰 바탕" }).click();
    await expect(preview).toHaveAttribute("data-background", "white");
    await expect(preview.getByTestId("quote-card-photo")).toHaveCount(0);

    // Recraft 는 4:5 를 지원하므로 그대로 요청
    const log = await higgsfieldLog(request);
    expect(log.find((e) => e.method === "POST" && e.path === "/recraft/v4.1/text-to-image")?.body.aspect_ratio).toBe("4:5");
  });

  test("데모 전사문으로 만든 정리의 핵심 발언 카드: 발언 목록·미리보기에 '데모', 저장한 PNG 안에도 '데모' 도장", async ({ page, request }) => {
    const title = "비주얼 데모 카드 검수";
    // 데모 전사문(실제 받아쓰기 아님) + 그 전사문을 근거로 만든 정리 — 발언이 지어낸 예시 문장일 수 있다
    const s = await seed(request, { title, segments: SAMPLE_SEGMENTS, isDemo: true, draft: VISUAL_DRAFT });
    const suggest = (await (await request.get(`/api/projects/${s.project.id}/visuals/suggest?kind=quote_card`)).json()) as { quotes: Array<{ id: string; isDemo: boolean }> };
    expect(suggest.quotes.map((q) => q.isDemo)).toEqual([true, true]);

    await openVisuals(page, s.project.id);
    await page.getByRole("tab", { name: "핵심 발언 카드" }).click();
    const options = page.getByTestId("quote-option");
    await expect(options).toHaveCount(2);
    for (const option of await options.all()) await expect(option.locator('[data-demo="true"]')).toBeVisible();
    await expect(page.getByTestId("quote-demo-notice")).toContainText("데모");

    const preview = page.getByTestId("quote-card-preview");
    await expect(preview).toHaveAttribute("data-demo", "true");
    const stamp = preview.getByTestId("quote-card-demo-stamp");
    await expect(stamp).toBeVisible();
    await expect(stamp).toContainText("데모");
    await expect(page.getByTestId("quote-card-background-source")).toContainText("흰 바탕");

    // PNG 저장 — 도장은 카드 안에 있으므로 저장본에도 남는다 (도장 자리의 데모 보라색 픽셀)
    const downloading = page.waitForEvent("download");
    await page.getByTestId("quote-card-save").click();
    const png = fs.readFileSync((await (await downloading).path())!);
    expect(png.readUInt32BE(16)).toBe(1080);
    expect(png.readUInt32BE(20)).toBe(1350);
    expect(await demoPurplePixels(page, png)).toBeGreaterThan(800);

    // 배경을 만들면 생성 기록에도 데모 발언으로 남는다
    await page.getByRole("button", { name: "카드 배경 생성" }).click();
    const item = visualCards(page, "quote_card").first();
    await expect(item).toHaveAttribute("data-status", "completed", { timeout: 60_000 });
    await expect(item.locator('[data-demo="true"]')).toBeVisible();
    const v = (await (await request.get(`/api/visuals/${(await item.getAttribute("data-visual-id"))!}`)).json()).visual;
    expect(v.params.quote).toMatchObject({ isDemo: true });
  });

  test("모션 클립: 완성된 커버를 원본으로 영상 생성 → video 미리보기", async ({ page, request }) => {
    const s = await seed(request, { title: "비주얼 모션 검수", segments: SAMPLE_SEGMENTS });
    const coverId = await createCompletedVisual(request, s.project.id, { kind: "cover", prompt: "A matte cobalt ring. minimal 3D studio render, no text." });

    await openVisuals(page, s.project.id);
    await page.getByRole("tab", { name: "모션 클립" }).click();
    const source = page.getByTestId("motion-source-option");
    await expect(source).toHaveCount(1);
    await expect(source).toHaveAttribute("aria-checked", "true");
    await expect(page.getByLabel("프롬프트 (영어 권장)")).toHaveValue(/slow cinematic push-in/i);

    await page.getByRole("button", { name: "모션 클립 생성" }).click();
    const item = visualCards(page, "motion").first();
    await expect(item).toHaveAttribute("data-status", "completed", { timeout: 90_000 });
    const id = (await item.getAttribute("data-visual-id"))!;
    await expect(item.getByTestId("visual-video")).toHaveAttribute("src", `/api/visuals/${id}/file`);
    await expect(item.getByTestId("visual-video")).toHaveAttribute("poster", `/api/visuals/${coverId}/file`);
    // 생성기 미리보기에도 영상
    await expect(page.getByRole("tabpanel", { name: "모션 클립" }).getByTestId("visual-video")).toHaveAttribute("src", `/api/visuals/${id}/file`);
    // 영상은 커버로 지정할 수 없다
    await expect(item.getByRole("button", { name: "커버로 지정" })).toHaveCount(0);

    const v = (await (await request.get(`/api/visuals/${id}`)).json()).visual;
    expect(v.outputMime).toBe("video/mp4");
    expect(v.durationMs).toBeGreaterThan(4000);
    const range = await request.get(`/api/visuals/${id}/file`, { headers: { Range: "bytes=0-99" } });
    expect(range.status()).toBe(206);

    // 원본 이미지는 사전 서명 URL 로 업로드(인증 없음) → public_url 을 image_url 로
    const log = await higgsfieldLog(request);
    const put = log.find((e) => e.method === "PUT" && e.path.startsWith("/uploads/"));
    expect(put?.hasAuth).toBe(false);
    expect(put?.status).toBe(200);
    const sub = log.find((e) => e.method === "POST" && e.path === "/bytedance/seedance-2.0/image-to-video");
    expect(sub?.body).toMatchObject({ duration: 5, generate_audio: false, resolution: "720p" });
    expect(String(sub?.body.image_url)).toContain("/higgsfield/assets/uploads/");
  });
});
