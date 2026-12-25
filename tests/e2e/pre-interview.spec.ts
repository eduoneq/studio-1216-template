import fs from "node:fs";
import path from "node:path";
import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { createProjectViaApi, resetMocks } from "./helpers";
import { addressesOf, startMockSmtp } from "../mocks/smtp";

test.use({
  launchOptions: {
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  },
});

/** 캡처 폴더(선택) — 있으면 화면을 PNG 로 남긴다 */
const SHOTS = process.env.E2E_SHOT_DIR;
const LONG = "회사를 그만두던 날 버스 창밖으로 빵집 불빛이 보였어요. 그날 처음으로 내 가게를 열어야겠다고 마음먹었어요.";
const QUESTIONS = ["처음 내 가게를 떠올린 날은 어떤 날이었나요?", "가장 힘들었을 때 무엇이 버티게 했나요?", "3년 전의 나에게 한마디 해 준다면요?"];

/** 대화상자가 열리는 짧은 애니메이션 등 끝이 있는 애니메이션이 끝날 때까지 — 도중에 찍으면 반투명하게 남는다 */
async function settle(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime)))
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

async function shot(page: Page, name: string, fullPage = false) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await settle(page);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage, animations: "disabled", style: "[data-sonner-toaster]{visibility:hidden!important}" });
}

async function noHorizontalOverflow(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over, "가로 넘침(px)").toBeLessThanOrEqual(0);
}

async function phone(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: "ko-KR", timezoneId: "Asia/Seoul" });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write", "microphone"]);
  return ctx;
}

/** API 로 질문·검수·링크까지 */
async function preLink(request: APIRequestContext, title: string, channelSlug = "booktalk", respondentName: string | null = null) {
  const projectId = await createProjectViaApi(request, title);
  expect((await request.post(`/api/projects/${projectId}/pre-interview/questions`, { data: { lines: QUESTIONS.join("\n") } })).status()).toBe(201);
  expect((await request.post(`/api/projects/${projectId}/pre-interview/review`, { data: { checked: true } })).ok()).toBeTruthy();
  const res = await request.post(`/api/projects/${projectId}/pre-interview/link`, { data: { channelSlug, respondentName } });
  expect(res.status()).toBe(201);
  const sheet = (await res.json()) as { invite: { token: string } };
  return { projectId, token: sheet.invite.token };
}

async function tabTo(page: Page, testId: string, max = 16) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    if ((await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))) === testId) return;
  }
  throw new Error(`Tab 으로 ${testId} 에 닿지 못했어요`);
}

