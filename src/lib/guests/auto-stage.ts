import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { guests } from "@/lib/db/schema";
import { logEvent } from "@/lib/server/events";
import type { GuestStage } from "@/lib/types";
import { guestStageLabel, guestStageRank } from "./stages";

/**
 * 출연자 단계 자동 전환 — 앞으로만 간다.
 *  - 지금 단계가 근거의 단계보다 앞일 때만 바꾼다. 담당자가 손으로 고른 단계(더 뒤 단계 포함)는 되돌리지 않는다
 *  - 근거 → 단계: 화상 답변(사전 인터뷰) 마치기·답변 받아쓰기 끝 → 원고·촬영 / 검수 전체 묶음 저장·승인 결과 메일 → 완료
 *  - 출연자 정보가 없는 인터뷰는 아무것도 하지 않는다. 실패해도 부른 쪽(받아쓰기·내보내기)을 막지 않는다
 * 바꿨으면 true. 활동 기록에 '자동'과 근거를 남긴다.
 */
export function advanceGuestStage(projectId: string, to: GuestStage, reason: string): boolean {
  try {
    const db = getDb();
    const guest = db.select({ id: guests.id, stage: guests.stage }).from(guests).where(eq(guests.projectId, projectId)).get();
    if (!guest || guestStageRank(guest.stage) >= guestStageRank(to)) return false;
    // 같은 순간에 손으로 바꾼 값을 덮지 않게, 읽은 단계 그대로일 때만 바꾼다
    const result = db
      .update(guests)
      .set({ stage: to, updatedAt: Date.now() })
      .where(and(eq(guests.id, guest.id), eq(guests.stage, guest.stage)))
      .run() as { changes?: number };
    if (!result?.changes) return false;
    logEvent({
      projectId,
      type: "guest.stage",
      level: "info",
      message: `출연자 단계를 '${guestStageLabel(to)}'(으)로 자동으로 바꿨어요 · ${reason}`,
      data: { from: guest.stage, to, auto: true, reason },
    });
    return true;
  } catch (err) {
    console.error("[guest-stage]", err);
    return false;
  }
}
