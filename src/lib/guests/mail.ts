import type { ChannelDTO, GuestDTO } from "@/lib/types";

export interface MailDraft {
  to: string;
  subject: string;
  body: string;
}

const FALLBACK_SENDER = "스튜디오1216";

/**
 * 출연 확정 안내 메일 초안 — 채널 이름이 제목·본문에 들어가고, 다음 단계(사전 인터뷰 링크를 보내드림)를 알린다.
 * 실제 보내기는 메일 기능과 합칠 때 잇는다. 여기서는 글만 만든다.
 */
export function buildConfirmationMail(guest: Pick<GuestDTO, "name" | "topic" | "email">, channel: Pick<ChannelDTO, "name" | "email"> | null): MailDraft {
  const sender = channel?.name?.trim() || FALLBACK_SENDER;
  const name = guest.name.trim() || "출연자";
  const topic = guest.topic.trim();
  const lines = [
    `${name}님, 안녕하세요. ${sender} 인터뷰 팀이에요.`,
    "",
    `보내 주신 출연 신청을 잘 읽었어요. ${sender} 인터뷰에 모시기로 해서 출연 확정 소식을 전해 드려요.`,
  ];
  if (topic) lines.push("", `인터뷰 주제: ${topic}`);
  lines.push(
    "",
    "다음 단계로, 촬영 전에 이야기를 먼저 들려주실 사전 인터뷰 링크를 이 메일 주소로 보내드릴게요. 링크를 열면 휴대폰에서 질문에 하나씩 편하게 답하실 수 있어요.",
    "",
    channel?.email?.trim() ? `궁금한 점이 있으면 편하게 물어봐 주세요. 문의: ${channel.email.trim()}` : "궁금한 점이 있으면 이 메일에 답장으로 편하게 물어봐 주세요.",
    "",
    "고맙습니다.",
    `${sender} 드림`,
  );
  return {
    to: guest.email.trim(),
    subject: `[${sender}] 출연 확정 안내드립니다`,
    body: lines.join("\n"),
  };
}

/** 문구 복사용 — 제목과 본문을 한 덩어리로 */
export function mailToClipboardText(draft: MailDraft): string {
  return `제목: ${draft.subject}\n\n${draft.body}`;
}
