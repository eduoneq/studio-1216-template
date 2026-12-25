# 아키텍처

스튜디오1216 은 Next.js 16 풀스택 앱이다. 두 가지 형태로 돈다. **Docker(한 대의 서버)** 는 SQLite + 로컬 디스크 + 프로세스 내 작업 실행기(0.75초 주기)로, **Vercel(운영)** 은 Postgres + Vercel Blob + 응답 뒤 작업 실행(`after()`, 하루 1회 cron 백업)으로 같은 코드를 쓴다(`src/lib/server/config.ts` 의 `VERCEL` 분기 · `src/lib/db/pg-compat.ts` · `src/lib/server/storage.ts`). 별도 메시지 큐는 없다. 외부 서비스(STT·AI·Higgsfield)는 환경 변수로 교체 가능한 제공자(provider)로 분리했다.

```mermaid
flowchart LR
  subgraph Browser["브라우저 (React 19 · TanStack Query)"]
    UI["인터뷰 작업공간 4탭<br/>녹음(+화상 답변) / 전사문 / 정리(+질문하기) / 내보내기(+비주얼)"]
    BW["Web Worker<br/>transformers.js Whisper (선택)"]
  end
  subgraph Server["Next.js 16 서버 (Node.js)"]
    API["Route Handlers /api/*<br/>apiRoute(): 인증·검증·오류 형식"]
    W["작업 실행기 (jobs 테이블)<br/>media_process · transcribe · ai_drafts · qa · visual"]
    DB[("SQLite (WAL)<br/>Drizzle ORM")]
    FS[("DATA_DIR<br/>원본 · 16kHz 오디오 · 파형 · 문서 · 비주얼")]
    FF["FFmpeg / FFprobe"]
  end
  STT["STT (OpenAI 호환)<br/>OpenAI · Groq · stt-server(faster-whisper)"]
  LLM["Claude (Anthropic)<br/>또는 OpenAI 호환 LLM(Ollama 등)"]
  HF["Higgsfield API"]

  UI -- "녹음 올리기(PUT 스트리밍)·폴링" --> API
  BW -- "받아쓰기 결과 등록" --> API
  API --> DB
  API --> FS
  API -- "enqueue" --> W
  W --> FF
  W --> STT
  W --> LLM
  W --> HF
  W --> DB
  W --> FS
```

## 요청 흐름 (S12-F01 → F06)

1. **F01 녹음 올리기** (녹음 탭) — `POST /api/projects/:id/media` 가 이름·크기·형식을 검증하고 레코드를 만든다. 실패해도 레코드가 남아 녹음 목록에 원인이 표시된다. 브라우저는 `PUT /api/media/:id/upload` 로 원본을 **스트리밍**(메모리에 올리지 않음)하고, 서버는 `media_process` 작업으로 FFprobe 분석 → 16kHz mono MP3 추출 → 파형 피크 계산을 한다. 올리기 중단·용량 초과·소리 없음·손상 파일 등 모든 실패는 `media_files.error_*` 에 저장된다.
2. **F02 받아쓰기** (녹음 탭) — `transcribe` 작업이 무음 구간 근처에서 긴 오디오를 나눠 OpenAI 호환 STT 로 보내고, 타임스탬프를 합쳐 `transcripts` / `transcript_segments` 에 저장한다. 작업 상태(기다리는 중·받아쓰는 중·완료·실패·취소)와 실패 사유는 `jobs` 에 있고, 녹음 목록이 이를 폴링해 보여 준다. 브라우저 Whisper 는 클라이언트가 진행하고 하트비트로 생존을 알린다.
3. **F03 전사문 고치기** (전사문 탭) — 전체 문장 목록을 `baseVersion` 과 함께 저장한다(낙관적 동시성 → 충돌 시 409). 저장 직전 상태는 `transcript_revisions` 스냅샷으로 남아 버전 기록에서 되돌릴 수 있다.
4. **F04 정리** (정리 탭) — `ai_drafts` 작업이 전사문(문장 ID 포함)을 Claude 구조화 출력으로 보내 요약·핵심 발언·다음 질문을 만든다. 담당자 수정본(`content`)과 AI 원본(`generated_content`)을 따로 보관하고, 근거 전사문 버전(`sources`)으로 "전사문이 바뀌었어요. 정리를 다시 만들면 반영돼요" 안내를 판단한다.
5. **F05 질문하기** (정리 탭 오른쪽 패널) — 녹음별 전사문을 Claude **custom content document**(문장 1개 = 콘텐츠 블록 1개)로 보내고 인용(citations)을 켠다. 응답의 `content_block_location`(0부터, 끝은 미포함) 블록 범위를 문장 ID·시간으로 바꿔 근거 칩으로 보여 주고, 누르면 `?tab=editor&media=…&seg=…&t=…` 로 전사문의 그 구간에 이동한다. 추천 질문(프리셋)으로 비용을 통제할 수 있다.
6. **F06 내보내기** (내보내기 탭) — TXT·SRT·VTT·Markdown·DOCX·JSON 을 만들어 `exports` 에 기록하고 파일을 저장한다. 같은 인터뷰의 '내보낸 파일'에서 다시 열기(미리보기)·내려받기할 수 있다.

