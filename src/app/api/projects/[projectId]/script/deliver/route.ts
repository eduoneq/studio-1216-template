import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { deliverScript } from "@/lib/script/delivery";
import { publicOrigin } from "@/lib/share/service";

type Ctx = RouteContext<"/api/projects/[projectId]/script/deliver">;

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("google_doc") }),
  z.object({ action: z.literal("mail"), mode: z.enum(["draft", "send"]) }),
]);

/** 원고 보내기 — 구글 문서 만들기(편집 권한 공유) · 메일(Gmail 임시보관함 / 바로 보내기, 메일 연결이면 DOCX 첨부로 바로 보내기). 연결 전에는 400 DELIVERY_NOT_CONNECTED */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, Body);
  return json(await deliverScript(projectId, body, { origin: publicOrigin(req) }));
});
