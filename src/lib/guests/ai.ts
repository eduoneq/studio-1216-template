import type { GuestDTO } from "@/lib/types";

/**
 * AI(리서치·질문지·정리)로 보내는 출연자 정보.
 * 연락처·이메일·동의 기록은 넣지 않는다 — 이름·인터뷰 주제·하고 싶은 이야기·공개 링크만 고른다.
 * 새 칸을 더해도 여기 적은 것만 나간다(펼침 복사 금지).
 */
export interface GuestForAi {
  name: string;
  topic: string;
  story: string;
  links: string[];
}

export function guestForAi(guest: Pick<GuestDTO, "name" | "topic" | "story" | "links">): GuestForAi {
  return {
    name: guest.name,
    topic: guest.topic,
    story: guest.story,
    links: [...guest.links],
  };
}
