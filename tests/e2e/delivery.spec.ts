import fs from "node:fs/promises";
import path from "node:path";
import { test, expect, type Download, type Locator, type Page } from "@playwright/test";
import { seed, SAMPLE_SEGMENTS } from "./helpers";
import { addressesOf, startMockSmtp, type MockSmtp } from "../mocks/smtp";

/**
 * 결과 전달 — 메일 연결·메일 보내기·공유 링크·묶어 받기(ZIP)
 * 검수 기준: 설정에서 메일을 연결해 시험 메일을 받고, 내보낸 파일을 메일·로그인 없는 링크·ZIP 으로 전달한다.
 *
 * 메일은 시험용 SMTP(tests/mocks/smtp.ts)로만 간다 — playwright.config.ts 가 앱에 STUDIO_MAIL_TEST_SMTP 를 넘긴다.
 * 화면 캡처: E2E_CAPTURE_DIR=<폴더> 를 주면 1440·390 캡처를 그 폴더에 남긴다(검수 기록용, 저장소에 넣지 않음).
 */

test.use({ launchOptions: { env: { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8" } } });

const SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? 3462);
const OWNER = "owner@example.com";
const APP_PASSWORD = "mock-app-pass-1234";
const WRONG_PASSWORD = "wrong-pass-9876";
const TITLE = "W3 전달 검수";
const CAPTURE_DIR = process.env.E2E_CAPTURE_DIR ? path.resolve(process.env.E2E_CAPTURE_DIR) : null;

let smtp: MockSmtp;

test.beforeAll(async () => {
  smtp = await startMockSmtp({ port: SMTP_PORT, host: "127.0.0.1", users: { [OWNER]: APP_PASSWORD } });
});

test.afterAll(async () => {
  await smtp?.close();
});

async function capture(target: Page | Locator, name: string) {
  if (!CAPTURE_DIR) return;
  await fs.mkdir(CAPTURE_DIR, { recursive: true });
  // 토스트·커서 깜빡임이 사라질 틈
  await (("page" in target ? target.page() : target) as Page).waitForTimeout(250);
  await target.screenshot({ path: path.join(CAPTURE_DIR, `${name}.png`), animations: "disabled" });
}

const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** 영역 안에서 화면 밖으로 삐져나온 요소(잘라 내는 부모가 없는 것)와 36px 보다 작은 버튼(기존 대화상자 닫기 버튼 제외) */
async function layoutProblems(scope: Locator) {
  return scope.evaluate((root) => {
    const vw = document.documentElement.clientWidth;
    const clipped = (el: HTMLElement) => {
      for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
        if (/(hidden|auto|scroll|clip)/.test(getComputedStyle(a).overflowX)) return true;
      }
      return false;
    };
    const wide = [...root.querySelectorAll<HTMLElement>("*")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.right > vw + 0.5 || r.left < -0.5) && !clipped(el);
      })
      .map((el) => `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ""} .${String(el.className).slice(0, 60)} → ${Math.round(el.getBoundingClientRect().right)}`)
      .slice(0, 8);
    const small = [...root.querySelectorAll<HTMLElement>("button, a[href]")]
      .filter((el) => el.getAttribute("aria-label") !== "닫기" && el.offsetParent !== null && !el.closest("[data-sonner-toaster]"))
      // 체크박스는 감싼 label 전체가 누르는 영역
      .map((el) => ({ name: (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30), h: (el.closest("label") ?? el).getBoundingClientRect().height }))
      .filter((b) => b.h < 35.5);
    return { wide, small };
  });
}

async function expectMobileLayout(page: Page, scope: Locator) {
  // 대화상자가 열릴 때의 짧은 확대 애니메이션(scale 0.98→1) 도중에 재면 버튼이 35.49px 로 잡힌다 — 끝이 있는 애니메이션이 끝난 뒤에 잰다
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime)))
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const { wide, small } = await layoutProblems(scope);
  expect(wide, "화면 밖으로 넘친 요소").toEqual([]);
  expect(small, "36px 보다 작은 버튼").toEqual([]);
  expect(await overflowX(page), "페이지 가로 넘침(px)").toBeLessThanOrEqual(0);
}

async function readDownload(d: Download): Promise<Buffer> {
  return fs.readFile(await d.path());
}

