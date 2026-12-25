import "server-only";
import { getGuest } from "@/lib/guests/repo";
import { inviteState, listQuestions } from "@/lib/interview/repo";
import { sendMessageMail } from "@/lib/mail/service";
import { AppError } from "@/lib/server/errors";
import { channelOf, currentInvite, getPreSession, sheetRun, updatePreLink } from "./repo";
import { buildInviteMail, inviteUrl, isEmail } from "./shared";

/**
 * 안내 메일 실제로 보내기 — 링크 카드의 '안내 메일 초안'(buildInviteMail)을 설정 › 메일 보내기의 연결로 보낸다.
 * 보내면 진행 단계 '출연자에게 보내기'가 켜지고(sharedAt), 원고 받을 이메일이 비어 있으면 받는 주소로 채운다.
 */
export async function sendInviteMail(projectId: string, input: { to: string; origin: string }): Promise<{ to: string; sentAt: number }> {
  const session = getPreSession(projectId);
  const invite = session ? currentInvite(session.id) : undefined;
  if (!session || !invite) throw new AppError("NO_LINK", "아직 링크가 없어요. 링크를 먼저 만들어 주세요.", { status: 400 });
  if (inviteState(invite) !== "open") throw new AppError("LINK_EXPIRED", "링크를 쓸 수 있는 기간이 지났어요. 링크를 다시 만든 뒤 보내 주세요.", { status: 409 });
  const channel = channelOf(session);
  if (!channel) throw new AppError("VALIDATION", "채널을 정한 뒤 보낼 수 있어요.", { status: 400 });
  const to = input.to.trim();
  if (!isEmail(to)) throw new AppError("MAIL_BAD_ADDRESS", "받는 사람 이메일 주소를 확인해 주세요.", { status: 400 });

  const name = invite.respondentName?.trim() || sheetRun(session.id)?.name?.trim() || getGuest(projectId)?.name.trim() || "";
  const mail = buildInviteMail({
    channel,
    respondentName: name,
    url: inviteUrl(input.origin, invite.token, channel.slug),
    questionCount: listQuestions(session.id).length,
  });
  const sent = await sendMessageMail({ projectId, to, subject: mail.subject, text: mail.body, label: "사전 인터뷰 안내", kind: "pre_interview_invite" });
  updatePreLink(projectId, { shared: true, ...(invite.respondentEmail ? {} : { respondentEmail: to }) });
  return { to, sentAt: sent.sentAt };
}
