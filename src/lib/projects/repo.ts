import "server-only";
import { desc, eq, or, sql, type AnyColumn } from "drizzle-orm";
import { getDb, getSqlite } from "@/lib/db/client";
import { projects, type ProjectRow } from "@/lib/db/schema";
import { brandCoverUrl, canonicalCoverKey, defaultCoverKey, isBrandCoverKey } from "@/lib/brand";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { newId } from "@/lib/server/ids";
import { removeDataPath } from "@/lib/server/storage";
import { particle } from "@/lib/format";
import type { ProjectDTO, ProjectStats } from "@/lib/types";

export interface ProjectInput {
  title: string;
  description?: string;
  interviewee?: string;
  interviewer?: string;
  interviewDate?: string | null;
  tags?: string[];
  glossary?: string;
  coverPreset?: string | null;
}

function statsFor(projectId: string): ProjectStats {
  const sqlite = getSqlite();
  const media = sqlite
    .prepare(
      `SELECT COUNT(*) AS n,
              SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
              SUM(CASE WHEN status IN ('pending','uploading','processing') THEN 1 ELSE 0 END) AS processing,
              COALESCE(SUM(duration_ms), 0) AS dur
         FROM media_files WHERE project_id = ?`,
    )
    .get(projectId) as { n: number; failed: number | null; processing: number | null; dur: number };
  const transcribed = sqlite.prepare(`SELECT COUNT(*) AS n FROM transcripts WHERE project_id = ?`).get(projectId) as { n: number };
  const draft = sqlite.prepare(`SELECT status, review FROM ai_drafts WHERE project_id = ?`).get(projectId) as { status: string; review: string } | undefined;
  const qa = sqlite
    .prepare(
      `SELECT COUNT(*) AS n,
              COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
              COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed
         FROM qa_entries WHERE project_id = ?`,
    )
    .get(projectId) as { n: number; completed: number; failed: number };
  // 녹음별 최신 받아쓰기 작업 — media/repo.ts transcriptionStateFor() 와 같은 규칙
  // failed: 최신 작업이 실패했고 그 뒤에 저장된 전사본이 없는 녹음 · active: 최신 작업이 기다리는 중·받아쓰는 중인 녹음
  const stt = sqlite
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN j.status = 'failed' AND (t.id IS NULL OR j.created_at > t.updated_at) THEN 1 ELSE 0 END), 0) AS failed,
              COALESCE(SUM(CASE WHEN j.status IN ('queued','processing') THEN 1 ELSE 0 END), 0) AS active
         FROM media_files m
         JOIN jobs j ON j.id = (
              SELECT j2.id FROM jobs j2
               WHERE j2.media_id = m.id AND j2.type = 'transcribe'
               ORDER BY j2.created_at DESC LIMIT 1)
         LEFT JOIN transcripts t ON t.media_id = m.id
        WHERE m.project_id = ?`,
    )
    .get(projectId) as { failed: number; active: number };
  const ex =sqlite.prepare(`SELECT COUNT(*) AS n FROM exports WHERE project_id = ?`).get(projectId) as { n: number };
  let draftStatus: ProjectStats["draftStatus"] = "none";
  if (draft) {
    if (draft.status === "ready") {
      try {
        const review = JSON.parse(draft.review) as Record<string, { reviewed: boolean }>;
        draftStatus = Object.values(review).every((r) => r.reviewed) ? "reviewed" : "ready";
      } catch {
        draftStatus = "ready";
      }
    } else draftStatus = draft.status as ProjectStats["draftStatus"];
  }
  return {
    mediaCount: media.n,
    failedMediaCount: media.failed ?? 0,
    processingCount: media.processing ?? 0,
    transcribingCount: Number(stt.active ?? 0),
    transcribedCount: transcribed.n,
    totalDurationMs: media.dur,
    failedTranscriptionCount: Number(stt.failed ?? 0),
    draftStatus,
    qaCount: qa.n,
    qaCompletedCount: qa.completed,
    qaFailedCount: qa.failed,
    exportCount: ex.n,
  };
}

export function coverUrlFor(row: Pick<ProjectRow, "id" | "coverVisualId" | "coverPreset">): string {
  if (row.coverVisualId) return `/api/visuals/${row.coverVisualId}/file`;
  if (row.coverPreset && isBrandCoverKey(row.coverPreset)) return brandCoverUrl(row.coverPreset);
  return brandCoverUrl(defaultCoverKey(row.id));
}

export function toProjectDTO(row: ProjectRow): ProjectDTO {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    interviewee: row.interviewee,
    interviewer: row.interviewer,
    interviewDate: row.interviewDate,
    tags: row.tags,
    glossary: row.glossary,
    coverVisualId: row.coverVisualId,
    coverPreset: row.coverPreset,
    coverUrl: coverUrlFor(row),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    stats: statsFor(row.id),
  };
}

/**
 * LIKE 검색 패턴 — 사용자가 입력한 %·_·\ 를 글자 그대로 찾도록 \ 로 이스케이프한다 (correctness-5).
 * SQLite LIKE 에는 기본 이스케이프 문자가 없으므로 반드시 likeEscaped() 의 ESCAPE '\' 와 함께 쓴다.
 */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

function likeEscaped(col: AnyColumn, pattern: string) {
  return sql`${col} LIKE ${pattern} ESCAPE '\\'`;
}

export function listProjects(opts: { q?: string; limit?: number } = {}): ProjectRow[] {
  const q = opts.q?.trim();
  const pattern = q ? likePattern(q) : null;
  return getDb()
    .select()
    .from(projects)
    .where(pattern ? or(likeEscaped(projects.title, pattern), likeEscaped(projects.interviewee, pattern), likeEscaped(projects.description, pattern)) : undefined)
    .orderBy(desc(projects.updatedAt))
    .limit(opts.limit ?? 200)
    .all();
}

export function getProject(id: string): ProjectRow | undefined {
  return getDb().select().from(projects).where(eq(projects.id, id)).get();
}

export function requireProject(id: string): ProjectRow {
  const p = getProject(id);
  if (!p) throw new AppError("NOT_FOUND", "인터뷰를 찾을 수 없어요.", { status: 404 });
  return p;
}

function normalizeTags(tags: string[] | undefined): string[] {
  return [...new Set((tags ?? []).map((t) => t.trim()).filter(Boolean))].slice(0, 20).map((t) => t.slice(0, 30));
}

export function createProject(input: ProjectInput): ProjectRow {
  const now = Date.now();
  const row: ProjectRow = {
    id: newId("pj"),
    title: input.title.trim().slice(0, 120),
    description: (input.description ?? "").trim().slice(0, 2000),
    interviewee: (input.interviewee ?? "").trim().slice(0, 120),
    interviewer: (input.interviewer ?? "").trim().slice(0, 120),
    interviewDate: input.interviewDate || null,
    tags: normalizeTags(input.tags),
    glossary: (input.glossary ?? "").trim().slice(0, 2000),
    coverVisualId: null,
    coverPreset: isBrandCoverKey(input.coverPreset) ? canonicalCoverKey(input.coverPreset) : null,
    createdAt: now,
    updatedAt: now,
  };
  getDb().insert(projects).values(row).run();
  logEvent({ projectId: row.id, type: "project.created", level: "success", message: `인터뷰 '${row.title}'${particle(row.title, "을", "를")} 만들었어요.` });
  return row;
}

export function updateProject(id: string, patch: Partial<ProjectInput> & { coverVisualId?: string | null }): ProjectRow {
  const cur = requireProject(id);
  const next: Partial<ProjectRow> = { updatedAt: Date.now() };
  if (patch.title !== undefined) next.title = patch.title.trim().slice(0, 120) || cur.title;
  if (patch.description !== undefined) next.description = patch.description.trim().slice(0, 2000);
  if (patch.interviewee !== undefined) next.interviewee = patch.interviewee.trim().slice(0, 120);
  if (patch.interviewer !== undefined) next.interviewer = patch.interviewer.trim().slice(0, 120);
  if (patch.interviewDate !== undefined) next.interviewDate = patch.interviewDate || null;
  if (patch.tags !== undefined) next.tags = normalizeTags(patch.tags);
  if (patch.glossary !== undefined) next.glossary = patch.glossary.trim().slice(0, 2000);
  if (patch.coverPreset !== undefined) {
    next.coverPreset = isBrandCoverKey(patch.coverPreset) ? canonicalCoverKey(patch.coverPreset) : null;
    if (patch.coverPreset) next.coverVisualId = null;
  }
  if (patch.coverVisualId !== undefined) next.coverVisualId = patch.coverVisualId;
  getDb().update(projects).set(next).where(eq(projects.id, id)).run();
  return requireProject(id);
}

/** 프로젝트 수정 시각 갱신(목록 정렬) */
export function touchProject(id: string): void {
  getDb().update(projects).set({ updatedAt: Date.now() }).where(eq(projects.id, id)).run();
}

export async function deleteProject(id: string): Promise<void> {
  const p = requireProject(id);
  getDb().delete(projects).where(eq(projects.id, id)).run();
  await Promise.all([removeDataPath(`media/${id}`), removeDataPath(`exports/${id}`), removeDataPath(`visuals/${id}`)]);
  logEvent({ type: "project.deleted", level: "warning", message: `인터뷰 '${p.title}'${particle(p.title, "을", "를")} 지웠어요.` });
}
