import { z } from "zod";
import { apiRoute, json, readJson } from "@/lib/server/http";
import { createPreInterviewRequest, toPreRequestDTO } from "@/lib/pre/repo";
import { withFieldErrors } from "@/lib/pre/http";

const Body = z.object({
  name: z.string().max(80),
  contact: z.string().max(120).optional().default(""),
  email: z.string().max(200).optional().default(""),
  topic: z.string().max(400),
  story: z.string().max(8000),
  links: z.union([z.string().max(6000), z.array(z.string().max(600)).max(30)]).optional().default([]),
  channelId: z.string().max(40).nullable().optional(),
  /** 담당자가 출연자에게 받은 동의 */
  consentPersonal: z.boolean(),
  consentVoice: z.boolean(),
});

/** 출연 신청 등록 — 전화·메일로 받은 신청을 담당자가 대신 적는다(로그인 필요) */
export const POST = apiRoute(async (req) => {
  const body = await readJson(req, Body);
  return withFieldErrors(() => {
    const row = createPreInterviewRequest(body, "staff");
    return json({ request: toPreRequestDTO(row) }, { status: 201 });
  });
});