function yymmddSeoul(now = Date.now()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "2-digit", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}${get("month")}${get("day")}`;
}

/** ZIP 중앙 디렉터리의 이름·UTF-8 표시(0x800) */
function zipEntries(buf: Buffer): Array<{ name: string; utf8: boolean }> {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("not a zip");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out: Array<{ name: string; utf8: boolean }> = [];
  for (let i = 0; i < count; i++) {
    const flags = buf.readUInt16LE(p + 8);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    out.push({ name: buf.subarray(p + 46, p + 46 + nameLen).toString("utf8"), utf8: (flags & 0x800) === 0x800 });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function openArchive(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=archive`);
  await expect(page.getByTestId("export-presets")).toBeVisible();
}

async function presetDownload(page: Page, name: "전사문 TXT" | "자막 SRT"): Promise<Download> {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: `${name} 내려받기` }).click();
  return download;
}

const item = (page: Page, format: string) => page.locator(`[data-testid="archive-item"][data-format="${format}"]`);

async function rowAction(page: Page, format: string, action: "archive-item-mail" | "archive-item-share") {
  await item(page, format).getByTestId("archive-item-more").click();
  await page.getByTestId(action).click();
}

async function connectViaApi(page: Page) {
  const res = await page.request.post("/api/settings/mail", {
    data: { provider: "custom", host: "smtp.example.com", port: 587, secure: false, username: OWNER, password: APP_PASSWORD, fromName: "스튜디오1216" },
  });
  expect(res.ok(), await res.text()).toBeTruthy();
}

