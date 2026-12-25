import "server-only";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { assertDemoFallbackAllowed, demoFallbackAllowed } from "@/lib/ai/demo-guard";
import { getLlmProvider, type LlmProvider } from "@/lib/ai/llm";
import { getDb, getSqlite } from "@/lib/db/client";
import { scripts, type ScriptRow } from "@/lib/db/schema";
import { enqueueJob, hasActiveJob, latestJobFor, toJobDTO } from "@/lib/jobs/queue";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { newId } from "@/lib/server/ids";
import type { ErrorInfo, ScriptApproval, ScriptDTO, ScriptInputItem, ScriptRecipients, ScriptResponse } from "@/lib/types";
import { deliveryCapabilities, loadDeliveryRecipients, loadScriptInputs, type ScriptInputs } from "./bridges";
import { appendDeliveryLog, listDeliveryLogs } from "./logs";
import { buildMaterialText } from "./prompts";
import { FEEDBACK_MAX_CHARS, NOTE_MAX_CHARS, SCRIPT_MAX_CHARS, emptyChecks, maskEmail, normalizeChecks, normalizeRecipients } from "./shared";

/**
 * ④ 원고·전달 저장소 — scripts(인터뷰당 1개).
 *  - 원고 만들기·피드백 반영은 작업 큐(jobs.type = "script")에서 비동기로 돈다.
 *  - 담당자 저장(자동 저장)은 baseVersion 이 현재 버전과 같을 때만(다르면 409 VERSION_CONFLICT) — 정리 초안과 같은 관례.
 *  - 원고(촬영 대본·기사 초안)를 고치면 승인이 풀린다. 다시 만들기·피드백 반영도 승인을 푼다.
 */

export const SCRIPT_MAX_ATTEMPTS = 2;
const ACTIVE = new Set(["queued", "processing"]);
const MAX_INPUT_CHARS = 600_000;

export function getScriptRow(projectId: string): ScriptRow | undefined {
  return getDb().select().from(scripts).where(eq(scripts.projectId, projectId)).get();
}

export function getScriptRowById(id: string): ScriptRow | undefined {
  return getDb().select().from(scripts).where(eq(scripts.id, id)).get();
}

function latestScriptJob(row: Pick<ScriptRow, "id" | "projectId">) {
  return latestJobFor({ type: "script", projectId: row.projectId, targetId: row.id });
}

/** 지금 승인한 원고로 만든 구글 문서 (승인 전이거나 다른 승인에서 만든 문서면 null) */
export function currentDocUrl(row: ScriptRow): string | null {
  return row.googleDocUrl && row.approvedAt !== null && row.googleDocApprovedAt === row.approvedAt ? row.googleDocUrl : null;
}

export function toScriptDTO(row: ScriptRow): ScriptDTO {
  const job = latestScriptJob(row);
  let status = row.status;
  let error: ErrorInfo | null = row.errorCode
    ? { code: row.errorCode, message: row.errorMessage ?? "", detail: job && job.errorCode === row.errorCode ? job.errorDetail : null }
    : null;
  // '만드는 중'으로 남았는데 작업이 없거나 끝났다면(비정상 종료) 실패로 보여 다시 만들 수 있게 한다
  if (status === "generating" && (!job || !ACTIVE.has(job.status))) {
    status = "failed";
    error = job?.errorCode
      ? { code: job.errorCode, message: job.errorMessage ?? "", detail: job.errorDetail }
      : { code: "GENERATION_INTERRUPTED", message: "원고 만들기가 중간에 멈췄어요. 다시 만들어 주세요." };
  }
  return {
    id: row.id,
    projectId: row.projectId,
    status,
    shootingScript: row.shootingScript,
    article: row.article,
    generatedShootingScript: row.generatedShootingScript,
    generatedArticle: row.generatedArticle,
    feedback: row.feedback,
    deliveryNote: row.deliveryNote,
    recipients: normalizeRecipients(row.recipients),
    checks: normalizeChecks(row.checks),
    provider: row.provider,
    model: row.model,
    isDemo: row.isDemo,
    error,
    version: row.version,
    approvedAt: row.approvedAt,
    generatedAt: row.generatedAt,
    docUrl: currentDocUrl(row),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    job: job ? toJobDTO(job) : null,
  };
}

