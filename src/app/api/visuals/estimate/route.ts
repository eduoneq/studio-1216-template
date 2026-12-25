import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { estimateVisual, VisualInputSchema } from "@/lib/higgsfield/service";

const Body = VisualInputSchema.extend({ projectId: z.string().trim().max(40).optional() });

/**
 * 예상 비용 (Higgsfield POST /estimate/<endpoint-id>) — 생성하지 않는다.
 * 본문은 생성 요청과 같다: { kind, model, prompt, aspectRatio, resolution, durationSec, sourceVisualId, projectId? } → { usd }
 * 모션은 원본 이미지를 Higgsfield 파일 입력으로 올려야 계산할 수 있다(업로드 URL 은 1시간 재사용).
 */
export const POST = apiRoute(async (req) => {
  const body = await readJson(req, Body);
  const projectId = body.projectId ? requireId(body.projectId, "인터뷰") : null;
  return json(await estimateVisual(projectId, body, req.signal));
});
