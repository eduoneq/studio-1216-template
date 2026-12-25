import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { NoteContentSchema, saveNoteEdits, startNoteGeneration } from "@/lib/pre-interview/note";

type Ctx = RouteContext<"/api/projects/[projectId]/pre-interview/note">;

/** 전체 요약·핵심 발언 정리 — 작업 큐로 노트 AI 초안을 만든다 */
export const POST = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  return json(startNoteGeneration(projectId), { status: 202 });
});

/** 노트 고치기 — 저장하면 승인이 풀린다 */
export const PUT = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, NoteContentSchema, { maxBytes: 512 * 1024 });
  return json(saveNoteEdits(projectId, body));
});
