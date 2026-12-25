/**
 * 형식별 변환 진입점 — (데이터, 범위, 형식, 옵션) → 파일 바이트. DB·파일 시스템에 접근하지 않는다.
 */
import type { ExportFormat, ExportScope } from "@/lib/types";
import { AppError } from "@/lib/server/errors";
import type { ExportOptions } from "../catalog";
import { buildExportDocument } from "../document";
import { buildResearchDocument, renderResearchJson } from "@/lib/research/export";
import type { ExportContext } from "../model";
import { renderDocx } from "./docx";
import { renderJson } from "./json";
import { renderMarkdown } from "./markdown";
import { renderPlainText } from "./plain";
import { renderSrt, renderVtt } from "./subtitles";

export interface RenderedExport {
  body: Buffer;
  /** 데모 내용 포함 여부 (보관 목록의 '데모' 표시) */
  containsDemo: boolean;
}

export async function renderExport(ctx: ExportContext, scope: ExportScope, format: ExportFormat, options: Partial<ExportOptions>): Promise<RenderedExport> {
  if (format === "srt" || format === "vtt") {
    if (scope !== "transcript") throw new AppError("BAD_FORMAT", "자막(SRT·VTT)은 전사문에서만 만들 수 있어요.", { status: 400 });
    if (ctx.transcripts.length !== 1) throw new AppError("SUBTITLE_NEEDS_FILE", "자막(SRT·VTT)은 녹음을 하나 골라서 만들어요.", { status: 400 });
    const t = ctx.transcripts[0]!;
    const text =
      format === "srt"
        ? renderSrt(t, { speakers: Boolean(options.speakers) })
        : renderVtt(t, { speakers: Boolean(options.speakers), projectTitle: ctx.project.title, generatedAt: ctx.generatedAt, timeZone: ctx.timeZone });
    return { body: Buffer.from(text, "utf8"), containsDemo: t.isDemo };
  }
  // 사전 리서치는 전용 조립기(보고서·질문지·출처)를 쓰고, 그리기는 같은 변환기가 한다
  const doc = scope === "research" ? buildResearchDocument(ctx) : buildExportDocument(ctx, scope, options);
  switch (format) {
    case "txt":
      return { body: Buffer.from(renderPlainText(doc), "utf8"), containsDemo: doc.containsDemo };
    case "md":
      return { body: Buffer.from(renderMarkdown(doc), "utf8"), containsDemo: doc.containsDemo };
    case "docx":
      return { body: await renderDocx(doc, { projectTitle: ctx.project.title }), containsDemo: doc.containsDemo };
    case "json":
      return { body: Buffer.from(scope === "research" ? renderResearchJson(ctx) : renderJson(ctx, scope, options, doc.containsDemo), "utf8"), containsDemo: doc.containsDemo };
    default:
      // 컷 목록·음성·영상은 무음 빼기(src/lib/media/silence)가 만든다
      throw new AppError("BAD_FORMAT", "이 형식은 ‘무음 빼기’에서 만들어요.", { status: 400 });
  }
}

export { buildExportDocument } from "../document";
export { renderDocx } from "./docx";
export { renderJson, EXPORT_JSON_SCHEMA } from "./json";
export { renderMarkdown, mdEscape } from "./markdown";
export { renderPlainText, UTF8_BOM } from "./plain";
export { renderSrt, renderVtt, buildCues, NO_TIMESTAMPS_MESSAGE } from "./subtitles";
