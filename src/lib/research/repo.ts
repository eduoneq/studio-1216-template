import "server-only";
import { and, eq } from "drizzle-orm";
import { sameValue } from "@/lib/ai/shared";
import { getDb, getSqlite } from "@/lib/db/client";
import { research, type ResearchRow } from "@/lib/db/schema";
import { guestForAi } from "@/lib/guests/ai";
import { getGuest } from "@/lib/guests/repo";
import { enqueueJob, hasActiveJob, latestJobFor, toJobDTO } from "@/lib/jobs/queue";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { newId } from "@/lib/server/ids";
import type { ExportResearch } from "./export";
import type {
  ErrorInfo,
  ResearchApproval,
  ResearchApprovalPart,
  ResearchApprovalState,
  ResearchContent,
  ResearchDTO,
  ResearchInput,
  ResearchMode,
  ResearchSource,
  ResearchStateDTO,
  ResearchStatus,
  ResearchTarget,
} from "@/lib/types";
import {
  APPROVAL_LABEL,
  APPROVAL_PARTS,
  DEFAULT_QUESTION_COUNT,
  adoptedQuestions,
  applyGuestFields,
  emptyContent,
  emptyResearchInput,
  hasResearchContent,
  manualSources,
  normalizeResearchContent,
  normalizeSources,
  remapContent,
  reportHasContent,
} from "./shared";

/**
 * 사전 리서치 저장소 (research, 인터뷰당 1개).
 *  - 저장(PUT, 자동 저장): 출연자 정보·공개자료·리포트·질문지·승인. baseVersion 이 현재 버전과 다르면 409.
 *    아직 행이 없으면 baseVersion 0 으로 '만들기 전(draft)' 행을 만든다.
 *    내용을 고치면 그 부분 승인이 풀린다(리포트 = 공개자료·리포트, 질문지 = 질문).
 *  - 만들기(POST): 입력을 저장하고 작업(job research)을 대기열에 넣는다. 이미 만드는 중이면 409.
 *    target report = 리포트+질문지, questions = 질문지만. 작업이 끝날 때까지 이전 내용은 그대로 둔다.
 *  - 지우기(DELETE): 만드는 중이 아니면 지운다.
 */

export const RESEARCH_MAX_ATTEMPTS = 2;
const ACTIVE = new Set(["queued", "processing"]);

// ───────────────────────── 제공자 판단 ─────────────────────────

export interface ResearchModeInfo {
  mode: ResearchMode;
  reason: string | null;
  detail: string | null;
}

/** Claude 연결이면 웹 검색 + 직접 넣은 자료, OpenAI 호환 연결이면 직접 넣은 자료만, 데모는 규칙으로 */
export function researchMode(): ResearchModeInfo {
  const llm = getConfig().llm;
  if (llm.provider === "anthropic") {
    if (llm.anthropic.apiKey) return { mode: "anthropic", reason: null, detail: null };
    return {
      mode: "not_configured",
      reason: "사전 리서치는 AI 연결 후 쓸 수 있어요.",
      detail: "관리자: Claude API 키(ANTHROPIC_API_KEY)가 없어요. 서버 환경 변수에 넣어 주세요.",
    };
  }
  if (llm.provider === "openai-compatible") {
    if (!llm.openaiCompatible.baseUrl) {
      return {
        mode: "not_configured",
        reason: "사전 리서치는 AI 연결 후 쓸 수 있어요.",
        detail: "관리자: LLM 서버 주소(LLM_BASE_URL)가 없어요. 예: http://localhost:11434/v1 (Ollama)",
      };
    }
    return {
      mode: "openai",
      reason: "웹 검색은 Claude 연결에서만 돼요. 직접 넣은 공개자료로 리포트를 만들 수 있어요.",
      detail: "관리자: 지금 AI 연결은 OpenAI 호환 서버예요. 웹 검색 도구(web_search·web_fetch)는 Claude API 에서만 쓸 수 있어요. LLM_PROVIDER=anthropic 과 ANTHROPIC_API_KEY 를 설정하면 웹에서도 찾을 수 있어요.",
    };
  }
  return { mode: "demo", reason: null, detail: null };
}

