import { z } from "zod";
import { apiRoute, readBodyText } from "@/lib/server/http";
import { AppError } from "@/lib/server/errors";
import { createPreInterviewRequest } from "@/lib/pre/repo";
import { errorField } from "@/lib/pre/validate";
import { getChannelBySlug } from "@/lib/channels/repo";
import { APPLY_MAX_BYTES, applyClientKey, checkOrigin, corsHeaders, hitApplyLimit } from "@/lib/pre/public-apply";

/**
 * 공개 신청 받기 — 다른 곳에 있는 출연 안내 페이지(studio1216.kr)가 신청서를 이 앱으로 보낸다. 로그인 없음.
 * 응답은 성공과 검증 오류만 알린다(내부 식별자·기술 상세를 돌려주지 않는다). 형식: docs/features/guests.md
 */

const Body = z.object({
  name: z.string().max(80),
  phone: z.string().max(120).optional().default(""),
  email: z.string().max(200).optional().default(""),
  topic: z.string().max(400),
  story: z.string().max(8000),
  links: z.union([z.string().max(6000), z.array(z.string().max(600)).max(30)]).optional().default([]),
  /** 채널 주소용 이름(hagojob 등). 모르는 값이면 비워 두고 확정할 때 고른다 */
  channel: z.string().max(64).optional().default(""),
  consentPrivacy: z.boolean(),
  consentRecording: z.boolean(),
  /** 숨은 칸(봇 차단). 사람은 비워 둔다 */
  website: z.string().max(500).optional().default(""),
});

const FIELD_OF: Record<string, string> = {
  name: "name",
  phone: "phone",
  email: "email",
  topic: "topic",
  story: "story",
  links: "links",
  channel: "channel",
  consentPrivacy: "consentPrivacy",
  consentRecording: "consentRecording",
};
/** 검증 칸 이름(내부) → 공개 형식의 칸 이름 */
const PUBLIC_FIELD: Record<string, string> = { contact: "phone", consentPersonal: "consentPrivacy", consentVoice: "consentRecording" };

type Reply = { ok: true } | { ok: false; error: { code: string; message: string; field?: string } };

function reply(status: number, body: Reply, origin: string | null, extra: Record<string, string> = {}): Response {
  const headers: Record<string, string> = { "Cache-Control": "no-store", Vary: "Origin", ...extra };
  if (origin) Object.assign(headers, corsHeaders(origin));
  return Response.json(body, { status, headers });
}

function fail(status: number, code: string, message: string, origin: string | null, field?: string, extra?: Record<string, string>): Response {
  return reply(status, { ok: false, error: { code, message, ...(field ? { field } : {}) } }, origin, extra);
}

function selfOrigin(req: Request): string | null {
  try {
    return new URL(req.url).origin;
  } catch {
    return null;
  }
}

export async function OPTIONS(req: Request): Promise<Response> {
  const origin = req.headers.get("origin");
  if (checkOrigin(origin, selfOrigin(req)) !== "allowed") {
    return new Response(null, { status: 403, headers: { Vary: "Origin" } });
  }
  return new Response(null, { status: 204, headers: corsHeaders(origin!) });
}

export const POST = apiRoute(
  async (req) => {
    const rawOrigin = req.headers.get("origin");
    const verdict = checkOrigin(rawOrigin, selfOrigin(req));
    if (verdict === "denied") return fail(403, "ORIGIN_NOT_ALLOWED", "이 주소에서는 신청을 받지 않아요.", null);
    const origin = verdict === "allowed" ? rawOrigin : null;
    try {
      const limit = hitApplyLimit(applyClientKey(req.headers));
      if (!limit.allowed) {
        return fail(429, "RATE_LIMITED", "지금은 신청이 많아 잠시 받을 수 없어요. 잠시 뒤에 다시 보내 주세요.", origin, undefined, { "Retry-After": String(limit.retryAfterSec) });
      }
      let raw: unknown;
      try {
        raw = JSON.parse(await readBodyText(req, APPLY_MAX_BYTES));
      } catch (err) {
        if (err instanceof AppError && err.status === 413) return fail(413, "PAYLOAD_TOO_LARGE", "보낸 내용이 너무 커요.", origin);
        return fail(400, "BAD_JSON", "보낸 내용을 읽지 못했어요.", origin);
      }
      const parsed = Body.safeParse(raw);
      if (!parsed.success) {
        const key = String(parsed.error.issues[0]?.path[0] ?? "");
        return fail(400, "VALIDATION", "입력한 값을 확인해 주세요.", origin, FIELD_OF[key]);
      }
      const body = parsed.data;
      // 숨은 칸이 채워졌으면 저장하지 않고 성공처럼 답한다(봇이 다시 시도하지 않게)
      if (body.website.trim()) return reply(201, { ok: true }, origin);
      const channel = body.channel.trim() ? getChannelBySlug(body.channel) : null;
      try {
        createPreInterviewRequest(
          {
            name: body.name,
            contact: body.phone,
            email: body.email,
            topic: body.topic,
            story: body.story,
            links: body.links,
            channelId: channel?.id ?? null,
            consentPersonal: body.consentPrivacy,
            consentVoice: body.consentRecording,
          },
          "apply",
        );
      } catch (err) {
        const field = errorField(err);
        if (field && err instanceof AppError) return fail(400, err.code, err.message, origin, PUBLIC_FIELD[field] ?? field);
        throw err;
      }
      return reply(201, { ok: true }, origin);
    } catch (err) {
      console.error("[public-apply]", err);
      return fail(500, "UNAVAILABLE", "지금은 신청을 저장하지 못했어요. 잠시 뒤에 다시 보내 주세요.", origin);
    }
  },
  { public: true },
);
