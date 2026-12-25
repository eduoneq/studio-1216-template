import fs from "node:fs";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// 라우트의 apiRoute() 는 요청 범위에서만 동작하는 connection() 을 부른다 — 단위 테스트에서는 바로 통과시킨다
vi.mock("next/server", () => ({ connection: async () => undefined }));
import { POST as cutRoute } from "@/app/api/media/[mediaId]/cut/route";
import { POST as clipRoute } from "@/app/api/media/[mediaId]/edit/clip/route";
import { getSqlite } from "@/lib/db/client";
import { listExportRows } from "@/lib/exports/repo";
import { claimNextJob, enqueueJob, getJob } from "@/lib/jobs/queue";
import type { JobContext } from "@/lib/jobs/types";
import { runProcess } from "@/lib/media/ffmpeg";
import { mediaProcessHandler } from "@/lib/media/process-job";
import { createMediaSlot, getMedia, updateMedia } from "@/lib/media/repo";
import { ensureEditRow, setEditApproval, updateEditLines, updateEditRow } from "@/lib/media/edit/repo";
import { buildEditDeliverables, getEditState } from "@/lib/media/edit/service";
import { copyReviewItem, getReviewItem, listReviewItems, saveReviewItem } from "@/lib/review";
import { cutHandler } from "@/lib/media/silence/cut-job";
import { createProject } from "@/lib/projects/repo";
import { resetConfigForTests } from "@/lib/server/config";
import { ensureDirFor, mediaDir, resolveDataPath, tmpDir } from "@/lib/server/storage";
import { saveTranscriptEdits, writeTranscriptFromStt } from "@/lib/transcripts/repo";
import type { ExportDTO, JobDTO } from "@/lib/types";

/**
 * 촬영본 편집 → 컷 반영 (실제 ffmpeg) — 소리 4초 + 무음 2초를 4번 반복한 영상(24초).
 *   줄: 0~4 '음...'(지움) · 6~10 본론 하나 · 12~16 '다시 할게요'(지움) · 18~22 본론 둘
 *   줄만: 0~4·12~16 을 빼서 남길 길이 16초
 *   둘 다(여백 0.2초): 0~5.8 · 10.2~17.8 · 22.2~24 를 빼서 남길 길이 8.8초 (지운 줄 옆 여백 조각은 함께 뺀다)
 */

const AUDIO_EXPR = "aevalsrc='if(lt(mod(t,6),4),0.4*sin(2*PI*440*t),0)|if(lt(mod(t,6),4),0.4*sin(2*PI*660*t),0)':s=48000:d=24";
const SETTINGS = { noiseDb: -35, minSilenceMs: 800, paddingMs: 200 };
const SEGMENTS = [
  { startMs: 0, endMs: 4_000, speaker: "김대표", text: "음..." },
  { startMs: 6_000, endMs: 10_000, speaker: "김대표", text: "본론 첫 문장이에요." },
  { startMs: 12_000, endMs: 16_000, speaker: "김대표", text: "다시 할게요" },
  { startMs: 18_000, endMs: 22_000, speaker: "김대표", text: "본론 둘째 문장이에요." },
];
const FRAME = 1 / 25;

let video: string;

async function ffmpeg(args: string[]): Promise<void> {
  const r = await runProcess("ffmpeg", ["-hide_banner", "-nostdin", "-y", ...args]);
  if (r.code !== 0) throw new Error(r.stderr.slice(-600));
}

async function durations(file: string): Promise<{ audio: number; video: number | null }> {
  const r = await runProcess("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,duration", "-of", "json", file]);
  const data = JSON.parse(r.stdout.toString("utf8")) as { streams: Array<{ codec_type: string; duration?: string }> };
  const v = data.streams.find((s) => s.codec_type === "video");
  return { audio: Number(data.streams.find((s) => s.codec_type === "audio")?.duration), video: v ? Number(v.duration) : null };
}

