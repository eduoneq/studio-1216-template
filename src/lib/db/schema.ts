/**
 * 스튜디오1216 데이터 모델 (SQLite / Drizzle ORM)
 *
 * 모든 시각은 epoch milliseconds(INTEGER). 파일 경로는 DATA_DIR 기준 상대 경로만 저장한다.
 * 기능 ID 매핑:
 *  - S12-F01  projects, media_files
 *  - S12-F02  jobs(type=transcribe), transcripts
 *  - S12-F03  transcript_segments, transcript_revisions
 *  - S12-F04  ai_drafts
 *  - S12-F05  qa_entries
 *  - S12-F06  exports
 *  - Higgsfield 비주얼  visuals
 */
import { sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type {
  DraftContent,
  DraftReviewState,
  ExportFormat,
  ExportScope,
  JobStatus,
  JobType,
  LiveMarker,
  MediaKind,
  PreInterviewNoteContent,
  MediaSource,
  MediaStatus,
  QaAnswer,
  QaCitation,
  SourceRef,
  TranscriptSource,
  VisualKind,
  VisualSourceKind,
  VisualStatus,
} from "@/lib/types";
import type { SilenceCache } from "@/lib/media/silence/options";
import type { MailProviderId } from "@/lib/mail/catalog";
import type { GuestConsentBy, GuestStage, MetricKind, PreRequestSource, PreRequestStatus } from "@/lib/types";

const createdAt = integer("created_at").notNull();
const updatedAt = integer("updated_at").notNull();

export const projects = sqliteTable(
  "projects",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    interviewee: text("interviewee").notNull().default(""),
    interviewer: text("interviewer").notNull().default(""),
    /** YYYY-MM-DD */
    interviewDate: text("interview_date"),
    tags: text("tags", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /** STT 용어 힌트(고유명사·전문용어). 전사 요청의 prompt 로 전달된다. */
    glossary: text("glossary").notNull().default(""),
    /** Higgsfield 로 생성한 커버(visuals.id) */
    coverVisualId: text("cover_visual_id"),
    /** 기본 제공 브랜드 커버 키(public/brand) */
    coverPreset: text("cover_preset"),
    createdAt,
    updatedAt,
  },
  (t) => [index("projects_updated_idx").on(t.updatedAt)],
);

export const mediaFiles = sqliteTable(
  "media_files",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    originalName: text("original_name").notNull(),
    ext: text("ext").notNull().default(""),
    mimeType: text("mime_type").notNull().default("application/octet-stream"),
    sizeBytes: integer("size_bytes").notNull().default(0),
    uploadedBytes: integer("uploaded_bytes").notNull().default(0),
    kind: text("kind").$type<MediaKind>().notNull().default("unknown"),
    status: text("status").$type<MediaStatus>().notNull().default("pending"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    errorDetail: text("error_detail"),
    /** 원본 파일 (DATA_DIR 기준 상대 경로) */
    storagePath: text("storage_path"),
    /** 추출된 16kHz mono 오디오 (mp3) */
    audioPath: text("audio_path"),
    /** 파형 피크 JSON */
    peaksPath: text("peaks_path"),
    durationMs: integer("duration_ms"),
    audioCodec: text("audio_codec"),
    videoCodec: text("video_codec"),
    width: integer("width"),
    height: integer("height"),
    sampleRate: integer("sample_rate"),
    channels: integer("channels"),
    /** 목록 정렬용 */
    position: integer("position").notNull().default(0),
    /** 어디서 왔나: upload(파일 올리기) · live(바로 녹음) */
    source: text("source").$type<MediaSource>().notNull().default("upload"),
    /** 바로 녹음 중 '이 질문으로'를 누른 시각 — 받아쓰기 뒤 전사문에 '질문' 구간으로 들어간다 */
    liveMarkers: text("live_markers", { mode: "json" }).$type<LiveMarker[]>(),
    /** 영상 프레임레이트(초당 프레임) — 무음 빼기 컷 목록·영상용 */
    frameRate: real("frame_rate"),
    /** 무음 빼기 분석 결과: 민감도(dB)별 무음 목록 */
    silenceCache: text("silence_cache", { mode: "json" }).$type<SilenceCache>(),
    createdAt,
    updatedAt,
  },
  (t) => [index("media_project_idx").on(t.projectId, t.position)],
);

export const jobs = sqliteTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    type: text("type").$type<JobType>().notNull(),
    projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
    mediaId: text("media_id").references(() => mediaFiles.id, { onDelete: "cascade" }),
    /** 대상 레코드(ai_drafts.id / qa_entries.id / visuals.id 등) */
    targetId: text("target_id"),
    status: text("status").$type<JobStatus>().notNull().default("queued"),
    provider: text("provider"),
    /** 0..1 */
    progress: real("progress").notNull().default(0),
    /** 사용자에게 보여줄 현재 단계 (예: "오디오 추출 중", "2/5 구간 전사 중") */
    stage: text("stage"),
    payload: text("payload", { mode: "json" }).$type<Record<string, unknown>>().notNull().default(sql`'{}'`),
    result: text("result", { mode: "json" }).$type<Record<string, unknown> | null>(),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    errorDetail: text("error_detail"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(1),
    /** 재시도 대기(epoch ms). 이 시각 이전에는 집어가지 않는다. */
    runAfter: integer("run_after").notNull().default(0),
    /** 외부 작업 ID (예: Higgsfield request_id) — 서버 재시작 후 재개에 사용 */
    externalId: text("external_id"),
    idempotencyKey: text("idempotency_key"),
    /** 브라우저 전사처럼 클라이언트가 진행하는 작업의 생존 신호 */
    heartbeatAt: integer("heartbeat_at"),
    startedAt: integer("started_at"),
    finishedAt: integer("finished_at"),
    createdAt,
    updatedAt,
  },
  (t) => [
    index("jobs_status_idx").on(t.status, t.type, t.runAfter),
    index("jobs_project_idx").on(t.projectId, t.createdAt),
    index("jobs_media_idx").on(t.mediaId, t.createdAt),
  ],
);

