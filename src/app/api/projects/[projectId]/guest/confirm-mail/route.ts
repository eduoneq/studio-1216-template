import { apiRoute, json, requireId } from "@/lib/server/http";
import { requireProject } from "@/lib/projects/repo";
import { lastConfirmationMail, sendConfirmationMail } from "@/lib/guests/send-mail";

type Ctx = RouteContext<"/api/projects/[projectId]/guest/confirm-mail">;

// 응답 뒤 after() 로 대기 작업을 이어 처리하므로 다른 API 와 같은 300초로 둔다(짧으면 이어 받은 작업이 중간에 잘린다)
export const maxDuration = 300;

/** 마지막으로 보낸 출연 확정 안내 메일 { last: { sentAt, to(가린 주소) } | null } */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(id);
  return json({ last: lastConfirmationMail(id) });
});

/** 출연 확정 안내 메일 보내기 → { sent: { sentAt, to(가린 주소) } }. 메일 연결 전이면 409 MAIL_NOT_CONNECTED */
export const POST = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(id);
  return json({ sent: await sendConfirmationMail(id) });
});