/** 이번 만들기에서 웹 검색을 쓰는지 (Claude 연결 + 웹에서 찾기 켬) */
export function usesWebSearch(info: ResearchModeInfo, input: Pick<ResearchInput, "webSearch">): boolean {
  return info.mode === "anthropic" && input.webSearch;
}

export function assertResearchReady(
  info: ResearchModeInfo,
  opts: { target: ResearchTarget; input: Pick<ResearchInput, "webSearch">; sources: readonly ResearchSource[] },
): void {
  if (info.mode === "not_configured") {
    throw new AppError("AI_NOT_CONFIGURED", info.reason ?? "사전 리서치는 AI 연결 후 쓸 수 있어요.", { status: 400, detail: info.detail });
  }
  if (opts.target === "report" && info.mode !== "demo" && !usesWebSearch(info, opts.input) && manualSources(opts.sources).length === 0) {
    throw new AppError(
      "RESEARCH_NO_MATERIALS",
      info.mode === "openai"
        ? "웹 검색은 Claude 연결에서만 돼요. 공개자료를 하나 이상 직접 넣으면 그 자료로 리포트를 만들 수 있어요."
        : "웹에서 찾기를 껐어요. 공개자료를 하나 이상 직접 넣거나 웹에서 찾기를 켜 주세요.",
      { status: 400 },
    );
  }
}

// ───────────────────────── 읽기 ─────────────────────────

export function getResearchRow(projectId: string): ResearchRow | undefined {
  return getDb().select().from(research).where(eq(research.projectId, projectId)).get();
}

export function getResearchRowById(id: string): ResearchRow | undefined {
  return getDb().select().from(research).where(eq(research.id, id)).get();
}

function requireResearchRow(projectId: string): ResearchRow {
  const row = getResearchRow(projectId);
  if (!row) throw new AppError("NOT_FOUND", "사전 리서치가 아직 없어요.", { status: 404 });
  return row;
}

function latestResearchJob(row: Pick<ResearchRow, "id" | "projectId">) {
  return latestJobFor({ type: "research", projectId: row.projectId, targetId: row.id });
}

function approvalOf(row: Pick<ResearchRow, "reportApprovedAt" | "questionsApprovedAt">): ResearchApprovalState {
  return { report: row.reportApprovedAt ?? null, questions: row.questionsApprovedAt ?? null };
}

export function toResearchDTO(row: ResearchRow): ResearchDTO {
  const job = latestResearchJob(row);
  let status: ResearchStatus = row.status;
  let error: ErrorInfo | null = row.errorCode
    ? { code: row.errorCode, message: row.errorMessage ?? "", detail: job && job.errorCode === row.errorCode ? job.errorDetail : null }
    : null;
  // '만드는 중'으로 남았는데 작업이 없거나 끝났다면(비정상 종료) 실패로 보여 다시 만들 수 있게 한다
  if (status === "generating" && (!job || !ACTIVE.has(job.status))) {
    status = "failed";
    error = job?.errorCode
      ? { code: job.errorCode, message: job.errorMessage ?? "", detail: job.errorDetail }
      : { code: "GENERATION_INTERRUPTED", message: "리포트를 만들다 중간에 멈췄어요. 다시 만들 수 있어요." };
  }
  return {
    id: row.id,
    projectId: row.projectId,
    status,
    input: { ...emptyResearchInput(), ...row.input },
    content: row.content ?? emptyContent(),
    generatedContent: row.generatedContent ?? null,
    sources: row.sources ?? [],
    provider: row.provider,
    model: row.model,
    isDemo: row.isDemo,
    searchCount: row.searchCount,
    fetchCount: row.fetchCount,
    approval: approvalOf(row),
    version: row.version,
    error,
    target: row.target ?? null,
    generatedAt: row.generatedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    job: job ? toJobDTO(job) : null,
  };
}