export const transcripts = sqliteTable(
  "transcripts",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    mediaId: text("media_id")
      .notNull()
      .references(() => mediaFiles.id, { onDelete: "cascade" }),
    source: text("source").$type<TranscriptSource>().notNull(),
    provider: text("provider").notNull(),
    model: text("model"),
    language: text("language"),
    /** 데모 제공자가 만든 전사(실제 음성 인식 결과 아님) */
    isDemo: integer("is_demo", { mode: "boolean" }).notNull().default(false),
    /** 저장할 때마다 1씩 증가 (낙관적 동시성 제어) */
    version: integer("version").notNull().default(1),
    /** 문장별 시간 정보 제공 여부 */
    hasTimestamps: integer("has_timestamps", { mode: "boolean" }).notNull().default(true),
    durationMs: integer("duration_ms"),
    createdAt,
    updatedAt,
  },
  (t) => [uniqueIndex("transcripts_media_uq").on(t.mediaId), index("transcripts_project_idx").on(t.projectId)],
);

export const transcriptSegments = sqliteTable(
  "transcript_segments",
  {
    id: text("id").primaryKey(),
    transcriptId: text("transcript_id")
      .notNull()
      .references(() => transcripts.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    startMs: integer("start_ms"),
    endMs: integer("end_ms"),
    speaker: text("speaker"),
    text: text("text").notNull(),
    confidence: real("confidence"),
    /** 사람이 수정한 문장 */
    edited: integer("edited", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [index("segments_transcript_idx").on(t.transcriptId, t.idx)],
);

export const transcriptRevisions = sqliteTable(
  "transcript_revisions",
  {
    id: text("id").primaryKey(),
    transcriptId: text("transcript_id")
      .notNull()
      .references(() => transcripts.id, { onDelete: "cascade" }),
    /** 이 스냅샷이 나타내는 transcripts.version */
    version: integer("version").notNull(),
    reason: text("reason").$type<"save" | "retranscribe" | "restore" | "initial">().notNull(),
    segments: text("segments", { mode: "json" })
      .$type<
        Array<{ id: string; startMs: number | null; endMs: number | null; speaker: string | null; text: string; edited: boolean }>
      >()
      .notNull(),
    createdAt,
  },
  (t) => [index("revisions_transcript_idx").on(t.transcriptId, t.version)],
);

export const aiDrafts = sqliteTable(
  "ai_drafts",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    status: text("status").$type<"generating" | "ready" | "failed">().notNull().default("generating"),
    /** 담당자가 검토·수정한 현재 내용 */
    content: text("content", { mode: "json" }).$type<DraftContent>().notNull(),
    /** AI 가 생성한 원본(비교·되돌리기용) */
    generatedContent: text("generated_content", { mode: "json" }).$type<DraftContent | null>(),
    review: text("review", { mode: "json" }).$type<DraftReviewState>().notNull(),
    /** 생성에 사용한 전사본과 버전 */
    sources: text("sources", { mode: "json" }).$type<SourceRef[]>().notNull().default(sql`'[]'`),
    provider: text("provider"),
    model: text("model"),
    isDemo: integer("is_demo", { mode: "boolean" }).notNull().default(false),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    /** 저장할 때마다 증가 */
    version: integer("version").notNull().default(1),
    generatedAt: integer("generated_at"),
    createdAt,
    updatedAt,
  },
  (t) => [uniqueIndex("drafts_project_uq").on(t.projectId)],
);

export const qaEntries = sqliteTable(
  "qa_entries",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    /** 버튼형 질의 키(프리셋) — 자유 질문이면 null */
    presetKey: text("preset_key"),
    status: text("status").$type<"queued" | "processing" | "completed" | "failed">().notNull().default("queued"),
    answer: text("answer", { mode: "json" }).$type<QaAnswer | null>(),
    answerText: text("answer_text"),
    citations: text("citations", { mode: "json" }).$type<QaCitation[]>().notNull().default(sql`'[]'`),
    sources: text("sources", { mode: "json" }).$type<SourceRef[]>().notNull().default(sql`'[]'`),
    provider: text("provider"),
    model: text("model"),
    isDemo: integer("is_demo", { mode: "boolean" }).notNull().default(false),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    createdAt,
    updatedAt,
  },
  (t) => [index("qa_project_idx").on(t.projectId, t.createdAt)],
);

export const exportsTable = sqliteTable(
  "exports",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    mediaId: text("media_id").references(() => mediaFiles.id, { onDelete: "set null" }),
    format: text("format").$type<ExportFormat>().notNull(),
    scope: text("scope").$type<ExportScope>().notNull(),
    title: text("title").notNull(),
    fileName: text("file_name").notNull(),
    storagePath: text("storage_path").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    options: text("options", { mode: "json" }).$type<Record<string, unknown>>().notNull().default(sql`'{}'`),
    sources: text("sources", { mode: "json" }).$type<SourceRef[]>().notNull().default(sql`'[]'`),
    createdAt,
  },
  (t) => [index("exports_project_idx").on(t.projectId, t.createdAt)],
);

