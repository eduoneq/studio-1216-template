import fs from "node:fs/promises";
import zlib from "node:zlib";
import { test, expect, type Download, type Page } from "@playwright/test";
import { MOCK_URL, resetMocks, SAMPLE_SEGMENTS, seed } from "./helpers";
import { parseMail } from "../mocks/mime-parse";
import { MOCK_EDIT_SUFFIX, MOCK_FEEDBACK_QUESTION, MOCK_INVENTED_QUOTE } from "../mocks/anthropic-script";

/**
 * ④ 원고·전달 — 정리 탭 아래 '원고·전달'.
 * 시드(전사문·정리) → 원고 만들기(목 Claude) → 표시 → 직접 고치기(자동 저장) → 피드백(목) 뒤 고친 줄 유지 → 승인
 * → DOCX(파일 이름·내용) → 보내기 버튼 '연결 필요' → 전달 기록 순서 → 390px 넘침 0.
 * 구글 계정 연결(가짜 구글 서버) 뒤: 구글 문서 만들기(편집 권한 공유) → 문서 열기 링크 → Gmail 임시보관함(PDF 첨부 + 링크) → 기록(주소 가림).
 * E2E_SHOT_DIR 를 주면 1440·390 캡처(생성 전·결과·피드백 후)와 정리 화면 나란히 비교용 조각을 남긴다.
 */
const SHOTS = process.env.E2E_SHOT_DIR;
const DEMO = process.env.E2E_LLM_PROVIDER === "demo";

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