/** 원고에 쓰는 자료 — 있는 것만 '있어요', 없으면 '아직 없어요' */
export function summarizeInputs(inputs: ScriptInputs): ScriptInputItem[] {
  const g = inputs.guest;
  const guestParts = [g.name ? "이름" : null, g.topic ? "주제" : null, g.story ? "하고 싶은 이야기" : null].filter(Boolean);
  const segs = inputs.transcripts.reduce((n, t) => n + t.segments.length, 0);
  return [
    { key: "guest", label: "출연자", ready: guestParts.length > 0, detail: guestParts.length ? `${g.name ?? "이름 없음"} · ${guestParts.join("·")}` : "아직 없어요" },
    { key: "channel", label: "채널", ready: Boolean(inputs.channel), detail: inputs.channel ?? "아직 없어요" },
    { key: "questionnaire", label: "질문지", ready: inputs.questionnaire.length > 0, detail: inputs.questionnaire.length ? `질문 ${inputs.questionnaire.length}개` : "아직 없어요" },
    { key: "answers", label: "사전 인터뷰 답변", ready: inputs.answers.length > 0, detail: inputs.answers.length ? `답변 ${inputs.answers.length}개` : "아직 없어요" },
    { key: "notes", label: "사전 인터뷰 노트", ready: Boolean(inputs.notes), detail: inputs.notes ? `핵심 발언 ${inputs.notes.keyQuotes.length}개` : "아직 없어요" },
    {
      key: "transcripts",
      label: "전사문",
      ready: inputs.transcripts.length > 0,
      detail: inputs.transcripts.length ? `녹음 ${inputs.transcripts.length}개 · 문장 ${segs}개${inputs.draft ? " · 정리 포함" : ""}` : "아직 없어요",
    },
  ];
}

/** AI 로 쓸 수 있으면 Claude, 아니면 데모 뼈대 (키 없음·데모 설정·다른 제공자) */
export function scriptEngine(provider: LlmProvider = getLlmProvider()): { claude: boolean; provider: LlmProvider } {
  return { claude: provider.id === "anthropic" && provider.configured && !provider.isDemo, provider };
}

export function getScriptResponse(projectId: string): ScriptResponse {
  requireProject(projectId);
  const row = getScriptRow(projectId);
  const inputs = loadScriptInputs(projectId);
  const linked = loadDeliveryRecipients(projectId);
  return {
    script: row ? toScriptDTO(row) : null,
    inputs: summarizeInputs(inputs),
    channel: inputs.channel,
    guestName: inputs.guest.name,
    capabilities: deliveryCapabilities(),
    linkedRecipients: { guest: linked.guest ? maskEmail(linked.guest) : null, channel: linked.channel ? maskEmail(linked.channel) : null },
    // 데모 뼈대로 만들 수 있을 때만 데모 안내 — 운영 빌드에서 키가 없으면 만들기가 '연결 필요'로 멈춘다
    demoMode: !scriptEngine().claude && demoFallbackAllowed(),
    logs: listDeliveryLogs(projectId),
  };
}

export function hasScriptInput(inputs: ScriptInputs): boolean {
  return inputs.questionnaire.length > 0 || inputs.answers.length > 0 || inputs.transcripts.length > 0 || Boolean(inputs.notes);
}

function assertNotGenerating(row: ScriptRow): void {
  if (hasActiveJob({ type: "script", targetId: row.id })) {
    throw new AppError("SCRIPT_GENERATING", "원고를 만드는 중이에요. 끝난 뒤 다시 시도해 주세요.", { status: 409 });
  }
}

function conflict(base: number, current: number): AppError {
  return new AppError("VERSION_CONFLICT", "다른 곳에서 먼저 저장한 원고가 있어요. 새 내용을 불러온 뒤 다시 고쳐 주세요.", { status: 409, detail: `base=${base} current=${current}` });
}

