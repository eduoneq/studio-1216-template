import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";

/**
 * 테스트 파일마다 독립된 DATA_DIR(임시 SQLite·파일 저장소)을 쓴다.
 * 작업 실행기는 끄고(JOB_WORKER_ENABLED=false) 테스트가 직접 처리기를 호출한다.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio1216-test-"));
process.env.DATA_DIR = dir;
process.env.MIGRATIONS_DIR = path.resolve(import.meta.dirname, "../../drizzle");
process.env.JOB_WORKER_ENABLED = "false";
// 테스트가 실제 외부 API 를 호출하지 않도록 키 제거
for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "STT_API_KEY", "STT_BASE_URL", "LLM_BASE_URL", "TTS_API_KEY", "TTS_BASE_URL", "HIGGSFIELD_API_KEY_ID", "HIGGSFIELD_API_KEY_SECRET", "HF_CREDENTIALS", "STUDIO_PASSWORD", "DATABASE_URL", "BLOB_READ_WRITE_TOKEN", "VERCEL", "CRON_SECRET", "STUDIO_USE_BUNDLED_FFMPEG"]) {
  delete process.env[k];
}

afterAll(async () => {
  const { closeDbForTests } = await import("@/lib/db/client");
  closeDbForTests();
  fs.rmSync(dir, { recursive: true, force: true });
});
