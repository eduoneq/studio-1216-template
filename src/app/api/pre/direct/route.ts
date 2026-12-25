import { z } from "zod";
import { apiRoute, json, readJson } from "@/lib/server/http";
import { createDirectGuest } from "@/lib/guests/repo";
import { withFieldErrors } from "@/lib/pre/http";

const Body = z.object({
  name: z.string().max(80),
  contact: z.string().max(120).optional(),
  email: z.string().max(200).optional(),
  topic: z.string().max(400).optional(),
  story: z.string().max(8000).optional(),
  links: z.union([z.string().max(6000), z.array(z.string().max(600)).max(30)]).optional(),
  channelId: z.string().min(1).max(40),
  consentPersonal: z.boolean().optional(),
  consentRecording: z.boolean().optional(),
  title: z.string().max(120).optional(),
});

/** 확정 출연자 바로 추가 — 신청 없이 인터뷰와 출연자 정보를 한 번에 만든다 */
export const POST = apiRoute(async (req) => {
  const body = await readJson(req, Body);
  return withFieldErrors(() => json(createDirectGuest(body), { status: 201 }));
});
