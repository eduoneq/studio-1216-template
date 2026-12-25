/**
 * 서버·클라이언트가 공유하는 도메인 타입과 API DTO.
 * (DB 행 타입은 src/lib/db/schema.ts — DTO 는 JSON 직렬화 가능한 형태)
 */

// ───────────────────────── 공통 ─────────────────────────

export type ISODate = string; // YYYY-MM-DD

/** 전사 구간 참조. AI 초안·질의 출처가 원문 구간으로 이동할 때 쓴다. */
export interface SegmentRef {
  mediaId: string;
  segmentId: string;
  /** 생성 시점의 시작 시각(구간이 이후 수정·삭제되어도 시간으로 이동 가능) */
  startMs: number | null;
  endMs: number | null;
}

/** AI 결과물이 어떤 전사본(버전)을 근거로 만들어졌는지 */
export interface SourceRef {
  mediaId: string;
  transcriptId: string;
  version: number;
  /**
   * 생성 시점에 이 전사본이 데모 전사(실제 음성 인식 아님)였는지 — AI 초안·근거 질의의 근거에 기록한다.
   * 나중에 실제 STT 로 다시 전사해도 이 결과의 데모 여부는 바뀌지 않는다.
   * 없으면(예전 기록) 현재 전사본 상태로 판단한다 (`basedOnDemoSources`, src/lib/ai/shared.ts).
   */
  isDemo?: boolean;
}

// ───────────────────────── S12-F01 프로젝트·파일 ─────────────────────────

export type MediaKind = "audio" | "video" | "unknown";

/**
 * pending    : 업로드 슬롯 생성됨(아직 바이트 없음)
 * uploading  : 업로드 진행 중
 * processing : 업로드 완료 → 분석(ffprobe)·오디오 추출 중
 * ready      : 전사 가능
 * failed     : 실패 (errorMessage 에 사유)
 */
export type MediaStatus = "pending" | "uploading" | "processing" | "ready" | "failed";

/** 녹음이 들어온 길: upload(파일 올리기) · live(녹음 탭에서 바로 녹음) */
export type MediaSource = "upload" | "live";

/** 바로 녹음 중 질문을 표시한 시각(녹음 시작부터 ms)과 질문 문장 */
export interface LiveMarker {
  atMs: number;
  text: string;
}

export interface ProjectDTO {
  id: string;
  title: string;
  description: string;
  interviewee: string;
  interviewer: string;
  interviewDate: ISODate | null;
  tags: string[];
  glossary: string;
  coverVisualId: string | null;
  coverPreset: string | null;
  /** 표시용 커버 URL (생성 커버 > 프리셋 > 기본값) */
  coverUrl: string;
  createdAt: number;
  updatedAt: number;
  stats: ProjectStats;
}

export interface ProjectStats {
  mediaCount: number;
  failedMediaCount: number;
  transcribedCount: number;
  /** 최신 전사 작업이 실패한 채(그 뒤 전사본 없음) 남은 파일 수 */
  failedTranscriptionCount: number;
  /** 올리는 중·준비 중(분석·오디오 추출)인 녹음 수 */
  processingCount: number;
  /** 최신 받아쓰기 작업이 기다리는 중·받아쓰는 중인 녹음 수 (브라우저 Whisper 포함) */
  transcribingCount: number;
  totalDurationMs: number;
  draftStatus: "none" | "generating" | "ready" | "reviewed" | "failed";
  /** 질의 기록 전체(대기·처리 중·완료·실패 포함) */
  qaCount: number;
  /** 답변이 완료된 질의 수 */
  qaCompletedCount: number;
  /** 실패한 질의 수 */
  qaFailedCount: number;
  exportCount: number;
}

export interface MediaDTO {
  id: string;
  projectId: string;
  originalName: string;
  ext: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBytes: number;
  kind: MediaKind;
  status: MediaStatus;
  error: ErrorInfo | null;
  durationMs: number | null;
  audioCodec: string | null;
  videoCodec: string | null;
  width: number | null;
  height: number | null;
  hasAudio: boolean;
  hasPeaks: boolean;
  position: number;
  /** upload(파일 올리기) · live(바로 녹음) */
  source: MediaSource;
  /** 바로 녹음에서 표시한 질문 수 */
  markerCount: number;
  /** 영상 프레임레이트(초당 프레임, 무음 빼기 컷 목록용) — 모르면 null */
  frameRate: number | null;
  createdAt: number;
  updatedAt: number;
  /** 업로드 후 분석·오디오 추출 작업(최신) */
  processingJob: JobDTO | null;
  /** 최신 전사 작업과 전사본 요약 (S12-F02) */
  transcription: TranscriptionState;
}

