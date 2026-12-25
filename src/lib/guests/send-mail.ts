import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { events } from "@/lib/db/schema";
import { AppError } from "@/lib/server/errors";
import { getChannel } from "@/lib/channels/repo";
import { sendMessageMail } from "@/lib/mail/service";
import { getGuest } from "./repo";
import { buildConfirmationMail } from "./mail";

export const CONFIRMATION_MAIL_KIND = "guest_confirmation";

export interface ConfirmationMailRecord {
  sentAt: number;
  /** 가린 주소(a***@naver.com) */
  to: string;
}

/**
 * 출연 확정 안내 메일을 연결한 메일 계정으로 보낸다(설정 › 메일 보내기).
 * 글은 화면의 초안과 같은 buildConfirmationMail 로 서버에서 만든다. 받는 사람은 출연자 정보의 이메일.
 */
export async function sendConfirmationMail(projectId: string): Promise<ConfirmationMailRecord> {
  const guest = getGuest(projectId);
  if (!guest) throw new AppError("NOT_FOUND", "출연자 정보를 찾을 수 없어요.", { status: 404 });
  if (!guest.email.trim()) throw new AppError("GUEST_NO_EMAIL", "출연자 이메일이 없어요. 출연자 정보에 이메일을 적으면 보낼 수 있어요.", { status: 400 });
  const channel = guest.channelId ? getChannel(guest.channelId) : null;
  const draft = buildConfirmationMail(guest, channel);
  return sendMessageMail({ projectId, to: draft.to, subject: draft.subject, text: draft.body, label: "출연 확정 안내", kind: CONFIRMATION_MAIL_KIND });
}

/** 마지막으로 보낸 출연 확정 안내 메일 — 활동 기록(mail.sent)에서 읽는다 */
export function lastConfirmationMail(projectId: string): ConfirmationMailRecord | null {
  const rows = getDb()
    .select({ data: events.data, createdAt: events.createdAt })
    .from(events)
    .where(and(eq(events.projectId, projectId), eq(events.type, "mail.sent")))
    .orderBy(desc(events.createdAt))
    .limit(50)
    .all();
  for (const r of rows) {
    const d = (r.data ?? {}) as Record<string, unknown>;
    if (d.kind !== CONFIRMATION_MAIL_KIND) continue;
    return { sentAt: typeof d.sentAt === "number" ? d.sentAt : r.createdAt, to: typeof d.to === "string" ? d.to : "" };
  }
  return null;
}
