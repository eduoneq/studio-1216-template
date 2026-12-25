import { apiRoute, json, requireId } from "@/lib/server/http";
import { AppError } from "@/lib/server/errors";
import { managerAddFollowup } from "@/lib/pre-interview/repo";
import { parseItemKey } from "@/lib/pre-interview/shared";
import { buildSheet } from "@/lib/pre-interview/sheet";

type Ctx = RouteContext<"/api/projects/[projectId]/pre-interview/questions/[itemKey]/followup">;

// 응답 뒤 after() 로 대기 작업을 이어 처리하므로 다른 API 와 같은 300초로 둔다(짧으면 이어 받은 작업이 중간에 잘린다)
export const maxDuration = 300;

/** 그 답으로 AI 꼬리 질문 1개를 만들어 바로 아래에 넣는다 */
export const POST = apiRoute<Ctx>(async (_req, ctx) => {
  const p = await ctx.params;
  const projectId = requireId(p.projectId, "인터뷰");
  const parsed = parseItemKey(decodeURIComponent(p.itemKey));
  if (!parsed || parsed.kind !== "script") throw new AppError("VALIDATION", "질문에만 꼬리 질문을 만들 수 있어요.", { status: 400 });
  const item = await managerAddFollowup(projectId, parsed.questionId);
  return json({ item, sheet: buildSheet(projectId) }, { status: 201 });
});
