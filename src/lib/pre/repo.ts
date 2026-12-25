import "server-only";
import { desc, eq, isNotNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { guests, preInterviewRequests, type PreInterviewRequestRow } from "@/lib/db/schema";
import { AppError } from "@/lib/server/errors";
import { newId } from "@/lib/server/ids";
import { getChannel } from "@/lib/channels/repo";
import { cleanApplication, type ApplicationInput } from "./validate";
import type { PreRequestDTO, PreRequestSource, PreRequestStatus } from "@/lib/types";

/** 예전 이름 — 신청 화면·시험이 쓰던 입력 형태(이메일·링크·채널은 선택) */
export type PreInterviewInput = ApplicationInput;

export function toPreRequestDTO(row: PreInterviewRequestRow): PreRequestDTO {
  return {
    id: row.id,
    name: row.name,
    contact: row.contact,
    email: row.email,
    organization: row.organization,
    role: row.role,
    topic: row.topic,
    story: row.story,
    scheduleNote: row.scheduleNote,
    links: row.links ?? [],
    channelId: row.channelId,
    source: row.source,
    status: row.status,
    consentPersonalAt: row.consentPersonalAt,
    consentVoiceAt: row.consentVoiceAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** 신청 하나를 저장한다. 동의 2개가 없으면 저장하지 않는다(검증은 validate.ts) */
export function createPreInterviewRequest(input: PreInterviewInput, source: PreRequestSource = "form"): PreInterviewRequestRow {
  const row = cleanApplication(input);
  // 없는 채널 id 는 비운다(확정할 때 다시 고른다)
  const channelId = row.channelId && getChannel(row.channelId) ? row.channelId : null;
  const now = Date.now();
  const created: PreInterviewRequestRow = {
    id: newId("pre"),
    name: row.name,
    contact: row.contact,
    organization: row.organization,
    role: row.role,
    topic: row.topic,
    story: row.story,
    scheduleNote: row.scheduleNote,
    consentPersonalAt: now,
    consentVoiceAt: now,
    status: "received",
    email: row.email,
    links: row.links,
    channelId,
    source,
    createdAt: now,
    updatedAt: now,
  };
  getDb().insert(preInterviewRequests).values(created).run();
  return created;
}

export function getPreInterviewRequest(id: string): PreInterviewRequestRow | undefined {
  return getDb().select().from(preInterviewRequests).where(eq(preInterviewRequests.id, id)).get();
}

export function requirePreInterviewRequest(id: string): PreInterviewRequestRow {
  const row = getPreInterviewRequest(id);
  if (!row) throw new AppError("NOT_FOUND", "신청을 찾을 수 없어요.", { status: 404 });
  return row;
}

/**
 * 신청 목록(최근 것 먼저).
 * 출연 확정했지만 그 프로젝트가 지워져 출연자 정보가 없는 신청은 '확인함'으로 돌려 보인다 — 다시 확정할 수 있게.
 */
export function listPreInterviewRequests(): PreInterviewRequestRow[] {
  const rows = getDb().select().from(preInterviewRequests).orderBy(desc(preInterviewRequests.createdAt)).all();
  const linked = new Set(
    getDb()
      .select({ requestId: guests.requestId })
      .from(guests)
      .where(isNotNull(guests.requestId))
      .all()
      .map((r) => r.requestId),
  );
  return rows.map((r) => (r.status === "confirmed" && !linked.has(r.id) ? { ...r, status: "reviewed" as const } : r));
}

/** 담당자가 바꿀 수 있는 상태: 새 신청 · 확인함 · 보류(되돌리기 가능). 출연 확정은 confirm 으로만 */
export type ManualPreStatus = Exclude<PreRequestStatus, "confirmed">;

export function setPreInterviewStatus(id: string, status: ManualPreStatus): PreInterviewRequestRow {
  const current = requirePreInterviewRequest(id);
  if (current.status === "confirmed") {
    const linked = getDb().select({ id: guests.id }).from(guests).where(eq(guests.requestId, id)).get();
    if (linked) throw new AppError("ALREADY_CONFIRMED", "이미 출연 확정한 신청이에요. 출연자 정보는 그 인터뷰에서 고칠 수 있어요.", { status: 409 });
  }
  const updatedAt = Date.now();
  getDb().update(preInterviewRequests).set({ status, updatedAt }).where(eq(preInterviewRequests.id, id)).run();
  return { ...current, status, updatedAt };
}
