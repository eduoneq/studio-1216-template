import type { JobRow } from "@/lib/db/schema";
import type { JobType } from "@/lib/types";

export interface JobContext {
  job: JobRow;
  /** 취소 시 abort 된다. 오래 걸리는 작업(ffmpeg, HTTP)은 반드시 전달할 것. */
  signal: AbortSignal;
  /** 진행률(0..1)과 사용자 표시 단계. DB 쓰기는 내부에서 조절된다. */
  progress(value: number, stage?: string | null): void;
  /** 외부 작업 ID 저장 (예: Higgsfield request_id) — 재시작 후 재개용 */
  setExternalId(id: string): void;
}

export interface JobHandler {
  type: JobType;
  /** 동시에 처리할 최대 개수 */
  concurrency: number;
  /** 새 작업의 기본 최대 시도 횟수 */
  defaultMaxAttempts: number;
  /**
   * 서버리스 배수(drainForBudget)에서 이 작업을 새로 집으려면 남아 있어야 하는 예산(ms).
   * 오래 걸리는 작업(웹 검색 리서치)이 배수 끝 무렵에 시작돼 함수 시간 한도(300초)에 잘리지 않게 한다.
   * 배수 예산이 이 값보다 작으면 배수 시작 때만 집는다.
   */
  minBudgetMs?: number;
  run(ctx: JobContext): Promise<Record<string, unknown> | void>;
  /** 최종 실패(재시도 없음) 시 — 대상 레코드에 실패 사유를 남긴다 */
  onFail?(job: JobRow, error: { code: string; message: string; detail: string | null }): Promise<void> | void;
  /** 취소 시 */
  onCancel?(job: JobRow): Promise<void> | void;
}
