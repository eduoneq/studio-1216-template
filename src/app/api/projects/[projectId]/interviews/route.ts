import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { requireProject } from "@/lib/projects/repo";
import { followupReady, ttsReady } from "@/lib/interview/live";
import { latestAnswers, listInvites, listQuestions, listRuns, listSessions, saveSession } from "@/lib/interview/repo";
import { getTranscriptSummaryByMedia } from "@/lib/transcripts/repo";

type Ctx = RouteContext<"/api/projects/[projectId]/interviews">;

const Question = z.object({ prompt: z.string().min(1).max(300), limitSec: z.number().int().min(15).max(600) });
const SaveBody = z.object({
  id: z.string().optional(),
  title: z.string().min(1).max(80),
  intro: z.string().max(500).default(""),
  followupEnabled: z.boolean().default(false),
  followupMax: z.number().int().min(1).max(3).default(1),
  questions: z.array(Question).min(1).max(20),
});

function pack(projectId: string) {
  return {
    followupReady: followupReady(),
    ttsReady: ttsReady(),
    sessions: listSessions(projectId).map((session) => ({
      id: session.id,
      title: session.title,
      intro: session.intro,
      followupEnabled: session.followupEnabled,
      followupMax: session.followupMax,
      questions: listQuestions(session.id).map((q) => ({ id: q.id, prompt: q.prompt, limitSec: q.limitSec })),
      invites: listInvites(session.id).map((invite) => ({
        id: invite.id,
        token: invite.token,
        expiresAt: invite.expiresAt,
        maxUses: invite.maxUses,
        useCount: invite.useCount,
      })),
      runs: listRuns(session.id).map((run) => ({
        id: run.id,
        name: run.name,
        status: run.status,
        startedAt: run.startedAt,
        completedAt: run.completedAt,
        answers: latestAnswers(run.id).map((answer) => ({
          id: answer.id,
          prompt: answer.prompt,
          kind: answer.kind,
          attempt: answer.attempt,
          mediaId: answer.mediaId,
          transcript: answer.mediaId ? getTranscriptSummaryByMedia(answer.mediaId) : null,
        })),
      })),
    })),
  };
}

export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(projectId);
  return json(pack(projectId));
});

export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, SaveBody);
  saveSession(projectId, body, body.id);
  return json(pack(projectId));
});
