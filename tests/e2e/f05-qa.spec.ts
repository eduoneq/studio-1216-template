import { test, expect, type Page } from "@playwright/test";
import { MOCK_URL, mediaRow, resetMocks, SAMPLE_SEGMENTS, seed, setMock, uploadFiles } from "./helpers";

/**
 * S12-F05 전사 근거 AI 질의·출처 구간 표시 (버튼형 + 자유 질문) — 화면 이름 '질문하기'(추천 질문 칩 + 입력 1칸)
 * 검수 기준: 질문에 대한 답과 출처 구간(근거)이 함께 보이고, 그 구간으로 이동할 수 있다.
 *
 * 질문하기는 정리 탭 오른쪽 패널(데스크톱)·옆 시트(모바일)에 있다. 예전 주소 ?tab=qa 는 질문하기를 연 정리 탭.
 * 기본: Claude 목(인용 citations). E2E_LLM_PROVIDER=demo 로 실행하면 데모(규칙 기반 검색) 모드를 검증한다.
 * 전사 편집기 화면은 다른 기능(S12-F03)에서 만들므로 여기서는 딥링크 계약(?tab=editor&media=&seg=&t=)을 확인한다.
 */
const DEMO = process.env.E2E_LLM_PROVIDER === "demo";

async function openQa(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=qa`);
  await expect(page.getByTestId("tab-drafts")).toHaveAttribute("data-state", "active");
  await expect(page.getByRole("group", { name: "추천 질문" })).toBeVisible();
}

test.describe("S12-F05 질문하기", () => {
  test.beforeEach(async ({ request }) => {
    await resetMocks(request);
  });

  test("추천 질문의 답과 근거가 함께 보이고, 근거를 누르면 그 구간으로 이동한다", async ({ page, request }) => {
    const s = await seed(request, { title: "F05 근거 질의 검수", segments: SAMPLE_SEGMENTS });
    await openQa(page, s.project.id);
    if (DEMO) await expect(page.locator("[data-demo='true']").first()).toBeVisible();

    await page.getByRole("button", { name: /앞으로의 계획·목표/ }).click();
    const entry = page.getByTestId("qa-entry").first();
    await expect(entry).toBeVisible();
    await expect(entry).toHaveAttribute("data-status", "completed", { timeout: 30_000 });
    await expect(entry).toContainText("앞으로의 계획·목표");
    await expect(entry).toContainText("추천 질문");
    const answer = entry.getByTestId("qa-answer");
    await expect(answer).toBeVisible();

    const chip = entry.getByTestId("citation-chip").first();
    await expect(chip).toBeVisible();
    // 근거 칩은 '근거 00:04'처럼 짧게 (녹음이 하나면 녹음 이름은 붙이지 않는다)
    await expect(chip).toContainText(/근거 \d{2}:\d{2}/);
    const segId = await chip.getAttribute("data-segment-id");
    expect(s.transcript!.segments.map((x) => x.id)).toContain(segId);
    if (DEMO) {
      await expect(entry.locator("[data-demo='true']").first()).toBeVisible();
      await expect(answer).toContainText("데모:");
      // "앞으로 3년 동안의 목표는?" 다음 답변(해외 판매) 문장이 출처
      expect(segId).toBe(s.transcript!.segments[6]!.id);
    } else {
      await expect(answer).toContainText("관련 내용을 이렇게 설명했습니다");
      // 목: 블록 [1,3) (끝 미포함) → 2·3번째 문장
      await expect(chip).toContainText("근거 00:04");
      await expect(chip).toContainText(SAMPLE_SEGMENTS[1]!.text.slice(0, 12));
      expect(segId).toBe(s.transcript!.segments[1]!.id);
      await expect(entry.locator("[data-demo='true']")).toHaveCount(0);
    }
    // 답 글 안의 근거 번호
    await expect(entry.getByRole("button", { name: /^근거 1:/ })).toBeVisible();

    await chip.click();
    await expect(page).toHaveURL(/tab=editor/);
    const url = new URL(page.url());
    expect(url.searchParams.get("media")).toBe(s.media!.id);
    expect(url.searchParams.get("seg")).toBe(segId);
    expect(url.searchParams.get("t")).toMatch(/^\d+$/);
    // 근거 구간의 문장이 모두 강조된다 (목: 2·3번째 문장 두 개 / 데모: 한 문장)
    const highlighted = page.locator('[data-testid="segment-row"][data-highlighted="true"]');
    if (DEMO) {
      await expect(highlighted).toHaveCount(1);
      await expect(highlighted.first()).toHaveAttribute("data-segment-id", segId!);
    } else {
      expect(url.searchParams.get("segEnd")).toBe(s.transcript!.segments[2]!.id);
      await expect(highlighted).toHaveCount(2);
      await expect(highlighted.nth(0)).toHaveAttribute("data-segment-id", s.transcript!.segments[1]!.id);
      await expect(highlighted.nth(1)).toHaveAttribute("data-segment-id", s.transcript!.segments[2]!.id);
    }

    // 기록은 프로젝트에 남고, 같은 전사본에 같은 버튼을 누르면 이전 답변을 다시 보여 준다(비용 없음)
    await openQa(page, s.project.id);
    await expect(page.getByTestId("qa-entry")).toHaveCount(1);
    await page.getByRole("button", { name: /앞으로의 계획·목표/ }).click();
    await expect(page.getByText("같은 전사문으로 받은 이전 답이에요").first()).toBeVisible();
    await expect(page.getByTestId("qa-entry")).toHaveCount(1);
    if (!DEMO) {
      const { requests } = await (await request.get(`${MOCK_URL}/anthropic/__requests`)).json();
      expect(requests).toHaveLength(1);
    }
  });

  test("데모 받아쓰기를 근거로 한 답은 실제 AI 답이어도 '데모'로 표시된다", async ({ page, request }) => {
    const s = await seed(request, { title: "F05 데모 전사 근거", segments: SAMPLE_SEGMENTS, isDemo: true });
    await openQa(page, s.project.id);
    await expect(page.getByTestId("qa-panel").getByText("데모 받아쓰기", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: /핵심 주장과 근거/ }).click();
    const entry = page.getByTestId("qa-entry").first();
    await expect(entry).toHaveAttribute("data-status", "completed", { timeout: 30_000 });
    await expect(entry.locator("[data-demo='true']").first()).toBeVisible();
    await expect(entry.getByTestId("qa-demo-basis")).toContainText("데모 받아쓰기 기준");
    const { entries } = await (await request.get(`/api/projects/${s.project.id}/qa`)).json();
    expect(entries[0]).toMatchObject({ basedOnDemo: true, isDemo: DEMO });
  });

  test("근거 녹음이 삭제되면 근거 칩을 막고, 그 딥링크는 다른 녹음의 문장을 강조하지 않는다", async ({ page, request }) => {
    const s = await seed(request, {
      title: "F05 삭제된 출처 파일",
      segments: SAMPLE_SEGMENTS,
      qa: [
        {
          question: "창업 계기는 무엇인가요?",
          answerText: "지역 공방의 판로 문제였습니다.",
          citations: [
            { mediaId: "$media", segmentIds: ["$seg:1", "$seg:2"], startMs: 4200, endMs: 17500, citedText: SAMPLE_SEGMENTS[1]!.text, label: "seed-audio.mp3 · 00:04–00:17" },
          ],
        },
      ],
    });
    // 두 번째 파일(실제 업로드 + 자동 전사) — 같은 시각(00:04)에 다른 문장이 있다
    await page.goto(`/projects/${s.project.id}?tab=files`);
    await uploadFiles(page, ["jfk-speech.mp3"]);
    const row = mediaRow(page, "jfk-speech.mp3");
    await expect(row).toHaveAttribute("data-status", "ready", { timeout: 60_000 });
    await expect(row).toHaveAttribute("data-transcription", "completed", { timeout: 90_000 });
    // 출처 파일 삭제
    expect((await request.delete(`/api/media/${s.media!.id}`)).ok()).toBeTruthy();

    await openQa(page, s.project.id);
    const entry = page.getByTestId("qa-entry").first();
    const chip = entry.getByTestId("citation-chip");
    await expect(chip).toHaveAttribute("aria-disabled", "true");
    await expect(chip).toBeDisabled();
    await expect(chip).toContainText("녹음 삭제됨");
    await expect(entry.getByRole("button", { name: /^근거 1:.*삭제/ })).toHaveAttribute("aria-disabled", "true");
    await expect(entry.getByTestId("qa-source-deleted")).toContainText("삭제된 녹음");
    // 비활성 칩은 눌러도 편집기로 가지 않는다
    await chip.click({ force: true });
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(/tab=qa/);

    // 예전에 복사해 둔 딥링크로 직접 열어도 다른 파일(jfk)의 00:04 문장을 출처처럼 강조하지 않는다
    const seg1 = s.transcript!.segments[1]!.id;
    const seg2 = s.transcript!.segments[2]!.id;
    await page.goto(`/projects/${s.project.id}?tab=editor&media=${s.media!.id}&seg=${seg1}&segEnd=${seg2}&t=4200`);
    await expect(page.getByTestId("deeplink-media-missing")).toContainText("근거가 된 녹음이 삭제됐어요");
    const editor = page.getByTestId("transcript-editor");
    await expect(editor).toBeVisible();
    await expect(editor).not.toHaveAttribute("data-media-id", s.media!.id);
    await expect(page.getByTestId("segment-row").first()).toBeVisible();
    await expect(page.locator('[data-highlighted="true"]')).toHaveCount(0);
    await expect(page.getByTestId("deeplink-fallback")).toHaveCount(0);
    // 안내를 닫으면 딥링크 파라미터가 정리된다
    await page.getByTestId("deeplink-media-missing").getByRole("button", { name: "알림 닫기" }).click();
    await expect(page.getByTestId("deeplink-media-missing")).toHaveCount(0);
    await expect(page).not.toHaveURL(/seg=/);
  });

  test("직접 쓴 질문에도 근거와 함께 답한다 (입력 1칸)", async ({ page, request }) => {
    const s = await seed(request, { title: "F05 자유 질문", segments: SAMPLE_SEGMENTS });
    await openQa(page, s.project.id);
    await page.getByLabel("물어볼 질문").fill("창업하게 된 계기는 무엇인가요?");
    await page.getByLabel("물어볼 질문").press("Enter");
    const entry = page.getByTestId("qa-entry").first();
    await expect(entry).toContainText("창업하게 된 계기는 무엇인가요?");
    await expect(entry).not.toContainText("추천 질문");
    await expect(entry).toHaveAttribute("data-status", "completed", { timeout: 30_000 });
    await expect(entry.getByTestId("citation-chip").first()).toBeVisible();
    await expect(page.getByLabel("물어볼 질문")).toHaveValue("");

    if (!DEMO) {
      // Claude 요청 형태: 파일별 인용 문서(문장 1개 = 블록 1개), 마지막 문서에 캐시, 질문은 맨 뒤, 구조화 출력 없음
      const { requests } = await (await request.get(`${MOCK_URL}/anthropic/__requests`)).json();
      const body = requests.at(-1).body;
      const content = body.messages[0].content;
      expect(content[0].type).toBe("document");
      expect(content[0].citations).toEqual({ enabled: true });
      expect(content[0].source.content).toHaveLength(SAMPLE_SEGMENTS.length);
      expect(content[0].cache_control).toEqual({ type: "ephemeral" });
      expect(content.at(-1).text).toContain("창업하게 된 계기");
      expect(body.output_config).toEqual({ effort: "medium" });
      expect(body).not.toHaveProperty("thinking");
    }
  });

  test("실패하면 사유가 남고 '다시 묻기'로 다시 물을 수 있다", async ({ page, request }) => {
    test.skip(DEMO, "데모 모드는 외부 AI 를 호출하지 않는다");
    await setMock(request, { service: "anthropic", mode: "overloaded" });
    const s = await seed(request, { title: "F05 실패 사유", segments: SAMPLE_SEGMENTS });
    await openQa(page, s.project.id);
    await page.getByRole("button", { name: /핵심 주장과 근거/ }).click();
    const entry = page.getByTestId("qa-entry").first();
    // 일시적 오류는 자동으로 한 번 더 시도한 뒤 실패로 남는다
    await expect(entry).toHaveAttribute("data-status", "failed", { timeout: 60_000 });
    await expect(entry.getByRole("alert")).toContainText("과부하");
    await page.reload();
    await expect(page.getByTestId("qa-entry").first().getByRole("alert")).toContainText("과부하");

    await setMock(request, { service: "anthropic", mode: "ok" });
    await page.getByTestId("qa-entry").first().getByRole("button", { name: "다시 묻기" }).click();
    await expect(page.getByTestId("qa-entry")).toHaveCount(1);
    await expect(page.getByTestId("qa-entry").first()).toHaveAttribute("data-status", "completed", { timeout: 30_000 });
    await expect(page.getByTestId("qa-entry").first().getByTestId("citation-chip").first()).toBeVisible();
  });

  test("근거를 찾지 못한 답은 '근거 문장을 찾지 못했어요'로 표시한다", async ({ page, request }) => {
    test.skip(DEMO, "목 응답 모드가 필요하다");
    await setMock(request, { service: "anthropic", mode: "no_citations" });
    const s = await seed(request, { title: "F05 출처 없음", segments: SAMPLE_SEGMENTS });
    await openQa(page, s.project.id);
    await page.getByRole("button", { name: /어려움·문제점/ }).click();
    const entry = page.getByTestId("qa-entry").first();
    await expect(entry).toHaveAttribute("data-status", "completed", { timeout: 30_000 });
    await expect(entry.getByTestId("qa-no-citations")).toContainText("근거 문장을 찾지 못했어요");
    await expect(entry.getByTestId("citation-chip")).toHaveCount(0);
  });

  test("남아 있는 질문과 답을 다시 열고 삭제할 수 있다", async ({ page, request }) => {
    const s = await seed(request, {
      title: "F05 기록 삭제",
      segments: SAMPLE_SEGMENTS,
      qa: [
        {
          question: "재구매율은 얼마인가요?",
          answerText: "재구매율은 40퍼센트 정도입니다.",
          citations: [{ mediaId: "$media", segmentIds: ["$seg:4"], startMs: 26000, endMs: 33000, citedText: SAMPLE_SEGMENTS[4]!.text, label: "seed-audio.mp3 · 00:26–00:33" }],
        },
      ],
    });
    await openQa(page, s.project.id);
    const entry = page.getByTestId("qa-entry");
    await expect(entry).toHaveCount(1);
    await expect(entry.getByTestId("citation-chip")).toContainText("근거 00:26");
    await entry.getByTestId("citation-chip").click();
    await expect(page).toHaveURL(new RegExp(`seg=${s.transcript!.segments[4]!.id}`));

    await openQa(page, s.project.id);
    // 다시 묻기·삭제는 답의 더보기 메뉴 안에 있다
    await page.getByTestId("qa-entry").getByRole("button", { name: "질문 메뉴" }).click();
    await page.getByRole("menuitem", { name: "삭제" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "삭제" }).click();
    await expect(page.getByTestId("qa-entry")).toHaveCount(0);
    await page.reload();
    await expect(page.getByText("아직 물어본 질문이 없어요")).toBeVisible();
  });

  test("모바일에서는 정리 아래 '질문하기'를 눌러 옆 시트로 열고, 예전 ?tab=qa 는 시트가 열린 채 시작한다", async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const s = await seed(request, { title: "F05 모바일 시트", segments: SAMPLE_SEGMENTS });
    await page.goto(`/projects/${s.project.id}?tab=drafts`);
    await expect(page.getByTestId("draft-generate-card")).toBeVisible();
    await expect(page.getByTestId("qa-aside")).toHaveCount(0);
    await page.getByTestId("qa-open").click();
    const sheet = page.getByRole("dialog", { name: "질문하기" });
    await expect(sheet.getByRole("group", { name: "추천 질문" })).toBeVisible();
    await expect(sheet.getByLabel("물어볼 질문")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);

    await page.goto(`/projects/${s.project.id}?tab=qa`);
    await expect(page.getByRole("dialog", { name: "질문하기" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "질문하기" })).toHaveCount(0);
    await expect(page).toHaveURL(/tab=drafts/);
    // 가로 스크롤 없음
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});