export interface ErrorInfo {
  code: string;
  message: string;
  detail?: string | null;
}

// ───────────────────────── 작업(Job) ─────────────────────────

export type JobType = "media_process" | "transcribe" | "ai_drafts" | "qa" | "visual" | "research" | "media_cut" | "pre_interview_note" | "script" | "edit_ai";
export type JobStatus = "queued" | "processing" | "completed" | "failed" | "canceled";

export interface JobDTO {
  id: string;
  type: JobType;
  projectId: string | null;
  mediaId: string | null;
  targetId: string | null;
  status: JobStatus;
  provider: string | null;
  progress: number;
  stage: string | null;
  error: ErrorInfo | null;
  attempts: number;
  maxAttempts: number;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  updatedAt: number;
}

// ───────────────────────── S12-F02 전사 ─────────────────────────

/** 서버 제공자 id: "openai"(OpenAI 호환 STT), "demo" / 클라이언트: "browser"(transformers.js Whisper) */
export type SttProviderId = "openai" | "browser" | "demo";

export type TranscriptSource = "stt" | "browser" | "demo" | "manual";

export type TranscriptionStatus = "none" | "queued" | "processing" | "completed" | "failed" | "canceled";

export interface TranscriptionState {
  status: TranscriptionStatus;
  job: JobDTO | null;
  transcript: TranscriptSummary | null;
}

export interface TranscriptSummary {
  id: string;
  provider: string;
  model: string | null;
  language: string | null;
  isDemo: boolean;
  version: number;
  segmentCount: number;
  hasTimestamps: boolean;
  updatedAt: number;
}

// ───────────────────────── S12-F03 전사 편집 ─────────────────────────

export interface SegmentDTO {
  id: string;
  idx: number;
  startMs: number | null;
  endMs: number | null;
  speaker: string | null;
  text: string;
  confidence: number | null;
  edited: boolean;
}

export interface TranscriptDTO extends TranscriptSummary {
  mediaId: string;
  projectId: string;
  source: TranscriptSource;
  durationMs: number | null;
  createdAt: number;
  segments: SegmentDTO[];
}

/** 저장 요청: 전체 구간 목록 + 기준 버전(동시 수정 충돌 감지) */
export interface SaveTranscriptInput {
  baseVersion: number;
  segments: Array<{
    /** 기존 구간 id(유지) 또는 생략(신규) */
    id?: string;
    startMs: number | null;
    endMs: number | null;
    speaker: string | null;
    text: string;
  }>;
}

export interface RevisionDTO {
  id: string;
  version: number;
  reason: "save" | "retranscribe" | "restore" | "initial";
  segmentCount: number;
  createdAt: number;
}

// ───────────────────────── S12-F04 AI 초안 ─────────────────────────

export interface DraftSummary {
  /** 한 줄 요약 */
  headline: string;
  /** 3~6문장 개요 */
  overview: string;
  keyPoints: Array<{ id: string; text: string; refs: SegmentRef[] }>;
  topics: string[];
}

export interface DraftKeyQuote {
  id: string;
  quote: string;
  speaker: string | null;
  /** 왜 핵심 발언인지 / 맥락 */
  context: string;
  refs: SegmentRef[];
}

export type QuestionCategory = "deepen" | "clarify" | "verify" | "new";

export interface DraftQuestion {
  id: string;
  question: string;
  category: QuestionCategory;
  /** 질문 의도·근거 */
  rationale: string;
  refs: SegmentRef[];
}

export interface DraftContent {
  summary: DraftSummary | null;
  keyQuotes: DraftKeyQuote[];
  questionnaire: DraftQuestion[];
}

export type DraftSection = "summary" | "keyQuotes" | "questionnaire";

