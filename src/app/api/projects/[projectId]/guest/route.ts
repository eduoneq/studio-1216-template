import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { requireProject } from "@/lib/projects/repo";
import { addGuestToProject, getGuest, updateGuest } from "@/lib/guests/repo";
import { withFieldErrors } from "@/lib/pre/http";

type Ctx = RouteContext<"/api/projects/[projectId]/guest">;

/** ① 출연자 정보 */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(id);
  return json({ guest: getGuest(id) });
});

const CreateBody = z.object({ name: z.string().max(80).optional(), channelId: z.string().max(40).nullable().optional() });

/** 신청 없이 만든 인터뷰에 출연자 정보를 붙인다 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, CreateBody);
  return json({ guest: addGuestToProject(id, body) }, { status: 201 });
});

const PatchBody = z.object({
  name: z.string().max(80).optional(),
  contact: z.string().max(120).optional(),
  email: z.string().max(200).optional(),
  topic: z.string().max(400).optional(),
  story: z.string().max(8000).optional(),
  links: z.union([z.string().max(6000), z.array(z.string().max(600)).max(30)]).optional(),
  channelId: z.string().max(40).nullable().optional(),
  consentPersonal: z.boolean().optional(),
  consentRecording: z.boolean().optional(),
  stage: z.enum(["pre_interview", "script_shoot", "done"]).optional(),
});

/** 고친 칸만 저장(자동 저장) */
export const PATCH = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, PatchBody);
  return withFieldErrors(() => json({ guest: updateGuest(id, body) }));
});
