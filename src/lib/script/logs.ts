import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import { getDb, getSqlite } from "@/lib/db/client";
import { deliveryLogs, type DeliveryLogRow } from "@/lib/db/schema";
import { newId } from "@/lib/server/ids";
import type { DeliveryLogDTO, DeliveryLogKind } from "@/lib/types";
import { deliveryLogMessage, maskEmailsInText } from "./shared";

/**
 * 원고 전달 기록 (delivery_logs). 인터뷰마다 순번(seq)을 매겨 같은 시각에 쌓인 기록도 순서가 섞이지 않는다.
 * 메일 주소는 저장하기 전에 가린다(h***@example.com) — 기록과 화면 어디에도 전체 주소가 남지 않는다.
 */

const DETAIL_MAX = 500;

/** 기록 하나 더하기 — 보내기 어댑터(구글 문서·메일)도 이 함수로 남긴다 */
export function appendDeliveryLog(projectId: string, kind: DeliveryLogKind, detail = ""): DeliveryLogDTO {
  const clean = maskEmailsInText(detail.replace(/\s+/g, " ").trim()).slice(0, DETAIL_MAX);
  const db = getDb();
  let row: DeliveryLogRow | undefined;
  getSqlite().transaction(() => {
    const last = db
      .select({ seq: sql<number>`coalesce(max(${deliveryLogs.seq}), 0)` })
      .from(deliveryLogs)
      .where(eq(deliveryLogs.projectId, projectId))
      .get();
    row = { id: newId("dl"), projectId, seq: Number(last?.seq ?? 0) + 1, kind, detail: clean, createdAt: Date.now() };
    db.insert(deliveryLogs).values(row).run();
  })();
  return toDeliveryLogDTO(row!);
}

export function toDeliveryLogDTO(row: DeliveryLogRow): DeliveryLogDTO {
  return { id: row.id, kind: row.kind, detail: row.detail, message: deliveryLogMessage(row.kind, row.detail), createdAt: row.createdAt };
}

/** 시간순 (먼저 쌓인 것부터) */
export function listDeliveryLogs(projectId: string, limit = 200): DeliveryLogDTO[] {
  return getDb()
    .select()
    .from(deliveryLogs)
    .where(eq(deliveryLogs.projectId, projectId))
    .orderBy(asc(deliveryLogs.seq))
    .limit(limit)
    .all()
    .map(toDeliveryLogDTO);
}
