import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { seed } from "./helpers";
import { startMockSmtp, type MockSmtp } from "../mocks/smtp";

/**
 * 출연 신청 → 출연 확정 → 준비 탭 맨 위 ① 출연자 정보 → 성과 기록 → 홈 진행 현황·성과 기록.
 * 출연자 정보를 고치는 칸은 준비 탭 한 곳이고, 인터뷰 정보 시트에는 요약 한 줄과 '준비 탭에서 보기'만 있다.
 * 자료조사 시간은 준비 탭 질문지 아래, 사전 인터뷰 정리·편집 시간은 정보 시트에 있다.
 * 확정 안내 메일 보내기(시험용 SMTP), 단계 자동 전환(화상 답변 마치기 → 원고·촬영, 검수 전체 묶음 → 완료),
 * 공개 신청 받기(/api/public/apply)의 CORS 거절과 390px 화면 넘침도 확인한다.
 */

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? 3462);
const OWNER = "owner@example.com";
const APP_PASSWORD = "mock-app-pass-1234";
let smtp: MockSmtp;

test.beforeAll(async ({ request }) => {
  smtp = await startMockSmtp({ port: SMTP_PORT, host: "127.0.0.1", users: { [OWNER]: APP_PASSWORD } });
  // 앞선 시험이 메일을 연결해 두었을 수 있다 — 연결 전 상태에서 시작한다
  await request.delete("/api/settings/mail");
});

test.afterAll(async ({ request }) => {
  await request.delete("/api/settings/mail");
  await smtp?.close();
});

type Progress = Record<"review" | "pre_interview" | "script_shoot" | "done", number>;

async function progress(request: APIRequestContext): Promise<Progress> {
  const s = (await (await request.get("/api/pre/summary")).json()).summary.progress as { review: number; preInterview: number; scriptShoot: number; done: number };
  return { review: s.review, pre_interview: s.preInterview, script_shoot: s.scriptShoot, done: s.done };
}

async function expectHomeProgress(page: Page, want: Progress) {
  await page.goto("/");
  for (const [id, n] of Object.entries(want)) {
    await expect(page.getByTestId(`progress-${id}`).locator("[data-value]")).toHaveAttribute("data-value", String(n));
  }
}

const CONSENT_TIME = /동의 기록: \d{4}\. \d{1,2}\. \d{1,2}\. (오전|오후) \d{1,2}:\d{2}:\d{2}/;

async function noHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

/** 준비 탭 맨 위 출연자 정보 카드 — 접혀 있으면 펼친다 */
async function openPrepGuest(page: Page, projectId?: string) {
  if (projectId) await page.goto(`/projects/${projectId}?tab=prep`);
  const card = page.getByTestId("prep-guest");
  await expect(card).toBeVisible();
  if ((await card.getAttribute("data-open")) !== "true") await card.getByTestId("prep-guest-toggle").click();
  await expect(card).toHaveAttribute("data-open", "true");
  await expect(card.getByTestId("guest-section")).toBeVisible();
  return card;
}

