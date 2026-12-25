import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { requireProject } from "@/lib/projects/repo";
import { listVisualDTOs, toVisualDTO } from "@/lib/higgsfield/repo";
import { createVisual, VisualInputSchema } from "@/lib/higgsfield/service";

type Ctx = RouteContext<"/api/projects/[projectId]/visuals">;

/** 프로젝트의 Higgsfield 비주얼 목록 (최신순) */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(projectId);
  return json({ visuals: listVisualDTOs(projectId) });
});

/**
 * 생성 요청 — 키 미설정이면 409 HF_NOT_CONFIGURED.
 * 종류·모델·화면비·프롬프트를 검증하고(quote_card 는 AI 초안의 핵심 발언, motion 은 완성된 이미지 필요)
 * visuals 행(queued) + visual 작업(최대 3회 시도)을 만든다. 실제 Higgsfield 호출은 작업 실행기에서.
 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, VisualInputSchema);
  const row = createVisual(projectId, body);
  return json({ visual: toVisualDTO(row) }, { status: 201 });
});