## 데이터 모델

`src/lib/db/schema.ts` (Drizzle) — 마이그레이션 SQL 은 `drizzle/`.

| 테이블 | 내용 |
| --- | --- |
| `projects` | 인터뷰 (인터뷰이·진행자·날짜·태그·메모·용어 힌트·커버) |
| `media_files` | 녹음 (상태, **실패 코드·사유·상세**, 길이·코덱, 원본/오디오/파형 경로, 출처 `source`(파일 올리기·바로 녹음)와 바로 녹음의 질문 표시 `live_markers`) |
| `jobs` | 백그라운드 작업 (유형, 상태, 진행률·단계, 시도 횟수·재시도 시각, 외부 요청 ID, 실패 사유) |
| `transcripts` / `transcript_segments` | 녹음당 전사문 1개 (버전) / 문장(시작·끝 ms, 화자, 본문, 고침 여부) |
| `transcript_revisions` | 버전 기록 — 저장·다시 받아쓰기·되돌리기 직전 스냅샷 (최근 50개) |
| `ai_drafts` | 인터뷰당 정리 1개 (현재 내용·AI 원본·섹션별 검토 완료·근거 버전) |
| `qa_entries` | 질문하기 기록 (질문·추천 질문 키, 답 블록, 인용) |
| `exports` | 내보낸 파일 (형식·범위·파일명·근거 버전) |
| `visuals` | Higgsfield 생성물 (종류·모델·프롬프트·요청 ID·출력 파일) |
| `events` | 활동 기록 (정보 시트의 '최근 활동') |
| `interview_sessions` · `interview_questions` · `interview_invites` · `interview_runs` · `interview_answers` | 화상 답변 (질문·초대 링크·응답·답변 녹화) |
| `pre_interview_requests` | 사전 신청 (신청함) |

## 작업 실행기

- `src/lib/jobs/worker.ts` — `instrumentation.ts` 의 `register()` 와 첫 API 호출에서 시작되는 단일 인스턴스. 0.75초마다 유형별 동시 실행 수만큼 대기 작업을 원자적으로 집는다(`UPDATE … RETURNING`).
- 서버 재시작 시 처리 중이던 작업을 다시 대기열로 돌린다(Higgsfield 는 저장된 `request_id` 로 이어서 폴링).
- 일시적 오류(429·5xx·네트워크)는 `retryable` AppError → 지수 백오프 재시도, 최종 실패는 사유를 대상 레코드에 남긴다.
- 취소: 대기 중이면 즉시, 실행 중이면 `AbortSignal` 로 FFmpeg·HTTP 요청을 중단한다.
- **수평 확장**: Docker 형태는 단일 프로세스 전제(SQLite·메모리 내 실행기)다. Vercel 형태는 Postgres 의 원자적 `UPDATE` 로 작업을 잡아 인스턴스가 여러 개여도 같은 작업을 두 번 집지 않는다(docs/DEPLOY.md '알려진 한계').

## 제공자(Provider) 분리

| 영역 | 제공자 | 선택 방법 |
| --- | --- | --- |
| STT | OpenAI 호환(`openai`) · 브라우저 Whisper(`browser`) · 데모(`demo`) | `STT_BASE_URL`/`STT_API_KEY`/`STT_MODEL`, 화면에서 녹음마다 선택(녹음 메뉴의 `설정을 골라 받아쓰기`) |
| AI | Claude(`anthropic`, 기본 `claude-opus-5-5`) · OpenAI 호환 LLM · 데모 | `LLM_PROVIDER`, `ANTHROPIC_API_KEY` 등 |
| 비주얼 | Higgsfield | `HIGGSFIELD_API_KEY_ID`/`HIGGSFIELD_API_KEY_SECRET` |

