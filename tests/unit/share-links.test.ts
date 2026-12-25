import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// apiRoute() 의 connection() 만 바로 통과시키고, proxy 가 쓰는 NextResponse 는 그대로 둔다
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => undefined }));

import { GET as listRoute, POST as createRoute } from "@/app/api/exports/[exportId]/share/route";
import { DELETE as revokeRoute } from "@/app/api/exports/[exportId]/share/[linkId]/route";
import { GET as downloadRoute, HEAD as headRoute } from "@/app/api/s/[token]/route";
import { DELETE as deleteExportRoute } from "@/app/api/exports/[exportId]/route";
import { getDb } from "@/lib/db/client";
import { shareLinks } from "@/lib/db/schema";
import { createExport } from "@/lib/exports/service";
import { hashShareToken, publicOrigin, resolveShareToken } from "@/lib/share/service";
import type { CreatedShareLinkDTO, ShareListResponse } from "@/lib/share/catalog";
import { resetConfigForTests } from "@/lib/server/config";
import { proxy } from "@/proxy";
import { eq } from "drizzle-orm";
import { SAMPLE_SEGMENTS, seedProject } from "./helpers";

const url = "https://studio.example.com/api/exports/x/share";
const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });
const post = (body: unknown) => new Request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function seedShare(days?: number) {
  const { project, media } = seedProject({ title: "김대표 인터뷰", segments: SAMPLE_SEGMENTS });
  const exp = await createExport({ projectId: project.id, scope: "transcript", format: "txt", mediaId: media.id });
  const res = await createRoute(post(days === undefined ? {} : { days }), p({ exportId: exp.id }));
  return { project, exp, res, link: res.status === 201 ? ((await res.json()) as { link: CreatedShareLinkDTO }).link : null };
}

const dl = (token: string, headers: Record<string, string> = {}, q = "") => downloadRoute(new Request(`https://studio.example.com/api/s/${token}${q}`, { headers }), p({ token }));