export const visuals = sqliteTable(
  "visuals",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind").$type<VisualKind>().notNull(),
    status: text("status").$type<VisualStatus>().notNull().default("queued"),
    provider: text("provider").notNull().default("higgsfield"),
    /** Higgsfield endpoint id (예: recraft/v4.1/text-to-image) */
    model: text("model"),
    prompt: text("prompt").notNull().default(""),
    params: text("params", { mode: "json" }).$type<Record<string, unknown>>().notNull().default(sql`'{}'`),
    /** motion: 원본 이미지 visual / quote_card: 핵심 발언 id */
    sourceVisualId: text("source_visual_id"),
    quoteId: text("quote_id"),
    requestId: text("request_id"),
    outputPath: text("output_path"),
    outputMime: text("output_mime"),
    width: integer("width"),
    height: integer("height"),
    durationMs: integer("duration_ms"),
    costEstimateUsd: text("cost_estimate_usd"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    /** 비주얼 출처 종류(quote·shortform·article·pre_quote·manual) — 없으면 예전 행(정리 핵심 발언 또는 출처 없음) */
    sourceKind: text("source_kind").$type<VisualSourceKind | "manual">(),
    /** 출처 항목 id (숏폼 후보·기사·핵심 발언 id) */
    sourceId: text("source_id"),
    /** 채널 슬러그(hagojob·booktalk·woorijip) */
    channel: text("channel"),
    createdAt,
    updatedAt,
  },
  (t) => [index("visuals_project_idx").on(t.projectId, t.createdAt)],
);

/** 프로젝트 활동 기록 (대시보드 "최근 활동") */
export const events = sqliteTable(
  "events",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
    mediaId: text("media_id"),
    type: text("type").notNull(),
    message: text("message").notNull(),
    level: text("level").$type<"info" | "success" | "warning" | "error">().notNull().default("info"),
    data: text("data", { mode: "json" }).$type<Record<string, unknown>>().notNull().default(sql`'{}'`),
    createdAt,
  },
  (t) => [index("events_created_idx").on(t.createdAt), index("events_project_idx").on(t.projectId, t.createdAt)],
);

