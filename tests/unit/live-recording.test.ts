import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

// 라우트의 apiRoute() 는 요청 범위에서만 동작하는 connection() 을 부른다 — 단위 테스트에서는 바로 통과시킨다
vi.mock("next/server", () => ({ connection: async () => undefined }));

import { POST as createSlotRoute } from "@/app/api/projects/[projectId]/media/route";
import { openRecorder, RecordingUnsupportedError } from "@/lib/interview/recording-format";
import { LIVE_AUDIO_CANDIDATES, liveAudioExt, liveAudioMime, liveFileName } from "@/lib/live/audio-format";
import { CaptionAssembler, planCaptions, type CaptionSupport, type ResultListLike } from "@/lib/live/captions";
import { createRecordingClock, formatClock } from "@/lib/live/clock";
import { insertLiveMarkers, MAX_LIVE_MARKERS, sanitizeLiveMarkers } from "@/lib/media/live-markers";
import { createMediaSlot, getMedia, updateMedia } from "@/lib/media/repo";
import { createProject, requireProject, toProjectDTO } from "@/lib/projects/repo";
import { segmentIssues } from "@/lib/transcripts/edit-ops";
import { resetConfigForTests } from "@/lib/server/config";
import { ensureDirFor, mediaDir } from "@/lib/server/storage";
import { importBrowserTranscript, startTranscription } from "@/lib/stt/service";
import type { MediaDTO } from "@/lib/types";

/**
 * 녹음 탭 '바로 녹음' — 질문 표시, 녹음 형식, 녹음 시계, 실시간 자막 줄 모으기, 올리기 API, 받아쓰기 뒤 질문 구간·정리 자동 시작.
 */

describe("질문 표시 정리(sanitizeLiveMarkers)", () => {
  it("숫자·글자가 아닌 것은 버리고, 시각 순으로 정렬하고, 공백을 정리한다", () => {
    const out = sanitizeLiveMarkers([
      { atMs: 5000.4, text: "  두 번째   질문 " },
      { atMs: -1, text: "음수" },
      { atMs: Number.NaN, text: "NaN" },
      { atMs: 1000, text: "" },
      { atMs: 2000, text: 3 },
      null,
      "x",
      { atMs: 1200, text: "첫 질문" },
    ]);
    expect(out).toEqual([
      { atMs: 1200, text: "첫 질문" },
      { atMs: 5000, text: "두 번째 질문" },
    ]);
    expect(sanitizeLiveMarkers("not array")).toEqual([]);
  });

  it("녹음 길이(+1초) 밖은 버리고, 같은 질문을 연달아 누른 것은 하나만, 개수는 상한까지", () => {
    expect(sanitizeLiveMarkers([{ atMs: 9_500, text: "a" }, { atMs: 12_000, text: "b" }], 9_000)).toEqual([{ atMs: 9_500, text: "a" }]);
    expect(sanitizeLiveMarkers([{ atMs: 1, text: "같은" }, { atMs: 2, text: "같은" }, { atMs: 3, text: "다른" }, { atMs: 4, text: "같은" }]).map((m) => m.text)).toEqual(["같은", "다른", "같은"]);
    const many = Array.from({ length: MAX_LIVE_MARKERS + 20 }, (_, i) => ({ atMs: i, text: `q${i}` }));
    expect(sanitizeLiveMarkers(many)).toHaveLength(MAX_LIVE_MARKERS);
    expect(sanitizeLiveMarkers([{ atMs: 1, text: "가".repeat(900) }])[0]!.text).toHaveLength(500);
  });
});

