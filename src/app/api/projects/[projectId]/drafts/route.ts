import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { requireProject } from "@/lib/projects/repo";
import { isValidId } from "@/lib/server/ids";
import { getDraftRow, lastDraftRequest, startDraftGeneration, toDraftDTO } from "@/lib/ai/repo";

type Ctx = RouteContext<"/api/projects/[projectId]/drafts">;

const GenerateBody = z.object({
  mediaIds: z
    .array(z.string().refine(isValidId, "녹음 식별자가 올바르지 않아요."))
    .max(200)
    .optional(),
  sections: z
    .array(z.enum(["summary", "keyQuotes", "questionnaire"]))
    .min(1)
    .max(3)
    .optional(),
});

/** 현재 AI 초안(없으면 null) + 마지막 생성 요청(실패 후 다시 시도용) — S12-F04 */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(projectId);
  const row = getDraftRow(projectId);
  return json({ draft: row ? toDraftDTO(row) : null, lastRequest: row ? lastDraftRequest(row) : null });
});

/** AI 초안 생성 시작 {mediaIds?, sections?} — 전사본 없음 400, 생성 중 409 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, GenerateBody);
  const draft = startDraftGeneration(projectId, body);
  return json({ draft, lastRequest: lastDraftRequest(draft) }, { status: 202 });
});