export const interviewSessions = sqliteTable(
  "interview_sessions",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    intro: text("intro").notNull().default(""),
    followupEnabled: integer("followup_enabled", { mode: "boolean" }).notNull().default(false),
    followupMax: integer("followup_max").notNull().default(1),
    /** 방식: video(화상 답변, 기본) · pre(사전 인터뷰 — 출연자가 휴대폰에서 글·말로 답한다) */
    mode: text("mode").$type<"video" | "pre">().notNull().default("video"),
    /** 사전 인터뷰: 링크를 처음 만들 때 복사해 고정한 채널(이후 바꿀 수 없다) */
    channelName: text("channel_name"),
    channelSlug: text("channel_slug"),
    channelEmail: text("channel_email"),
    /** 사전 인터뷰: '질문 순서와 문구를 검수했어요' 체크 시각 — 질문을 고치면 풀린다 */
    reviewedAt: integer("reviewed_at"),
    createdAt,
    updatedAt,
  },
  (t) => [index("interview_sessions_project_idx").on(t.projectId, t.createdAt)],
);

export const interviewQuestions = sqliteTable(
  "interview_questions",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => interviewSessions.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    prompt: text("prompt").notNull(),
    limitSec: integer("limit_sec").notNull(),
  },
  (t) => [index("interview_questions_session_idx").on(t.sessionId, t.position)],
);

export const interviewInvites = sqliteTable(
  "interview_invites",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => interviewSessions.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    expiresAt: integer("expires_at").notNull(),
    /** null 이면 횟수 제한 없음 */
    maxUses: integer("max_uses"),
    useCount: integer("use_count").notNull().default(0),
    /** 사전 인터뷰: 출연자 화면에 미리 채울 이름·원고 받을 이메일 */
    respondentName: text("respondent_name"),
    respondentEmail: text("respondent_email"),
    /** 사전 인터뷰: '링크 다시 만들기'로 무효가 된 시각 */
    revokedAt: integer("revoked_at"),
    /** 사전 인터뷰: 담당자가 링크·안내 문구를 복사(보내기)한 시각 */
    sharedAt: integer("shared_at"),
    createdAt,
  },
  (t) => [uniqueIndex("interview_invites_token_uq").on(t.token), index("interview_invites_session_idx").on(t.sessionId)],
);

export const interviewRuns = sqliteTable(
  "interview_runs",
  {
    id: text("id").primaryKey(),
    inviteId: text("invite_id")
      .notNull()
      .references(() => interviewInvites.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => interviewSessions.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    consentedAt: integer("consented_at").notNull(),
    status: text("status").$type<"in_progress" | "completed">().notNull().default("in_progress"),
    startedAt: integer("started_at").notNull(),
    completedAt: integer("completed_at"),
    /** 사전 인터뷰: 원고 받을 이메일(출연자가 마지막 단계에서 확인) */
    manuscriptEmail: text("manuscript_email"),
    /** 사전 인터뷰: 마지막으로 보던 단계(q:<질문 id> · f:<꼬리 질문 id> · confirm) — 같은 링크로 다시 열면 여기서 이어서 */
    lastStep: text("last_step"),
    lastSavedAt: integer("last_saved_at"),
  },
  (t) => [index("interview_runs_session_idx").on(t.sessionId, t.startedAt), index("interview_runs_project_idx").on(t.projectId)],
);

export const interviewAnswers = sqliteTable(
  "interview_answers",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => interviewRuns.id, { onDelete: "cascade" }),
    questionId: text("question_id").references(() => interviewQuestions.id, { onDelete: "set null" }),
    position: integer("position").notNull(),
    kind: text("kind").$type<"script" | "followup">().notNull(),
    prompt: text("prompt").notNull(),
    limitSec: integer("limit_sec").notNull(),
    attempt: integer("attempt").notNull().default(1),
    mediaId: text("media_id").references(() => mediaFiles.id, { onDelete: "set null" }),
    createdAt,
    /** 사전 인터뷰: 글 답변(출연자가 적거나 말로 답해 받아쓴 글, 담당자가 고친 글) */
    answerText: text("answer_text"),
    skipped: integer("skipped", { mode: "boolean" }).notNull().default(false),
    /** 사전 인터뷰: '말로 답하기' 받아쓰기 결과 — 녹음은 저장하지 않는다 */
    speechStatus: text("speech_status").$type<"done" | "failed">(),
    answerUpdatedAt: integer("answer_updated_at"),
  },
  (t) => [index("interview_answers_run_idx").on(t.runId, t.position), index("interview_answers_media_idx").on(t.mediaId)],
);

