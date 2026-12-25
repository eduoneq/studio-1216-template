import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { apiRoute, errorResponse, json, readJson } from "@/lib/server/http";
import { getDb } from "@/lib/db/client";
import { aiDrafts, qaEntries } from "@/lib/db/schema";
import { createProject, toProjectDTO } from "@/lib/projects/repo";
import { createMediaSlot, toMediaDTO, updateMedia } from "@/lib/media/repo";
import { computePeaks, extractAudio, probeMedia } from "@/lib/media/ffmpeg";
import { ensureDirFor, mediaDir, resolveDataPath } from "@/lib/server/storage";
import { getTranscriptDTO, writeTranscriptFromStt } from "@/lib/transcripts/repo";
import { newId } from "@/lib/server/ids";
import type { DraftContent, DraftReviewState, QaCitation } from "@/lib/types";

/**
 * 테스트 전용 시드 API — STUDIO_ENABLE_TEST_ROUTES=1 일 때만 동작 (E2E 가 기능별로 독립 실행되도록).
 * 본문 안 문자열의 "$media" → 생성된 파일 id, "$seg:N" → N번째(0부터) 문장 id 로 바뀐다.
 */
const Body = z.object({
  title: z.string().default("시드 프로젝트"),
  interviewee: z.string().optional(),
  audioFixture: z
    .string()
    .regex(/^[\w.-]+$/)
    .optional(),
  segments: z
    .array(z.object({ startMs: z.number().nullable(), endMs: z.number().nullable(), speaker: z.string().nullable().optional(), text: z.string() }))
    .optional(),
  transcriptProvider: z.string().default("seed"),
  isDemo: z.boolean().default(false),
  draft: z.unknown().optional(),
  qa: z.array(z.object({ question: z.string(), presetKey: z.string().nullable().optional(), answerText: z.string(), citations: z.array(z.unknown()).default([]) })).optional(),
});

function emptyReview(): DraftReviewState {
  return { summary: { reviewed: false, reviewedAt: null }, keyQuotes: { reviewed: false, reviewedAt: null }, questionnaire: { reviewed: false, reviewedAt: null } };
}

export const POST = apiRoute(async (req) => {
  if (process.env.STUDIO_ENABLE_TEST_ROUTES !== "1") return errorResponse(404, "NOT_FOUND", "Not found");
  const body = await readJson(req, Body);
  const project = createProject({ title: body.title, interviewee: body.interviewee ?? "김인터뷰", interviewer: "박PD", interviewDate: "2026-11-03" });

  let mediaId: string | null = null;
  if (body.audioFixture || body.segments) {
    const name = body.audioFixture ?? "seed-audio.mp3";
    const slot = createMediaSlot({ projectId: project.id, originalName: name, sizeBytes: 1, mimeType: "audio/mpeg" });
    mediaId = slot.id;
    if (body.audioFixture) {
      const src = path.join(/*turbopackIgnore: true*/ process.cwd(), "tests", "fixtures", body.audioFixture);
      if (!fs.existsSync(src)) return errorResponse(400, "NO_FIXTURE", `fixture not found: ${body.audioFixture}`);
      const dir = mediaDir(project.id, slot.id);
      const ext = path.extname(name).slice(1) || "bin";
      const rel = `${dir}/original.${ext}`;
      await fsp.copyFile(src, await ensureDirFor(rel));
      const probe = await probeMedia(resolveDataPath(rel));
      await extractAudio(resolveDataPath(rel), resolveDataPath(`${dir}/audio.mp3`), { durationMs: probe.durationMs });
      const peaks = await computePeaks(resolveDataPath(`${dir}/audio.mp3`), probe.durationMs ?? 1000);
      await fsp.writeFile(resolveDataPath(`${dir}/peaks.json`), JSON.stringify(peaks));
      const size = (await fsp.stat(src)).size;
      updateMedia(slot.id, {
        status: "ready",
        storagePath: rel,
        audioPath: `${dir}/audio.mp3`,
        peaksPath: `${dir}/peaks.json`,
        sizeBytes: size,
        uploadedBytes: size,
        durationMs: probe.durationMs,
        kind: probe.video ? "video" : "audio",
        audioCodec: probe.audio?.codec ?? null,
      });
    } else {
      const last = body.segments!.reduce((m, s) => Math.max(m, s.endMs ?? 0), 0);
      updateMedia(slot.id, { status: "ready", sizeBytes: 1, uploadedBytes: 1, durationMs: last + 1000, kind: "audio" });
    }
  }

  let transcript = null;
  if (mediaId && body.segments?.length) {
    transcript = writeTranscriptFromStt({
      projectId: project.id,
      mediaId,
      source: body.isDemo ? "demo" : "stt",
      provider: body.transcriptProvider,
      model: null,
      language: "ko",
      isDemo: body.isDemo,
      durationMs: null,
      segments: body.segments.map((s) => ({ ...s, speaker: s.speaker ?? null })),
    });
  }

  const resolve = <T,>(value: T): T => {
    if (value === undefined || value === null) return value;
    let s = JSON.stringify(value);
    if (mediaId) s = s.replaceAll('"$media"', JSON.stringify(mediaId));
    if (transcript) s = s.replace(/"\$seg:(\d+)"/g, (_m, n: string) => JSON.stringify(transcript!.segments[Number(n)]?.id ?? "missing"));
    return JSON.parse(s) as T;
  };

  const now = Date.now();
  // 실제 생성 경로(ai/context.ts)와 같게 근거 전사본의 데모 여부를 남긴다
  const sources = transcript ? [{ mediaId: mediaId!, transcriptId: transcript.id, version: transcript.version, isDemo: transcript.isDemo }] : [];
  if (body.draft) {
    const content = resolve(body.draft) as DraftContent;
    getDb()
      .insert(aiDrafts)
      .values({ id: newId("df"), projectId: project.id, status: "ready", content, generatedContent: content, review: emptyReview(), sources, provider: "seed", model: null, isDemo: false, version: 1, generatedAt: now, createdAt: now, updatedAt: now })
      .run();
  }
  for (const q of body.qa ?? []) {
    const citations = resolve(q.citations) as QaCitation[];
    getDb()
      .insert(qaEntries)
      .values({
        id: newId("qa"),
        projectId: project.id,
        question: q.question,
        presetKey: q.presetKey ?? null,
        status: "completed",
        answer: { blocks: [{ text: q.answerText, citations }] },
        answerText: q.answerText,
        citations,
        sources,
        provider: "seed",
        model: null,
        isDemo: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  return json({
    project: toProjectDTO(project),
    media: mediaId ? toMediaDTO((await import("@/lib/media/repo")).requireMedia(mediaId)) : null,
    transcript: mediaId ? getTranscriptDTO(mediaId) : null,
  });
});