test.describe.serial("결과 전달 (메일·공유 링크·ZIP)", () => {
  test("설정: 메일 연결 안내 주소로 대화상자가 바로 열리고, 직접 입력 3단계 → 시험 메일 성공 뒤에만 저장된다", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    smtp.reset();
    await page.goto("/settings");
    const group = page.getByTestId("mail-settings");
    await expect(group).toBeVisible();
    await expect(group.getByTestId("mail-state")).toHaveText(/연결 필요/);
    await capture(group, "w3-1440-settings-mail-before");

    // 연결 안내 복사 — 설정의 메일 연결이 바로 열리는 주소가 들어 있다
    await group.getByRole("button", { name: "연결 안내 복사" }).click();
    await expect(page.getByText("연결 안내를 복사했어요.")).toBeVisible();
    const guide = await page.evaluate(() => navigator.clipboard.readText());
    expect(guide).toContain("/settings?connect=mail");
    const deepLink = /(https?:\/\/\S+\/settings\?connect=mail)/.exec(guide)![1]!;

    await page.goto(deepLink);
    const dialog = page.getByTestId("mail-connect-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("mail-step-provider")).toBeVisible();
    await expect(dialog.locator("[data-provider]")).toHaveCount(4);
    await capture(page, "w3-1440-connect-step1-provider");

    await dialog.locator('[data-provider="custom"]').click();
    await expect(dialog.getByTestId("mail-step-guide")).toBeVisible();
    await capture(page, "w3-1440-connect-step2-guide");
    await dialog.getByRole("button", { name: "준비했어요" }).click();
    const form = dialog.getByTestId("mail-step-form");
    await expect(form).toBeVisible();
    await form.getByLabel("보내는 메일 서버").fill("smtp.example.com");
    await expect(form.getByLabel("포트")).toHaveValue("587");
    await form.getByLabel("메일 주소").fill(OWNER);

    // 틀린 비밀번호: 사유 안내, 저장 안 함, 화면 어디에도 비밀번호가 나오지 않는다
    await form.locator('input[autocomplete="new-password"]').fill(WRONG_PASSWORD);
    await form.getByRole("button", { name: "연결하고 시험 메일 보내기" }).click();
    await expect(form.getByText("연결하지 못했어요")).toBeVisible();
    await expect(form).toContainText("앱 비밀번호와 SMTP 사용 설정을 확인해 주세요");
    expect(await page.locator("body").innerText()).not.toContain(WRONG_PASSWORD);
    expect(smtp.messages).toHaveLength(0);
    const before = await (await page.request.get("/api/settings/mail")).json();
    expect(before.mail.configured).toBe(false);

    await form.locator('input[autocomplete="new-password"]').fill(APP_PASSWORD);
    await capture(page, "w3-1440-connect-step3-form");
    await form.getByRole("button", { name: "연결하고 시험 메일 보내기" }).click();
    await expect(dialog.getByTestId("mail-connect-done")).toBeVisible();
    await capture(page, "w3-1440-connect-done");

    const [testMail] = await smtp.waitFor(1);
    expect(testMail!.authUser).toBe(OWNER);
    expect(testMail!.envelope.to).toEqual([OWNER]);
    expect(testMail!.parsed.subject).toBe("스튜디오1216 메일 연결이 끝났어요");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(group.getByTestId("mail-state")).toHaveText(/연결됨/);
    await expect(group.getByTestId("mail-status-address")).toHaveText(OWNER);
    await capture(group, "w3-1440-settings-mail-connected");

    // 상태 API·화면에 앱 비밀번호가 없다
    const statusText = await (await page.request.get("/api/settings/mail")).text();
    expect(statusText).not.toContain(APP_PASSWORD);
    expect(await page.locator("body").innerText()).not.toContain(APP_PASSWORD);

    // 시험 메일 다시 보내기
    await group.getByRole("button", { name: "시험 메일 보내기" }).click();
    await expect(page.getByText("시험 메일을 보냈어요.")).toBeVisible();
    await smtp.waitFor(2);
  });

  test("내보내기: 파일을 메일로 보내고(첨부·참조), 공유 링크를 로그인 없는 새 창에서 같은 바이트로 받고, 끊으면 열리지 않고, 고른 파일을 ZIP 으로 받는다", async ({ page, context, browser }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    smtp.reset();
    const s = await seed(page.request, { title: TITLE, segments: SAMPLE_SEGMENTS });
    await openArchive(page, s.project.id);
    const txt = await presetDownload(page, "전사문 TXT");
    const txtBytes = await readDownload(txt);
    await expect(item(page, "txt")).toHaveCount(1);
    const srt = await presetDownload(page, "자막 SRT");
    const srtBytes = await readDownload(srt);
    await expect(item(page, "srt")).toHaveCount(1);

    // 1) 메일 보내기 — 받는 사람·참조 칩, 첨부 1개
    await rowAction(page, "txt", "archive-item-mail");
    const send = page.getByTestId("mail-send-dialog");
    await expect(send).toBeVisible();
    await expect(send).toContainText(OWNER);
    const to = send.getByLabel("받는 사람");
    await to.fill("client@example.com");
    await to.press("Enter");
    await expect(send.getByTestId("mail-to").getByTestId("mail-chip")).toHaveText(["client@example.com"]);
    await expect(send).toBeVisible(); // 엔터로는 보내지 않는다
    await send.getByRole("button", { name: "참조 넣기" }).click();
    const cc = send.getByLabel("참조");
    await cc.fill("team@example.com, ");
    await expect(send.getByTestId("mail-cc").getByTestId("mail-chip")).toHaveText(["team@example.com"]);
    await expect(send.getByLabel("제목")).toHaveValue(`[스튜디오1216] ${TITLE} 결과 파일`);
    await expect(send.getByTestId("mail-attachments")).toContainText(txt.suggestedFilename());
    await capture(page, "w3-1440-mail-send-dialog");
    await send.getByTestId("mail-send-submit").click();
    await expect(page.getByText("메일을 보냈어요.")).toBeVisible();
    await expect(send).toBeHidden();

    const [mail] = await smtp.waitFor(1);
    expect(mail!.envelope.to.sort()).toEqual(["client@example.com", "team@example.com"]);
    expect(addressesOf(mail!.parsed.to)).toEqual(["client@example.com"]);
    expect(addressesOf(mail!.parsed.cc)).toEqual(["team@example.com"]);
    expect(mail!.parsed.attachments).toHaveLength(1);
    expect(mail!.parsed.attachments[0]!.filename).toBe(txt.suggestedFilename());
    expect(Buffer.from(mail!.parsed.attachments[0]!.content).equals(txtBytes)).toBe(true);
    expect(mail!.parsed.text).toContain("첨부한 파일 1개");

    // 다음에 열면 최근 보낸 주소를 고를 수 있다
    await rowAction(page, "srt", "archive-item-mail");
    await expect(send.getByTestId("mail-recent")).toContainText("client@example.com");
    await send.getByRole("button", { name: "취소" }).click();

    // 2) 공유 링크 복사 — 메뉴에서 고르면 7일 링크를 만들어 바로 복사
    await rowAction(page, "txt", "archive-item-share");
    const share = page.getByTestId("share-dialog");
    await expect(share).toBeVisible();
    const urlInput = share.getByTestId("share-url");
    await expect(urlInput).toHaveValue(/\/s\/[A-Za-z0-9_-]{43}$/);
    const shareUrl = await urlInput.inputValue();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(shareUrl);
    await expect(share.getByTestId("share-link")).toHaveCount(1);
    await capture(page, "w3-1440-share-dialog");

    // 로그인 정보가 없는 새 창(새 컨텍스트)에서 받기
    const guest = await browser.newContext({ locale: "ko-KR", timezoneId: "Asia/Seoul", viewport: { width: 1440, height: 960 } });
    const gp = await guest.newPage();
    const pageRes = await gp.goto(shareUrl);
    expect(pageRes!.headers()["x-robots-tag"]).toContain("noindex");
    await expect(gp.getByTestId("share-file-name")).toHaveText(txt.suggestedFilename());
    await expect(gp.getByTestId("share-expires")).toContainText("까지 받을 수 있어요.");
    await capture(gp, "w3-1440-public-share");
    const guestDl = gp.waitForEvent("download");
    await gp.getByTestId("share-download").click();
    const got = await guestDl;
    expect(got.suggestedFilename()).toBe(txt.suggestedFilename());
    expect((await readDownload(got)).equals(txtBytes)).toBe(true);

    // 내려받은 횟수가 목록에 보인다
    await share.getByRole("button", { name: "닫기" }).first().click();
    await rowAction(page, "txt", "archive-item-share");
    await expect(share.getByTestId("share-link")).toContainText("내려받기 1번");

    // 끊기 → 같은 주소는 '만료됐거나 끊겼어요', API 는 404
    await share.getByTestId("share-revoke").click();
    await expect(page.getByText("링크를 끊었어요.")).toBeVisible();
    await expect(share.getByTestId("share-empty")).toBeVisible();
    await gp.reload();
    await expect(gp.getByTestId("share-gone")).toBeVisible();
    await capture(gp, "w3-1440-public-share-gone");
    const token = shareUrl.split("/s/")[1]!;
    const api = await gp.request.get(`${new URL(shareUrl).origin}/api/s/${token}`);
    expect(api.status()).toBe(404);
    await guest.close();
    await share.getByRole("button", { name: "닫기" }).first().click();

    // 3) 여러 개 고르기 → 링크로 메일 보내기(2개) → 메일 속 링크를 새 창에서 받기
    smtp.reset();
    await page.getByTestId("archive-select").click();
    await item(page, "txt").getByTestId("archive-item-check").click();
    await item(page, "srt").getByTestId("archive-item-check").click();
    await expect(page.getByTestId("archive-selection-bar")).toContainText("2개 골랐어요");
    await page.getByTestId("archive-selection-mail").click();
    await expect(send).toBeVisible();
    await send.getByRole("button", { name: "받는 사람에 client@example.com 넣기" }).click();
    await send.getByRole("switch").click();
    await expect(send.getByTestId("mail-attachments")).toContainText("링크로 보낼 파일 2개");
    await send.getByTestId("mail-send-submit").click();
    await expect(page.getByText("메일을 보냈어요.")).toBeVisible();
    const [linkMail] = await smtp.waitFor(1);
    expect(linkMail!.parsed.attachments).toHaveLength(0);
    const links = [...(linkMail!.parsed.text ?? "").matchAll(/https?:\/\/\S+\/s\/[A-Za-z0-9_-]{43}/g)].map((m) => m[0]);
    expect(links).toHaveLength(2);
    const guest2 = await browser.newContext();
    const res = await guest2.request.get(links[1]!.replace("/s/", "/api/s/"));
    expect(res.status()).toBe(200);
    const linkedBytes = Buffer.from(await res.body());
    expect(linkedBytes.equals(srtBytes) || linkedBytes.equals(txtBytes)).toBe(true);
    await guest2.close();

    // 보내고 나면 고르기가 끝난다
    await expect(page.getByTestId("archive-selection-bar")).toBeHidden();

    // 4) 묶어 받기(ZIP) — 고른 파일 2개, 이름 '인터뷰이름_결과물_YYMMDD.zip', 한글 이름 UTF-8 표시
    await page.getByTestId("archive-select").click();
    await page.getByTestId("archive-selection-bar").getByRole("button", { name: "모두 고르기" }).click();
    await expect(page.getByTestId("archive-selection-bar")).toContainText("2개 골랐어요");
    await capture(page, "w3-1440-archive-selection");
    const zipDl = page.waitForEvent("download");
    await page.getByTestId("archive-selection-zip").click();
    const zip = await zipDl;
    expect(zip.suggestedFilename()).toBe(`${TITLE}_결과물_${yymmddSeoul()}.zip`);
    const entries = zipEntries(await readDownload(zip));
    expect(entries.map((e) => e.name).sort()).toEqual([srt.suggestedFilename(), txt.suggestedFilename()].sort());
    expect(entries.every((e) => e.utf8)).toBe(true);
    await expect(page.getByText("파일을 묶어 받았어요.")).toBeVisible();
  });

  test.describe("휴대폰 390px", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("설정·연결 대화상자·메일 보내기·공유 링크·공개 받기 화면이 가로로 넘치지 않고 버튼이 36px 이상이다", async ({ page, browser }) => {
      await connectViaApi(page);
      await page.goto("/settings");
      const group = page.getByTestId("mail-settings");
      await expect(group.getByTestId("mail-state")).toHaveText(/연결됨/);
      await group.scrollIntoViewIfNeeded();
      await expectMobileLayout(page, group);
      await capture(group, "w3-390-settings-mail");

      await page.goto("/settings?connect=mail");
      const dialog = page.getByTestId("mail-connect-dialog");
      await expect(dialog.getByTestId("mail-step-provider")).toBeVisible();
      await expectMobileLayout(page, dialog);
      await capture(page, "w3-390-connect-step1-provider");
      await dialog.locator('[data-provider="gmail"]').click();
      await expect(dialog.getByTestId("mail-step-guide")).toBeVisible();
      await expect(dialog.getByRole("link", { name: /앱 비밀번호/ }).first()).toHaveAttribute("href", /myaccount\.google\.com\/apppasswords|support\.google\.com/);
      await expectMobileLayout(page, dialog);
      await capture(page, "w3-390-connect-step2-guide");
      await dialog.getByRole("button", { name: "준비했어요" }).click();
      await expect(dialog.getByTestId("mail-step-form")).toBeVisible();
      await expectMobileLayout(page, dialog);
      await capture(page, "w3-390-connect-step3-form");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();

      // 인터뷰 이름이 아주 길면 작업공간 머리글이 390px 에서 넘친다(이 기능 밖, docs/features/delivery.md 알려진 제한) — 보통 길이로 본다
      const s = await seed(page.request, { title: "W3 휴대폰 검수", segments: SAMPLE_SEGMENTS });
      await openArchive(page, s.project.id);
      await presetDownload(page, "전사문 TXT");
      await expect(item(page, "txt")).toHaveCount(1);
      // 버튼 크기는 이 기능이 바꾼 '내보낸 파일' 영역만, 가로 넘침은 페이지 전체로 본다
      await page.getByTestId("archive-select").click();
      await expectMobileLayout(page, page.locator('section[aria-labelledby="archive-title"]'));
      await capture(page.locator('section[aria-labelledby="archive-title"]'), "w3-390-archive-selection");
      expect((await layoutProblems(page.locator("main"))).wide).toEqual([]);
      await page.getByRole("button", { name: "고르기 그만" }).click();

      await rowAction(page, "txt", "archive-item-mail");
      const send = page.getByTestId("mail-send-dialog");
      await expect(send).toBeVisible();
      const to = send.getByLabel("받는 사람");
      await to.fill("long.recipient.address.for.mobile@example.com");
      await to.press("Enter");
      await send.getByRole("button", { name: "참조 넣기" }).click();
      await expectMobileLayout(page, send);
      await capture(page, "w3-390-mail-send-dialog");
      await send.getByRole("button", { name: "취소" }).click();

      await rowAction(page, "txt", "archive-item-share");
      const share = page.getByTestId("share-dialog");
      await expect(share.getByTestId("share-url")).toHaveValue(/\/s\//);
      await expectMobileLayout(page, share);
      await capture(page, "w3-390-share-dialog");
      const shareUrl = await share.getByTestId("share-url").inputValue();

      const guest = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ko-KR", timezoneId: "Asia/Seoul" });
      const gp = await guest.newPage();
      await gp.goto(shareUrl);
      await expect(gp.getByTestId("share-file")).toBeVisible();
      await expectMobileLayout(gp, gp.locator("body"));
      const dl = await gp.getByTestId("share-download").boundingBox();
      expect(dl!.height).toBeGreaterThanOrEqual(44);
      await capture(gp, "w3-390-public-share");
      await guest.close();
    });
  });
});