/** 섹션별 검토 상태 — "AI 초안 → 담당자 검토 완료" */
export type DraftReviewState = Record<DraftSection, { reviewed: boolean; reviewedAt: number | null }>;

export interface DraftDTO {
  id: string;
  projectId: string;
  status: "generating" | "ready" | "failed";
  content: DraftContent;
  generatedContent: DraftContent | null;
  review: DraftReviewState;
  sources: SourceRef[];
  /** 근거 전사본이 생성 이후 수정되었는지 */
  stale: boolean;
  provider: string | null;
  model: string | null;
  /** 데모 제공자(규칙 기반)가 만든 초안 */
  isDemo: boolean;
  /** 근거 전사 중 데모 전사가 있다(생성 시점 기록 기준) — 화면·문서에 '데모'로 표시 */
  basedOnDemo: boolean;
  error: ErrorInfo | null;
  version: number;
  generatedAt: number | null;
  createdAt: number;
  updatedAt: number;
  job: JobDTO | null;
}

// ───────────────────────── S12-F05 근거 질의 ─────────────────────────

export interface QaCitation {
  mediaId: string;
  segmentIds: string[];
  startMs: number | null;
  endMs: number | null;
  /** 인용된 원문 */
  citedText: string;
  /** 표시용 라벨 (예: "인터뷰1.m4a · 03:12") */
  label: string;
}

/** 답변 본문: 문장 조각마다 출처를 붙인다 */
export interface QaAnswer {
  blocks: Array<{ text: string; citations: QaCitation[] }>;
}

export interface QaDTO {
  id: string;
  projectId: string;
  question: string;
  presetKey: string | null;
  status: "queued" | "processing" | "completed" | "failed";
  answer: QaAnswer | null;
  answerText: string | null;
  citations: QaCitation[];
  sources: SourceRef[];
  provider: string | null;
  model: string | null;
  /** 데모 제공자(규칙 기반)가 만든 답변 */
  isDemo: boolean;
  /** 질의 범위의 전사 중 데모 전사가 있다(질의 시점 기록 기준) — 화면·문서에 '데모'로 표시 */
  basedOnDemo: boolean;
  error: ErrorInfo | null;
  createdAt: number;
  updatedAt: number;
}

// ───────────────────────── S12-F06 다운로드·보관 ─────────────────────────

export type ExportFormat = "txt" | "srt" | "vtt" | "md" | "docx" | "json" | "xml" | "edl" | "m4a" | "mp4" | "csv" | "zip";
export type ExportScope = "transcript" | "drafts" | "qa" | "report" | "research" | "cut" | "review" | "pre_interview_note" | "script";

export interface ExportDTO {
  id: string;
  projectId: string;
  mediaId: string | null;
  format: ExportFormat;
  scope: ExportScope;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  options: Record<string, unknown>;
  sources: SourceRef[];
  createdAt: number;
  downloadUrl: string;
  /** 텍스트 계열은 앱 안에서 다시 열기(미리보기) 가능 */
  previewable: boolean;
}

// ───────────────────────── Higgsfield 비주얼 ─────────────────────────

export type VisualKind = "cover" | "quote_card" | "motion" | "shortform_cover" | "quote_card_story" | "article_hero" | "shortform_vertical";
/** 비주얼 출처: 정리 핵심 발언 · 숏폼 후보 · 원고 기사 초안(제목·부제) · 사전 인터뷰 노트 핵심 발언 · 원고 기사 초안의 직접 인용 */
export type VisualSourceKind = "quote" | "shortform" | "article" | "pre_quote" | "script_quote";
export type VisualStatus = "queued" | "processing" | "completed" | "failed" | "canceled";

export interface VisualDTO {
  id: string;
  projectId: string;
  kind: VisualKind;
  status: VisualStatus;
  provider: string;
  model: string | null;
  prompt: string;
  params: Record<string, unknown>;
  sourceVisualId: string | null;
  quoteId: string | null;
  /** 출처 종류·id·채널 (없으면 예전 행) */
  sourceKind: VisualSourceKind | "manual" | null;
  sourceId: string | null;
  channel: string | null;
  outputUrl: string | null;
  outputMime: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  costEstimateUsd: string | null;
  error: ErrorInfo | null;
  createdAt: number;
  updatedAt: number;
  job: JobDTO | null;
}