describe("공유 링크 (로그인 없이 받기)", () => {
  it("만들기: 기본 7일, 43자 토큰, DB 에는 해시만 — 주소는 요청 출처 기준", async () => {
    const { exp, res, link } = await seedShare();
    expect(res.status).toBe(201);
    expect(link!.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(link!.url).toBe(`https://studio.example.com/s/${link!.token}`);
    expect(link!.expiresAt - link!.createdAt).toBe(7 * 86_400_000);
    const row = getDb().select().from(shareLinks).where(eq(shareLinks.id, link!.id)).get()!;
    expect(row.tokenHash).toBe(hashShareToken(link!.token));
    expect(row.tokenHash).not.toBe(link!.token);
    expect(JSON.stringify(row)).not.toContain(link!.token);
    const list = (await (await listRoute(new Request(url), p({ exportId: exp.id }))).json()) as ShareListResponse;
    expect(list.links.map((l) => l.id)).toEqual([link!.id]);
    expect(JSON.stringify(list)).not.toContain(link!.token);
  });

  it("링크 주소의 앱 주소: STUDIO_PUBLIC_URL > X-Forwarded-Host > Host > 요청 URL, 이상한 Host 는 쓰지 않는다", () => {
    const r = (headers: Record<string, string>) => new Request("http://localhost:3000/api/x", { headers });
    expect(publicOrigin(r({}))).toBe("http://localhost:3000");
    expect(publicOrigin(r({ host: "127.0.0.1:3460" }))).toBe("http://127.0.0.1:3460");
    expect(publicOrigin(r({ host: "internal:80", "x-forwarded-host": "studio1216.example.com", "x-forwarded-proto": "https" }))).toBe("https://studio1216.example.com");
    expect(publicOrigin(r({ host: "evil.example.com/path?x=" }))).toBe("http://localhost:3000");
    process.env.STUDIO_PUBLIC_URL = "https://app.example.com/";
    try {
      expect(publicOrigin(r({ host: "127.0.0.1:3460" }))).toBe("https://app.example.com");
    } finally {
      delete process.env.STUDIO_PUBLIC_URL;
    }
  });

  it("기간은 1·7·30일만", async () => {
    const one = await seedShare(1);
    expect(one.link!.expiresAt - one.link!.createdAt).toBe(86_400_000);
    const thirty = await seedShare(30);
    expect(thirty.link!.expiresAt - thirty.link!.createdAt).toBe(30 * 86_400_000);
    const bad = await seedShare(2);
    expect(bad.res.status).toBe(400);
  });

  it("내려받기: 같은 바이트·첨부·한글 이름·공개 헤더, 처음부터 받는 요청만 센다", async () => {
    const { exp, link } = await seedShare();
    const first = await dl(link!.token);
    expect(first.status).toBe(200);
    expect(first.headers.get("x-robots-tag")).toContain("noindex");
    expect(first.headers.get("cache-control")).toBe("private, no-store");
    expect(first.headers.get("referrer-policy")).toBe("no-referrer");
    expect(first.headers.get("content-disposition")).toContain(`filename*=UTF-8''${encodeURIComponent(exp.fileName)}`);
    expect(first.headers.get("content-disposition")!.startsWith("attachment")).toBe(true);
    const bytes = Buffer.from(await first.arrayBuffer());
    expect(bytes.length).toBe(exp.sizeBytes);

    const mid = await dl(link!.token, { range: "bytes=10-20" });
    expect(mid.status).toBe(206);
    await mid.arrayBuffer();
    const inline = await dl(link!.token, {}, "?inline=1");
    // 텍스트 파일은 inline 요청이어도 첨부로 내려 준다(재생 가능한 음성·영상만 inline)
    expect(inline.headers.get("content-disposition")!.startsWith("attachment")).toBe(true);
    await inline.arrayBuffer();
    const head = await headRoute(new Request(`https://studio.example.com/api/s/${link!.token}`, { method: "HEAD" }), p({ token: link!.token }));
    expect(head.status).toBe(200);

    const row = getDb().select().from(shareLinks).where(eq(shareLinks.id, link!.id)).get()!;
    // 첫 내려받기 1 + inline=1(텍스트라 첨부로 처리) 1 — Range 중간·HEAD 는 세지 않음
    expect(row.downloadCount).toBe(2);
    expect(row.lastDownloadedAt).toBeGreaterThan(0);
  });

  it("만료·끊김·없는 토큰·모양이 틀린 토큰은 모두 같은 404", async () => {
    const { exp, link } = await seedShare(1);
    expect(resolveShareToken(link!.token)).not.toBeNull();
    expect(resolveShareToken(link!.token, Date.now() + 2 * 86_400_000)).toBeNull();

    const revoked = await revokeRoute(new Request(url, { method: "DELETE" }), p({ exportId: exp.id, linkId: link!.id }));
    expect(revoked.status).toBe(200);
    const again = await revokeRoute(new Request(url, { method: "DELETE" }), p({ exportId: exp.id, linkId: link!.id }));
    expect(again.status).toBe(200);

    const bodies: string[] = [];
    for (const token of [link!.token, "A".repeat(43), "short", `${link!.token.slice(0, 42)}!`]) {
      const res = await dl(token);
      expect(res.status).toBe(404);
      expect(res.headers.get("x-robots-tag")).toContain("noindex");
      bodies.push(await res.text());
    }
    expect(new Set(bodies).size).toBe(1);
    expect(bodies[0]).toContain("링크가 만료됐거나 끊겼어요");
    const list = (await (await listRoute(new Request(url), p({ exportId: exp.id }))).json()) as ShareListResponse;
    expect(list.links).toEqual([]);
  });

  it("내보낸 파일을 지우면 링크도 함께 사라진다", async () => {
    const { exp, link } = await seedShare();
    expect((await dl(link!.token)).status).toBe(200);
    await deleteExportRoute(new Request(url, { method: "DELETE" }), p({ exportId: exp.id }));
    expect((await dl(link!.token)).status).toBe(404);
    expect(getDb().select().from(shareLinks).where(eq(shareLinks.id, link!.id)).get()).toBeUndefined();
  });

  it("다른 파일의 링크는 끊을 수 없다", async () => {
    const a = await seedShare();
    const b = await seedShare();
    const res = await revokeRoute(new Request(url, { method: "DELETE" }), p({ exportId: b.exp.id, linkId: a.link!.id }));
    expect(res.status).toBe(404);
    expect((await dl(a.link!.token)).status).toBe(200);
  });
  it("접속 비밀번호를 켜도 /s/ 화면과 /api/s/ 는 로그인 없이 열리고, 다른 화면·API 는 그대로 막힌다", async () => {
    const { project, exp, link } = await seedShare();
    process.env.STUDIO_PASSWORD = "share-test-password";
    resetConfigForTests();
    try {
      const page = proxy(new NextRequest(`https://studio.example.com/s/${link!.token}`));
      expect(page.headers.get("location")).toBeNull();
      expect(page.headers.get("x-robots-tag")).toContain("noindex");
      expect(page.headers.get("referrer-policy")).toBe("no-referrer");
      const other = proxy(new NextRequest(`https://studio.example.com/projects/${project.id}`));
      expect(other.headers.get("location")).toContain("/login");

      const file = await dl(link!.token);
      expect(file.status).toBe(200);
      await file.arrayBuffer();
      const list = await listRoute(new Request(url), p({ exportId: exp.id }));
      expect(list.status).toBe(401);
      const create = await createRoute(post({ days: 7 }), p({ exportId: exp.id }));
      expect(create.status).toBe(401);
    } finally {
      delete process.env.STUDIO_PASSWORD;
      resetConfigForTests();
    }
  });
});