/** 인터뷰 정보 시트 — 출연자 정보는 요약 한 줄만(고치는 칸 없음) */
async function openInfoSheet(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=overview`);
  const sheet = page.getByTestId("info-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId("guest-summary")).toBeVisible();
  await expect(sheet.getByTestId("guest-section")).toHaveCount(0);
  return sheet;
}

test.describe.serial("출연 신청 흐름", () => {
  let projectId = "";

  test("공개 신청 → 신청함 → 출연 확정(채널) → 출연자 정보 → 고치고 새로고침 → 안내 메일 복사 → 성과 기록 → 홈 반영", async ({ page, request }) => {
    // 1) 공개 신청 화면 (?ch= 로 채널을 미리 고른다)
    await page.goto("/interview?ch=booktalk");
    await expect(page.getByTestId("pre-channel-line")).toContainText("북톡 출연 신청이에요");
    await page.getByTestId("pre-name").fill("김하늘");
    await page.getByTestId("pre-contact").fill("010-1234-5678");
    await page.getByTestId("pre-email").fill("sky@example.com");
    await page.getByTestId("pre-topic").fill("퇴사 후 동네 빵집을 연 3년");
    await page.getByTestId("pre-story").fill("회사를 그만두고 빵집을 열기까지의 이야기를 하고 싶어요.");
    await page.getByTestId("pre-more-toggle").click();
    await page.getByTestId("pre-links").fill("instagram.com/skybakery\nhttps://www.youtube.com/@skybakery");
    await expect(page.getByTestId("pre-submit")).toBeDisabled();
    await page.getByTestId("pre-consent-personal").click();
    await page.getByTestId("pre-consent-voice").click();
    await page.getByTestId("pre-submit").click();
    await expect(page.getByTestId("pre-interview-done")).toBeVisible();

    // 2) 신청함 — 출연 신청 1 · 출연 확정 0
    await page.goto("/intake");
    const pending = page.getByTestId("pending-group");
    await expect(pending.getByRole("heading", { name: /출연 신청/ })).toContainText("1");
    const row = pending.getByTestId("intake-row").filter({ hasText: "김하늘" });
    await expect(row).toHaveAttribute("data-status", "received");
    await row.getByTestId("intake-row-toggle").click();
    const detail = row.getByTestId("intake-detail");
    await expect(detail).toContainText("sky@example.com");
    await expect(detail).toContainText("010-1234-5678");
    await expect(detail).toContainText("https://instagram.com/skybakery");
    await expect(detail).toContainText("북톡");
    await expect(detail).toContainText("신청 화면");
    // 열어 본 새 신청은 '확인함'
    await expect(row).toHaveAttribute("data-status", "reviewed");

    // 3) 출연 확정 — 채널을 하고잡으로 바꿔 고른다
    await row.getByTestId("intake-confirm").click();
    const dialog = page.getByTestId("confirm-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("channel-option-booktalk")).toBeChecked();
    await dialog.getByTestId("channel-option-hagojob").check();
    await dialog.getByTestId("confirm-submit").click();
    const confirmed = dialog.getByTestId("confirmed-view");
    await expect(confirmed).toBeVisible();
    await expect(confirmed.getByTestId("mail-subject")).toHaveText("[하고잡] 출연 확정 안내드립니다");
    await expect(confirmed.getByTestId("mail-to")).toHaveText("sky@example.com");
    await expect(confirmed.getByTestId("mail-body")).toContainText("사전 인터뷰 링크");
    // 메일 연결 전: 보내기 대신 메일 보내기 화면과 같은 안내와 설정으로 가는 링크, 문구 복사는 된다
    await expect(confirmed.getByTestId("confirm-mail-not-connected")).toContainText("먼저 메일을 연결해 주세요");
    await expect(confirmed.getByTestId("confirm-mail-connect")).toHaveAttribute("href", "/settings?connect=mail");
    await expect(confirmed.getByTestId("send-mail")).toHaveCount(0);
    await expect(dialog.getByTestId("open-confirmed-project")).toBeVisible();
    await confirmed.getByTestId("copy-mail").click();
    await expect(page.getByText("안내 메일 문구를 복사했어요")).toBeVisible();
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip).toContain("제목: [하고잡] 출연 확정 안내드립니다");
    expect(clip).toContain("김하늘님");

    // 신청함 두 묶음이 바뀐다
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pending-group").getByRole("heading", { name: /출연 신청/ })).toContainText("0");
    const confirmedRow = page.getByTestId("confirmed-group").getByTestId("confirmed-row").filter({ hasText: "김하늘" });
    await expect(confirmedRow).toContainText("하고잡");
    await expect(confirmedRow.getByTestId("confirmed-stage")).toHaveText("사전 인터뷰");

    // 4) 프로젝트 준비 탭 맨 위 ① 출연자 정보 — 옮겨진 값과 동의 시각 (리포트 전이라 펼쳐져 있다)
    await confirmedRow.click();
    await page.waitForURL(/\/projects\/pj_[A-Za-z0-9]+\?tab=prep/);
    projectId = /\/projects\/(pj_[A-Za-z0-9]+)/.exec(page.url())![1]!;
    await expect(page.getByTestId("info-sheet")).toHaveCount(0);
    let sheet = page.getByTestId("prep-guest");
    await expect(sheet).toHaveAttribute("data-open", "true");
    await expect(sheet.getByTestId("guest-section")).toBeVisible();
    await expect(sheet.getByTestId("guest-name")).toHaveValue("김하늘");
    await expect(sheet.getByTestId("guest-contact")).toHaveValue("010-1234-5678");
    await expect(sheet.getByTestId("guest-email")).toHaveValue("sky@example.com");
    await expect(sheet.getByTestId("guest-topic")).toHaveValue("퇴사 후 동네 빵집을 연 3년");
    await expect(sheet.getByTestId("guest-links")).toHaveValue("https://instagram.com/skybakery\nhttps://www.youtube.com/@skybakery");
    await expect(sheet.getByText("연락처 (AI에 보내지 않음)")).toBeVisible();
    await expect(sheet.getByText("이메일 (원고 받을 주소, AI에 보내지 않음)")).toBeVisible();
    await expect(sheet.getByTestId("guest-consent-state")).toHaveText(/동의 완료/);
    await expect(sheet.getByTestId("guest-consent-time")).toHaveText(CONSENT_TIME);
    await expect(sheet.getByTestId("guest-consent-time")).toContainText("출연 신청서");

    // 5) 고치면 자동 저장 → 새로고침 뒤에도 남는다
    await sheet.getByTestId("guest-topic").fill("동네 빵집 3년, 그리고 다음 가게");
    await sheet.getByTestId("guest-links").fill("instagram.com/skybakery\nskybakery.kr");
    await sheet.getByTestId("guest-name").click();
    await expect(sheet.getByTestId("guest-save-state")).toHaveAttribute("data-state", "saved");
    await sheet.getByTestId("guest-stage-script_shoot").click();
    await expect(sheet.getByTestId("guest-stage-script_shoot")).toHaveAttribute("aria-checked", "true");
    await expect(sheet.getByTestId("guest-save-state")).toHaveAttribute("data-state", "saved");
    // 동의를 지우면 '동의 전'
    await sheet.getByTestId("guest-consent-recording").click();
    await expect(sheet.getByTestId("guest-consent-state")).toHaveText(/동의 전/);
    await sheet.getByTestId("guest-consent-recording").click();
    await expect(sheet.getByTestId("guest-consent-state")).toHaveText(/동의 완료/);
    await expect(sheet.getByTestId("guest-consent-time")).toContainText("담당자 기록");

    // 리서치 입력의 이름·주제·공개 링크는 출연자 정보를 그대로 쓰고, 연락처·이메일은 보이지 않는다
    const bound = page.getByTestId("research-guest-bound");
    await expect(bound.getByTestId("research-guest-name")).toHaveText("김하늘");
    await expect(bound.getByTestId("research-guest-topic")).toHaveText("동네 빵집 3년, 그리고 다음 가게");
    await expect(bound.getByTestId("research-guest-links")).toHaveText("2개 · instagram.com, skybakery.kr");
    await expect(page.getByTestId("research-panel")).not.toContainText("010-1234-5678");
    await expect(page.getByTestId("research-panel")).not.toContainText("sky@example.com");

    // 6) 성과 기록 — 자료조사 시간은 준비 탭 질문지 아래, 사전 인터뷰 정리 시간은 녹음 탭 사전 인터뷰 노트 카드(여기서는 API 로 적는다),
    //    정보 시트에는 편집 작업 시간만 남는다
    const research = page.getByTestId("research-work-minutes");
    await research.getByTestId("work-minutes-research-input").fill("300");
    await research.getByTestId("work-minutes-research-input").press("Tab");
    await expect(research.getByTestId("work-minutes-research-state")).toHaveAttribute("data-state", "saved");
    expect((await request.put(`/api/projects/${projectId}/metrics/pre_interview`, { data: { minutes: 30 } })).ok()).toBeTruthy();
    const info = await openInfoSheet(page, projectId);
    await expect(info.getByTestId("guest-summary-text")).toHaveText("김하늘 · 하고잡 · 원고·촬영");
    await expect(info.getByTestId("work-minutes-research")).toHaveCount(0);
    await expect(info.getByTestId("work-minutes-pre_interview")).toHaveCount(0);
    await expect(info.getByTestId("work-minutes-edit-input")).toBeVisible();
    // '준비 탭에서 보기' — 시트를 닫고 준비 탭의 출연자 정보로
    await info.getByTestId("guest-open-prep").click();
    await page.waitForURL(/tab=prep/);
    await expect(page.getByTestId("info-sheet")).toHaveCount(0);

    sheet = await openPrepGuest(page, projectId);
    await expect(sheet.getByTestId("guest-topic")).toHaveValue("동네 빵집 3년, 그리고 다음 가게");
    await expect(sheet.getByTestId("guest-links")).toHaveValue("https://instagram.com/skybakery\nhttps://skybakery.kr/");
    await expect(sheet.getByTestId("guest-stage-script_shoot")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("research-work-minutes").getByTestId("work-minutes-research-input")).toHaveValue("300");
    const api = (await (await request.get(`/api/projects/${projectId}/guest`)).json()).guest;
    expect(api).toMatchObject({ topic: "동네 빵집 3년, 그리고 다음 가게", stage: "script_shoot", channelId: "ch_seedhagojob" });

    // 7) 홈 — 진행 현황과 성과 기록
    await page.goto("/");
    await expect(page.getByTestId("progress-script_shoot").locator("[data-value]")).toHaveAttribute("data-value", "1");
    await expect(page.getByTestId("progress-review").locator("[data-value]")).toHaveAttribute("data-value", "0");
    await expect(page.getByTestId("metric-research-value")).toHaveText("평균 300분 · 75% 단축");
    await expect(page.getByTestId("metric-pre_interview-value")).toHaveText("평균 30분 · 67% 단축");
    await expect(page.getByTestId("metrics-note")).toContainText("인터뷰 1건");
    await expect(page.getByTestId("metrics-note")).toContainText("자료조사 1,200분, 사전 인터뷰 정리 90분");

    // 8) 설정에서 기준을 바꾸면 % 단축이 따라 바뀐다
    await page.goto("/settings");
    const baseline = page.getByTestId("baseline-research");
    await expect(baseline).toHaveValue("1200");
    await baseline.fill("600");
    await baseline.press("Enter");
    await expect(page.getByText("기준을 저장했어요")).toBeVisible();
    await page.goto("/");
    await expect(page.getByTestId("metric-research-value")).toHaveText("평균 300분 · 50% 단축");
    await page.goto("/settings");
    await page.getByTestId("baseline-research").fill("1200");
    await page.getByTestId("baseline-research").press("Enter");
    await expect(page.getByText("기준을 저장했어요")).toBeVisible();
  });

  test("출연 신청 등록 · 보류와 되돌리기 · 확정 출연자 바로 추가 · 설정의 채널", async ({ page, request }) => {
    await page.goto("/intake");
    await page.getByTestId("open-manual").click();
    const manual = page.getByTestId("manual-dialog");
    await manual.getByTestId("manual-name").fill("박전화");
    await manual.getByTestId("manual-email").fill("park@example.com");
    await manual.getByTestId("manual-topic").fill("동네 서점 10년");
    await manual.getByTestId("manual-story").fill("전화로 받은 신청이에요. 서점 이야기를 하고 싶어요.");
    await expect(manual.getByTestId("manual-submit")).toBeDisabled();
    await manual.getByTestId("manual-consent-personal").click();
    await manual.getByTestId("manual-consent-recording").click();
    await manual.getByTestId("manual-submit").click();
    await expect(page.getByText("출연 신청을 등록했어요")).toBeVisible();
    const row = page.getByTestId("intake-row").filter({ hasText: "박전화" });
    await row.getByTestId("intake-row-toggle").click();
    await expect(row.getByTestId("intake-detail")).toContainText("담당자 등록");
    await row.getByTestId("intake-decline").click();
    await expect(page.getByTestId("pending-group").getByTestId("intake-row").filter({ hasText: "박전화" })).toHaveCount(0);
    await page.getByTestId("toggle-declined").click();
    const declined = page.getByTestId("intake-row").filter({ hasText: "박전화" });
    await expect(declined).toHaveAttribute("data-status", "declined");
    // 보류한 신청은 펼친 채로 보류 목록에 옮겨진다
    await expect(declined.getByTestId("intake-row-toggle")).toHaveAttribute("aria-expanded", "true");
    await declined.getByTestId("intake-undecline").click();
    await expect(page.getByTestId("pending-group").locator('[data-testid="intake-row"][data-status="received"]').filter({ hasText: "박전화" })).toHaveCount(1);

    // 확정 출연자 바로 추가
    await page.getByTestId("open-direct").click();
    const direct = page.getByTestId("direct-dialog");
    await direct.getByTestId("channel-option-woorijip").check();
    await direct.getByTestId("direct-name").fill("최바로");
    await direct.getByTestId("direct-topic").fill("오래된 집 고치기");
    await direct.getByTestId("direct-submit").click();
    await expect(direct.getByTestId("confirmed-view")).toBeVisible();
    await expect(direct.getByTestId("mail-subject")).toHaveText("[우리집인테리어] 출연 확정 안내드립니다");
    await direct.getByTestId("open-confirmed-project").click();
    await page.waitForURL(/\/projects\/pj_[A-Za-z0-9]+\?tab=prep/);
    const sheet = await openPrepGuest(page);
    await expect(sheet.getByTestId("guest-name")).toHaveValue("최바로");
    await expect(sheet.getByTestId("guest-consent-state")).toHaveText(/동의 전/);

    // 설정 — 채널 문의 메일 고치기·순서
    await page.goto("/settings");
    const mail = page.getByTestId("channel-email-booktalk");
    await mail.fill("booktalk@example.com");
    await mail.press("Enter");
    await expect(page.getByText("채널을 저장했어요")).toBeVisible();
    await page.getByTestId("channel-up-booktalk").click();
    await expect(page.getByTestId("channel-list").locator("li").first()).toHaveAttribute("data-testid", "channel-row-booktalk");
    const channels = (await (await request.get("/api/channels")).json()).channels as Array<{ slug: string; email: string }>;
    expect(channels[0]).toMatchObject({ slug: "booktalk", email: "booktalk@example.com" });
    await page.getByTestId("channel-up-hagojob").click();
    await expect(page.getByTestId("channel-list").locator("li").first()).toHaveAttribute("data-testid", "channel-row-hagojob");
    // 뒤 시험(사전 인터뷰 링크의 채널)이 같은 DB 를 쓰므로 처음 값으로 되돌린다
    expect((await request.patch("/api/channels/ch_seedbooktalk", { data: { email: "" } })).ok()).toBe(true);
  });

  test("공개 신청 받기 — 허용 출처만 CORS, 다른 출처는 거절", async ({ request }) => {
    const body = {
      name: "출처 시험",
      phone: "010-2222-3333",
      email: "origin@example.com",
      topic: "출처 시험 신청",
      story: "다른 곳에 있는 출연 안내 페이지에서 보낸 신청이에요.",
      links: ["https://example.com"],
      channel: "hagojob",
      consentPrivacy: true,
      consentRecording: true,
      website: "",
    };
    const preflight = await request.fetch("/api/public/apply", { method: "OPTIONS", headers: { origin: "https://studio1216.kr", "access-control-request-method": "POST" } });
    expect(preflight.status()).toBe(204);
    expect(preflight.headers()["access-control-allow-origin"]).toBe("https://studio1216.kr");
    const ok = await request.post("/api/public/apply", { data: body, headers: { origin: "https://studio1216.kr" } });
    expect(ok.status()).toBe(201);
    expect(await ok.json()).toEqual({ ok: true });
    expect(ok.headers()["access-control-allow-origin"]).toBe("https://studio1216.kr");

    const badPre = await request.fetch("/api/public/apply", { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "POST" } });
    expect(badPre.status()).toBe(403);
    expect(badPre.headers()["access-control-allow-origin"]).toBeUndefined();
    const bad = await request.post("/api/public/apply", { data: { ...body, topic: "거절될 신청" }, headers: { origin: "https://evil.example" } });
    expect(bad.status()).toBe(403);
    expect(bad.headers()["access-control-allow-origin"]).toBeUndefined();

    const list = (await (await request.get("/api/pre")).json()).requests as Array<{ topic: string; source: string; channelId: string | null }>;
    expect(list.find((r) => r.topic === "출처 시험 신청")).toMatchObject({ source: "apply", channelId: "ch_seedhagojob" });
    expect(list.find((r) => r.topic === "거절될 신청")).toBeUndefined();
  });

  test("메일 연결 뒤 확정 안내 메일 보내기 · 단계 자동 전환(화상 답변 마치기 → 원고·촬영, 검수 전체 묶음 → 완료) · 홈 진행 현황", async ({ page, request }) => {
    test.setTimeout(120_000);
    const connect = await request.post("/api/settings/mail", {
      data: { provider: "custom", host: "smtp.example.com", port: 587, secure: false, username: OWNER, password: APP_PASSWORD, fromName: "스튜디오1216" },
    });
    expect(connect.ok(), await connect.text()).toBeTruthy();
    await smtp.waitFor(1);
    smtp.reset();

    // 확정 출연자 바로 추가 — 연결돼 있으니 확정 화면에서 바로 보낼 수 있다(이 화면의 주요 버튼)
    await page.goto("/intake");
    await page.getByTestId("open-direct").click();
    const direct = page.getByTestId("direct-dialog");
    await direct.getByTestId("channel-option-woorijip").check();
    await direct.getByTestId("direct-name").fill("윤바로");
    await direct.getByTestId("direct-email").fill("yoon@example.com");
    await direct.getByTestId("direct-topic").fill("오래된 아파트 고치기");
    await direct.getByTestId("direct-submit").click();
    const view = direct.getByTestId("confirmed-view");
    await expect(view.getByTestId("mail-from")).toHaveText(`스튜디오1216 <${OWNER}>`);
    await expect(view.getByTestId("confirm-mail-not-connected")).toHaveCount(0);
    await expect(view.getByTestId("send-mail")).toHaveText(/메일로 보내기/);
    await view.getByTestId("open-confirmed-project").click();
    await page.waitForURL(/\/projects\/pj_[A-Za-z0-9]+\?tab=prep/);
    const pid = /\/projects\/(pj_[A-Za-z0-9]+)/.exec(page.url())![1]!;

    // 준비 탭 › 출연자 정보 › 안내 메일 → 보내기 → 시험용 SMTP 가 받는다
    const sheet = await openPrepGuest(page);
    await sheet.getByTestId("guest-open-mail").click();
    const mailDialog = page.getByTestId("guest-mail-dialog");
    await expect(mailDialog.getByTestId("mail-to")).toHaveText("yoon@example.com");
    await mailDialog.getByTestId("send-mail").click();
    await expect(page.getByText("확정 안내 메일을 보냈어요")).toBeVisible();
    const [mail] = await smtp.waitFor(1);
    expect(mail!.envelope.to).toEqual(["yoon@example.com"]);
    expect(mail!.parsed.subject).toBe("[우리집인테리어] 출연 확정 안내드립니다");
    expect(mail!.parsed.text).toContain("윤바로님, 안녕하세요. 우리집인테리어 인터뷰 팀이에요.");
    await expect(mailDialog.getByTestId("confirm-mail-sent")).toContainText("y***@example.com");
    await expect(mailDialog.getByTestId("send-mail")).toHaveText(/다시 보내기/);
    // 보낸 기록은 활동 기록에서 읽으므로 새로고침 뒤에도 보인다
    await page.reload();
    await (await openPrepGuest(page)).getByTestId("guest-open-mail").click();
    await expect(page.getByTestId("guest-mail-dialog").getByTestId("confirm-mail-sent")).toContainText(/보냈어요 · .* · y\*\*\*@example\.com/);
    await page.keyboard.press("Escape");

    // 단계 자동 전환 ① 화상 답변(사전 인터뷰)을 마치면 원고·촬영
    const before = await progress(request);
    const saved = await request.post(`/api/projects/${pid}/interviews`, { data: { title: "사전 인터뷰", intro: "", questions: [{ prompt: "가게를 연 계기는요?", limitSec: 30 }] } });
    expect(saved.ok()).toBeTruthy();
    const sessionId = (await saved.json()).sessions[0].id as string;
    const invite = await request.post(`/api/projects/${pid}/interviews/${sessionId}/invites`, { data: { days: 1, once: true } });
    const token = (await invite.json()).token as string;
    const joined = await request.post(`/api/i/${token}/join`, { data: { name: "윤바로", consent: true } });
    expect(joined.status()).toBe(201);
    const runId = (await joined.json()).runId as string;
    expect((await request.post(`/api/i/${token}/runs/${runId}/finish`)).ok()).toBeTruthy();
    const afterRun = { ...before, pre_interview: before.pre_interview - 1, script_shoot: before.script_shoot + 1 };
    await expectHomeProgress(page, afterRun);
    const sheet2 = await openPrepGuest(page, pid);
    await expect(sheet2.getByTestId("guest-stage-script_shoot")).toHaveAttribute("aria-checked", "true");

    // 단계 자동 전환 ② 검수에서 승인한 결과로 전체 묶음을 저장하면 완료
    const s = await seed(request, {
      title: "검수 묶음 출연자",
      segments: [
        { startMs: 0, endMs: 4000, speaker: "인터뷰어", text: "가게를 연 계기는요?" },
        { startMs: 4000, endMs: 9000, speaker: "윤바로", text: "오래된 집을 고치다가 이웃들이 물어 와서 시작했어요." },
      ],
      draft: { summary: { headline: "집 고치기", overview: "오래된 아파트를 고친 이야기.", keyPoints: [], topics: ["인테리어"] }, keyQuotes: [], questionnaire: [] },
    });
    expect((await request.post(`/api/projects/${s.project.id}/guest`, { data: { name: "검수 출연자" } })).status()).toBe(201);
    const mid = await progress(request);
    const draft = (await (await request.get(`/api/projects/${s.project.id}/drafts`)).json()).draft as { id: string; version: number };
    const approve = await request.patch(`/api/drafts/${draft.id}`, { data: { baseVersion: draft.version, review: { summary: { reviewed: true } } } });
    expect(approve.ok(), await approve.text()).toBeTruthy();
    const zip = await request.post(`/api/projects/${s.project.id}/review/zip`);
    expect(zip.status(), await zip.text()).toBe(201);
    await expectHomeProgress(page, { ...mid, pre_interview: mid.pre_interview - 1, done: mid.done + 1 });
    const done = await openPrepGuest(page, s.project.id);
    await expect(done.getByTestId("guest-stage-done")).toHaveAttribute("aria-checked", "true");
  });

  test("390px — 신청 화면·신청함·확정 대화상자·준비 탭 출연자 정보·정보 시트 요약·홈·설정에 가로 넘침이 없다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/interview");
    await page.getByTestId("pre-more-toggle").click();
    await noHorizontalOverflow(page);
    await page.goto("/intake");
    await expect(page.getByTestId("pending-group")).toBeVisible();
    await page.getByTestId("intake-row").first().getByTestId("intake-row-toggle").click();
    await noHorizontalOverflow(page);
    await page.getByTestId("intake-confirm").first().click();
    await expect(page.getByTestId("confirm-dialog")).toBeVisible();
    await noHorizontalOverflow(page);
    await page.keyboard.press("Escape");
    const card = await openPrepGuest(page, projectId);
    await noHorizontalOverflow(page);
    expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await expect(page.getByTestId("research-work-minutes")).toBeVisible();
    await noHorizontalOverflow(page);
    const info = await openInfoSheet(page, projectId);
    await noHorizontalOverflow(page);
    expect(await info.getByTestId("guest-panel").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await page.goto("/");
    await expect(page.getByTestId("guest-metrics")).toBeVisible();
    await noHorizontalOverflow(page);
    await page.goto("/settings");
    await expect(page.getByTestId("channel-list")).toBeVisible();
    await noHorizontalOverflow(page);
  });
});
