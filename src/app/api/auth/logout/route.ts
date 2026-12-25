import { apiRoute, json } from "@/lib/server/http";
import { SESSION_COOKIE } from "@/lib/server/auth";

export const POST = apiRoute(
  async () => {
    const res = json({ ok: true });
    res.headers.append("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    return res;
  },
  { public: true },
);