export function getResearchDTO(projectId: string): ResearchDTO | null {
  const row = getResearchRow(projectId);
  return row ? toResearchDTO(row) : null;
}

/**
 * 출연자 정보가 있으면 그 4칸(이름·주제·하고 싶은 이야기·공개 링크)을 리서치 입력에 덮는다. 연락처·이메일은 guestForAi 가 고르지 않는다.
 * 없으면 입력 그대로.
 */
export function withGuestFields(projectId: string, input: ResearchInput): ResearchInput {
  const guest = getGuest(projectId);
  return guest ? applyGuestFields(input, guestForAi(guest)).input : input;
}

/** 입력 미리 채우기 — 출연자 정보가 있으면 그쪽, 없으면 인터뷰 정보(이름 = 출연자, 주제 = 설명 또는 제목) */
export function researchPrefill(projectId: string): ResearchInput {
  const p = requireProject(projectId);
  const fromProject: ResearchInput = {
    ...emptyResearchInput(),
    name: (p.interviewee ?? "").trim().slice(0, 60),
    topic: ((p.description ?? "").trim() || p.title.trim()).slice(0, 500),
    questionCount: DEFAULT_QUESTION_COUNT,
  };
  return withGuestFields(projectId, fromProject);
}

export function getResearchState(projectId: string): ResearchStateDTO {
  const info = researchMode();
  return {
    research: getResearchDTO(projectId),
    mode: info.mode,
    modeReason: info.reason,
    modeDetail: info.detail,
    prefill: researchPrefill(projectId),
  };
}

/**
 * 승인 상태 읽기 — 검수·내보내기에서 승인한 것만 내보낼 때 쓴다. 리서치가 없으면 null.
 * 질문지는 채택한 질문 수(adopted)와 전체 수(total)를 함께 준다.
 */
export function getResearchApproval(projectId: string): ResearchApproval | null {
  const row = getResearchRow(projectId);
  if (!row) return null;
  const content = row.content ?? emptyContent();
  const total = content.questions.filter((q) => q.question.trim()).length;
  return {
    researchId: row.id,
    status: row.status,
    isDemo: row.isDemo,
    report: { approved: row.reportApprovedAt != null, approvedAt: row.reportApprovedAt ?? null, hasContent: reportHasContent(content.report) },
    questions: { approved: row.questionsApprovedAt != null, approvedAt: row.questionsApprovedAt ?? null, adopted: adoptedQuestions(content.questions).length, total },
  };
}

// ───────────────────────── 만들기 ─────────────────────────

function providerFor(info: ResearchModeInfo): { provider: string; model: string | null } {
  const llm = getConfig().llm;
  if (info.mode === "anthropic") return { provider: "anthropic", model: llm.anthropic.model };
  if (info.mode === "openai") return { provider: "openai-compatible", model: llm.openaiCompatible.model };
  return { provider: "demo", model: null };
}

