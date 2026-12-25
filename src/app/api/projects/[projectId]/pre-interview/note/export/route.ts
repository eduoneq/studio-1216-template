import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { exportPreInterviewNote } from "@/lib/pre-interview/note-export";

type Ctx = RouteContext<"/api/projects/[projectId]/pre-interview/note/export">;

const Body = z.object({ format: z.enum(["md", "docx"]) });

/** 승인한 노트를 .md·.docx 로 내보내기(내보낸 파일 목록에 함께 남는다) */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, Body);
  return json(await exportPreInterviewNote(projectId, body.format), { status: 201 });
});
