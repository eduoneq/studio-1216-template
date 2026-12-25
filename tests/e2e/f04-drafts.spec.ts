import { test, expect, type Page } from "@playwright/test";
import { MOCK_URL, resetMocks, SAMPLE_SEGMENTS, seed, setMock } from "./helpers";

/**
 * S12-F04 요약·핵심 발언·질문지 초안 — 화면 이름 '정리'(요약 · 핵심 발언 · 다음 질문)
 * 검수 기준: 요약, 핵심 발언, 질문지 초안이 생성되고, 고쳐 저장할 수 있다.
 *
 * 화면: 섹션 3개는 접힌 카드(머리: 제목 · 검토 상태 · '검토 완료' 토글 · 더보기 메뉴), 펼치면 편집.
 * 기본: Claude 목(tests/mocks/anthropic.ts). E2E_LLM_PROVIDER=demo 로 실행하면 데모(규칙 기반) 모드를 검증한다.
 */
const DEMO = process.env.E2E_LLM_PROVIDER === "demo";

/** 시드용 초안 ("$media"·"$seg:N" 은 시드 API 가 실제 id 로 바꾼다) */
const SEED_DRAFT = {
  summary: {
    headline: "시드 요약: 지역 공방과 함께 성장한 창업기",
    overview: "시드 개요입니다.",
    keyPoints: [{ id: "kp_seed1", text: "사람을 구하는 일이 가장 어려웠다.", refs: [{ mediaId: "$media", segmentId: "$seg:3", startMs: 17500, endMs: 26000 }] }],
    topics: ["공방", "창업"],
  },
  keyQuotes: [{ id: "kq_seed1", quote: SAMPLE_SEGMENTS[4]!.text, speaker: "김대표", context: "성과를 숫자로 보여 준다.", refs: [{ mediaId: "$media", segmentId: "$seg:4", startMs: 26000, endMs: 33000 }] }],
  questionnaire: [{ id: "qn_seed1", question: "시드 질문: 재구매율 40퍼센트의 기준 기간은?", category: "verify", rationale: "수치 확인", refs: [{ mediaId: "$media", segmentId: "$seg:4", startMs: 26000, endMs: 33000 }] }],
};

