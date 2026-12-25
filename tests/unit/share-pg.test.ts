import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

/**
 * 결과 전달 표(mail_settings·share_links, drizzle-pg/0006_delivery.sql)를 실제 Postgres 에서 확인한다.
 * 로컬 Postgres 가 STUDIO_PG_URL 로 열려 있을 때만 실행한다(`npm test` 는 건너뜀).
 */
const url = process.env.STUDIO_PG_URL;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-pg-share-"));

describe.skipIf(!url)("Postgres — 메일 연결·공유 링크 표", () => {
  afterAll(async () => {
    const { closeDbForTests } = await import("@/lib/db/client");
    closeDbForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("메일 연결 한 줄(암호문·불리언)과 공유 링크(해시·횟수·끊기·삭제 연쇄)를 저장하고 읽는다", async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_DIR = dir;
    process.env.MAIL_SECRET_KEY = "pg-share-test-key-0123456789abcdef";
    process.env.JOB_WORKER_ENABLED = "false";
    const { resetConfigForTests } = await import("@/lib/server/config");
    resetConfigForTests();
    const { closeDbForTests, getSqlite } = await import("@/lib/db/client");
    closeDbForTests();
    getSqlite().exec("TRUNCATE projects CASCADE");
    getSqlite().exec("DELETE FROM mail_settings");

    // 메일 연결 한 줄
    const { saveMailSettingsRow, getMailSettingsRow, updateMailSettingsRow, deleteMailSettingsRow } = await import("@/lib/mail/repo");
    const { encryptSecret, decryptSecret } = await import("@/lib/mail/secret");
    const { getMailStatus } = await import("@/lib/mail/service");
    const now = Date.now();
    saveMailSettingsRow({
      provider: "naver",
      host: "smtp.naver.com",
      port: 465,
      secure: true,
      username: "owner@naver.com",
      fromName: "스튜디오1216",
      fromAddress: "owner@naver.com",
      passwordEnc: encryptSecret("app-pass-1234"),
      verifiedAt: now,
      lastError: null,
      updatedAt: now,
    });
    const row = getMailSettingsRow()!;
    expect(row).toMatchObject({ provider: "naver", port: 465, secure: true, verifiedAt: now });
    expect(row.passwordEnc).not.toContain("app-pass-1234");
    expect(decryptSecret(row.passwordEnc)).toBe("app-pass-1234");
    updateMailSettingsRow({ secure: false, port: 587, updatedAt: now + 1 });
    expect(getMailSettingsRow()).toMatchObject({ secure: false, port: 587 });
    // 같은 id 로 다시 저장하면 덮어쓴다(upsert)
    saveMailSettingsRow({ ...row, secure: true, port: 465, updatedAt: now + 2 });
    expect(getMailStatus()).toMatchObject({ source: "app", configured: true, provider: "naver", address: "owner@naver.com" });
    expect(JSON.stringify(getMailStatus())).not.toContain("app-pass-1234");
    deleteMailSettingsRow();
    expect(getMailSettingsRow()).toBeUndefined();

    // 공유 링크
    const { createProject } = await import("@/lib/projects/repo");
    const { createMediaSlot, updateMedia } = await import("@/lib/media/repo");
    const { writeTranscriptFromStt } = await import("@/lib/transcripts/repo");
    const { mediaDir, ensureDirFor } = await import("@/lib/server/storage");
    const { createExport, deleteExport } = await import("@/lib/exports/service");
    const share = await import("@/lib/share/service");
    const { prepareExportsZip } = await import("@/lib/share/zip");

    const project = createProject({ title: "Postgres 전달", interviewee: "김인터뷰" });
    const slot = createMediaSlot({ projectId: project.id, originalName: "talk.mp3", sizeBytes: 128, mimeType: "audio/mpeg" });
    const rel = `${mediaDir(project.id, slot.id)}/audio.mp3`;
    await fs.promises.writeFile(await ensureDirFor(rel), Buffer.from("not-audio"));
    const media = updateMedia(slot.id, { status: "ready", durationMs: 9_000, audioPath: rel, kind: "audio", storagePath: rel });
    writeTranscriptFromStt({
      projectId: project.id,
      mediaId: media.id,
      source: "demo",
      provider: "demo",
      model: "demo",
      language: "ko",
      isDemo: true,
      durationMs: 9_000,
      segments: [{ startMs: 0, endMs: 4000, speaker: "인터뷰어", text: "처음 질문입니다." }],
    });
    const exp = await createExport({ projectId: project.id, scope: "transcript", format: "txt", mediaId: media.id });

    const link = share.createShareLink({ exportId: exp.id, origin: "https://studio.example.com" });
    expect(link.expiresAt - link.createdAt).toBe(7 * 86_400_000);
    const found = share.resolveShareToken(link.token)!;
    expect(found.exp.id).toBe(exp.id);
    share.recordShareDownload(link.id);
    share.recordShareDownload(link.id);
    expect(share.listShareLinks(exp.id)).toEqual([expect.objectContaining({ id: link.id, downloadCount: 2 })]);
    share.revokeShareLink(exp.id, link.id);
    expect(share.resolveShareToken(link.token)).toBeNull();
    expect(share.listShareLinks(exp.id)).toEqual([]);

    const zip = await prepareExportsZip(project.id, [exp.id]);
    expect(zip.count).toBe(1);

    const second = share.createShareLink({ exportId: exp.id, days: 30, origin: "https://studio.example.com" });
    await deleteExport(exp.id);
    expect(share.getShareLinkRow(second.id)).toBeUndefined();
  });
});
