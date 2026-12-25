import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "pg";
import { getTableColumns, getTableName, is, Table } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

/**
 * 마이그레이션 올리기 리허설 — 이미 데이터가 들어 있는 운영 DB 에 새 마이그레이션을 얹는 경우.
 *
 * 1) 빈 Postgres 에 운영이 이미 가진 마이그레이션(BASE)만 적용하고 schema_migrations 에 적는다.
 * 2) 그때 있던 표마다 행을 넣는다(외래 키 순서대로, 기본값이 있는 칸은 비워 DB 기본값을 쓴다).
 * 3) 앱의 DB 연결을 열어 나머지 마이그레이션을 실제 경로(pg-worker)로 적용한다.
 * 4) 행 수가 그대로인지, 새로 생긴 NOT NULL 칸이 기본값으로 채워졌는지, 앱 스키마의 모든 표·칸을 읽을 수 있는지,
 *    예전 코드처럼 옛 칸만 넣는 INSERT 가 계속 되는지 본다.
 *
 * 데이터베이스를 통째로 지웠다 다시 만들므로 전용 빈 DB 의 주소(STUDIO_PG_UPGRADE_URL)가 있을 때만 돈다.
 */
const url = process.env.STUDIO_PG_UPGRADE_URL;
/** 운영(298352b)이 이미 적용한 마이그레이션 */
const BASE = ["0000_init", "0001_virtual_interview", "0002_pre_interview", "0003_live_recording"];
const MIGRATION_DIR = path.resolve(import.meta.dirname, "../../drizzle-pg");
const ROWS_PER_TABLE = 3;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-pg-upgrade-"));

interface ColumnInfo {
  name: string;
  dataType: string;
  nullable: boolean;
  hasDefault: boolean;
}

async function columnsOf(c: Client, table: string): Promise<ColumnInfo[]> {
  const r = await c.query(
    `SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
    [table],
  );
  return r.rows.map((x) => ({ name: x.column_name, dataType: x.data_type, nullable: x.is_nullable === "YES", hasDefault: x.column_default !== null }));
}

async function foreignKeys(c: Client): Promise<Array<{ table: string; column: string; refTable: string; refColumn: string }>> {
  const r = await c.query(
    `SELECT tc.table_name, kcu.column_name, ccu.table_name AS ref_table, ccu.column_name AS ref_column
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
       JOIN information_schema.constraint_column_usage ccu ON tc.constraint_name = ccu.constraint_name AND tc.table_schema = ccu.table_schema
      WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`,
  );
  return r.rows.map((x) => ({ table: x.table_name, column: x.column_name, refTable: x.ref_table, refColumn: x.ref_column }));
}

async function tablesOf(c: Client): Promise<string[]> {
  const r = await c.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations' ORDER BY table_name`);
  return r.rows.map((x) => x.table_name as string);
}

/** 부모 표가 먼저 오도록 정렬 */
function fkOrder(tables: string[], fks: Array<{ table: string; refTable: string }>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (t: string, stack: Set<string>) => {
    if (seen.has(t) || stack.has(t)) return;
    stack.add(t);
    for (const fk of fks) if (fk.table === t && fk.refTable !== t) visit(fk.refTable, stack);
    stack.delete(t);
    seen.add(t);
    out.push(t);
  };
  for (const t of tables) visit(t, new Set());
  return out;
}

/** 칸 종류에 맞는 값 — JSON 을 담는 text 칸은 앱이 읽을 수 있게 NULL(허용 시) 또는 '[]' */
function valueFor(col: ColumnInfo, table: string, i: number, jsonCols: Set<string>, tag: string): unknown {
  const t = col.dataType;
  if (t === "integer" || t === "bigint" || t === "smallint") return col.name.endsWith("_at") ? 1_790_000_000_000 + i : i;
  if (t === "double precision" || t === "real" || t === "numeric") return 1.5 + i;
  if (t === "boolean") return i % 2 === 0;
  if (jsonCols.has(`${table}.${col.name}`)) return col.nullable ? null : "[]";
  return `${tag}_${col.name}_${i}`;
}

