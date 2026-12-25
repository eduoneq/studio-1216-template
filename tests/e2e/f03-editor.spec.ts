import { test, expect, type Locator, type Page } from "@playwright/test";
import { createProjectViaApi, seed } from "./helpers";

/**
 * S12-F03 전사 수정·저장·시간 정보
 * 검수 기준: 수정 후 다시 열어도 고친 내용과 시간 정보가 그대로 남아 있다.
 * 검수 기준(UX): 전사문 기본 화면(읽기·교정 모드)의 문장당 조작은 2개 이하 — 시간·화자 칸은 문장을 펼쳤을 때만 나온다.
 *
 * 실제 음성(jfk-speech.mp3, 약 11초)에 맞춘 한국어 문장 5개로 시드한다 (시간이 파일 길이를 넘으면 서버가 저장을 거부한다).
 */
const F03_SEGMENTS = [
  { startMs: 0, endMs: 2500, speaker: "인터뷰어", text: "오늘 인터뷰에 응해 주셔서 감사합니다." },
  { startMs: 2500, endMs: 5200, speaker: "김대표", text: "대학 때부터 지역 공방들이 판로가 없어 문을 닫는 걸 보고 플랫폼을 만들고 싶었습니다." },
  { startMs: 5200, endMs: 7400, speaker: "인터뷰어", text: "처음 1년 동안 가장 어려웠던 점은 무엇이었나요?" },
  { startMs: 7400, endMs: 9600, speaker: "김대표", text: "자금보다 사람을 구하는 게 더 어려웠어요." },
  { startMs: 9600, endMs: 11000, speaker: "김대표", text: "지금은 입점 공방이 120곳입니다." },
];

const row = (page: Page, n: number) => page.getByTestId("segment-row").nth(n - 1);

/** 문장 하나를 '시간·화자 고치기'로 펼친다 (이미 펼쳐져 있으면 그대로) */
async function expand(page: Page, n: number): Promise<Locator> {
  const r = row(page, n);
  // '시간·화자 고치기'는 평소 숨겨져 있다(visibility) — 마우스를 올리면 나타난다
  if ((await r.getAttribute("data-expanded")) !== "true") {
    await r.hover();
    await r.getByTestId("segment-expand").click();
  }
  await expect(r).toHaveAttribute("data-expanded", "true");
  await expect(r.getByTestId("segment-start")).toBeVisible();
  return r;
}

/** 머리의 '시간 편집'을 켜서 모든 문장의 시간·화자 칸을 펼친다 */
async function expandAll(page: Page) {
  const toggle = page.getByTestId("expand-all");
  if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("segment-start").first()).toBeVisible();
}

const UNSAVED_1 = "고친 내용 1곳이 아직 저장되지 않았어요";

async function openEditor(page: Page, projectId: string, query = "") {
  await page.goto(`/projects/${projectId}?tab=editor${query}`);
  await expect(page.getByTestId("transcript-editor")).toBeVisible();
}

async function typeTime(input: Locator, value: string) {
  await input.fill(value);
  await input.press("Enter");
}

async function expectSaved(page: Page, version: number) {
  await expect(page.getByTestId("editor-version")).toHaveText(`v${version}`);
  await expect(page.getByTestId("dirty-status")).toContainText("모든 변경 저장됨");
}

function parseClock(text: string | null): number {
  const m = /(\d+):(\d{2})\.(\d{2})/.exec(text ?? "");
  return m ? (Number(m[1]) * 60 + Number(m[2])) * 1000 + Number(m[3]) * 10 : NaN;
}

