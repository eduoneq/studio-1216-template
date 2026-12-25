import { describe, expect, it, vi } from "vitest";

// 라우트의 apiRoute() 는 요청 범위에서만 동작하는 connection() 을 부른다 — 단위 테스트에서는 바로 통과시킨다
vi.mock("next/server", () => ({ connection: async () => undefined }));

import { GET as listRoute, POST as createRoute } from "@/app/api/projects/[projectId]/exports/route";
import { DELETE as deleteRoute, GET as downloadRoute, HEAD as headRoute } from "@/app/api/exports/[exportId]/route";
import { GET as previewRoute } from "@/app/api/exports/[exportId]/preview/route";
import type { ExportListResponse } from "@/lib/exports/catalog";
import type { ExportDTO } from "@/lib/types";
import { SAMPLE_SEGMENTS, seedProject } from "./helpers";

const url = "http://127.0.0.1/api/test";
const post = (body: unknown) => new Request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const get = (headers: Record<string, string> = {}) => new Request(url, { headers });
const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });

async function errorOf(res: Response): Promise<{ code: string; message: string }> {
  return ((await res.json()) as { error: { code: string; message: string } }).error;
}

describe("보관 문서 API (S12-F06)", () => {
  it("creates, lists, downloads (attachment, Korean filename), previews and deletes", async () => {
    const { project, media } = seedProject({ title: "김대표 인터뷰", segments: SAMPLE_SEGMENTS });

    const created = await createRoute(post({ scope: "transcript", format: "txt", mediaId: media.id, options: { timestamps: true, speakers: true } }), p({ projectId: project.id }));
    expect(created.status).toBe(201);
    const { export: exp } = (await created.json()) as { export: ExportDTO };
    expect(exp.fileName).toBe("김대표 인터뷰_전사문_interview-1.txt");
    expect(exp.downloadUrl).toBe(`/api/exports/${exp.id}`);

    const list = (await (await listRoute(get(), p({ projectId: project.id }))).json()) as ExportListResponse;
    expect(list.exports.map((e) => e.id)).toEqual([exp.id]);
    expect(list.available.transcripts[0]).toMatchObject({ mediaId: media.id, mediaName: "interview-1.m4a", version: 1, hasTimestamps: true });
    expect(list.available.draft).toBeNull();

    const dl = await downloadRoute(get(), p({ exportId: exp.id }));
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    const cd = dl.headers.get("content-disposition")!;
    expect(cd.startsWith("attachment;")).toBe(true);
    expect(cd).toContain(`filename*=UTF-8''${encodeURIComponent("김대표 인터뷰_전사문_interview-1.txt")}`);
    const bytes = Buffer.from(await dl.arrayBuffer());
    expect(bytes.length).toBe(exp.sizeBytes);
    expect(bytes.toString("utf8")).toContain("[00:04] 김대표: 대학 때부터");

    const head = await headRoute(new Request(url, { method: "HEAD" }), p({ exportId: exp.id }));
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe(String(exp.sizeBytes));

    const range = await downloadRoute(get({ range: "bytes=0-2" }), p({ exportId: exp.id }));
    expect(range.status).toBe(206);
    expect([...Buffer.from(await range.arrayBuffer())]).toEqual([0xef, 0xbb, 0xbf]);

    const preview = await previewRoute(get(), p({ exportId: exp.id }));
    expect(preview.status).toBe(200);
    const pv = (await preview.json()) as { format: string; content: string; fileName: string };
    expect(pv.format).toBe("txt");
    expect(pv.fileName).toBe(exp.fileName);
    expect(pv.content.startsWith("김대표 인터뷰 — 전사문\n")).toBe(true);
    expect(pv.content).toBe(bytes.toString("utf8").replace(/^﻿/, "").replace(/\r\n/g, "\n"));

    const del = await deleteRoute(new Request(url, { method: "DELETE" }), p({ exportId: exp.id }));
    expect(del.status).toBe(200);
    const gone = await downloadRoute(get(), p({ exportId: exp.id }));
    expect(gone.status).toBe(404);
    expect((await errorOf(gone)).code).toBe("NOT_FOUND");
    const empty = (await (await listRoute(get(), p({ projectId: project.id }))).json()) as ExportListResponse;
    expect(empty.exports).toEqual([]);
  });

  it("returns Korean validation errors", async () => {
    const { project, media } = seedProject({ segments: SAMPLE_SEGMENTS });
    const bad = await createRoute(post({ scope: "transcript", format: "pdf" }), p({ projectId: project.id }));
    expect(bad.status).toBe(400);
    expect((await errorOf(bad)).code).toBe("VALIDATION");

    const noDraft = await createRoute(post({ scope: "drafts", format: "md" }), p({ projectId: project.id }));
    expect(noDraft.status).toBe(400);
    expect(await errorOf(noDraft)).toMatchObject({ code: "NO_DRAFT", message: expect.stringContaining("아직 정리가 없어요") });

    const combo = await createRoute(post({ scope: "qa", format: "vtt" }), p({ projectId: project.id }));
    expect((await errorOf(combo)).code).toBe("BAD_FORMAT");

    const docx = await createRoute(post({ scope: "transcript", format: "docx", mediaId: media.id }), p({ projectId: project.id }));
    const { export: d } = (await docx.json()) as { export: ExportDTO };
    const pv = await previewRoute(get(), p({ exportId: d.id }));
    expect(pv.status).toBe(409);
    expect((await errorOf(pv)).code).toBe("PREVIEW_UNSUPPORTED");

    const badId = await downloadRoute(get(), p({ exportId: "../../secret" }));
    expect(badId.status).toBe(400);
    expect((await errorOf(badId)).code).toBe("BAD_ID");

    const noProject = await listRoute(get(), p({ projectId: "pj_doesnotexist0000" }));
    expect(noProject.status).toBe(404);
  });
});
