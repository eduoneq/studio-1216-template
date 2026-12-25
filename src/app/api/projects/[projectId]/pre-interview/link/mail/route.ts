import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { requireProject } from "@/lib/projects/repo";
import { sendInviteMail } from "@/lib/pre-interview/invite-mail";
import { buildSheet } from "@/lib/pre-interview/sheet";
import { publicOrigin } from "@/lib/share/service";

type Ctx = RouteContext<"/api/projects/[projectId]/pre-interview/link/mail">;

const Body = z.object({ to: z.string().min(1).max(254) });

/** 메일 보내기 시간 한도(120초)보다 길게 */
export const maxDuration = 300;

/** 안내 메일 보내기 — 설정 › 메일 보내기 연결로 보낸다. 연결 전이면 409 MAIL_NOT_CONNECTED */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(projectId);
  const body = await readJson(req, Body, { maxBytes: 4 * 1024 });
  const sent = await sendInviteMail(projectId, { to: body.to, origin: publicOrigin(req) });
  return json({ sent, sheet: buildSheet(projectId) });
});
