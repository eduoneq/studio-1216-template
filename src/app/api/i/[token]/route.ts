import { apiRoute, json } from "@/lib/server/http";
import { AppError } from "@/lib/server/errors";
import { publicSession } from "@/lib/interview/public";

type Ctx = RouteContext<"/api/i/[token]">;

export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const token = (await ctx.params).token;
  const session = publicSession(token);
  if (!session) throw new AppError("NOT_FOUND", "초대 링크가 올바르지 않아요.", { status: 404 });
  return json(session);
}, { public: true });