beforeAll(async () => {
  resetConfigForTests();
  const dir = path.join(tmpDir(), "edit-fixtures");
  fs.mkdirSync(dir, { recursive: true });
  video = path.join(dir, "pattern.mp4");
  await ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25:duration=24", "-f", "lavfi", "-i", AUDIO_EXPR, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", video]);
}, 120_000);

beforeEach(() => {
  delete process.env.LLM_PROVIDER;
  resetConfigForTests();
  getSqlite().prepare(`UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')`).run();
});

function ctxFor(type: "media_process" | "media_cut", onProgress?: (v: number, stage?: string | null) => void): JobContext {
  const job = claimNextJob(type, Date.now() + 60_000);
  if (!job) throw new Error(`${type} job not claimed`);
  return { job, signal: new AbortController().signal, progress: onProgress ?? (() => undefined), setExternalId: () => undefined };
}

async function uploadWithTranscript() {
  const project = createProject({ title: "편집 시험" });
  const slot = createMediaSlot({ projectId: project.id, originalName: "pattern.mp4", sizeBytes: fs.statSync(video).size });
  const rel = `${mediaDir(project.id, slot.id)}/original.mp4`;
  fs.copyFileSync(video, await ensureDirFor(rel));
  updateMedia(slot.id, { storagePath: rel, status: "processing", uploadedBytes: slot.sizeBytes });
  enqueueJob({ type: "media_process", projectId: project.id, mediaId: slot.id, payload: {} });
  await mediaProcessHandler.run(ctxFor("media_process"));
  const media = getMedia(slot.id)!;
  const transcript = writeTranscriptFromStt({ projectId: project.id, mediaId: media.id, source: "stt", provider: "test", model: "m", language: "ko", isDemo: false, durationMs: media.durationMs, segments: SEGMENTS });
  return { project, media, transcript };
}

type MediaRoute = (req: Request, ctx: { params: Promise<{ mediaId: string }> }) => Promise<Response>;
async function post<T>(route: MediaRoute, mediaId: string, body: unknown) {
  const res = await route(new Request(`http://127.0.0.1/api/media/${mediaId}/x`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ mediaId }) });
  return { status: res.status, json: (await res.json()) as T & { error?: { code: string; message: string } } };
}
type CutRes = { exports: ExportDTO[]; job: JobDTO | null; plan: { keptMs: number; removedMs: number; cutCount: number; durationMs: number } };

const read = (projectId: string, e: ExportDTO) => fs.readFileSync(resolveDataPath(listExportRows(projectId).find((r) => r.id === e.id)!.storagePath), "utf8");
const cueTimes = (srt: string) => [...srt.matchAll(/(\d\d):(\d\d):(\d\d),(\d{3}) --> (\d\d):(\d\d):(\d\d),(\d{3})/g)].map((m) => [Number(m[3]) * 1000 + Number(m[4]), Number(m[7]) * 1000 + Number(m[8])]);

/** 첫째·셋째 줄을 지우고 컷 승인까지 */
function markAndApprove(mediaId: string) {
  const ids = getEditState(mediaId).edit.lines.map((l) => l.id);
  const edit = updateEditLines(mediaId, { changes: [{ id: ids[0]!, cut: true }, { id: ids[2]!, cut: true }] });
  return setEditApproval(mediaId, { key: "cut", approved: true, version: edit.version });
}