/** 앱 스키마(SQLite 정의 = PG 와 같은 표·칸 이름)에서 JSON 칸 목록 */
async function jsonColumns(): Promise<Set<string>> {
  const schema = await import("@/lib/db/schema");
  const out = new Set<string>();
  for (const v of Object.values(schema)) {
    if (!is(v, Table)) continue;
    for (const col of Object.values(getTableColumns(v))) {
      if (/json/i.test(col.columnType)) out.add(`${getTableName(v)}.${col.name}`);
    }
  }
  return out;
}

async function seedTables(c: Client, onlyColumns: Map<string, Set<string>> | null, tag: string): Promise<Map<string, number>> {
  const tables = await tablesOf(c);
  const fks = await foreignKeys(c);
  const jsonCols = await jsonColumns();
  const inserted = new Map<string, number>();
  for (const table of fkOrder(tables, fks)) {
    const cols = (await columnsOf(c, table)).filter((col) => !onlyColumns || onlyColumns.get(table)?.has(col.name));
    if (!cols.length) continue;
    for (let i = 0; i < ROWS_PER_TABLE; i++) {
      const names: string[] = [];
      const values: unknown[] = [];
      for (const col of cols) {
        const fk = fks.find((f) => f.table === table && f.column === col.name);
        if (fk) {
          if (fk.refTable === table) continue;
          const parent = await c.query(`SELECT "${fk.refColumn}" AS v FROM "${fk.refTable}" ORDER BY "${fk.refColumn}" LIMIT 1 OFFSET $1`, [i % ROWS_PER_TABLE]);
          if (!parent.rowCount) {
            if (col.nullable) continue;
            throw new Error(`${table}.${col.name}: 부모 행 없음`);
          }
          names.push(col.name);
          values.push(parent.rows[0].v);
          continue;
        }
        if (col.hasDefault && col.name !== "id") continue;
        names.push(col.name);
        values.push(col.name === "id" ? `${tag}_${table}_${i}` : valueFor(col, table, i, jsonCols, tag));
      }
      // 한 프로젝트에 하나만 두는 표(유일 색인)는 부모가 겹치면 건너뛴다
      try {
        await c.query("SAVEPOINT s");
        await c.query(`INSERT INTO "${table}" (${names.map((n) => `"${n}"`).join(", ")}) VALUES (${names.map((_, k) => `$${k + 1}`).join(", ")})`, values);
        await c.query("RELEASE SAVEPOINT s");
        inserted.set(table, (inserted.get(table) ?? 0) + 1);
      } catch (err) {
        await c.query("ROLLBACK TO SAVEPOINT s");
        if (!/duplicate key/.test(String(err))) throw new Error(`${table} 넣기 실패: ${String(err)}`);
      }
    }
  }
  return inserted;
}