데모 제공자는 외부 호출 없이 흐름만 보여 주며, 결과에는 항상 **데모** 표시가 붙는다(구현 원칙).

## 보안

- 모든 API 키는 서버 환경 변수에만 있고 브라우저로 전달되지 않는다.
- `STUDIO_PASSWORD` 설정 시: 화면은 `proxy.ts` 가 로그인으로 보내고, API 는 `apiRoute()` 가 HMAC 서명 세션 쿠키(HttpOnly·SameSite=Lax)를 검사한다. (proxy 는 요청 본문을 10MB 까지만 버퍼링하므로 API 인증을 라우트에서 처리해 대용량 업로드가 손상되지 않게 했다.)
- 로그인 시도 제한(`auth.ts`): 15분에 접속 주소별 10번 + 전체 50번, 들어올 때 세고 성공은 뺀다(동시 요청으로도 넘지 못함). 접속 주소는 `TRUSTED_PROXY_HOPS`(기본 0) 만큼만 `X-Forwarded-For` 오른쪽에서 읽는다 — 0 이면 헤더를 믿지 않고 한 묶음으로 센다. 기록은 만료 정리·개수 상한으로 메모리가 늘지 않는다. 로그인 후 `?next=` 는 같은 출처 경로만 허용한다(`safeNextPath`).
- 요청 본문 한도(`readJson`): 기본 1MB(로그인 4KB, 전사문 저장·브라우저 Whisper 결과 등록 24MB — 전체 200만 자). Content-Length 로 먼저 거르고, chunked 본문은 읽으며 세다가 넘으면 스트림을 취소하고 413.
- 업로드 원본: 형식은 확장자 허용 목록으로만 정하고(클라이언트 MIME 무시), 바이트는 막 만든(pending) 슬롯에만 받는다. FFmpeg 분석·추출은 디먹서 허용 목록(`-format_whitelist`, `UPLOAD_DEMUXERS`)으로만 열어 HLS·DASH·concat 처럼 다른 파일·URL 을 여는 형식을 거절하고(`UNSUPPORTED_FORMAT`), 분석 결과의 형식 이름도 다시 확인한다. 오류 상세에서는 서버 절대 경로를 지운다(`redactServerPaths`).
- 저장 파일 응답(`serveFile`): Content-Type 은 서버가 정한 값(원본은 확장자 고정 표)만, `nosniff` + `Content-Security-Policy: sandbox …; default-src 'none'`. 분석이 끝나지 않은 원본은 첨부로만 내려 준다.
- 파일 경로는 DB 에 `DATA_DIR` 기준 상대 경로만 저장하고 접근 시 경로 탈출을 검사한다. ID 는 영숫자 형식만 허용한다.
- 테스트 전용 라우트(`/api/dev/*`)는 `STUDIO_ENABLE_TEST_ROUTES=1` 일 때만 응답한다.

## 사용한 오픈소스

| 영역 | 오픈소스 (라이선스) |
| --- | --- |
| 프레임워크 | Next.js (MIT), React (MIT), TypeScript (Apache-2.0) |
| UI | Tailwind CSS (MIT), Radix UI (MIT), lucide (ISC), sonner (MIT), tw-animate-css (MIT), next-themes (MIT), Pretendard 글꼴 (OFL-1.1) |
| 데이터 | SQLite (Public Domain), better-sqlite3 (MIT), Drizzle ORM (Apache-2.0), Zod (MIT), TanStack Query (MIT) |
| 미디어 | FFmpeg (LGPL/GPL, 시스템 바이너리), wavesurfer.js (BSD-3), react-dropzone (MIT) |
| 음성 인식 | OpenAI Whisper 모델 (MIT), faster-whisper / CTranslate2 (MIT), transformers.js (Apache-2.0), ONNX Runtime Web (MIT) |
| 문서 | docx (MIT), react-markdown · remark-gfm (MIT), html-to-image (MIT) |
| 테스트 | Vitest (MIT), Playwright (Apache-2.0) |
