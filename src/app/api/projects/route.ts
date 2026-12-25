import { z } from "zod";
import { apiRoute, json, readJson } from "@/lib/server/http";
import { createProject, listProjects, toProjectDTO } from "@/lib/projects/repo";

const ProjectBody = z.object({
  title: z.string().trim().min(1, "인터뷰 이름을 적어 주세요.").max(120),
  description: z.string().max(2000).optional(),
  interviewee: z.string().max(120).optional(),
  interviewer: z.string().max(120).optional(),
  interviewDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "날짜는 YYYY-MM-DD 형식으로 적어 주세요.")
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
  tags: z.array(z.string().max(30)).max(20).optional(),
  glossary: z.string().max(2000).optional(),
  coverPreset: z.string().max(40).nullable().optional(),
});

export const GET = apiRoute(async (req) => {
  const q = new URL(req.url).searchParams.get("q") ?? undefined;
  return json({ projects: listProjects({ q }).map(toProjectDTO) });
});

export const POST = apiRoute(async (req) => {
  const body = await readJson(req, ProjectBody);
  const row = createProject(body);
  return json({ project: toProjectDTO(row) }, { status: 201 });
});