test("사전 인터뷰: 질문 → 검수 → 채널·링크 → 출연자 휴대폰 답변(글·말·꼬리 질문·이어 하기) → 보내기 → 담당자 현황·노트·승인·내보내기", async ({ page, browser, request }) => {
  test.setTimeout(240_000);
  await resetMocks(request);
  // 메일 연결 전 화면을 본다(앞 시험이 연결해 두었을 수 있다)
  expect((await request.delete("/api/settings/mail")).ok()).toBeTruthy();
  const projectId = await createProjectViaApi(request, "김하늘 대표 인터뷰");

  // ── 담당자: 질문 넣기 → 검수 → 채널·이름·이메일 → 링크 ──
  await page.goto(`/projects/${projectId}?tab=interview`);
  await page.getByTestId("interview-mode-pre").click();
  await expect(page.getByTestId("pre-admin")).toBeVisible();
  await expect(page.getByTestId("pre-make-link")).toBeDisabled();
  await page.getByTestId("pre-question-lines").fill(QUESTIONS.map((q, i) => `${i + 1}. ${q}`).join("\n"));
  await page.getByTestId("pre-question-lines-add").click();
  await expect(page.getByTestId("pre-item")).toHaveCount(3);
  await expect(page.getByTestId("pre-item-prompt").first()).toHaveValue(QUESTIONS[0]!);
  await expect(page.getByTestId("pre-make-link")).toBeDisabled();
  await page.getByTestId("pre-review").click();
  await expect(page.getByTestId("pre-review")).toBeChecked();
  await expect(page.getByTestId("pre-channel-hagojob")).toBeChecked();
  await page.getByTestId("pre-respondent-name").fill("김하늘");
  await page.getByTestId("pre-respondent-email").fill("haneul@example.com");
  await page.getByTestId("pre-make-link").click();
  const linkInput = page.getByTestId("pre-link");
  await expect(linkInput).toHaveValue(/\/i\/[A-Za-z0-9_-]+\?ch=hagojob$/);
  await expect(page.getByTestId("pre-channel-booktalk")).toBeDisabled();
  await expect(page.getByTestId("pre-channel-hint")).toContainText("채널을 바꿀 수 없어요");
  await expect(page.getByTestId("pre-mail-send")).toBeDisabled();
  await expect(page.getByTestId("pre-mail-off")).toContainText("먼저 메일을 연결해 주세요.");
  await expect(page.getByTestId("pre-mail-connect")).toHaveAttribute("href", "/settings?connect=mail");
  await page.getByTestId("pre-mail-toggle").click();
  await expect(page.getByTestId("pre-mail-draft")).toContainText("[하고잡] 사전 인터뷰 링크를 보내드려요");
  await expect(page.getByTestId("pre-mail-draft")).toContainText("hagojob101@gmail.com");
  const url = await linkInput.inputValue();
  const token = /\/i\/([A-Za-z0-9_-]+)/.exec(url)![1]!;
  await expect(page.getByTestId("pre-stages").locator("li[data-done=true]")).toHaveCount(2);

  // ── 출연자(390): 시작 ──
  const ctx = await phone(browser);
  const m = await ctx.newPage();
  const errors: string[] = [];
  m.on("pageerror", (err) => errors.push(err.message));
  await m.goto(`/i/${token}?ch=hagojob`);
  await expect(m.getByTestId("pre-channel")).toHaveText("하고잡");
  await expect(m.getByTestId("pre-summary")).toContainText("질문 3개 · 약 10분");
  await expect(m.getByTestId("pre-welcome")).toHaveText("김하늘님, 사전 인터뷰에 오신 걸 환영해요");
  await expect(m.getByTestId("pre-start")).toBeDisabled();
  await m.getByTestId("pre-consent-use").click();
  await expect(m.getByTestId("pre-start")).toBeDisabled();
  await m.getByTestId("pre-consent-speech").click();
  await expect(m.getByTestId("pre-start")).toBeEnabled();
  await noHorizontalOverflow(m);
  await shot(m, "respondent-start-390");
  await m.getByTestId("pre-summary").click();
  await expect(m.getByTestId("pre-question-list").locator("li")).toHaveCount(3);
  await m.keyboard.press("Escape");
  await m.getByTestId("pre-start").click();

  // ── 질문 1: 글 답 → 저장 → AI 꼬리 질문(목 Claude) ──
  await expect(m.getByTestId("pre-question")).toHaveText(QUESTIONS[0]!);
  await expect(m.getByTestId("pre-tag")).toHaveText("질문 1");
  await expect(m.getByTestId("pre-progress")).toContainText("1 / 3");
  await expect(m.getByTestId("pre-progress-bar")).toHaveAttribute("aria-valuenow", "1");
  await expect(m.getByTestId("pre-next")).toHaveText("건너뛰기");
  await expect(m.getByTestId("pre-answer")).toHaveAttribute("placeholder", "여기에 적어 주세요. 키보드의 마이크 버튼으로 말해도 돼요.");
  await m.getByTestId("pre-answer").fill(LONG);
  await expect(m.getByTestId("pre-next")).toHaveText("다음");
  await expect(m.getByTestId("pre-save-status")).toHaveText("저장됐어요");
  await noHorizontalOverflow(m);
  await shot(m, "respondent-question-390");
  await m.getByTestId("pre-next").click();
  await expect(m.getByTestId("pre-tag")).toHaveText("꼬리 질문");
  await expect(m.getByTestId("pre-question")).toHaveText("목 응답입니다.");
  await expect(m.getByTestId("pre-progress")).toContainText("2 / 4");

  // ── 꼬리 질문: 말로 답하기(가짜 마이크 → 목 받아쓰기) ──
  await expect(m.getByTestId("pre-speech")).toBeVisible();
  await m.getByTestId("pre-speech").click();
  await expect(m.getByTestId("pre-speech-recording")).toBeVisible();
  await expect(m.getByTestId("pre-speech-timer")).toHaveText(/^녹음 중 0:0[1-9]$/, { timeout: 5000 });
  await shot(m, "respondent-speech-390");
  await m.waitForTimeout(1500);
  await m.getByTestId("pre-speech-stop").click();
  await expect(m.getByTestId("pre-answer")).not.toHaveValue("", { timeout: 30_000 });
  await expect(m.getByTestId("pre-save-status")).toHaveText("저장됐어요");
  await m.getByTestId("pre-next").click();

  // ── 질문 2: 건너뛰기 → 질문 3: 적고 새로고침 → 이어 하기 ──
  await expect(m.getByTestId("pre-tag")).toHaveText("질문 2");
  await m.getByTestId("pre-next").click();
  await expect(m.getByTestId("pre-tag")).toHaveText("질문 3");
  await m.getByTestId("pre-answer").fill("지금처럼 하면 돼.");
  await expect(m.getByTestId("pre-save-status")).toHaveText("저장됐어요");
  await m.reload();
  await expect(m.getByTestId("pre-resumed")).toBeVisible();
  await expect(m.getByTestId("pre-tag")).toHaveText("질문 3");
  await expect(m.getByTestId("pre-answer")).toHaveValue("지금처럼 하면 돼.");
  await expect(m.getByTestId("pre-next")).toHaveText("마치기");
  await m.getByTestId("pre-next").click();

  // ── 확인: 이메일 형식 → 보내기 → 완료 ──
  await expect(m.getByTestId("pre-confirm")).toHaveText("답변을 확인하고 보내 주세요");
  await expect(m.getByTestId("pre-answer-list")).toContainText("(건너뜀)");
  await expect(m.getByTestId("pre-email")).toHaveValue("haneul@example.com");
  await m.getByTestId("pre-email").fill("haneul@");
  await m.getByTestId("pre-submit").click();
  await expect(m.getByText("이메일 주소를 확인해 주세요.")).toBeVisible();
  await m.getByTestId("pre-email").fill("haneul@example.com");
  await noHorizontalOverflow(m);
  await shot(m, "respondent-confirm-390");
  await m.getByTestId("pre-submit").click();
  await expect(m.getByTestId("pre-done")).toHaveText("답변을 보냈어요. 고맙습니다.");
  await expect(m.getByTestId("pre-mail-preview")).toContainText("[하고잡] 인터뷰 원고 전달드립니다");
  await expect(m.getByTestId("pre-mail-preview")).toContainText("보낸 사람hagojob101@gmail.com");
  await expect(m.getByTestId("pre-mail-preview")).toContainText("받는 사람haneul@example.com");
  await expect(m.getByTestId("pre-mail-preview")).toContainText("궁금한 점은 hagojob101@gmail.com으로 편하게 물어봐 주세요.");
  await m.getByTestId("pre-copy").click();
  await expect(m.getByTestId("pre-copy")).toHaveText("복사했어요");
  const copied = await m.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("[하고잡] 사전 인터뷰 답변");
  expect(copied).toContain("(건너뜀)");
  await noHorizontalOverflow(m);
  await shot(m, "respondent-done-390");
  // 다시 열어도 완료 화면
  await m.reload();
  await expect(m.getByTestId("pre-done")).toBeVisible();
  expect(errors).toEqual([]);

  // ── 담당자: 답변·현황이 저절로 들어온다 ──
  await expect(page.getByTestId("pre-progress-line")).toContainText("답변 현황: 3/4 완료", { timeout: 20_000 });
  await expect(page.getByTestId("pre-progress-line")).toContainText("도착 (꼬리 질문 1개 포함)");
  await expect(page.getByTestId("pre-stages").locator("li[data-done=true]")).toHaveCount(5);
  await expect(page.getByTestId("pre-item")).toHaveCount(4);
  await expect(page.getByTestId("pre-item-answer").first()).toHaveValue(LONG);
  await expect(page.getByTestId("pre-item").nth(2).getByTestId("pre-item-state")).toHaveText("건너뜀");

  // ── 노트(목 Claude) → 고치기 → 승인 → 내보내기 ──
  await page.getByTestId("pre-note-generate").click();
  await expect(page.getByTestId("pre-note-content")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("pre-note-quotes").locator("li").first()).toBeVisible();
  await expect(page.getByTestId("pre-note-approve")).not.toBeChecked();
  await expect(page.getByTestId("pre-note-export-md")).toBeDisabled();
  await page.getByTestId("pre-note-summary").fill("담당자가 고친 요약이에요.");
  await page.getByTestId("pre-note-save").click();
  await expect(page.getByTestId("pre-note-save")).toBeHidden();
  await page.getByTestId("pre-note-approve").click();
  await expect(page.getByTestId("pre-note-approved")).toBeVisible();
  await expect(page.getByTestId("pre-note-visuals")).toHaveAttribute("href", /\?tab=archive#visuals$/);
  const [md] = await Promise.all([page.waitForEvent("download"), page.getByTestId("pre-note-export-md").click()]);
  expect(md.suggestedFilename()).toMatch(/사전인터뷰노트\.md$/);
  const mdText = fs.readFileSync((await md.path())!, "utf8");
  expect(mdText).toContain("담당자가 고친 요약이에요.");
  expect(mdText).toContain("## 핵심 발언");
  expect(mdText).not.toContain("haneul@example.com");
  const [docx] = await Promise.all([page.waitForEvent("download"), page.getByTestId("pre-note-export-docx").click()]);
  expect(docx.suggestedFilename()).toMatch(/사전인터뷰노트\.docx$/);
  await page.getByTestId("pre-admin").scrollIntoViewIfNeeded();
  if (SHOTS) await page.getByTestId("pre-admin").screenshot({ path: path.join(SHOTS, "manager-1440.png") });

  // ── 담당자 화면 390 ──
  const mgr = await phone(browser);
  const p390 = await mgr.newPage();
  await p390.goto(`/projects/${projectId}?tab=interview`);
  await expect(p390.getByTestId("pre-admin")).toBeVisible();
  await expect(p390.getByTestId("pre-progress-line")).toContainText("3/4 완료");
  await noHorizontalOverflow(p390);
  if (SHOTS) await p390.getByTestId("pre-admin").screenshot({ path: path.join(SHOTS, "manager-390.png") });
  await mgr.close();

  // ── 링크 다시 만들기: 이전 링크는 무효 ──
  await page.getByTestId("pre-relink").click();
  await page.getByRole("button", { name: "다시 만들기" }).click();
  await expect(linkInput).not.toHaveValue(url);
  await m.goto(`/i/${token}?ch=hagojob`);
  await expect(m.getByTestId("pre-closed")).toContainText("새 링크로 바뀐 주소예요");
  await ctx.close();
});

test("사전 인터뷰: 이름을 묻는 링크를 키보드만으로 끝까지, 데스크톱 폭", async ({ page, request }) => {
  // 채널은 설정 › 채널(channels 표)이 정본 — 다른 시험이 북톡 문의 메일을 바꿔 두었을 수 있어 비운 상태에서 시작한다
  expect((await request.patch("/api/channels/ch_seedbooktalk", { data: { email: "" } })).ok()).toBe(true);
  const { projectId, token } = await preLink(request, "키보드 진행");
  await page.goto(`/i/${token}`);
  await expect(page.getByTestId("pre-channel")).toHaveText("북톡");
  await expect(page.getByTestId("pre-welcome")).toHaveText("출연자님, 사전 인터뷰에 오신 걸 환영해요");
  await tabTo(page, "pre-name");
  await page.keyboard.type("박출연");
  await tabTo(page, "pre-consent-use");
  await page.keyboard.press("Space");
  await tabTo(page, "pre-consent-speech");
  await page.keyboard.press("Space");
  await tabTo(page, "pre-start");
  await page.keyboard.press("Enter");
  for (const q of QUESTIONS) {
    await expect(page.getByTestId("pre-question")).toHaveText(q);
    await expect(page.getByTestId("pre-question")).toBeFocused();
    await tabTo(page, "pre-answer");
    await page.keyboard.type(`${q.slice(0, 6)} 답이에요`);
    await tabTo(page, "pre-next");
    await page.keyboard.press("Enter");
  }
  await expect(page.getByTestId("pre-confirm")).toBeVisible();
  await tabTo(page, "pre-email");
  await page.keyboard.type("park@example.com");
  await tabTo(page, "pre-submit");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("pre-done")).toBeVisible();
  // 채널 메일이 비어 있으면 보낸 사람·문의 줄을 뺀다
  await expect(page.getByTestId("pre-mail-preview")).toContainText("[북톡] 인터뷰 원고 전달드립니다");
  await expect(page.getByTestId("pre-mail-preview")).not.toContainText("보낸 사람");
  const sheet = (await (await request.get(`/api/projects/${projectId}/pre-interview`)).json()) as { run: { name: string; status: string }; progress: { answered: number } };
  expect(sheet.run).toMatchObject({ name: "박출연", status: "completed" });
  expect(sheet.progress.answered).toBe(3);
});

