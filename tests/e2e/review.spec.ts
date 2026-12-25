import fs from "node:fs/promises";
import path from "node:path";
import { unzipSync } from "fflate";
import { test, expect, type Download, type Locator, type Page } from "@playwright/test";
import { JFK_SEGMENTS, seed } from "./helpers";
import { startMockSmtp, type MockSmtp } from "../mocks/smtp";

/**
 * ⑥ 검수·내보내기 — 단계마다 승인한 결과만 내보낸다.
 * 검수 기준: 정리 탭에서 구역을 '검토 완료'로 승인하면 검수 목록에 '승인됨'으로 보이고, 저장·복사된다.
 * 승인 전 항목은 화면과 API 모두에서 막히고, 전체 묶음 .zip 에는 승인한 항목 + 자막 2종(원본 / 컷 반영)만 들어가며,
 * 그 묶음을 메일(시험용 SMTP)로 보낸다.
 *
 * 화면 캡처: E2E_CAPTURE_DIR=<폴더> 를 주면 1440·390 캡처와 '나란히 비교' 1장을 그 폴더에 남긴다(저장소에 넣지 않음).
 */

test.use({ launchOptions: { env: { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8" } } });

const SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? 3462);
const OWNER = "owner@example.com";
const APP_PASSWORD = "mock-app-pass-1234";
const TITLE = "검수 내보내기 시험";
const CAPTURE_DIR = process.env.E2E_CAPTURE_DIR ? path.resolve(process.env.E2E_CAPTURE_DIR) : null;

const DRAFT = {
  summary: {
    headline: "질문을 바꾼 연설",
    overview: "연설자는 나라가 해 줄 일보다 내가 할 일을 묻자고 말한다.",
    keyPoints: [{ id: "kp1", text: "질문의 방향을 바꾸자고 제안한다", refs: [{ mediaId: "$media", segmentId: "$seg:1", startMs: 3200, endMs: 7400 }] }],
    topics: ["시민의 역할"],
  },
  keyQuotes: [{ id: "kq1", quote: "여러분이 조국을 위해 무엇을 할 수 있는지 물으십시오.", speaker: "케네디", context: "연설의 핵심 문장", refs: [{ mediaId: "$media", segmentId: "$seg:2", startMs: 7400, endMs: 11000 }] }],
  questionnaire: [{ id: "q1", question: "이 문장을 지금 다시 쓴다면 어떻게 바꾸고 싶나요?", category: "deepen", rationale: "현재 맥락으로 확장", refs: [] }],
};

let smtp: MockSmtp;

test.beforeAll(async () => {
  smtp = await startMockSmtp({ port: SMTP_PORT, host: "127.0.0.1", users: { [OWNER]: APP_PASSWORD } });
});

test.afterAll(async () => {
  await smtp?.close();
});

/** 요소 캡처 — 전체 페이지에서 잘라 내 고정 머리줄·토스트가 겹치지 않게 */
async function shot(target: Locator): Promise<Buffer> {
  const page = target.page();
  // 캡처하는 동안만 토스트를 숨긴다 (시험의 토스트 확인에는 영향 없음)
  const hide = await page.addStyleTag({ content: "[data-sonner-toaster]{display:none!important}" });
  try {
    await page.waitForTimeout(250);
    const clip = await target.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height };
    });
    return await page.screenshot({ fullPage: true, clip, animations: "disabled" });
  } finally {
    await hide.evaluate((n) => n.parentNode?.removeChild(n));
  }
}

async function capture(target: Page | Locator, name: string) {
  if (!CAPTURE_DIR) return;
  await fs.mkdir(CAPTURE_DIR, { recursive: true });
  const file = path.join(CAPTURE_DIR, `${name}.png`);
  if ("page" in target) {
    await fs.writeFile(file, await shot(target));
    return;
  }
  await target.waitForTimeout(250);
  await target.screenshot({ path: file, animations: "disabled" });
}

const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** 영역 안에서 화면 밖으로 삐져나온 요소와 36px 보다 작은 버튼 */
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
      .map((el) => `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ""} → ${Math.round(el.getBoundingClientRect().right)}`)
      .slice(0, 8);
    const small = [...root.querySelectorAll<HTMLElement>("button, a[href]")]
      .filter((el) => el.offsetParent !== null)
      .map((el) => ({ name: (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30), h: el.getBoundingClientRect().height }))
      .filter((b) => b.h < 35.5);
    return { wide, small };
  });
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

