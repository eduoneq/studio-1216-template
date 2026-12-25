import { test, expect, type Page } from "@playwright/test";
import { createProjectViaUi, mediaRow, uploadFiles } from "./helpers";

/** 녹음 탭 '고급 설정'을 펼쳐 '올리면 바로 받아쓰기'를 켜거나 끈다 (올리기 전에 고를 것은 기본 0개) */
async function setAutoTranscribe(page: Page, on: boolean) {
  const advanced = page.getByTestId("upload-advanced");
  await advanced.getByRole("button", { name: "고급 설정" }).click();
  const auto = advanced.getByRole("switch", { name: "올리면 바로 받아쓰기" });
  if (((await auto.getAttribute("aria-checked")) === "true") !== on) await auto.click();
  await expect(auto).toHaveAttribute("aria-checked", on ? "true" : "false");
}

/**
 * S12-F01 인터뷰 녹음(음성·영상 파일) 올리기
 * 검수 기준: 녹음이 인터뷰의 녹음 목록에 보이고, 실패 항목은 이유가 화면에 남는다.
 */
test.describe("S12-F01 파일 입력", () => {
  test("음성·영상 파일이 녹음 목록에 보이고 준비가 끝난다", async ({ page }) => {
    await createProjectViaUi(page, "F01 업로드 검수");
    // 빈 인터뷰: 빈 상태 그림과 '녹음 고르기'가 있는 끌어 놓기 영역
    await expect(page.getByTestId("upload-dropzone")).toContainText("아직 녹음이 없어요");
    await expect(page.getByTestId("upload-dropzone").getByRole("button", { name: "녹음 고르기" })).toBeVisible();
    // 자동 받아쓰기는 끄고 올리기만 검증
    await setAutoTranscribe(page, false);
    await uploadFiles(page, ["tone-3s.wav", "video-with-audio.mp4"]);

    const audio = mediaRow(page, "tone-3s.wav");
    const video = mediaRow(page, "video-with-audio.mp4");
    await expect(audio).toBeVisible();
    await expect(video).toBeVisible();
    await expect(audio).toHaveAttribute("data-status", "ready", { timeout: 60_000 });
    await expect(video).toHaveAttribute("data-status", "ready", { timeout: 60_000 });
    await expect(audio).toContainText("3초");
    await expect(video).toContainText("영상");

    // 받아쓰기 전 상태와 버튼 하나(받아쓰기 시작)
    await expect(audio).toContainText("받아쓰기 전");
    await expect(audio.getByTestId("transcribe-start")).toHaveText(/받아쓰기 시작/);

    // 다시 열어도 목록에 남아 있다
    await page.reload();
    await expect(mediaRow(page, "tone-3s.wav")).toHaveAttribute("data-status", "ready");
    await expect(mediaRow(page, "video-with-audio.mp4")).toHaveAttribute("data-status", "ready");
  });

  test("실패한 파일은 사유와 함께 목록에 남는다 (새로고침 후에도)", async ({ page }) => {
    await createProjectViaUi(page, "F01 실패 사유 검수");
    await uploadFiles(page, ["not-media.txt", "video-noaudio.mp4", "corrupt.mp3"]);

    const txt = mediaRow(page, "not-media.txt");
    const noAudio = mediaRow(page, "video-noaudio.mp4");
    const corrupt = mediaRow(page, "corrupt.mp3");

    await expect(txt).toHaveAttribute("data-status", "failed");
    await expect(txt.getByRole("alert")).toContainText("지원하지 않는 파일 형식");
    await expect(noAudio).toHaveAttribute("data-status", "failed", { timeout: 60_000 });
    await expect(noAudio.getByRole("alert")).toContainText("소리가 없어요");
    await expect(corrupt).toHaveAttribute("data-status", "failed", { timeout: 60_000 });
    await expect(corrupt.getByRole("alert")).toContainText("녹음을 읽지 못했어요");

    await page.reload();
    await expect(mediaRow(page, "not-media.txt").getByRole("alert")).toContainText("지원하지 않는 파일 형식");
    await expect(mediaRow(page, "video-noaudio.mp4").getByRole("alert")).toContainText("소리가 없어요");
    await expect(mediaRow(page, "corrupt.mp3").getByRole("alert")).toContainText("녹음을 읽지 못했어요");

    // 대시보드·프로젝트 카드에도 실패 건수가 보인다
    await page.goto("/projects");
    await expect(page.getByRole("link", { name: /F01 실패 사유 검수/ })).toContainText("실패 3");
  });
});