test.describe("S12-F03 전사 수정·저장·시간 정보", () => {
  test("문장·시간·화자를 고쳐 저장하면 새로고침·탭 이동·다시 열기 후에도 그대로 남아 있다", async ({ page, request }) => {
    const s = await seed(request, { title: "F03 수정 저장 검수", audioFixture: "jfk-speech.mp3", segments: F03_SEGMENTS });
    await openEditor(page, s.project.id);
    await expect(page.getByTestId("segment-row")).toHaveCount(5);
    await expect(page.getByTestId("editor-version")).toHaveText("v1");

    const edited = "대학 시절부터 지역 공방들이 온라인 판로가 없어 문을 닫는 것을 보고 플랫폼을 만들고 싶었습니다.";
    const r2 = row(page, 2);
    await r2.getByTestId("segment-text").fill(edited);
    // 읽기 모드에서는 시간·화자 칸이 없다 → '시간·화자 고치기'로 펼친다
    await expect(r2.getByTestId("segment-start")).toHaveCount(0);
    await expand(page, 2);
    await typeTime(r2.getByTestId("segment-start"), "00:02.80");
    // 초 단위 입력도 받는다
    await typeTime(r2.getByTestId("segment-end"), "5.45");
    await expect(r2.getByTestId("segment-end")).toHaveValue("00:05.45");
    await r2.getByTestId("segment-speaker").fill("김민지 대표");
    await expect(r2).toHaveAttribute("data-changed", "true");
    await expect(r2.getByTestId("segment-unsaved")).toBeVisible();
    await expect(page.getByTestId("dirty-status")).toContainText(UNSAVED_1);
    // 바뀐 것이 있을 때만 저장 막대가 떠오르고 저장 버튼이 나온다
    await expect(page.getByTestId("save-button")).toBeVisible();

    // Ctrl+S 로 저장
    await page.keyboard.press("Control+s");
    await expect(page.getByText("저장했어요 · v2")).toBeVisible();
    await expectSaved(page, 2);

    // 저장 뒤 깨끗한 상태: 저장 버튼은 숨고 조용한 한 줄만 남는다
    await expect(page.getByTestId("save-button")).toHaveCount(0);

    const check = async () => {
      const r = row(page, 2);
      await expect(r.getByTestId("segment-text")).toHaveValue(edited);
      // 읽기 모드에서도 화자 이름과 시작 시각은 보인다
      await expect(r.getByTestId("segment-speaker-label")).toHaveText("김민지 대표");
      await expect(r.getByRole("button", { name: "2번 문장부터 재생" })).toContainText("00:02");
      await expand(page, 2);
      await expect(r.getByTestId("segment-start")).toHaveValue("00:02.80");
      await expect(r.getByTestId("segment-end")).toHaveValue("00:05.45");
      await expect(r.getByTestId("segment-speaker")).toHaveValue("김민지 대표");
      await expect(r.getByText("고침", { exact: true })).toBeVisible();
      await expect(row(page, 1).getByText("고침", { exact: true })).toHaveCount(0);
      await expect(page.getByTestId("editor-version")).toHaveText("v2");
    };
    await check();

    // 1) 새로고침
    await page.reload();
    await expect(page.getByTestId("transcript-editor")).toBeVisible();
    await check();

    // 2) 다른 탭에 갔다가 돌아오기
    await page.getByTestId("tab-files").click();
    await expect(page.getByTestId("media-list")).toBeVisible();
    await page.getByTestId("tab-editor").click();
    await check();

    // 3) 다른 화면으로 나갔다가 다시 열기
    await page.goto("/projects");
    await page.getByRole("link", { name: /F03 수정 저장 검수/ }).first().click();
    await page.getByTestId("tab-editor").click();
    await check();

    // 서버에 저장된 값 (다시 열기 = 다시 읽기)
    const t = (await (await request.get(`/api/media/${s.media!.id}/transcript`)).json()).transcript;
    expect(t.version).toBe(2);
    expect(t.segments[1]).toMatchObject({ id: s.transcript!.segments[1]!.id, text: edited, startMs: 2800, endMs: 5450, speaker: "김민지 대표", edited: true });
    expect(t.segments[0]).toMatchObject({ text: F03_SEGMENTS[0]!.text, edited: false });
  });

  test("커서 위치에서 나누기·다음 문장과 합치기·삭제 후 저장하면 다시 열어도 반영되어 있다", async ({ page, request }) => {
    const s = await seed(request, { title: "F03 나누기 합치기", audioFixture: "jfk-speech.mp3", segments: F03_SEGMENTS });
    await openEditor(page, s.project.id);
    // 시간을 함께 확인하므로 '시간 편집'으로 모든 문장을 펼친다
    await expandAll(page);

    // 1번 문장을 "오늘 인터뷰에" | "응해 주셔서 감사합니다." 로 나누기 (Ctrl+Enter)
    const t1 = row(page, 1).getByTestId("segment-text");
    await t1.click();
    await t1.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(7, 7));
    await t1.press("Control+Enter");
    await expect(page.getByTestId("segment-row")).toHaveCount(6);
    await expect(row(page, 1).getByTestId("segment-text")).toHaveValue("오늘 인터뷰에");
    await expect(row(page, 2).getByTestId("segment-text")).toHaveValue("응해 주셔서 감사합니다.");
    // 시간은 글자 수 비율(7:13)로 나뉜다: 0~2.5초 → 0.88초
    await expect(row(page, 1).getByTestId("segment-end")).toHaveValue("00:00.88");
    await expect(row(page, 2).getByTestId("segment-start")).toHaveValue("00:00.88");
    await expect(row(page, 2).getByTestId("segment-end")).toHaveValue("00:02.50");
    // 나눈 뒷부분으로 포커스가 옮겨 간다
    await expect(row(page, 2).getByTestId("segment-text")).toBeFocused();

    // 5번(원래 4번)을 다음 문장과 합치기 (메뉴)
    await page.getByRole("button", { name: "5번 문장 메뉴" }).click();
    await page.getByRole("menuitem", { name: "다음 문장과 합치기" }).click();
    await expect(page.getByTestId("segment-row")).toHaveCount(5);
    await expect(row(page, 5).getByTestId("segment-text")).toHaveValue(`${F03_SEGMENTS[3]!.text} ${F03_SEGMENTS[4]!.text}`);
    await expect(row(page, 5).getByTestId("segment-start")).toHaveValue("00:07.40");
    await expect(row(page, 5).getByTestId("segment-end")).toHaveValue("00:11.00");

    // 4번(원래 3번) 삭제
    await page.getByRole("button", { name: "4번 문장 메뉴" }).click();
    await page.getByRole("menuitem", { name: "문장 삭제" }).click();
    await expect(page.getByTestId("segment-row")).toHaveCount(4);
    await expect(page.getByText("4번 문장을 삭제했어요")).toBeVisible();

    // 아래에 문장 추가 → 내용을 비워 두면 저장을 막는다
    await page.getByRole("button", { name: "4번 문장 메뉴" }).click();
    await page.getByRole("menuitem", { name: "아래에 문장 추가" }).click();
    await expect(page.getByTestId("segment-row")).toHaveCount(5);
    await expect(row(page, 5).getByTestId("segment-text")).toBeFocused();
    await page.getByTestId("save-button").click();
    await expect(page.getByText("저장하기 전에 고칠 곳이 1개 있어요")).toBeVisible();
    await expect(row(page, 5).getByTestId("segment-issues")).toContainText("문장이 비어 있어요");
    await row(page, 5).getByTestId("segment-text").fill("마지막에 덧붙인 문장입니다.");
    await expect(row(page, 5).getByTestId("segment-issues")).toHaveCount(0);

    await page.getByTestId("save-button").click();
    await expectSaved(page, 2);

    const expected = ["오늘 인터뷰에", "응해 주셔서 감사합니다.", F03_SEGMENTS[1]!.text, `${F03_SEGMENTS[3]!.text} ${F03_SEGMENTS[4]!.text}`, "마지막에 덧붙인 문장입니다."];
    const check = async () => {
      await expect(page.getByTestId("segment-row")).toHaveCount(5);
      for (let i = 0; i < expected.length; i++) await expect(row(page, i + 1).getByTestId("segment-text")).toHaveValue(expected[i]!);
      await expandAll(page);
      await expect(row(page, 1).getByTestId("segment-end")).toHaveValue("00:00.88");
      await expect(row(page, 4).getByTestId("segment-end")).toHaveValue("00:11.00");
    };
    await check();
    await page.reload();
    await check();

    const t = (await (await request.get(`/api/media/${s.media!.id}/transcript`)).json()).transcript;
    expect(t.segments.map((x: { text: string }) => x.text)).toEqual(expected);
    // 나눈 앞부분·합친 문장은 원래 id 를 유지한다 (근거 링크 보존)
    expect(t.segments[0].id).toBe(s.transcript!.segments[0]!.id);
    expect(t.segments[3].id).toBe(s.transcript!.segments[3]!.id);
  });

  test("플레이어: 재생·이동하고 현재 재생 위치를 시작·끝 시간으로 지정해 저장한다", async ({ page, request }) => {
    const s = await seed(request, { title: "F03 플레이어 시간", audioFixture: "jfk-speech.mp3", segments: F03_SEGMENTS });
    await openEditor(page, s.project.id);
    await expect(page.getByTestId("waveform")).toBeVisible();

    // 실제 재생 (헤드리스 Chromium 에서도 시간이 흐른다)
    const toggle = page.getByTestId("player-toggle");
    await toggle.click();
    await expect(toggle).toHaveAttribute("data-playing", "true");
    await expect.poll(async () => parseClock(await page.getByTestId("player-time").textContent()), { timeout: 15_000 }).toBeGreaterThan(400);
    await expect(row(page, 1)).toHaveAttribute("data-active-segment", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("data-playing", "false");

    // 재생 위치 막대: Home → →×3 = 3초
    const seek = page.getByTestId("player-seek");
    await seek.focus();
    await page.keyboard.press("Home");
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("player-time")).toHaveText("00:03.00");
    await expect(row(page, 2)).toHaveAttribute("data-active-segment", "true");

    // '현재 재생 위치를…' 버튼은 문장을 펼쳤을 때만 나온다
    await expect(page.getByRole("button", { name: "현재 재생 위치를 1번 문장 끝 시간으로" })).toHaveCount(0);
    await expand(page, 1);
    await page.getByRole("button", { name: "현재 재생 위치를 1번 문장 끝 시간으로" }).click();
    await expect(row(page, 1).getByTestId("segment-end")).toHaveValue("00:03.00");
    // 앞 문장 끝(3초)이 2번 문장 시작(2.5초)보다 늦으므로 겹침 경고(저장은 가능)
    await expect(row(page, 2).getByTestId("segment-issues")).toContainText("앞 문장과 0.5초 겹쳐요");

    // +5초 → 8초 → 4번 문장 시작으로
    await page.getByRole("button", { name: "5초 앞으로" }).click();
    await expect(page.getByTestId("player-time")).toHaveText("00:08.00");
    await expand(page, 4);
    await page.getByRole("button", { name: "현재 재생 위치를 4번 문장 시작 시간으로" }).click();
    await expect(row(page, 4).getByTestId("segment-start")).toHaveValue("00:08.00");

    // 파형을 누르면 그 위치로 이동한다
    const wave = page.getByTestId("waveform");
    const box = (await wave.boundingBox())!;
    await wave.click({ position: { x: box.width * 0.5, y: box.height / 2 } });
    await expect.poll(async () => parseClock(await page.getByTestId("player-time").textContent())).toBeGreaterThan(4500);
    await expect.poll(async () => parseClock(await page.getByTestId("player-time").textContent())).toBeLessThan(6500);

    // ▶ 이 문장부터 재생
    await page.getByRole("button", { name: "3번 문장부터 재생" }).click();
    await expect(toggle).toHaveAttribute("data-playing", "true");
    await expect(row(page, 3)).toHaveAttribute("data-active-segment", "true");
    await toggle.click();

    // 속도 바꾸기
    await page.getByRole("combobox", { name: "재생 속도" }).click();
    await page.getByRole("option", { name: "1.5×" }).click();
    await expect.poll(() => page.evaluate(() => document.querySelector("audio")!.playbackRate)).toBe(1.5);

    await page.getByTestId("save-button").click();
    await expectSaved(page, 2);
    await page.reload();
    await expandAll(page);
    await expect(row(page, 1).getByTestId("segment-end")).toHaveValue("00:03.00");
    await expect(row(page, 4).getByTestId("segment-start")).toHaveValue("00:08.00");
  });

  test("잘못된 시간은 그 자리에서 알려 주고 저장을 막는다 (겹침은 경고만)", async ({ page, request }) => {
    const s = await seed(request, { title: "F03 시간 검증", audioFixture: "jfk-speech.mp3", segments: F03_SEGMENTS });
    await openEditor(page, s.project.id);
    const r1 = await expand(page, 1);
    await typeTime(r1.getByTestId("segment-start"), "abc");
    await expect(r1.getByTestId("segment-issues")).toContainText("시간 형식이 맞지 않아요");
    await expect(r1.getByTestId("segment-start")).toHaveAttribute("aria-invalid", "true");
    await page.getByTestId("save-button").click();
    await expect(page.getByText("시간 형식이 맞지 않는 칸이 있어요. 고친 뒤 저장해 주세요")).toBeVisible();
    // Esc = 원래 값으로
    await r1.getByTestId("segment-start").press("Escape");
    await expect(r1.getByTestId("segment-start")).toHaveValue("00:00.00");
    await expect(r1.getByTestId("segment-issues")).toHaveCount(0);

    // 끝 < 시작 → 저장 불가
    const r2 = await expand(page, 2);
    await typeTime(r2.getByTestId("segment-end"), "00:01.00");
    await expect(r2.getByTestId("segment-issues")).toContainText("끝 시간이 시작 시간보다 빨라요");
    await expect(page.getByTestId("error-count")).toContainText("1개");
    await page.getByTestId("save-button").click();
    await expect(page.getByText("저장하기 전에 고칠 곳이 1개 있어요")).toBeVisible();
    // 녹음 길이(11초)를 넘는 시간
    await typeTime(r2.getByTestId("segment-end"), "1:20");
    await expect(r2.getByTestId("segment-issues")).toContainText("녹음 길이(00:11)를 넘어요");
    await typeTime(r2.getByTestId("segment-end"), "00:05.20");
    await expect(r2.getByTestId("segment-issues")).toHaveCount(0);
    await expect(page.getByTestId("dirty-status")).toContainText("모든 변경 저장됨");

    // 겹침은 경고 — 저장은 된다
    await expand(page, 3);
    await typeTime(row(page, 3).getByTestId("segment-start"), "00:05.00");
    await expect(row(page, 3).getByTestId("segment-issues")).toContainText("앞 문장과 0.2초 겹쳐요");
    await expect(page.getByTestId("warning-count")).toBeVisible();
    await page.getByTestId("save-button").click();
    await expectSaved(page, 2);
    const t = (await (await request.get(`/api/media/${s.media!.id}/transcript`)).json()).transcript;
    expect(t.segments[2].startMs).toBe(5000);

    // 순서가 어긋나면 안내 + 시간순 정렬
    await expect(page.getByTestId("order-warning")).toHaveCount(0);
    await expand(page, 5);
    await typeTime(row(page, 5).getByTestId("segment-start"), "00:01.00");
    await expect(row(page, 5).getByTestId("segment-issues")).toContainText("앞 문장보다 먼저 시작해요");
    await expect(page.getByTestId("order-warning")).toBeVisible();
    await page.getByRole("button", { name: "시간순으로 정렬" }).click();
    await expect(row(page, 2).getByTestId("segment-text")).toHaveValue(F03_SEGMENTS[4]!.text);
    await expect(page.getByTestId("order-warning")).toHaveCount(0);
    await page.getByTestId("save-button").click();
    await expectSaved(page, 3);
    await page.reload();
    await expect(row(page, 2).getByTestId("segment-text")).toHaveValue(F03_SEGMENTS[4]!.text);
    await expand(page, 2);
    await expect(row(page, 2).getByTestId("segment-start")).toHaveValue("00:01.00");
  });

  test("찾기·바꾸기와 화자 일괄 변경 후 저장", async ({ page, request }) => {
    const s = await seed(request, { title: "F03 찾기 화자", audioFixture: "jfk-speech.mp3", segments: F03_SEGMENTS });
    await openEditor(page, s.project.id);

    await page.getByTestId("editor-search").fill("공방");
    await expect(page.getByTestId("search-count")).toHaveText("1/2");
    await expect(page.locator('[data-testid="segment-row"] mark')).toHaveCount(2);
    await expect(row(page, 2).locator("mark[data-current]")).toHaveCount(1);
    await page.getByTestId("editor-search").press("Enter");
    await expect(page.getByTestId("search-count")).toHaveText("2/2");
    await expect(row(page, 5).locator("mark[data-current]")).toHaveCount(1);

    await page.getByRole("button", { name: "찾아 바꾸기" }).click();
    await page.getByTestId("editor-replace").fill("작업실");
    await page.getByRole("button", { name: "모두 바꾸기" }).click();
    await expect(page.getByText("2곳을 바꿨어요")).toBeVisible();
    await expect(row(page, 2).getByTestId("segment-text")).toHaveValue(/지역 작업실들이/);
    await expect(row(page, 5).getByTestId("segment-text")).toHaveValue("지금은 입점 작업실이 120곳입니다.");
    await expect(page.getByTestId("search-count")).toHaveText("없음");

    await page.getByRole("button", { name: "화자 이름", exact: true }).click();
    const dlg = page.getByRole("dialog", { name: "화자 이름" });
    await expect(dlg.getByTestId("speaker-list")).toContainText("김대표");
    await expect(dlg.getByTestId("speaker-list")).toContainText("문장 3개");
    await dlg.getByLabel("김대표 새 이름").fill("김민지 대표");
    await dlg.getByRole("button", { name: "김대표 이름 바꾸기" }).click();
    await expect(page.getByText("문장 3개의 화자를 '김민지 대표'로 바꿨어요")).toBeVisible();
    await dlg.getByRole("button", { name: "닫기" }).first().click();
    // 읽기 모드의 화자 이름에 바로 보인다
    for (const n of [2, 4, 5]) await expect(row(page, n).getByTestId("segment-speaker-label")).toHaveText("김민지 대표");

    // 화자 칸 목록에서 고르기 (문장을 펼쳐야 화자 칸이 나온다)
    await expand(page, 1);
    const sp = row(page, 1).getByTestId("segment-speaker");
    await sp.click();
    await page.getByRole("option", { name: "김민지 대표" }).click();
    await expect(sp).toHaveValue("김민지 대표");

    await page.getByTestId("save-button").click();
    await expectSaved(page, 2);
    await page.reload();
    await expect(row(page, 1).getByTestId("segment-speaker-label")).toHaveText("김민지 대표");
    await expandAll(page);
    await expect(row(page, 1).getByTestId("segment-speaker")).toHaveValue("김민지 대표");
    await expect(row(page, 5).getByTestId("segment-text")).toHaveValue("지금은 입점 작업실이 120곳입니다.");
  });

  test("저장 전 수정은 탭을 옮겨도 남아 있고, 실행 취소로 되돌릴 수 있다", async ({ page, request }) => {
    const s = await seed(request, { title: "F03 초안 유지", audioFixture: "jfk-speech.mp3", segments: F03_SEGMENTS });
    await openEditor(page, s.project.id);
    await row(page, 1).getByTestId("segment-text").fill("아직 저장하지 않은 문장");
    await expect(page.getByTestId("dirty-status")).toContainText(UNSAVED_1);
    await page.getByTestId("tab-files").click();
    // (작업공간이 이동 확인 창을 띄우도록 연결된 경우) 저장하지 않고 이동
    const leave = page.getByTestId("leave-dialog");
    await expect(page.getByTestId("media-list").or(leave)).toBeVisible();
    if (await leave.isVisible()) await leave.getByRole("button", { name: "저장하지 않고 이동" }).click();
    await expect(page.getByTestId("media-list")).toBeVisible();
    await page.getByTestId("tab-editor").click();
    await expect(row(page, 1).getByTestId("segment-text")).toHaveValue("아직 저장하지 않은 문장");
    await expect(row(page, 1).getByTestId("segment-unsaved")).toBeVisible();

    await page.getByRole("button", { name: "실행 취소" }).click();
    await expect(row(page, 1).getByTestId("segment-text")).toHaveValue(F03_SEGMENTS[0]!.text);
    await expect(page.getByTestId("dirty-status")).toContainText("모든 변경 저장됨");
    // 바뀐 것이 없으면 저장 버튼도 없다
    await expect(page.getByTestId("save-button")).toHaveCount(0);
    await page.getByRole("button", { name: "다시 실행" }).click();
    await expect(row(page, 1).getByTestId("segment-text")).toHaveValue("아직 저장하지 않은 문장");
    await page.getByRole("button", { name: "변경 취소" }).click();
    await expect(row(page, 1).getByTestId("segment-text")).toHaveValue(F03_SEGMENTS[0]!.text);
    // 서버는 그대로 v1
    const t = (await (await request.get(`/api/media/${s.media!.id}/transcript`)).json()).transcript;
    expect(t.version).toBe(1);
  });

  test("키보드: Alt+↑/↓ 문장 이동, Alt+K 재생, Esc 나가기, ? 도움말", async ({ page, request }) => {
    const s = await seed(request, { title: "F03 단축키", audioFixture: "jfk-speech.mp3", segments: F03_SEGMENTS });
    await openEditor(page, s.project.id);
    const t1 = row(page, 1).getByTestId("segment-text");
    await t1.click();
    await page.keyboard.press("Alt+ArrowDown");
    await expect(row(page, 2).getByTestId("segment-text")).toBeFocused();
    await page.keyboard.press("Alt+ArrowDown");
    await expect(row(page, 3).getByTestId("segment-text")).toBeFocused();
    await page.keyboard.press("Alt+ArrowUp");
    await expect(row(page, 2).getByTestId("segment-text")).toBeFocused();
    // 시간 칸에서는 같은 칸끼리 이동 — 다음 문장이 접혀 있으면 펼치면서 간다
    await expand(page, 2);
    await expect(row(page, 3)).not.toHaveAttribute("data-expanded", "true");
    await row(page, 2).getByTestId("segment-start").focus();
    await page.keyboard.press("Alt+ArrowDown");
    await expect(row(page, 3)).toHaveAttribute("data-expanded", "true");
    await expect(row(page, 3).getByTestId("segment-start")).toBeFocused();
    // Enter 는 줄바꿈하지 않는다
    await row(page, 3).getByTestId("segment-text").focus();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await expect(row(page, 3).getByTestId("segment-text")).toHaveValue(F03_SEGMENTS[2]!.text);
    // Alt+K 재생/일시정지
    await page.keyboard.press("Alt+k");
    await expect(page.getByTestId("player-toggle")).toHaveAttribute("data-playing", "true");
    await page.keyboard.press("Alt+k");
    await expect(page.getByTestId("player-toggle")).toHaveAttribute("data-playing", "false");
    // Alt+[ / Alt+] → 현재 재생 위치를 시작/끝 시간으로 (3번 문장 끝 = 6초) — 문장을 펼치지 않아도 된다
    await row(page, 3).hover();
    await row(page, 3).getByTestId("segment-expand").click();
    await expect(row(page, 3)).not.toHaveAttribute("data-expanded", "true");
    await page.getByTestId("player-seek").focus();
    await page.keyboard.press("Home");
    for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("player-time")).toHaveText("00:06.00");
    await row(page, 3).getByTestId("segment-text").focus();
    await page.keyboard.press("Alt+BracketRight");
    await expect(row(page, 3).getByTestId("segment-unsaved")).toBeVisible();
    await page.keyboard.press("Alt+BracketLeft");
    // 접힌 채로 바뀐 시작 시각이 시간 칩에 보인다
    await expect(row(page, 3).getByRole("button", { name: "3번 문장부터 재생" })).toContainText("00:06");
    await expect(row(page, 3)).not.toHaveAttribute("data-expanded", "true");
    await expand(page, 3);
    await expect(row(page, 3).getByTestId("segment-end")).toHaveValue("00:06.00");
    await expect(row(page, 3).getByTestId("segment-start")).toHaveValue("00:06.00");
    // Ctrl+Z (입력 칸 밖) → 실행 취소: 방금 지정한 시작 시간이 되돌아간다
    await page.getByTestId("player-seek").focus();
    await page.keyboard.press("Control+z");
    await expect(row(page, 3).getByTestId("segment-start")).toHaveValue("00:05.20");
    // Esc → 칸에서 나가기, ? → 도움말
    await row(page, 3).getByTestId("segment-text").focus();
    await page.keyboard.press("Escape");
    await expect(row(page, 3).getByTestId("segment-text")).not.toBeFocused();
    await page.keyboard.press("Shift+?");
    await expect(page.getByRole("dialog", { name: "키보드 단축키" })).toBeVisible();
  });

  test("영상 파일도 편집기에서 재생된다 (브라우저가 영상 형식을 못 틀면 추출 오디오로 재생)", async ({ page, request }) => {
    const s = await seed(request, {
      title: "F03 영상",
      audioFixture: "video-with-audio.mp4",
      segments: [
        { startMs: 0, endMs: 1500, speaker: "인터뷰어", text: "영상의 첫 문장입니다." },
        { startMs: 1500, endMs: 3000, speaker: "김대표", text: "영상의 둘째 문장입니다." },
      ],
    });
    await openEditor(page, s.project.id);
    const player = page.getByTestId("editor-player");
    await expect(player).toHaveAttribute("data-ready", "true");
    await expect(player.locator("video, audio")).toHaveCount(1);
    await page.getByTestId("player-toggle").click();
    await expect.poll(async () => parseClock(await page.getByTestId("player-time").textContent()), { timeout: 15_000 }).toBeGreaterThan(200);
    await page.getByTestId("player-toggle").click();
    await expand(page, 2);
    await typeTime(row(page, 2).getByTestId("segment-start"), "00:01.60");
    await page.getByTestId("save-button").click();
    await expectSaved(page, 2);
  });

  test("데모 전사본은 화면에 데모라고 표시한다", async ({ page, request }) => {
    const s = await seed(request, { title: "F03 데모 표시", audioFixture: "jfk-speech.mp3", segments: F03_SEGMENTS, isDemo: true });
    await openEditor(page, s.project.id);
    await expect(page.getByTestId("demo-transcript-banner")).toContainText("데모 결과예요. 실제 받아쓰기가 아니에요.");
    await expect(page.getByTestId("editor-header").locator('[data-demo="true"]')).toBeVisible();
  });

  test("전사문이 없으면 녹음 탭으로 안내한다", async ({ page, request }) => {
    const projectId = await createProjectViaApi(request, "F03 빈 상태");
    await page.goto(`/projects/${projectId}?tab=editor`);
    await expect(page.getByText("아직 전사문이 없어요")).toBeVisible();
    await page.getByRole("button", { name: "녹음 탭으로 가기" }).click();
    await expect(page).toHaveURL(/tab=files/);
  });

  test("읽기·교정 모드: 문장당 기본 조작은 2개 이하이고, 시간·화자 칸은 펼쳤을 때만 나온다", async ({ page, request }) => {
    const s = await seed(request, { title: "F03 읽기 모드", audioFixture: "jfk-speech.mp3", segments: F03_SEGMENTS });
    await openEditor(page, s.project.id);
    await expect(page.getByTestId("segment-row")).toHaveCount(5);
    await page.mouse.move(0, 0);
    await expect(page.getByTestId("segment-start")).toHaveCount(0);
    await expect(page.getByTestId("segment-speaker")).toHaveCount(0);
    await expect(page.getByTestId("save-button")).toHaveCount(0);

    // 지금 눈에 보이는(투명하지 않은) 조작 수 — 시간 칩(재생) + 문장 글
    const visibleControls = (r: Locator) =>
      r.evaluate((el) => [...el.querySelectorAll<HTMLElement>("button, input, textarea, select")].filter((c) => c.checkVisibility({ opacityProperty: true, visibilityProperty: true })).length);
    for (let n = 1; n <= 5; n++) await expect.poll(() => visibleControls(row(page, n))).toBeLessThanOrEqual(2);

    // 마우스를 올리면 '시간·화자 고치기'와 더보기가 나온다
    await row(page, 2).hover();
    await expect.poll(() => visibleControls(row(page, 2))).toBe(4);
    await expect(row(page, 2).getByRole("button", { name: "2번 문장 시간·화자 고치기" })).toBeVisible();
    await expect(row(page, 2).getByRole("button", { name: "2번 문장 메뉴" })).toBeVisible();

    // 한 문장만 펼치기 → 그 문장에만 시간·화자 칸
    await row(page, 2).getByTestId("segment-expand").click();
    await expect(page.getByTestId("segment-start")).toHaveCount(1);
    await expect(row(page, 2).getByTestId("segment-speaker")).toBeVisible();
    await expect(row(page, 2).getByRole("button", { name: "현재 재생 위치를 2번 문장 시작 시간으로" })).toBeVisible();
    // 시간 편집 = 모두 펼치기, 다시 누르면 모두 접기
    await expandAll(page);
    await expect(page.getByTestId("segment-start")).toHaveCount(5);
    await page.getByTestId("expand-all").click();
    await expect(page.getByTestId("segment-start")).toHaveCount(0);

    // 시간 칩을 누르면 그 문장부터 재생
    await row(page, 3).getByRole("button", { name: "3번 문장부터 재생" }).click();
    await expect(page.getByTestId("player-toggle")).toHaveAttribute("data-playing", "true");
    await expect(row(page, 3)).toHaveAttribute("data-active-segment", "true");
    await page.getByTestId("player-toggle").click();
  });

  test("390px 화면에서도 가로 스크롤 없이 편집할 수 있다", async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const s = await seed(request, { title: "F03 모바일", audioFixture: "jfk-speech.mp3", segments: F03_SEGMENTS });
    await openEditor(page, s.project.id);
    await expect(page.getByTestId("segment-row")).toHaveCount(5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await row(page, 3).getByTestId("segment-text").fill("모바일에서 고친 문장입니다.");
    await page.getByTestId("save-button").click();
    await expectSaved(page, 2);
  });
});