describe("전사 구간에 질문 넣기(insertLiveMarkers)", () => {
  const seg = (startMs: number, endMs: number, text: string) => ({ id: text, startMs, endMs, speaker: null as string | null, text, confidence: 0.9 as number | null });
  const SEGMENTS = [seg(0, 4000, "인사"), seg(4000, 8000, "소개"), seg(8000, 12000, "계기")];

  it("표시 시각이 문장 가운데보다 앞이면 그 문장 앞에, 시작 시각은 앞뒤 문장 사이로", () => {
    const out = insertLiveMarkers(SEGMENTS, [{ atMs: 4500, text: "하시는 일은요?" }]);
    expect(out.map((s) => s.text)).toEqual(["인사", "하시는 일은요?", "소개", "계기"]);
    expect(out[1]).toMatchObject({ speaker: "질문", startMs: 4000, endMs: 4000, confidence: null });
    // 문장 가운데를 지난 뒤 눌렀으면 다음 문장 앞 — 시작은 앞 문장이 끝난 뒤로 맞춰 겹치지 않는다
    const late = insertLiveMarkers(SEGMENTS, [{ atMs: 6500, text: "계기는요?" }]);
    expect(late.map((s) => s.text)).toEqual(["인사", "소개", "계기는요?", "계기"]);
    expect(late[2]).toMatchObject({ startMs: 8000, endMs: 8000 });
    // 앞뒤 문장 사이가 비어 있으면 그 사이에 0.4초 구간으로
    const gap = [seg(0, 3000, "인사"), seg(5000, 9000, "소개")];
    const mid = insertLiveMarkers(gap, [{ atMs: 2500, text: "하시는 일은요?" }]);
    expect(mid.map((s) => s.text)).toEqual(["인사", "하시는 일은요?", "소개"]);
    expect(mid[1]).toMatchObject({ startMs: 3000, endMs: 3400 });
    // 받아쓰기 구간끼리 겹쳐 있어도 질문은 다음 문장의 시작을 넘지 않는다
    const overlap = [seg(0, 6000, "인사"), seg(5000, 9000, "소개")];
    expect(insertLiveMarkers(overlap, [{ atMs: 4000, text: "q" }])[1]).toMatchObject({ startMs: 5000, endMs: 5000 });
    // 실제 전사문 검사 규칙으로도 경고가 없다
    for (const [i, s] of late.entries()) if (i > 0) expect(segmentIssues(s, late[i - 1], { timed: true, durationMs: 12_000 }).filter((x) => x.field === "start")).toEqual([]);
  });

  it("같은 문장 앞에 질문이 여럿이면 누른 순서대로, 시각도 거꾸로 가지 않는다", () => {
    const out = insertLiveMarkers(SEGMENTS, [
      { atMs: 5200, text: "둘째" },
      { atMs: 4100, text: "첫째" },
    ]);
    expect(out.map((s) => s.text)).toEqual(["인사", "첫째", "둘째", "소개", "계기"]);
    const starts = out.map((s) => s.startMs!);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
  });

  it("맨 앞·맨 뒤 표시, 시각 없는 전사, 빈 전사", () => {
    const out = insertLiveMarkers(SEGMENTS, [{ atMs: 0, text: "시작" }, { atMs: 20_000, text: "끝 질문" }]);
    expect(out[0]).toMatchObject({ text: "시작", startMs: 0 });
    expect(out.at(-1)).toMatchObject({ text: "끝 질문", startMs: 20_000, endMs: 20_400 });
    const untimed = [{ ...seg(0, 0, "a"), startMs: null, endMs: null }];
    expect(insertLiveMarkers(untimed, [{ atMs: 1, text: "q" }])).toBe(untimed);
    expect(insertLiveMarkers([], [{ atMs: 1, text: "q" }])).toEqual([]);
  });
});

describe("녹음 형식·이름", () => {
  it("소리만 녹음하는 형식만 받고 확장자를 정한다", () => {
    expect(liveAudioExt("audio/webm;codecs=opus")).toBe("weba");
    expect(liveAudioExt("audio/mp4; codecs=mp4a.40.2")).toBe("m4a");
    expect(liveAudioExt("audio/ogg;codecs=opus")).toBe("ogg");
    expect(liveAudioExt("video/webm")).toBeNull();
    expect(liveAudioExt("")).toBeNull();
    expect(liveAudioMime("weba")).toBe("audio/webm");
    expect(liveAudioMime("m4a")).toBe("audio/mp4");
    expect(LIVE_AUDIO_CANDIDATES[0]).toBe("audio/webm;codecs=opus");
  });

  it("파일 이름은 '바로 녹음 날짜 시-분' (콜론 없음)", () => {
    const name = liveFileName(new Date(2026, 11, 13, 9, 5).getTime(), "m4a");
    expect(name).toBe("바로 녹음 2026-12-13 09-05.m4a");
    expect(name).not.toContain(":");
  });

  it("openRecorder 는 accept 로 실제 녹음 형식을 거른다 — Safari 처럼 다른 형식을 돌려주면 다음 후보로", () => {
    const made: string[] = [];
    const { mime } = openRecorder(
      () => true,
      (m) => {
        made.push(m);
        return { mimeType: m === "audio/webm;codecs=opus" ? "video/webm" : m };
      },
      { candidates: LIVE_AUDIO_CANDIDATES, accept: (m) => liveAudioExt(m) !== null, actualMime: (r) => r.mimeType },
    );
    expect(mime).toBe("audio/webm");
    expect(made.slice(0, 2)).toEqual(["audio/webm;codecs=opus", "audio/webm"]);
    expect(() => openRecorder(() => true, () => ({ mimeType: "video/mp4" }), { candidates: LIVE_AUDIO_CANDIDATES, accept: (m) => liveAudioExt(m) !== null, actualMime: (r) => r.mimeType })).toThrow(
      RecordingUnsupportedError,
    );
  });
});

