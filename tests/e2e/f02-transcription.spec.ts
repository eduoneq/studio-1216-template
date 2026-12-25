import fs from "node:fs";
import path from "node:path";
import { test, expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { MOCK_URL, createProjectViaUi, mediaRow, resetMocks, seed, setMock } from "./helpers";

/**
 * S12-F02 받아쓰기(STT)(처리 상태·실패 안내)
 * 검수 기준: 상태가 바뀌고, 성공 시 전사문이 나오며, 실패 시 사유가 보인다.
 * 화면: 녹음 줄의 버튼 하나 '받아쓰기 시작'(기본값으로 바로 시작) · 방법·언어는 더보기 → '설정을 골라 받아쓰기'(고급 설정).
 *
 * 서버 STT 는 tests/mocks/stt.ts (OpenAI 호환 /v1/audio/transcriptions 목, 표시 이름 "Mock Whisper").
 */

interface SttRecord {
  model: string | null;
  language: string | null;
  prompt: string | null;
  response_format: string;
  timestamp_granularities: string[];
  fileName: string | null;
  fileType: string | null;
  fileBytes: number;
  hasAuth: boolean;
}

async function sttRequests(request: APIRequestContext): Promise<SttRecord[]> {
  const res = await request.get(`${MOCK_URL}/stt/__requests`);
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { requests: SttRecord[] }).requests;
}

