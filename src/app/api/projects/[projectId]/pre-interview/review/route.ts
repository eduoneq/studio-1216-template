import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { setReviewed } from "@/lib/pre-interview/repo";
import { buildSheet } from "@/lib/pre-interview/sheet";

type Ctx = RouteContext<"/api/projects/[projectId]/pre-interview/review">;

const Body = z.object({ checked: z.boolean() });

/** '질문 순서와 문구를 검수했고 출연자에게 보내도 됩니다' */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, Body);
  setReviewed(projectId, body.checked);
  return json(buildSheet(projectId));
});
