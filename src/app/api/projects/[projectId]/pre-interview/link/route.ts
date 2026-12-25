import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { createPreLink, updatePreLink } from "@/lib/pre-interview/repo";
import { buildSheet } from "@/lib/pre-interview/sheet";

type Ctx = RouteContext<"/api/projects/[projectId]/pre-interview/link">;

const Create = z.object({
  channelSlug: z.string().min(1).max(40),
  respondentName: z.string().max(40).nullable().optional(),
  respondentEmail: z.string().max(254).nullable().optional(),
});
const Update = z.object({
  respondentName: z.string().max(40).nullable().optional(),
  respondentEmail: z.string().max(254).nullable().optional(),
  shared: z.boolean().optional(),
});

/** 링크 만들기 / 다시 만들기(이전 링크 무효, 채널은 처음 고른 것으로 고정) */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, Create);
  createPreLink(projectId, body);
  return json(buildSheet(projectId), { status: 201 });
});

/** 미리 채울 이름·이메일 고치기, 링크·안내 문구를 복사했을 때 '보냈어요' 표시 */
export const PATCH = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, Update);
  updatePreLink(projectId, body);
  return json(buildSheet(projectId));
});
