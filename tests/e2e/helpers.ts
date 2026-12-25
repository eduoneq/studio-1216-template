import path from "node:path";
import { expect, type Page, type APIRequestContext } from "@playwright/test";

export const FIXTURES = path.resolve(__dirname, "../fixtures");
export const fixture = (name: string) => path.join(FIXTURES, name);

/** UI 로 인터뷰를 만들고(이름 1칸) 작업공간(녹음 탭)으로 이동 */
export async function createProjectViaUi(page: Page, title: string): Promise<string> {
  await page.goto("/projects");
  await page.getByRole("button", { name: "새 인터뷰" }).first().click();
  await page.getByLabel("인터뷰 이름").fill(title);
  await page.getByRole("button", { name: "만들기" }).click();
  await page.waitForURL(/\/projects\/pj_[A-Za-z0-9]+/);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  const id = /\/projects\/(pj_[A-Za-z0-9]+)/.exec(page.url())![1]!;
  return id;
}

/** API 로 프로젝트 생성 (빠른 준비용) */
export async function createProjectViaApi(request: APIRequestContext, title: string): Promise<string> {
  const res = await request.post("/api/projects", { data: { title } });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).project.id as string;
}

export async function uploadFiles(page: Page, names: string[]) {
  await page.getByTestId("upload-input").setInputFiles(names.map(fixture));
}

export function mediaRow(page: Page, name: string) {
  return page.getByTestId("media-row").filter({ has: page.getByTestId("media-name").filter({ hasText: name }) });
}

export const MOCK_URL = `http://127.0.0.1:${process.env.E2E_MOCK_PORT ?? 3901}`;

/** 목 서버 동작 모드 변경 (예: { service: "stt", mode: "auth_error" }) */
export async function setMock(request: APIRequestContext, state: { service: string; [k: string]: unknown }) {
  const res = await request.post(`${MOCK_URL}/__mock/state`, { data: state });
  expect(res.ok()).toBeTruthy();
}

export async function resetMocks(request: APIRequestContext) {
  await request.post(`${MOCK_URL}/__mock/reset`);
}

/** 테스트 전용 시드 (STUDIO_ENABLE_TEST_ROUTES=1): 프로젝트·파일·전사본·초안·질의를 한 번에 만든다 */
export async function seed(
  request: APIRequestContext,
  body: {
    title?: string;
    audioFixture?: string;
    segments?: Array<{ startMs: number | null; endMs: number | null; speaker?: string | null; text: string }>;
    isDemo?: boolean;
    draft?: unknown;
    qa?: Array<{ question: string; presetKey?: string | null; answerText: string; citations?: unknown[] }>;
  },
): Promise<{ project: { id: string; title: string }; media: { id: string; originalName: string } | null; transcript: { id: string; version: number; segments: Array<{ id: string; text: string; startMs: number | null; endMs: number | null; speaker: string | null }> } | null }> {
  const res = await request.post("/api/dev/seed", { data: body });
  expect(res.ok(), await res.text()).toBeTruthy();
  return res.json();
}

/** 한국어 인터뷰 예시 문장 (시드용) */
export const SAMPLE_SEGMENTS = [
  { startMs: 0, endMs: 4200, speaker: "인터뷰어", text: "오늘 인터뷰에 응해 주셔서 감사합니다. 먼저 창업하게 된 계기를 말씀해 주세요." },
  { startMs: 4200, endMs: 11800, speaker: "김대표", text: "대학 때부터 지역 공방들이 온라인 판로가 없어 문을 닫는 걸 보고 플랫폼을 만들고 싶었습니다." },
  { startMs: 11800, endMs: 17500, speaker: "인터뷰어", text: "처음 1년 동안 가장 어려웠던 점은 무엇이었나요?" },
  { startMs: 17500, endMs: 26000, speaker: "김대표", text: "자금보다 사람을 구하는 게 더 어려웠어요. 결국 공방 사장님들이 직접 추천해 준 분들과 함께 시작했습니다." },
  { startMs: 26000, endMs: 33000, speaker: "김대표", text: "지금은 입점 공방이 120곳이고, 재구매율이 40퍼센트 정도 됩니다." },
  { startMs: 33000, endMs: 40500, speaker: "인터뷰어", text: "앞으로 3년 동안의 목표는 무엇인가요?" },
  { startMs: 40500, endMs: 49000, speaker: "김대표", text: "해외 판매를 시작하는 것입니다. 일본과 대만의 소규모 편집숍과 이미 이야기를 나누고 있습니다." },
];

/**
 * jfk-speech.mp3(11.1초) 길이에 맞춘 예시 문장 — audioFixture 와 함께 시드하고 편집·저장까지 검증할 때 사용.
 * (SAMPLE_SEGMENTS 는 49초까지 이어지므로 짧은 오디오와 함께 저장하면 "파일 길이를 넘습니다" 검증에 걸린다)
 */
export const JFK_SEGMENTS = [
  { startMs: 0, endMs: 3200, speaker: "인터뷰어", text: "그리고 그래서, 나의 미국 동포 여러분." },
  { startMs: 3200, endMs: 7400, speaker: "케네디", text: "조국이 여러분을 위해 무엇을 해 줄 수 있는지 묻지 말고," },
  { startMs: 7400, endMs: 11000, speaker: "케네디", text: "여러분이 조국을 위해 무엇을 할 수 있는지 물으십시오." },
];
