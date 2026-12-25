import "server-only";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MessageChannel, Worker, receiveMessageOnPort } from "node:worker_threads";
import { aliasCaseMap, bindSql, rowObject } from "./sql-shape";

// 워커는 이 파일을 번들에 넣지 않고 경로로 띄운다. 여기서 pg 를 참조하면
// 서버 트레이스가 node_modules/pg 와 그 의존성을 함수에 같이 넣는다.
import "pg";

/**
 * better-sqlite3 가 쓰는 prepare/run/get/all/transaction 표면을 Postgres 워커 위에 올립니다.
 * Drizzle 의 SQLite 세션이 `stmt.raw()` 로 컬럼 순서 배열을 받기 때문에 rowMode=array 결과를 그대로 넘깁니다.
 */

interface QueryResult {
  rows: unknown[][];
  fields: string[];
  rowCount: number;
  error?: string;
  code?: string | null;
}

interface WorkerHandle {
  worker: Worker;
  url: string;
  depth: number;
}

const g = globalThis as unknown as { __studioPg?: WorkerHandle };

function workerFile(): string {
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "src/lib/db/pg-worker.mjs");
}

function migrationDir(): string {
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "drizzle-pg");
}

function needsSsl(url: string): boolean {
  return !/localhost|127\.0\.0\.1|sslmode=disable/i.test(url);
}

function openWorker(url: string): WorkerHandle {
  const flagBuffer = new SharedArrayBuffer(4);
  const flag = new Int32Array(flagBuffer);
  const errorFile = path.join(/*turbopackIgnore: true*/ os.tmpdir(), `studio-pg-error-${process.pid}.txt`);
  try {
    fs.rmSync(/*turbopackIgnore: true*/ errorFile, { force: true });
  } catch {
    /* 없음 */
  }
  const worker = new Worker(workerFile(), {
    workerData: {
      connectionString: url,
      migrationDir: migrationDir(),
      ssl: needsSsl(url),
      flag: flagBuffer,
      errorFile,
    },
  });
  // 워커가 모듈 로드나 연결에 실패하면 fail() 이 플래그를 올리고 즉시 깨어난다.
  const wait = Atomics.wait(flag, 0, 0, 15_000);
  if (flag[0] !== 1) {
    const detail = fs.existsSync(/*turbopackIgnore: true*/ errorFile) ? fs.readFileSync(/*turbopackIgnore: true*/ errorFile, "utf8") : `wait=${wait} flag=${flag[0]}`;
    void worker.terminate();
    throw new Error(`Postgres 에 연결하지 못했어요. DATABASE_URL 과 마이그레이션을 확인해 주세요.\n${detail}`);
  }
  return { worker, url, depth: 0 };
}

function handle(): WorkerHandle {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL 이 없어요.");
  if (g.__studioPg && g.__studioPg.url === url) return g.__studioPg;
  if (g.__studioPg) void g.__studioPg.worker.terminate();
  g.__studioPg = openWorker(url);
  return g.__studioPg;
}

function callWorker(mode: "query" | "exec", text: string, params: unknown[]): QueryResult {
  const current = handle();
  const { port1, port2 } = new MessageChannel();
  const signalBuffer = new SharedArrayBuffer(4);
  const signal = new Int32Array(signalBuffer);
  current.worker.postMessage({ mode, text, params, port: port2, signal: signalBuffer }, [port2]);
  const status = Atomics.wait(signal, 0, 0, 120_000);
  if (status === "timed-out") throw new Error("Postgres 쿼리가 시간 한도를 넘었어요.");
  const message = receiveMessageOnPort(port1);
  if (!message) throw new Error("Postgres 워커가 응답하지 않았어요.");
  const result = message.message as QueryResult;
  if (result.error) {
    const error = new Error(result.error);
    (error as Error & { code?: string | null }).code = result.code;
    throw error;
  }
  return result;
}

interface Statement {
  run: (...args: unknown[]) => { changes: number; lastInsertRowid: number };
  get: (...args: unknown[]) => Record<string, unknown> | undefined;
  all: (...args: unknown[]) => Record<string, unknown>[];
  raw: () => { all: (...args: unknown[]) => unknown[][]; get: (...args: unknown[]) => unknown[] | undefined };
}

function statement(sql: string): Statement {
  const aliases = aliasCaseMap(sql);
  const exec = (...args: unknown[]) => {
    const bound = bindSql(sql, args);
    return callWorker("query", bound.text, bound.params);
  };
  return {
    run(...args) {
      const result = exec(...args);
      return { changes: result.rowCount, lastInsertRowid: 0 };
    },
    get(...args) {
      const result = exec(...args);
      const row = result.rows[0];
      return row ? rowObject(result.fields, row, aliases) : undefined;
    },
    all(...args) {
      const result = exec(...args);
      return result.rows.map((row) => rowObject(result.fields, row, aliases));
    },
    raw() {
      return {
        all(...args) {
          return exec(...args).rows;
        },
        get(...args) {
          return exec(...args).rows[0];
        },
      };
    },
  };
}

function runTxn(fn: (...args: unknown[]) => unknown, args: unknown[]): unknown {
  const current = handle();
  const nested = current.depth > 0;
  const savepoint = `sp_${current.depth}`;
  callWorker("exec", nested ? `SAVEPOINT ${savepoint}` : "BEGIN", []);
  current.depth += 1;
  try {
    const result = fn(...args);
    current.depth -= 1;
    callWorker("exec", nested ? `RELEASE SAVEPOINT ${savepoint}` : "COMMIT", []);
    return result;
  } catch (error) {
    current.depth -= 1;
    try {
      callWorker("exec", nested ? `ROLLBACK TO SAVEPOINT ${savepoint}` : "ROLLBACK", []);
    } catch {
      /* 이미 끊긴 연결 */
    }
    throw error;
  }
}

export interface PgCompatDatabase {
  prepare: (sql: string) => Statement;
  exec: (sql: string) => void;
  transaction: (fn: (...args: unknown[]) => unknown) => ((...args: unknown[]) => unknown) & {
    deferred: (...args: unknown[]) => unknown;
    immediate: (...args: unknown[]) => unknown;
    exclusive: (...args: unknown[]) => unknown;
  };
  close: () => void;
}

export function createPgCompatDatabase(): PgCompatDatabase {
  handle();
  const transaction = (fn: (...args: unknown[]) => unknown) => {
    const wrapped = (...args: unknown[]) => runTxn(fn, args);
    wrapped.deferred = wrapped;
    wrapped.immediate = wrapped;
    wrapped.exclusive = wrapped;
    return wrapped;
  };
  return {
    prepare: statement,
    exec: (sql) => {
      callWorker("exec", sql, []);
    },
    transaction,
    close: () => {
      if (g.__studioPg) {
        void g.__studioPg.worker.terminate();
        g.__studioPg = undefined;
      }
    },
  };
}

export function closePgForTests(): void {
  if (g.__studioPg) {
    void g.__studioPg.worker.terminate();
    g.__studioPg = undefined;
  }
}

export function usesPostgres(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}
