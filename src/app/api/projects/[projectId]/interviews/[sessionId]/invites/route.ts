import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { requireProject } from "@/lib/projects/repo";
import { createInvite, requireSession } from "@/lib/interview/repo";
import { AppError } from "@/lib/server/errors";

type Ctx = RouteContext<"/api/projects/[projectId]/interviews/[sessionId]/invites">;

const Body = z.object({ days: z.number().int().min(1).max(30).default(7), once: z.boolean().default(true) });

export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const sessionId = requireId((await ctx.params).sessionId, "화상 답변");
  requireProject(projectId);
  const session = requireSession(sessionId);
  if (session.projectId !== projectId) throw new AppError("NOT_FOUND", "화상 답변을 찾을 수 없어요.", { status: 404 });
  const body = await readJson(req, Body);
  const invite = createInvite(sessionId, body);
  return json({ token: invite.token, expiresAt: invite.expiresAt, maxUses: invite.maxUses }, { status: 201 });
});