function newRow(projectId: string, input: ResearchInput, now: number, extra: Partial<typeof research.$inferInsert> = {}): typeof research.$inferInsert {
  return {
    id: newId("rs"),
    projectId,
    status: "draft",
    input,
    content: emptyContent(),
    generatedContent: null,
    sources: [],
    provider: null,
    model: null,
    isDemo: false,
    searchCount: 0,
    fetchCount: 0,
    reportApprovedAt: null,
    questionsApprovedAt: null,
    target: null,
    version: 1,
    errorCode: null,
    errorMessage: null,
    generatedAt: null,
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
}

export function startResearch(projectId: string, given: ResearchInput, target: ResearchTarget = "report"): ResearchDTO {
  requireProject(projectId);
  // 출연자 정보가 있는 인터뷰는 그 4칸을 쓴다(화면에서 고친 값이 아니라 지금 저장된 출연자 정보)
  const input = withGuestFields(projectId, given);
  const info = researchMode();
  const { provider, model } = providerFor(info);
  const db = getDb();
  const now = Date.now();
  let id = "";
  getSqlite().transaction(() => {
    const existing = getResearchRow(projectId);
    assertResearchReady(info, { target, input, sources: existing?.sources ?? [] });
    if (existing) {
      if (hasActiveJob({ type: "research", targetId: existing.id })) {
        throw new AppError("RESEARCH_GENERATING", "리포트를 만드는 중이에요. 끝난 뒤 다시 시도해 주세요.", { status: 409 });
      }
      db.update(research)
        .set({ status: "generating", input, target, errorCode: null, errorMessage: null, version: existing.version + 1, updatedAt: now })
        .where(eq(research.id, existing.id))
        .run();
      id = existing.id;
    } else {
      const row = newRow(projectId, input, now, { status: "generating", target, provider, model, isDemo: provider === "demo" });
      db.insert(research).values(row).run();
      id = row.id!;
    }
    enqueueJob({ type: "research", projectId, targetId: id, provider, payload: { target }, maxAttempts: RESEARCH_MAX_ATTEMPTS });
  })();
  touchProject(projectId);
  const what = target === "questions" ? "질문지 초안" : "리서치 리포트";
  logEvent({ projectId, type: "research.started", level: "info", message: `${what}를 만들기 시작했어요${provider === "demo" ? " · 데모" : ""}` });
  return toResearchDTO(getResearchRowById(id)!);
}

// ───────────────────────── 저장 ─────────────────────────

export interface SaveResearchInput {
  /** 지금 버전 (행이 아직 없으면 0) */
  baseVersion: number;
  input?: ResearchInput;
  sources?: ResearchSource[];
  content?: ResearchContent;
  /** 승인 체크 — 빠지면 내용이 바뀐 부분만 승인을 푼다 */
  approval?: Partial<Record<ResearchApprovalPart, boolean>>;
}

const conflict = (detail?: string) =>
  new AppError("VERSION_CONFLICT", "다른 곳에서 먼저 저장한 내용이 있어요. 새로고침한 뒤 다시 고쳐 주세요.", { status: 409, detail: detail ?? null });

/** 승인 시각 계산 — 명시한 값이 우선, 없으면 내용이 바뀐 부분만 푼다. 승인할 내용이 없으면 승인하지 않는다 */
function nextApproval(stored: number | null, explicit: boolean | undefined, changed: boolean, canApprove: boolean, now: number): number | null {
  if (!canApprove) return null;
  if (explicit === false) return null;
  if (explicit === true) return stored != null && !changed ? stored : now;
  return changed ? null : stored;
}

export function saveResearchEdits(projectId: string, body: SaveResearchInput): ResearchDTO {
  requireProject(projectId);
  if (!body.input && !body.sources && !body.content && !body.approval) throw new AppError("NOTHING_TO_SAVE", "저장할 내용이 없어요.", { status: 400 });
  const now = Date.now();
  let id = "";
  let notes: string[] = [];
  getSqlite().transaction(() => {
    const row = getResearchRow(projectId);
    if (!row) {
      if (body.baseVersion !== 0) throw conflict(`base=${body.baseVersion} current=none`);
      const { sources, remap } = normalizeSources(body.sources ?? []);
      const content = normalizeResearchContent(remapContent(body.content ?? emptyContent(), remap), sources.length);
      const draft = newRow(projectId, body.input ?? researchPrefill(projectId), now, { sources, content });
      getDb().insert(research).values(draft).run();
      id = draft.id!;
      notes = ["공개자료·출연자 정보를 저장했어요"];
      return;
    }
    if (row.status === "generating" && hasActiveJob({ type: "research", targetId: row.id })) {
      throw new AppError("RESEARCH_GENERATING", "리포트를 만드는 중에는 저장할 수 없어요. 끝난 뒤 다시 저장해 주세요.", { status: 409 });
    }
    if (body.baseVersion !== row.version) throw conflict(`base=${body.baseVersion} current=${row.version}`);

    const storedSources = row.sources ?? [];
    const storedContent = row.content ?? emptyContent();
    const { sources, remap } = body.sources ? normalizeSources(body.sources) : { sources: storedSources, remap: null };
    const raw = body.content ?? storedContent;
    const content = normalizeResearchContent(remap ? remapContent(raw, remap) : raw, sources.length);

    const reportChanged = !sameValue(content.report, storedContent.report) || !sameValue(sources, storedSources);
    const questionsChanged = !sameValue(content.questions, storedContent.questions);
    const stored = approvalOf(row);
    const approval: ResearchApprovalState = {
      report: nextApproval(stored.report, body.approval?.report, reportChanged, reportHasContent(content.report), now),
      questions: nextApproval(stored.questions, body.approval?.questions, questionsChanged, adoptedQuestions(content.questions).length > 0, now),
    };
    for (const part of APPROVAL_PARTS) {
      if ((stored[part] != null) !== (approval[part] != null)) notes.push(`${APPROVAL_LABEL[part]} ${approval[part] != null ? "승인" : "승인 해제"}`);
    }
    const res = getDb()
      .update(research)
      .set({
        ...(body.input ? { input: body.input } : {}),
        sources,
        content,
        reportApprovedAt: approval.report,
        questionsApprovedAt: approval.questions,
        version: row.version + 1,
        updatedAt: now,
      })
      .where(and(eq(research.id, row.id), eq(research.version, body.baseVersion)))
      .run();
    if (res.changes === 0) throw conflict();
    id = row.id;
  })();
  touchProject(projectId);
  // 자동 저장이라 매번 남기지 않고, 승인이 바뀔 때만 기록한다
  if (notes.length) logEvent({ projectId, type: "research.saved", level: "success", message: `사전 리서치 · ${notes.join(", ")}` });
  return toResearchDTO(getResearchRowById(id)!);
}

// ───────────────────────── 지우기·실패 ─────────────────────────

export function deleteResearch(projectId: string): void {
  const row = requireResearchRow(projectId);
  if (hasActiveJob({ type: "research", targetId: row.id })) {
    throw new AppError("RESEARCH_GENERATING", "리포트를 만드는 중에는 지울 수 없어요. 취소한 뒤 지워 주세요.", { status: 409 });
  }
  getDb().delete(research).where(eq(research.id, row.id)).run();
  touchProject(projectId);
  logEvent({ projectId, type: "research.deleted", level: "warning", message: "사전 리서치를 지웠어요" });
}

/** 작업 실패 시: 이전 내용은 그대로 두고 실패 사유를 남긴다 */
export function markResearchFailed(id: string, err: { code: string; message: string }): void {
  getDb().update(research).set({ status: "failed", errorCode: err.code, errorMessage: err.message, updatedAt: Date.now() }).where(eq(research.id, id)).run();
}

// ───────────────────────── 내보내기 ─────────────────────────

/** 내보내기 데이터 — 만드는 중이어도 이전 결과가 있으면 그 내용을 내보낸다 */
export function loadResearchForExport(projectId: string): ExportResearch | null {
  const row = getResearchRow(projectId);
  if (!row) return null;
  const dto = toResearchDTO(row);
  return {
    status: dto.status,
    input: dto.input,
    content: dto.content,
    sources: dto.sources,
    isDemo: dto.isDemo,
    provider: dto.provider,
    model: dto.model,
    searchCount: dto.searchCount,
    fetchCount: dto.fetchCount,
    approval: dto.approval,
    generatedAt: dto.generatedAt,
    updatedAt: dto.updatedAt,
    errorMessage: dto.error?.message ?? null,
  };
}

/** 내보내기 탭의 '사전 리서치' 선택지 활성 여부 */
export function researchAvailability(projectId: string): { status: ResearchStatus; hasContent: boolean; isDemo: boolean; errorMessage: string | null } | null {
  const row = getResearchRow(projectId);
  if (!row) return null;
  return { status: row.status, hasContent: hasResearchContent(row.content), isDemo: row.isDemo, errorMessage: row.errorMessage };
}
