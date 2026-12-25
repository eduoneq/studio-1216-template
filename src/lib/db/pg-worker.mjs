/**
 * Postgres 연결을 붙잡고 있는 워커.
 * 메인 스레드는 better-sqlite3 와 같은 동기 API 로 쿼리하므로, 여기서만 비동기 pg 를 돌립니다.
 * (Next 가 이 파일을 번들하지 않습니다. 경로로 직접 띄웁니다.)
 */
import fs from "node:fs";
import { parentPort, workerData } from "node:worker_threads";

const flag = new Int32Array(workerData.flag);

function fail(error) {
  try {
    fs.writeFileSync(workerData.errorFile, String(error?.stack || error?.message || error));
  } catch {
    /* 오류 파일을 못 써도 플래그는 올린다 */
  }
  Atomics.store(flag, 0, 2);
  Atomics.notify(flag, 0);
}

let Client;
let types;
try {
  // 최상위 import 가 실패하면 이 프로세스의 코드가 실행되지 않아 부모가 타임아웃까지 기다린다.
  const loaded = await import("pg");
  const pg = loaded.default ?? loaded;
  Client = pg.Client;
  types = pg.types;
} catch (err) {
  fail(err);
  process.exit(1);
}

types.setTypeParser(20, (value) => Number(value));
types.setTypeParser(1700, (value) => Number(value));

/**
 * 연결이 끊기면(Neon 무료 플랜의 5분 대기, 풀러·네트워크 끊김, 서버 재시작) 다음 쿼리 때 새로 연결한다.
 * 트랜잭션 도중에 끊기면 조용히 다시 연결하지 않는다 — 앞부분은 서버가 이미 되돌렸으므로
 * 나머지만 트랜잭션 밖에서 저장되는 일을 막고, 다음 ROLLBACK 까지 오류로 돌려준다.
 */
let client = null;
let healthy = false;
let inTxn = false;
let lostInTxn = false;

const CONNECTION_CODES = new Set(["57P01", "57P02", "57P03", "08000", "08003", "08006", "ECONNRESET", "EPIPE", "ETIMEDOUT", "ECONNREFUSED"]);

function isConnectionError(err) {
  return CONNECTION_CODES.has(err?.code) || /Connection terminated|not queryable|connection error|terminating connection/i.test(String(err?.message ?? ""));
}

function markLost(target) {
  if (client !== target) return;
  healthy = false;
  if (inTxn) lostInTxn = true;
}

async function connect() {
  const next = new Client({
    connectionString: workerData.connectionString,
    ssl: workerData.ssl ? { rejectUnauthorized: false } : undefined,
    connectionTimeoutMillis: 20_000,
    keepAlive: true,
  });
  next.on("error", (err) => {
    console.error("[pg] connection error", err?.message ?? err);
    markLost(next);
  });
  next.on("end", () => markLost(next));
  await next.connect();
  const previous = client;
  client = next;
  healthy = true;
  if (previous) previous.end().catch(() => {});
}

async function ensureConnected() {
  if (client && healthy) return;
  await connect();
}

try {
  await connect();
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (id text PRIMARY KEY, applied_at bigint NOT NULL)`);
  const dir = workerData.migrationDir;
  const files = fs.readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
  for (const name of files) {
    const id = name.replace(/\.sql$/, "");
    const existing = await client.query(`SELECT id FROM schema_migrations WHERE id = $1`, [id]);
    if (existing.rowCount > 0) continue;
    const sql = fs.readFileSync(`${dir}/${name}`, "utf8");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query(`INSERT INTO schema_migrations (id, applied_at) VALUES ($1, $2)`, [id, Date.now()]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  }
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
} catch (err) {
  fail(err);
  process.exit(1);
}

async function runOnce(mode, text, params) {
  await ensureConnected();
  if (mode === "exec") {
    await client.query(text);
    return { rows: [], fields: [], rowCount: 0 };
  }
  const res = await client.query({ text, values: params ?? [], rowMode: "array" });
  return { rows: res.rows, fields: res.fields.map((field) => field.name), rowCount: res.rowCount ?? 0 };
}

async function run(mode, text, params) {
  const head = text.trimStart().slice(0, 20).toUpperCase();
  if (lostInTxn) {
    if (head === "ROLLBACK" || head.startsWith("ROLLBACK;")) {
      lostInTxn = false;
      inTxn = false;
      return { rows: [], fields: [], rowCount: 0 };
    }
    const error = new Error("데이터베이스 연결이 끊겨 이번 저장을 되돌렸어요. 다시 시도해 주세요.");
    error.code = "08006";
    throw error;
  }
  if (mode === "exec" && head === "BEGIN") {
    try {
      await runOnce(mode, text, params);
    } catch (err) {
      if (!isConnectionError(err)) throw err;
      healthy = false;
      await runOnce(mode, text, params); // 아직 아무것도 보내지 않았으니 새 연결로 한 번 더
    }
    inTxn = true;
    return { rows: [], fields: [], rowCount: 0 };
  }
  try {
    const result = await runOnce(mode, text, params);
    if (mode === "exec" && (head === "COMMIT" || head === "ROLLBACK")) inTxn = false;
    return result;
  } catch (err) {
    if (!isConnectionError(err)) throw err;
    healthy = false;
    if (inTxn) {
      lostInTxn = true;
      throw err;
    }
    // 트랜잭션 밖의 읽기만 한 번 더 — 쓰기는 서버가 이미 반영했을 수 있어 다시 보내지 않는다
    if (!head.startsWith("SELECT")) throw err;
    return runOnce(mode, text, params);
  }
}

parentPort.on("message", async (msg) => {
  const { port, signal, text, params, mode } = msg;
  try {
    port.postMessage(await run(mode, text, params));
  } catch (err) {
    port.postMessage({ error: err.message, code: err.code ?? null });
  } finally {
    const flag = new Int32Array(signal);
    Atomics.store(flag, 0, 1);
    Atomics.notify(flag, 0);
  }
});
