import { apiRoute, json } from "@/lib/server/http";
import { listConfirmedGuests } from "@/lib/guests/repo";

/** 출연 확정 목록 */
export const GET = apiRoute(async () => json({ guests: listConfirmedGuests() }));
