import { test, expect, type Page } from "@playwright/test";
import { createProjectViaApi, resetMocks, SAMPLE_SEGMENTS, seed, setMock } from "./helpers";

/**
 * G1 화면·접근성 — 정보 시트 입력 보존, 로그인(next 검증·오류 안내), 모바일 메뉴, 움직임 줄이기(숫자·캡슐 막대),
 * 상태 칩(받아쓰기 실패·질의 실패), 홈 '확인할 일'·진행 중 작업 링크.
 */

const DEMO = process.env.E2E_LLM_PROVIDER === "demo";
const ORIGIN = `http://127.0.0.1:${process.env.E2E_PORT ?? 3216}`;

async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean, timeoutMs = 60_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (ok(v)) return v;
    if (Date.now() > until) throw new Error(`timeout: ${JSON.stringify(v)}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

test.describe("G1 정보 시트", () => {
  test("저장하지 않은 메모·용어 힌트는 커버를 바꿔도 남고, 저장하면 서버에 들어간다", async ({ page, request }) => {
    const id = await createProjectViaApi(request, "G1 정보 입력 보존");
    await page.goto(`/projects/${id}`);
    await page.getByTestId("open-info").click();
    const sheet = page.getByTestId("info-sheet");
    await expect(sheet).toBeVisible();
    const memo = sheet.getByLabel("메모", { exact: true });
    const glossary = sheet.getByLabel("용어 힌트 (선택)");
    await expect(memo).toBeVisible();
    // 정보 시트는 이름 칸으로 초점을 빼앗지 않는다
    await expect(sheet.locator("#pf-title")).not.toBeFocused();

    await memo.fill("목적: 창업 배경 확인");
    await glossary.fill("스튜디오1216, 053메타");
    const save = sheet.getByRole("button", { name: "저장", exact: true });
    await expect(save).toBeEnabled();

    await sheet.getByRole("radio", { name: "교정 연필" }).click();
    await expect(page.getByText(/커버를 바꿨어요/)).toBeVisible();
    await expect(sheet.getByRole("radio", { name: "교정 연필" })).toHaveAttribute("aria-checked", "true");
    await expect(memo).toHaveValue("목적: 창업 배경 확인");
    await expect(glossary).toHaveValue("스튜디오1216, 053메타");
    await expect(save).toBeEnabled();

    await save.click();
    await expect(page.getByText(/저장했어요/)).toBeVisible();
    await expect(save).toBeDisabled();
    await expect(memo).toHaveValue("목적: 창업 배경 확인");
    const p = (await (await request.get(`/api/projects/${id}`)).json()).project as { description: string; glossary: string; coverPreset: string };
    expect([p.description, p.glossary, p.coverPreset]).toEqual(["목적: 창업 배경 확인", "스튜디오1216, 053메타", "pencil"]);

    // 예전 주소 ?tab=overview 도 같은 정보 시트로 열린다
    await page.goto(`/projects/${id}?tab=overview`);
    await expect(page.getByTestId("info-sheet")).toBeVisible();
    await expect(page.getByTestId("info-sheet").getByLabel("메모", { exact: true })).toHaveValue("목적: 창업 배경 확인");
  });
});

test.describe("G1 로그인 화면", () => {
  async function submit(page: Page, next: string) {
    const external: string[] = [];
    page.on("request", (r) => {
      if (!r.url().startsWith(ORIGIN)) external.push(r.url());
    });
    await page.goto(`/login?next=${next}`);
    await page.getByLabel("접근 비밀번호").fill("anything");
    await page.getByRole("button", { name: "로그인" }).click();
    return external;
  }

  for (const next of ["%2F%5Cexample.org%2Fx", "%2F%5C%2Fexample.org%2Fz", "%2F%09%2Fexample.org%2Fy", "%2F%2Fexample.org", "https%3A%2F%2Fexample.org"]) {
    test(`next=${next} 로 다른 사이트로 가지 않는다`, async ({ page }) => {
      const external = await submit(page, next);
      await page.waitForURL((u) => u.origin === ORIGIN && u.pathname === "/", { timeout: 15_000 });
      await page.waitForTimeout(500);
      expect(new URL(page.url()).origin).toBe(ORIGIN);
      expect(external.filter((u) => u.includes("example.org"))).toEqual([]);
    });
  }

  test("같은 출처의 next 경로로는 그대로 돌아간다", async ({ page }) => {
    await submit(page, encodeURIComponent("/projects?q=%EA%B9%80"));
    await page.waitForURL((u) => u.pathname === "/projects", { timeout: 15_000 });
    expect(new URL(page.url()).search).toBe("?q=%EA%B9%80");
  });

  test("비밀번호가 틀리면 오류가 읽히고(role=alert, aria-describedby) 초점이 비밀번호 칸으로 돌아온다", async ({ page }) => {
    await page.route("**/api/auth/login", (route) =>
      route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "BAD_PASSWORD", message: "비밀번호가 맞지 않아요." } }) }),
    );
    await page.goto("/login");
    const input = page.getByLabel("접근 비밀번호");
    await input.fill("wrong");
    await page.getByRole("button", { name: "로그인" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "비밀번호가 맞지 않아요." })).toBeVisible();
    await expect(input).toHaveAttribute("aria-describedby", "password-error");
    await expect(page.locator("#password-error")).toHaveAttribute("role", "alert");
    await expect(page.locator("#password-error")).toHaveText("비밀번호가 맞지 않아요.");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(input).toBeFocused();
    // 다시 입력하기 쉽게 내용이 선택되어 있다
    expect(await input.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 5]);
  });
});

test.describe("G1 모바일 메뉴 (390px)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("열면 초점이 메뉴 안으로, Tab 은 메뉴 안에서만 돌고, Esc 로 닫히면 '메뉴 열기'로 돌아온다", async ({ page }) => {
    await page.goto("/projects");
    const trigger = page.getByRole("button", { name: "메뉴 열기" });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "메뉴" });
    await expect(dialog).toBeVisible();
    const inside = () => page.evaluate(() => Boolean(document.activeElement?.closest("[role=dialog]")));
    await expect.poll(inside).toBe(true);
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press("Tab");
      expect(await inside(), `Tab ${i + 1}`).toBe(true);
    }
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Shift+Tab");
      expect(await inside(), `Shift+Tab ${i + 1}`).toBe(true);
    }
    // 뒤쪽 화면은 메뉴가 열린 동안 보조 기술에서 숨겨진다
    expect(await page.evaluate(() => Boolean(document.querySelector("main")?.closest("[aria-hidden=true]")))).toBe(true);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();

    // 메뉴의 링크로 이동하면 닫힌다
    await trigger.click();
    await dialog.getByRole("link", { name: "설정", exact: true }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("heading", { name: "설정", exact: true, level: 1 })).toBeVisible();
  });
});

/** 캡슐 막대(처리 중 표시) 하나를 잠깐 붙여 계산된 애니메이션 반복 횟수를 읽는다 — 화면에 처리 중 작업이 없어도 같은 규칙을 확인 */
async function liveBarIterationCount(page: Page): Promise<string> {
  return page.evaluate(() => {
    const host = document.createElement("span");
    host.className = "capsule-bars";
    host.dataset.live = "true";
    const bar = document.createElement("span");
    host.appendChild(bar);
    document.body.appendChild(host);
    const value = getComputedStyle(bar).animationIterationCount;
    host.remove();
    return value;
  });
}

/** 홈 첫 숫자(인터뷰 수)가 화면에 쓰인 값을 차례로 기록한다 */
async function recordFirstStat(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __statSeen: string[] };
    w.__statSeen = [];
    new MutationObserver(() => {
      const el = document.querySelector('[data-testid="stat-value"]');
      const text = el?.textContent ?? "";
      if (el && text && w.__statSeen.at(-1) !== text) w.__statSeen.push(text);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  return () => page.evaluate(() => (window as unknown as { __statSeen: string[] }).__statSeen);
}

test.describe("G1 움직임 줄이기", () => {
  test("움직임 줄이기 설정이면 홈 숫자는 세지 않고 바로 최종값, 캡슐 막대는 멈추고, 장식 영상은 없다", async ({ page, request }) => {
    await createProjectViaApi(request, "G1 숫자 확인");
    const seen = await recordFirstStat(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const stat = page.getByTestId("stat-value").first();
    await expect(stat).toBeVisible();
    const value = await stat.getAttribute("data-value");
    expect(Number(value)).toBeGreaterThan(0);
    await expect(stat).toHaveText(value!);
    await expect(stat).not.toHaveAttribute("data-counting", "true");
    await page.waitForTimeout(900);
    // 처음부터 끝까지 최종값만 보였다 (0이나 중간값이 지나가지 않음)
    expect(await seen()).toEqual([value]);
    expect(await liveBarIterationCount(page)).toBe("1");
    await expect(page.locator("video")).toHaveCount(0);

    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "로그인" })).toBeVisible();
    await expect(page.locator("video")).toHaveCount(0);
  });

  test("움직임을 허용하면 홈 숫자는 처음 한 번 0에서 올라가 최종값에서 멈추고, 캡슐 막대는 반복해서 움직인다", async ({ page, request }) => {
    await createProjectViaApi(request, "G1 숫자 확인");
    const seen = await recordFirstStat(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    const stat = page.getByTestId("stat-value").first();
    await expect(stat).toBeVisible();
    const value = (await stat.getAttribute("data-value"))!;
    expect(Number(value)).toBeGreaterThan(0);
    await expect(stat).toHaveText(value, { timeout: 3_000 });
    await expect(stat).not.toHaveAttribute("data-counting", "true");
    const values = await seen();
    expect(values[0]).toBe("0");
    expect(values.at(-1)).toBe(value);
    expect(await liveBarIterationCount(page)).toBe("infinite");
    // 대시보드 장식 영상(히어로)은 없앴다
    await expect(page.locator("video")).toHaveCount(0);
  });
});

test.describe("G1 상태 칩·홈 링크", () => {
  test.beforeEach(async ({ request }) => {
    await resetMocks(request);
  });

  test("받아쓰기가 실패만 했다면 상태 칩은 '받아쓰기 실패'이고, 목록 칩과 홈 '확인할 일'도 같은 말로 녹음 탭을 가리킨다", async ({ page, request }) => {
    const s = await seed(request, { title: "G1 상태 받아쓰기 실패", audioFixture: "jfk-speech.mp3" });
    await setMock(request, { service: "stt", mode: "auth_error" });
    expect((await request.post(`/api/media/${s.media!.id}/transcribe`, { data: { provider: "openai" } })).ok()).toBeTruthy();
    await waitFor(
      async () => ((await (await request.get(`/api/media/${s.media!.id}`)).json()).media as { transcription: { status: string } }).transcription.status,
      (st) => st === "failed",
    );
    await page.goto(`/projects/${s.project.id}?tab=editor`);
    await expect(page.getByTestId("project-stage")).toHaveText("받아쓰기 실패");
    // 다음 할 일 버튼 하나 — 녹음 탭에서 다시 받아쓰기
    const next = page.getByTestId("next-step");
    await expect(next).toContainText("다시 받아쓰기");
    await next.click();
    await expect(page).toHaveURL(new RegExp(`/projects/${s.project.id}\\?tab=files$`));
    await expect(page.getByTestId("project-stage")).toHaveText("받아쓰기 실패");

    await page.goto("/projects");
    await expect(page.getByTestId("project-card").filter({ hasText: "G1 상태 받아쓰기 실패" }).getByTestId("stage-badge")).toHaveText("받아쓰기 실패");

    await page.goto("/");
    const todo = page.getByTestId("todo-stt-failed");
    await expect(todo).toContainText("받아쓰기 실패");
    await expect(todo).toHaveAttribute("href", /^\/projects\/pj_[A-Za-z0-9]+\?tab=files$/);
  });

  test("질의가 실패만 했다면 질문하기 기록은 '실패'로 남고 답처럼 보이지 않으며, 상태 칩도 완료로 바뀌지 않는다", async ({ page, request }) => {
    test.skip(DEMO, "데모 모드는 외부 AI 를 호출하지 않는다");
    const s = await seed(request, { title: "G1 상태 질의 실패", segments: SAMPLE_SEGMENTS });
    await setMock(request, { service: "anthropic", mode: "auth_error" });
    const res = await request.post(`/api/projects/${s.project.id}/qa`, { data: { presetKey: "claims" } });
    expect(res.ok(), await res.text()).toBeTruthy();
    await waitFor(
      async () => ((await (await request.get(`/api/projects/${s.project.id}`)).json()).project as { stats: { qaFailedCount: number } }).stats.qaFailedCount,
      (n) => n === 1,
    );
    // 예전 주소 ?tab=qa 는 정리 탭 + 질문하기
    await page.goto(`/projects/${s.project.id}?tab=qa`);
    await expect(page.getByTestId("tab-drafts")).toHaveAttribute("data-state", "active");
    const entry = page.getByTestId("qa-entry").first();
    await expect(entry).toHaveAttribute("data-status", "failed");
    await expect(entry).toContainText("답을 만들지 못했어요");
    await expect(entry.getByTestId("qa-answer")).toHaveCount(0);
    // 전사문만 있고 정리 전 — 질의 실패가 '검토 완료'나 '내보냄'으로 보이지 않는다
    await expect(page.getByTestId("project-stage")).toHaveText("전사문 검토");
  });

  test("홈의 진행 중인 정리 작업을 누르면 정리 탭으로 간다", async ({ page, request }) => {
    test.skip(DEMO, "데모 정리는 바로 끝나 진행 중 작업이 남지 않는다");
    await setMock(request, { service: "anthropic", mode: "ok", delayMs: 20_000 });
    const s = await seed(request, { title: "G1 홈 작업 링크", segments: SAMPLE_SEGMENTS });
    const started = await request.post(`/api/projects/${s.project.id}/drafts`, { data: {} });
    expect(started.status(), await started.text()).toBe(202);
    try {
      await page.goto("/");
      const card = page.getByTestId("active-job").filter({ hasText: "G1 홈 작업 링크" });
      await expect(card).toHaveAttribute("data-job-type", "ai_drafts");
      await expect(card).toContainText("정리");
      await expect(card).toHaveAttribute("href", `/projects/${s.project.id}?tab=drafts`);
      await card.click();
      await expect(page).toHaveURL(new RegExp(`/projects/${s.project.id}\\?tab=drafts$`));
      await expect(page.getByTestId("tab-drafts")).toHaveAttribute("data-state", "active");
    } finally {
      const jobs = (await (await request.get(`/api/projects/${s.project.id}/jobs`)).json()) as { jobs: Array<{ id: string; status: string }> };
      for (const j of jobs.jobs.filter((x) => x.status === "queued" || x.status === "processing")) await request.post(`/api/jobs/${j.id}/cancel`);
      await resetMocks(request);
    }
  });
});
