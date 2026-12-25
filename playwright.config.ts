import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

/**
 * E2E (검수 기준별 시나리오). 먼저 `npm run build` 후 실행:  npm run test:e2e
 *
 * - 앱: production 모드(next start), 매 실행마다 비운 데이터 폴더 사용
 * - 외부 API 는 실제로 호출하지 않는다 → tests/mocks/server.ts (Claude·Higgsfield·OpenAI 호환 STT 목)
 * - 포트: E2E_PORT(앱, 기본 3216) · E2E_MOCK_PORT(목, 기본 3901)
 * - E2E_LLM_PROVIDER=demo 로 실행하면 AI 키 없는 '데모' 모드를 검증한다
 */
const PORT = Number(process.env.E2E_PORT ?? 3216);
const MOCK_PORT = Number(process.env.E2E_MOCK_PORT ?? 3901);
const MOCK = `http://127.0.0.1:${MOCK_PORT}`;
const DATA_DIR = path.resolve(__dirname, `tests/.tmp/e2e-data-${PORT}`);

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    trace: "off",
    screenshot: "only-on-failure",
    // POSIX 로캘 컨테이너·CI 에서도 한글 다운로드 파일명이 유지되도록
    launchOptions: { env: { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8" } },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 960 } } }],
  webServer: [
    {
      command: "npx tsx tests/mocks/server.ts",
      url: `${MOCK}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: "pipe",
      env: { PORT: String(MOCK_PORT) },
    },
    {
      command: "node tests/e2e/start-server.mjs",
      url: `http://127.0.0.1:${PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        E2E_PORT: String(PORT),
        DATA_DIR,
        STUDIO_ENABLE_TEST_ROUTES: "1",
        STUDIO_PASSWORD: "",
        MAX_UPLOAD_MB: "50",
        // STT — OpenAI 호환 목 (데모·브라우저 제공자도 함께 사용 가능)
        STT_BASE_URL: `${MOCK}/stt/v1`,
        STT_API_KEY: "test-stt-key",
        STT_MODEL: "whisper-1",
        STT_LABEL: "Mock Whisper",
        STT_LANGUAGE: "ko",
        STT_CHUNK_SECONDS: "60",
        // next start 는 운영 빌드라 데모 받아쓰기가 기본으로 꺼진다 — 시험은 흐름 확인용 데모를 직접 켠다
        STT_DEMO_ENABLED: "true",
        // AI — Claude 목 (E2E_LLM_PROVIDER=demo 면 데모 모드)
        LLM_PROVIDER: process.env.E2E_LLM_PROVIDER ?? "anthropic",
        ANTHROPIC_API_KEY: "test-anthropic-key",
        ANTHROPIC_BASE_URL: `${MOCK}/anthropic`,
        // Higgsfield — 목
        HIGGSFIELD_API_KEY_ID: "test-key-id",
        HIGGSFIELD_API_KEY_SECRET: "test-key-secret",
        HIGGSFIELD_BASE_URL: `${MOCK}/higgsfield`,
        // 구글 계정 연결 — 가짜 구글 서버(tests/mocks/google.ts). 실제 구글은 부르지 않는다
        GOOGLE_CLIENT_ID: "test-google-client.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: "test-google-secret",
        GOOGLE_API_BASE_URL: `${MOCK}/google`,
        E2E_MOCK_URL: MOCK,
        // 메일 — 시험용 SMTP(tests/mocks/smtp.ts, delivery.spec.ts 가 띄움)로만 보낸다
        STUDIO_MAIL_TEST_SMTP: `127.0.0.1:${process.env.E2E_SMTP_PORT ?? 3462}`,
      },
    },
  ],
});
