import { z } from "zod";
import { apiRoute, errorResponse, json, readJson } from "@/lib/server/http";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SEC,
  checkPassword,
  clearLoginAttempts,
  createSessionValue,
  isAuthEnabled,
  loginClientKey,
  registerLoginAttempt,
} from "@/lib/server/auth";

const Body = z.object({ password: z.string().min(1).max(500) });

/** 공개 라우트 — 로그인 전에 받는 본문은 아주 작게 제한한다 (SEC-4) */
const LOGIN_BODY_MAX_BYTES = 4 * 1024;

export const POST = apiRoute(
  async (req) => {
    if (!isAuthEnabled()) return json({ ok: true, authEnabled: false });
    // 클라이언트 키: TRUSTED_PROXY_HOPS 만큼만 X-Forwarded-For 를 믿는다 (SEC-3 — 헤더 위조로 제한을 피하지 못하게)
    const key = loginClientKey(req.headers);
    const gate = registerLoginAttempt(key);
    if (!gate.allowed) {
      const minutes = Math.max(1, Math.ceil(gate.retryAfterSec / 60));
      const res = errorResponse(
        429,
        "TOO_MANY_ATTEMPTS",
        gate.scope === "global"
          ? `로그인 실패가 너무 많아 잠시 로그인을 막았어요. ${minutes}분 뒤 다시 시도해 주세요.`
          : `로그인 시도가 너무 많아요. ${minutes}분 뒤 다시 시도해 주세요.`,
      );
      res.headers.set("Retry-After", String(gate.retryAfterSec));
      return res;
    }
    const { password } = await readJson(req, Body, { maxBytes: LOGIN_BODY_MAX_BYTES });
    if (!checkPassword(password)) return errorResponse(401, "BAD_PASSWORD", "비밀번호가 맞지 않아요.");
    clearLoginAttempts(key);
    const secure = new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
    const res = json({ ok: true, authEnabled: true });
    res.headers.append(
      "Set-Cookie",
      `${SESSION_COOKIE}=${encodeURIComponent(createSessionValue())}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SEC}${secure ? "; Secure" : ""}`,
    );
    return res;
  },
  { public: true },
);
