import "server-only";
import fs from "node:fs";
import { createRequire } from "node:module";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { closePgForTests, createPgCompatDatabase, usesPostgres, type PgCompatDatabase } from "./pg-compat";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema>;

interface DbHolder {
  sqlite: PgCompatDatabase | import("better-sqlite3").Database;
  db: Db;
  key: string;
}

const g = globalThis as unknown as { __studioDb?: DbHolder };

function openSqliteFile(file: string): import("better-sqlite3").Database {
  const require = createRequire(import.meta.url);
  const Database = require("better-sqlite3") as typeof import("better-sqlite3");
  return new Database(file);
}

/**
 * 로컬·테스트는 SQLite 파일, DATABASE_URL 이 있으면 Postgres (Neon·Supabase).
 * Postgres 도 Drizzle SQLite 세션으로 붙입니다. 컬럼 의미(0/1, epoch ms, JSON 텍스트)를 스키마가 같게 맞춰 두었습니다.
 */
export function getDb(): Db {
  if (process.env.VERCEL && !usesPostgres()) {
    throw new AppError(
      "DB_NOT_CONFIGURED",
      "연결 필요: Vercel 에서는 DATABASE_URL(Neon 또는 Supabase Postgres)이 있어야 해요. SQLite 파일은 서버리스 인스턴스에 남지 않아요.",
      { status: 503 },
    );
  }
  const key = usesPostgres() ? `pg:${process.env.DATABASE_URL}` : `sqlite:${getConfig().databaseFile}`;
  if (g.__studioDb && g.__studioDb.key === key) return g.__studioDb.db;

  if (usesPostgres()) {
    const sqlite = createPgCompatDatabase();
    const db = drizzle(sqlite as unknown as import("better-sqlite3").Database, { schema });
    g.__studioDb = { sqlite, db, key };
    return db;
  }

  const cfg = getConfig();
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const sqlite = openSqliteFile(cfg.databaseFile);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("synchronous = NORMAL");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: cfg.migrationsDir });
  g.__studioDb = { sqlite, db, key };
  return db;
}

export function getSqlite(): import("better-sqlite3").Database {
  getDb();
  return g.__studioDb!.sqlite as import("better-sqlite3").Database;
}

/** 테스트용: 연결 닫기 */
export function closeDbForTests(): void {
  if (g.__studioDb) {
    const sqlite = g.__studioDb.sqlite as { close?: () => void };
    sqlite.close?.();
    g.__studioDb = undefined;
  }
  closePgForTests();
}

export { schema };
