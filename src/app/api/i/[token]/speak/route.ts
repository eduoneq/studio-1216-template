import { z } from "zod";
import { apiRoute, json, readJson } from "@/lib/server/http";
import { speakMp3 } from "@/lib/interview/live";
import { getInviteByToken } from "@/lib/interview/repo";
import { AppError } from "@/lib/server/errors";

type Ctx = RouteContext<"/api/i/[token]/speak">;

const Body = z.object({ text: z.string().min(1).max(500) });

export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const token = (await ctx.params).token;
  if (!getInviteByToken(token)) throw new AppError("NOT_FOUND", "초대 링크가 올바르지 않아요.", { status: 404 });
  const body = await readJson(req, Body);
  const audio = await speakMp3(body.text);
  if (!audio) return json({ mode: "browser" });
  return new Response(new Uint8Array(audio), { headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } });
}, { public: true });
