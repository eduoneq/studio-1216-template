/**
 * S12-F06 내보내기 — 범위(scope)·형식(format)·옵션 목록.
 * 서버(검증·파일 생성)와 화면(선택지·비활성 사유)이 같은 규칙을 쓰도록 순수 모듈로 둔다.
 */
import type { ExportDTO, ExportFormat, ExportScope } from "@/lib/types";

export const EXPORT_SCOPES: ExportScope[] = ["transcript", "drafts", "qa", "report", "research"];
export const EXPORT_FORMATS: ExportFormat[] = ["txt", "srt", "vtt", "docx", "md", "json"];

export interface ExportScopeInfo {
  label: string;
  /** "전사문은" 처럼 조사가 붙은 형태 (오류 문장용) */
  topic: string;
  /** 파일 이름에 들어가는 말 (예: 김대표 인터뷰_전사문_interview-1.txt) */
  fileLabel: string;
  description: string;
}

export const EXPORT_SCOPE_INFO: Record<ExportScope, ExportScopeInfo> = {
  transcript: { label: "전사문", topic: "전사문은", fileLabel: "전사문", description: "녹음별 전사문, 시간·화자 포함" },
  drafts: { label: "정리", topic: "정리는", fileLabel: "정리", description: "요약·핵심 발언·다음 질문" },
  qa: { label: "질문하기 기록", topic: "질문하기 기록은", fileLabel: "질문하기", description: "질문·답변과 근거" },
  report: { label: "정리 보고서", topic: "정리 보고서는", fileLabel: "정리보고서", description: "정리·질문하기 기록을 한 문서로" },
  research: { label: "사전 리서치", topic: "사전 리서치는", fileLabel: "사전리서치", description: "리서치 리포트·질문지(채택한 질문)와 출처" },
  cut: { label: "촬영본 편집", topic: "촬영본 편집 결과물은", fileLabel: "무음뺌", description: "무음·삭제 표시 줄을 뺀 컷 목록·컷 리스트·자막·음성·영상" },
  review: { label: "검수·내보내기", topic: "검수·내보내기 결과물은", fileLabel: "검수", description: "단계마다 승인한 결과물과 자막 묶음" },
  pre_interview_note: { label: "사전 인터뷰 노트", topic: "사전 인터뷰 노트는", fileLabel: "사전인터뷰노트", description: "요약·핵심 발언·본 촬영 추가 질문 (녹음 탭 사전 인터뷰에서 승인 후)" },
  script: { label: "원고", topic: "원고는", fileLabel: "원고", description: "촬영 대본·인터뷰 기사 초안" },
};

export interface ExportFormatInfo {
  label: string;
  ext: string;
  mimeType: string;
  /** 앱 안 미리보기(다시 열기) 가능 여부 — 텍스트 계열 */
  previewable: boolean;
  /** 형식 선택지에 붙는 짧은 설명 */
  description: string;
}

export const EXPORT_FORMAT_INFO: Record<ExportFormat, ExportFormatInfo> = {
  txt: { label: "TXT", ext: "txt", mimeType: "text/plain; charset=utf-8", previewable: true, description: "메모장 등 어디서나 열리는 텍스트" },
  srt: { label: "SRT", ext: "srt", mimeType: "application/x-subrip; charset=utf-8", previewable: true, description: "영상 편집기·플레이어용 자막" },
  vtt: { label: "VTT", ext: "vtt", mimeType: "text/vtt; charset=utf-8", previewable: true, description: "웹 플레이어용 자막 (WebVTT)" },
  docx: {
    label: "DOCX",
    ext: "docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    previewable: false,
    description: "워드·한글에서 열고 고치기",
  },
  md: { label: "Markdown", ext: "md", mimeType: "text/markdown; charset=utf-8", previewable: true, description: "노션·옵시디언 등 문서 도구" },
  json: { label: "JSON", ext: "json", mimeType: "application/json; charset=utf-8", previewable: true, description: "다른 프로그램 연동용 전체 데이터" },
  xml: { label: "XML", ext: "xml", mimeType: "application/xml; charset=utf-8", previewable: true, description: "편집 프로그램용 컷 목록 (Final Cut Pro 7 XML)" },
  edl: { label: "EDL", ext: "edl", mimeType: "text/plain; charset=utf-8", previewable: true, description: "편집 프로그램용 컷 목록 (CMX3600)" },
  m4a: { label: "M4A", ext: "m4a", mimeType: "audio/mp4", previewable: false, description: "음성 파일 (AAC)" },
  mp4: { label: "MP4", ext: "mp4", mimeType: "video/mp4", previewable: false, description: "영상 파일 (H.264·AAC)" },
  csv: { label: "CSV", ext: "csv", mimeType: "text/csv; charset=utf-8", previewable: true, description: "엑셀·구글 시트용 표 (컷 리스트)" },
  zip: { label: "ZIP", ext: "zip", mimeType: "application/zip", previewable: false, description: "여러 파일을 한 번에 받는 묶음" },
};