describe.skipIf(!url)("마이그레이션 올리기 리허설(데이터 있는 DB)", () => {
  afterAll(async () => {
    const { closeDbForTests } = await import("@/lib/db/client");
    closeDbForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("운영 스키마(0000~0003)에 데이터를 넣은 뒤 새 마이그레이션을 얹어도 데이터가 그대로이고 앱이 읽는다", async () => {
    const c = new Client({ connectionString: url });
    await c.connect();
    try {
      await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
      await c.query(`CREATE TABLE schema_migrations (id text PRIMARY KEY, applied_at bigint NOT NULL)`);
      for (const id of BASE) {
        await c.query(fs.readFileSync(path.join(MIGRATION_DIR, `${id}.sql`), "utf8"));
        await c.query(`INSERT INTO schema_migrations (id, applied_at) VALUES ($1, $2)`, [id, Date.now()]);
      }
      const baseTables = await tablesOf(c);
      expect(baseTables).toHaveLength(17);
      const baseColumns = new Map<string, Set<string>>();
      for (const t of baseTables) baseColumns.set(t, new Set((await columnsOf(c, t)).map((x) => x.name)));

      await c.query("BEGIN");
      const seeded = await seedTables(c, null, "old");
      await c.query("COMMIT");
      // 17개 표 모두에 행이 들어갔다
      expect([...seeded.keys()].sort()).toEqual([...baseTables].sort());
      const before = new Map<string, number>();
      for (const t of baseTables) before.set(t, Number((await c.query(`SELECT count(*) AS n FROM "${t}"`)).rows[0].n));

      // 3) 앱 연결 — pg-worker 가 나머지 마이그레이션을 적용한다
      process.env.DATABASE_URL = url;
      process.env.DATA_DIR = dir;
      process.env.JOB_WORKER_ENABLED = "false";
      const { resetConfigForTests } = await import("@/lib/server/config");
      resetConfigForTests();
      const { closeDbForTests, getDb } = await import("@/lib/db/client");
      closeDbForTests();
      getDb();

      const applied = (await c.query(`SELECT id FROM schema_migrations ORDER BY id`)).rows.map((x) => x.id as string);
      const files = fs.readdirSync(MIGRATION_DIR).filter((f) => f.endsWith(".sql")).map((f) => f.replace(/\.sql$/, "")).sort();
      expect(applied).toEqual(files);

      // 4-1) 옛 표의 행 수가 그대로
      for (const t of baseTables) {
        expect(Number((await c.query(`SELECT count(*) AS n FROM "${t}"`)).rows[0].n), t).toBe(before.get(t));
      }

      // 4-2) 옛 표에 새로 생긴 NOT NULL 칸은 기본값으로 다 채워졌다
      const added: string[] = [];
      for (const t of baseTables) {
        for (const col of await columnsOf(c, t)) {
          if (baseColumns.get(t)!.has(col.name)) continue;
          added.push(`${t}.${col.name}`);
          if (!col.nullable) {
            const nulls = Number((await c.query(`SELECT count(*) AS n FROM "${t}" WHERE "${col.name}" IS NULL`)).rows[0].n);
            expect(nulls, `${t}.${col.name}`).toBe(0);
          }
        }
      }
      expect(added).toEqual(expect.arrayContaining(["pre_interview_requests.email", "pre_interview_requests.source", "interview_sessions.mode", "interview_answers.skipped", "media_files.frame_rate", "visuals.source_kind"]));

      // 시드 채널 3개(0007)는 들어가 있다
      const channels = (await c.query(`SELECT slug FROM channels ORDER BY position`)).rows.map((x) => x.slug);
      expect(channels).toEqual(["hagojob", "booktalk", "woorijip"]);

      // 4-3) 앱 스키마의 모든 표·칸을 앱(drizzle)으로 읽을 수 있다 — 옛 행에서 새 칸 이름이 빠진 곳이 없다
      const schema = await import("@/lib/db/schema");
      let tableCount = 0;
      for (const v of Object.values(schema)) {
        if (!is(v, Table)) continue;
        tableCount++;
        const rows = getDb().select().from(v).all() as unknown[];
        if (baseTables.includes(getTableName(v))) expect(rows.length, getTableName(v)).toBe(before.get(getTableName(v)));
      }
      expect(tableCount).toBeGreaterThanOrEqual(baseTables.length);

      // 4-4) 예전 코드(298352b)처럼 옛 칸만 넣는 INSERT 도 계속 된다 — 운영 코드를 올리기 전 미리보기가 먼저 마이그레이션해도 안전
      await c.query("BEGIN");
      const again = await seedTables(c, baseColumns, "oldcode");
      await c.query("COMMIT");
      for (const t of ["projects", "media_files", "interview_sessions", "interview_invites", "interview_runs", "interview_answers", "pre_interview_requests", "visuals", "jobs"]) {
        expect(again.get(t) ?? 0, t).toBeGreaterThan(0);
      }
    } finally {
      await c.end();
    }
  });
});
