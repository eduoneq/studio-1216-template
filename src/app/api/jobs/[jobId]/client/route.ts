import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { toJobDTO } from "@/lib/jobs/queue";
import { failBrowserJob, reportBrowserProgress } from "@/lib/stt/service";

type Ctx = RouteContext<"/api/jobs/[jobId]/client">;

const Body = z.object({
  progress: z.number().min(0).max(1).optional(),
  stage: z.string().max(200).optional(),
  /** 실패 보고 */
  status: z.literal("failed").optional(),
  message: z.string().max(1000).optional(),
  detail: z.string().max(4000).optional(),
  code: z.string().max(40).optional(),
});

/**
 * 브라우저가 진행하는 작업(브라우저 Whisper)의 진행률·생존 신호·실패 보고.
 * 15초 안쪽 간격으로 보내야 하며, 2분 넘게 끊기면 서버가 BROWSER_ABANDONED 로 실패 처리한다.
 * 작업이 이미 취소·종료됐으면 409 → 브라우저는 실행을 멈춘다.
 * (POST 도 같은 동작 — 탭을 닫을 때 navigator.sendBeacon 으로 실패를 알린다)
 */
const handler = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).jobId, "작업");
  const body = await readJson(req, Body);
  if (body.status === "failed") {
    const job = await failBrowserJob(id, { message: body.message ?? "", detail: body.detail ?? null, code: body.code ?? null });
    return json({ job: toJobDTO(job) });
  }
  return json({ job: toJobDTO(reportBrowserProgress(id, { progress: body.progress, stage: body.stage })) });
});

export const PATCH = handler;
export const POST = handler;
