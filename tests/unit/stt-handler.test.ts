import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { handleStt } from "../mocks/stt";
import { mockState, readBody } from "../mocks/shared";
import { claimNextJob, completeJob, getJob, requeueJob } from "@/lib/jobs/queue";
import { createMediaSlot, transcriptionStateFor, updateMedia } from "@/lib/media/repo";
import { runProcess } from "@/lib/media/ffmpeg";
import { createProject } from "@/lib/projects/repo";
import { resetConfigForTests } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { listRecentEvents } from "@/lib/server/events";
import { ensureDirFor, mediaDir, resolveDataPath } from "@/lib/server/storage";
import { startTranscription } from "@/lib/stt/service";
import { transcribeHandler } from "@/lib/stt/transcribe-job";
import { runCacheRel } from "@/lib/stt/run-server";
import { getTranscriptDTO, listRevisions } from "@/lib/transcripts/repo";
import type { JobRow } from "@/lib/db/schema";
import type { SttProviderId } from "@/lib/types";

/**
 * transcribe 작업 처리기 (S12-F02) — OpenAI 호환 STT 목(tests/mocks/stt.ts)을 이 테스트 안의 HTTP 서버로 띄워 실제 HTTP·multipart 로 검증.
 */

let server: http.Server;
let base = "";
const KEY = "unit-secret-key-123";

interface Rec {
  model: string | null;
  language: string | null;
  prompt: string | null;
  response_format: string;
  timestamp_granularities: string[];
  chunking_strategy: string | null;
  fileName: string | null;
  fileType: string | null;
  fileBytes: number;
}
const requests = () => ((mockState["stt:requests"] as { items?: Rec[] } | undefined)?.items ?? []) as Rec[];

beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const body = await readBody(req);
    await handleStt({ method: req.method ?? "GET", path: url.pathname.replace(/^\/stt/, ""), url, headers: req.headers, body, port: 0 }, res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/stt/v1`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

function configure(extra: Record<string, string | undefined> = {}) {
  const env: Record<string, string | undefined> = {
    STT_BASE_URL: base,
    STT_API_KEY: KEY,
    STT_MODEL: "whisper-1",
    STT_LABEL: "Unit Whisper",
    STT_CHUNK_SECONDS: "60",
    STT_RETRY_BASE_MS: "5",
    STT_DEMO_DELAY_MS: "0",
    ...extra,
  };
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetConfigForTests();
}

beforeEach(() => {
  delete mockState.stt;
  delete mockState["stt:requests"];
  configure();
});

const audioCache = new Map<string, string>();

/** 16kHz mono 48kbps MP3 생성 (pattern: 연속 톤 / 9초 톤+1초 무음 반복) */
async function makeAudio(seconds: number, pattern: "tone" | "gaps"): Promise<string> {
  const key = `${seconds}-${pattern}`;
  const cached = audioCache.get(key);
  if (cached) return cached;
  const out = resolveDataPath(`fixtures/${key}.mp3`);
  fs.mkdirSync(resolveDataPath("fixtures"), { recursive: true });
  const expr = pattern === "gaps" ? "if(lt(mod(t,10),9),0.4*sin(2*PI*440*t),0)" : "0.4*sin(2*PI*440*t)";
  const r = await runProcess("ffmpeg", ["-hide_banner", "-nostdin", "-y", "-f", "lavfi", "-i", `aevalsrc='${expr}':s=16000:d=${seconds}`, "-ac", "1", "-c:a", "libmp3lame", "-b:a", "48k", out]);
  if (r.code !== 0) throw new Error(r.stderr.slice(-500));
  audioCache.set(key, out);
  return out;
}

async function seedMedia(seconds: number, pattern: "tone" | "gaps" = "tone", glossary = "") {
  const project = createProject({ title: "STT 처리기 테스트", glossary });
  const slot = createMediaSlot({ projectId: project.id, originalName: `rec-${seconds}s.m4a`, sizeBytes: 1000, mimeType: "audio/mp4" });
  const rel = `${mediaDir(project.id, slot.id)}/audio.mp3`;
  fs.copyFileSync(await makeAudio(seconds, pattern), await ensureDirFor(rel));
  const media = updateMedia(slot.id, { status: "ready", audioPath: rel, durationMs: seconds * 1000, kind: "audio" });
  return { project, media };
}

async function runJob(job: JobRow, signal: AbortSignal = new AbortController().signal) {
  const stages: string[] = [];
  const result = await transcribeHandler.run({ job, signal, progress: (_v, s) => void (s && stages.push(s)), setExternalId: () => {} });
  completeJob(job.id, result ?? undefined);
  return { result: result as Record<string, unknown>, stages };
}

async function startAndClaim(mediaId: string, opts: { provider?: SttProviderId; language?: string } = { provider: "openai" }) {
  const job = await startTranscription(mediaId, opts);
  const claimed = claimNextJob("transcribe");
  expect(claimed?.id).toBe(job.id);
  return claimed!;
}

describe("transcribe 처리기 — OpenAI 호환 STT", () => {
  it("짧은 파일: 한 번 요청 → 전사본(문장별 시간) 저장, 요청에 모델·언어·용어 힌트·형식", async () => {
    const { media } = await seedMedia(7, "tone", "스튜디오1216, 053meta");
    const job = await startAndClaim(media.id, { provider: "openai", language: "ko" });
    const { result, stages } = await runJob(job);

    const reqs = requests();
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({ model: "whisper-1", language: "ko", response_format: "verbose_json", timestamp_granularities: ["segment"], fileType: "audio/mpeg", fileName: "audio.mp3" });
    expect(reqs[0]!.prompt).toBe("용어: 스튜디오1216, 053meta.");
    expect(stages).toContain("받아쓰는 중이에요");
    // 단계 문구에는 제공자·모델 이름을 넣지 않는다
    expect(stages.some((s) => s.includes("Unit Whisper") || s.includes("whisper-1"))).toBe(false);
    expect(result).toMatchObject({ chunks: 1, provider: "openai", model: "whisper-1", language: "ko", isDemo: false });

    const t = getTranscriptDTO(media.id)!;
    expect(t.source).toBe("stt");
    expect(t.provider).toBe("openai");
    expect(t.model).toBe("whisper-1");
    expect(t.hasTimestamps).toBe(true);
    expect(t.segments.length).toBeGreaterThanOrEqual(2);
    expect(t.segments[0]!.text).toBe("안녕하세요, 오늘 인터뷰를 시작하겠습니다.");
    expect(t.segments[1]!.startMs).toBe(4000);
    expect(t.segments[0]!.confidence).toBeGreaterThan(0.7);
    expect(transcriptionStateFor(media.id).status).toBe("completed");
    expect(fs.existsSync(resolveDataPath(runCacheRel(job.id)))).toBe(false);
    expect(listRecentEvents(5, media.projectId).some((e) => e.type === "transcribe.completed")).toBe(true);
  });

  it("긴 파일: 무음에서 3구간으로 나눠 차례로 전사하고 시간을 원본 기준으로 맞춘다", async () => {
    const { media } = await seedMedia(150, "gaps");
    const job = await startAndClaim(media.id);
    const { result, stages } = await runJob(job);
    expect(requests().map((r) => r.fileName)).toEqual(["chunk-1.mp3", "chunk-2.mp3", "chunk-3.mp3"]);
    expect(stages).toEqual(expect.arrayContaining(["긴 녹음이라 나눌 곳을 찾는 중이에요", "받아쓰는 중이에요 (1/3 구간)", "받아쓰는 중이에요 (2/3 구간)", "받아쓰는 중이에요 (3/3 구간)"]));
    expect(result.chunks).toBe(3);
    const starts = getTranscriptDTO(media.id)!.segments.map((s) => s.startMs!);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    expect(starts.some((ms) => Math.abs(ms - 59_500) < 600)).toBe(true);
    expect(starts.some((ms) => Math.abs(ms - 119_500) < 600)).toBe(true);
    // 두 번째 구간부터는 직전 구간 끝부분이 prompt 로 간다
    expect(requests()[0]!.prompt).toBeNull();
    expect(requests()[1]!.prompt).toBeTruthy();
  });

  it("429 는 Retry-After 를 지켜 구간 단위로 다시 시도해 성공한다", async () => {
    const { media } = await seedMedia(7);
    mockState.stt = { mode: "rate_limit", failTimes: 2 };
    const job = await startAndClaim(media.id);
    const t0 = Date.now();
    const { stages } = await runJob(job);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(1900); // Retry-After: 1초 × 2
    expect(requests()).toHaveLength(3);
    expect(stages.some((s) => s.startsWith("재시도를 기다리는 중이에요 (1/3"))).toBe(true);
    expect(getTranscriptDTO(media.id)!.segments.length).toBeGreaterThan(0);
  });

  it("키 오류는 바로 실패: STT_AUTH, 한국어 사유, 상세에 키 없음", async () => {
    const { media } = await seedMedia(7);
    mockState.stt = { mode: "auth_error" };
    const job = await startAndClaim(media.id);
    const err = (await runJob(job).catch((e: unknown) => e)) as AppError;
    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe("STT_AUTH");
    expect(err.retryable).toBe(false);
    expect(err.message).toContain("API 키");
    expect(err.detail).toContain("HTTP 401");
    expect(err.detail).not.toContain(KEY);
    expect(requests()).toHaveLength(1);
  });

  it("계속되는 5xx 는 3번 더 시도한 뒤 재시도 가능(retryable) 오류로 넘긴다", async () => {
    const { media } = await seedMedia(7);
    mockState.stt = { mode: "server_error" };
    const job = await startAndClaim(media.id);
    const err = (await runJob(job).catch((e: unknown) => e)) as AppError;
    expect(err.code).toBe("STT_UNAVAILABLE");
    expect(err.retryable).toBe(true);
    // 화면 문구는 원인 한 줄, HTTP 상태는 접힌 기술 상세에
    expect(err.message).toContain("받아쓰기 서버");
    expect(err.detail).toContain("HTTP 503");
    expect(requests()).toHaveLength(4);
  });

  it("작업 재시도 시 끝난 구간은 다시 보내지 않는다 (구간 결과 재사용)", async () => {
    const { media } = await seedMedia(150, "gaps");
    mockState.stt = { mode: "ok", failAfter: 1 }; // 1구간만 성공, 2구간은 계속 503
    const job = await startAndClaim(media.id);
    const err = (await runJob(job).catch((e: unknown) => e)) as AppError;
    expect(err.retryable).toBe(true);
    expect(requests().map((r) => r.fileName)).toEqual(["chunk-1.mp3", "chunk-2.mp3", "chunk-2.mp3", "chunk-2.mp3", "chunk-2.mp3"]);
    expect(fs.existsSync(resolveDataPath(`${runCacheRel(job.id)}/chunk-0.json`))).toBe(true);

    // 대기열로 돌아갔다가 다시 실행 (작업 실행기가 하는 일)
    requeueJob(job.id, 0);
    delete mockState["stt:requests"];
    mockState.stt = { mode: "ok" };
    const again = claimNextJob("transcribe")!;
    expect(again.id).toBe(job.id);
    expect(again.attempts).toBe(2);
    const { result } = await runJob(again);
    expect(requests().map((r) => r.fileName)).toEqual(["chunk-2.mp3", "chunk-3.mp3"]);
    expect(result.resumedChunks).toBe(1);
    const t = getTranscriptDTO(media.id)!;
    expect(t.segments[0]!.startMs).toBe(0);
    expect(Math.max(...t.segments.map((s) => s.startMs!))).toBeGreaterThan(120_000);
    expect(fs.existsSync(resolveDataPath(runCacheRel(job.id)))).toBe(false);
  });

  it("재시도 사이에 분할 계획이 바뀌면(STT_CHUNK_SECONDS 변경) 이전 계획의 구간 결과를 쓰지 않는다 — 문장 중복·시간 역전 없음", async () => {
    configure({ STT_CHUNK_SECONDS: "120" });
    const { media } = await seedMedia(300, "gaps");
    mockState.stt = { mode: "ok", failAfter: 1 }; // 120초 계획의 1구간만 성공, 2구간은 계속 503
    const job = await startAndClaim(media.id);
    const err = (await runJob(job).catch((e: unknown) => e)) as AppError;
    expect(err.retryable).toBe(true);
    const cacheDir = resolveDataPath(runCacheRel(job.id));
    const plan1 = JSON.parse(fs.readFileSync(`${cacheDir}/plan.json`, "utf8")) as { plan: Array<{ startMs: number; endMs: number }> };
    expect(plan1.plan).toHaveLength(3);
    expect(plan1.plan[0]!.endMs).toBeGreaterThan(100_000);
    expect(fs.existsSync(`${cacheDir}/chunk-0.json`)).toBe(true);

    // 관리자가 STT_CHUNK_SECONDS 를 60 으로 줄이고(STT_TIMEOUT·STT_TOO_LARGE 안내) 재시작 → 같은 작업이 이어서 실행
    requeueJob(job.id, 0);
    configure({ STT_CHUNK_SECONDS: "60" });
    delete mockState["stt:requests"];
    mockState.stt = { mode: "ok" };
    const again = claimNextJob("transcribe")!;
    expect(again.id).toBe(job.id);
    const { result } = await runJob(again);
    const chunks = result.chunks as number;
    expect(chunks).toBe(5);
    // 이전 계획(0–120초)의 구간 결과를 새 계획의 1구간(0–60초)으로 끼워 넣지 않는다 — 새 계획의 모든 구간을 전사
    expect(result.resumedChunks).toBe(0);
    expect(requests().map((r) => r.fileName)).toEqual(Array.from({ length: chunks }, (_, i) => `chunk-${i + 1}.mp3`));

    const segs = getTranscriptDTO(media.id)!.segments;
    const starts = segs.map((s) => s.startMs!);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts); // 시간이 거꾸로 가지 않는다
    // 같은 구간을 두 번 담지 않는다 (구간 경계의 끝 시각 보정 오차 1.5초 이내만 허용 — 중복이면 약 60초가 겹친다)
    for (let i = 1; i < segs.length; i++) expect(segs[i]!.startMs!).toBeGreaterThan(segs[i - 1]!.endMs! - 1_500);
    expect(Math.max(...segs.map((s) => s.endMs!))).toBeLessThanOrEqual(301_000);
    expect(fs.existsSync(cacheDir)).toBe(false);
  });

  it("빈 결과는 STT_EMPTY (말소리를 찾지 못함)", async () => {
    const { media } = await seedMedia(7);
    mockState.stt = { mode: "empty" };
    const job = await startAndClaim(media.id);
    const err = (await runJob(job).catch((e: unknown) => e)) as AppError;
    expect(err.code).toBe("STT_EMPTY");
    expect(err.message).toContain("말소리를 찾지 못했어요");
  });

  it("verbose_json 을 지원하지 않는 모델이면 json 으로 낮춰 본문만 저장(시간 정보 없음)", async () => {
    const { media } = await seedMedia(7);
    mockState.stt = { mode: "reject_verbose" };
    const job = await startAndClaim(media.id);
    const { result } = await runJob(job);
    expect(requests().map((r) => r.response_format)).toEqual(["verbose_json", "json"]);
    expect(result.format).toBe("json");
    const t = getTranscriptDTO(media.id)!;
    expect(t.hasTimestamps).toBe(false);
    expect(t.segments.length).toBeGreaterThan(0);
    expect(t.segments.every((s) => s.startMs === null)).toBe(true);
  });

  it("화자 구분 모델(diarize): diarized_json + chunking_strategy=auto, prompt 없음, 화자 표시", async () => {
    configure({ STT_MODEL: "gpt-4o-transcribe-diarize" });
    const { media } = await seedMedia(7, "tone", "용어");
    const job = await startAndClaim(media.id);
    await runJob(job);
    expect(requests()[0]).toMatchObject({ model: "gpt-4o-transcribe-diarize", response_format: "diarized_json", chunking_strategy: "auto", prompt: null, timestamp_granularities: [] });
    expect(getTranscriptDTO(media.id)!.segments.map((s) => s.speaker).slice(0, 2)).toEqual(["화자 A", "화자 B"]);
  });

  it("자동 감지(auto): language 를 보내지 않고 응답의 언어를 기록한다", async () => {
    const { media } = await seedMedia(7);
    const job = await startAndClaim(media.id, { provider: "openai", language: "auto" });
    await runJob(job);
    expect(requests()[0]!.language).toBeNull();
    expect(getTranscriptDTO(media.id)!.language).toBe("ko"); // 목 응답 "korean"
  });

  it("취소하면 진행 중인 요청을 끊고 AbortError 로 끝난다", async () => {
    const { media } = await seedMedia(7);
    mockState.stt = { mode: "ok", delayMs: 10_000 };
    const job = await startAndClaim(media.id);
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 300);
    const t0 = Date.now();
    const err = (await runJob(job, ctl.signal).catch((e: unknown) => e)) as Error;
    expect(err.name).toBe("AbortError");
    expect(Date.now() - t0).toBeLessThan(3000);
    await transcribeHandler.onCancel?.(getJob(job.id)!);
    expect(fs.existsSync(resolveDataPath(runCacheRel(job.id)))).toBe(false);
  });

  it("다시 전사하면 이전 전사본을 수정 이력(retranscribe)으로 남기고 버전을 올린다", async () => {
    const { media } = await seedMedia(7);
    await runJob(await startAndClaim(media.id));
    expect(getTranscriptDTO(media.id)!.version).toBe(1);
    await runJob(await startAndClaim(media.id, { provider: "demo" }));
    const t = getTranscriptDTO(media.id)!;
    expect(t.version).toBe(2);
    expect(t.isDemo).toBe(true);
    expect(listRevisions(media.id).some((r) => r.reason === "retranscribe")).toBe(true);
  });
});

describe("transcribe 처리기 — 데모", () => {
  it("실제 STT 를 부르지 않고 '데모' 전사본을 만든다", async () => {
    const { media } = await seedMedia(40);
    const job = await startAndClaim(media.id, { provider: "demo", language: "ko" });
    const { result, stages } = await runJob(job);
    expect(requests()).toHaveLength(0);
    expect(result).toMatchObject({ isDemo: true, provider: "demo" });
    expect(stages.some((s) => s.startsWith("데모 받아쓰기를 만드는 중이에요"))).toBe(true);
    const t = getTranscriptDTO(media.id)!;
    expect(t.isDemo).toBe(true);
    expect(t.source).toBe("demo");
    expect(t.segments[0]!.text).toContain("※ 데모 결과예요 — 실제 받아쓰기가 아니에요.");
    expect(t.segments.at(-1)!.endMs!).toBeLessThanOrEqual(40_000);
  });

  it("오디오 파일이 없으면 사유를 남기고 실패한다", async () => {
    const { media } = await seedMedia(7);
    const job = await startAndClaim(media.id, { provider: "demo" });
    fs.rmSync(resolveDataPath(media.audioPath!));
    const err = (await runJob(job).catch((e: unknown) => e)) as AppError;
    expect(err.code).toBe("AUDIO_MISSING");
  });
});
