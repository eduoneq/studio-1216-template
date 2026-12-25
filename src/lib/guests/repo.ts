import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { getDb, getSqlite } from "@/lib/db/client";
import { channels, guests, metricBaselines, preInterviewRequests, projectMetrics, projects, type GuestRow } from "@/lib/db/schema";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { newId } from "@/lib/server/ids";
import { createProject, requireProject } from "@/lib/projects/repo";
import { getDefaultChannel, requireChannel } from "@/lib/channels/repo";
import { requirePreInterviewRequest, listPreInterviewRequests } from "@/lib/pre/repo";
import { applicationError, isValidEmail } from "@/lib/pre/validate";
import { LinkError, normalizeLinks } from "./links";
import { MAX_METRIC_MINUTES, METRIC_BASELINE_DEFAULTS, summarizeMetrics, type BaselineKind, type Baselines } from "./metrics";
import { isGuestStage } from "./stages";
import type { ChannelDTO, ConfirmedGuestDTO, GuestDTO, GuestStage, GuestSummaryDTO, MetricKind } from "@/lib/types";

export function toGuestDTO(row: GuestRow): GuestDTO {
  return {
    id: row.id,
    projectId: row.projectId,
    requestId: row.requestId,
    name: row.name,
    contact: row.contact,
    email: row.email,
    topic: row.topic,
    story: row.story,
    links: row.links ?? [],
    channelId: row.channelId,
    consentPersonalAt: row.consentPersonalAt,
    consentRecordingAt: row.consentRecordingAt,
    consentBy: row.consentBy,
    stage: row.stage,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** 프로젝트의 ① 출연자 정보(없으면 null). 리서치 입력·사전 인터뷰 이메일 미리 채우기가 읽는다 */
export function getGuest(projectId: string): GuestDTO | null {
  const row = getDb().select().from(guests).where(eq(guests.projectId, projectId)).get();
  return row ? toGuestDTO(row) : null;
}

function requireGuestRow(projectId: string): GuestRow {
  const row = getDb().select().from(guests).where(eq(guests.projectId, projectId)).get();
  if (!row) throw new AppError("NOT_FOUND", "출연자 정보를 찾을 수 없어요.", { status: 404 });
  return row;
}

function cleanLinks(value: string | readonly string[]): string[] {
  try {
    return normalizeLinks(value);
  } catch (err) {
    if (err instanceof LinkError) throw applicationError("links", err.message);
    throw err;
  }
}

function cleanEmail(value: string): string {
  const v = value.trim().slice(0, 120);
  if (v && !isValidEmail(v)) throw applicationError("email", "이메일 주소를 확인해 주세요.");
  return v;
}

export interface GuestPatch {
  name?: string;
  contact?: string;
  email?: string;
  topic?: string;
  story?: string;
  links?: string | string[];
  channelId?: string | null;
  /** true = 지금 시각으로 동의 기록, false = 동의 기록 지우기 */
  consentPersonal?: boolean;
  consentRecording?: boolean;
  stage?: GuestStage;
}

/** 담당자가 고친 칸만 저장한다(자동 저장). 이름을 바꾸면 인터뷰의 인터뷰이 칸도 같이 맞춘다(같은 이름이었을 때만) */
export function updateGuest(projectId: string, patch: GuestPatch): GuestDTO {
  const cur = requireGuestRow(projectId);
  const now = Date.now();
  const next: Partial<GuestRow> = { updatedAt: now };
  if (patch.name !== undefined) {
    const name = patch.name.trim().slice(0, 40);
    if (!name) throw applicationError("name", "이름을 적어 주세요.");
    next.name = name;
  }
  if (patch.contact !== undefined) next.contact = patch.contact.trim().slice(0, 120);
  if (patch.email !== undefined) next.email = cleanEmail(patch.email);
  if (patch.topic !== undefined) next.topic = patch.topic.trim().slice(0, 200);
  if (patch.story !== undefined) next.story = patch.story.trim().slice(0, 4000);
  if (patch.links !== undefined) next.links = cleanLinks(patch.links);
  if (patch.channelId !== undefined) next.channelId = patch.channelId ? requireChannel(patch.channelId).id : null;
  if (patch.stage !== undefined) {
    if (!isGuestStage(patch.stage)) throw new AppError("VALIDATION", "단계를 확인해 주세요.", { status: 400 });
    next.stage = patch.stage;
  }
  const staffConsent = (on: boolean | undefined, at: number | null): number | null | undefined => (on === undefined ? undefined : on ? (at ?? now) : null);
  const personal = staffConsent(patch.consentPersonal, cur.consentPersonalAt);
  const recording = staffConsent(patch.consentRecording, cur.consentRecordingAt);
  if (personal !== undefined) next.consentPersonalAt = personal;
  if (recording !== undefined) next.consentRecordingAt = recording;
  // 담당자가 새로 체크한 동의는 '담당자 기록'
  if ((personal !== undefined && personal !== cur.consentPersonalAt) || (recording !== undefined && recording !== cur.consentRecordingAt)) {
    const after = { p: personal === undefined ? cur.consentPersonalAt : personal, r: recording === undefined ? cur.consentRecordingAt : recording };
    next.consentBy = after.p === null && after.r === null ? null : "staff";
  }
  getSqlite().transaction(() => {
    getDb().update(guests).set(next).where(eq(guests.id, cur.id)).run();
    if (next.name && next.name !== cur.name) {
      const p = requireProject(projectId);
      if (!p.interviewee || p.interviewee === cur.name) {
        getDb().update(projects).set({ interviewee: next.name, updatedAt: now }).where(eq(projects.id, projectId)).run();
      }
    }
  })();
  return getGuest(projectId)!;
}

function insertGuest(row: GuestRow): void {
  getDb().insert(guests).values(row).run();
}

/** 신청 없이 만든 인터뷰에 빈 출연자 정보를 붙인다(이름은 인터뷰이 칸) */
export function addGuestToProject(projectId: string, input: { name?: string; channelId?: string | null } = {}): GuestDTO {
  const project = requireProject(projectId);
  if (getGuest(projectId)) throw new AppError("CONFLICT", "이 인터뷰에는 출연자 정보가 이미 있어요.", { status: 409 });
  const channelId = input.channelId ? requireChannel(input.channelId).id : (getDefaultChannel()?.id ?? null);
  const now = Date.now();
  insertGuest({
    id: newId("gst"),
    projectId,
    requestId: null,
    name: (input.name ?? project.interviewee).trim().slice(0, 40) || project.title.slice(0, 40),
    contact: "",
    email: "",
    topic: project.description.slice(0, 200),
    story: "",
    links: [],
    channelId,
    consentPersonalAt: null,
    consentRecordingAt: null,
    consentBy: null,
    stage: "pre_interview",
    createdAt: now,
    updatedAt: now,
  });
  return getGuest(projectId)!;
}

export interface ConfirmResult {
  projectId: string;
  guest: GuestDTO;
  channel: ChannelDTO;
}

function defaultTitle(name: string): string {
  return `${name} 인터뷰`.slice(0, 120);
}

/**
 * 출연 확정 — 한 트랜잭션에서 새 인터뷰(프로젝트)를 만들고, 신청 내용을 그 인터뷰의 출연자 정보로 옮기고, 신청을 '출연 확정'으로 바꾼다.
 * 중간에 실패하면 아무것도 남지 않는다.
 */
export function confirmPreRequest(requestId: string, input: { channelId: string; title?: string }): ConfirmResult {
  const channel = requireChannel(input.channelId);
  let projectId = "";
  getSqlite().transaction(() => {
    const req = requirePreInterviewRequest(requestId);
    const linked = getDb().select({ id: guests.id }).from(guests).where(eq(guests.requestId, requestId)).get();
    if (linked) throw new AppError("ALREADY_CONFIRMED", "이미 출연 확정한 신청이에요.", { status: 409 });
    const title = input.title?.trim() || defaultTitle(req.name);
    const project = createProject({ title, interviewee: req.name, description: req.topic });
    projectId = project.id;
    const now = Date.now();
    insertGuest({
      id: newId("gst"),
      projectId: project.id,
      requestId: req.id,
      name: req.name,
      contact: req.contact,
      email: req.email,
      topic: req.topic,
      story: req.story,
      links: req.links ?? [],
      channelId: channel.id,
      consentPersonalAt: req.consentPersonalAt,
      consentRecordingAt: req.consentVoiceAt,
      consentBy: req.source === "staff" ? "staff" : "applicant",
      stage: "pre_interview",
      createdAt: now,
      updatedAt: now,
    });
    getDb().update(preInterviewRequests).set({ status: "confirmed", channelId: channel.id, updatedAt: now }).where(eq(preInterviewRequests.id, req.id)).run();
    logEvent({ projectId: project.id, type: "guest.confirmed", level: "success", message: `${req.name}님 출연을 확정했어요 (${channel.name}).` });
  })();
  return { projectId, guest: getGuest(projectId)!, channel };
}

export interface DirectGuestInput {
  name: string;
  contact?: string;
  email?: string;
  topic?: string;
  story?: string;
  links?: string | string[];
  channelId: string;
  consentPersonal?: boolean;
  consentRecording?: boolean;
  title?: string;
}

/** 확정 출연자 바로 추가 — 신청 없이 인터뷰와 출연자 정보를 한 번에 만든다 */
export function createDirectGuest(input: DirectGuestInput): ConfirmResult {
  const channel = requireChannel(input.channelId);
  const name = input.name.trim().slice(0, 40);
  if (!name) throw applicationError("name", "이름을 적어 주세요.");
  const email = cleanEmail(input.email ?? "");
  const links = cleanLinks(input.links ?? []);
  const topic = (input.topic ?? "").trim().slice(0, 200);
  let projectId = "";
  getSqlite().transaction(() => {
    const project = createProject({ title: input.title?.trim() || defaultTitle(name), interviewee: name, description: topic });
    projectId = project.id;
    const now = Date.now();
    const personal = input.consentPersonal ? now : null;
    const recording = input.consentRecording ? now : null;
    insertGuest({
      id: newId("gst"),
      projectId: project.id,
      requestId: null,
      name,
      contact: (input.contact ?? "").trim().slice(0, 120),
      email,
      topic,
      story: (input.story ?? "").trim().slice(0, 4000),
      links,
      channelId: channel.id,
      consentPersonalAt: personal,
      consentRecordingAt: recording,
      consentBy: personal || recording ? "staff" : null,
      stage: "pre_interview",
      createdAt: now,
      updatedAt: now,
    });
    logEvent({ projectId: project.id, type: "guest.added", level: "success", message: `${name}님을 확정 출연자로 추가했어요 (${channel.name}).` });
  })();
  return { projectId, guest: getGuest(projectId)!, channel };
}

/** 출연 확정 목록(최근 것 먼저) — 인터뷰 이름·채널 이름과 함께 */
export function listConfirmedGuests(): ConfirmedGuestDTO[] {
  const rows = getDb()
    .select({ guest: guests, projectTitle: projects.title, channelName: channels.name })
    .from(guests)
    .innerJoin(projects, eq(projects.id, guests.projectId))
    .leftJoin(channels, eq(channels.id, guests.channelId))
    .orderBy(desc(guests.createdAt))
    .all();
  return rows.map((r) => ({ guest: toGuestDTO(r.guest), projectTitle: r.projectTitle, channelName: r.channelName ?? null }));
}

// ───────────────────────── 성과 기록 ─────────────────────────

export function getProjectMetrics(projectId: string): Record<MetricKind, { minutes: number; updatedAt: number } | null> {
  const out: Record<MetricKind, { minutes: number; updatedAt: number } | null> = { research: null, pre_interview: null, edit: null };
  for (const r of getDb().select().from(projectMetrics).where(eq(projectMetrics.projectId, projectId)).all()) {
    out[r.kind] = { minutes: r.minutes, updatedAt: r.updatedAt };
  }
  return out;
}

/** 분을 저장한다. null 이면 기록을 지운다 */
export function setProjectMetric(projectId: string, kind: MetricKind, minutes: number | null): { minutes: number; updatedAt: number } | null {
  requireProject(projectId);
  if (minutes === null) {
    getDb()
      .delete(projectMetrics)
      .where(and(eq(projectMetrics.projectId, projectId), eq(projectMetrics.kind, kind)))
      .run();
    return null;
  }
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_METRIC_MINUTES) {
    throw new AppError("VALIDATION", `1분부터 ${MAX_METRIC_MINUTES.toLocaleString("ko-KR")}분 사이의 정수로 적어 주세요.`, { status: 400 });
  }
  const now = Date.now();
  // drizzle(sqlite-core)의 onConflictDoUpdate 는 대상 열을 "표"."열" 로 써서 Postgres 가 거절한다 — 양쪽에서 통하는 SQL 로 쓴다
  getSqlite()
    .prepare(
      "INSERT INTO project_metrics (id, project_id, kind, minutes, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (project_id, kind) DO UPDATE SET minutes = excluded.minutes, updated_at = excluded.updated_at",
    )
    .run(newId("pm"), projectId, kind, minutes, now);
  return { minutes, updatedAt: now };
}

export function getBaselines(): Baselines {
  const out: Baselines = { ...METRIC_BASELINE_DEFAULTS };
  for (const r of getDb().select().from(metricBaselines).all()) {
    if (r.kind === "research" || r.kind === "pre_interview") out[r.kind] = r.minutes;
  }
  return out;
}

export function setBaselines(patch: Partial<Baselines>): Baselines {
  const now = Date.now();
  for (const kind of Object.keys(patch) as BaselineKind[]) {
    const minutes = patch[kind];
    if (minutes === undefined) continue;
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_METRIC_MINUTES) {
      throw new AppError("VALIDATION", `기준은 1분부터 ${MAX_METRIC_MINUTES.toLocaleString("ko-KR")}분 사이의 정수로 적어 주세요.`, { status: 400 });
    }
    getSqlite()
      .prepare("INSERT INTO metric_baselines (kind, minutes, updated_at) VALUES (?, ?, ?) ON CONFLICT (kind) DO UPDATE SET minutes = excluded.minutes, updated_at = excluded.updated_at")
      .run(kind, minutes, now);
  }
  return getBaselines();
}

/** 대시보드 — 진행 현황(신청 검토·사전 인터뷰·원고·촬영·완료)과 성과 기록 요약 */
export function getGuestSummary(): GuestSummaryDTO {
  const requests = listPreInterviewRequests();
  const stageRows = getDb().select({ stage: guests.stage }).from(guests).innerJoin(projects, eq(projects.id, guests.projectId)).all();
  const countStage = (s: GuestStage) => stageRows.filter((r) => r.stage === s).length;
  const records = getDb().select({ projectId: projectMetrics.projectId, kind: projectMetrics.kind, minutes: projectMetrics.minutes }).from(projectMetrics).all();
  return {
    progress: {
      review: requests.filter((r) => r.status === "received" || r.status === "reviewed").length,
      preInterview: countStage("pre_interview"),
      scriptShoot: countStage("script_shoot"),
      done: countStage("done"),
    },
    metrics: summarizeMetrics(records, getBaselines()),
  };
}

