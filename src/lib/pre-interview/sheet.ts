import "server-only";
import { demoFallbackAllowed } from "@/lib/ai/demo-guard";
import { getGuest } from "@/lib/guests/repo";
import { requireProject } from "@/lib/projects/repo";
import type { PreSheetDTO } from "@/lib/types";
import { listChannelsForInvite } from "./channels";
import { preAiLabel, preAiReady } from "./claude";
import { getNoteDTO, getNoteRow } from "./note";
import { questionnaireState } from "./questionnaire-bridge";
import { channelOf, currentInvite, getPreSession, sheetItems, sheetRun } from "./repo";
import { computeStages, progressOf } from "./shared";
import { speechReady } from "./speech";

/** 출연자 정보(W5)의 이름·이메일 — 링크 만들기 칸과 안내 메일 받는 주소를 미리 채운다 */
function guestPrefill(projectId: string): PreSheetDTO["guest"] {
  const g = getGuest(projectId);
  return g ? { name: g.name.trim(), email: g.email.trim() } : null;
}

/** 담당자 '사전 인터뷰' 묶음 한 번에 — 질문·답·링크·진행 단계·노트 */
export function buildSheet(projectId: string): PreSheetDTO {
  requireProject(projectId);
  const session = getPreSession(projectId) ?? null;
  const run = session ? sheetRun(session.id) : undefined;
  const invite = session ? currentInvite(session.id) : undefined;
  const items = session ? sheetItems(session, run) : [];
  const runView = run
    ? {
        status: run.status,
        name: run.name,
        consented: run.consentedAt > 0,
        manuscriptEmail: run.manuscriptEmail,
        lastSavedAt: run.lastSavedAt,
        completedAt: run.completedAt,
      }
    : null;
  return {
    session: session
      ? {
          id: session.id,
          followupEnabled: session.followupEnabled,
          followupMax: session.followupMax,
          reviewedAt: session.reviewedAt,
          channel: channelOf(session),
        }
      : null,
    items,
    invite: invite
      ? {
          token: invite.token,
          respondentName: invite.respondentName ?? "",
          respondentEmail: invite.respondentEmail ?? "",
          sharedAt: invite.sharedAt,
          createdAt: invite.createdAt,
          expiresAt: invite.expiresAt,
        }
      : null,
    run: runView,
    stages: computeStages({
      reviewedAt: session?.reviewedAt ?? null,
      hasLink: Boolean(invite),
      sharedAt: invite?.sharedAt ?? null,
      run: runView ? { consented: runView.consented, status: runView.status } : null,
    }),
    progress: progressOf(items),
    channels: listChannelsForInvite(projectId),
    ai: { ready: preAiReady(), label: preAiLabel(), demoFallback: demoFallbackAllowed() },
    speechReady: speechReady(),
    questionnaire: questionnaireState(projectId),
    guest: guestPrefill(projectId),
    note: getNoteDTO(projectId),
  };
}

/**
 * 비주얼(카드·커버)로 이어질 사전 인터뷰 핵심 발언 — 승인한 노트의 인용 문구와 화자(출연자 이름).
 * 비주얼 기능이 이 읽기만 쓴다(이 모듈은 Higgsfield 를 부르지 않는다).
 */
export function listPreInterviewQuotesForVisuals(projectId: string): Array<{ id: string; text: string; use: string; speaker: string | null }> {
  const row = getNoteRow(projectId);
  if (!row?.content || row.status !== "ready" || !row.approvedAt) return [];
  const session = getPreSession(projectId);
  const run = session ? sheetRun(session.id) : undefined;
  const speaker = run?.name?.trim() || null;
  return row.content.quotes.map((q) => ({ id: q.id, text: q.text, use: q.use, speaker }));
}
