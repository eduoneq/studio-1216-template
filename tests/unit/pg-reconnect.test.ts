import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";

/**
 * Postgres 연결이 서버 쪽에서 끊겼을 때(Neon 무료 플랜의 5분 대기, 풀러·네트워크 끊김, 서버 재시작)
 * 다음 쿼리에서 새로 연결하는지, 트랜잭션 도중에 끊기면 나머지를 트랜잭션 밖에서 저장하지 않는지 본다.
 * 로컬 Postgres 가 STUDIO_PG_URL 로 열려 있을 때만 실행한다. `npm test` 는 건너뛴다.
 */
const url = process.env.STUDIO_PG_URL;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-pg-reconnect-"));

describe.skipIf(!url)("Postgres 끊긴 연결 다시 맺기", () => {
  afterAll(async () => {
    const { closeDbForTests } = await import("@/lib/db/client");
    closeDbForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function setup() {
    process.env.DATABASE_URL = url;
    process.env.DATA_DIR = dir;
    process.env.JOB_WORKER_ENABLED = "false";
    const { resetConfigForTests } = await import("@/lib/server/config");
    resetConfigForTests();
    const { closeDbForTests, getSqlite } = await import("@/lib/db/client");
    closeDbForTests();
    return getSqlite();
  }

  async function terminate(pid: number) {
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    try {
      await admin.query("SELECT pg_terminate_backend($1)", [pid]);
    } finally {
      await admin.end();
    }
    await new Promise((r) => setTimeout(r, 300));
  }

  it("쉬는 동안 서버가 연결을 끊어도 다음 쿼리는 새 연결로 성공한다", async () => {
    const db = await setup();
    const first = db.prepare("SELECT pg_backend_pid() AS pid").get() as { pid: number };
    await terminate(first.pid);
    const second = db.prepare("SELECT pg_backend_pid() AS pid").get() as { pid: number };
    expect(second.pid).not.toBe(first.pid);
    db.exec("CREATE TABLE IF NOT EXISTS reconnect_probe (id text PRIMARY KEY)");
    db.exec("TRUNCATE reconnect_probe");
    db.prepare("INSERT INTO reconnect_probe (id) VALUES (?)").run("after-reconnect");
    expect(db.prepare("SELECT count(*) AS n FROM reconnect_probe").get()).toEqual({ n: 1 });
  });

  it("트랜잭션 도중에 끊기면 나머지를 저장하지 않고 실패하며, 그다음 쿼리는 정상", async () => {
    const db = await setup();
    db.exec("CREATE TABLE IF NOT EXISTS reconnect_probe (id text PRIMARY KEY)");
    db.exec("TRUNCATE reconnect_probe");
    const insert = db.prepare("INSERT INTO reconnect_probe (id) VALUES (?)");
    const txn = db.transaction(() => {
      insert.run("before-drop");
      try {
        db.prepare("SELECT pg_terminate_backend(pg_backend_pid())").get();
      } catch {
        /* 연결이 끊긴 쿼리 — 앱 코드가 잡고 계속하는 경우를 흉내 */
      }
      insert.run("after-drop");
    });
    expect(() => txn()).toThrow();
    const rows = db.prepare("SELECT id FROM reconnect_probe ORDER BY id").all();
    expect(rows).toEqual([]);
    insert.run("next");
    expect(db.prepare("SELECT id FROM reconnect_probe").all()).toEqual([{ id: "next" }]);
    db.exec("DROP TABLE reconnect_probe");
  });
});
