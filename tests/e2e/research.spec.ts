import fs from "node:fs/promises";
import zlib from "node:zlib";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProjectViaApi, resetMocks, setMock } from "./helpers";

/**
 * 준비 탭 '리서치·질문지' — 리서치 입력 → 공개자료 직접 추가 → 리서치 리포트 만들기(Claude 웹 검색 목)
 * → 요약·타임라인·출처 번호(직접 넣은 자료 [1] 다음에 웹 결과) → 질문 고치기·채택 취소 → 자동 저장
 * → 승인 체크 2개(고치면 풀림) → 새로 고침 뒤 유지 → 바로 녹음 질문 패널(채택한 질문만)
 * → 화상 답변 질문지로 옮기기(채택한 질문만) → DOCX 내보내기 → 390px 가로 넘침 0 → 예전 ?tab= 주소 그대로.
 * 두 번째 시나리오: 서버 주소 검사, 웹 검색이 꺼진 연결의 사유, 웹에서 찾기를 끄고 직접 넣은 자료만으로 만들기, 자료를 지우면 번호를 당김.
 * 세 번째 시나리오: 준비 탭 맨 위 ① 출연자 정보 — 직접 만든 인터뷰의 '출연자 정보 추가' → 고치고 새로고침 유지
 * → 리서치 입력이 출연자 정보를 그대로 씀(연락처·이메일 제외) → 질문지 아래 자료조사 시간 → 홈 성과 기록 → 390px.
 *
 * 캡처: E2E_SHOT_DIR 를 주면 입력 전·만드는 중·결과를 1440px·390px 로 저장한다.
 */
