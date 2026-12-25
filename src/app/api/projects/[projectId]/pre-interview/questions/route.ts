import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { addQuestions, PRE_MAX_QUESTIONS, PROMPT_MAX } from "@/lib/pre-interview/repo";
import { buildSheet } from "@/lib/pre-interview/sheet";

type Ctx = RouteContext<"/api/projects/[projectId]/pre-interview/questions">;

const Body = z.union([
  z.object({ prompt: z.string().min(1).max(PROMPT_MAX) }),
  // 붙여넣기 — 한 줄에 한 질문
  z.object({ lines: z.string().min(1).max(PRE_MAX_QUESTIONS * (PROMPT_MAX + 2)) }),
]);

export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, Body);
  const prompts = "prompt" in body ? [body.prompt] : body.lines.split(/\r?\n/).map((l) => l.replace(/^\s*(?:\d+[.)]|[-*•·])\s*/, ""));
  addQuestions(projectId, prompts);
  return json(buildSheet(projectId), { status: 201 });
});
