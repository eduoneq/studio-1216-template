import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { createProjectViaUi, mediaRow, resetMocks, uploadFiles } from "./helpers";

/**
 * 통합 시나리오 — 명세의 진행 순서(S12-F01 → F06)를 화면에서 한 번에 따라간다.
 * 기능별 스펙이 각자 검증한 계약(딥링크·문장 ID 유지·근거 버전)이 서로 맞물리는지 확인하는 것이 목적이다.
 */

function parseMs(v: string): number {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(v.trim());
  if (!m) throw new Error(`bad time ${v}`);
  return ((Number(m[1] ?? 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number((m[4] ?? "0").padEnd(3, "0"));
}

function fmt(ms: number): string {
  const s = Math.floor(ms / 1000);
  const cs = Math.floor((ms % 1000) / 10);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

async function goTab(page: Page, id: "files" | "editor" | "drafts" | "archive") {
  await page.getByTestId(`tab-${id}`).click();
  await expect(page).toHaveURL(new RegExp(`tab=${id}`));
}

test("전체 흐름: 녹음 올리기 → 바로 받아쓰기 → 고치기·저장 → 정리 → 질문하기 → 근거 문장으로 이동 → 내보내기·다시 열기", async ({ page, request }) => {
  test.setTimeout(240_000);
  await resetMocks(request);

  // ── S12-F01 녹음 올리기 + S12-F02 바로 받아쓰기 (기본값: 올리면 바로 받아쓰기 켬 — 고급 설정 안) ──
  const projectId = await createProjectViaUi(page, "통합 흐름 검수");
  await page.getByTestId("upload-advanced").getByRole("button", { name: "고급 설정" }).click();
  await expect(page.getByRole("switch", { name: "올리면 바로 받아쓰기" })).toHaveAttribute("aria-checked", "true");
  await uploadFiles(page, ["jfk-speech.mp3"]);
  const row = mediaRow(page, "jfk-speech.mp3");
  await expect(row).toHaveAttribute("data-status", "ready", { timeout: 60_000 });
  await expect(row).toHaveAttribute("data-transcription", "completed", { timeout: 90_000 });
  await expect(row.getByTestId("transcript-summary")).toContainText(/문장 \d+개 · Mock Whisper/);

  // ── S12-F03 전사문 고치기·저장·시간 (시간 칸은 문장을 펼쳤을 때만 보인다) ──
  await row.getByTestId("open-editor").click();
  await expect(page).toHaveURL(/tab=editor/);
  await expect(page.getByTestId("transcript-editor")).toBeVisible();
  // 편집기 머리글도 파일·전사 탭과 같은 표시 이름 (내부 id·언어 코드가 아님)
  await expect(page.getByTestId("editor-meta")).toContainText("Mock Whisper · whisper-1 · 한국어");
  await expect(page.getByTestId("editor-meta")).not.toContainText("OpenAI 호환 STT");
  const target = page.getByTestId("segment-row").nth(1);
  const segmentId = await target.getAttribute("data-segment-id");
  expect(segmentId).toBeTruthy();
  await target.hover();
  await target.getByTestId("segment-expand").click();
  const startIn = target.getByTestId("segment-start");
  const endIn = target.getByTestId("segment-end");
  const start0 = parseMs(await startIn.inputValue());
  const end0 = parseMs(await endIn.inputValue());
  const newStart = start0 + Math.min(300, Math.floor((end0 - start0) / 2));
  const editedText = "통합 검수로 고친 두 번째 문장입니다";
  await target.getByTestId("segment-text").fill(editedText);
  await startIn.fill(fmt(newStart));
  await startIn.press("Enter");
  await page.getByTestId("save-button").click();
  await expect(page.getByTestId("editor-version")).toHaveText("v2");

  await page.reload();
  const reopened = page.locator(`[data-testid="segment-row"][data-segment-id="${segmentId}"]`);
  await expect(reopened.getByTestId("segment-text")).toHaveValue(editedText);
  await reopened.hover();
  await reopened.getByTestId("segment-expand").click();
  await expect(reopened.getByTestId("segment-start")).toHaveValue(fmt(newStart));

  // ── S12-F04 정리 (고친 전사문 버전 2 기준) — 섹션은 접힌 채 시작한다 ──
  await goTab(page, "drafts");
  await page.getByTestId("draft-generate").click();
  await expect(page.getByTestId("draft-section-summary")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("draft-section-keyQuotes")).toBeVisible();
  await expect(page.getByTestId("draft-section-questionnaire")).toBeVisible();
  await expect(page.getByTestId("draft-sources")).toContainText("jfk-speech.mp3 전사문 버전 2");
  await page.getByTestId("draft-section-summary").getByTestId("draft-section-toggle").click();
  const headline = page.getByLabel("한 줄 요약");
  await headline.fill("담당자가 다듬은 한 줄 요약 — 통합 검수");
  await page.getByRole("switch", { name: "요약 검토 완료" }).click();
  await page.getByTestId("draft-save").click();
  await expect(page.getByTestId("draft-save")).toHaveCount(0, { timeout: 15_000 });
  await page.reload();
  const summarySection = page.getByTestId("draft-section-summary");
  if ((await page.getByLabel("한 줄 요약").count()) === 0) await summarySection.getByTestId("draft-section-toggle").click();
  await expect(page.getByLabel("한 줄 요약")).toHaveValue("담당자가 다듬은 한 줄 요약 — 통합 검수");

  // ── S12-F05 질문하기(정리 탭 옆 패널) → 근거 문장으로 이동 (전사문에서 그 문장이 강조된다) ──
  await page.getByRole("button", { name: /핵심 주장과 근거/ }).click();
  const entry = page.getByTestId("qa-entry").first();
  await expect(entry).toHaveAttribute("data-status", "completed", { timeout: 60_000 });
  const chip = entry.getByTestId("citation-chip").first();
  await expect(chip).toContainText(/근거 \d{2}:\d{2}/);
  const citedSegment = await chip.getAttribute("data-segment-id");
  const citedEnd = await chip.getAttribute("data-segment-end");
  // 목 Claude 는 블록 [1,3) 를 인용 → 첫 출처 = 두 번째 문장(방금 고친 문장, ID 유지) ~ 세 번째 문장
  expect(citedSegment).toBe(segmentId);
  expect(citedEnd).toBeTruthy();
  await chip.click();
  await expect(page).toHaveURL(/tab=editor/);
  const highlighted = page.locator(`[data-testid="segment-row"][data-segment-id="${citedSegment}"]`);
  await expect(highlighted).toHaveAttribute("data-highlighted", "true");
  await expect(highlighted).toBeInViewport();
  await expect(highlighted.getByTestId("segment-text")).toHaveValue(editedText);
  // 여러 문장 출처는 그 범위의 문장이 모두 강조된다
  await expect(page.locator(`[data-testid="segment-row"][data-segment-id="${citedEnd}"]`)).toHaveAttribute("data-highlighted", "true");
  await expect(page.locator('[data-testid="segment-row"][data-highlighted="true"]')).toHaveCount(2);

  // ── S12-F06 내보내기(자주 쓰는 버튼 한 번) → 다시 열기 ──
  await goTab(page, "archive");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "전사문 TXT 내려받기" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("통합 흐름 검수_전사문_jfk-speech.txt");
  const file = await download.path();
  const txt = fs.readFileSync(file!, "utf8");
  expect(txt).toContain(editedText);
  expect(txt).toContain(`[${fmt(newStart).slice(0, 5)}]`);
  // 문서 머리말도 화면과 같은 표시 이름 (전사 당시 기록된 STT_LABEL)
  expect(txt).toMatch(/전사문: v2 · 문장 \d+개 · Mock Whisper · whisper-1 · 한국어/);
  expect(txt).not.toContain("openai");
  await page.reload();
  const item = page.getByTestId("archive-item").first();
  await expect(item).toContainText("전사문 v2 기준");
  await item.getByRole("button", { name: /다시 열기/ }).click();
  await expect(page.getByTestId("viewer-content")).toContainText(editedText);

  // ── 홈·상태 칩 ──
  await page.goto("/projects");
  const card = page.locator(`a[href="/projects/${projectId}"]`).first();
  await expect(card).toContainText("녹음 1개");
  // 요약만 검토 완료 → 아직 '정리 검토' 단계, 헤더에 상태 칩 하나와 다음 할 일 버튼 하나
  await page.goto(`/projects/${projectId}?tab=files`);
  await expect(page.getByTestId("project-stage")).toHaveText(/정리 검토/);
  await expect(page.getByTestId("next-step")).toHaveText(/정리 검토하기/);
});