test.use({
  launchOptions: {
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
    // 한글 다운로드 파일명 유지 (f06-archive.spec.ts 와 같은 이유)
    env: { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8" },
  },
});

const SHOTS = process.env.E2E_SHOT_DIR;
const DESKTOP = { width: 1440, height: 960 };
const MOBILE = { width: 390, height: 844 };

async function shot(page: Page, name: string, opts: { mobile?: boolean; full?: boolean } = {}) {
  if (!SHOTS) return;
  if (opts.mobile) await page.setViewportSize(MOBILE);
  // 화면 전환(enter) 애니메이션이 끝난 뒤 찍는다
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => null)),
    ),
  );
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${name}${opts.mobile ? "-390" : "-1440"}.png`, fullPage: opts.full ?? false });
  if (opts.mobile) await page.setViewportSize(DESKTOP);
}

async function noHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
}

/** 최소 ZIP 읽기 (f06-archive.spec.ts 와 같은 방식) */
function unzip(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("not a zip");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + compSize);
    out.set(name, (method === 8 ? zlib.inflateRawSync(raw) : raw).toString("utf8"));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** 화상 답변 질문지 하나 (바로 녹음 질문 패널에 묶음이 둘 이상 보이게) */
async function saveScript(request: APIRequestContext, projectId: string, prompts: string[]) {
  const res = await request.post(`/api/projects/${projectId}/interviews`, {
    data: { title: "미리 적은 질문", intro: "", questions: prompts.map((prompt) => ({ prompt, limitSec: 60 })) },
  });
  expect(res.ok()).toBeTruthy();
}

async function fillInfo(page: Page, links = "https://bakery.example.com/about") {
  const form = page.getByTestId("research-form");
  await form.getByLabel("이름", { exact: true }).fill("김사장");
  await form.getByLabel("소속 (가게·회사·단체)").fill("목화 베이커리");
  await form.getByLabel("하는 일·분야").fill("동네 빵집 운영, 천연 발효빵");
  await form.getByLabel("인터뷰 주제").fill("15년 동안 같은 자리를 지킨 이야기");
  await form.getByLabel("하고 싶은 이야기 (선택)").fill("퇴사 후 창업");
  await page.locator("#research-urls").fill(links);
}

async function addSource(page: Page, title: string, body: string, url = "") {
  const box = page.getByTestId("research-add-source");
  await box.getByLabel("제목").fill(title);
  await box.getByLabel("링크").fill(url);
  await box.getByLabel("기사·SNS·영상 설명 등 본문 붙여넣기").fill(body);
  await box.getByTestId("research-add-source-submit").click();
}

async function savedQuietly(page: Page) {
  await expect(page.getByTestId("research-save-status")).toHaveAttribute("data-state", "saved", { timeout: 15_000 });
}

test.beforeEach(async ({ request }) => {
  await resetMocks(request);
});

test("리서치·질문지: 자료 추가 → 리포트 → 채택·승인 → 자동 저장 → 바로 녹음·화상 답변·DOCX 로 이어 쓴다", async ({ page, request }) => {
  const projectId = await createProjectViaApi(request, "사전 리서치 검수");
  const SCRIPT = "미리 적어 둔 질문: 오늘 하루는 어떠셨어요?";
  await saveScript(request, projectId, [SCRIPT]);

  // 주소에 tab 이 없으면 기존대로 녹음 탭, 준비 탭은 맨 앞
  await page.goto(`/projects/${projectId}`);
  await expect(page.getByTestId("tab-files")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("workspace-tab-row").getByRole("tab").first()).toHaveText("준비");

  await page.getByTestId("tab-prep").click();
  await expect(page).toHaveURL(/tab=prep/);
  await expect(page.getByTestId("research-panel")).toBeVisible();
  // 출연 신청 없이 만든 인터뷰 — 맨 위는 '출연자 정보 추가' 빈 상태, 리서치 입력은 칸을 모두 직접 쓴다
  await expect(page.getByTestId("prep-tab").locator(":scope > *").first()).toHaveAttribute("data-testid", "guest-empty");
  await expect(page.getByTestId("research-guest-bound")).toHaveCount(0);
  await expect(page.getByTestId("research-contact-notice")).toHaveText("연락처는 AI에 보내지 않습니다.");
  await expect(page.getByTestId("research-cost")).toContainText("최대 8번");
  // 인터뷰 정보로 미리 채움 (주제 = 인터뷰 이름), 아직 저장한 것이 없으면 저장 줄도 없다
  await expect(page.getByTestId("research-form").getByLabel("인터뷰 주제")).toHaveValue("사전 리서치 검수");
  await expect(page.getByTestId("research-save-status")).toHaveCount(0);
  await expect(page.getByTestId("research-questions")).toContainText("질문지 (0/0 채택)");
  await shot(page, "prep-empty");
  await shot(page, "prep-empty", { mobile: true, full: true });

  // 내부 주소는 만들기 전에 막는다 (어느 줄인지 알려 준다)
  await page.locator("#research-urls").fill("https://ok.example.com\nhttp://127.0.0.1/admin");
  await page.getByTestId("research-make-report").click();
  await expect(page.getByText("2번째 링크: 내부망·이 컴퓨터 주소는 조사할 수 없어요.", { exact: false })).toBeVisible();
  await expect(page.getByTestId("research-progress")).toHaveCount(0);

  await fillInfo(page);
  await addSource(page, "지역 신문 소개 기사", "2011년에 지금 자리에서 문을 열었다. 문의 010-2222-3333.");
  await expect(page.getByTestId("source-item")).toHaveCount(1);
  await expect(page.getByTestId("source-item").first()).toContainText("[1] 지역 신문 소개 기사");
  await expect(page.getByTestId("source-item").first()).toContainText("직접 넣은 자료");
  await savedQuietly(page);

  await setMock(request, { service: "anthropic", mode: "ok", delayMs: 3500 });
  await page.getByTestId("research-make-report").click();
  await expect(page.getByTestId("research-progress")).toBeVisible();
  await expect(page.getByTestId("research-stage")).toContainText("웹에서 찾는 중");
  await expect(page.getByTestId("research-cancel")).toBeVisible();
  // 만드는 중에는 고칠 수 없다
  await expect(page.getByTestId("research-make-report")).toBeDisabled();
  await shot(page, "prep-running");
  await shot(page, "prep-running", { mobile: true });

  // 결과: 리포트·공개자료·질문지
  const report = page.getByTestId("research-report");
  await expect(report).toBeVisible({ timeout: 60_000 });
  await setMock(request, { service: "anthropic", mode: "ok", delayMs: 0 });
  await expect(page.getByTestId("research-summary")).toContainText("김사장");
  await expect(page.getByTestId("research-meta")).toContainText("Claude · 웹 검색");
  await expect(report).toContainText("AI 초안");

  // 공개자료: 직접 넣은 자료 [1] 다음에 읽은 공개 링크 1개 + 검색 결과 3개 (끝 '/'·추적 매개변수 주소는 하나로)
  await expect(page.getByTestId("source-item")).toHaveCount(5);
  await expect(page.getByTestId("source-item").first()).toHaveAttribute("data-kind", "manual");
  await expect(page.getByTestId("source-item").nth(1)).toContainText("출연자 공개 링크");
  await expect(page.getByTestId("research-sources")).toContainText("bakery.example.com");
  await expect(page.getByTestId("research-search-stats")).toContainText(/웹 검색 \d+회 · 페이지 \d+개 읽음/);
  // 출처 칩: 주소 없는 직접 넣은 자료는 목록으로, 웹 자료는 새 탭으로
  const manualChip = report.locator('[data-testid="source-chip"][data-source="1"]').first();
  await expect(manualChip).toHaveAttribute("href", "#research-source-1");
  const webChip = report.locator('[data-testid="source-chip"][data-source="2"]').first();
  await expect(webChip).toHaveAttribute("target", "_blank");
  await expect(webChip).toHaveAttribute("rel", /noopener/);
  await expect(webChip).toHaveAttribute("rel", /noreferrer/);
  await expect(webChip).toHaveAttribute("href", /^https:\/\//);

  // 리포트 구조: 타임라인 표 · 출연자에게 확인할 것 · 출처 없는 문장은 '확인 필요'로
  await expect(page.getByTestId("research-timeline-row")).toHaveCount(2);
  await expect(page.getByTestId("research-timeline")).toContainText("2011");
  await expect(page.getByTestId("research-to-confirm")).toContainText("얼굴");
  const uncertain = page.getByTestId("research-uncertain");
  await expect(uncertain).toContainText("목 출처 없는 요약 문장");
  await expect(uncertain).toContainText("목 출처 없는 활동");
  await expect(page.getByTestId("research-facts")).not.toContainText("목 출처 없는 활동");

  // 질문지: 기본 8개 모두 채택, 단계 꼬리표·근거
  await expect(page.getByTestId("research-question")).toHaveCount(8);
  await expect(page.getByTestId("research-adopted-count")).toHaveText("(8/8 채택)");
  await expect(page.getByLabel("질문 1 단계")).toContainText("도입");
  await expect(page.getByTestId("research-question-basis").filter({ hasText: "근거: 신청서: 퇴사 후 창업" }).first()).toBeVisible();
  await shot(page, "prep-result");
  await shot(page, "prep-result-full", { full: true });
  await shot(page, "prep-result", { mobile: true });

  // 390px: 탭 줄만 가로로 밀리고 화면은 넘치지 않는다
  await page.setViewportSize(MOBILE);
  expect(await noHorizontalOverflow(page)).toBe(true);
  await page.getByTestId("research-questions").scrollIntoViewIfNeeded();
  expect(await noHorizontalOverflow(page)).toBe(true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/prep-result-questions-390.png` });
  await page.setViewportSize(DESKTOP);

  // 질문 고치기·채택 취소 → 자동 저장
  const EDITED = "고친 질문: 이 자리에서 빵집을 처음 열던 날은 어떤 날이었나요?";
  await page.getByLabel("질문 1", { exact: true }).fill(EDITED);
  const dropped = await page.getByLabel("질문 2", { exact: true }).inputValue();
  await page.getByTestId("research-question-adopt").nth(1).click();
  await expect(page.getByTestId("research-question").nth(1)).toHaveAttribute("data-adopted", "false");
  await expect(page.getByTestId("research-adopted-count")).toHaveText("(7/8 채택)");
  await savedQuietly(page);

  // 승인 체크 2개 — 승인 시각이 남고, 둘 다면 '승인 완료'
  await page.getByTestId("research-approve-report").click();
  await page.getByTestId("research-approve-questions").click();
  await expect(page.getByTestId("research-approve-report-at")).toContainText("승인");
  await expect(page.getByTestId("research-approve-questions-at")).toContainText("승인");
  await expect(page.getByTestId("research-approved-badge")).toBeVisible();
  // 질문을 고치면 질문지 승인만 풀린다
  await page.getByLabel("질문 1", { exact: true }).fill(`${EDITED} `);
  await expect(page.getByTestId("research-approve-questions")).not.toBeChecked();
  await expect(page.getByTestId("research-approve-report")).toBeChecked();
  await page.getByLabel("질문 1", { exact: true }).fill(EDITED);
  await page.getByTestId("research-approve-questions").click();
  await savedQuietly(page);
  await expect(page.getByTestId("research-approve-questions-at")).toContainText("승인");

  await page.reload();
  await expect(page.getByLabel("질문 1", { exact: true })).toHaveValue(EDITED);
  await expect(page.getByTestId("research-adopted-count")).toHaveText("(7/8 채택)");
  await expect(page.getByTestId("research-approve-report")).toBeChecked();
  await expect(page.getByTestId("research-approve-questions")).toBeChecked();
  await expect(page.getByTestId("research-approved-badge")).toBeVisible();

  // 바로 녹음 질문 패널: '사전 리서치 질문' 묶음이 맨 앞, 채택한 질문만
  await page.getByTestId("tab-files").click();
  await page.getByTestId("live-open").click();
  const panel = page.getByTestId("live-questions");
  await expect(panel).toContainText(EDITED);
  await expect(panel).not.toContainText(dropped);
  await expect(panel.locator("p.text-xs").first()).toHaveText("사전 리서치 질문");
  await expect(panel).toContainText("화상 답변 질문");
  await expect(page.getByTestId("live-question-row").first()).toContainText(EDITED);
  await expect(page.getByTestId("live-question-row").filter({ hasText: SCRIPT })).toHaveCount(1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/live-research-questions-1440.png` });

  // 화상 답변 질문지로 옮기기 (채택한 7개) → 녹음 탭의 화상 답변
  await page.goto(`/projects/${projectId}?tab=prep`);
  await page.getByTestId("research-to-video").click();
  await expect(page.getByText("채택한 질문 7개로", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "질문지 만들기" }).click();
  await expect(page).toHaveURL(/tab=interview/);
  await expect(page.getByTestId("interview-session-title")).toHaveValue("사전 리서치 질문지");
  await expect(page.getByTestId("interview-question-input")).toHaveCount(7);
  await expect(page.getByTestId("interview-question-input").first()).toHaveValue(EDITED);

  // 리포트 내보내기 (DOCX, 승인 상태·채택한 질문·출처 목록)
  await page.goto(`/projects/${projectId}?tab=prep`);
  const downloading = page.waitForEvent("download");
  await page.getByTestId("research-export").click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("사전 리서치 검수_사전리서치.docx");
  const xml = unzip(await fs.readFile(await download.path())).get("word/document.xml") ?? "";
  expect(xml).toContain("김사장");
  expect(xml).toContain(EDITED);
  expect(xml).not.toContain(dropped);
  expect(xml).toContain("채택 7/8");
  expect(xml).toContain("승인됨");
  expect(xml).toContain("출처");
  expect(xml).toContain("news.example.com/articles/1001");
  expect(xml).not.toContain("2222-3333");
  expect(xml).not.toContain("데모");

  // 예전 주소 그대로
  await page.goto(`/projects/${projectId}?tab=drafts`);
  await expect(page.getByTestId("tab-drafts")).toHaveAttribute("aria-selected", "true");
  await page.goto(`/projects/${projectId}?tab=archive`);
  await expect(page.getByTestId("tab-archive")).toHaveAttribute("aria-selected", "true");

  // 검수·내보내기: 준비 탭에서 승인한 리포트·질문지(채택한 질문)가 '승인됨'으로 맨 위에 보이고, 복사하면 그 부분만 담긴다
  const reviewRow = (id: string) => page.locator(`[data-testid="review-item"][data-item="${id}"]`);
  await expect(reviewRow("research.report")).toHaveAttribute("data-state", "approved");
  await expect(reviewRow("questionnaire")).toHaveAttribute("data-state", "approved");
  await expect(reviewRow("questionnaire").getByTestId("review-item-label")).toHaveText("질문지 (채택한 질문)");
  await expect(reviewRow("questionnaire").getByTestId("review-item-note")).toContainText("채택 7/8");
  await expect(reviewRow("research.report").getByTestId("review-item-save")).toBeEnabled();
  const copied = await page.request.post(`/api/projects/${projectId}/review/export`, { data: { itemId: "questionnaire", mode: "copy" } });
  expect(copied.status()).toBe(200);
  const copiedBody = (await copied.json()) as { fileName: string; text: string };
  expect(copiedBody.fileName).toBe("사전 리서치 검수_사전리서치_질문지.md");
  expect(copiedBody.text).toContain(EDITED);
  expect(copiedBody.text).not.toContain(dropped);
  if (SHOTS) await page.getByTestId("review-section").screenshot({ path: `${SHOTS}/review-research-approved-1440.png` });
});

test("리서치·질문지: 서버 주소 검사, 웹 검색이 꺼진 연결의 사유, 직접 넣은 자료만으로 만들기와 번호 당김", async ({ page, request }) => {
  const projectId = await createProjectViaApi(request, "리서치 실패 검수");

  // 서버 검증 — 화면을 거치지 않아도 내부 주소는 400
  const bad = await request.post(`/api/projects/${projectId}/research`, {
    data: { target: "report", input: { name: "김사장", topic: "주제", urls: ["http://10.0.0.5/intranet"], questionCount: 8 } },
  });
  expect(bad.status()).toBe(400);
  expect(((await bad.json()) as { error: { code: string } }).error.code).toBe("VALIDATION");
  const badSource = await request.put(`/api/projects/${projectId}/research`, {
    data: { baseVersion: 0, sources: [{ id: "rs_x", n: 1, kind: "manual", title: "내부", url: "http://localhost/admin", body: "본문" }] },
  });
  expect(badSource.status()).toBe(400);

  await setMock(request, { service: "anthropic", mode: "web_disabled" });
  await page.goto(`/projects/${projectId}?tab=prep`);
  await fillInfo(page);
  await page.getByTestId("research-make-report").click();
  await expect(page.getByText("이 Claude 연결에서는 웹 검색을 쓸 수 없어요.", { exact: false })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("리포트를 만들지 못했어요", { exact: false })).toBeVisible();
  // 기술 상세는 접혀 있다
  await expect(page.getByText("web_search_20260318", { exact: false })).toBeHidden();
  // 리서치 입력은 그대로 남아 다시 만들 수 있다
  if ((await page.getByTestId("research-info").getAttribute("data-open")) !== "true") await page.getByTestId("research-info-toggle").click();
  await expect(page.getByTestId("research-form").getByLabel("이름", { exact: true })).toHaveValue("김사장");

  // 웹에서 찾기를 끄면 직접 넣은 자료가 있어야 만들 수 있다
  await setMock(request, { service: "anthropic", mode: "ok" });
  await page.getByTestId("research-web").click();
  await expect(page.getByTestId("research-cost")).toContainText("공개자료를 하나 이상 넣으면");
  await expect(page.getByTestId("research-make-report")).toBeDisabled();
  await addSource(page, "가게 인스타그램 소개", "천연 발효빵만 굽는 동네 빵집이에요.", "https://instagram.example.com/mokhwa");
  await addSource(page, "지역 라디오 출연 요약", "2025년 가을 라디오에 나와 창업 이야기를 들려줬다.");
  await expect(page.getByTestId("research-cost")).toContainText("직접 넣은 공개자료 2개로");
  await page.getByTestId("research-make-report").click();
  await expect(page.getByTestId("research-report")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("research-meta")).toHaveText(/^Claude · /);
  await expect(page.getByTestId("research-search-stats")).toHaveCount(0);
  await expect(page.getByTestId("source-item")).toHaveCount(2);
  await expect(page.getByTestId("source-item").nth(1)).toContainText("[2] 지역 라디오 출연 요약");

  // 자료를 지우면 번호를 당기고 리포트 승인이 풀린다
  await page.getByTestId("research-approve-report").click();
  await savedQuietly(page);
  await page.getByTestId("source-remove").first().click();
  await expect(page.getByTestId("source-item")).toHaveCount(1);
  await expect(page.getByTestId("source-item").first()).toContainText("[1] 지역 라디오 출연 요약");
  await expect(page.getByTestId("research-approve-report")).not.toBeChecked();
  await savedQuietly(page);
  await page.reload();
  await expect(page.getByTestId("source-item")).toHaveCount(1);
  await expect(page.getByTestId("source-item").first()).toContainText("[1] 지역 라디오 출연 요약");
  await expect(page.getByTestId("research-approve-report")).not.toBeChecked();
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test("준비 탭 맨 위 출연자 정보: 추가 → 고치고 새로고침 유지 → 리서치 입력에 반영(연락처·이메일 제외) → 자료조사 시간 → 홈 성과 기록 → 390px", async ({ page, request }) => {
  const projectId = await createProjectViaApi(request, "출연자 정보 준비 탭 검수");
  type Metric = { count: number; avgMinutes: number | null; reductionPct: number | null };
  const researchMetric = async () => ((await (await request.get("/api/pre/summary")).json()) as { summary: { metrics: { research: Metric } } }).summary.metrics.research;
  const before = await researchMetric();

  // 1) 출연자 정보가 없는 인터뷰 — W5 의 '출연자 정보 추가' 빈 상태에서 붙인다
  await page.goto(`/projects/${projectId}?tab=prep`);
  await expect(page.getByTestId("guest-empty")).toBeVisible();
  await shot(page, "prep-guest-empty");
  await page.getByTestId("guest-add").click();
  const card = page.getByTestId("prep-guest");
  await expect(card).toHaveAttribute("data-open", "true");
  await expect(page.getByTestId("prep-tab").locator(":scope > *").first()).toHaveAttribute("data-testid", "prep-guest");

  // 2) 고치면 자동 저장 → 새로고침 뒤에도 남는다
  await card.getByTestId("guest-name").fill("박목화");
  await card.getByTestId("guest-contact").fill("010-4444-5555");
  await card.getByTestId("guest-email").fill("mokhwa@example.com");
  await card.getByTestId("guest-topic").fill("천연 발효빵으로 버틴 10년");
  await card.getByTestId("guest-story").fill("새벽 반죽부터 동네 단골 이야기까지 하고 싶어요.");
  await card.getByTestId("guest-links").fill("mokhwa.example.com\nhttp://192.168.0.10/admin");
  await card.getByTestId("guest-name").click();
  await expect(card.getByTestId("guest-save-state")).toHaveAttribute("data-state", "saved");
  await page.reload();
  await expect(card).toHaveAttribute("data-open", "true");
  await expect(card.getByTestId("guest-name")).toHaveValue("박목화");
  await expect(card.getByTestId("guest-topic")).toHaveValue("천연 발효빵으로 버틴 10년");
  await expect(card.getByTestId("guest-email")).toHaveValue("mokhwa@example.com");

  // 3) 리서치 입력은 출연자 정보 4칸을 그대로 쓰고(따로 고치는 칸 없음), 연락처·이메일은 보이지 않는다
  const bound = page.getByTestId("research-guest-bound");
  await expect(bound.getByTestId("research-guest-name")).toHaveText("박목화");
  await expect(bound.getByTestId("research-guest-topic")).toHaveText("천연 발효빵으로 버틴 10년");
  await expect(bound.getByTestId("research-guest-story")).toHaveText("새벽 반죽부터 동네 단골 이야기까지 하고 싶어요.");
  await expect(bound.getByTestId("research-guest-links")).toHaveText("1개 · mokhwa.example.com");
  await expect(bound.getByTestId("research-guest-skipped")).toContainText("1개는 리서치에 쓰지 않아요");
  await expect(page.getByTestId("research-form").getByLabel("인터뷰 주제")).toHaveCount(0);
  await expect(page.locator("#research-urls")).toHaveCount(0);
  await expect(page.getByTestId("research-panel")).not.toContainText("010-4444-5555");
  await expect(page.getByTestId("research-panel")).not.toContainText("mokhwa@example.com");
  // 서버 미리 채움도 출연자 정보를 먼저 쓴다(연락처·이메일은 없음)
  const state = (await (await request.get(`/api/projects/${projectId}/research`)).json()) as { prefill: Record<string, unknown> };
  expect(state.prefill).toMatchObject({ name: "박목화", topic: "천연 발효빵으로 버틴 10년", urls: ["https://mokhwa.example.com/"] });
  expect(JSON.stringify(state.prefill)).not.toMatch(/4444-5555|mokhwa@/);

  // '출연자 정보 고치기' — 접은 카드를 펼치고 그 칸으로 간다
  await card.getByTestId("prep-guest-toggle").click();
  await expect(card).toHaveAttribute("data-open", "false");
  await expect(card.getByTestId("prep-guest-summary")).toHaveText("박목화 · 하고잡 · 사전 인터뷰");
  await shot(page, "prep-guest-collapsed");
  await bound.getByTestId("research-guest-edit").click();
  await expect(card).toHaveAttribute("data-open", "true");
  await expect(card.getByTestId("guest-name")).toBeFocused();
  await shot(page, "prep-guest-open");
  await shot(page, "prep-guest-open", { mobile: true, full: true });

  // 4) 질문지 승인 아래 자료조사 시간 → 홈 성과 기록 숫자가 바뀐다
  const minutes = page.getByTestId("research-work-minutes");
  await expect(minutes).toContainText("이번 인터뷰 자료조사에 걸린 시간 (분)");
  await expect(page.getByTestId("research-questions").getByTestId("work-minutes-research")).toHaveCount(1);
  await minutes.getByTestId("work-minutes-research-input").fill("37");
  await minutes.getByTestId("work-minutes-research-input").press("Tab");
  await expect(minutes.getByTestId("work-minutes-research-state")).toHaveAttribute("data-state", "saved");
  if (SHOTS) await minutes.screenshot({ path: `${SHOTS}/prep-work-minutes-1440.png` });
  await page.reload();
  await expect(page.getByTestId("research-work-minutes").getByTestId("work-minutes-research-input")).toHaveValue("37");
  const after = await researchMetric();
  expect(after.count).toBe(before.count + 1);
  expect(after.avgMinutes).not.toBeNull();
  await page.goto("/");
  const expected = `평균 ${after.avgMinutes!.toLocaleString("ko-KR")}분${after.reductionPct === null ? "" : ` · ${after.reductionPct >= 0 ? `${after.reductionPct}% 단축` : `${-after.reductionPct}% 더 걸림`}`}`;
  await expect(page.getByTestId("metric-research-value")).toHaveText(expected);
  expect(after.avgMinutes).not.toBe(before.avgMinutes);

  // 5) 정보 시트에는 요약 한 줄과 '준비 탭에서 보기'만, 자료조사 칸은 없다
  await page.goto(`/projects/${projectId}?tab=overview`);
  const sheet = page.getByTestId("info-sheet");
  await expect(sheet.getByTestId("guest-summary-text")).toHaveText("박목화 · 하고잡 · 사전 인터뷰");
  await expect(sheet.getByTestId("guest-section")).toHaveCount(0);
  await expect(sheet.getByTestId("work-minutes-research")).toHaveCount(0);
  // 사전 인터뷰 정리 시간은 녹음 탭 사전 인터뷰 노트 카드로 옮겼다 — 정보 시트에는 편집 작업 시간만
  await expect(sheet.getByTestId("work-minutes-pre_interview")).toHaveCount(0);
  await expect(sheet.getByTestId("work-minutes-edit")).toHaveCount(1);
  await shot(page, "info-sheet-guest-summary");
  await shot(page, "info-sheet-guest-summary", { mobile: true });

  // 6) 390px — 준비 탭(출연자 정보 펼침·자료조사 시간)·정보 시트 요약에 가로 넘침이 없다
  await page.setViewportSize(MOBILE);
  expect(await noHorizontalOverflow(page)).toBe(true);
  await page.goto(`/projects/${projectId}?tab=prep`);
  await expect(card).toBeVisible();
  if ((await card.getAttribute("data-open")) !== "true") await card.getByTestId("prep-guest-toggle").click();
  await expect(card.getByTestId("guest-section")).toBeVisible();
  expect(await noHorizontalOverflow(page)).toBe(true);
  expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await page.getByTestId("research-work-minutes").scrollIntoViewIfNeeded();
  expect(await noHorizontalOverflow(page)).toBe(true);
  if (SHOTS) await page.getByTestId("research-work-minutes").screenshot({ path: `${SHOTS}/prep-work-minutes-390.png` });
});