export type ProjectRow = typeof projects.$inferSelect;
export type MediaRow = typeof mediaFiles.$inferSelect;
export type JobRow = typeof jobs.$inferSelect;
export type TranscriptRow = typeof transcripts.$inferSelect;
export type SegmentRow = typeof transcriptSegments.$inferSelect;
export type RevisionRow = typeof transcriptRevisions.$inferSelect;
export type DraftRow = typeof aiDrafts.$inferSelect;
export type QaRow = typeof qaEntries.$inferSelect;
export type ExportRow = typeof exportsTable.$inferSelect;
export type VisualRow = typeof visuals.$inferSelect;
export type EventRow = typeof events.$inferSelect;
/** 공개 사전 인터뷰 신청 (/interview). 음성 녹화 전에 주제·연락처·동의를 받는다. */
export const preInterviewRequests = sqliteTable(
  "pre_interview_requests",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    contact: text("contact").notNull(),
    organization: text("organization").notNull().default(""),
    role: text("role").notNull().default(""),
    topic: text("topic").notNull(),
    story: text("story").notNull(),
    scheduleNote: text("schedule_note").notNull().default(""),
    consentPersonalAt: integer("consent_personal_at").notNull(),
    consentVoiceAt: integer("consent_voice_at").notNull(),
    status: text("status").$type<PreRequestStatus>().notNull().default("received"),
    /** 원고 받을 주소 (연락처와 따로) — 0007 */
    email: text("email").notNull().default(""),
    /** 공개 링크(웹사이트·유튜브·인스타그램) 목록 — 0007 */
    links: text("links", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /** 신청 때 고른 채널(channels.id) — 0007 */
    channelId: text("channel_id"),
    /** 어디서 왔나: form(이 앱 /interview) · apply(출연 안내 페이지 → /api/public/apply) · staff(담당자 대신 입력) — 0007 */
    source: text("source").$type<PreRequestSource>().notNull().default("form"),
    createdAt,
    updatedAt,
  },
  (t) => [index("pre_interview_requests_created_idx").on(t.createdAt)],
);

export type InterviewSessionRow = typeof interviewSessions.$inferSelect;
export type InterviewQuestionRow = typeof interviewQuestions.$inferSelect;
export type InterviewInviteRow = typeof interviewInvites.$inferSelect;
export type InterviewRunRow = typeof interviewRuns.$inferSelect;
export type InterviewAnswerRow = typeof interviewAnswers.$inferSelect;
export type PreInterviewRequestRow = typeof preInterviewRequests.$inferSelect;

/** 과업1 준비 — 사전 리서치(인터뷰당 1개). 웹 검색으로 모은 출처와 보고서·질문지 초안, 담당자 수정본 */
export const research = sqliteTable(
  "research",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    status: text("status").$type<import("@/lib/types").ResearchStatus>().notNull().default("draft"),
    /** 담당자가 넣은 조사 입력 */
    input: text("input", { mode: "json" }).$type<import("@/lib/types").ResearchInput>().notNull(),
    /** 담당자가 고친 현재 내용 */
    content: text("content", { mode: "json" }).$type<import("@/lib/types").ResearchContent>().notNull(),
    /** AI 가 만든 원본 */
    generatedContent: text("generated_content", { mode: "json" }).$type<import("@/lib/types").ResearchContent | null>(),
    /** 공개자료 목록 (직접 넣은 자료 + 웹 검색 결과, 번호 1..N) */
    sources: text("sources", { mode: "json" }).$type<import("@/lib/types").ResearchSource[]>().notNull().default(sql`'[]'`),
    provider: text("provider"),
    model: text("model"),
    isDemo: integer("is_demo", { mode: "boolean" }).notNull().default(false),
    searchCount: integer("search_count").notNull().default(0),
    fetchCount: integer("fetch_count").notNull().default(0),
    /** 승인 시각 (null = 승인 전) — 리포트 · 질문지 */
    reportApprovedAt: integer("report_approved_at"),
    questionsApprovedAt: integer("questions_approved_at"),
    /** 진행 중이거나 마지막 작업의 종류 (report · questions) */
    target: text("target").$type<import("@/lib/types").ResearchTarget>(),
    /** 저장할 때마다 증가 (낙관적 동시성) */
    version: integer("version").notNull().default(1),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    generatedAt: integer("generated_at"),
    createdAt,
    updatedAt,
  },
  (t) => [uniqueIndex("research_project_uq").on(t.projectId)],
);

