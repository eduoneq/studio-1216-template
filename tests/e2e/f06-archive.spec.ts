import fs from "node:fs/promises";
import zlib from "node:zlib";
import { test, expect, type Download, type Page } from "@playwright/test";
import { seed, SAMPLE_SEGMENTS } from "./helpers";

/**
 * S12-F06 TXT/결과 문서 내려받기·내보낸 파일
 * 검수 기준: TXT 또는 결과 문서를 내려받고, 같은 인터뷰에서 다시 열 수 있다.
 */

// Linux 의 Chromium 은 브라우저 프로세스 로캘이 UTF-8 이 아니면(LANG 미설정·POSIX) 한글 다운로드 파일명을
// 파일 시스템 인코딩으로 바꾸지 못해 "download" 로 저장한다. 서버의 Content-Disposition(RFC 5987)은 정상이며
// 실제 사용자 브라우저에는 해당하지 않으므로, 테스트 브라우저만 UTF-8 로캘로 띄운다.
test.use({ launchOptions: { env: { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8" } } });

const DRAFT = {
  summary: {
    headline: "지역 공방의 온라인 판로를 연 창업 이야기",
    overview: "김대표는 대학 시절 지역 공방들이 판로가 없어 문을 닫는 것을 보고 플랫폼을 만들었다. 초기에는 사람을 구하는 일이 가장 어려웠다.",
    keyPoints: [
      { id: "kp1", text: "지역 공방의 판로 문제에서 창업이 시작됐다", refs: [{ mediaId: "$media", segmentId: "$seg:1", startMs: 4200, endMs: 11800 }] },
      { id: "kp2", text: "입점 공방 120곳, 재구매율 40퍼센트", refs: [{ mediaId: "$media", segmentId: "$seg:4", startMs: 26000, endMs: 33000 }] },
    ],
    topics: ["창업 계기", "인재 확보", "해외 진출"],
  },
  keyQuotes: [{ id: "kq1", quote: "자금보다 사람을 구하는 게 더 어려웠어요.", speaker: "김대표", context: "초기 1년의 가장 큰 어려움", refs: [{ mediaId: "$media", segmentId: "$seg:3", startMs: 17500, endMs: 26000 }] }],
  questionnaire: [
    { id: "q1", question: "추천받은 분들과는 어떤 방식으로 함께 일하나요?", category: "deepen", rationale: "인재 확보 방식을 구체화", refs: [{ mediaId: "$media", segmentId: "$seg:3", startMs: 17500, endMs: 26000 }] },
    { id: "q2", question: "재구매율 40퍼센트는 어떤 기준으로 계산했나요?", category: "verify", rationale: "수치 근거 확인", refs: [{ mediaId: "$media", segmentId: "$seg:4", startMs: 26000, endMs: 33000 }] },
  ],
};

const QA = [
  {
    question: "창업 계기는 무엇인가요?",
    presetKey: "motivation",
    answerText: "지역 공방들이 온라인 판로가 없어 문을 닫는 것을 보고 창업을 결심했습니다.",
    citations: [{ mediaId: "$media", segmentIds: ["$seg:1"], startMs: 4200, endMs: 11800, citedText: "지역 공방들이 온라인 판로가 없어 문을 닫는 걸 보고", label: "seed-audio.mp3 · 00:04" }],
  },
];

async function readDownload(d: Download): Promise<Buffer> {
  const p = await d.path();
  return fs.readFile(p);
}

/** 최소 ZIP 읽기 (중앙 디렉터리 → 로컬 헤더 → deflate 해제) */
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

async function openArchive(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=archive`);
  await expect(page.getByTestId("export-presets")).toBeVisible();
}

/** 자주 쓰는 형식 버튼 (전사문 TXT · 정리 보고서 DOCX · 자막 SRT) — 누르면 바로 만들고 내려받는다 */
function preset(page: Page, name: "전사문 TXT" | "정리 보고서 DOCX" | "자막 SRT") {
  return page.getByRole("button", { name: `${name} 내려받기` });
}

async function presetDownload(page: Page, name: "전사문 TXT" | "정리 보고서 DOCX" | "자막 SRT"): Promise<Download> {
  const download = page.waitForEvent("download");
  await preset(page, name).click();
  return download;
}

/** '다른 형식' 펼치기 — 내용 × 형식 × 옵션을 직접 고르는 폼 */
async function openMore(page: Page) {
  const toggle = page.getByTestId("export-more-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(page.getByTestId("export-form")).toBeVisible();
}

function radio(page: Page, name: string) {
  return page.getByTestId("export-form").getByRole("radio", { name, exact: true });
}

async function exportAndDownload(page: Page): Promise<Download> {
  const download = page.waitForEvent("download");
  await page.getByTestId("export-submit").click();
  return download;
}

function archiveItem(page: Page, text: string) {
  return page.getByTestId("archive-item").filter({ hasText: text });
}

test.describe("S12-F06 내려받기·내보낸 파일", () => {
  test("전사문 TXT 를 한 번에 내려받고, 새로고침 뒤 같은 인터뷰의 '내보낸 파일'에서 다시 연다", async ({ page, request }) => {
    const s = await seed(request, { title: "F06 보관 검수", segments: SAMPLE_SEGMENTS });
    await openArchive(page, s.project.id);
    await expect(page.getByText("아직 내보낸 파일이 없어요")).toBeVisible();
    // 자막을 따로 만들던 위쪽 카드는 없다 (자막은 '자막 SRT' 버튼과 '다른 형식'의 VTT 로 하나로 합침)
    await expect(page.getByRole("button", { name: /SRT 받기|VTT 받기/ })).toHaveCount(0);
    // '다른 형식'은 접혀 있다
    await expect(page.getByTestId("export-form")).toBeHidden();

    const download = await presetDownload(page, "전사문 TXT");
    expect(download.suggestedFilename()).toBe("F06 보관 검수_전사문_seed-audio.txt");
    const buf = await readDownload(download);
    expect([...buf.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM (메모장 호환)
    const text = buf.toString("utf8");
    expect(text).toContain("인터뷰: F06 보관 검수");
    // 기본값: 시간·화자 표시 (SAMPLE_SEGMENTS 의 화자 이름은 시드 데이터 그대로)
    expect(text).toContain(`[00:00] ${SAMPLE_SEGMENTS[0]!.speaker}: ${SAMPLE_SEGMENTS[0]!.text}`);
    expect(text).toContain(`[00:04] 김대표: ${SAMPLE_SEGMENTS[1]!.text}`);
    expect(text).toContain(`[00:40] 김대표: ${SAMPLE_SEGMENTS[6]!.text}`);
    await expect(page.getByText("파일을 내보냈어요.")).toBeVisible();

    const item = archiveItem(page, "전사문 · seed-audio.mp3");
    await expect(item).toHaveCount(1);
    await expect(item.getByTestId("archive-item-format")).toHaveText("TXT");
    await expect(item).toContainText("전사문 v1 기준");
    await expect(item).toContainText("F06 보관 검수_전사문_seed-audio.txt");

    // '다른 형식'의 기본 선택도 같다: 전사문 · TXT · 시간 표시·화자 표시 켬
    await openMore(page);
    await expect(radio(page, "전사문")).toHaveAttribute("aria-checked", "true");
    await expect(radio(page, "TXT")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("switch", { name: /시간 표시/ })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("switch", { name: /화자 표시/ })).toHaveAttribute("aria-checked", "true");

    // 다시 열기: 새로고침(= 나중에 다시 방문)해도 '내보낸 파일'에 남아 있고, 같은 내용이 열린다
    await page.reload();
    const again = archiveItem(page, "전사문 · seed-audio.mp3");
    await expect(again).toBeVisible();
    await again.getByRole("button", { name: /다시 열기/ }).click();
    const viewer = page.getByTestId("document-viewer");
    await expect(viewer).toBeVisible();
    await expect(viewer.getByRole("heading", { name: /전사문 · seed-audio\.mp3/ })).toBeVisible();
    const content = viewer.getByTestId("viewer-content");
    await expect(content).toContainText(`[00:04] 김대표: ${SAMPLE_SEGMENTS[1]!.text}`);
    expect((await content.textContent())?.trim()).toBe(text.replace(/^﻿/, "").replace(/\r\n/g, "\n").trim());

    // 다시 내려받으면 같은 파일
    const second = page.waitForEvent("download");
    await viewer.getByRole("link", { name: /내려받기/ }).click();
    const dl2 = await second;
    expect(dl2.suggestedFilename()).toBe("F06 보관 검수_전사문_seed-audio.txt");
    expect((await readDownload(dl2)).equals(buf)).toBe(true);
  });

  test("'다른 형식'에서 시간·화자 옵션을 끄면 TXT 에 반영된다", async ({ page, request }) => {
    const s = await seed(request, { title: "F06 옵션 검수", segments: SAMPLE_SEGMENTS });
    await openArchive(page, s.project.id);
    await openMore(page);
    await page.getByRole("switch", { name: /시간 표시/ }).click();
    await page.getByRole("switch", { name: /화자 표시/ }).click();
    const text = (await readDownload(await exportAndDownload(page))).toString("utf8");
    expect(text).toContain(`\r\n${SAMPLE_SEGMENTS[1]!.text}\r\n`);
    expect(text).not.toContain("[00:04]");
    expect(text).not.toContain(`김대표: ${SAMPLE_SEGMENTS[1]!.text}`);
  });

  test("정리 보고서 DOCX: 한 번에 내려받고, '다른 형식'에서 전사문 전체를 붙이면 한국어 요약·핵심 발언·질문하기 기록·전사문이 들어 있다", async ({ page, request }) => {
    const s = await seed(request, { title: "F06 보고서 검수", segments: SAMPLE_SEGMENTS, draft: DRAFT, qa: QA });
    await openArchive(page, s.project.id);

    // 자주 쓰는 형식: 정리 보고서 DOCX (전사문 전체는 넣지 않음)
    const quick = await presetDownload(page, "정리 보고서 DOCX");
    expect(quick.suggestedFilename()).toBe("F06 보고서 검수_정리보고서.docx");
    const quickXml = unzip(await readDownload(quick)).get("word/document.xml")!;
    expect(quickXml).toContain("F06 보고서 검수 — 정리 보고서");
    expect(quickXml).toContain(DRAFT.keyQuotes[0]!.quote);
    expect(quickXml).not.toContain("전사문 전체");
    await expect(archiveItem(page, "정리 보고서").getByTestId("archive-item-format")).toHaveText("DOCX");

    // 다른 형식: 정리 보고서 + 전사문 전체 포함
    await openMore(page);
    await radio(page, "정리 보고서").click();
    await expect(radio(page, "DOCX")).toHaveAttribute("aria-checked", "true");
    await page.getByRole("switch", { name: /전사문 전체 포함/ }).click();

    const download = await exportAndDownload(page);
    expect(download.suggestedFilename()).toBe("F06 보고서 검수_정리보고서.docx");
    const buf = await readDownload(download);
    expect(buf.subarray(0, 4).toString("binary")).toBe("PK\u0003\u0004");
    const files = unzip(buf);
    const xml = files.get("word/document.xml")!;
    expect(xml).toBeTruthy();
    for (const t of [
      "F06 보고서 검수 — 정리 보고서",
      DRAFT.summary.headline,
      "핵심 발언",
      DRAFT.keyQuotes[0]!.quote,
      "다음 질문",
      "심화 질문 (1)",
      "사실 확인 질문 (1)",
      "질문하기 기록",
      QA[0]!.question,
      "전사문 전체",
      SAMPLE_SEGMENTS[1]!.text,
      "검토 전",
    ]) {
      expect(xml, t).toContain(t);
    }
    expect(files.get("word/styles.xml")).toContain('w:eastAsia="맑은 고딕"');
    expect([...files.entries()].find(([n]) => n.startsWith("word/footer"))?.[1]).toContain("스튜디오1216 · 생성 일시");

    const item = archiveItem(page, "정리 보고서 · 전사문 전체 포함");
    await expect(item.getByTestId("archive-item-format")).toHaveText("DOCX");
    await expect(item).toContainText("전사문 v1 기준");
    // DOCX 는 앱 안 미리보기 대신 내려받기 안내
    await item.getByRole("button", { name: /다시 열기/ }).click();
    await expect(page.getByTestId("viewer-docx-note")).toContainText("워드·한글");
    await expect(page.getByTestId("document-viewer").getByRole("link", { name: /내려받기/ })).toHaveAttribute("href", /\/api\/exports\/ex_/);
  });

  test("자막 SRT 를 한 번에 내려받으면 시간 줄이 올바르고, 삭제하면 '내보낸 파일'에서 사라진다", async ({ page, request }) => {
    const s = await seed(request, { title: "F06 자막 검수", segments: SAMPLE_SEGMENTS });
    await openArchive(page, s.project.id);
    // 자막에는 항상 시간이 들어간다 ('다른 형식'에서 SRT 를 고르면 시간 옵션이 없다)
    await openMore(page);
    await radio(page, "SRT").click();
    await expect(page.getByRole("switch", { name: /시간 표시/ })).toHaveCount(0);

    const download = await presetDownload(page, "자막 SRT");
    expect(download.suggestedFilename()).toBe("F06 자막 검수_전사문_seed-audio.srt");
    const srt = (await readDownload(download)).toString("utf8").replace(/^﻿/, "");
    const cues = srt.trim().split("\r\n\r\n");
    expect(cues).toHaveLength(SAMPLE_SEGMENTS.length);
    cues.forEach((cue, i) => {
      const [index, timing, line] = cue.split("\r\n");
      expect(index).toBe(String(i + 1));
      expect(timing).toMatch(/^\d{2}:\d{2}:\d{2},\d{3} --> \d{2}:\d{2}:\d{2},\d{3}$/);
      expect(line).toBe(`${SAMPLE_SEGMENTS[i]!.speaker}: ${SAMPLE_SEGMENTS[i]!.text}`);
    });
    expect(cues[1]!.split("\r\n")[1]).toBe("00:00:04,200 --> 00:00:11,800");
    expect(cues[6]!.split("\r\n")[1]).toBe("00:00:40,500 --> 00:00:49,000");

    // 다시 열기 (텍스트 미리보기)
    const item = page.getByTestId("archive-item").filter({ has: page.getByTestId("archive-item-format").filter({ hasText: "SRT" }) });
    await item.getByRole("button", { name: /다시 열기/ }).click();
    await expect(page.getByTestId("viewer-content")).toContainText("00:00:04,200 --> 00:00:11,800");
    await page.getByTestId("document-viewer").getByRole("button", { name: "닫기" }).first().click();

    // 삭제 → 확인 → 목록·서버에서 사라짐
    await item.getByRole("button", { name: /삭제/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "삭제" }).click();
    await expect(page.getByText("내보낸 파일을 삭제했어요.")).toBeVisible();
    await expect(page.getByTestId("archive-item")).toHaveCount(0);
    await expect(page.getByText("아직 내보낸 파일이 없어요")).toBeVisible();
    await page.reload();
    await expect(page.getByText("아직 내보낸 파일이 없어요")).toBeVisible();
    const list = await request.get(`/api/projects/${s.project.id}/exports`);
    expect((await list.json()).exports).toHaveLength(0);
  });

  test("정리 Markdown 을 앱 안에서 안전하게 다시 열고, 데이터가 없으면 이유를 보여 준다", async ({ page, request }) => {
    const empty = await seed(request, { title: "F06 초안 없음", segments: SAMPLE_SEGMENTS });
    await openArchive(page, empty.project.id);
    // 정리·질문하기가 없으면 '정리 보고서' 버튼은 막히고 이유를 한 줄로 보여 준다
    await expect(preset(page, "정리 보고서 DOCX")).toBeDisabled();
    await expect(page.getByTestId("export-preset-reasons")).toContainText("보고서에 넣을 내용이 없어요");
    await expect(preset(page, "전사문 TXT")).toBeEnabled();

    await openMore(page);
    await radio(page, "정리").click();
    await expect(page.getByTestId("export-block-reason")).toContainText("아직 정리가 없어요");
    await expect(page.getByTestId("export-submit")).toBeDisabled();
    await radio(page, "질문하기 기록").click();
    await expect(page.getByTestId("export-block-reason")).toContainText("아직 질문하기 기록이 없어요");
    await expect(page.getByTestId("export-submit")).toBeDisabled();
    // 안내 버튼으로 해당 화면으로 이동 (질문하기 = 정리 탭 옆 패널, 예전 주소 tab=qa)
    await page.getByTestId("export-block-reason").getByRole("button", { name: "질문하기로 이동" }).click();
    await expect(page).toHaveURL(/tab=qa/);

    const s = await seed(request, { title: "F06 초안 검수", segments: SAMPLE_SEGMENTS, draft: DRAFT, qa: QA });
    await openArchive(page, s.project.id);
    await openMore(page);
    await radio(page, "정리").click();
    await expect(radio(page, "Markdown")).toHaveAttribute("aria-checked", "true");
    const download = await exportAndDownload(page);
    expect(download.suggestedFilename()).toBe("F06 초안 검수_정리.md");
    const md = (await readDownload(download)).toString("utf8");
    expect(md).toContain("## 요약");
    expect(md).toContain("- 지역 공방의 판로 문제에서 창업이 시작됐다 [00:04]");

    await archiveItem(page, "정리 · 요약").getByRole("button", { name: /다시 열기/ }).click();
    const rendered = page.getByTestId("viewer-markdown");
    await expect(rendered.getByRole("heading", { level: 2, name: "요약" })).toBeVisible();
    await expect(rendered.getByRole("heading", { level: 2, name: "핵심 발언" })).toBeVisible();
    await expect(rendered.getByRole("heading", { level: 3, name: "심화 질문 (1)" })).toBeVisible();
    await expect(rendered.locator("blockquote").first()).toContainText(DRAFT.keyQuotes[0]!.quote);
    await expect(rendered.locator("table")).toContainText("F06 초안 검수");
    await expect(rendered).toContainText("검토 전");
    await page.getByRole("tab", { name: "원문" }).click();
    await expect(page.getByTestId("viewer-content")).toContainText("## 핵심 발언");
  });

  test("데모 전사문으로 만든 파일은 파일 이름·내용·'내보낸 파일'에 '데모'가 표시된다", async ({ page, request }) => {
    const s = await seed(request, { title: "F06 데모 검수", segments: SAMPLE_SEGMENTS.slice(0, 3), isDemo: true });
    await openArchive(page, s.project.id);
    // 데모 안내는 내보내기 화면 한 곳에만
    await expect(page.getByTestId("export-presets")).toContainText("데모 결과예요. 실제 받아쓰기가 아니에요.");
    await expect(page.getByTestId("export-demo-note")).toHaveCount(1);
    const download = await presetDownload(page, "전사문 TXT");
    expect(download.suggestedFilename()).toBe("F06 데모 검수_전사문_seed-audio_데모.txt");
    const text = (await readDownload(download)).toString("utf8");
    expect(text).toContain("F06 데모 검수 — 전사문 (데모)");
    expect(text).toContain("※ [데모]");
    await expect(page.getByTestId("archive-item").first().locator('[data-demo="true"]')).toBeVisible();
  });

  test("휴대폰 너비(390px)에서도 가로로 넘치지 않는다", async ({ page, request }) => {
    const s = await seed(request, { title: "F06 모바일 검수", segments: SAMPLE_SEGMENTS });
    await page.setViewportSize({ width: 390, height: 844 });
    await openArchive(page, s.project.id);
    await presetDownload(page, "전사문 TXT");
    await expect(page.getByTestId("archive-item")).toHaveCount(1);
    await openMore(page);
    const overflow = await page.getByTestId("archive-panel").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, right: el.getBoundingClientRect().right }));
    expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
    expect(overflow.right).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const open = page.getByTestId("archive-item").getByRole("button", { name: /다시 열기/ });
    await open.scrollIntoViewIfNeeded();
    await expect(open).toBeInViewport();
    // 터치 영역 36px 이상
    expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(36);
  });
});
