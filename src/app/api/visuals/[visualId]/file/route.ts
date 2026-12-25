import { apiRoute, requireId } from "@/lib/server/http";
import { AppError } from "@/lib/server/errors";
import { getProject } from "@/lib/projects/repo";
import { requireVisual } from "@/lib/higgsfield/repo";
import { localFile } from "@/lib/server/storage";
import { serveFile } from "@/lib/server/serve-file";
import type { VisualKind } from "@/lib/types";

type Ctx = RouteContext<"/api/visuals/[visualId]/file">;

const FILE_LABEL: Record<VisualKind, string> = {
  cover: "커버",
  quote_card: "핵심발언-배경",
  motion: "모션",
  shortform_cover: "숏폼표지-배경",
  quote_card_story: "세로카드-배경",
  article_hero: "기사대표이미지",
  shortform_vertical: "세로숏폼",
};

/**
 * 생성 결과 파일 (이 서버에 저장된 사본) — HTTP Range 지원, ?download=1 이면 첨부 다운로드.
 * 프로젝트 커버 주소(coverUrl)도 이 경로다: /api/visuals/<id>/file
 */
const handler = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).visualId, "비주얼");
  const v = requireVisual(id);
  if (v.status !== "completed" || !v.outputPath) throw new AppError("FILE_MISSING", "아직 만든 파일이 없어요.", { status: 404 });
  const download = new URL(req.url).searchParams.get("download") === "1";
  const title =
    (getProject(v.projectId)?.title ?? "스튜디오1216")
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
      .trim()
      .slice(0, 60) || "스튜디오1216";
  const ext = v.outputPath.slice(v.outputPath.lastIndexOf(".") + 1);
  return serveFile(req, await localFile(v.outputPath), {
    contentType: v.outputMime ?? "application/octet-stream",
    downloadName: `${title}-${FILE_LABEL[v.kind]}-${v.id.slice(-6)}.${ext}`,
    inline: !download,
    cacheSeconds: 3600,
  });
});

export const GET = handler;
export const HEAD = handler;
