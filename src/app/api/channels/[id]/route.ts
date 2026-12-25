import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { listChannels, updateChannel } from "@/lib/channels/repo";

type Ctx = RouteContext<"/api/channels/[id]">;

const Body = z.object({
  name: z.string().max(80).optional(),
  email: z.string().max(200).optional(),
  makeDefault: z.literal(true).optional(),
  move: z.enum(["up", "down"]).optional(),
});

/** 이름·문의 메일 고치기, 기본 채널, 순서 */
export const PATCH = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).id, "채널");
  const body = await readJson(req, Body);
  const channel = updateChannel(id, body);
  return json({ channel, channels: listChannels() });
});