export type ResearchRow = typeof research.$inferSelect;

// ───────────────────────── 메일 보내기 · 공유 링크 (0006_delivery) ─────────────────────────

/** 메일 연결(SMTP) — 한 줄(id 'default'). 비밀번호는 AES-256-GCM 암호문만 저장한다(src/lib/mail/secret.ts) */
export const mailSettings = sqliteTable("mail_settings", {
  id: text("id").primaryKey(),
  provider: text("provider").$type<MailProviderId>().notNull(),
  host: text("host").notNull(),
  port: integer("port").notNull(),
  /** true = 처음부터 TLS(465), false = STARTTLS 필수(587) */
  secure: integer("secure", { mode: "boolean" }).notNull().default(true),
  username: text("username").notNull(),
  fromName: text("from_name").notNull().default(""),
  fromAddress: text("from_address").notNull(),
  passwordEnc: text("password_enc").notNull(),
  verifiedAt: integer("verified_at"),
  lastError: text("last_error"),
  updatedAt,
});

/** 공유 링크 — 로그인 없이 내보낸 파일 하나를 받는 주소. 토큰 원문은 저장하지 않고 sha256 만 둔다 */
export const shareLinks = sqliteTable(
  "share_links",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    exportId: text("export_id")
      .notNull()
      .references(() => exportsTable.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    expiresAt: integer("expires_at").notNull(),
    revokedAt: integer("revoked_at"),
    downloadCount: integer("download_count").notNull().default(0),
    lastDownloadedAt: integer("last_downloaded_at"),
    createdAt,
  },
  (t) => [uniqueIndex("share_links_token_uq").on(t.tokenHash), index("share_links_export_idx").on(t.exportId, t.createdAt)],
);

export type MailSettingsRow = typeof mailSettings.$inferSelect;
export type ShareLinkRow = typeof shareLinks.$inferSelect;

/** ④ 원고·전달 — 인터뷰당 1개. 촬영 대본·인터뷰 기사 초안(담당자 수정본)과 마지막 AI 결과, 승인, 전달 준비 */
export const scripts = sqliteTable(
  "scripts",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    status: text("status").$type<import("@/lib/types").ScriptStatus>().notNull().default("ready"),
    shootingScript: text("shooting_script").notNull().default(""),
    article: text("article").notNull().default(""),
    /** 마지막 AI 결과 — 사람이 고친 줄을 찾는 기준 */
    generatedShootingScript: text("generated_shooting_script"),
    generatedArticle: text("generated_article"),
    /** '내 피드백' 칸 */
    feedback: text("feedback").notNull().default(""),
    /** '메일에 덧붙일 말 (출연자에게)' */
    deliveryNote: text("delivery_note").notNull().default(""),
    /** 담당자가 직접 적은 받는 사람 */
    recipients: text("recipients", { mode: "json" }).$type<import("@/lib/types").ScriptRecipients>().notNull().default(sql`'{}'`),
    /** 인용 확인·사람이 고친 줄 보존 결과 */
    checks: text("checks", { mode: "json" }).$type<Partial<import("@/lib/types").ScriptChecks>>().notNull().default(sql`'{}'`),
    provider: text("provider"),
    model: text("model"),
    isDemo: integer("is_demo", { mode: "boolean" }).notNull().default(false),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    /** 저장할 때마다 증가 (버전 충돌 409) */
    version: integer("version").notNull().default(1),
    /** 승인 시각 — 원고를 고치면 null */
    approvedAt: integer("approved_at"),
    generatedAt: integer("generated_at"),
    /** 마지막으로 만든 구글 문서와 그때의 승인 시각 — 같은 승인의 원고면 메일 보내기에서 그 문서를 쓴다 */
    googleDocId: text("google_doc_id"),
    googleDocUrl: text("google_doc_url"),
    googleDocApprovedAt: integer("google_doc_approved_at"),
    createdAt,
    updatedAt,
  },
  (t) => [uniqueIndex("scripts_project_uq").on(t.projectId)],
);