/** 앱 안 '다시 열기'에서 재생하는 형식 (음성·영상) */
export function isPlayableFormat(format: ExportFormat): format is "m4a" | "mp4" {
  return format === "m4a" || format === "mp4";
}

/** 범위별 허용 형식 (첫 번째가 기본값) */
export const SCOPE_FORMATS: Record<ExportScope, ExportFormat[]> = {
  transcript: ["txt", "srt", "vtt", "docx", "json"],
  drafts: ["md", "docx", "txt", "json"],
  qa: ["md", "docx", "txt", "json"],
  report: ["docx", "md", "json"],
  research: ["docx", "md", "txt", "json"],
  cut: ["xml", "edl", "srt", "vtt", "m4a", "mp4", "csv"],
  review: ["md", "docx", "txt", "srt", "vtt", "json", "csv", "zip"],
  pre_interview_note: ["md", "docx"],
  script: ["docx", "md", "txt"],
};

export function isFormatAllowed(scope: ExportScope, format: ExportFormat): boolean {
  return SCOPE_FORMATS[scope].includes(format);
}

export function defaultFormatFor(scope: ExportScope): ExportFormat {
  return SCOPE_FORMATS[scope][0]!;
}

export function isSubtitleFormat(format: ExportFormat): boolean {
  return format === "srt" || format === "vtt";
}

export interface ExportOptions {
  /** 전사 문장 앞에 [00:01:23] 시간 표시 */
  timestamps: boolean;
  /** 화자 이름 표시 (자막은 "김대표: …" / VTT <v 김대표>) */
  speakers: boolean;
  /** 정리 보고서에 전사문 전체 포함 */
  includeTranscript: boolean;
}

export type ExportOptionKey = keyof ExportOptions;

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = { timestamps: true, speakers: true, includeTranscript: false };

export const EXPORT_OPTION_LABELS: Record<ExportOptionKey, string> = {
  timestamps: "시간 표시",
  speakers: "화자 표시",
  includeTranscript: "보고서에 전사문 전체 포함",
};

/** 해당 범위·형식에서 의미가 있는 옵션 */
export function applicableOptions(scope: ExportScope, format: ExportFormat, includeTranscript = false): ExportOptionKey[] {
  if (scope === "transcript") {
    if (format === "json") return [];
    if (isSubtitleFormat(format)) return ["speakers"];
    return ["timestamps", "speakers"];
  }
  if (scope === "report") {
    if (format === "json" || !includeTranscript) return ["includeTranscript"];
    return ["includeTranscript", "timestamps", "speakers"];
  }
  return [];
}

/**
 * 요청 옵션을 정리한다: 기본값을 채우고, 해당 범위·형식에서 쓰지 않는 옵션은 뺀다(보관 기록에 남는 값).
 */
export function resolveExportOptions(scope: ExportScope, format: ExportFormat, input: Partial<ExportOptions> | null | undefined): Partial<ExportOptions> {
  const merged: ExportOptions = { ...DEFAULT_EXPORT_OPTIONS, ...stripUndefined(input ?? {}) };
  const keys = applicableOptions(scope, format, merged.includeTranscript);
  const out: Partial<ExportOptions> = {};
  for (const k of keys) out[k] = merged[k];
  return out;
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === "boolean")) as Partial<T>;
}