async function openDrafts(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=drafts`);
}

/** 접힌 섹션을 펼친다 (이미 펼쳐져 있으면 그대로) */
async function openSection(page: Page, section: "summary" | "keyQuotes" | "questionnaire") {
  const s = page.getByTestId(`draft-section-${section}`);
  await expect(s).toBeVisible();
  if ((await s.getAttribute("data-open")) !== "true") await s.getByTestId("draft-section-toggle").click();
  await expect(s).toHaveAttribute("data-open", "true");
}

async function openAllSections(page: Page) {
  for (const s of ["summary", "keyQuotes", "questionnaire"] as const) await openSection(page, s);
}

test.describe("S12-F04 정리", () => {
  test.beforeEach(async ({ request }) => {
    await resetMocks(request);
  });

  test("요약·핵심 발언·다음 질문이 만들어지고, 고쳐 저장한 내용이 다시 열어도 남아 있다", async ({ page, request }) => {
    const s = await seed(request, { title: "F04 정리 검수", segments: SAMPLE_SEGMENTS });
    // 진행 상태를 볼 수 있게 목 응답을 잠시 늦춘다
    if (!DEMO) await setMock(request, { service: "anthropic", mode: "ok", delayMs: 2500 });
    await openDrafts(page, s.project.id);

    const card = page.getByTestId("draft-generate-card");
    await expect(card).toBeVisible();
    // 받아쓰기가 끝난 녹음이 하나면 고르는 칸 없이 버튼 하나로 만든다
    await expect(card.getByRole("checkbox")).toHaveCount(0);
    await expect(card).toContainText("seed-audio.mp3 전사문으로 만들어요");
    if (DEMO) await expect(page.getByTestId("ai-notice")).toHaveAttribute("data-demo", "true");
    await page.getByTestId("draft-generate").click();

    if (!DEMO) {
      const progress = page.getByTestId("draft-generating");
      await expect(progress).toBeVisible();
      await expect(progress).toContainText("정리하는 중이에요");
      await expect(progress).toContainText(/차례를 기다리는 중이에요|전사문을 읽는 중이에요|AI가 정리를 쓰는 중이에요/);
      await expect(progress).toContainText("다른 화면으로 가도 계속돼요");
    }

    const summary = page.getByTestId("draft-section-summary");
    await expect(summary).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("draft-section-keyQuotes")).toBeVisible();
    await expect(page.getByTestId("draft-section-questionnaire")).toBeVisible();
    // 섹션은 접힌 채로 시작한다 (편집칸은 펼쳐야 보인다)
    for (const sec of ["summary", "keyQuotes", "questionnaire"]) await expect(page.getByTestId(`draft-section-${sec}`)).toHaveAttribute("data-open", "false");
    await expect(page.getByLabel("한 줄 요약")).toHaveCount(0);
    await expect(page.getByTestId("draft-sources")).toContainText("seed-audio.mp3 전사문 버전 1");
    if (DEMO) {
      await expect(page.getByTestId("ai-notice")).toHaveAttribute("data-demo", "true");
      await expect(page.getByTestId("ai-notice")).toContainText("데모 결과예요. 실제 AI 정리가 아니에요.");
    } else {
      await expect(page.getByTestId("ai-notice")).toHaveCount(0);
      await expect(page.getByTestId("draft-meta")).toContainText("claude-opus-5-5");
    }
    // 접힌 핵심 발언은 첫 발언을 크게 보여 주고, 화자·시각 칩이 붙는다
    await expect(page.getByTestId("draft-section-keyQuotes").getByTestId("ref-chip").first()).toContainText(/\d{2}:\d{2}/);

    await openAllSections(page);
    const headline = page.getByLabel("한 줄 요약");
    if (DEMO) await expect(headline).toHaveValue(/데모/);
    else await expect(headline).toHaveValue("목 요약: 인터뷰 핵심 정리");
    await expect(page.getByTestId("draft-quote").first()).toBeVisible();
    await expect(page.getByTestId("draft-question").first()).toBeVisible();
    // 모든 항목에 근거 칩 — '근거 00:17'처럼 짧게
    await expect(page.getByTestId("draft-section-summary").getByTestId("ref-chip").first()).toContainText(/^근거 \d{2}:\d{2}/);
    await expect(page.getByTestId("draft-section-questionnaire").getByTestId("ref-chip").first()).toContainText(/^근거 \d{2}:\d{2}/);

    // 담당자 수정: 한 줄 요약, 첫 핵심 발언, 첫 질문과 유형, 요약 검토 완료
    await headline.fill("검수: 담당자가 고친 한 줄 요약");
    await page.getByLabel("핵심 발언 1 인용문").fill("검수: 담당자가 다듬은 인용문");
    await page.getByLabel("질문 1", { exact: true }).fill("검수: 담당자가 고친 첫 질문");
    await page.getByRole("combobox", { name: "질문 1 유형" }).click();
    await page.getByRole("option", { name: /사실 확인/ }).click();
    await page.getByRole("switch", { name: "요약 검토 완료" }).click();
    // 고친 곳이 있을 때만 저장 막대가 올라온다: 한 줄 요약 · 핵심 발언 1 · 질문 1 · 요약 검토 = 4곳
    await expect(page.getByTestId("draft-dirty")).toContainText("고친 내용 4곳이 아직 저장되지 않았어요");
    await page.getByTestId("draft-save").click();
    await expect(page.getByText("정리를 저장했어요").first()).toBeVisible();
    await expect(page.getByTestId("draft-save")).toHaveCount(0);

    // 다시 열어도 고친 내용과 검토 상태가 그대로 (새로고침하면 섹션은 다시 접힌다)
    await page.reload();
    await expect(page.getByTestId("draft-section-summary")).toHaveAttribute("data-open", "false");
    await expect(page.getByTestId("draft-section-summary")).toContainText("검수: 담당자가 고친 한 줄 요약");
    await expect(page.getByTestId("draft-section-summary").getByTestId("draft-section-toggle")).toContainText("검토 완료");
    await expect(page.getByTestId("draft-section-keyQuotes").getByTestId("draft-section-toggle")).toContainText("검토 전");
    await openAllSections(page);
    await expect(page.getByLabel("한 줄 요약")).toHaveValue("검수: 담당자가 고친 한 줄 요약");
    await expect(page.getByLabel("핵심 발언 1 인용문")).toHaveValue("검수: 담당자가 다듬은 인용문");
    await expect(page.getByLabel("질문 1", { exact: true })).toHaveValue("검수: 담당자가 고친 첫 질문");
    await expect(page.getByRole("combobox", { name: "질문 1 유형" })).toContainText("사실 확인");
    await expect(page.getByRole("switch", { name: "요약 검토 완료" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("switch", { name: "핵심 발언 검토 완료" })).toHaveAttribute("aria-checked", "false");
    await expect(page.getByTestId("draft-section-keyQuotes")).toContainText("전사문 원문과 달라진 인용이에요");

    const { draft } = await (await request.get(`/api/projects/${s.project.id}/drafts`)).json();
    expect(draft.content.summary.headline).toBe("검수: 담당자가 고친 한 줄 요약");
    expect(draft.content.questionnaire[0]).toMatchObject({ question: "검수: 담당자가 고친 첫 질문", category: "verify" });
    expect(draft.review.summary.reviewed).toBe(true);
    expect(draft.version).toBe(3);
    expect(draft.isDemo).toBe(DEMO);

    // 처음 만든 내용으로 되돌리기(더보기 메뉴, 저장 전) → 변경 취소
    await page.getByRole("button", { name: "요약 메뉴" }).click();
    await page.getByRole("menuitem", { name: "처음 만든 내용으로 되돌리기" }).click();
    await expect(page.getByLabel("한 줄 요약")).toHaveValue(DEMO ? /데모/ : "목 요약: 인터뷰 핵심 정리");
    await page.getByRole("button", { name: "변경 취소" }).click();
    await expect(page.getByLabel("한 줄 요약")).toHaveValue("검수: 담당자가 고친 한 줄 요약");

    if (!DEMO) {
      // Claude 요청 형태: 구조화 출력 + effort, thinking·temperature 없음, 서버 측 대체 모델
      const { requests } = await (await request.get(`${MOCK_URL}/anthropic/__requests`)).json();
      const body = requests.at(-1).body;
      expect(body.model).toBe("claude-opus-5-5");
      expect(body.output_config.effort).toBe("medium");
      expect(body.output_config.format.type).toBe("json_schema");
      expect(body.fallbacks).toBe("default");
      expect(body).not.toHaveProperty("thinking");
      expect(body).not.toHaveProperty("temperature");
      expect(requests.at(-1).headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    }
  });

  test("첫 화면: 섹션 3개가 접혀 있고 버튼은 10개 이하, 다시 만들기·되돌리기는 더보기 메뉴 안에 있다", async ({ page, request }) => {
    const s = await seed(request, { title: "F04 첫 화면", segments: SAMPLE_SEGMENTS, draft: SEED_DRAFT });
    await openDrafts(page, s.project.id);
    await expect(page.getByTestId("draft-section-questionnaire")).toBeVisible();
    const visibleButtons = await page
      .getByTestId("draft-header")
      .locator("xpath=..")
      .evaluate((col) => {
        const h = window.innerHeight;
        return [...col.querySelectorAll("button, [role=switch]")].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.top < h && r.bottom > 0;
        }).length;
      });
    expect(visibleButtons).toBeLessThanOrEqual(10);
    await expect(page.getByRole("button", { name: /다시 만들기|되돌리기|위로|아래로|삭제/ })).toHaveCount(0);
    for (const sec of ["요약", "핵심 발언", "다음 질문"]) {
      await expect(page.getByRole("switch", { name: `${sec} 검토 완료` })).toBeVisible();
      await expect(page.getByRole("button", { name: `${sec} 메뉴` })).toBeVisible();
    }
    // 질문하기는 별도 탭이 아니라 오른쪽 패널
    await expect(page.getByTestId("qa-aside").getByRole("group", { name: "추천 질문" })).toBeVisible();
  });

  test("데모 받아쓰기를 근거로 만든 정리는 실제 AI 결과여도 '데모'로 표시된다", async ({ page, request }) => {
    const s = await seed(request, { title: "F04 데모 전사 근거", segments: SAMPLE_SEGMENTS, isDemo: true });
    await openDrafts(page, s.project.id);
    const card = page.getByTestId("draft-generate-card");
    await expect(card.getByText("데모 받아쓰기").first()).toBeVisible();
    await page.getByTestId("draft-generate").click();
    await expect(page.getByTestId("draft-section-summary")).toBeVisible({ timeout: 30_000 });

    const notice = page.getByTestId("ai-notice");
    await expect(notice).toHaveAttribute("data-demo", "true");
    await expect(notice.getByTestId("draft-demo-basis")).toContainText("데모 받아쓰기를 근거로");
    await expect(page.getByTestId("draft-sources")).toContainText("seed-audio.mp3 전사문 버전 1(데모 받아쓰기)");
    if (!DEMO) {
      // 실제 AI(Claude 목) 결과 — 데모 결과 안내가 아니라, 근거가 데모라는 안내만 있다
      await expect(page.getByTestId("draft-meta")).toContainText("claude-opus-5-5");
      await expect(notice).toHaveAttribute("data-kind", "demo-basis");
    }
    await page.reload();
    await expect(page.getByTestId("ai-notice").getByTestId("draft-demo-basis")).toBeVisible();
    const { draft } = await (await request.get(`/api/projects/${s.project.id}/drafts`)).json();
    expect(draft.basedOnDemo).toBe(true);
    expect(draft.isDemo).toBe(DEMO);
    expect(draft.sources[0].isDemo).toBe(true);
  });

  test("섹션 하나만 다시 만들면 다른 섹션의 수정 내용은 그대로 남는다", async ({ page, request }) => {
    const s = await seed(request, { title: "F04 섹션 다시 만들기", segments: SAMPLE_SEGMENTS, draft: SEED_DRAFT });
    await openDrafts(page, s.project.id);
    await openAllSections(page);
    await expect(page.getByLabel("한 줄 요약")).toHaveValue(SEED_DRAFT.summary.headline);
    await expect(page.getByLabel("질문 1", { exact: true })).toHaveValue(SEED_DRAFT.questionnaire[0]!.question);

    await page.getByRole("button", { name: "다음 질문 메뉴" }).click();
    await page.getByRole("menuitem", { name: "다음 질문 다시 만들기" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "다시 만들기" }).click();
    await expect(page.getByLabel("질문 1", { exact: true })).not.toHaveValue(SEED_DRAFT.questionnaire[0]!.question, { timeout: 30_000 });
    if (!DEMO) await expect(page.getByLabel("질문 1", { exact: true })).toHaveValue(/^목 질문 1/);
    // 다른 섹션은 그대로
    await expect(page.getByLabel("한 줄 요약")).toHaveValue(SEED_DRAFT.summary.headline);
    await expect(page.getByLabel("핵심 발언 1 인용문")).toHaveValue(SEED_DRAFT.keyQuotes[0]!.quote);
    await expect(page.getByRole("switch", { name: "다음 질문 검토 완료" })).toHaveAttribute("aria-checked", "false");
    if (!DEMO) {
      const { requests } = await (await request.get(`${MOCK_URL}/anthropic/__requests`)).json();
      expect(Object.keys(requests.at(-1).body.output_config.format.schema.properties)).toEqual(["questionnaire"]);
    }
  });

  test("근거 칩과 핵심 발언의 화자·시각 칩을 누르면 전사문의 그 문장으로 간다 (딥링크)", async ({ page, request }) => {
    const s = await seed(request, { title: "F04 근거 이동", segments: SAMPLE_SEGMENTS, draft: SEED_DRAFT });
    await openDrafts(page, s.project.id);
    // 접힌 핵심 발언(이 화면의 첫 발언): "김대표 · 00:26"
    const quoteChip = page.getByTestId("draft-section-keyQuotes").getByTestId("ref-chip").first();
    await expect(quoteChip).toHaveText("김대표 · 00:26");
    await quoteChip.click();
    await expect(page).toHaveURL(/tab=editor/);
    let url = new URL(page.url());
    expect(url.searchParams.get("seg")).toBe(s.transcript!.segments[4]!.id);
    expect(url.searchParams.get("t")).toBe("26000");

    await openDrafts(page, s.project.id);
    await openSection(page, "summary");
    const chip = page.getByTestId("draft-section-summary").getByTestId("ref-chip").first();
    await expect(chip).toHaveText("근거 00:17");
    await chip.click();
    await expect(page).toHaveURL(/tab=editor/);
    url = new URL(page.url());
    expect(url.searchParams.get("media")).toBe(s.media!.id);
    expect(url.searchParams.get("seg")).toBe(s.transcript!.segments[3]!.id);
    expect(url.searchParams.get("t")).toBe("17500");
  });

  test("전사문을 고치면 '전사문이 바뀌었어요. 정리를 다시 만들면 반영돼요'가 보인다", async ({ page, request }) => {
    const s = await seed(request, { title: "F04 근거 변경", segments: SAMPLE_SEGMENTS, draft: SEED_DRAFT });
    await openDrafts(page, s.project.id);
    await expect(page.getByTestId("draft-sources")).toContainText("전사문 버전 1");
    await expect(page.getByTestId("draft-stale")).toHaveCount(0);
    const segs = s.transcript!.segments.map((x) => ({ id: x.id, startMs: x.startMs, endMs: x.endMs, speaker: x.speaker, text: x.text }));
    segs[1]!.text = "대학 시절부터 지역 공방들이 판로가 없어 문을 닫는 것을 보고 플랫폼을 만들고 싶었습니다.";
    const put = await request.put(`/api/media/${s.media!.id}/transcript`, { data: { baseVersion: 1, segments: segs } });
    expect(put.ok()).toBeTruthy();
    await page.reload();
    await expect(page.getByTestId("draft-stale")).toContainText("전사문이 바뀌었어요. 정리를 다시 만들면 반영돼요");
    await expect(page.getByTestId("draft-stale").getByRole("button", { name: "다시 만들기" })).toBeVisible();
  });

  test("만들기에 실패하면 원인 한 줄이 화면에 남고, 키 이름은 접힌 기술 상세에만 있다 (새로고침 후에도)", async ({ page, request }) => {
    test.skip(DEMO, "데모 모드는 외부 AI 를 호출하지 않는다");
    await setMock(request, { service: "anthropic", mode: "auth_error" });
    const s = await seed(request, { title: "F04 실패 사유", segments: SAMPLE_SEGMENTS });
    await openDrafts(page, s.project.id);
    await page.getByTestId("draft-generate").click();
    const notice = page.locator("[data-error-code='AI_AUTH']");
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await expect(notice).toContainText("Claude 연결 키가 올바르지 않아요");
    await expect(notice).not.toContainText("ANTHROPIC_API_KEY");
    await page.reload();
    const again = page.locator("[data-error-code='AI_AUTH']");
    await again.getByRole("button", { name: "기술 상세 보기" }).click();
    await expect(again).toContainText("ANTHROPIC_API_KEY");
    await expect(page.getByTestId("draft-generate")).toHaveText("다시 만들기");
    const { draft } = await (await request.get(`/api/projects/${s.project.id}/drafts`)).json();
    expect(draft.status).toBe("failed");
    expect(draft.error.code).toBe("AI_AUTH");

    // 원인을 해결하면 다시 만들 수 있다
    await setMock(request, { service: "anthropic", mode: "ok" });
    await page.getByTestId("draft-generate").click();
    await expect(page.getByTestId("draft-section-summary")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-error-code='AI_AUTH']")).toHaveCount(0);
  });

  test("만드는 중에 취소할 수 있다", async ({ page, request }) => {
    test.skip(DEMO, "데모 정리는 바로 끝난다");
    await setMock(request, { service: "anthropic", mode: "ok", delayMs: 20_000 });
    const s = await seed(request, { title: "F04 만들기 취소", segments: SAMPLE_SEGMENTS });
    await openDrafts(page, s.project.id);
    await page.getByTestId("draft-generate").click();
    await expect(page.getByTestId("draft-generating")).toContainText("AI가 정리를 쓰는 중이에요", { timeout: 15_000 });
    await page.getByRole("button", { name: "만들기 취소" }).click();
    await expect(page.locator("[data-error-code='CANCELED']")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("draft-generate")).toBeEnabled();
  });
});
