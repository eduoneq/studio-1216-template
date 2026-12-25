import { z } from "zod";
import { requireProject } from "@/lib/projects/repo";
import { deleteResearch, getResearchState, saveResearchEdits, startResearch } from "@/lib/research/repo";
import { ResearchContentSchema, ResearchInputDraftSchema, ResearchInputSchema, ResearchSourcesSchema } from "@/lib/research/shared";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";

type Ctx = RouteContext<"/api/projects/[projectId]/research">;

const PostBody = z.object({
  /** report: 리서치 리포트(+질문지) 만들기 · questions: 질문지 초안만 다시 */
  target: z.enum(["report", "questions"]).default("report"),
  input: ResearchInputSchema,
});

const PutBody = z
  .object({
    /** 지금 버전 (아직 저장한 적이 없으면 0) */
    baseVersion: z.number().int().min(0),
    input: ResearchInputDraftSchema.optional(),
    sources: ResearchSourcesSchema.optional(),
    content: ResearchContentSchema.optional(),
    approval: z.object({ report: z.boolean().optional(), questions: z.boolean().optional() }).optional(),
  })
  .refine((b) => b.input !== undefined || b.sources !== undefined || b.content !== undefined || b.approval !== undefined, {
    message: "저장할 내용이나 승인 상태가 필요해요.",
  });

/** 사전 리서치(없으면 null) + 이 서버에서 쓸 수 있는지(mode) + 인터뷰 정보로 미리 채운 입력 */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(projectId);
  return json(getResearchState(projectId));
});

/** 만들기 {target, input} — 만드는 중 409, 연결 필요·자료 없음 400. 공개자료는 저장된 목록을 쓴다 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, PostBody);
  const research = startResearch(projectId, body.input, body.target);
  return json({ research }, { status: 202 });
});

/** 자동 저장 {baseVersion, input?, sources?, content?, approval?} — 버전 불일치 409 VERSION_CONFLICT */
export const PUT = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, PutBody);
  const research = saveResearchEdits(projectId, body);
  return json({ research });
});

/** 사전 리서치 지우기 — 만드는 중 409 */
export const DELETE = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  deleteResearch(projectId);
  return json({ ok: true });
});
