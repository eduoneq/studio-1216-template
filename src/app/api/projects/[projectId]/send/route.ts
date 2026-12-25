import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { sendExports } from "@/lib/mail/service";
import { publicOrigin } from "@/lib/share/service";

type Ctx = RouteContext<"/api/projects/[projectId]/send">;

const SendBody = z.object({
  exportIds: z.array(z.string().max(40)).min(1).max(20),
  to: z.array(z.string().max(254)).min(1).max(10),
  cc: z.array(z.string().max(254)).max(10).optional(),
  subject: z.string().max(200).optional(),
  message: z.string().max(5000).optional(),
  mode: z.enum(["auto", "link"]).optional(),
});

export const maxDuration = 300;

/** 내보낸 파일을 메일로 보내기 — 첨부 합계 20MB 이하면 첨부, 넘거나 링크 모드면 공유 링크 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, SendBody, { maxBytes: 64 * 1024 });
  const result = await sendExports({ projectId, ...body, origin: publicOrigin(req) });
  return json({ result });
});
