import "server-only";
import { getChannel, listChannels } from "@/lib/channels/repo";
import { getGuest } from "@/lib/guests/repo";
import type { VisualChannelOption } from "./api-types";
import { matchChannel, styleForChannel, type ChannelStyle } from "./channel-style";

/**
 * 비주얼의 채널 — channels 표(src/lib/channels/repo.ts)가 정본.
 * 이름은 표에서 읽고, 소품·채널 사진은 slug 로 channel-style.ts 의 레시피를 맞춘다.
 */

export function listVisualChannels(): VisualChannelOption[] {
  return listChannels().map((c) => ({ id: c.id, slug: c.slug, name: c.name, moodLabel: styleForChannel(c)?.moodLabel ?? null }));
}

export interface ResolvedChannel {
  slug: string;
  name: string;
  /** 레시피가 있는 채널만 */
  style: ChannelStyle | null;
}

/** slug·이름(띄어쓰기·영문 별칭 포함)으로 표의 채널을 찾는다. 표에 없으면 null */
export function findVisualChannel(slugOrName: string | null | undefined): ResolvedChannel | null {
  const row = matchChannel(listChannels(), slugOrName);
  return row ? { slug: row.slug, name: row.name, style: styleForChannel(row) } : null;
}

/** 이 인터뷰 출연자의 채널 slug (출연 확정 때 고른 채널, 없으면 null) */
export function defaultVisualChannel(projectId: string): string | null {
  const channelId = getGuest(projectId)?.channelId;
  return channelId ? (getChannel(channelId)?.slug ?? null) : null;
}
