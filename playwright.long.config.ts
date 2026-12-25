import base from "./playwright.config";

/**
 * 장시간 녹음 시험(tests/e2e/*-long.spec.ts) 전용 설정 — 기본 E2E 설정에서 올리기 한도만 넓힌다.
 * 화상 답변 5분 이상 녹화는 수십~백 MB 라 기본 E2E 한도(50MB)를 넘는다. 운영 기본값은 MAX_UPLOAD_MB=2048.
 *
 *   npm run build
 *   E2E_LONG_SEC=630 E2E_FAKE_AUDIO=/abs/speech.wav E2E_PORT=3470 E2E_MOCK_PORT=3471 \
 *     npx playwright test -c playwright.long.config.ts --workers=3 live-recording-long virtual-interview-long
 */
const servers = Array.isArray(base.webServer) ? base.webServer : base.webServer ? [base.webServer] : [];

const config = {
  ...base,
  webServer: servers.map((s) => (s.command.includes("start-server") ? { ...s, env: { ...s.env, MAX_UPLOAD_MB: process.env.E2E_MAX_UPLOAD_MB ?? "1024" } } : s)),
};

export default config;