test("사전 인터뷰: 담당자 미리보기는 저장하지 않고, 화상 답변 탭은 그대로", async ({ page, request }) => {
  const { projectId } = await preLink(request, "미리보기 확인", "woorijip", "이미리");
  await page.goto(`/projects/${projectId}?tab=interview`);
  // 사전 인터뷰를 시작한 인터뷰는 사전 인터뷰로 연다
  await expect(page.getByTestId("pre-admin")).toBeVisible();
  await page.getByTestId("pre-preview").click();
  const dialog = page.getByTestId("pre-preview-dialog");
  await expect(dialog.getByTestId("pre-preview-note")).toBeVisible();
  await expect(dialog.getByTestId("pre-channel")).toHaveText("우리집인테리어");
  await dialog.getByTestId("pre-consent-use").click();
  await dialog.getByTestId("pre-consent-speech").click();
  await dialog.getByTestId("pre-start").click();
  await dialog.getByTestId("pre-answer").fill("미리보기에서 적은 답");
  await dialog.getByTestId("pre-next").click();
  await expect(dialog.getByTestId("pre-tag")).toHaveText("질문 2");
  await page.keyboard.press("Escape");
  const sheet = (await (await request.get(`/api/projects/${projectId}/pre-interview`)).json()) as { run: unknown; progress: { answered: number } };
  expect(sheet.run).toBeNull();
  expect(sheet.progress.answered).toBe(0);
  // 화상 답변으로 바꾸면 기존 편집 화면이 그대로 보인다
  await page.getByTestId("interview-mode-video").click();
  await expect(page.getByTestId("interview-admin")).toBeVisible();
  await expect(page.getByTestId("interview-question-input")).toBeVisible();
  const video = (await (await request.get(`/api/projects/${projectId}/interviews`)).json()) as { sessions: unknown[] };
  expect(video.sessions).toEqual([]);
});

const SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? 3462);
const MAIL_OWNER = "pre-owner@example.com";
const MAIL_PASS = "mock-pre-pass-5678";
const EMPTY_REPORT = { summary: [], timeline: [], facts: [], angles: [], toConfirm: [], uncertain: [] };
const rq = (id: string, stage: string, question: string, adopted = true) => ({ id, stage, question, basis: "", basisKind: "none", sources: [], adopted, origin: "ai" });

test("연결: 준비 탭 질문지 가져오기 → 출연자 정보 이메일로 안내 메일 보내기(시험 SMTP) → 노트 추가 질문을 질문지에 넣기 → 노트 카드 성과 기록", async ({ page, browser, request }) => {
  test.setTimeout(240_000);
  await resetMocks(request);
  const smtp = await startMockSmtp({ port: SMTP_PORT, host: "127.0.0.1", users: { [MAIL_OWNER]: MAIL_PASS } });
  try {
    const projectId = await createProjectViaApi(request, "연결 확인 인터뷰");
    // 출연자 정보(W5) — 이름·이메일
    expect((await request.post(`/api/projects/${projectId}/guest`, { data: { name: "김하늘" } })).ok()).toBeTruthy();
    expect((await request.patch(`/api/projects/${projectId}/guest`, { data: { email: "haneul@example.com" } })).ok()).toBeTruthy();
    // 준비 탭 질문지 — 채택 2 + 채택 안 함 1, 아직 승인 전
    const research = await request.put(`/api/projects/${projectId}/research`, {
      data: {
        baseVersion: 0,
        content: {
          report: EMPTY_REPORT,
          questions: [rq("rq_e2e1", "intro", "처음 가게 문을 연 날을 기억하세요?"), rq("rq_e2e2", "crisis", "가장 힘들었던 해는 언제였나요?"), rq("rq_e2e3", "present", "채택하지 않은 질문이에요", false)],
        },
      },
    });
    expect(research.ok()).toBeTruthy();
    // 메일 연결(시험 SMTP) — 연결 확인 메일 1통은 지운다
    expect((await request.post("/api/settings/mail", { data: { provider: "custom", host: "smtp.example.com", port: 587, secure: false, username: MAIL_OWNER, password: MAIL_PASS, fromName: "스튜디오1216" } })).ok()).toBeTruthy();
    await smtp.waitFor(1);
    smtp.reset();

    // ── 1. 질문지 가져오기: 채택한 질문만, 승인 전 안내 ──
    await page.goto(`/projects/${projectId}?tab=interview`);
    await page.getByTestId("interview-mode-pre").click();
    await expect(page.getByTestId("pre-admin")).toBeVisible();
    await expect(page.getByTestId("pre-questionnaire-note")).toHaveText("준비 탭 질문지가 아직 승인 전이에요");
    await expect(page.getByTestId("pre-questionnaire-import")).toContainText("2");
    await page.getByTestId("pre-questionnaire-import").click();
    await expect(page.getByText("질문 2개를 가져왔어요.")).toBeVisible();
    await expect(page.getByTestId("pre-item")).toHaveCount(2);
    expect(await page.getByTestId("pre-item-prompt").evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value))).toEqual(["처음 가게 문을 연 날을 기억하세요?", "가장 힘들었던 해는 언제였나요?"]);
    await page.getByTestId("pre-questionnaire-import").click();
    await expect(page.getByText("가져올 새 질문이 없어요.")).toBeVisible();
    await expect(page.getByTestId("pre-item")).toHaveCount(2);

    // ── 2. 출연자 정보로 미리 채움 → 링크 → 안내 메일 보내기 ──
    await expect(page.getByTestId("pre-respondent-name")).toHaveValue("김하늘");
    await expect(page.getByTestId("pre-respondent-email")).toHaveValue("haneul@example.com");
    await page.getByTestId("pre-review").click();
    await page.getByTestId("pre-make-link").click();
    const linkInput = page.getByTestId("pre-link");
    await expect(linkInput).toHaveValue(/\/i\/[A-Za-z0-9_-]+\?ch=hagojob$/);
    const url = await linkInput.inputValue();
    const token = /\/i\/([A-Za-z0-9_-]+)/.exec(url)![1]!;
    await expect(page.getByTestId("pre-stages").locator("li[data-done=true]")).toHaveCount(2);
    await expect(page.getByTestId("pre-mail-off")).toHaveCount(0);
    await page.getByTestId("pre-mail-send").click();
    const dialog = page.getByTestId("pre-mail-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("pre-mail-to")).toHaveValue("haneul@example.com");
    await expect(dialog.getByTestId("pre-mail-dialog-preview")).toContainText("[하고잡] 사전 인터뷰 링크를 보내드려요");
    await expect(dialog.getByTestId("pre-mail-dialog-preview")).toContainText(url);
    await expect(dialog).toContainText(`스튜디오1216 <${MAIL_OWNER}>`);
    await shot(page, "connect-mail-dialog-1440");
    await dialog.getByTestId("pre-mail-submit").click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("안내 메일을 보냈어요")).toBeVisible();
    await expect(page.getByTestId("pre-stages").locator("li[data-done=true]")).toHaveCount(3);
    const [mail] = await smtp.waitFor(1);
    expect(addressesOf(mail!.parsed.to)).toEqual(["haneul@example.com"]);
    expect(mail!.parsed.subject).toBe("[하고잡] 사전 인터뷰 링크를 보내드려요");
    expect(mail!.parsed.text).toContain(`사전 인터뷰 링크: ${url}`);
    expect(mail!.parsed.text).toContain("질문 2개 · 약");

    // ── 출연자(API): 시작·답 2개·보내기 ──
    const base = `/api/i/${token}/pre`;
    const joined = (await (await request.post(`${base}/join`, { data: { consent: true } })).json()) as { items: Array<{ key: string }> };
    const [k1, k2] = joined.items.map((i) => i.key);
    expect((await request.put(`${base}/answers`, { data: { key: k1, text: LONG, step: k2 } })).ok()).toBeTruthy();
    expect((await request.put(`${base}/answers`, { data: { key: k2, text: "첫 겨울이요. 손님이 하루 세 명이던 날이 많았어요. 그래도 매일 새벽에 빵을 구웠어요.", step: "confirm" } })).ok()).toBeTruthy();
    expect((await request.post(`${base}/submit`, { data: { email: "haneul@example.com" } })).ok()).toBeTruthy();
    await expect(page.getByTestId("pre-progress-line")).toContainText("답변 현황: 2/2 완료", { timeout: 20_000 });

    // 준비 탭 질문지를 승인해 둔다 → 넣으면 풀리는지 본다
    const rs = (await (await request.get(`/api/projects/${projectId}/research`)).json()) as { research: { version: number } };
    expect((await request.put(`/api/projects/${projectId}/research`, { data: { baseVersion: rs.research.version, approval: { questions: true } } })).ok()).toBeTruthy();

    // ── 3. 노트 → 추가 질문을 질문지에 넣기 ──
    await page.getByTestId("pre-note-generate").click();
    await expect(page.getByTestId("pre-note-content")).toBeVisible({ timeout: 30_000 });
    const firstQ = page.getByTestId("pre-note-questions").locator("li").first();
    await expect(firstQ).toBeVisible();
    const questionText = await firstQ.getByRole("textbox", { name: "추가 질문" }).inputValue();
    await firstQ.getByTestId("pre-note-to-questionnaire").click();
    await expect(page.getByText("준비 탭 질문지에 넣었어요")).toBeVisible();
    await expect(page.getByText("질문지가 바뀌어 승인이 풀렸어요. 준비 탭에서 다시 승인해 주세요.")).toBeVisible();
    await expect(firstQ.getByTestId("pre-note-in-questionnaire")).toHaveText("준비 탭 질문지에 있어요");
    const after = (await (await request.get(`/api/projects/${projectId}/research`)).json()) as {
      research: { approval: { questions: number | null }; content: { questions: Array<{ question: string; origin: string; basis: string }> } };
    };
    expect(after.research.approval.questions).toBeNull();
    expect(after.research.content.questions.at(-1)).toMatchObject({ question: questionText.replace(/\s+/g, " ").trim(), origin: "manual" });
    expect(after.research.content.questions.at(-1)!.basis).toMatch(/^사전 인터뷰:/);

    // ── 4. 노트 승인 → 승인 체크 아래 성과 기록 칸(W5) ──
    await page.getByTestId("pre-note-approve").click();
    await expect(page.getByTestId("pre-note-approved")).toBeVisible();
    const note = page.getByTestId("pre-note-card");
    await expect(note.getByTestId("work-minutes-pre_interview")).toContainText("사전 인터뷰 정리에 걸린 시간 (분)");
    await note.getByTestId("work-minutes-pre_interview-input").fill("35");
    await note.getByTestId("work-minutes-pre_interview-input").blur();
    await expect(note.getByTestId("work-minutes-pre_interview-state")).toHaveAttribute("data-state", "saved");
    const metrics = (await (await request.get(`/api/projects/${projectId}/metrics`)).json()) as { metrics: Record<string, { minutes: number } | null> };
    expect(metrics.metrics.pre_interview).toMatchObject({ minutes: 35 });
    await page.getByTestId("pre-admin").scrollIntoViewIfNeeded();
    if (SHOTS) await page.getByTestId("pre-admin").screenshot({ path: path.join(SHOTS, "connect-manager-1440.png") });

    // 정보 시트에는 사전 인터뷰 칸이 없다(자료조사·편집 칸은 그대로)
    await page.goto(`/projects/${projectId}?tab=overview`);
    const info = page.getByTestId("info-sheet");
    // 합친 배치: 자료조사 시간은 준비 탭 질문지 아래, 사전 인터뷰 정리 시간은 노트 카드 — 정보 시트에는 편집 작업 시간만
    await expect(info.getByTestId("work-minutes-research")).toHaveCount(0);
    await expect(info.getByTestId("work-minutes-edit")).toBeVisible();
    await expect(info.getByTestId("work-minutes-pre_interview")).toHaveCount(0);

    // 준비 탭 — 넣은 질문이 '직접 추가'로 끝에
    await page.goto(`/projects/${projectId}?tab=prep`);
    const last = page.getByTestId("research-question").last();
    await expect(last).toContainText("직접 추가");
    await expect(last.getByTestId("research-question-basis")).toContainText("사전 인터뷰:");

    // ── 390: 담당자 화면·메일 대화상자 넘침 없음 ──
    const mgr = await phone(browser);
    const p390 = await mgr.newPage();
    await p390.goto(`/projects/${projectId}?tab=interview`);
    await expect(p390.getByTestId("pre-admin")).toBeVisible();
    await expect(p390.getByTestId("pre-note-card").getByTestId("work-minutes-pre_interview-input")).toHaveValue("35");
    await noHorizontalOverflow(p390);
    if (SHOTS) await p390.getByTestId("pre-admin").screenshot({ path: path.join(SHOTS, "connect-manager-390.png") });
    await p390.getByTestId("pre-mail-send").click();
    await expect(p390.getByTestId("pre-mail-dialog")).toBeVisible();
    await settle(p390);
    await noHorizontalOverflow(p390);
    await shot(p390, "connect-mail-dialog-390");
    await mgr.close();
  } finally {
    await request.delete("/api/settings/mail");
    await smtp.close();
  }
});

