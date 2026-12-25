import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { approveNote } from "@/lib/pre-interview/note";

type Ctx = RouteContext<"/api/projects/[projectId]/pre-interview/note/approve">;

const Body = z.object({ approved: z.boolean() });

/** '전사와 인용을 확인했고 노트를 승인합니다' */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, Body);
  return json(approveNote(projectId, body.approved));
});