/** ④ 원고·전달 기록 — 피드백 반영·원고 만듦·내보내기·승인·구글 문서·메일 (시간순, seq 는 인터뷰 안 순번) */
export const deliveryLogs = sqliteTable(
  "delivery_logs",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    kind: text("kind").$type<import("@/lib/types").DeliveryLogKind>().notNull(),
    /** 메일 주소는 가려서 저장 */
    detail: text("detail").notNull().default(""),
    createdAt,
  },
  (t) => [index("delivery_logs_project_idx").on(t.projectId, t.seq)],
);

export type ScriptRow = typeof scripts.$inferSelect;
export type DeliveryLogRow = typeof deliveryLogs.$inferSelect;

// ───────────────────────── 구글 계정 연결 (0011_google) ─────────────────────────

/**
 * 구글 계정 연결 — 한 줄(id 'default'). 원고를 구글 문서로 만들고 Gmail 로 보낼 때 쓴다(src/lib/google).
 * refresh token 은 AES-256-GCM 암호문만 저장한다(src/lib/google/secret.ts). access token 은 저장하지 않는다.
 */
export const googleAccounts = sqliteTable("google_accounts", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  /** 구글 계정 고유 번호(OpenID sub) */
  sub: text("sub").notNull().default(""),
  /** 허용된 범위(공백 구분 문자열을 나눈 목록) */
  scopes: text("scopes", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
  refreshTokenEnc: text("refresh_token_enc").notNull(),
  /** connected = 쓸 수 있음, reconnect = 만료·취소·키 변경으로 다시 연결해야 함 */
  status: text("status").$type<"connected" | "reconnect">().notNull().default("connected"),
  problemCode: text("problem_code"),
  problemMessage: text("problem_message"),
  connectedAt: integer("connected_at").notNull(),
  lastUsedAt: integer("last_used_at"),
  updatedAt,
});

export type GoogleAccountRow = typeof googleAccounts.$inferSelect;

/** 채널 — 인터뷰 시리즈 이름(하고잡·북톡 …). 출연자 화면 머리·안내 메일·원고 제목에 들어간다 — 0007 */
export const channels = sqliteTable(
  "channels",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    /** 주소용 이름(?ch=hagojob). 만든 뒤에는 바꾸지 않는다 */
    slug: text("slug").notNull(),
    /** 문의 메일 */
    email: text("email").notNull().default(""),
    position: integer("position").notNull().default(0),
    isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
    createdAt,
    updatedAt,
  },
  (t) => [uniqueIndex("channels_slug_uq").on(t.slug)],
);

/** 프로젝트의 ① 출연자 정보 — 프로젝트 하나에 하나. 출연 확정 때 신청 내용이 옮겨진다 — 0007 */
export const guests = sqliteTable(
  "guests",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    requestId: text("request_id").references(() => preInterviewRequests.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    /** 연락처(전화). AI 에 보내지 않는다 */
    contact: text("contact").notNull().default(""),
    /** 원고 받을 주소. AI 에 보내지 않는다 */
    email: text("email").notNull().default(""),
    topic: text("topic").notNull().default(""),
    story: text("story").notNull().default(""),
    links: text("links", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    channelId: text("channel_id").references(() => channels.id, { onDelete: "set null" }),
    consentPersonalAt: integer("consent_personal_at"),
    consentRecordingAt: integer("consent_recording_at"),
    /** 동의를 누가 남겼나: applicant(신청서) · staff(담당자 기록) */
    consentBy: text("consent_by").$type<GuestConsentBy>(),
    stage: text("stage").$type<GuestStage>().notNull().default("pre_interview"),
    createdAt,
    updatedAt,
  },
  (t) => [uniqueIndex("guests_project_uq").on(t.projectId), index("guests_request_idx").on(t.requestId)],
);

/** 성과 기록 — 프로젝트·단계별 걸린 시간(분) — 0007 */
export const projectMetrics = sqliteTable(
  "project_metrics",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind").$type<MetricKind>().notNull(),
    minutes: integer("minutes").notNull(),
    updatedAt,
  },
  (t) => [uniqueIndex("project_metrics_project_kind_uq").on(t.projectId, t.kind)],
);

/** 성과 기록 기준값(도입 전, 분). 없으면 코드의 기본값 — 0007 */
export const metricBaselines = sqliteTable("metric_baselines", {
  kind: text("kind").$type<MetricKind>().primaryKey(),
  minutes: integer("minutes").notNull(),
  updatedAt,
});

