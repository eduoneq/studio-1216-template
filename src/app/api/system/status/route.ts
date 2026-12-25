import { apiRoute, json } from "@/lib/server/http";
import { getSystemStatus } from "@/lib/server/system";

export const GET = apiRoute(async () => json({ status: await getSystemStatus() }));
