import { apiRoute, json } from "@/lib/server/http";
import { getSqlite } from "@/lib/db/client";
import { listProjects, toProjectDTO } from "@/lib/projects/repo";
import { listJobs, toJobDTO } from "@/lib/jobs/queue";
import { listRecentEvents } from "@/lib/server/events";
import type { DashboardDTO } from "@/lib/types";

export const GET = apiRoute(async () => {
  const sqlite = getSqlite();
  const t = sqlite
    .prepare(
      `SELECT (SELECT COUNT(*) FROM projects) AS projects,
              (SELECT COUNT(*) FROM media_files) AS media,
              (SELECT COUNT(*) FROM media_files WHERE status = 'failed') AS failedMedia,
              (SELECT COUNT(*) FROM transcripts) AS transcribed,
              (SELECT COALESCE(SUM(m.duration_ms), 0) FROM transcripts tr JOIN media_files m ON m.id = tr.media_id) AS totalDurationMs,
              (SELECT COUNT(*) FROM jobs WHERE status IN ('queued','processing')) AS activeJobs`,
    )
    .get() as DashboardDTO["totals"];

  const active = listJobs({ statuses: ["queued", "processing"], limit: 20 });
  const names = new Map<string, { projectTitle: string | null; mediaName: string | null }>();
  const lookup = sqlite.prepare(
    `SELECT p.title AS projectTitle, m.original_name AS mediaName FROM jobs j
       LEFT JOIN projects p ON p.id = j.project_id LEFT JOIN media_files m ON m.id = j.media_id WHERE j.id = ?`,
  );
  for (const j of active) names.set(j.id, lookup.get(j.id) as { projectTitle: string | null; mediaName: string | null });

  const body: DashboardDTO = {
    totals: t,
    recentProjects: listProjects({ limit: 6 }).map(toProjectDTO),
    activeJobs: active.map((j) => ({ ...toJobDTO(j), projectTitle: names.get(j.id)?.projectTitle ?? null, mediaName: names.get(j.id)?.mediaName ?? null })),
    recentEvents: listRecentEvents(15),
  };
  return json(body);
});