// ───────────── 내보내기 가능 여부 (화면의 비활성 사유) ─────────────

export interface ExportAvailableTranscript {
  mediaId: string;
  mediaName: string;
  transcriptId: string;
  version: number;
  segmentCount: number;
  hasTimestamps: boolean;
  isDemo: boolean;
  updatedAt: number;
}

export interface ExportAvailability {
  transcripts: ExportAvailableTranscript[];
  draft: {
    status: "generating" | "ready" | "failed";
    hasContent: boolean;
    /** 초안이 데모이거나 데모 전사를 근거로 만들어짐 (문서에 '데모' 표시가 들어간다) */
    isDemo: boolean;
    /** 초안을 만든 뒤 근거 전사본이 수정됨 */
    stale: boolean;
    reviewedSections: number;
    errorMessage: string | null;
  } | null;
  /** demo: 완료된 질의 중 데모이거나 데모 전사를 근거로 한 것 */
  qa: { completed: number; total: number; demo: number };
  /** 사전 리서치 (준비 탭) — 없으면 null */
  research?: { status: "draft" | "generating" | "ready" | "failed"; hasContent: boolean; isDemo: boolean; errorMessage: string | null } | null;
}

export interface ExportListResponse {
  exports: ExportDTO[];
  available: ExportAvailability;
}

/** POST /api/projects/:id/exports 본문 */
export interface CreateExportBody {
  scope: ExportScope;
  format: ExportFormat;
  mediaId?: string | null;
  options?: Partial<ExportOptions>;
}

/** GET /api/exports/:id/preview — 앱 안에서 다시 열기 (텍스트 형식만) */
export interface ExportPreview {
  format: ExportFormat;
  content: string;
  /** 너무 커서 앞부분만 보여 줌 */
  truncated: boolean;
  title: string;
  fileName: string;
}

export interface ExportBlockReason {
  code: string;
  message: string;
  /** 해결할 수 있는 탭 */
  tab?: "files" | "editor" | "drafts" | "qa" | "prep";
  tabLabel?: string;
}

/**
 * 지금 선택으로 문서를 만들 수 없는 이유 (없으면 null). 서버도 같은 조건을 다시 검사한다.
 * mediaId: 전사문 범위에서 고른 녹음 (null = 모든 녹음)
 */
export function exportBlockReason(
  available: ExportAvailability,
  sel: { scope: ExportScope; format: ExportFormat; mediaId: string | null; includeTranscript: boolean },
): ExportBlockReason | null {
  const { scope, format } = sel;
  if (scope === "transcript") {
    if (!available.transcripts.length) {
      return { code: "NO_TRANSCRIPT", message: "아직 전사문이 없어요. ‘녹음’ 탭에서 받아쓰기를 먼저 해 주세요.", tab: "files", tabLabel: "녹음으로 이동" };
    }
    if (isSubtitleFormat(format)) {
      if (!sel.mediaId) return { code: "SUBTITLE_NEEDS_FILE", message: "자막(SRT·VTT)은 녹음을 하나 골라서 만들어요." };
      const t = available.transcripts.find((x) => x.mediaId === sel.mediaId);
      if (t && !t.hasTimestamps) {
        return {
          code: "NO_TIMESTAMPS",
          message: "문장 시간이 없어 자막을 만들 수 없어요. TXT·DOCX로 내보내거나 ‘전사문’에서 문장 시간을 넣어 주세요.",
          tab: "editor",
          tabLabel: "전사문으로 이동",
        };
      }
    }
    return null;
  }
  if (scope === "drafts") return draftBlockReason(available);
  if (scope === "research") return researchBlockReason(available);
  if (scope === "qa") {
    if (available.qa.completed === 0) {
      return { code: "NO_QA", message: "아직 질문하기 기록이 없어요. ‘정리’ 탭의 질문하기에서 물어볼 수 있어요.", tab: "qa", tabLabel: "질문하기로 이동" };
    }
    return null;
  }
  // report
  const hasDraft = Boolean(available.draft?.hasContent);
  const hasQa = available.qa.completed > 0;
  const hasTranscript = sel.includeTranscript && available.transcripts.length > 0;
  if (!hasDraft && !hasQa && !hasTranscript) {
    return {
      code: "EMPTY_REPORT",
      message: "보고서에 넣을 내용이 없어요. 정리나 질문하기를 먼저 하거나 ‘보고서에 전사문 전체 포함’을 켜 주세요.",
      tab: "drafts",
      tabLabel: "정리로 이동",
    };
  }
  return null;
}

