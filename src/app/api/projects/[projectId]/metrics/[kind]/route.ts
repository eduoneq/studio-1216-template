import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { AppError } from "@/lib/server/errors";
import { setProjectMetric } from "@/lib/guests/repo";
import { isMetricKind } from "@/lib/guests/stages";

type Ctx = RouteContext<"/api/projects/[projectId]/metrics/[kind]">;

/** 분(정수). null 이면 기록을 지운다 */
const Body = z.object({ minutes: z.number().int().nullable() });

export const PUT = apiRoute<Ctx>(async (req, ctx) => {
  const params = await ctx.params;
  const id = requireId(params.projectId, "인터뷰");
  if (!isMetricKind(params.kind)) throw new AppError("BAD_KIND", "성과 기록 종류가 올바르지 않아요.", { status: 400 });
  const body = await readJson(req, Body);
  return json({ kind: params.kind, metric: setProjectMetric(id, params.kind, body.minutes) });
});