describe("녹음 시계 — 일시정지한 시간은 빼서 파일 시각과 맞춘다", () => {
  it("시작·멈춤·이어서", () => {
    let now = 1000;
    const clock = createRecordingClock(() => now);
    expect(clock.elapsed()).toBe(0);
    clock.start();
    now += 3000;
    expect(clock.elapsed()).toBe(3000);
    clock.pause();
    now += 10_000;
    expect(clock.elapsed()).toBe(3000);
    expect(clock.running).toBe(false);
    clock.resume();
    now += 2000;
    expect(clock.elapsed()).toBe(5000);
    expect(formatClock(5000)).toBe("00:05");
    expect(formatClock(768_000)).toBe("12:48");
    expect(formatClock(3_723_000)).toBe("1:02:03");
    expect(formatClock(-5)).toBe("00:00");
  });
});

describe("실시간 자막", () => {
  const support = (local: CaptionSupport["local"], cloud: boolean): CaptionSupport => ({ api: true, local, cloud });

  it("기기 안이 되면 기기 안, 아니면 담당자가 켰을 때만 브라우저 서버", () => {
    expect(planCaptions(support("available", true), false)).toEqual({ engine: "local", canDownload: false, cloudOffer: false });
    expect(planCaptions(support("downloadable", true), false)).toEqual({ engine: null, canDownload: true, cloudOffer: true });
    expect(planCaptions(support("downloadable", true), true)).toEqual({ engine: "cloud", canDownload: true, cloudOffer: false });
    expect(planCaptions(support("unavailable", false), true)).toEqual({ engine: null, canDownload: false, cloudOffer: false });
    expect(planCaptions({ api: false, local: "unavailable", cloud: false }, true).engine).toBeNull();
    expect(planCaptions(null, true).engine).toBeNull();
  });

  const list = (...items: Array<[string, boolean]>): ResultListLike => {
    const l: Record<number | string, unknown> = { length: items.length };
    items.forEach(([t, fin], i) => (l[i] = { isFinal: fin, length: 1, 0: { transcript: t } }));
    return l as unknown as ResultListLike;
  };

  it("확정 결과는 처음 들린 시각으로 줄이 되고, 듣는 중인 결과는 흐린 줄", () => {
    const a = new CaptionAssembler();
    a.beginSession();
    a.handle(list(["안녕", false]), 0, 1000);
    expect(a.interim).toBe("안녕");
    expect(a.interimAtMs).toBe(1000);
    a.handle(list(["안녕하세요  반가워요", true]), 0, 2500);
    expect(a.lines).toEqual([{ atMs: 1000, text: "안녕하세요 반가워요" }]);
    expect(a.interim).toBe("");
    // 같은 확정 결과가 다시 와도 한 번만
    a.handle(list(["안녕하세요 반가워요", true], ["오늘은", false]), 0, 3000);
    expect(a.lines).toHaveLength(1);
    expect(a.interim).toBe("오늘은");
  });

  it("세션이 끝나면 확정되지 않은 말도 줄로 넣고, 새 세션은 번호를 0부터 다시 쓴다", () => {
    const a = new CaptionAssembler();
    a.beginSession();
    a.handle(list(["첫 문장", true], ["끊긴 말", false]), 0, 1000);
    a.flush(4000);
    expect(a.lines.map((l) => l.text)).toEqual(["첫 문장", "끊긴 말"]);
    a.beginSession();
    a.handle(list(["새 세션 문장", true]), 0, 6000);
    expect(a.lines.map((l) => l.text)).toEqual(["첫 문장", "끊긴 말", "새 세션 문장"]);
    expect(a.lines.at(-1)!.atMs).toBe(6000);
  });
});

const base = "http://127.0.0.1";
const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });

