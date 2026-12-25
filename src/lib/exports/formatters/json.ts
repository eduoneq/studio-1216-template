/**
 * JSON — 다른 프로그램 연동용 전체 데이터 (기계 판독). 시각은 ms 와 함께 사람이 읽는 타임코드도 넣는다.
 * 스키마 이름: "studio1216.export/v1"
 */
import { basedOnDemoSources } from "@/lib/ai/shared";
import type { ExportScope, SourceRef } from "@/lib/types";
import type { ExportOptions } from "../catalog";
import { APP_NAME, DEMO_LABEL } from "../document";
import type { ExportContext, ExportTranscript } from "../model";
import { formatDocDateTime, vttTimestamp } from "../time";

export const EXPORT_JSON_SCHEMA = "studio1216.export/v1";

function transcriptJson(t: ExportTranscript) {
  return {
    mediaId: t.mediaId,
    fileName: t.mediaName,
    durationMs: t.durationMs,
    transcriptId: t.transcriptId,
    version: t.version,
    source: t.source,
    provider: t.provider,
    model: t.model,
    language: t.language,
    isDemo: t.isDemo,
    hasTimestamps: t.hasTimestamps,
    updatedAt: new Date(t.updatedAt).toISOString(),
    segments: t.segments.map((s) => ({
      id: s.id,
      index: s.idx,
      startMs: s.startMs,
      endMs: s.endMs,
      start: s.startMs === null ? null : vttTimestamp(s.startMs),
      end: s.endMs === null ? null : vttTimestamp(s.endMs),
      speaker: s.speaker,
      text: s.text,
      edited: s.edited,
    })),
  };
}

export function renderJson(ctx: ExportContext, scope: ExportScope, opts: Partial<ExportOptions>, containsDemo: boolean): string {
  // AI 결과의 근거 전사가 데모였는지 (생성 시점 기록 우선 — 문서·화면과 같은 규칙)
  const currentDemo = new Set(ctx.transcripts.filter((t) => t.isDemo).map((t) => t.transcriptId));
  const basedOnDemo = (sources: SourceRef[]) => basedOnDemoSources(sources, (id) => currentDemo.has(id));
  const includeTranscripts = scope === "transcript" || (scope === "report" && Boolean(opts.includeTranscript));
  const includeDraft = scope === "drafts" || scope === "report";
  const includeQa = scope === "qa" || scope === "report";
  const body: Record<string, unknown> = {
    schema: EXPORT_JSON_SCHEMA,
    generator: APP_NAME,
    generatedAt: new Date(ctx.generatedAt).toISOString(),
    generatedAtLocal: `${formatDocDateTime(ctx.generatedAt, ctx.timeZone)} (${ctx.timeZone})`,
    scope,
    options: opts,
    containsDemo,
    ...(containsDemo ? { demoNotice: `${DEMO_LABEL}: 데모 결과가 들어 있어요. 실제 받아쓰기·AI 결과가 아니에요.` } : {}),
    project: {
      id: ctx.project.id,
      title: ctx.project.title,
      description: ctx.project.description,
      interviewee: ctx.project.interviewee,
      interviewer: ctx.project.interviewer,
      interviewDate: ctx.project.interviewDate,
      tags: ctx.project.tags,
    },
  };
  if (includeTranscripts) body.transcripts = ctx.transcripts.map(transcriptJson);
  if (includeDraft) {
    const d = ctx.draft;
    body.draft = d
      ? {
          id: d.id,
          status: d.status,
          isDemo: d.isDemo,
          basedOnDemo: basedOnDemo(d.sources),
          provider: d.provider,
          model: d.model,
          version: d.version,
          stale: d.stale,
          generatedAt: d.generatedAt ? new Date(d.generatedAt).toISOString() : null,
          updatedAt: new Date(d.updatedAt).toISOString(),
          review: d.review,
          sources: d.sources,
          content: d.content,
        }
      : null;
  }
  if (includeQa) {
    body.qa = ctx.qa.map((q) => ({
      id: q.id,
      question: q.question,
      presetKey: q.presetKey,
      isDemo: q.isDemo,
      basedOnDemo: basedOnDemo(q.sources),
      provider: q.provider,
      model: q.model,
      createdAt: new Date(q.createdAt).toISOString(),
      answerText: q.answerText,
      answer: q.answer,
      citations: q.citations,
      sources: q.sources,
    }));
  }
  return `${JSON.stringify(body, null, 2)}\n`;
}
