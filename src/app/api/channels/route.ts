import { z } from "zod";
import { apiRoute, json, readJson } from "@/lib/server/http";
import { createChannel, listChannels } from "@/lib/channels/repo";

const Body = z.object({
  name: z.string().max(80),
  slug: z.string().max(64),
  email: z.string().max(200).optional().default(""),
});

export const GET = apiRoute(async () => json({ channels: listChannels() }));

export const POST = apiRoute(async (req) => {
  const body = await readJson(req, Body);
  return json({ channel: createChannel(body) }, { status: 201 });
});
