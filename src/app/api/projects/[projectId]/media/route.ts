import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { createMediaSlot, listMedia, toMediaDTO } from "@/lib/media/repo";
import { validateUpload } from "@/lib/media/formats";
import { MAX_LIVE_MARKERS, sanitizeLiveMarkers } from "@/lib/media/live-markers";
import { getConfig } from "@/lib/server/config";
import { blobEnabled, mediaDir, sanitizeExt, SERVERLESS_BODY_LIMIT } from "@/lib/server/storage";

type Ctx = RouteContext<"/api/projects/[projectId]/media">;

const CreateBody = z.object({
  name: z.string().min(1).max(1000),
  size: z.number().int().nonnegative(),
  type: z.string().max(200).optional().default(""),
  /** live: 녹음 탭의 '바로 녹음' */
  source: z.enum(["upload", "live"]).optional().default("upload"),
  /** 바로 녹음 중 표시한 질문(녹음 시작부터 ms) */
  markers: z
    .array(z.object({ atMs: z.number().nonnegative(), text: z.string().max(2000) }))
    .max(MAX_LIVE_MARKERS)
    .optional(),
});

export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(projectId);
  return json({ media: listMedia(projectId).map(toMediaDTO) });
});

/**
 * 업로드 슬롯 생성 (S12-F01).
 * 형식·크기 검증에 실패해도 레코드를 남겨 목록에 "실패 + 사유"가 보이게 한다.
 * 성공 시 클라이언트는 uploadUrl 로 원본 바이트를 PUT 한다.
 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(projectId);
  const body = await readJson(req, CreateBody);
  let failure: { code: string; message: string; detail?: string | null } | null = validateUpload({ name: body.name, size: body.size, type: body.type }, getConfig().maxUploadBytes);
  if (!failure && process.env.VERCEL && !blobEnabled() && body.size > SERVERLESS_BODY_LIMIT) {
    failure = {
      code: "NEEDS_BLOB",
      message: "연결 필요: 4.5MB 를 넘는 녹음은 큰 파일 저장소를 연결해야 올릴 수 있어요.",
      detail: "Vercel 에서는 4.5MB 를 넘는 본문을 함수로 직접 받을 수 없음 · 관리자: Vercel Blob 토큰(BLOB_READ_WRITE_TOKEN) 설정",
    };
  }
  const row = createMediaSlot({
    projectId,
    originalName: body.name,
    sizeBytes: body.size,
    mimeType: body.type,
    failure,
    source: body.source,
    liveMarkers: body.source === "live" ? sanitizeLiveMarkers(body.markers ?? []) : null,
  });
  touchProject(projectId);
  const useBlob = !failure && blobEnabled();
  const relative = `${mediaDir(projectId, row.id)}/original.${sanitizeExt(row.ext)}`;
  return json(
    {
      media: toMediaDTO(row),
      uploadUrl: failure || useBlob ? null : `/api/media/${row.id}/upload`,
      uploadMode: failure ? null : useBlob ? "blob" : "put",
      blobPath: useBlob ? `studio/${relative}` : null,
    },
    { status: 201 },
  );
});
