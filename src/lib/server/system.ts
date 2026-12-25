import "server-only";
import { getConfig } from "@/lib/server/config";
import { ffmpegVersion } from "@/lib/media/ffmpeg";
import { blobEnabled, freeDiskBytes } from "@/lib/server/storage";
import { workerStats } from "@/lib/jobs/worker";
import { getMailSummary } from "@/lib/mail/service";
import type { SystemStatusDTO } from "@/lib/types";

let ffmpegCache: { at: number; version: string | null } | null = null;

export async function getSystemStatus(): Promise<SystemStatusDTO> {
  const cfg = getConfig();
  if (!ffmpegCache || Date.now() - ffmpegCache.at > 5 * 60_000) {
    ffmpegCache = { at: Date.now(), version: await ffmpegVersion() };
  }
  const o = cfg.stt.openai;
  const llm = cfg.llm;
  const hf = cfg.higgsfield;

  const llmProvider: SystemStatusDTO["llm"]["provider"] =
    llm.provider === "anthropic"
      ? {
          id: "anthropic",
          label: "Claude (Anthropic)",
          configured: Boolean(llm.anthropic.apiKey),
          demo: false,
          model: llm.anthropic.model,
            detail: llm.anthropic.apiKey
            ? `${llm.anthropic.model} · effort ${llm.anthropic.effort} · 인용(citations) 기반 질문하기 · 사전 리서치 웹 검색(web_search·web_fetch)`
            : "연결 필요: ANTHROPIC_API_KEY 가 없어요.",
        }
      : llm.provider === "openai-compatible"
        ? {
            id: "openai-compatible",
            label: "OpenAI 호환 LLM (Ollama·vLLM 등)",
            configured: Boolean(llm.openaiCompatible.baseUrl),
            demo: false,
            model: llm.openaiCompatible.model,
            detail: `${llm.openaiCompatible.baseUrl ? `${llm.openaiCompatible.baseUrl} · ${llm.openaiCompatible.model}` : "연결 필요: LLM_BASE_URL 이 없어요."} 사전 리서치 웹 검색은 Claude 연결에서만 되고, 직접 넣은 공개자료로 리포트를 만들 수 있어요.`,
          }
        : {
            id: "demo",
            label: "데모",
            configured: true,
            demo: true,
            model: null,
            detail: "실제 AI 호출 없이 전사문에서 규칙으로 정리를 만들어요. 화면에 '데모'로 표시돼요. 사전 리서치는 웹 검색 없이 직접 넣은 자료 문장을 옮겨 틀을 만들어요.",
          };

  const onVercel = Boolean(process.env.VERCEL);
  const needs: SystemStatusDTO["deployment"]["needs"] = [];
  if (onVercel && !process.env.DATABASE_URL) {
    needs.push({
      id: "database",
      title: "데이터베이스 연결 필요",
      detail: "Vercel 에서는 SQLite 파일이 유지되지 않아요. Neon 또는 Supabase Postgres 연결 문자열을 DATABASE_URL 에 넣어 주세요.",
    });
  }
  if (onVercel && !blobEnabled()) {
    needs.push({
      id: "blob",
      title: "파일 저장소 연결 필요",
      detail: "4.5MB 를 넘는 녹음은 Vercel Blob 으로 바로 올려야 해요. BLOB_READ_WRITE_TOKEN 을 넣어 주세요.",
    });
  }
  if (!ffmpegCache.version) {
    needs.push({
      id: "ffmpeg",
      title: "FFmpeg 필요",
      detail: "녹음 분석과 받아쓰기용 오디오 추출에 FFmpeg 가 필요해요. 로컬은 PATH 에 두고, Vercel 은 빌드에 들어 있는 ffmpeg-static 을 써요.",
    });
  }
  if (!cfg.stt.openai.configured && !cfg.stt.browserEnabled && !cfg.stt.demoEnabled) {
    needs.push({
      id: "stt",
      title: "받아쓰기 연결 필요",
      detail: "STT_API_KEY(OpenAI·Groq·자체 서버), 브라우저 Whisper, 데모 받아쓰기 중 하나는 켜 주세요.",
    });
  }
  if (cfg.llm.provider === "anthropic" && !cfg.llm.anthropic.apiKey) {
    needs.push({
      id: "llm",
      title: "AI 연결 필요",
      detail: "LLM_PROVIDER=anthropic 인데 ANTHROPIC_API_KEY 가 없어요. 서버 환경 변수에 키를 넣어 주세요.",
    });
  }
  if (cfg.llm.provider === "openai-compatible" && !cfg.llm.openaiCompatible.baseUrl) {
    needs.push({
      id: "llm",
      title: "AI 연결 필요",
      detail: "LLM_PROVIDER=openai-compatible 인데 LLM_BASE_URL 이 없어요.",
    });
  }
  if (onVercel && !cfg.auth.enabled) {
    needs.push({
      id: "auth",
      title: "접근 비밀번호 필요",
      detail: "공개 주소에서는 STUDIO_PASSWORD 로 인터뷰 자료를 보호해 주세요.",
    });
  }

  return {
    version: process.env.npm_package_version ?? "0.1.0",
    auth: { enabled: cfg.auth.enabled },
    deployment: {
      target: onVercel ? "vercel" : "node",
      database: process.env.DATABASE_URL ? "postgres" : "sqlite",
      storage: blobEnabled() ? "blob" : "disk",
      needs,
    },
    storage: {
      dataDir: cfg.dataDir,
      maxUploadMb: Math.round(cfg.maxUploadBytes / 1024 / 1024),
      freeBytes: await freeDiskBytes(),
      driver: blobEnabled() ? "blob" : "disk",
    },
    ffmpeg: { available: Boolean(ffmpegCache.version), version: ffmpegCache.version },
    stt: {
      defaultProvider: cfg.stt.defaultProvider,
      language: cfg.stt.language,
      providers: [
        {
          id: "openai",
          label: o.label,
          configured: o.configured,
          demo: false,
          model: o.model,
          runsIn: "server",
          detail: o.configured
            ? `${o.baseUrl} · ${o.model}${o.responseFormat === "diarized_json" ? " · 화자 구분" : ""}`
            : "연결 필요: STT_BASE_URL / STT_API_KEY (OpenAI·Groq·자체 호스팅 Whisper).",
        },
        {
          id: "browser",
          label: "브라우저 Whisper (무료·브라우저에서 처리)",
          configured: cfg.stt.browserEnabled,
          demo: false,
          model: null,
          runsIn: "browser",
          // 업로드한 원본과 추출 오디오는 이미 이 서버에 저장되어 있고, 브라우저는 그 오디오를 이 서버에서 받아 인식한다.
          // 사실인 것은 "외부 STT 서비스로 보내지 않는다"뿐이다 (browser-whisper-privacy-claim)
          detail: "transformers.js 로 이 브라우저에서 Whisper 를 실행해요. 외부 STT 서비스로 음성을 보내지 않고 이용료가 없어요(업로드한 파일은 이 서버에 보관돼요). 처음 한 번 Hugging Face 에서 모델을 내려받아요.",
        },
        // 데모 받아쓰기는 켜져 있을 때만 목록에 둔다(운영 빌드 기본 꺼짐 — 설정·받아쓰기 고르기에 보이지 않음)
        ...(cfg.stt.demoEnabled
          ? [
              {
                id: "demo" as const,
                label: "데모 받아쓰기",
                configured: true,
                demo: true,
                model: null,
                runsIn: "server" as const,
                detail: "실제 받아쓰기가 아닌 예시 문장으로 흐름만 확인해요. 결과에 '데모'가 표시돼요.",
              },
            ]
          : []),
      ],
    },
    llm: { provider: llmProvider, qaFreeformEnabled: llm.qaFreeformEnabled },
    higgsfield: {
      id: "higgsfield",
      label: "Higgsfield",
      configured: hf.configured,
      demo: false,
      model: hf.imageModel,
      imageModel: hf.imageModel,
      videoModel: hf.videoModel,
      detail: hf.configured
        ? `이미지 ${hf.imageModel} · 영상 ${hf.videoModel}`
        : "연결 필요: HIGGSFIELD_API_KEY_ID / HIGGSFIELD_API_KEY_SECRET. 키가 없으면 만들지 않고, 가짜 결과도 만들지 않아요.",
    },
    worker: workerStats(),
    mail: getMailSummary(),
  };
}
