import { apiRoute, json } from "@/lib/server/http";
import { getDb } from "@/lib/db/client";
import { usesPostgres } from "@/lib/db/pg-compat";
import { workerStats } from "@/lib/jobs/worker";

export const GET = apiRoute(
  async () => {
    getDb();
    return json({
      ok: true,
      database: usesPostgres() ? "postgres" : "sqlite",
      worker: workerStats().running,
      time: Date.now(),
    });
  },
  { public: true },
);
