import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { deleteProject, requireProject, toProjectDTO, updateProject } from "@/lib/projects/repo";
import { isValidId } from "@/lib/server/ids";
import { getDb } from "@/lib/db/client";
import { visuals } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { AppError } from "@/lib/server/errors";
import { listJobs } from "@/lib/jobs/queue";
import { cancelJob } from "@/lib/jobs/cancel";

const PatchBody = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(2000).optional(),
  interviewee: z.string().max(120).optional(),
  interviewer: z.string().max(120).optional(),
  interviewDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
  tags: z.array(z.string().max(30)).max(20).optional(),
  glossary: z.string().max(2000).optional(),
  coverPreset: z.string().max(40).nullable().optional(),
  coverVisualId: z.string().max(40).nullable().optional(),
});

type Ctx = RouteContext<"/api/projects/[projectId]">;

export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).projectId, "인터뷰");
  return json({ project: toProjectDTO(requireProject(id)) });
});

export const PATCH = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, PatchBody);
  if (body.coverVisualId) {
    if (!isValidId(body.coverVisualId)) throw new AppError("BAD_ID", "비주얼 식별자가 올바르지 않아요.");
    const v = getDb()
      .select({ id: visuals.id, status: visuals.status, kind: visuals.kind })
      .from(visuals)
      .where(and(eq(visuals.id, body.coverVisualId), eq(visuals.projectId, id)))
      .get();
    if (!v || v.status !== "completed" || v.kind === "motion" || v.kind === "shortform_vertical") {
      throw new AppError("BAD_COVER", "이 인터뷰에서 다 만든 이미지 비주얼(커버·카드 배경)만 커버로 쓸 수 있어요.");
    }
  }
  return json({ project: toProjectDTO(updateProject(id, body)) });
});

export const DELETE = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(id);
  // 진행 중인 작업(전사·AI·Higgsfield 폴링)을 먼저 멈춘다
  for (const j of listJobs({ projectId: id, statuses: ["queued", "processing"] })) {
    await cancelJob(j.id).catch(() => undefined);
  }
  await deleteProject(id);
  return json({ ok: true });
});