test("나란히 비교 캡처: 화상 답변 시작 화면과 사전 인터뷰 시작 화면(390)", async ({ browser, request }) => {
  test.skip(!SHOTS, "E2E_SHOT_DIR 이 있을 때만");
  const projectId = await createProjectViaApi(request, "비교 캡처");
  const saved = await request.post(`/api/projects/${projectId}/interviews`, { data: { title: "화상 답변", intro: "", questions: [{ prompt: "오늘 무엇을 하셨나요?", limitSec: 60 }] } });
  const sessionId = ((await saved.json()) as { sessions: Array<{ id: string }> }).sessions[0]!.id;
  const inv = await request.post(`/api/projects/${projectId}/interviews/${sessionId}/invites`, { data: { days: 1, once: true } });
  const videoToken = ((await inv.json()) as { token: string }).token;
  const { token } = await preLink(request, "비교 캡처 사전", "hagojob", "김하늘");
  const ctx = await phone(browser);
  const p = await ctx.newPage();
  await p.goto(`/i/${videoToken}`);
  await expect(p.getByTestId("interview-join")).toBeVisible();
  const a = await p.screenshot();
  await p.goto(`/i/${token}`);
  await expect(p.getByTestId("pre-start")).toBeVisible();
  const b = await p.screenshot();
  const html = `<!doctype html><html><body style="margin:0;background:white;font:14px sans-serif">
    <div style="display:flex;gap:24px;padding:16px">
      <figure style="margin:0"><figcaption style="padding:0 0 8px">기존: 화상 답변 시작</figcaption><img src="data:image/png;base64,${a.toString("base64")}" width="390"></figure>
      <figure style="margin:0"><figcaption style="padding:0 0 8px">새 화면: 사전 인터뷰 시작</figcaption><img src="data:image/png;base64,${b.toString("base64")}" width="390"></figure>
    </div></body></html>`;
  const cmp = await browser.newPage({ viewport: { width: 852, height: 920 } });
  await cmp.setContent(html);
  await cmp.screenshot({ path: path.join(SHOTS!, "compare-start-390.png"), fullPage: true });
  await cmp.close();
  await ctx.close();
});
