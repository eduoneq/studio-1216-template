import { z } from "zod";
import { apiRoute, errorResponse, json, readJson } from "@/lib/server/http";
import { deliverScriptViaGoogle, deliveryPartial, googleDeliveryCapabilities } from "@/lib/google/delivery";
import { AppError } from "@/lib/server/errors";

/**
 * 시험 전용 — STUDIO_ENABLE_TEST_ROUTES=1 일 때만. E2E 가 원고 화면 없이 구글 전달(문서·공유·PDF·임시보관함·보내기)을 부른다.
 * 실제 원고 화면은 src/lib/script/bridges.ts 가 deliverScriptViaGoogle 을 부른다.
 */
const Body = z.object({
  title: z.string().min(1).max(200),
  html: z.string().min(1).max(200_000),
  shareTo: z.array(z.string()).max(20),
  mail: z
    .object({
      to: z.array(z.string()).min(1).max(20),
      subject: z.string().min(1).max(300),
      text: z.string().max(20_000),
      attachPdf: z.boolean(),
      mode: z.enum(["draft", "send"]),
      fromName: z.string().max(80).optional(),
    })
    .nullable(),
});

export const GET = apiRoute(async () => {
  if (process.env.STUDIO_ENABLE_TEST_ROUTES !== "1") return errorResponse(404, "NOT_FOUND", "Not found");
  return json({ capabilities: googleDeliveryCapabilities() });
});

export const POST = apiRoute(async (req) => {
  if (process.env.STUDIO_ENABLE_TEST_ROUTES !== "1") return errorResponse(404, "NOT_FOUND", "Not found");
  const body = await readJson(req, Body);
  try {
    const r = await deliverScriptViaGoogle(body);
    return json({ ...r, pdfBytes: r.pdfBytes ? r.pdfBytes.length : null });
  } catch (err) {
    const partial = deliveryPartial(err);
    if (err instanceof AppError) {
      return errorResponse(err.status, err.code, err.message, err.detail, partial ? { partial: { ...partial, pdfBytes: partial.pdfBytes ? partial.pdfBytes.length : null } } : undefined);
    }
    throw err;
  }
});
