import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

/**
 * 비주얼 넓히기를 실제 Postgres 에서 확인한다 — 0013 열(source_kind·source_id·channel), 세로 숏폼(provider local) 행, 출처·채널 응답.
 * 로컬 Postgres 가 STUDIO_PG_URL 로 열려 있을 때만 실행한다(`npm test` 는 건너뜀).
 */
const url = process.env.STUDIO_PG_URL;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-pg-visuals-"));

describe.skipIf(!url)("Postgres — 비주얼 넓히기", () => {
  afterAll(async () => {
    const { closeDbForTests } = await import("@/lib/db/client");
    closeDbForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("0013 열을 저장·조회하고, 마이그레이션을 다시 적용해도 그대로다", async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_DIR = dir;
    process.env.JOB_WORKER_ENABLED = "false";
    const { resetConfigForTests } = await import("@/lib/server/config");
    resetConfigForTests();
    const { closeDbForTests, getSqlite } = await import("@/lib/db/client");
    closeDbForTests();
    getSqlite().exec("TRUNCATE projects CASCADE");

    const { createProject } = await import("@/lib/projects/repo");
    const { createMediaSlot, updateMedia } = await import("@/lib/media/repo");
    const { insertVisual, getVisual, listVisuals, toVisualDTO } = await import("@/lib/higgsfield/repo");
    const { createVisual } = await import("@/lib/higgsfield/service");

    const project = createProject({ title: "PG 비주얼" });
    const cover = insertVisual({
      projectId: project.id,
      kind: "shortform_cover",
      model: "recraft/v4.1/text-to-image",
      prompt: "Calm studio still life, no text.",
      params: { aspectRatio: "9:16", modelAspectRatio: "9:16", origin: { kind: "manual", id: null, title: "책 한 권이 바꾼 가게", text: "책 한 권이 바꾼 가게", isDemo: false }, channel: { slug: "booktalk", name: "북톡" } },
      sourceKind: "manual",
      channel: "booktalk",
    });
    const dto = toVisualDTO(getVisual(cover.id)!);
    expect(dto).toMatchObject({ kind: "shortform_cover", sourceKind: "manual", sourceId: null, channel: "booktalk" });

    // 세로 숏폼: Higgsfield 키 없이 만들어진다 (provider local)
    const slot = createMediaSlot({ projectId: project.id, originalName: "clip.mp4", sizeBytes: 100 });
    const media = updateMedia(slot.id, { status: "ready", durationMs: 30_000, storagePath: `media/${project.id}/${slot.id}/original.mp4` });
    const vertical = createVisual(project.id, { kind: "shortform_vertical", prompt: "", mediaId: media.id, startMs: 1000, endMs: 6000, frame: "crop" });
    expect(vertical).toMatchObject({ provider: "local", model: "local/ffmpeg-vertical-crop", status: "queued" });
    expect(listVisuals(project.id).map((v) => v.kind).sort()).toEqual(["shortform_cover", "shortform_vertical"]);

    // 출처·채널 응답: channels 표(0007 기본값)에서 이름을 읽고, 출처가 없으면 빈 목록
    const { getVisualSourcesResponse } = await import("@/lib/higgsfield/service");
    const res = getVisualSourcesResponse(project.id);
    expect(res.channels.map((c) => c.slug)).toEqual(expect.arrayContaining(["hagojob", "booktalk", "woorijip"]));
    expect(res.channels.find((c) => c.slug === "booktalk")).toMatchObject({ name: "북톡", moodLabel: "책·책갈피" });
    expect(res.defaultChannel).toBeNull();
    expect(res.sources).toEqual([]);

    // IF NOT EXISTS — 다시 적용해도 오류 없음
    const sql = fs.readFileSync(path.resolve(process.cwd(), "drizzle-pg/0013_visuals_more.sql"), "utf8");
    getSqlite().exec(sql);
    expect(toVisualDTO(getVisual(cover.id)!).channel).toBe("booktalk");
  });
});