/** 원고 만들기 시작 (POST). 자료가 하나도 없으면 400, 만드는 중이면 409 */
export function startScriptGeneration(projectId: string): ScriptDTO {
  requireProject(projectId);
  const inputs = loadScriptInputs(projectId);
  if (!hasScriptInput(inputs)) {
    throw new AppError("NO_SCRIPT_INPUT", "원고에 쓸 자료가 아직 없어요. 질문지·사전 인터뷰 답변·전사문 중 하나가 있으면 만들 수 있어요.", { status: 400 });
  }
  const engine = scriptEngine();
  if (!engine.claude) assertDemoFallbackAllowed("원고는 AI 연결 후 만들 수 있어요. 설정 화면에서 AI 연결 상태를 확인해 주세요.");
  if (engine.claude && buildMaterialText(inputs).length > MAX_INPUT_CHARS) {
    throw new AppError("CONTEXT_TOO_LARGE", "자료가 길어 한 번에 보낼 수 있는 양을 넘었어요. 녹음을 줄이거나 나눠 주세요.", { status: 400 });
  }
  const db = getDb();
  const now = Date.now();
  let id = "";
  getSqlite().transaction(() => {
    const existing = getScriptRow(projectId);
    if (existing) {
      assertNotGenerating(existing);
      db.update(scripts).set({ status: "generating", errorCode: null, errorMessage: null, updatedAt: now }).where(eq(scripts.id, existing.id)).run();
      id = existing.id;
    } else {
      id = newId("sc");
      db.insert(scripts)
        .values({
          id,
          projectId,
          status: "generating",
          shootingScript: "",
          article: "",
          generatedShootingScript: null,
          generatedArticle: null,
          feedback: "",
          deliveryNote: "",
          recipients: { guest: "", channel: "" },
          checks: emptyChecks(),
          provider: engine.claude ? engine.provider.id : "demo",
          model: engine.claude ? engine.provider.model : null,
          isDemo: !engine.claude,
          errorCode: null,
          errorMessage: null,
          version: 1,
          approvedAt: null,
          generatedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }
    enqueueJob({ type: "script", projectId, targetId: id, provider: engine.claude ? engine.provider.id : "demo", payload: { mode: "generate" }, maxAttempts: SCRIPT_MAX_ATTEMPTS });
  })();
  touchProject(projectId);
  return toScriptDTO(getScriptRowById(id)!);
}

/** 피드백 반영 시작 (POST). 지금 글(baseVersion)을 기준으로 AI 가 두 원고를 고친다 — AI 연결이 필요하다 */
export function startScriptFeedback(projectId: string, input: { feedback: string; baseVersion: number }): ScriptDTO {
  requireProject(projectId);
  const row = getScriptRow(projectId);
  if (!row || (!row.shootingScript.trim() && !row.article.trim())) {
    throw new AppError("NO_SCRIPT", "아직 원고가 없어요. 먼저 원고를 만들어 주세요.", { status: 400 });
  }
  const feedback = input.feedback.trim().slice(0, FEEDBACK_MAX_CHARS);
  if (!feedback) throw new AppError("NO_FEEDBACK", "고칠 방향을 ‘내 피드백’에 적어 주세요.", { status: 400 });
  const engine = scriptEngine();
  if (!engine.claude) {
    throw new AppError("AI_NOT_CONFIGURED", "피드백 반영은 AI 연결 후 쓸 수 있어요. 지금은 원고를 직접 고칠 수 있어요.", { status: 400, detail: engine.provider.notConfiguredReason ?? "관리자: Claude API 키(ANTHROPIC_API_KEY) 연결 필요" });
  }
  const now = Date.now();
  getSqlite().transaction(() => {
    const latest = getScriptRowById(row.id)!;
    assertNotGenerating(latest);
    if (input.baseVersion !== latest.version) throw conflict(input.baseVersion, latest.version);
    getDb()
      .update(scripts)
      .set({ status: "generating", feedback, errorCode: null, errorMessage: null, version: latest.version + 1, updatedAt: now })
      .where(eq(scripts.id, row.id))
      .run();
    enqueueJob({ type: "script", projectId, targetId: row.id, provider: engine.provider.id, payload: { mode: "feedback", feedback }, maxAttempts: SCRIPT_MAX_ATTEMPTS });
  })();
  touchProject(projectId);
  return toScriptDTO(getScriptRowById(row.id)!);
}

export const SaveScriptSchema = z
  .object({
    baseVersion: z.number().int().min(1),
    shootingScript: z.string().max(SCRIPT_MAX_CHARS).optional(),
    article: z.string().max(SCRIPT_MAX_CHARS).optional(),
    feedback: z.string().max(FEEDBACK_MAX_CHARS).optional(),
    deliveryNote: z.string().max(NOTE_MAX_CHARS).optional(),
    recipients: z.object({ guest: z.string().max(320), channel: z.string().max(320) }).partial().optional(),
    approved: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== "baseVersion"), { message: "저장할 내용이 필요해요." });

export type SaveScriptInput = z.infer<typeof SaveScriptSchema>;

/**
 * 담당자 저장 (PATCH, 자동 저장). baseVersion 이 다르면 409. 만드는 중에는 저장할 수 없다(새 AI 결과와 섞이지 않도록).
 * 원고 글이 바뀌면 승인이 풀린다(기록: 승인 풀림). approved 로 승인·해제.
 */
export function saveScriptEdits(projectId: string, input: SaveScriptInput): ScriptDTO {
  const row = getScriptRow(projectId);
  if (!row) throw new AppError("NOT_FOUND", "아직 원고가 없어요. 먼저 원고를 만들어 주세요.", { status: 404 });
  assertNotGenerating(row);
  if (row.status === "generating") {
    // 작업 없이 '만드는 중'에 남은 행 — 저장은 허용하고 상태를 되돌린다
    row.status = row.shootingScript || row.article ? "ready" : "failed";
  }
  if (input.baseVersion !== row.version) throw conflict(input.baseVersion, row.version);

  const now = Date.now();
  const shootingScript = input.shootingScript ?? row.shootingScript;
  const article = input.article ?? row.article;
  const textChanged = shootingScript !== row.shootingScript || article !== row.article;
  let approvedAt = row.approvedAt;
  const logs: Array<{ kind: "approved" | "unapproved"; detail: string }> = [];
  if (textChanged && approvedAt !== null && input.approved !== true) {
    approvedAt = null;
    logs.push({ kind: "unapproved", detail: "원고를 고쳤어요" });
  }
  if (input.approved === true && (approvedAt === null || textChanged)) {
    if (!shootingScript.trim() && !article.trim()) throw new AppError("NO_SCRIPT", "승인할 원고가 없어요.", { status: 400 });
    approvedAt = now;
    logs.push({ kind: "approved", detail: "" });
  } else if (input.approved === false && approvedAt !== null) {
    approvedAt = null;
    logs.push({ kind: "unapproved", detail: "승인을 해제했어요" });
  }
  const recipients: ScriptRecipients = input.recipients ? normalizeRecipients({ ...normalizeRecipients(row.recipients), ...input.recipients }) : normalizeRecipients(row.recipients);

  const res = getDb()
    .update(scripts)
    .set({
      status: row.status,
      shootingScript,
      article,
      feedback: input.feedback ?? row.feedback,
      deliveryNote: input.deliveryNote ?? row.deliveryNote,
      recipients,
      approvedAt,
      version: row.version + 1,
      updatedAt: now,
    })
    .where(and(eq(scripts.id, row.id), eq(scripts.version, input.baseVersion)))
    .run();
  if (res.changes === 0) throw conflict(input.baseVersion, row.version + 1);
  for (const l of logs) appendDeliveryLog(projectId, l.kind, l.detail);
  if (logs.some((l) => l.kind === "approved")) {
    logEvent({ projectId, type: "script.approved", level: "success", message: "원고를 승인했어요" });
  }
  touchProject(projectId);
  return toScriptDTO(getScriptRowById(row.id)!);
}

/** 원고 승인 상태 읽기 — 내보내기·보내기 단계가 '승인한 것만' 확인할 때 쓴다 */
export function getScriptApproval(projectId: string): ScriptApproval {
  const row = getScriptRow(projectId);
  if (!row) return { approved: false, approvedAt: null, version: null };
  return { approved: row.approvedAt !== null, approvedAt: row.approvedAt, version: row.version };
}

/** 승인된 원고가 있어야 내보내기·보내기를 할 수 있다 */
export function requireApprovedScript(projectId: string): ScriptRow {
  const row = getScriptRow(projectId);
  if (!row || (!row.shootingScript.trim() && !row.article.trim())) throw new AppError("NO_SCRIPT", "아직 원고가 없어요. 먼저 원고를 만들어 주세요.", { status: 400 });
  if (row.status === "generating" && hasActiveJob({ type: "script", targetId: row.id })) {
    throw new AppError("SCRIPT_GENERATING", "원고를 만드는 중이에요. 끝난 뒤 다시 시도해 주세요.", { status: 409 });
  }
  if (row.approvedAt === null) throw new AppError("SCRIPT_NOT_APPROVED", "원고를 확인하고 승인하면 내려받거나 보낼 수 있어요.", { status: 400 });
  return row;
}

/** 작업 실패: 이전 원고는 그대로 두고 사유를 남긴다 */
export function markScriptFailed(id: string, err: { code: string; message: string }): void {
  getDb().update(scripts).set({ status: "failed", errorCode: err.code, errorMessage: err.message, updatedAt: Date.now() }).where(eq(scripts.id, id)).run();
}
