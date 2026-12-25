import { apiRoute, json } from "@/lib/server/http";
import { listChannels } from "@/lib/channels/repo";

/** 공개 신청 화면이 채널 이름을 보여 줄 때 쓴다 — 이름과 주소용 이름만 */
export const GET = apiRoute(
  async () => {
    const channels = listChannels();
    return json(
      { channels: channels.map((c) => ({ slug: c.slug, name: c.name, isDefault: c.isDefault })) },
      { headers: { "Cache-Control": "no-store" } },
    );
  },
  { public: true },
);
