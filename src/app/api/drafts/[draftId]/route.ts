import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { lastDraftRequest, saveDraftEdits } from "@/lib/ai/repo";
import { DraftContentSchema } from "@/lib/ai/shared";

type Ctx = RouteContext<"/api/drafts/[draftId]">;

const ReviewFlag = z.object({ reviewed: z.boolean() });

const PatchBody = z
  .object({
    baseVersion: z.number().int().min(1),
    content: DraftContentSchema.optional(),
    review: z.object({ summary: ReviewFlag.optional(), keyQuotes: ReviewFlag.optional(), questionnaire: ReviewFlag.optional() }).optional(),
  })
  .refine((b) => b.content !== undefined || b.review !== undefined, { message: "저장할 내용이나 검토 상태가 필요해요." });

/** 담당자 수정·검토 저장 {baseVersion, content?, review?} — 버전 불일치 409 VERSION_CONFLICT (S12-F04) */
export const PATCH = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).draftId, "정리");
  const body = await readJson(req, PatchBody);
  const draft = saveDraftEdits(id, body);
  return json({ draft, lastRequest: lastDraftRequest(draft) });
});
