#!/usr/bin/env node
/**
 * E2E 서버 실행: 데이터 폴더를 비운 뒤 `next start` (빌드는 미리 `npm run build`).
 * Playwright webServer 가 호출한다. 환경 변수는 playwright.config.ts 에서 넘어온다.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";

const dataDir = process.env.DATA_DIR;
if (dataDir) {
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
}
const port = process.env.E2E_PORT ?? "3216";
const child = spawn("npx", ["next", "start", "-p", port, "-H", "127.0.0.1"], { stdio: "inherit", env: process.env });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));
