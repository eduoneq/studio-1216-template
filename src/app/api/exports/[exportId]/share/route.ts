import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { createShareLink, listShareLinks, publicOrigin } from "@/lib/share/service";
import type { ShareListResponse } from "@/lib/share/catalog";

type Ctx = RouteContext<"/api/exports/[exportId]/share">;

/** 이 파일의 살아 있는 공유 링크(끊지 않았고 만료 전) — 주소(토큰)는 다시 돌려주지 않는다 */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const exportId = requireId((await ctx.params).exportId, "내보낸 파일");
  const body: ShareListResponse = { links: listShareLinks(exportId) };
  return json(body);
});

const CreateBody = z.object({ days: z.union([z.literal(1), z.literal(7), z.literal(30)]).optional() });

/** 공유 링크 만들기 (기본 7일) — 응답에만 주소가 들어 있다 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const exportId = requireId((await ctx.params).exportId, "내보낸 파일");
  const body = await readJson(req, CreateBody, { maxBytes: 4 * 1024 });
  const link = createShareLink({ exportId, days: body.days, origin: publicOrigin(req) });
  return json({ link }, { status: 201 });
});