function draftBlockReason(available: ExportAvailability): ExportBlockReason | null {
  const d = available.draft;
  if (d?.hasContent) return null;
  if (!d) return { code: "NO_DRAFT", message: "아직 정리가 없어요. ‘정리’ 탭에서 먼저 만들어 주세요.", tab: "drafts", tabLabel: "정리로 이동" };
  if (d.status === "generating") return { code: "DRAFT_GENERATING", message: "정리를 만드는 중이에요. 끝나면 내보낼 수 있어요.", tab: "drafts", tabLabel: "정리 보기" };
  return {
    code: "DRAFT_FAILED",
    message: `정리를 만들지 못해 내보낼 내용이 없어요.${d.errorMessage ? ` (${d.errorMessage})` : ""} ‘정리’ 탭에서 다시 만들어 주세요.`,
    tab: "drafts",
    tabLabel: "정리로 이동",
  };
}

function researchBlockReason(available: ExportAvailability): ExportBlockReason | null {
  const r = available.research;
  if (r?.hasContent) return null;
  if (!r) return { code: "NO_RESEARCH", message: "아직 사전 리서치가 없어요. ‘준비’ 탭에서 먼저 리포트를 만들어 주세요.", tab: "prep", tabLabel: "준비로 이동" };
  if (r.status === "generating") return { code: "RESEARCH_GENERATING", message: "리포트를 만드는 중이에요. 끝나면 내보낼 수 있어요.", tab: "prep", tabLabel: "준비 보기" };
  return {
    code: "NO_RESEARCH",
    message: `사전 리서치에 내보낼 내용이 없어요.${r.errorMessage ? ` (${r.errorMessage})` : ""} ‘준비’ 탭에서 리포트를 만들어 주세요.`,
    tab: "prep",
    tabLabel: "준비로 이동",
  };
}

/** 내보낸 파일의 근거 표시: "전사문 v3 기준" */
export function describeSources(exp: Pick<ExportDTO, "sources">): string | null {
  if (!exp.sources.length) return null;
  const byMedia = new Map<string, Set<number>>();
  for (const s of exp.sources) {
    const set = byMedia.get(s.mediaId) ?? new Set<number>();
    set.add(s.version);
    byMedia.set(s.mediaId, set);
  }
  if (byMedia.size === 1) {
    const versions = [...byMedia.values()][0]!;
    return `전사문 ${[...versions].sort((a, b) => a - b).map((v) => `v${v}`).join("·")} 기준`;
  }
  return `녹음 ${byMedia.size}개 전사문 기준`;
}

/** 내보낸 뒤 근거 전사문이 바뀌었는지 (현재 전사문 버전과 비교) */
export function isExportOutdated(exp: Pick<ExportDTO, "sources">, transcripts: ExportAvailableTranscript[]): boolean {
  const current = new Map(transcripts.map((t) => [t.transcriptId, t.version]));
  // 보고서는 초안·질의의 근거(옛 버전)가 섞일 수 있어, 각 전사본의 가장 최신 근거 버전만 비교한다
  const latest = new Map<string, number>();
  for (const s of exp.sources) latest.set(s.transcriptId, Math.max(latest.get(s.transcriptId) ?? 0, s.version));
  for (const [id, v] of latest) {
    const cur = current.get(id);
    if (cur !== undefined && cur !== v) return true;
  }
  return false;
}