const section = (page: Page) => page.getByTestId("review-section");
const row = (page: Page, id: string) => section(page).locator(`[data-testid="review-item"][data-item="${id}"]`);

/** 기존 화면(내보낸 파일)과 새 화면(검수·내보내기)을 같은 폭으로 나란히 붙인 한 장 */
async function sideBySide(page: Page, left: Locator, right: Locator, name: string) {
  if (!CAPTURE_DIR) return;
  const a = (await shot(left)).toString("base64");
  const b = (await shot(right)).toString("base64");
  const sheet = await page.context().newPage();
  await sheet.setViewportSize({ width: 1440, height: 900 });
  await sheet.setContent(
    `<html><body style="margin:0;background:#fff;font:13px sans-serif;color:#575b5c">` +
      `<div style="display:flex;gap:24px;align-items:flex-start;padding:16px">` +
      `<figure style="margin:0;flex:1"><figcaption style="margin-bottom:8px">기존: 내보낸 파일</figcaption><img style="width:100%;border:1px solid #e2e8f0" src="data:image/png;base64,${a}"></figure>` +
      `<figure style="margin:0;flex:1"><figcaption style="margin-bottom:8px">새: 검수·내보내기</figcaption><img style="width:100%;border:1px solid #e2e8f0" src="data:image/png;base64,${b}"></figure>` +
      `</div></body></html>`,
  );
  await fs.mkdir(CAPTURE_DIR, { recursive: true });
  await sheet.screenshot({ path: path.join(CAPTURE_DIR, `${name}.png`), fullPage: true });
  await sheet.close();
}

