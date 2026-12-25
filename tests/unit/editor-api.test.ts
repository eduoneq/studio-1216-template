import { describe, expect, it, vi } from "vitest";

// 라우트의 apiRoute() 는 요청 범위에서만 동작하는 connection() 을 부른다 — 단위 테스트에서는 바로 통과시킨다
vi.mock("next/server", () => ({ connection: async () => undefined }));

import { GET as listRevisionsRoute } from "@/app/api/media/[mediaId]/transcript/revisions/route";
import { GET as getRevisionRoute } from "@/app/api/media/[mediaId]/transcript/revisions/[revisionId]/route";
import { POST as restoreRoute } from "@/app/api/media/[mediaId]/transcript/revisions/[revisionId]/restore/route";
import { POST as speakersRoute } from "@/app/api/media/[mediaId]/transcript/speakers/route";
import { getTranscriptDTO, saveTranscriptEdits } from "@/lib/transcripts/repo";
import { listRecentEvents } from "@/lib/server/events";
import type { RevisionDTO, SegmentDTO, TranscriptDTO } from "@/lib/types";
import { seedProject, SAMPLE_SEGMENTS } from "./helpers";

const req = (body?: unknown) =>
  new Request("http://127.0.0.1/api/test", body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });

function editFirst(mediaId: string, text: string): TranscriptDTO {
  const t = getTranscriptDTO(mediaId)!;
  return saveTranscriptEdits(mediaId, {
    baseVersion: t.version,
    segments: t.segments.map((s, i) => ({ id: s.id, startMs: s.startMs, endMs: s.endMs, speaker: s.speaker, text: i === 0 ? text : s.text })),
  });
}

describe("수정 이력 API (S12-F03)", () => {
  it("lists revisions, previews one and restores it as a new version", async () => {
    const { media } = seedProject({ segments: SAMPLE_SEGMENTS });
    editFirst(media.id, "첫 문장을 고쳤습니다.");

    const listRes = await listRevisionsRoute(req(), p({ mediaId: media.id }));
    expect(listRes.status).toBe(200);
    const { revisions } = (await listRes.json()) as { revisions: RevisionDTO[] };
    expect(revisions.map((r) => r.reason).sort()).toEqual(["initial", "save"]);
    const initial = revisions.find((r) => r.reason === "initial")!;
    expect(initial.version).toBe(1);
    expect(initial.segmentCount).toBe(SAMPLE_SEGMENTS.length);

    const one = await getRevisionRoute(req(), p({ mediaId: media.id, revisionId: initial.id }));
    expect(one.status).toBe(200);
    const preview = (await one.json()) as { revisionId: string; segments: SegmentDTO[] };
    expect(preview.revisionId).toBe(initial.id);
    expect(preview.segments[0]!.text).toBe(SAMPLE_SEGMENTS[0]!.text);
    expect(preview.segments.map((s) => s.idx)).toEqual(SAMPLE_SEGMENTS.map((_, i) => i));

    // 낡은 기준 버전 → 충돌
    const stale = await restoreRoute(req({ baseVersion: 1 }), p({ mediaId: media.id, revisionId: initial.id }));
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { error: { code: string } }).error.code).toBe("VERSION_CONFLICT");

    const ok = await restoreRoute(req({ baseVersion: 2 }), p({ mediaId: media.id, revisionId: initial.id }));
    expect(ok.status).toBe(200);
    const { transcript } = (await ok.json()) as { transcript: TranscriptDTO };
    expect(transcript.version).toBe(3);
    expect(transcript.segments[0]!.text).toBe(SAMPLE_SEGMENTS[0]!.text);
    // 복원 직전 내용(v2)도 이력에 남는다
    const after = (await (await listRevisionsRoute(req(), p({ mediaId: media.id }))).json()) as { revisions: RevisionDTO[] };
    expect(after.revisions.some((r) => r.reason === "restore" && r.version === 2)).toBe(true);
    expect(listRecentEvents(5, media.projectId).some((e) => e.type === "transcript.restored")).toBe(true);
  });

  it("validates ids and reports missing revisions", async () => {
    const { media } = seedProject({ segments: SAMPLE_SEGMENTS });
    const badId = await getRevisionRoute(req(), p({ mediaId: media.id, revisionId: "../etc" }));
    expect(badId.status).toBe(400);
    const missing = await getRevisionRoute(req(), p({ mediaId: media.id, revisionId: "rev_doesnotexist00" }));
    expect(missing.status).toBe(404);
    const noMedia = await listRevisionsRoute(req(), p({ mediaId: "md_doesnotexist00" }));
    expect(noMedia.status).toBe(404);
    const badBody = await restoreRoute(req({ baseVersion: "x" }), p({ mediaId: media.id, revisionId: "rev_doesnotexist00" }));
    expect(badBody.status).toBe(400);
    expect(((await badBody.json()) as { error: { code: string } }).error.code).toBe("VALIDATION");
  });

  it("returns an empty list for media without a transcript", async () => {
    const { media } = seedProject();
    const res = await listRevisionsRoute(req(), p({ mediaId: media.id }));
    expect(((await res.json()) as { revisions: unknown[] }).revisions).toEqual([]);
  });
});