// ───────────────────────── 활동·시스템 ─────────────────────────

export interface EventDTO {
  id: string;
  projectId: string | null;
  projectTitle?: string | null;
  mediaId: string | null;
  type: string;
  message: string;
  level: "info" | "success" | "warning" | "error";
  createdAt: number;
}

export interface ProviderStatus {
  id: string;
  label: string;
  configured: boolean;
  /** 데모 동작(실제 결과 아님) */
  demo: boolean;
  detail: string;
  model?: string | null;
}

export interface SystemStatusDTO {
  version: string;
  auth: { enabled: boolean };
  deployment: {
    target: "vercel" | "node";
    database: "postgres" | "sqlite";
    storage: "blob" | "disk";
    /** 이 환경에서 실제로 막혀 있는 것만. 데모로 동작하는 기능은 여기 넣지 않는다. */
    needs: Array<{ id: string; title: string; detail: string }>;
  };
  storage: { dataDir: string; maxUploadMb: number; freeBytes: number | null; driver: "blob" | "disk" };
  ffmpeg: { available: boolean; version: string | null };
  stt: {
    defaultProvider: SttProviderId;
    providers: Array<ProviderStatus & { id: SttProviderId; runsIn: "server" | "browser" }>;
    language: string;
  };
  llm: {
    provider: ProviderStatus & { id: "anthropic" | "openai-compatible" | "demo" };
    qaFreeformEnabled: boolean;
  };
  higgsfield: ProviderStatus & { imageModel: string; videoModel: string };
  worker: { running: boolean; queued: number; processing: number };
  /** 메일 보내기 — 주소는 가려서(a***@naver.com) */
  mail: { configured: boolean; source: "env" | "app" | "none"; provider: "gmail" | "naver" | "daum" | "custom" | null; address: string | null };
}

export interface DashboardDTO {
  totals: {
    projects: number;
    media: number;
    transcribed: number;
    totalDurationMs: number;
    activeJobs: number;
    failedMedia: number;
  };
  recentProjects: ProjectDTO[];
  activeJobs: Array<JobDTO & { projectTitle: string | null; mediaName: string | null }>;
  recentEvents: EventDTO[];
}

// ───────────────── 출연 신청 · 출연자 정보 · 채널 · 성과 기록 (0007) ─────────────────

/** 신청 상태: received(새 신청) · reviewed(확인함) · confirmed(출연 확정) · declined(보류) */
export type PreRequestStatus = "received" | "reviewed" | "confirmed" | "declined";
/** 신청이 들어온 곳: form(이 앱 /interview) · apply(출연 안내 페이지) · staff(담당자 대신 입력) */
export type PreRequestSource = "form" | "apply" | "staff";
/** 출연자 단계: 사전 인터뷰 → 원고·촬영 → 완료 */
export type GuestStage = "pre_interview" | "script_shoot" | "done";
export type GuestConsentBy = "applicant" | "staff";
/** 성과 기록 종류: 자료조사 · 사전 인터뷰 정리 · 편집 작업 */
export type MetricKind = "research" | "pre_interview" | "edit";

export interface ChannelDTO {
  id: string;
  name: string;
  slug: string;
  email: string;
  position: number;
  isDefault: boolean;
}

