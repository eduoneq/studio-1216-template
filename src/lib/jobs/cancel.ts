import "server-only";
import { getJob, markJobCanceled, requireJob } from "./queue";
import { abortRunningJob } from "./worker";
import { AppError } from "@/lib/server/errors";
import type { JobRow } from "@/lib/db/schema";

/** 대기 중이면 즉시 취소, 실행 중이면 abort 신호 → 처리기가 정리 후 canceled 로 끝난다 */
export async function cancelJob(id: string): Promise<JobRow> {
  const job = requireJob(id);
  if (job.status !== "queued" && job.status !== "processing") {
    throw new AppError("JOB_NOT_ACTIVE", "이미 끝난 작업은 취소할 수 없어요.", { status: 409 });
  }
  const aborted = job.status === "processing" ? abortRunningJob(id) : false;
  if (!aborted) {
    markJobCanceled(id);
    const { jobHandlers } = await import("./handlers");
    const handler = jobHandlers.find((h) => h.type === job.type);
    await handler?.onCancel?.(getJob(id) ?? job);
  }
  return getJob(id) ?? job;
}