describe("촬영본 편집 → 컷 반영 (실제 ffmpeg)", () => {
  it("줄만: 승인 전 400, 화면이 본 뒤 바뀌면 409, 컷 리스트 CSV·원본 시간 자막·컷 반영 자막·영상 길이", async () => {
    const { project, media } = await uploadWithTranscript();
    const ids = getEditState(media.id).edit.lines.map((l) => l.id);
    const marked = updateEditLines(media.id, { changes: [{ id: ids[0]!, cut: true }, { id: ids[2]!, cut: true }] });
    const outputs = ["xml", "csv", "srt_source", "srt", "video"];

    const notApproved = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, mode: "lines", editVersion: marked.version, outputs });
    expect(notApproved.status).toBe(400);
    expect(notApproved.json.error?.code).toBe("CUT_NOT_APPROVED");
    expect(notApproved.json.error?.message).toContain("컷 구간을 확인했고 승인합니다");

    const approved = setEditApproval(media.id, { key: "cut", approved: true, version: marked.version });
    const stale = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, mode: "lines", editVersion: marked.version, outputs });
    expect(stale.status).toBe(409);
    expect(stale.json.error?.code).toBe("EDIT_CHANGED");

    const res = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, mode: "lines", editVersion: approved.version, outputs });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect(res.json.plan).toMatchObject({ keptMs: 16_000, removedMs: 8_000, cutCount: 2 });
    expect(res.json.exports.map((e) => e.format)).toEqual(["xml", "csv", "srt", "srt"]);
    for (const e of res.json.exports) {
      expect(e.fileName.startsWith("편집 시험_컷반영_pattern")).toBe(true);
      expect(e.options).toMatchObject({ mode: "lines", noiseDb: null, cutLines: 2, editVersion: approved.version, cutCount: 2 });
    }
    expect(res.json.exports.find((e) => e.format === "xml")!.title).toBe("컷 반영 컷 목록 · pattern.mp4");

    const csv = read(project.id, res.json.exports.find((e) => e.format === "csv")!);
    expect(csv.slice(1).split("\r\n")).toEqual([
      "시작,끝,길이,사유,유지/삭제",
      "00:00:00.000,00:00:04.000,00:00:04.000,직접 표시,삭제",
      "00:00:04.000,00:00:12.000,00:00:08.000,,유지",
      "00:00:12.000,00:00:16.000,00:00:04.000,직접 표시,삭제",
      "00:00:16.000,00:00:24.000,00:00:08.000,,유지",
      "",
    ]);

    const [sourceSrt, cutSrt] = res.json.exports.filter((e) => e.format === "srt");
    expect(sourceSrt!.options.subtitle).toBe("source");
    expect(sourceSrt!.fileName).toContain("원본시간");
    expect(cutSrt!.options.subtitle).toBe("cut");
    const src = read(project.id, sourceSrt!);
    expect(cueTimes(src)).toEqual([
      [6_000, 10_000],
      [18_000, 22_000],
    ]);
    expect(src).not.toContain("다시 할게요");
    const moved = read(project.id, cutSrt!);
    expect(cueTimes(moved)).toEqual([
      [2_000, 6_000],
      [10_000, 14_000],
    ]);
    expect(moved).toContain("김대표: 본론 둘째 문장이에요.");

    const stages: string[] = [];
    await cutHandler.run(ctxFor("media_cut", (_v, s) => void (s && stages.push(s))));
    expect(stages.some((s) => s.startsWith("컷 반영 영상을 만드는 중이에요"))).toBe(true);
    const mp4 = listExportRows(project.id).find((r) => r.format === "mp4")!;
    expect(mp4.fileName).toBe("편집 시험_컷반영_pattern.mp4");
    const d = await durations(resolveDataPath(mp4.storagePath));
    expect(Math.abs(d.video! - 16)).toBeLessThanOrEqual(FRAME + 1e-3);
    expect(Math.abs(d.video! - d.audio)).toBeLessThan(0.05);

    // 검수·내보내기 묶음이 방금 만든 컷 리스트·자막 2종을 집는다
    const deliver = await buildEditDeliverables(media.id);
    expect(deliver.files.filter((f) => f.export).map((f) => f.kind)).toEqual(["csv", "srt_source", "srt"]);
  });

  it("둘 다: 무음과 지운 줄을 합치고, 지운 줄 옆 여백 조각도 빼며, CSV 사유에 둘 다 적는다", async () => {
    const { project, media } = await uploadWithTranscript();
    const approved = markAndApprove(media.id);
    const res = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, mode: "both", editVersion: approved.version, outputs: ["csv", "srt", "audio"] });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect(res.json.plan.cutCount).toBe(3);
    expect(Math.abs(res.json.plan.keptMs - 8_800)).toBeLessThan(250);
    const rows = read(project.id, res.json.exports.find((e) => e.format === "csv")!).slice(1).split("\r\n").filter(Boolean).slice(1);
    expect(rows.map((r) => r.split(",").slice(3).join(","))).toEqual(["직접 표시 · 무음,삭제", ",유지", "직접 표시 · 무음,삭제", ",유지", "무음,삭제"]);
    expect(res.json.exports[0]!.options).toMatchObject({ mode: "both", noiseDb: -35, cutLines: 2 });

    await cutHandler.run(ctxFor("media_cut"));
    const m4a = listExportRows(project.id).find((r) => r.format === "m4a")!;
    const d = await durations(resolveDataPath(m4a.storagePath));
    expect(Math.abs(d.audio * 1000 - res.json.plan.keptMs)).toBeLessThanOrEqual(40);
  });

  it("무음만(기존): 삭제 표시가 있어도 줄은 빼지 않고 승인도 요구하지 않는다", async () => {
    const { media } = await uploadWithTranscript();
    const ids = getEditState(media.id).edit.lines.map((l) => l.id);
    updateEditLines(media.id, { changes: [{ id: ids[0]!, cut: true }] });
    const res = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, outputs: ["srt"] });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect(res.json.exports[0]!.fileName.startsWith("편집 시험_무음뺌_pattern")).toBe(true);
    expect(res.json.exports[0]!.options.mode).toBe("silence");
    expect(cueTimes(read(res.json.exports[0]!.projectId, res.json.exports[0]!))).toHaveLength(4);
  });

  it("승인 뒤 전사문이 바뀌면 줄 삭제 컷을 막는다(EDIT_STALE)", async () => {
    const { media, transcript } = await uploadWithTranscript();
    const approved = markAndApprove(media.id);
    saveTranscriptEdits(media.id, {
      baseVersion: transcript.version,
      segments: transcript.segments.map((s, i) => ({ id: s.id, startMs: s.startMs, endMs: s.endMs, speaker: s.speaker, text: i === 1 ? "본론 첫 문장을 고쳤어요." : s.text })),
    });
    expect(getEditState(media.id).edit.transcriptChanged).toBe(true);
    const res = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, mode: "lines", editVersion: approved.version, outputs: ["xml"] });
    expect(res.status).toBe(409);
    expect(res.json.error?.code).toBe("EDIT_STALE");
  });

  it("숏폼 후보 한 구간을 영상으로: 후보 안의 삭제 줄은 빼고, 길이 ±1프레임, 파일 이름에 '숏폼'과 후보 번호", async () => {
    const { project, media } = await uploadWithTranscript();
    const row = ensureEditRow(media);
    // 둘째~넷째 줄(6~22초) 후보, 그 안의 셋째 줄(12~16초 '다시 할게요')은 지운다 → 6~12 + 16~22 = 12초
    updateEditLines(media.id, { changes: [{ id: getEditState(media.id).edit.lines[2]!.id, cut: true }] });
    const saved = updateEditRow(row.id, () => ({
      highlights: [{ id: "h1", title: "본론 하나", reason: "시험 후보", startLine: 2, endLine: 4, startMs: 6_000, endMs: 22_000 }],
      highlightsMeta: { at: Date.now(), provider: "시험", model: null, isDemo: false, dropped: 0 },
    }));
    const blocked = await post(clipRoute, media.id, { highlightId: "h1", output: "video" });
    expect(blocked.json.error?.code).toBe("HIGHLIGHTS_NOT_APPROVED");
    setEditApproval(media.id, { key: "highlights", approved: true, version: saved.version });
    const res = await post<{ job: JobDTO }>(clipRoute, media.id, { highlightId: "h1", output: "video" });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect(getJob(res.json.job.id)!.payload).toMatchObject({ keeps: [{ startMs: 6_000, endMs: 12_000 }, { startMs: 16_000, endMs: 22_000 }], keptMs: 12_000, cutCount: 1 });

    const stages: string[] = [];
    await cutHandler.run(ctxFor("media_cut", (_v, s) => void (s && stages.push(s))));
    expect(stages.some((s) => s.startsWith("숏폼 영상을 만드는 중이에요"))).toBe(true);
    const mp4 = listExportRows(project.id).find((r) => r.format === "mp4")!;
    expect(mp4.fileName).toContain("숏폼");
    expect(mp4.fileName).toContain("1_본론 하나");
    expect(mp4.options).toMatchObject({ variant: "clip", startMs: 6_000, endMs: 22_000 });
    const d = await durations(resolveDataPath(mp4.storagePath));
    expect(Math.abs(d.video! - 12)).toBeLessThanOrEqual(FRAME + 1e-3);
  });
});