async function createSlot(projectId: string, body: Record<string, unknown>) {
  const res = await createSlotRoute(
    new Request(`${base}/api/projects/${projectId}/media`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    p({ projectId }),
  );
  return { status: res.status, json: (await res.json()) as { media: MediaDTO } };
}

describe("올리기 API — 바로 녹음과 질문 표시", () => {
  it("source=live 면 표시를 정리해 저장하고, 목록에는 출처와 표시 개수만 보인다", async () => {
    const project = createProject({ title: "바로 녹음 API" });
    const { status, json } = await createSlot(project.id, {
      name: "바로 녹음 2026-12-13 14-05.weba",
      size: 52_000,
      type: "audio/webm",
      source: "live",
      markers: [
        { atMs: 3000, text: "둘째" },
        { atMs: 1000, text: "첫째" },
      ],
    });
    expect(status).toBe(201);
    expect(json.media).toMatchObject({ source: "live", markerCount: 2 });
    expect(getMedia(json.media.id)!.liveMarkers).toEqual([
      { atMs: 1000, text: "첫째" },
      { atMs: 3000, text: "둘째" },
    ]);
  });

  it("파일 올리기는 출처가 upload 이고, 표시를 보내도 저장하지 않는다", async () => {
    const project = createProject({ title: "파일 올리기" });
    const { json } = await createSlot(project.id, { name: "인터뷰.mp3", size: 1000, type: "audio/mpeg", markers: [{ atMs: 1, text: "무시" }] });
    expect(json.media).toMatchObject({ source: "upload", markerCount: 0 });
    expect(getMedia(json.media.id)!.liveMarkers).toBeNull();
  });

  it("표시가 너무 많거나 모양이 틀리면 400", async () => {
    const project = createProject({ title: "잘못된 표시" });
    const many = Array.from({ length: MAX_LIVE_MARKERS + 1 }, (_, i) => ({ atMs: i, text: `q${i}` }));
    expect((await createSlot(project.id, { name: "a.weba", size: 10, type: "audio/webm", source: "live", markers: many })).status).toBe(400);
    expect((await createSlot(project.id, { name: "a.weba", size: 10, type: "audio/webm", source: "live", markers: [{ atMs: -1, text: "x" }] })).status).toBe(400);
    expect((await createSlot(project.id, { name: "a.weba", size: 10, type: "audio/webm", source: "other" })).status).toBe(400);
  });
});

const ENV_KEYS = ["STT_API_KEY", "OPENAI_API_KEY", "STT_BASE_URL", "STT_DEFAULT_PROVIDER", "STT_DEMO_ENABLED"] as const;
function setEnv(env: Partial<Record<(typeof ENV_KEYS)[number], string>>) {
  for (const k of ENV_KEYS) delete process.env[k];
  Object.assign(process.env, env);
  resetConfigForTests();
}

async function readyMedia(projectId: string, source: "live" | "upload", markers: Array<{ atMs: number; text: string }> | null) {
  const row = createMediaSlot({ projectId, originalName: source === "live" ? "바로 녹음.weba" : "파일.mp3", sizeBytes: 100, source, liveMarkers: markers });
  const rel = `${mediaDir(projectId, row.id)}/audio.mp3`;
  fs.writeFileSync(await ensureDirFor(rel), Buffer.from("ID3fake"));
  updateMedia(row.id, { status: "ready", audioPath: rel, durationMs: 12_000, kind: "audio" });
  return row.id;
}

async function transcribe(mediaId: string, segments: Array<{ startMs: number; endMs: number; text: string }>) {
  const job = await startTranscription(mediaId, { provider: "browser", language: "ko", model: "onnx-community/whisper-base" });
  return importBrowserTranscript(mediaId, { jobId: job.id, model: "onnx-community/whisper-base", language: "ko", segments });
}

describe("받아쓰기 뒤 — 질문 구간과 정리 자동 시작", () => {
  afterEach(() => setEnv({}));
  const SEGS = [
    { startMs: 0, endMs: 4000, text: "안녕하세요" },
    { startMs: 4000, endMs: 8000, text: "공방 판매를 돕고 있어요" },
  ];

  it("바로 녹음은 표시한 시각에 '질문' 구간이 들어가고, 정리가 없으면 정리를 시작한다", async () => {
    setEnv({});
    const project = createProject({ title: "바로 녹음 정리" });
    const id = await readyMedia(project.id, "live", [{ atMs: 3900, text: "하시는 일은요?" }]);
    const { transcript } = await transcribe(id, SEGS);
    expect(transcript.segments.map((s) => [s.speaker, s.text])).toEqual([
      [null, "안녕하세요"],
      ["질문", "하시는 일은요?"],
      [null, "공방 판매를 돕고 있어요"],
    ]);
    expect(toProjectDTO(requireProject(project.id)).stats.draftStatus).toBe("generating");
  });

  it("파일 올리기는 정리를 저절로 시작하지 않는다(질문 구간도 없음)", async () => {
    setEnv({});
    const project = createProject({ title: "파일 올리기 정리" });
    const id = await readyMedia(project.id, "upload", null);
    const { transcript } = await transcribe(id, SEGS);
    expect(transcript.segments.some((s) => s.speaker === "질문")).toBe(false);
    expect(toProjectDTO(requireProject(project.id)).stats.draftStatus).toBe("none");
  });
});
