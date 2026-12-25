import { z } from "zod";
import { apiRoute, json, readJson } from "@/lib/server/http";
import { getBaselines, setBaselines } from "@/lib/guests/repo";
import { METRIC_BASELINE_DEFAULTS } from "@/lib/guests/metrics";

const Minutes = z.number().int().min(1).max(100_000);
const Body = z.object({ research: Minutes.optional(), pre_interview: Minutes.optional() });

/** 성과 기록 기준(도입 전, 분) */
export const GET = apiRoute(async () => json({ baselines: getBaselines(), defaults: METRIC_BASELINE_DEFAULTS }));

export const PUT = apiRoute(async (req) => {
  const body = await readJson(req, Body);
  return json({ baselines: setBaselines(body), defaults: METRIC_BASELINE_DEFAULTS });
});
