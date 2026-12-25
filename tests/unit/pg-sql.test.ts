import { describe, expect, it } from "vitest";
import { aliasCaseMap, bindNamed, bindPositional, rowObject } from "@/lib/db/sql-shape";

describe("Postgres SQL 바인딩", () => {
  it("물음표를 $n 으로 바꾸고 인용 안의 물음표는 그대로 둔다", () => {
    const bound = bindPositional(`SELECT * FROM jobs WHERE type = ? AND stage = '왜?' AND id = ?`, ["transcribe", "job_1"]);
    expect(bound.text).toBe(`SELECT * FROM jobs WHERE type = $1 AND stage = '왜?' AND id = $2`);
    expect(bound.params).toEqual(["transcribe", "job_1"]);
  });

  it("@name 은 같은 번호를 재사용한다", () => {
    const bound = bindNamed(`UPDATE jobs SET updated_at = @now, heartbeat_at = @now WHERE type = @type`, { now: 10, type: "qa" });
    expect(bound.text).toBe(`UPDATE jobs SET updated_at = $1, heartbeat_at = $1 WHERE type = $2`);
    expect(bound.params).toEqual([10, "qa"]);
  });

  it("별칭 대소문자를 복원한다", () => {
    const sql = `SELECT COUNT(*) AS n, (SELECT COUNT(*) FROM media_files) AS failedMedia`;
    const aliases = aliasCaseMap(sql);
    expect(rowObject(["n", "failedmedia"], [2, 1], aliases)).toEqual({ n: 2, failedMedia: 1 });
  });
});
