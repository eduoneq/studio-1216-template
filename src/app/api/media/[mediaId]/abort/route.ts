import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { markMediaFailed, requireMedia, toMediaDTO } from "@/lib/media/repo";

type Ctx = RouteContext<"/api/media/[mediaId]/abort">;

const Body = z.object({
  reason: z.enum(["canceled", "network", "client_error"]).default("network"),
  message: z.string().max(500).optional(),
});

/**
 * 브라우저가 업로드를 끝내지 못했을 때(취소·네트워크 오류) 실패 사유를 기록한다.
 * 서버가 스트림을 받지 못한 경우에도 목록에 "실패 + 사유"가 남도록 하기 위함 (S12-F01).
 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const m = requireMedia(id);
  const body = await readJson(req, Body);
  if (m.status !== "pending" && m.status !== "uploading") return json({ media: toMediaDTO(m) });
  const failure =
    body.reason === "canceled"
      ? { code: "UPLOAD_CANCELED", message: "올리기를 취소했어요." }
      : body.reason === "network"
        ? { code: "UPLOAD_INTERRUPTED", message: "네트워크가 끊겨 올리기가 멈췄어요. 연결을 확인한 뒤 다시 올려 주세요." }
        : { code: "UPLOAD_FAILED", message: body.message?.slice(0, 300) || "녹음을 올리지 못했어요." };
  return json({ media: toMediaDTO(markMediaFailed(id, failure)) });
});
