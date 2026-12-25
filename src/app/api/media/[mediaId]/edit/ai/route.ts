import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { startEditAi } from "@/lib/media/edit/service";

type Ctx = RouteContext<"/api/media/[mediaId]/edit/ai">;

const Body = z.object({ kind: z.enum(["cuts", "highlights", "scripts"]) });

/**
 * 불필요 구간 찾기(cuts) · 하이라이트 찾기(highlights) · 텍스트 원고 만들기(scripts) — 작업(edit_ai)으로.
 * 키가 없거나 데모 제공자면 규칙으로 만들고 '데모'로 표시한다. 202 { job, state }
 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const body = await readJson(req, Body, { maxBytes: 1024 });
  return json(startEditAi(id, body.kind), { status: 202 });
});
