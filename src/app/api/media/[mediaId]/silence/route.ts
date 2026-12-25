import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { analyzeSilences } from "@/lib/media/silence/analyze";
import { NOISE_LEVELS, type NoiseDb } from "@/lib/media/silence/options";

type Ctx = RouteContext<"/api/media/[mediaId]/silence">;

const Body = z.object({
  noiseDb: z.number().refine((n): n is NoiseDb => (NOISE_LEVELS as readonly number[]).includes(n), { message: "민감도는 -40·-35·-30dB 중 하나예요." }),
});

/**
 * 무음 구간 분석 — 받아쓰기용 음성을 ffmpeg silencedetect(0.3초 이상)로 읽어 { durationMs, silences } 를 돌려준다.
 * 같은 민감도는 저장해 둔 결과를 다시 쓴다(media_files.silence_cache). 녹음 준비 전이면 400.
 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const body = await readJson(req, Body, { maxBytes: 4 * 1024 });
  return json(await analyzeSilences(id, body.noiseDb as NoiseDb, { signal: req.signal }));
});
