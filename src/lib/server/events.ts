import "server-only";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { events, projects } from "@/lib/db/schema";
import { newId } from "@/lib/server/ids";
import type { EventDTO } from "@/lib/types";

export function logEvent(input: {
  projectId?: string | null;
  mediaId?: string | null;
  type: string;
  message: string;
  level?: "info" | "success" | "warning" | "error";
  data?: Record<string, unknown>;
}): void {
  try {
    getDb()
      .insert(events)
      .values({
        id: newId("ev"),
        projectId: input.projectId ?? null,
        mediaId: input.mediaId ?? null,
        type: input.type,
        message: input.message,
        level: input.level ?? "info",
        data: input.data ?? {},
        createdAt: Date.now(),
      })
      .run();
  } catch (err) {
    // 활동 기록 실패가 본 작업을 막지 않도록 한다
    console.warn("[events] failed to log", err);
  }
}

export function listRecentEvents(limit = 20, projectId?: string): EventDTO[] {
  const db = getDb();
  const rows = db
    .select({
      id: events.id,
      projectId: events.projectId,
      mediaId: events.mediaId,
      type: events.type,
      message: events.message,
      level: events.level,
      createdAt: events.createdAt,
      projectTitle: projects.title,
    })
    .from(events)
    .leftJoin(projects, eq(events.projectId, projects.id))
    .where(projectId ? eq(events.projectId, projectId) : undefined)
    .orderBy(desc(events.createdAt))
    .limit(limit)
    .all();
  return rows.map((r) => ({ ...r, projectTitle: r.projectTitle ?? null }));
}
