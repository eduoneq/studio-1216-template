import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { requireMedia } from "@/lib/media/repo";
import { CUT_MODES, CUT_OUTPUTS, NOISE_LEVELS, type CutRequestBody, type NoiseDb } from "@/lib/media/silence/options";
import { createCut, getCutInfo } from "@/lib/media/silence/service";

type Ctx = RouteContext<"/api/media/[mediaId]/cut">;

const Body = z.object({
  noiseDb: z.number().refine((n): n is NoiseDb => (NOISE_LEVELS as readonly number[]).includes(n), { message: "민감도는 -40·-35·-30dB 중 하나예요." }),
  minSilenceMs: z.number().int().min(200).max(10_000),
  paddingMs: z.number().int().min(0).max(1_000),
  outputs: z.array(z.enum(CUT_OUTPUTS as [string, ...string[]])).min(1).max(CUT_OUTPUTS.length),
  mode: z.enum(CUT_MODES as [string, ...string[]]).optional(),
  editVersion: z.number().int().min(0).optional(),
});

/** 최근 무음 빼기 작업(음성·영상)과 서버 처리 한도 — 화면의 진행 표시·막힌 사유 */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  requireMedia(id);
  return json(await getCutInfo(id));
});

/**
 * 무음 빼고 만들기 · 촬영본 편집 컷 반영 (mode: silence|lines|both, 줄 삭제가 들어가면 컷 승인 뒤에만) —
 * 컷 목록(XML·EDL)·컷 리스트(CSV)·자막(SRT·VTT·원본 시간 SRT)은 바로 만들어 '내보낸 파일'에 남기고,
 * 음성(M4A)·영상(MP4)은 작업(media_cut)으로 만든다. 201 { exports, job, plan }
 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const body = await readJson(req, Body, { maxBytes: 4 * 1024 });
  return json(await createCut(id, body as CutRequestBody), { status: 201 });
});
