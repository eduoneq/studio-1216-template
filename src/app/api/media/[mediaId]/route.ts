import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { deleteMedia, keepPendingUploadAlive, requireMedia, toMediaDTO, updateMedia } from "@/lib/media/repo";
import { hasActiveJob } from "@/lib/jobs/queue";
import { cancelJob } from "@/lib/jobs/cancel";

type Ctx = RouteContext<"/api/media/[mediaId]">;

const PatchBody = z.object({
  originalName: z.string().trim().min(1).max(255).optional(),
  position: z.number().int().min(0).max(100000).optional(),
  /** 브라우저 대기열에 있는 업로드 슬롯의 생존 신호 — pending 슬롯이 30분 제한으로 실패 처리되지 않게 한다 */
  keepAlive: z.literal(true).optional(),
});

export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  return json({ media: toMediaDTO(requireMedia(id)) });
});

export const PATCH = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  requireMedia(id);
  const { keepAlive, ...patch } = await readJson(req, PatchBody);
  if (keepAlive) keepPendingUploadAlive(id);
  const row = Object.keys(patch).length ? updateMedia(id, patch) : requireMedia(id);
  return json({ media: toMediaDTO(row) });
});

export const DELETE = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  requireMedia(id);
  // 진행 중인 처리·전사 작업 먼저 취소
  for (const type of ["media_process", "transcribe"] as const) {
    const active = hasActiveJob({ mediaId: id, type });
    if (active) await cancelJob(active.id).catch(() => undefined);
  }
  await deleteMedia(id);
  return json({ ok: true });
});