describe("화자 일괄 변경 API (S12-F03)", () => {
  it("renames a speaker across all segments as a new version", async () => {
    const { media } = seedProject({ segments: SAMPLE_SEGMENTS });
    const res = await speakersRoute(req({ from: "김대표", to: "  김민지 대표 ", baseVersion: 1 }), p({ mediaId: media.id }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { transcript: TranscriptDTO; renamed: number };
    expect(body.renamed).toBe(SAMPLE_SEGMENTS.filter((s) => s.speaker === "김대표").length);
    expect(body.transcript.version).toBe(2);
    expect(body.transcript.segments.filter((s) => s.speaker === "김민지 대표")).toHaveLength(body.renamed);
    expect(body.transcript.segments.some((s) => s.speaker === "김대표")).toBe(false);
    // 다시 열어도 그대로
    expect(getTranscriptDTO(media.id)!.segments[1]!.speaker).toBe("김민지 대표");
  });

  it("rejects unknown speakers, identical names, stale versions and bad bodies", async () => {
    const { media } = seedProject({ segments: SAMPLE_SEGMENTS });
    const code = async (r: Response) => ((await r.json()) as { error: { code: string } }).error.code;
    const unknown = await speakersRoute(req({ from: "없는 사람", to: "A", baseVersion: 1 }), p({ mediaId: media.id }));
    expect([unknown.status, await code(unknown)]).toEqual([404, "SPEAKER_NOT_FOUND"]);
    const same = await speakersRoute(req({ from: "김대표", to: "김대표", baseVersion: 1 }), p({ mediaId: media.id }));
    expect([same.status, await code(same)]).toEqual([400, "SAME_SPEAKER"]);
    const stale = await speakersRoute(req({ from: "김대표", to: "B", baseVersion: 9 }), p({ mediaId: media.id }));
    expect([stale.status, await code(stale)]).toEqual([409, "VERSION_CONFLICT"]);
    const bad = await speakersRoute(req({ from: "", to: "B", baseVersion: 1 }), p({ mediaId: media.id }));
    expect([bad.status, await code(bad)]).toEqual([400, "VALIDATION"]);
    // 화자 지우기
    const cleared = await speakersRoute(req({ from: "인터뷰어", to: "", baseVersion: 1 }), p({ mediaId: media.id }));
    expect(cleared.status).toBe(200);
    expect(((await cleared.json()) as { transcript: TranscriptDTO }).transcript.segments[0]!.speaker).toBeNull();
    const noTranscript = seedProject();
    const none = await speakersRoute(req({ from: "A", to: "B", baseVersion: 1 }), p({ mediaId: noTranscript.media.id }));
    expect([none.status, await code(none)]).toEqual([404, "NO_TRANSCRIPT"]);
  });
});
