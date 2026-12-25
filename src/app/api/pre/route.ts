import { z } from "zod";
import { apiRoute, errorResponse, json, readJson } from "@/lib/server/http";
import { createPreInterviewRequest, listPreInterviewRequests, toPreRequestDTO } from "@/lib/pre/repo";
import { applyClientKey, hitApplyLimit } from "@/lib/pre/public-apply";
import { withFieldErrors } from "@/lib/pre/http";
import { getChannelBySlug } from "@/lib/channels/repo";

const Body = z.object({
  name: z.string().max(80),
  contact: z.string().max(120),
  email: z.string().max(200).optional().default(""),
  organization: z.string().max(80).optional().default(""),
  role: z.string().max(80).optional().default(""),
  topic: z.string().max(400),
  story: z.string().max(8000),
  scheduleNote: z.string().max(500).optional().default(""),
  /** 여러 줄 글 또는 배열 — 한 줄에 하나 */
  links: z.union([z.string().max(6000), z.array(z.string().max(600)).max(30)]).optional().default([]),
  /** 신청 화면 주소의 ?ch= (채널 주소용 이름) */
  channel: z.string().max(64).optional().default(""),
  consentPersonal: z.boolean(),
  consentVoice: z.boolean(),
  /** 봇 차단용. 사람은 비워 둔다. */
  companyUrl: z.string().max(200).optional().default(""),
});

export const GET = apiRoute(async () => {
  return json({ requests: listPreInterviewRequests().map(toPreRequestDTO) });
});

/** 이 앱의 공개 신청 화면(/interview) — 로그인 없이 받는다 */
export const POST = apiRoute(
  async (req) => {
    const limit = hitApplyLimit(applyClientKey(req.headers));
    if (!limit.allowed) {
      return errorResponse(429, "RATE_LIMITED", "지금은 신청이 많아 잠시 받을 수 없어요. 잠시 뒤에 다시 보내 주세요.");
    }
    const body = await readJson(req, Body, { maxBytes: 32 * 1024 });
    if (body.companyUrl.trim()) {
      return json({ ok: true, id: null }, { status: 201 });
    }
    const channelId = body.channel.trim() ? (getChannelBySlug(body.channel)?.id ?? null) : null;
    return withFieldErrors(() => {
      const row = createPreInterviewRequest({ ...body, channelId }, "form");
      return json({ ok: true, id: row.id, createdAt: row.createdAt }, { status: 201 });
    });
  },
  { public: true },
);
