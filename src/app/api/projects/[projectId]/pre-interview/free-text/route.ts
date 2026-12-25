import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { FREE_TEXT_MAX, saveFreeText } from "@/lib/pre-interview/note";

type Ctx = RouteContext<"/api/projects/[projectId]/pre-interview/free-text">;

const Body = z.object({ text: z.string().max(FREE_TEXT_MAX) });

/** 자유 녹취(질문 없이 받아쓰기·붙여넣기) 저장 */
export const PUT = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, Body, { maxBytes: 2 * 1024 * 1024 });
  return json(saveFreeText(projectId, body.text));
});
