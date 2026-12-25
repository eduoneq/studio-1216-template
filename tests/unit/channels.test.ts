import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getSqlite } from "@/lib/db/client";
import { SEED_CHANNELS, createChannel, getChannel, getDefaultChannel, listChannels, updateChannel } from "@/lib/channels/repo";

const SQLITE_MIGRATION = path.resolve(import.meta.dirname, "../../drizzle/0007_guests.sql");
const PG_MIGRATION = path.resolve(import.meta.dirname, "../../drizzle-pg/0007_guests.sql");

function seedStatements(file: string): string[] {
  return fs
    .readFileSync(file, "utf8")
    .split(/--> statement-breakpoint|\n/)
    .map((s) => s.trim())
    .filter((s) => /^INSERT/i.test(s));
}

describe("채널", () => {
  it("처음 값 3개가 들어 있고 하고잡이 기본이다", () => {
    const all = listChannels();
    expect(all.map((c) => [c.name, c.slug, c.email, c.isDefault])).toEqual(
      expect.arrayContaining([
        ["하고잡", "hagojob", "hagojob101@gmail.com", true],
        ["북톡", "booktalk", "", false],
        ["우리집인테리어", "woorijip", "", false],
      ]),
    );
    expect(getDefaultChannel()?.slug).toBe("hagojob");
    expect(SEED_CHANNELS.map((c) => c.id)).toEqual(["ch_seedhagojob", "ch_seedbooktalk", "ch_seedwoorijip"]);
  });

  it("처음 값 넣기는 멱등이다 — 다시 실행해도 늘지 않고, 담당자가 고친 값을 덮어쓰지 않는다", () => {
    updateChannel("ch_seedbooktalk", { name: "북톡 시즌2", email: "book@example.com" });
    const before = listChannels().length;
    const stmts = seedStatements(SQLITE_MIGRATION);
    expect(stmts).toHaveLength(3);
    for (const s of stmts) getSqlite().exec(s);
    for (const s of stmts) getSqlite().exec(s);
    expect(listChannels().length).toBe(before);
    expect(getChannel("ch_seedbooktalk")).toMatchObject({ name: "북톡 시즌2", email: "book@example.com" });
    // Postgres 쪽도 같은 3개를 ON CONFLICT DO NOTHING 으로 넣는다
    const pg = seedStatements(PG_MIGRATION);
    expect(pg).toHaveLength(3);
    expect(pg.every((s) => /ON CONFLICT DO NOTHING;$/.test(s))).toBe(true);
    updateChannel("ch_seedbooktalk", { name: "북톡", email: "" });
  });

  it("추가·이름·메일 고치기·기본 채널·순서", () => {
    const c = createChannel({ name: "동네책방", slug: "town-books", email: "" });
    expect(c.position).toBe(Math.max(...listChannels().map((x) => x.position)));
    expect(() => createChannel({ name: "중복", slug: "town-books" })).toThrow(/이미/);
    expect(() => createChannel({ name: "대문자", slug: "Bad Slug" })).toThrow(/영문 소문자/);
    expect(() => createChannel({ name: " ", slug: "empty-name" })).toThrow(/이름/);
    expect(() => updateChannel(c.id, { email: "nope" })).toThrow(/메일/);
    updateChannel(c.id, { makeDefault: true });
    expect(getDefaultChannel()?.id).toBe(c.id);
    expect(listChannels().filter((x) => x.isDefault)).toHaveLength(1);
    const lastIndex = listChannels().findIndex((x) => x.id === c.id);
    updateChannel(c.id, { move: "up" });
    expect(listChannels().findIndex((x) => x.id === c.id)).toBe(lastIndex - 1);
    updateChannel(listChannels()[0]!.id, { move: "up" }); // 맨 위에서 위로는 그대로
    updateChannel("ch_seedhagojob", { makeDefault: true });
    expect(getDefaultChannel()?.slug).toBe("hagojob");
  });
});

describe("사전 인터뷰 링크의 채널 목록 — channels 표가 정본", () => {
  it("설정의 채널을 그대로 읽고, 출연자 정보의 채널 → 기본 채널 → 나머지 순으로 둔다", async () => {
    const { listChannelsForInvite, findChannel } = await import("@/lib/pre-interview/channels");
    const { createProject, deleteProject } = await import("@/lib/projects/repo");
    const { addGuestToProject } = await import("@/lib/guests/repo");

    expect(listChannelsForInvite()[0]?.slug).toBe("hagojob");
    expect(listChannelsForInvite().map((c) => c.slug)).toEqual(expect.arrayContaining(["hagojob", "booktalk", "woorijip"]));

    const p = createProject({ title: "채널 순서", interviewee: "정채널" });
    addGuestToProject(p.id, { channelId: "ch_seedbooktalk" });
    expect(listChannelsForInvite(p.id).map((c) => c.slug).slice(0, 2)).toEqual(["booktalk", "hagojob"]);

    updateChannel("ch_seedbooktalk", { name: "북톡 시즌2", email: "book@example.com" });
    expect(findChannel("BOOKTALK")).toEqual({ name: "북톡 시즌2", slug: "booktalk", email: "book@example.com" });
    updateChannel("ch_seedbooktalk", { name: "북톡", email: "" });
    expect(findChannel("nope")).toBeNull();
    deleteProject(p.id);
  });
});
