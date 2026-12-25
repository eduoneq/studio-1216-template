import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { copyReviewItem, saveReviewItem } from "@/lib/review";

type Ctx = RouteContext<"/api/projects/[projectId]/review/export">;

const Body = z.object({
  itemId: z.string().min(1).max(64),
  mode: z.enum(["save", "copy"]).optional(),
});

export const maxDuration = 300;

/**
 * 항목 하나 내보내기 {itemId, mode?: save|copy}
 *  - save(기본): 내보낸 파일로 저장 → { export }
 *  - copy: 내용만 → { itemId, fileName, text }
 * 승인 전·아직 없음은 409 (화면이 버튼을 막아도 API 에서 다시 막는다)
 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, Body, { maxBytes: 4 * 1024 });
  if (body.mode === "copy") return json(await copyReviewItem(projectId, body.itemId));
  return json({ export: await saveReviewItem(projectId, body.itemId) }, { status: 201 });
});