describe("검수·내보내기 항목 (촬영본 편집 600·700·800 · 컷 반영 자막 910)", () => {
  const stateOf = async (projectId: string) => Object.fromEntries((await listReviewItems(projectId)).map((e) => [e.item.id, e]));

  it("둘 다로 만든 뒤: 컷 리스트는 승인됨, 컷 반영 자막은 그 결과물과 같은 바이트 — 삭제 표시를 바꾸면 둘 다 막힌다", async () => {
    const { project, media } = await uploadWithTranscript();
    expect((await stateOf(project.id))["edit.cutList"]!.state).toBe("missing");
    const approved = markAndApprove(media.id);
    const res = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, mode: "both", editVersion: approved.version, outputs: ["csv", "srt"] });
    expect(res.status, JSON.stringify(res.json)).toBe(201);

    const s = await stateOf(project.id);
    expect(s["edit.cutList"]!.state).toBe("approved");
    expect(s["edit.cutList"]!.approval?.note).toBe("무음 + 줄 삭제 2줄 기준 (최소 무음 0.8초 · 여백 0.2초) · pattern.mp4");
    expect(s["subtitles.cut"]!.state).toBe("included");
    expect(s["subtitles.cut"]!.approval?.note).toContain("무음 + 줄 삭제 2줄 기준");

    const csvExport = res.json.exports.find((e) => e.format === "csv")!;
    const csvFile = await getReviewItem("edit.cutList")!.render(project.id);
    expect(csvFile.fileName).toBe(csvExport.fileName);
    expect(csvFile.body).toBe(read(project.id, csvExport));
    const saved = await saveReviewItem(project.id, "edit.cutList");
    expect(saved).toMatchObject({ scope: "review", format: "csv" });

    const srtExport = res.json.exports.find((e) => e.format === "srt")!;
    const copied = await copyReviewItem(project.id, "subtitles.cut");
    expect(copied.fileName).toBe(srtExport.fileName);
    // 복사는 BOM 을 뗀다 (붙여 넣을 때 보이지 않는 글자가 남지 않게)
    expect(copied.text).toBe(read(project.id, srtExport).replace(/^\uFEFF/, ""));
    expect(copied.text).not.toContain("다시 할게요");

    // 삭제 표시를 바꾸면 컷 승인이 풀린다 → 컷 리스트는 승인 전, 컷 반영 자막은 담지 않는다
    updateEditLines(media.id, { changes: [{ id: getEditState(media.id).edit.lines[1]!.id, cut: true }] });
    const after = await stateOf(project.id);
    expect(after["edit.cutList"]!.state).toBe("pending");
    expect(after["edit.cutList"]!.approval?.reason).toContain("컷 구간을 확인했고 승인합니다");
    expect(after["subtitles.cut"]!.state).toBe("missing");
    expect(after["subtitles.cut"]!.approval?.reason).toContain("승인이 풀렸어요");
    await expect(saveReviewItem(project.id, "edit.cutList")).rejects.toMatchObject({ code: "NOT_APPROVED" });
    await expect(copyReviewItem(project.id, "subtitles.cut")).rejects.toMatchObject({ code: "REVIEW_ITEM_EMPTY" });
  });

  it("무음만 만들었으면: 컷 반영 자막은 무음 설정 기준, 컷 리스트는 승인한 삭제 표시를 '줄 삭제만'으로 계산", async () => {
    const { project, media } = await uploadWithTranscript();
    markAndApprove(media.id);
    const res = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, outputs: ["srt"] });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    const s = await stateOf(project.id);
    expect(s["subtitles.cut"]!.approval?.note).toBe("무음 빼기 설정 기준 (최소 무음 0.8초 · 여백 0.2초) · pattern.mp4");
    expect((await copyReviewItem(project.id, "subtitles.cut")).text).toBe(read(project.id, res.json.exports[0]!).replace(/^\uFEFF/, ""));
    expect(s["edit.cutList"]!.approval?.note).toBe("줄 삭제 2줄 기준 (무음은 빼지 않음) · pattern.mp4");
    const csv = (await getReviewItem("edit.cutList")!.render(project.id)).body as string;
    expect(csv.slice(1).split("\r\n")[1]).toBe("00:00:00.000,00:00:04.000,00:00:04.000,직접 표시,삭제");
  });

  it("숏폼 후보·텍스트 원고: 체크 전에는 승인 전, 체크하면 .md (확인 시각·확인 필요·데모 표시)", async () => {
    const { project, media } = await uploadWithTranscript();
    const row = ensureEditRow(media);
    const saved = updateEditRow(row.id, () => ({
      highlights: [{ id: "h1", title: "본론 하나", reason: "시험 후보", startLine: 2, endLine: 2, startMs: 6_000, endMs: 10_000 }],
      highlightsMeta: { at: Date.now(), provider: "demo", model: null, isDemo: true, dropped: 0 },
      scripts: { blog: "# 본론 정리\n\n본론 첫 문장이에요. 매출이 37% 늘었어요.", newsletter: "본론 둘째 문장이에요.", thread: "" },
      scriptsMeta: { at: Date.now(), provider: "시험", model: null, isDemo: false, dropped: 0, facts: [] },
      scriptsVersion: 1,
    }));
    const before = await stateOf(project.id);
    expect(before["edit.shortform"]!.state).toBe("pending");
    expect(before["edit.shortform"]!.approval?.note).toBe("후보 1개 · 데모 결과 · pattern.mp4");
    expect(before["edit.texts"]!.state).toBe("pending");
    expect(before["edit.texts"]!.approval?.note).toBe("블로그·뉴스레터 · 확인 필요 1곳 · pattern.mp4");
    expect(getReviewItem("edit.shortform")!.visuals).toBe(true);

    const h = setEditApproval(media.id, { key: "highlights", approved: true, version: saved.version });
    setEditApproval(media.id, { key: "scripts", approved: true, version: h.version });
    const after = await stateOf(project.id);
    expect(after["edit.shortform"]!.state).toBe("approved");
    expect(after["edit.texts"]!.state).toBe("approved");

    const short = await copyReviewItem(project.id, "edit.shortform");
    expect(short.fileName).toBe("편집 시험_숏폼후보_pattern_데모.md");
    expect(short.text).toContain("## 1. 본론 하나");
    expect(short.text).toContain("- 데모:");
    const texts = await copyReviewItem(project.id, "edit.texts");
    expect(texts.fileName).toBe("편집 시험_텍스트원고_pattern.md");
    expect(texts.text).toContain("# 블로그 원고 · 편집 시험");
    expect(texts.text).toContain("# 뉴스레터 원고 · 편집 시험");
    expect(texts.text).not.toContain("# 스레드 원고");
    expect(texts.text).toContain("> 확인 필요: 37%");
  });
});