test.describe.serial("검수·내보내기", () => {
  test("정리 승인 → 승인됨 → 저장·복사, 승인 전은 막힘(화면·API), 전체 묶음 zip 내용, 메일 보내기", async ({ page, context }) => {
    test.setTimeout(120_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    smtp.reset();
    const s = await seed(page.request, { title: TITLE, audioFixture: "jfk-speech.mp3", segments: JFK_SEGMENTS, draft: DRAFT });
    const projectId = s.project.id;
    const mediaId = s.media!.id;

    // 무음 빼기(컷 목록·자막)를 한 번 해 둔다 — 컷 반영 자막의 기준
    const cut = await page.request.post(`/api/media/${mediaId}/cut`, { data: { noiseDb: -30, minSilenceMs: 500, paddingMs: 200, outputs: ["srt"] } });
    expect(cut.ok(), await cut.text()).toBeTruthy();
    const cutSrtExport = (await cut.json()).exports.find((e: { format: string }) => e.format === "srt");
    const cutSrtBytes = Buffer.from(await (await page.request.get(cutSrtExport.downloadUrl)).body());

    await page.goto(`/projects/${projectId}?tab=archive`);
    await expect(section(page)).toBeVisible();
    await expect(section(page).getByTestId("review-notice")).toHaveText("각 단계에서 승인한 결과만 내보낼 수 있습니다. 게시는 담당자가 직접 합니다.");
    // 내보내기 탭 맨 위 — 기존 '바로 내려받기'보다 위
    const top = await section(page).boundingBox();
    const presets = await page.getByTestId("export-presets").boundingBox();
    expect(top!.y).toBeLessThan(presets!.y);

    // 승인 전: 정리 3개는 '승인 전' + 사유 + 승인하는 곳, 자막 2개는 '함께 담기'
    // 사전 리서치·원고·사전 인터뷰가 없으면 준비 4개(리서치 리포트 · 원고 · 질문지 · 사전 인터뷰 노트)는 '아직 없음', 촬영본 편집 3개도 '아직 없음'
    await expect(section(page).getByTestId("review-item")).toHaveCount(12);
    for (const id of ["research.report", "script.draft", "questionnaire", "preInterview.notes", "edit.cutList", "edit.shortform", "edit.texts"]) await expect(row(page, id)).toHaveAttribute("data-state", "missing");
    for (const id of ["drafts.summary", "drafts.keyQuotes", "drafts.questionnaire"]) {
      await expect(row(page, id)).toHaveAttribute("data-state", "pending");
      await expect(row(page, id).getByTestId("review-item-state")).toHaveText("승인 전");
      await expect(row(page, id).getByTestId("review-item-save")).toBeDisabled();
      await expect(row(page, id).getByTestId("review-item-copy")).toBeDisabled();
      await expect(row(page, id).getByTestId("review-item-reason")).toContainText("검토 완료");
    }
    await expect(row(page, "subtitles.original").getByTestId("review-item-state")).toHaveText("함께 담기");
    await expect(row(page, "subtitles.cut").getByTestId("review-item-state")).toHaveText("함께 담기");
    await expect(row(page, "subtitles.cut").getByTestId("review-item-note")).toContainText("무음 빼기 설정 기준 (최소 무음 0.5초 · 여백 0.2초)");
    await expect(section(page).getByTestId("review-zip")).toBeDisabled();
    await expect(section(page).getByTestId("review-mail")).toBeDisabled();
    await expect(section(page).getByTestId("review-bundle-reason")).toHaveText("승인한 결과가 아직 없어요. 단계마다 승인하면 묶어서 받을 수 있어요.");
    await capture(section(page), "review-1440-before");

    // 승인하는 곳으로 이동 → 정리 탭에서 요약 '검토 완료' → 저장
    await row(page, "drafts.summary").getByTestId("review-item-place").click();
    await expect(page).toHaveURL(/tab=drafts/);
    await page.getByRole("switch", { name: "요약 검토 완료" }).click();
    await page.getByTestId("draft-save").click();
    await expect(page.getByText("정리를 저장했어요").first()).toBeVisible();

    // 내보내기 탭으로 돌아오면 바로 '승인됨'
    await page.getByTestId("tab-archive").click();
    await expect(row(page, "drafts.summary")).toHaveAttribute("data-state", "approved");
    await expect(row(page, "drafts.summary").getByTestId("review-item-state")).toHaveText("승인됨");
    await expect(row(page, "drafts.summary").getByTestId("review-item-note")).toContainText("승인");
    await expect(row(page, "drafts.keyQuotes")).toHaveAttribute("data-state", "pending");
    await expect(section(page).getByTestId("review-bundle-summary")).toContainText(`승인한 결과 1개 + 자막 2개 · ${TITLE}_전체묶음_${yymmddSeoul()}.zip`);
    await capture(section(page), "review-1440-approved");

    // 저장: 내려받기 + '내보낸 파일'에 남는다
    const dl = page.waitForEvent("download");
    await row(page, "drafts.summary").getByTestId("review-item-save").click();
    const summaryFile = await dl;
    expect(summaryFile.suggestedFilename()).toBe(`${TITLE}_정리_요약.md`);
    const summaryMd = (await readDownload(summaryFile)).toString("utf8");
    expect(summaryMd).toContain("## 요약");
    expect(summaryMd).toContain("질문을 바꾼 연설");
    expect(summaryMd).not.toContain("## 핵심 발언");
    await expect(page.locator('[data-testid="archive-item"][data-scope="review"][data-format="md"]')).toHaveCount(1);

    // 복사
    await row(page, "drafts.summary").getByTestId("review-item-copy").click();
    await expect(page.getByText("‘요약’ 내용을 복사했어요.")).toBeVisible();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("## 요약");

    // 승인 전 항목: 버튼이 막혀 있고, API 로 불러도 409
    await expect(row(page, "drafts.keyQuotes").getByTestId("review-item-save")).toBeDisabled();
    const blocked = await page.request.post(`/api/projects/${projectId}/review/export`, { data: { itemId: "drafts.keyQuotes" } });
    expect(blocked.status()).toBe(409);
    expect((await blocked.json()).error.code).toBe("NOT_APPROVED");
    const blockedCopy = await page.request.post(`/api/projects/${projectId}/review/export`, { data: { itemId: "drafts.questionnaire", mode: "copy" } });
    expect(blockedCopy.status()).toBe(409);

    // 전체 묶음 zip: 승인한 요약 + 자막 2종만
    const zipDl = page.waitForEvent("download");
    await section(page).getByTestId("review-zip").click();
    const zipFile = await zipDl;
    expect(zipFile.suggestedFilename()).toBe(`${TITLE}_전체묶음_${yymmddSeoul()}.zip`);
    const zipBytes = await readDownload(zipFile);
    const entries = zipEntries(zipBytes);
    expect(entries.map((e) => e.name)).toEqual([`${TITLE}_정리_요약.md`, `${TITLE}_전사문_jfk-speech.srt`, `${TITLE}_무음뺌_jfk-speech.srt`]);
    expect(entries.every((e) => e.utf8 && e.name === e.name.normalize("NFC"))).toBe(true);
    const files = unzipSync(new Uint8Array(zipBytes));
    expect(Buffer.from(files[`${TITLE}_정리_요약.md`]!).toString("utf8")).toContain("## 요약");
    // 컷 반영 자막은 무음 빼기에서 만든 자막과 같은 바이트, 원본 자막은 '자막 SRT'와 같은 바이트
    expect(Buffer.from(files[`${TITLE}_무음뺌_jfk-speech.srt`]!).equals(cutSrtBytes)).toBe(true);
    const preset = await page.request.post(`/api/projects/${projectId}/exports`, { data: { scope: "transcript", format: "srt", mediaId, options: { speakers: true } } });
    const presetSrt = Buffer.from(await (await page.request.get((await preset.json()).export.downloadUrl)).body());
    expect(Buffer.from(files[`${TITLE}_전사문_jfk-speech.srt`]!).equals(presetSrt)).toBe(true);
    await expect(page.locator('[data-testid="archive-item"][data-scope="review"][data-format="zip"]')).toHaveCount(1);

    // 메일로 보내기: 같은 묶음을 다시 만들지 않고 첨부한다
    const res = await page.request.post("/api/settings/mail", {
      data: { provider: "custom", host: "smtp.example.com", port: 587, secure: false, username: OWNER, password: APP_PASSWORD, fromName: "스튜디오1216" },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
    smtp.reset();
    await section(page).getByTestId("review-mail").click();
    const send = page.getByTestId("mail-send-dialog");
    await expect(send).toBeVisible();
    await expect(send.getByTestId("mail-attachments")).toContainText(zipFile.suggestedFilename());
    const to = send.getByLabel("받는 사람");
    await to.fill("client@example.com");
    await to.press("Enter");
    await capture(page, "review-1440-mail");
    await send.getByTestId("mail-send-submit").click();
    await expect(page.getByText("메일을 보냈어요.")).toBeVisible();
    const [mail] = await smtp.waitFor(1);
    expect(mail!.envelope.to).toEqual(["client@example.com"]);
    expect(mail!.parsed.attachments).toHaveLength(1);
    expect(mail!.parsed.attachments[0]!.filename).toBe(zipFile.suggestedFilename());
    expect(Buffer.from(mail!.parsed.attachments[0]!.content).equals(zipBytes)).toBe(true);
    await expect(page.locator('[data-testid="archive-item"][data-scope="review"][data-format="zip"]')).toHaveCount(1);

    // 나란히 비교: 기존 '내보낸 파일' 목록과 새 '검수·내보내기' (같은 1440 폭)
    await sideBySide(page, page.locator('section[aria-labelledby="archive-title"]'), section(page), "review-1440-side-by-side");
    await capture(page, "review-1440-tab");

    // 390px: 가로 넘침 0, 버튼 36px 이상
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(row(page, "drafts.summary")).toHaveAttribute("data-state", "approved");
    const { wide, small } = await layoutProblems(section(page));
    expect(wide, "화면 밖으로 넘친 요소").toEqual([]);
    expect(small, "36px 보다 작은 버튼").toEqual([]);
    expect(await overflowX(page), "페이지 가로 넘침(px)").toBeLessThanOrEqual(0);
    await capture(section(page), "review-390-approved");
    await sideBySide(page, page.locator('section[aria-labelledby="archive-title"]'), section(page), "review-390-side-by-side");
  });

  test("390px: 아무것도 승인하지 않은 상태 — 사유가 보이고 넘침이 없다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // 제목이 길면 작업공간 머리줄(제목·상태 칩·다음 할 일)이 390px 을 넘는 기존 문제가 있어 짧은 제목으로 이 구역만 본다
    const s = await seed(page.request, { title: "검수 휴대폰", segments: JFK_SEGMENTS, draft: DRAFT });
    await page.goto(`/projects/${s.project.id}?tab=archive`);
    await expect(row(page, "drafts.summary")).toHaveAttribute("data-state", "pending");
    await expect(row(page, "subtitles.cut")).toHaveAttribute("data-state", "missing");
    await expect(row(page, "subtitles.cut").getByTestId("review-item-place")).toHaveText("촬영본 편집에서 만들기");
    await expect(section(page).getByTestId("review-zip")).toBeDisabled();
    const { wide, small } = await layoutProblems(section(page));
    expect(wide, "화면 밖으로 넘친 요소").toEqual([]);
    expect(small, "36px 보다 작은 버튼").toEqual([]);
    expect(await overflowX(page), "페이지 가로 넘침(px)").toBeLessThanOrEqual(0);
    await capture(section(page), "review-390-before");
    await capture(page, "review-390-tab");
    if (CAPTURE_DIR) await page.screenshot({ path: path.join(CAPTURE_DIR, "review-390-full.png"), fullPage: true, animations: "disabled" });
  });
});
