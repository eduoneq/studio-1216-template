import { apiRoute, json, requireId } from "@/lib/server/http";
import { AppError } from "@/lib/server/errors";
import { suggestVisual, VISUAL_KINDS, type SuggestOptions } from "@/lib/higgsfield/service";
import type { VisualKind } from "@/lib/types";

type Ctx = RouteContext<"/api/projects/[projectId]/visuals/suggest">;

const SOURCE_KINDS = ["quote", "shortform", "article", "pre_quote", "script_quote", "manual"] as const;

/**
 * 추천 프롬프트 ?kind=…&quoteId=&sourceKind=&sourceId=&title=&reason=&subtitle=&channel=&aspectRatio=&sourceVisualId=
 * 프로젝트 정보·정리(주제·핵심 발언)·출처 문구(숏폼 제목·기사 제목)·채널로 영어 프롬프트를 만든다(한국어 원문은 넣지 않는다).
 */
export const GET = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const sp = new URL(req.url).searchParams;
  const kind = sp.get("kind") ?? "cover";
  if (!(VISUAL_KINDS as readonly string[]).includes(kind)) throw new AppError("BAD_KIND", "비주얼 종류가 올바르지 않아요.", { status: 400, detail: `kind 는 ${VISUAL_KINDS.join(", ")} 중 하나` });
  const text = (name: string, max: number) => sp.get(name)?.slice(0, max) || null;
  const sourceKind = sp.get("sourceKind");
  const opts: SuggestOptions = {
    quoteId: text("quoteId", 120),
    sourceKind: (SOURCE_KINDS as readonly string[]).includes(sourceKind ?? "") ? (sourceKind as SuggestOptions["sourceKind"]) : null,
    sourceId: text("sourceId", 120),
    title: text("title", 200),
    reason: text("reason", 600),
    subtitle: text("subtitle", 600),
    channel: text("channel", 60),
    aspectRatio: text("aspectRatio", 12),
    sourceVisualId: text("sourceVisualId", 40),
  };
  return json(suggestVisual(projectId, kind as VisualKind, opts));
});