/** 공개 신청 횟수 제한(고정 창). bucket = 접속 주소 해시 + 시간 창 — 0007 */
export const applyRateLimits = sqliteTable(
  "apply_rate_limits",
  {
    bucket: text("bucket").primaryKey(),
    count: integer("count").notNull().default(0),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [index("apply_rate_limits_expires_idx").on(t.expiresAt)],
);

export type ChannelRow = typeof channels.$inferSelect;
export type GuestRow = typeof guests.$inferSelect;
export type ProjectMetricRow = typeof projectMetrics.$inferSelect;

// ───────────────────────── 사전 인터뷰 노트 (0008_pre_interview) ─────────────────────────

/** 사전 인터뷰 노트(인터뷰당 하나) — 자유 녹취와 AI 초안(요약·핵심 발언·본 촬영 추가 질문), 담당자 승인 */
export const preInterviewNotes = sqliteTable(
  "pre_interview_notes",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    status: text("status").$type<"idle" | "generating" | "ready" | "failed">().notNull().default("idle"),
    /** 담당자가 고친 현재 노트 */
    content: text("content", { mode: "json" }).$type<PreInterviewNoteContent | null>(),
    /** AI(또는 데모 규칙)가 만든 원본 */
    generatedContent: text("generated_content", { mode: "json" }).$type<PreInterviewNoteContent | null>(),
    /** 자유 녹취(질문 없이 받아쓰기·붙여넣기) */
    freeText: text("free_text").notNull().default(""),
    provider: text("provider"),
    model: text("model"),
    isDemo: integer("is_demo", { mode: "boolean" }).notNull().default(false),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    /** '전사와 인용을 확인했고 노트를 승인합니다' 체크 시각 — 노트를 고치면 풀린다 */
    approvedAt: integer("approved_at"),
    version: integer("version").notNull().default(1),
    generatedAt: integer("generated_at"),
    createdAt,
    updatedAt,
  },
  (t) => [uniqueIndex("pre_interview_notes_project_uq").on(t.projectId)],
);

export type PreInterviewNoteRow = typeof preInterviewNotes.$inferSelect;

/**
 * 촬영본 편집 (녹음당 1행) — 자막 줄 단위 편집 목록 · AI 표시 · 숏폼 후보 · 텍스트 원고 · 승인.
 * 행이 없으면 화면은 전사문에서 바로 만든 목록을 보여 주고, 처음 바꿀 때 저장한다.
 */
export const mediaEdits = sqliteTable(
  "media_edits",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    mediaId: text("media_id")
      .notNull()
      .references(() => mediaFiles.id, { onDelete: "cascade" }),
    /** transcript: 전사문 문장 / import: 불러온 SRT·TXT */
    source: text("source").$type<"transcript" | "import">().notNull().default("transcript"),
    sourceName: text("source_name"),
    transcriptId: text("transcript_id"),
    transcriptVersion: integer("transcript_version"),
    /** EditLine[] */
    lines: text("lines", { mode: "json" }).$type<unknown[]>().notNull().default(sql`'[]'`),
    /** 목록을 새로 만들 때마다 증가 (AI 결과를 맞춰 보는 기준) */
    linesRev: integer("lines_rev").notNull().default(1),
    /** 불필요 구간 찾기 결과 정보 */
    cutMeta: text("cut_meta", { mode: "json" }).$type<Record<string, unknown> | null>(),
    highlights: text("highlights", { mode: "json" }).$type<unknown[]>().notNull().default(sql`'[]'`),
    highlightsMeta: text("highlights_meta", { mode: "json" }).$type<Record<string, unknown> | null>(),
    /** { blog, newsletter, thread } */
    scripts: text("scripts", { mode: "json" }).$type<Record<string, string> | null>(),
    scriptsMeta: text("scripts_meta", { mode: "json" }).$type<Record<string, unknown> | null>(),
    /** 원고를 저장할 때마다 증가 (다른 곳에서 먼저 저장했는지 확인) */
    scriptsVersion: integer("scripts_version").notNull().default(0),
    cutApprovedAt: integer("cut_approved_at"),
    highlightsApprovedAt: integer("highlights_approved_at"),
    scriptsApprovedAt: integer("scripts_approved_at"),
    /** 저장할 때마다 증가 */
    version: integer("version").notNull().default(1),
    createdAt,
    updatedAt,
  },
  (t) => [uniqueIndex("media_edits_media_uq").on(t.mediaId), index("media_edits_project_idx").on(t.projectId)],
);

export type MediaEditRow = typeof mediaEdits.$inferSelect;
