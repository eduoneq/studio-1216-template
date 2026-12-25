import { test, expect } from "@playwright/test";
import { mediaRow, resetMocks, seed } from "./helpers";

/**
 * S12-F02 브라우저 Whisper (무료·외부 STT 서비스로 음성을 보내지 않음, 원본은 이 서버에 보관) — 실제 음성 인식.
 * transformers.js + ONNX Runtime Web(WASM) 로 onnx-community/whisper-tiny 를 내려받아
 * tests/fixtures/jfk-speech.mp3 ("...ask not what your country can do for you...")를 전사한다.
 * 모델은 huggingface.co 에서 내려받는다 — 접속할 수 없는 환경이면 이유를 남기고 건너뛴다.
 */
test.describe("S12-F02 브라우저 Whisper", () => {
  test("whisper-tiny 로 실제 음성을 전사하고 진행 상황(모델 내려받기·전사 %)을 보여 준다", async ({ page, request }) => {
    test.setTimeout(600_000);
    await resetMocks(request);
    const s = await seed(request, { title: "F02 브라우저 Whisper 검수", audioFixture: "jfk-speech.mp3" });
    await page.goto(`/projects/${s.project.id}?tab=files`);

    // 브라우저에서 huggingface.co 에 닿는지 먼저 확인 (모델 파일 출처)
    const reachable = await page.evaluate(async () => {
      try {
        const r = await fetch("https://huggingface.co/onnx-community/whisper-tiny/resolve/main/config.json", { cache: "no-store" });
        return r.ok;
      } catch {
        return false;
      }
    });
    test.skip(!reachable, "브라우저에서 huggingface.co 에 접속할 수 없어 Whisper 모델을 내려받을 수 없습니다(네트워크 제한).");

    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));

    const row = mediaRow(page, "jfk-speech.mp3");
    // 방법·모델·언어는 더보기 메뉴의 '설정을 골라 받아쓰기'(고급 설정)에서 고른다
    await row.getByRole("button", { name: "녹음 메뉴" }).click();
    await page.getByRole("menuitem", { name: "설정을 골라 받아쓰기" }).click();
    const dialog = page.getByTestId("start-transcription-dialog");
    await dialog.getByTestId("stt-provider-browser").click();
    await expect(dialog).toContainText("탭을 닫거나 새로고침하면 받아쓰기가 멈춰요");
    await dialog.getByRole("combobox", { name: "브라우저 Whisper 모델" }).click();
    await page.getByRole("option", { name: /Whisper Tiny/ }).click();
    await dialog.getByRole("combobox", { name: "받아쓰기 언어" }).click();
    await page.getByRole("option", { name: "영어", exact: true }).click();
    await dialog.getByTestId("start-transcription-submit").click();

    // 진행 상황: 받아쓰는 중이에요 · %, 모델 내려받기 %, 탭을 닫으면 멈춘다는 안내
    const progress = row.getByTestId("browser-progress");
    await expect(progress).toBeVisible({ timeout: 30_000 });
    await expect(progress).toContainText("받아쓰는 중이에요");
    await expect(progress).toContainText("탭을 닫으면 멈춰요");
    await expect(progress.getByTestId("browser-download-pct")).toContainText("%");
    await expect(row.getByTestId("transcription")).toHaveAttribute("data-state", "processing");

    // 서버 작업도 처리 중으로 보고된다(생존 신호)
    await expect
      .poll(async () => {
        const jobs = (await (await request.get(`/api/projects/${s.project.id}/jobs`)).json()).jobs as Array<{ provider: string; status: string; stage: string | null }>;
        return jobs.find((j) => j.provider === "browser")?.stage ?? "";
      }, { timeout: 120_000 })
      .toMatch(/브라우저/);

    await expect(row).toHaveAttribute("data-transcription", "completed", { timeout: 540_000 });
    await expect(row.getByTestId("transcript-summary")).toContainText("브라우저 Whisper");
    await expect(row.getByTestId("transcript-summary")).toContainText("whisper-tiny");
    await expect(row.getByTestId("transcript-preview")).toContainText(/country/i);

    const t = await (await request.get(`/api/media/${s.media!.id}/transcript`)).json();
    const text = (t.transcript.segments as Array<{ text: string }>).map((x) => x.text).join(" ");
    console.log(`[browser whisper] ${text}`);
    expect(text.toLowerCase()).toContain("ask not what your country can do for you");
    expect(t.transcript.source).toBe("browser");
    expect(t.transcript.hasTimestamps).toBe(true);
    expect(errors).toEqual([]);
  });
});