async function shot(page: Page, name: string, testId = "script-panel") {
  if (!SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  // 알림(토스트)은 캡처에서 가린다
  await page.getByTestId(testId).screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled", style: "[data-sonner-toaster]{visibility:hidden!important}" });
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  const panel = await page.getByTestId("script-panel").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(panel.scroll).toBeLessThanOrEqual(panel.client + 1);
}

/** 최소 ZIP 읽기 (f06 과 같은 방식) */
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

async function readDownload(d: Download): Promise<Buffer> {
  return fs.readFile(await d.path());
}

async function openDrafts(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=drafts`);
  await expect(page.getByTestId("script-panel")).toBeVisible();
}

async function generate(page: Page) {
  await page.getByTestId("script-generate").click();
  await expect(page.getByTestId("script-text-shooting")).toHaveValue(/\[오프닝\]/, { timeout: 30_000 });
  await expect(page.getByTestId("script-generating")).toHaveCount(0);
}

async function waitSaved(page: Page) {
  await expect(page.getByTestId("script-save-state")).toHaveAttribute("data-state", "idle", { timeout: 15_000 });
  await expect(page.getByTestId("script-save-state")).toContainText("모든 변경 저장됨");
}

/** 촬영 대본의 첫 '- 놓치지 말 것:' 줄을 사람이 고친다 */
async function editMustNotMiss(page: Page): Promise<string> {
  const box = page.getByTestId("script-text-shooting");
  const value = await box.inputValue();
  const target = value.split("\n").find((l) => l.startsWith("- 놓치지 말 것:"))!;
  const human = `${target} · 사람이 고친 줄`;
  await box.fill(value.replace(target, human));
  await waitSaved(page);
  return human;
}

test.describe("④ 원고·전달", () => {
  test.skip(DEMO, "목 Claude 흐름 (데모 모드는 단위 시험이 확인)");

  test.beforeEach(async ({ request }) => {
    await resetMocks(request);
    await request.delete("/api/settings/google");
    // 결과 전달 시험이 같은 DB 에 메일 연결을 남겨 둘 수 있어 연결 안 된 상태에서 시작한다
    await request.delete("/api/settings/mail");
    await request.post(`${MOCK_URL}/google/__reset`);
  });

  test("만들기 → 고치기 → 피드백 뒤 고친 줄 유지 → 승인 → DOCX → 연결 필요 → 기록 순서 (1440)", async ({ page, request, context }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const s = await seed(request, { title: "F7 원고 전달", segments: SAMPLE_SEGMENTS, draft: SEED_DRAFT });
    await openDrafts(page, s.project.id);

    // 생성 전: 자료 목록 + 원고 만들기, 다시 만들기·내려받기는 아직 없다
    const inputs = page.getByTestId("script-inputs");
    await expect(inputs.locator("[data-key=transcripts]")).toHaveAttribute("data-ready", "true");
    await expect(inputs.locator("[data-key=questionnaire]")).toContainText("질문 1개");
    await expect(inputs.locator("[data-key=channel]")).toContainText("아직 없어요");
    await expect(inputs.locator("[data-key=answers]")).toContainText("아직 없어요");
    await expect(page.getByTestId("script-regenerate")).toHaveCount(0);
    await expect(page.getByTestId("script-download")).toHaveCount(0);
    await shot(page, "script-1440-1-before");
    if (SHOTS) await page.locator("[data-testid=draft-header]").locator("..").screenshot({ path: `${SHOTS}/compare-1440-drafts.png`, animations: "disabled", style: "[data-sonner-toaster]{visibility:hidden!important}" });

    // 만들기 → 결과 표시 (지어낸 인용은 '확인 필요')
    await generate(page);
    const shooting = await page.getByTestId("script-text-shooting").inputValue();
    expect(shooting.split("\n")[0]).toBe("촬영 대본 — 김인터뷰");
    expect(shooting).toContain("[도입]");
    expect(shooting).toContain("[클로징]");
    await expect(page.getByTestId("script-unverified")).toContainText(MOCK_INVENTED_QUOTE);
    await page.getByTestId("script-tab-article").click();
    await expect(page.getByTestId("script-text-article")).toHaveValue(new RegExp(`${MOCK_INVENTED_QUOTE} \\(확인 필요\\)`));
    await expect(page.getByTestId("script-text-article")).not.toHaveValue(new RegExp(`“${MOCK_INVENTED_QUOTE}”`));
    await page.getByTestId("script-tab-shooting").click();
    await expect(page.getByTestId("script-google-doc")).toBeDisabled();
    await shot(page, "script-1440-2-result");
    if (SHOTS) await page.getByTestId("script-editor").screenshot({ path: `${SHOTS}/compare-1440-script.png`, animations: "disabled", style: "[data-sonner-toaster]{visibility:hidden!important}" });

    // 직접 고치기 (자동 저장) → 다시 만들기는 확인을 받는다
    const human = await editMustNotMiss(page);
    await expect(page.getByTestId("script-human-edits")).toContainText("직접 고친 곳 1곳");
    await page.getByTestId("script-regenerate").click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("직접 고친 곳 1곳이 새 원고로 바뀌어요");
    await confirm.getByRole("button", { name: "취소" }).click();
    await expect(confirm).toHaveCount(0);

    // 피드백 반영(목) → 고친 줄은 그대로, 도입 질문은 바뀜
    await page.getByLabel("내 피드백").fill("도입 질문을 더 가볍게");
    await waitSaved(page);
    await page.getByTestId("script-feedback-submit").click();
    await expect(page.getByTestId("script-text-shooting")).toHaveValue(new RegExp(MOCK_FEEDBACK_QUESTION.replace(/[.?]/g, "\\$&")), { timeout: 30_000 });
    await expect(page.getByTestId("script-generating")).toHaveCount(0);
    const revised = await page.getByTestId("script-text-shooting").inputValue();
    expect(revised.split("\n")).toContain(human);
    expect(revised).not.toContain(MOCK_EDIT_SUFFIX);
    await expect(page.getByTestId("script-restored")).toBeVisible();
    await expect(page.getByTestId("script-change-summary")).toContainText("목 피드백");
    await shot(page, "script-1440-3-feedback");

    // 승인 → 내려받기 켜짐
    await expect(page.getByTestId("script-download")).toBeDisabled();
    await page.getByRole("checkbox", { name: /원고를 확인했고 출연자에게 보내도 돼요/ }).check();
    await expect(page.getByTestId("script-approved-chip")).toBeVisible();
    await expect(page.getByTestId("script-approved-at")).toContainText("승인");

    // DOCX: 파일 이름 · 내용(두 원고, 고친 줄)
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("script-download").click()]);
    expect(download.suggestedFilename()).toBe("F7 원고 전달_원고.docx");
    const xml = unzip(await readDownload(download)).get("word/document.xml") ?? "";
    expect(xml).toContain("촬영 대본");
    expect(xml).toContain("인터뷰 기사 초안");
    expect(xml).toContain("사람이 고친 줄");

    // 보내기: 연결 필요
    await expect(page.getByTestId("script-google-doc")).toBeDisabled();
    await expect(page.getByTestId("script-send-mail")).toBeDisabled();
    const connect = page.getByTestId("delivery-connect");
    await expect(connect).toContainText("설정에서 구글 계정(또는 메일)을 연결하면 쓸 수 있어요");
    await expect(connect.getByRole("link", { name: "설정으로 가기" })).toHaveAttribute("href", "/settings#connect");
    await expect(page.getByTestId("script-visuals-link")).toHaveAttribute("href", new RegExp(`/projects/${s.project.id}\\?tab=archive#visuals$`));

    // 메일 문구 복사
    await page.getByLabel("메일에 덧붙일 말 (출연자에게)").fill("촬영 전에 한 번 읽어 주세요.");
    await waitSaved(page);
    await page.getByTestId("script-copy-mail").click();
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip.startsWith("제목: 인터뷰 원고 전달드립니다")).toBe(true);
    expect(clip).toContain("촬영 전에 한 번 읽어 주세요.");
    // 덧붙일 말만 바꾸면 승인은 그대로
    await expect(page.getByTestId("script-approved-chip")).toBeVisible();

    // 기록: 시간순
    await expect(page.getByTestId("delivery-log")).toHaveCount(4);
    expect(await page.getByTestId("delivery-log").evaluateAll((els) => els.map((e) => e.getAttribute("data-kind")))).toEqual(["generated", "feedback", "approved", "export_docx"]);
    await expect(page.getByTestId("delivery-log").last()).toContainText("DOCX 내려받기: F7 원고 전달_원고.docx");

    // 원고를 고치면 승인이 풀린다
    await editMustNotMiss(page);
    await expect(page.getByTestId("script-approved-chip")).toHaveCount(0);
    await expect(page.getByTestId("delivery-log").last()).toHaveAttribute("data-kind", "unapproved");
    await expect(page.getByTestId("script-download")).toBeDisabled();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/script-1440-4-page.png`, fullPage: true, animations: "disabled" });
  });

  test("구글 계정 연결 뒤: 문서 만들기(편집 권한 공유) → 문서 열기 → Gmail 임시보관함(PDF 첨부 + 링크) → 기록은 주소를 가림 (1440)", async ({ page, request }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    // 설정 > 구글 계정 연결 (가짜 동의 화면)
    await page.goto("/settings?connect=google");
    const group = page.getByTestId("google-settings");
    await expect(group.getByTestId("google-state")).toHaveText("연결 필요");
    await group.getByTestId("google-connect").click();
    await page.getByTestId("mock-google-allow").click();
    await expect(group.getByTestId("google-state")).toHaveText("연결됨");

    const s = await seed(request, { title: "F7 원고 구글", segments: SAMPLE_SEGMENTS, draft: SEED_DRAFT });
    await openDrafts(page, s.project.id);
    await generate(page);
    await page.getByLabel("출연자 메일").fill("hong.guest@example.com");
    await page.getByLabel("채널 메일").fill("team@hagojob.kr");
    await waitSaved(page);
    await expect(page.getByTestId("delivery-connect")).toHaveCount(0);
    await expect(page.getByTestId("script-send-mail")).toContainText("PDF 첨부 + 문서 링크");
    await expect(page.getByTestId("script-google-doc")).toBeDisabled(); // 승인 전
    await page.getByRole("checkbox", { name: /원고를 확인했고 출연자에게 보내도 돼요/ }).check();
    await expect(page.getByTestId("script-approved-chip")).toBeVisible();

    await page.getByTestId("script-google-doc").click();
    await expect(page.getByText("구글 문서를 만들고 편집 권한을 공유했어요")).toBeVisible();
    const docLink = page.getByTestId("script-doc-link");
    await expect(docLink).toHaveAttribute("href", /^https:\/\/docs\.google\.com\/document\/d\//);
    await expect(page.getByTestId("script-google-doc")).toContainText("다시 공유하기");
    const docUrl = (await docLink.getAttribute("href"))!;
    await expect(page.getByTestId("script-mail-preview")).toContainText(`원고 문서: ${docUrl}`);

    await expect(page.getByTestId("script-mail-mode").getByRole("radio", { name: "Gmail 임시보관함에 넣기" })).toBeChecked();
    await page.getByTestId("script-send-mail").click();
    await expect(page.getByText("Gmail 임시보관함에 넣었어요")).toBeVisible();

    const st = (await (await request.get(`${MOCK_URL}/google/__inspect`)).json()) as { docs: unknown[]; permissions: Array<{ email: string; role: string }>; drafts: Array<{ raw: string }>; sent: unknown[] };
    expect(st.docs).toHaveLength(1);
    expect(st.permissions.map((p) => [p.email, p.role])).toEqual([
      ["hong.guest@example.com", "writer"],
      ["team@hagojob.kr", "writer"],
    ]);
    expect(st.sent).toHaveLength(0);
    expect(st.drafts).toHaveLength(1);
    const mail = parseMail(st.drafts[0]!.raw);
    expect(mail.subject).toBe("인터뷰 원고 전달드립니다");
    expect(mail.text).toContain(`원고 문서: ${docUrl}`);
    expect(mail.attachments[0]!.data.subarray(0, 5).toString("latin1")).toBe("%PDF-");

    const kinds = await page.getByTestId("delivery-log").evaluateAll((els) => els.map((e) => e.getAttribute("data-kind")));
    expect(kinds.slice(-3)).toEqual(["google_doc", "doc_shared", "gmail_draft"]);
    await expect(page.getByTestId("delivery-log").nth(-2)).toContainText("편집 권한 공유: h***@example.com, t***@hagojob.kr");
    await expect(page.getByTestId("delivery-log").last()).toContainText("Gmail 임시보관함에 넣음: h***@example.com, t***@hagojob.kr (PDF 첨부)");
    await expect(page.getByTestId("script-logs")).not.toContainText("hong.guest@");
    await shot(page, "script-1440-5-google", "script-delivery");
    await request.delete("/api/settings/google");
  });

  test("390px: 생성 전·결과·피드백 후 넘침 없음, 터치 높이", async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const s = await seed(request, { title: "F7 원고 모바일", segments: SAMPLE_SEGMENTS, draft: SEED_DRAFT });
    await openDrafts(page, s.project.id);
    // 모바일 질문하기 줄은 정리 바로 아래(원고 위)
    const order = await page.evaluate(() => {
      const qa = document.querySelector("[data-testid=qa-open]");
      const script = document.querySelector("[data-testid=script-panel]");
      return qa && script ? qa.compareDocumentPosition(script) & Node.DOCUMENT_POSITION_FOLLOWING : -1;
    });
    expect(order).toBeTruthy();
    await noOverflow(page);
    await shot(page, "script-390-1-before");

    await generate(page);
    await noOverflow(page);
    const gen = await page.getByTestId("script-generate").count();
    expect(gen).toBe(0);
    for (const id of ["script-regenerate", "script-feedback-submit", "script-download", "script-copy-mail"]) {
      const h = await page.getByTestId(id).evaluate((el) => el.getBoundingClientRect().height);
      expect(h, id).toBeGreaterThanOrEqual(32);
    }
    const approveRow = await page.locator("label[for=script-approve]").evaluate((el) => el.getBoundingClientRect().height);
    expect(approveRow).toBeGreaterThanOrEqual(44);
    await shot(page, "script-390-2-result");

    await editMustNotMiss(page);
    await page.getByLabel("내 피드백").fill("도입 질문을 더 가볍게");
    await waitSaved(page);
    await page.getByTestId("script-feedback-submit").click();
    await expect(page.getByTestId("script-change-summary")).toBeVisible({ timeout: 30_000 });
    await noOverflow(page);
    await shot(page, "script-390-3-feedback");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/script-390-4-page.png`, fullPage: true, animations: "disabled" });
  });
});