export interface PreRequestDTO {
  id: string;
  name: string;
  contact: string;
  email: string;
  organization: string;
  role: string;
  topic: string;
  story: string;
  scheduleNote: string;
  links: string[];
  channelId: string | null;
  source: PreRequestSource;
  status: PreRequestStatus;
  consentPersonalAt: number | null;
  consentVoiceAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface GuestDTO {
  id: string;
  projectId: string;
  requestId: string | null;
  name: string;
  contact: string;
  email: string;
  topic: string;
  story: string;
  links: string[];
  channelId: string | null;
  consentPersonalAt: number | null;
  consentRecordingAt: number | null;
  consentBy: GuestConsentBy | null;
  stage: GuestStage;
  createdAt: number;
  updatedAt: number;
}

/** 출연 확정 목록의 한 줄 */
export interface ConfirmedGuestDTO {
  guest: GuestDTO;
  projectTitle: string;
  channelName: string | null;
}

export interface MetricSummaryItem {
  /** 기록이 있는 인터뷰 수 */
  count: number;
  avgMinutes: number | null;
  baselineMinutes: number;
  /** 기준 대비 줄어든 비율(%). 더 걸렸으면 음수 */
  reductionPct: number | null;
}

export interface GuestSummaryDTO {
  progress: { review: number; preInterview: number; scriptShoot: number; done: number };
  metrics: {
    /** 자료조사·사전 인터뷰 정리 중 하나라도 기록이 있는 인터뷰 수 */
    interviews: number;
    research: MetricSummaryItem;
    preInterview: MetricSummaryItem;
  };
}

// ───────────────────────── 사전 인터뷰 (출연자 휴대폰 답변 · 담당자 노트) ─────────────────────────

/** 초대 링크 방식 — video(화상 답변) · pre(사전 인터뷰) */
export type InterviewMode = "video" | "pre";

/** 채널(인터뷰 시리즈) — 출연자 화면 머리·안내 메일·원고 메일에 이름이 들어간다 */
export interface PreChannel {
  name: string;
  slug: string;
  /** 문의 메일 — 비어 있으면 화면·메일에서 그 줄을 뺀다 */
  email: string;
}

/** 사전 인터뷰 질문 한 칸(질문 또는 꼬리 질문)과 그 답 */
export interface PreItemDTO {
  /** q:<질문 id> · f:<꼬리 질문 id> */
  key: string;
  kind: "script" | "followup";
  /** 꼬리 질문이면 부모 질문 id */
  questionId: string;
  followupId: string | null;
  /** 질문 번호(1부터) — 꼬리 질문은 부모 번호 */
  number: number;
  prompt: string;
  answer: string;
  skipped: boolean;
  speech: "done" | "failed" | null;
  updatedAt: number | null;
}

export interface PreNoteQuote {
  id: string;
  /** 답변 원문에 그대로 있는 문장(원문 대조를 통과한 것만) */
  text: string;
  /** 쓰임새 한 줄 */
  use: string;
  itemKey: string | null;
}

export interface PreNoteQuestion {
  id: string;
  question: string;
  /** 근거 발언(답변 원문에 그대로 있는 문장) 또는 건너뛴 질문 표시 */
  basis: string;
  itemKey: string | null;
}

export interface PreInterviewNoteContent {
  summary: string;
  quotes: PreNoteQuote[];
  questions: PreNoteQuestion[];
}

export interface PreNoteDTO {
  status: "idle" | "generating" | "ready" | "failed";
  content: PreInterviewNoteContent | null;
  isDemo: boolean;
  provider: string | null;
  model: string | null;
  error: ErrorInfo | null;
  approvedAt: number | null;
  generatedAt: number | null;
  freeText: string;
  version: number;
  updatedAt: number | null;
}

export type PreStageKey = "review" | "link" | "send" | "progress" | "arrived";

/** GET /api/projects/:id/pre-interview — 담당자 사전 인터뷰 묶음 */
export interface PreSheetDTO {
  session: {
    id: string;
    followupEnabled: boolean;
    followupMax: number;
    reviewedAt: number | null;
    channel: PreChannel | null;
  } | null;
  items: PreItemDTO[];
  invite: {
    token: string;
    respondentName: string;
    respondentEmail: string;
    sharedAt: number | null;
    createdAt: number;
    expiresAt: number;
  } | null;
  run: {
    status: "in_progress" | "completed";
    name: string;
    consented: boolean;
    manuscriptEmail: string | null;
    lastSavedAt: number | null;
    completedAt: number | null;
  } | null;
  stages: Array<{ key: PreStageKey; label: string; done: boolean }>;
  progress: { answered: number; total: number; followups: number };
  channels: PreChannel[];
  /** demoFallback: AI 가 없을 때 데모 노트로 대신하는지(운영 빌드는 LLM_PROVIDER=demo 일 때만) */
  ai: { ready: boolean; label: string | null; demoFallback: boolean };
  speechReady: boolean;
  /** 준비 탭 질문지 — 채택한 질문 수·승인 여부, 질문지에 이미 있는 질문의 열쇠(questionKey) */
  questionnaire: { linked: boolean; message: string | null; adopted: number; approved: boolean; keys: string[] };
  /** 출연 신청·출연자 정보(있으면) — 링크 만들기의 이름·받는 주소를 미리 채운다 */
  guest: { name: string; email: string } | null;
  note: PreNoteDTO;
}

/** GET /api/i/:token/pre — 출연자 화면 상태 */
export interface PrePublicStateDTO {
  state: "open" | "expired" | "used" | "revoked";
  channel: PreChannel | null;
  respondentName: string;
  needsName: boolean;
  items: PreItemDTO[];
  questionCount: number;
  minutes: number;
  run: {
    status: "in_progress" | "completed";
    consented: boolean;
    lastStep: string | null;
    email: string;
    completedAt: number | null;
  } | null;
  followup: { enabled: boolean; max: number; used: number };
  speechReady: boolean;
}

// ───────────────────────── 과업1 준비: 사전 리서치 ─────────────────────────

/** 담당자가 넣는 출연자 정보·조사 입력 (인터뷰 정보로 미리 채움). 연락처·이메일 칸은 두지 않는다(AI 에 보내지 않음) */
export interface ResearchInput {
  /** 출연자(인터뷰이) 이름 */
  name: string;
  /** 소속(가게·회사·단체) */
  organization: string;
  /** 하는 일·분야 */
  field: string;
  /** 인터뷰 주제 */
  topic: string;
  /** 하고 싶은 이야기 (출연 신청 내용) */
  story: string;
  /** 공개 링크(웹사이트·유튜브·인스타그램 등) 최대 5개 — http/https 공개 주소만 */
  urls: string[];
  /** 더 알고 싶은 점(선택) */
  curious: string;
  /** 질문 수 8·12·15 */
  questionCount: number;
  /** 웹에서도 찾기 (Claude 연결에서만). 끄면 직접 넣은 공개자료만 쓴다 */
  webSearch: boolean;
}

/**
 * 공개자료 하나 — 담당자가 직접 넣은 자료(manual)와 웹 검색 결과(web)를 한 목록으로 번호(n, 1부터) 매긴다.
 * 리포트·질문 근거의 출처 번호가 이 번호를 가리킨다.
 */
export interface ResearchSource {
  /** 화면 key·편집용 고정 id */
  id: string;
  n: number;
  kind: "manual" | "web";
  title: string;
  /** 주소 (직접 넣은 자료는 비어 있을 수 있음) */
  url: string;
  /** 표시용 도메인 (www. 제외, 주소가 없으면 빈 문자열) */
  domain: string;
  /** 페이지 날짜 표기(웹 검색 결과에 있을 때만, 원문 그대로) */
  pageAge: string | null;
  /** 내용 — 직접 넣은 자료는 붙여넣은 본문, 웹 결과는 인용된 발췌. 담당자가 고칠 수 있다 */
  body: string;
  /** 출연자 공개 링크에서 읽은 웹 결과 */
  provided: boolean;
}

/** 출처 번호가 붙은 한 줄 (요약 문장·확인된 사실·인터뷰 포인트·출연자에게 확인할 것) */
export interface ResearchFact {
  id: string;
  text: string;
  sources: number[];
}

/** 타임라인 한 줄 — 시기 | 사건 [출처] */
export interface ResearchTimelineItem {
  id: string;
  /** 시기 표기(예: 2023, 2025.4, 2025 가을, ~2022) */
  period: string;
  event: string;
  sources: number[];
}

export interface ResearchUncertainItem {
  id: string;
  text: string;
  /** 확인이 필요한 이유(출처 없음·동명이인 등) */
  reason: string;
}

/** 리서치 리포트 */
export interface ResearchReport {
  /** 요약 문단 — 문장마다 출처 번호 */
  summary: ResearchFact[];
  timeline: ResearchTimelineItem[];
  /** 확인된 사실 */
  facts: ResearchFact[];
  /** 인터뷰 포인트 (제안이라 출처가 없을 수 있음) */
  angles: ResearchFact[];
  /** 출연자에게 확인할 것 — 공개 범위·노출 동의처럼 촬영 전에 물어볼 것 */
  toConfirm: ResearchFact[];
  /** 확인 필요 — 출처가 없는 문장은 여기로 옮긴다 */
  uncertain: ResearchUncertainItem[];
}

/** 질문 단계: 도입 · 성장 · 위기 · 현재 · 조언 */
export type ResearchStage = "intro" | "growth" | "crisis" | "present" | "advice";

/** 질문 근거의 종류 — 공개자료(출처 번호) · 신청서(출연자 정보) · 없음 */
export type ResearchBasisKind = "source" | "application" | "none";

/** 질문지의 질문 하나 */
export interface ResearchQuestion {
  id: string;
  stage: ResearchStage;
  question: string;
  /** 근거 한 줄 ('근거: … [n]' 또는 '근거: 신청서: …' 로 보인다) */
  basis: string;
  basisKind: ResearchBasisKind;
  /** 근거 출처 번호 (basisKind source 일 때) */
  sources: number[];
  /** 채택 — 바로 녹음·화상 답변·내보내기에는 채택한 질문만 넘긴다 */
  adopted: boolean;
  /** AI 초안(ai) · 질문 직접 추가(manual). 질문지 초안을 다시 만들어도 직접 추가한 질문은 남는다 */
  origin: "ai" | "manual";
}

export interface ResearchContent {
  report: ResearchReport;
  questions: ResearchQuestion[];
}

export type ResearchApprovalPart = "report" | "questions";
/** 승인 시각 (null = 승인 전). 내용을 고치면 그 부분 승인이 풀린다 */
export type ResearchApprovalState = Record<ResearchApprovalPart, number | null>;

/**
 * 이 서버에서 사전 리서치를 어떻게 하는지
 *  - anthropic: Claude 웹 검색 + 직접 넣은 자료
 *  - openai: OpenAI 호환 연결 — 웹 검색 없이 직접 넣은 자료로만
 *  - demo: AI 없이 자료 문장을 그대로 옮기고 질문 틀만
 *  - not_configured: AI 연결 설정이 빠짐
 */
export type ResearchMode = "anthropic" | "openai" | "demo" | "not_configured";

export type ResearchStatus = "draft" | "generating" | "ready" | "failed";
/** 작업 종류 — report: 리포트+질문지, questions: 질문지만 다시 */
export type ResearchTarget = "report" | "questions";

export interface ResearchDTO {
  id: string;
  projectId: string;
  /** draft = 아직 리포트를 만들기 전(입력·공개자료만 저장) */
  status: ResearchStatus;
  input: ResearchInput;
  content: ResearchContent;
  generatedContent: ResearchContent | null;
  sources: ResearchSource[];
  provider: string | null;
  model: string | null;
  /** 데모(AI 없이 자료 문장을 옮기고 질문 틀만) */
  isDemo: boolean;
  searchCount: number;
  fetchCount: number;
  approval: ResearchApprovalState;
  version: number;
  error: ErrorInfo | null;
  /** 진행 중이거나 마지막으로 끝난 작업의 종류 */
  target: ResearchTarget | null;
  generatedAt: number | null;
  createdAt: number;
  updatedAt: number;
  job: JobDTO | null;
}

/** GET /api/projects/:id/research — 리서치(없으면 null) + 이 서버에서 쓸 수 있는지 + 입력 미리 채움 */
export interface ResearchStateDTO {
  research: ResearchDTO | null;
  mode: ResearchMode;
  /** mode 가 openai·not_configured 일 때 사용자에게 보일 사유 */
  modeReason: string | null;
  /** 관리자용 기술 상세 (설정·고급에서만) */
  modeDetail: string | null;
  /** 인터뷰 정보로 미리 채운 입력 */
  prefill: ResearchInput;
}

/** 승인 상태 읽기 (검수·내보내기에서 승인한 것만 내보낼 때 쓴다) */
export interface ResearchApproval {
  researchId: string;
  status: ResearchStatus;
  isDemo: boolean;
  report: { approved: boolean; approvedAt: number | null; hasContent: boolean };
  questions: { approved: boolean; approvedAt: number | null; adopted: number; total: number };
}

// ───────────────────────── ④ 원고·전달 (촬영 대본·인터뷰 기사 초안) ─────────────────────────

/** 질문지 단계 꼬리표 — 촬영 대본은 이 순서로 나뉜다 */
export type ScriptStage = "도입" | "성장" | "위기" | "현재" | "조언";

export type ScriptStatus = "generating" | "ready" | "failed";

/** 내려받기 범위: 두 원고 한 파일 · 촬영 대본만 · 기사 초안만 */
export type ScriptPart = "both" | "shooting" | "article";

/** 담당자가 직접 적은 받는 사람 (연결된 출연자·채널 메일이 없을 때) */
export interface ScriptRecipients {
  guest: string;
  channel: string;
}

/** 마지막 AI 작업의 확인 결과 */
export interface ScriptChecks {
  /** 원문(답변·전사문)에서 찾지 못해 인용 표시를 빼고 '확인 필요'를 붙인 문장 */
  unverifiedQuotes: string[];
  /** 피드백 반영 때 AI 가 바꾼 것을 사람이 고친 대로 되돌린 줄 */
  restoredLines: string[];
  /** 되돌릴 자리를 찾지 못한 사람이 고친 줄 — 담당자가 확인해야 한다 */
  unrestoredLines: string[];
  /** 근거 전사문 중 데모 받아쓰기가 있었다 */
  basedOnDemo: boolean;
  lastMode: "generate" | "feedback" | null;
  /** 피드백 반영 요약 한 줄 */
  changeSummary: string | null;
}

export interface ScriptDTO {
  id: string;
  projectId: string;
  status: ScriptStatus;
  /** 담당자가 고친 현재 촬영 대본 */
  shootingScript: string;
  /** 담당자가 고친 현재 인터뷰 기사 초안 */
  article: string;
  /** 마지막 AI 결과 (사람이 고친 부분 비교용) */
  generatedShootingScript: string | null;
  generatedArticle: string | null;
  feedback: string;
  deliveryNote: string;
  recipients: ScriptRecipients;
  checks: ScriptChecks;
  provider: string | null;
  model: string | null;
  /** 데모 뼈대(규칙 기반) — 실제 AI 원고가 아니다 */
  isDemo: boolean;
  error: ErrorInfo | null;
  version: number;
  /** '원고를 확인했고 출연자에게 보내도 됩니다' 체크 시각 — 원고를 고치면 풀린다 */
  approvedAt: number | null;
  generatedAt: number | null;
  /** 지금 승인한 원고로 만든 구글 문서 주소 (없거나 원고를 고쳐 다시 승인했으면 null) */
  docUrl: string | null;
  createdAt: number;
  updatedAt: number;
  job: JobDTO | null;
}

/** 원고에 쓰는 자료 한 줄 (화면의 '원고에 쓰는 자료') */
export interface ScriptInputItem {
  key: "guest" | "channel" | "questionnaire" | "answers" | "notes" | "transcripts";
  label: string;
  ready: boolean;
  /** "질문 8개" · "아직 없어요" */
  detail: string;
}

/** 원고를 보내는 길 — 연결된 것만 켠다 */
export interface DeliveryCapabilities {
  googleDocs: boolean;
  gmail: boolean;
  smtp: boolean;
}

export type DeliveryLogKind =
  | "generated"
  | "feedback"
  | "approved"
  | "unapproved"
  | "export_docx"
  | "google_doc"
  | "doc_shared"
  | "mail_sent"
  | "gmail_draft"
  | "guest_edit";

export interface DeliveryLogDTO {
  id: string;
  kind: DeliveryLogKind;
  /** 메일 주소는 가려서 저장한다 (h***@example.com) */
  detail: string;
  /** 표에 보이는 한 줄 — "피드백 반영: 도입 질문을 가볍게" */
  message: string;
  createdAt: number;
}

export interface ScriptApproval {
  approved: boolean;
  approvedAt: number | null;
  version: number | null;
}

export interface ScriptResponse {
  script: ScriptDTO | null;
  inputs: ScriptInputItem[];
  /** 원고 제목·메일에 들어가는 이름 */
  channel: string | null;
  guestName: string | null;
  capabilities: DeliveryCapabilities;
  /** 연결된 출연자·채널 메일(가린 값) — 없으면 담당자가 직접 적는다 */
  linkedRecipients: { guest: string | null; channel: string | null };
  /** 지금 AI 가 데모(규칙 기반 뼈대)로 만드는지 */
  demoMode: boolean;
  logs: DeliveryLogDTO[];
}
