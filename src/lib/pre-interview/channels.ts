/**
 * 사전 인터뷰 채널(인터뷰 시리즈) 목록.
 *
 * 채널의 정본은 출연 신청·채널 기능의 channels 표다(src/lib/channels/repo.ts, 설정 › 채널에서 고친다).
 * 여기서는 그 표를 링크 만들기용 모양(PreChannel)으로 바꿔 읽기만 한다.
 * 채널 이름·slug·메일은 링크를 만들 때 세션에 복사해 고정하므로, 설정에서 채널을 고쳐도 이미 보낸 링크는 그대로다.
 */
import "server-only";
import { listChannels } from "@/lib/channels/repo";
import { getGuest } from "@/lib/guests/repo";
import type { ChannelDTO, PreChannel } from "@/lib/types";

function toPreChannel(c: ChannelDTO): PreChannel {
  return { name: c.name, slug: c.slug, email: c.email };
}

/**
 * 링크 만들기에서 고를 수 있는 채널 — 첫 번째가 기본값.
 * 순서: 이 인터뷰의 출연자 정보에 정한 채널 → 설정의 기본 채널 → 나머지(설정 순서).
 */
export function listChannelsForInvite(projectId?: string): PreChannel[] {
  const all = listChannels();
  const guestChannelId = projectId ? getGuest(projectId)?.channelId ?? null : null;
  const rank = (c: ChannelDTO) => (c.id === guestChannelId ? 0 : c.isDefault ? 1 : 2);
  return all
    .map((c, i) => ({ c, i }))
    .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
    .map(({ c }) => toPreChannel(c));
}

export function findChannel(slug: string | null | undefined): PreChannel | null {
  if (!slug) return null;
  const s = slug.trim().toLowerCase();
  return listChannelsForInvite().find((c) => c.slug === s) ?? null;
}
