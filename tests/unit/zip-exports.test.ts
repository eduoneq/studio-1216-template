import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { unzipSync } from "fflate";

vi.mock("next/server", () => ({ connection: async () => undefined }));

import { POST as zipRoute } from "@/app/api/projects/[projectId]/exports/zip/route";
import { getDb } from "@/lib/db/client";
import { exportsTable } from "@/lib/db/schema";
import { createExport } from "@/lib/exports/service";
import { compressible, uniqueZipNames, zipFileName } from "@/lib/share/zip";
import { eq } from "drizzle-orm";
import { SAMPLE_SEGMENTS, seedProject } from "./helpers";

const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });
const post = (body: unknown) => new Request("http://127.0.0.1/api/zip", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

interface CentralEntry {
  name: string;
  nameBytes: Buffer;
  flags: number;
  method: number;
}

/** ZIP 중앙 디렉터리를 직접 읽는다 — 항목 이름 바이트와 일반 목적 플래그(0x800 = UTF-8) */
function centralDirectory(buf: Buffer): CentralEntry[] {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("EOCD 없음");
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const out: CentralEntry[] = [];
  for (let n = 0; n < count; n++) {
    expect(buf.readUInt32LE(off)).toBe(0x02014b50);
    const flags = buf.readUInt16LE(off + 8);
    const method = buf.readUInt16LE(off + 10);
    const fnLen = buf.readUInt16LE(off + 28);
    const exLen = buf.readUInt16LE(off + 30);
    const cmLen = buf.readUInt16LE(off + 32);
    const nameBytes = buf.subarray(off + 46, off + 46 + fnLen);
    out.push({ name: nameBytes.toString("utf8"), nameBytes: Buffer.from(nameBytes), flags, method });
    off += 46 + fnLen + exLen + cmLen;
  }
  return out;
}

function hasPython(): boolean {
  try {
    execFileSync("python3", ["-I", "-c", "print(1)"], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

describe("묶어 받기(ZIP)", () => {
  it("이름 규칙: NFC · 같은 이름(대소문자 무시)은 ' (2)' · ZIP 이름 인터뷰이름_결과물_YYMMDD.zip", () => {
    const nfd = "김대표 인터뷰_전사문.txt".normalize("NFD");
    expect(uniqueZipNames([nfd, "김대표 인터뷰_전사문.txt", "a.TXT", "A.txt", "noext", "noext"])).toEqual([
      "김대표 인터뷰_전사문.txt",
      "김대표 인터뷰_전사문 (2).txt",
      "a.TXT",
      "A (2).txt",
      "noext",
      "noext (2)",
    ]);
    // 2026-12-23 23:30 UTC = 한국 시간 12-24
    expect(zipFileName("김대표 인터뷰", Date.UTC(2026, 11, 23, 15, 30))).toBe("김대표 인터뷰_결과물_261224.zip");
    expect(zipFileName("a/b:c", Date.UTC(2026, 0, 2, 0, 0))).toBe("a_b_c_결과물_260102.zip");
    // 텍스트 계열만 압축 — DOCX 는 이름에 xml 이 있어도 이미 압축된 형식
    expect(compressible("text/plain; charset=utf-8")).toBe(true);
    expect(compressible("application/x-subrip; charset=utf-8")).toBe(true);
    expect(compressible("application/json; charset=utf-8")).toBe(true);
    expect(compressible("application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(false);
    expect(compressible("audio/mpeg")).toBe(false);
  });

  it("고른 파일을 ZIP 으로: 파일 수·한글 이름(UTF-8 표시 0x800)·같은 이름 번호·내용 바이트가 맞다", async () => {
    const { project, media } = seedProject({ title: "김대표 인터뷰", segments: SAMPLE_SEGMENTS });
    const a = await createExport({ projectId: project.id, scope: "transcript", format: "txt", mediaId: media.id });
    const b = await createExport({ projectId: project.id, scope: "transcript", format: "txt", mediaId: media.id, options: { timestamps: false } });
    const c = await createExport({ projectId: project.id, scope: "transcript", format: "docx", mediaId: media.id });
    // macOS 에서 온 풀어쓴(NFD) 이름도 NFC 로 들어가야 한다
    getDb().update(exportsTable).set({ fileName: c.fileName.normalize("NFD") }).where(eq(exportsTable.id, c.id)).run();
    expect(a.fileName).toBe(b.fileName);

    const res = await zipRoute(post({ exportIds: [a.id, b.id, c.id] }), p({ projectId: project.id }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    const cd = res.headers.get("content-disposition")!;
    expect(cd).toMatch(new RegExp(`filename\\*=UTF-8''${encodeURIComponent("김대표 인터뷰_결과물_")}\\d{6}\\.zip`));
    const buf = Buffer.from(await res.arrayBuffer());

    const entries = centralDirectory(buf);
    expect(entries).toHaveLength(3);
    expect(entries.map((e) => e.name)).toEqual(["김대표 인터뷰_전사문_interview-1.txt", "김대표 인터뷰_전사문_interview-1 (2).txt", c.fileName.normalize("NFC")]);
    for (const e of entries) {
      expect(e.flags & 0x800).toBe(0x800);
      expect(e.name).toBe(e.name.normalize("NFC"));
      expect(e.nameBytes.equals(Buffer.from(e.name.normalize("NFC"), "utf8"))).toBe(true);
    }
    expect(entries[0]!.method).toBe(8); // 텍스트는 압축
    expect(entries[2]!.method).toBe(0); // DOCX 는 그대로

    const files = unzipSync(new Uint8Array(buf));
    const dataDir = process.env.DATA_DIR!;
    const rowA = getDb().select().from(exportsTable).where(eq(exportsTable.id, a.id)).get()!;
    const rowB = getDb().select().from(exportsTable).where(eq(exportsTable.id, b.id)).get()!;
    expect(Buffer.from(files[entries[0]!.name]!).equals(fs.readFileSync(path.join(dataDir, rowA.storagePath)))).toBe(true);
    expect(Buffer.from(files[entries[1]!.name]!).equals(fs.readFileSync(path.join(dataDir, rowB.storagePath)))).toBe(true);

    if (hasPython()) {
      const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "zip-check-")), "out.zip");
      fs.writeFileSync(tmp, buf);
      const out = execFileSync(
        "python3",
        ["-I", "-c", "import json,sys,zipfile,unicodedata\nz=zipfile.ZipFile(sys.argv[1])\nprint(json.dumps([[i.filename, i.flag_bits & 0x800, unicodedata.is_normalized('NFC', i.filename)] for i in z.infolist()], ensure_ascii=False))", tmp],
        { encoding: "utf8" },
      );
      const rows = JSON.parse(out) as Array<[string, number, boolean]>;
      expect(rows.map((r) => r[0])).toEqual(entries.map((e) => e.name));
      expect(rows.every((r) => r[1] === 0x800 && r[2])).toBe(true);
    }
  });

  it("다른 인터뷰의 파일·빈 목록은 스트림을 시작하기 전에 사유와 함께 거절한다", async () => {
    const one = seedProject({ title: "하나", segments: SAMPLE_SEGMENTS });
    const two = seedProject({ title: "둘", segments: SAMPLE_SEGMENTS });
    const exp = await createExport({ projectId: one.project.id, scope: "transcript", format: "txt", mediaId: one.media.id });
    const wrong = await zipRoute(post({ exportIds: [exp.id] }), p({ projectId: two.project.id }));
    expect(wrong.status).toBe(404);
    expect(((await wrong.json()) as { error: { message: string } }).error.message).toContain("찾을 수 없어요");
    const empty = await zipRoute(post({ exportIds: [] }), p({ projectId: one.project.id }));
    expect(empty.status).toBe(400);
  });
});