async function openFiles(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=files`);
  await expect(page.getByTestId("media-list")).toBeVisible();
}

/** 녹음 줄의 더보기 메뉴 → '설정을 골라 받아쓰기' 대화상자 */
async function openSettingsDialog(page: Page, row: Locator) {
  await row.getByRole("button", { name: "녹음 메뉴" }).click();
  await page.getByRole("menuitem", { name: "설정을 골라 받아쓰기" }).click();
  const dialog = page.getByTestId("start-transcription-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

/** 버튼 하나로 받아쓰기 시작 (기본값: 서버 받아쓰기 · 한국어) */
async function startNow(page: Page, rowName: string) {
  const row = mediaRow(page, rowName);
  await row.getByTestId("transcribe-start").click();
  return row;
}

/** 녹음 탭 '고급 설정'을 펼쳐 '올리면 바로 받아쓰기'를 켜거나 끈다 */
async function setAutoTranscribe(page: Page, on: boolean) {
  const advanced = page.getByTestId("upload-advanced");
  await advanced.getByRole("button", { name: "고급 설정" }).click();
  const auto = advanced.getByRole("switch", { name: "올리면 바로 받아쓰기" });
  if (((await auto.getAttribute("aria-checked")) === "true") !== on) await auto.click();
  await expect(auto).toHaveAttribute("aria-checked", on ? "true" : "false");
}

test.describe("S12-F02 받아쓰기", () => {
  test.beforeEach(async ({ request }) => {
    await resetMocks(request);
  });

  test("OpenAI 호환 STT: 대기·처리 중 → 완료, 전사문과 시간 정보가 보이고 용어 힌트가 전달된다", async ({ page, request }) => {
    const s = await seed(request, { title: "F02 서버 전사 검수", audioFixture: "jfk-speech.mp3" });
    const patch = await request.patch(`/api/projects/${s.project.id}`, { data: { glossary: "스튜디오1216, 053meta" } });
    expect(patch.ok()).toBeTruthy();
    await setMock(request, { service: "stt", mode: "ok", delayMs: 2500 });

    await openFiles(page, s.project.id);
    const row = mediaRow(page, "jfk-speech.mp3");
    await expect(row.getByTestId("transcription")).toHaveAttribute("data-state", "none");
    await expect(row).toContainText("받아쓰기 전");

    // 설정 대화상자(고급 설정)에 용어 힌트와 서버 이름이 보인다
    const dialog = await openSettingsDialog(page, row);
    await expect(dialog.getByTestId("glossary-hint")).toContainText("스튜디오1216");
    await expect(dialog.getByTestId("stt-provider-openai")).toContainText("Mock Whisper");
    await dialog.getByRole("button", { name: "취소", exact: true }).click();
    await expect(dialog).toBeHidden();

    // 버튼 하나로 시작한다 (방법·언어를 고르지 않아도 서버 받아쓰기 · 한국어)
    await row.getByTestId("transcribe-start").click();

    // 상태가 바뀐다: 기다리는 중/받아쓰는 중 (진행률·단계 표시, 다른 화면으로 가도 계속된다는 안내)
    await expect(row.getByTestId("transcription")).toHaveAttribute("data-state", /queued|processing/);
    await expect(row.getByTestId("transcription-progress")).toBeVisible();
    await expect(row.getByText(/기다리는 중|받아쓰는 중/).first()).toBeVisible();
    await expect(row.getByTestId("transcription-progress")).toContainText("다른 화면으로 가도 계속돼요");

    // 완료: 상태 칩 + 문장 수·제공자·언어 + 전사문 미리보기 3줄
    await expect(row).toHaveAttribute("data-transcription", "completed", { timeout: 60_000 });
    await expect(row).toContainText("받아쓰기 완료");
    await expect(row.getByTestId("transcript-summary")).toContainText(/문장 \d+개 · Mock Whisper · whisper-1 · 한국어/);
    await expect(row.getByTestId("transcript-preview")).toContainText("안녕하세요, 오늘 인터뷰를 시작하겠습니다.");
    await expect(row.getByTestId("transcript-preview")).toContainText("00:00");

    // STT 요청 내용 (모델·언어·용어 힌트·시간 정보 형식)
    const reqs = await sttRequests(request);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.model).toBe("whisper-1");
    expect(reqs[0]!.language).toBe("ko");
    expect(reqs[0]!.prompt).toContain("스튜디오1216");
    expect(reqs[0]!.response_format).toBe("verbose_json");
    expect(reqs[0]!.timestamp_granularities).toEqual(["segment"]);
    expect(reqs[0]!.fileType).toBe("audio/mpeg");
    expect(reqs[0]!.hasAuth).toBe(true);

    // 전사본: 문장별 시간 정보
    const t = await (await request.get(`/api/media/${s.media!.id}/transcript`)).json();
    expect(t.transcript.segments.length).toBeGreaterThan(1);
    expect(t.transcript.hasTimestamps).toBe(true);
    expect(t.transcript.segments[1].startMs).toBeGreaterThan(0);
    expect(t.transcript.provider).toBe("openai");
    expect(t.transcript.isDemo).toBe(false);

    // 다시 열어도 그대로 (새로고침)
    await page.reload();
    await expect(mediaRow(page, "jfk-speech.mp3").getByTestId("transcript-preview")).toContainText("안녕하세요");

    // 편집기로 이동 (딥 링크)
    await mediaRow(page, "jfk-speech.mp3").getByTestId("open-editor").click();
    await expect(page).toHaveURL(new RegExp(`tab=editor.*media=${s.media!.id}|media=${s.media!.id}.*tab=editor`));
  });

  test("브라우저 Whisper 안내: 외부 STT 서비스로 보내지 않는다고 하되, 원본이 이 서버에 보관된다는 사실을 밝힌다", async ({ page, request }) => {
    const s = await seed(request, { title: "F02 브라우저 안내 검수", audioFixture: "jfk-speech.mp3" });
    await openFiles(page, s.project.id);
    const dialog = await openSettingsDialog(page, mediaRow(page, "jfk-speech.mp3"));
    await dialog.getByTestId("stt-provider-browser").click();
    const note = dialog.getByTestId("browser-stt-privacy");
    await expect(note).toContainText("외부 STT 서비스로 음성을 보내지 않고");
    await expect(note).toContainText("이 서버에 보관");
    // 업로드한 파일은 이미 서버(DATA_DIR)에 있으므로 '브라우저 밖으로 나가지 않는다'고 말하지 않는다
    await expect(dialog).not.toContainText("이 브라우저 밖으로 나가지 않습니다");
    await dialog.getByRole("button", { name: "취소", exact: true }).click();
    await expect(dialog).toBeHidden();
  });

  test("실패 시 사유(API 키)가 남고 새로고침 후에도 보이며, 다시 시도하면 완료된다", async ({ page, request }) => {
    const s = await seed(request, { title: "F02 실패 사유 검수", audioFixture: "jfk-speech.mp3" });
    await setMock(request, { service: "stt", mode: "auth_error" });

    await openFiles(page, s.project.id);
    const row = await startNow(page, "jfk-speech.mp3");
    await expect(row).toHaveAttribute("data-transcription", "failed", { timeout: 60_000 });
    const alert = row.getByRole("alert");
    // '받아쓰지 못했어요' + 원인 한 줄 + [다시 시도], 기술 상세는 접혀 있다
    await expect(alert).toContainText("받아쓰지 못했어요");
    await expect(alert).toContainText("API 키");
    await expect(alert).not.toContainText("STT_API_KEY");
    await expect(alert).toContainText("STT_AUTH");
    // API 키는 화면에 노출되지 않는다 (제공자 메시지에 키가 들어 있어도 가린다)
    await alert.getByRole("button", { name: "기술 상세 보기" }).click();
    await expect(alert).toContainText("HTTP 401");
    await expect(alert).toContainText("STT_API_KEY");
    await expect(alert).not.toContainText("test-stt-key");

    // 새로고침 후에도 사유가 남아 있다
    await page.reload();
    const again = mediaRow(page, "jfk-speech.mp3");
    await expect(again).toHaveAttribute("data-transcription", "failed");
    await expect(again.getByRole("alert")).toContainText("API 키");

    // 키 문제 해결(목 정상화) → 다시 시도 → 완료
    await setMock(request, { service: "stt", mode: "ok" });
    await again.getByTestId("transcribe-retry").click();
    await expect(again).toHaveAttribute("data-transcription", "completed", { timeout: 60_000 });
    await expect(again.getByRole("alert")).toHaveCount(0);
    await expect(again.getByTestId("transcript-preview")).toContainText("안녕하세요");
  });

  test("데모 전사: 완료되고 '데모' 표시가 보인다", async ({ page, request }) => {
    const s = await seed(request, { title: "F02 데모 전사 검수", audioFixture: "jfk-speech.mp3" });
    await openFiles(page, s.project.id);
    const row = mediaRow(page, "jfk-speech.mp3");
    const dialog = await openSettingsDialog(page, row);
    await dialog.getByTestId("stt-provider-demo").click();
    await expect(dialog.locator('[data-demo="true"]').first()).toBeVisible();
    await expect(dialog).toContainText("실제 받아쓰기가 아니에요");
    await dialog.getByTestId("start-transcription-submit").click();

    await expect(row.getByTestId("transcription")).toHaveAttribute("data-state", /queued|processing/);
    await expect(row).toHaveAttribute("data-transcription", "completed", { timeout: 60_000 });
    // 데모 표시는 줄의 상태 칩 옆 한 곳에만
    await expect(row.locator('[data-demo="true"]')).toHaveCount(1);
    await expect(row.locator('[data-demo="true"]')).toBeVisible();
    await expect(row.getByTestId("transcript-preview")).toContainText("데모 결과예요");
    await expect(row.getByTestId("transcript-summary")).toContainText(/문장 \d+개/);
    await expect(row.getByTestId("transcript-summary")).not.toContainText("Mock Whisper");

    const t = await (await request.get(`/api/media/${s.media!.id}/transcript`)).json();
    expect(t.transcript.isDemo).toBe(true);
    expect(t.transcript.source).toBe("demo");
    // 데모는 실제 STT 를 호출하지 않는다
    expect(await sttRequests(request)).toHaveLength(0);
  });

  test("처리 중에 취소하면 '취소됨'으로 바뀐다", async ({ page, request }) => {
    const s = await seed(request, { title: "F02 취소 검수", audioFixture: "jfk-speech.mp3" });
    await setMock(request, { service: "stt", mode: "ok", delayMs: 60_000 });
    await openFiles(page, s.project.id);
    const row = await startNow(page, "jfk-speech.mp3");
    await expect(row).toHaveAttribute("data-transcription", "processing", { timeout: 30_000 });
    await expect.poll(async () => (await sttRequests(request)).length, { timeout: 20_000 }).toBe(1);

    await row.getByRole("button", { name: "취소" }).click();
    await expect(row).toHaveAttribute("data-transcription", "canceled", { timeout: 20_000 });
    await expect(row).toContainText("취소됨");
    await expect(row.getByTestId("transcription")).toContainText("받아쓰기를 취소했어요");
    await page.reload();
    await expect(mediaRow(page, "jfk-speech.mp3")).toHaveAttribute("data-transcription", "canceled");
    const job = (await (await request.get(`/api/projects/${s.project.id}/jobs`)).json()).jobs.find((j: { type: string }) => j.type === "transcribe");
    expect(job.status).toBe("canceled");
  });

  test("다시 받아쓰기: 확인 후 새 결과로 바뀌고 버전이 올라간다", async ({ page, request }) => {
    const s = await seed(request, {
      title: "F02 다시 전사 검수",
      audioFixture: "jfk-speech.mp3",
      segments: [{ startMs: 0, endMs: 3000, speaker: null, text: "이전 전사본 문장입니다." }],
    });
    await openFiles(page, s.project.id);
    const row = mediaRow(page, "jfk-speech.mp3");
    await expect(row).toHaveAttribute("data-transcription", "completed");
    await expect(row.getByTestId("transcript-preview")).toContainText("이전 전사본 문장입니다.");

    await row.getByRole("button", { name: "녹음 메뉴" }).click();
    await page.getByRole("menuitem", { name: "다시 받아쓰기" }).click();
    const dialog = page.getByTestId("start-transcription-dialog");
    await expect(dialog).toContainText("버전 기록에 남고");
    await dialog.getByTestId("start-transcription-submit").click();

    await expect(row.getByTestId("transcript-preview")).toContainText("안녕하세요", { timeout: 60_000 });
    const t = await (await request.get(`/api/media/${s.media!.id}/transcript`)).json();
    expect(t.transcript.version).toBe(2);
  });

  test("긴 녹음은 무음 구간에서 나눠 차례로 전사하고 시간 정보를 이어 붙인다 (업로드 후 자동 전사)", async ({ page, request }) => {
    test.setTimeout(180_000);
    // 150초: 9초 소리 + 1초 무음 반복 → 60초 단위(STT_CHUNK_SECONDS=60) 경계 근처 무음에서 자른다
    const file = path.resolve(__dirname, "../.tmp/f02-long-interview.wav");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, makeWav(150, 9, 1));
    await setMock(request, { service: "stt", mode: "ok", delayMs: 1500 });

    await createProjectViaUi(page, "F02 긴 녹음 분할 검수");
    // 서버 받아쓰기가 연결돼 있으면 '올리면 바로 받아쓰기'가 기본으로 켜져 있다 (고급 설정을 열지 않아도)
    await expect(page.getByTestId("upload-advanced")).toContainText("올리면 한국어로 바로 받아써요");
    await page.getByTestId("upload-advanced").getByRole("button", { name: "고급 설정" }).click();
    await expect(page.getByRole("switch", { name: "올리면 바로 받아쓰기" })).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("upload-input").setInputFiles(file);

    const row = mediaRow(page, "f02-long-interview.wav");
    await expect(row.getByTestId("transcription-stage")).toContainText(/\d\/3 구간/, { timeout: 90_000 });
    await expect(row).toHaveAttribute("data-transcription", "completed", { timeout: 120_000 });

    const reqs = await sttRequests(request);
    expect(reqs.map((r) => r.fileName)).toEqual(["chunk-1.mp3", "chunk-2.mp3", "chunk-3.mp3"]);
    // 두 번째 구간부터는 직전 구간 끝부분을 prompt 로 넘겨 문맥을 잇는다
    expect(reqs[1]!.prompt).toBeTruthy();

    const mediaId = await row.getAttribute("data-media-id");
    const t = await (await request.get(`/api/media/${mediaId}/transcript`)).json();
    const starts: number[] = t.transcript.segments.map((x: { startMs: number }) => x.startMs);
    expect(starts.length).toBeGreaterThan(30);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    // 2·3번째 구간 결과가 원본 기준 시각으로 이어진다 (약 59.5초·119.5초에서 자름)
    expect(starts.some((ms) => ms >= 59_000 && ms <= 61_000)).toBe(true);
    expect(starts.some((ms) => ms >= 119_000 && ms <= 121_000)).toBe(true);
    expect(Math.max(...starts)).toBeLessThan(150_500);
  });

  test("받아쓰기 전 녹음 모두 받아쓰기: 개수를 확인하고 한 번에 시작한다", async ({ page, request }) => {
    test.setTimeout(150_000);
    await createProjectViaUi(page, "F02 일괄 전사 검수");
    await setAutoTranscribe(page, false);
    await page.getByTestId("upload-input").setInputFiles([path.resolve(__dirname, "../fixtures/tone-3s.wav"), path.resolve(__dirname, "../fixtures/jfk-speech.mp3")]);
    await expect(mediaRow(page, "tone-3s.wav")).toHaveAttribute("data-status", "ready", { timeout: 60_000 });
    await expect(mediaRow(page, "jfk-speech.mp3")).toHaveAttribute("data-status", "ready", { timeout: 60_000 });

    await expect(page.getByTestId("transcribe-all")).toContainText("받아쓰기 전 녹음 모두 받아쓰기");
    await page.getByTestId("transcribe-all").click();
    await expect(page.getByRole("dialog")).toContainText("녹음 2개를 받아쓸까요?");
    await page.getByTestId("transcribe-all-confirm").click();
    await expect(mediaRow(page, "tone-3s.wav")).toHaveAttribute("data-transcription", "completed", { timeout: 60_000 });
    await expect(mediaRow(page, "jfk-speech.mp3")).toHaveAttribute("data-transcription", "completed", { timeout: 60_000 });
    await expect(page.getByTestId("transcribe-all")).toHaveCount(0);
    expect(await sttRequests(request)).toHaveLength(2);
  });
});

/** 8kHz mono 16bit PCM WAV: (toneSec 소리 + gapSec 무음) 반복 */
function makeWav(totalSec: number, toneSec: number, gapSec: number): Buffer {
  const rate = 8000;
  const n = totalSec * rate;
  const data = Buffer.alloc(n * 2);
  const period = toneSec + gapSec;
  for (let i = 0; i < n; i += 1) {
    const t = i / rate;
    const inTone = t % period < toneSec;
    const v = inTone ? Math.round(Math.sin(2 * Math.PI * (220 + 40 * Math.sin(t)) * t) * 9000) : 0;
    data.writeInt16LE(v, i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
