import { z } from "zod";
import { apiRoute, json, requireId } from "@/lib/server/http";
import { AppError } from "@/lib/server/errors";
import { toJobDTO } from "@/lib/jobs/queue";
import { requireMedia, toMediaDTO } from "@/lib/media/repo";
import { startTranscription } from "@/lib/stt/service";

type Ctx = RouteContext<"/api/media/[mediaId]/transcribe">;

const Body = z.object({
  provider: z.enum(["openai", "browser", "demo"]).optional(),
  language: z.string().max(10).optional(),
  /** 브라우저 Whisper 모델 (예: onnx-community/whisper-base) */
  model: z.string().max(150).optional(),
});

/**
 * 전사 시작 (S12-F02). 서버 제공자는 대기열에 넣고, 브라우저 제공자는 processing 작업을 만들어 돌려준다.
 * 이미 진행 중이면 409.
 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const raw = await req.text();
  let parsed: unknown = {};
  if (raw.trim()) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new AppError("BAD_JSON", "보낸 내용을 읽지 못했어요.", { status: 400, detail: "JSON 본문 해석 실패" });
    }
  }
  const body = Body.parse(parsed);
  // 서버 작업은 작업 실행기가 다음 주기(0.75초 이내)에 집어간다.
  // (여기서 tick() 을 직접 부르면 라우트 번들의 모듈 사본으로 실행돼 AppError instanceof 판별이 어긋난다)
  const job = await startTranscription(id, body);
  return json({ job: toJobDTO(job), media: toMediaDTO(requireMedia(id)) }, { status: 201 });
});
