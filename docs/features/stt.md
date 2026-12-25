# S12-F02 STT 전사 (처리 상태·실패 안내)

> 검수 기준: **상태가 바뀌고, 성공 시 전사문이 나오며, 실패 시 사유가 보인다.**
> 화면: 인터뷰 › **녹음** 탭 (`?tab=files`). 화면에서는 이 기능을 **받아쓰기**라고 부릅니다.

녹음 탭의 각 녹음 줄(올리기·준비가 끝난 녹음)에 받아쓰기 상태와 버튼이 붙습니다. 받아쓰는 방법은 세 가지입니다.

| 방법 | 실행 위치 | 비용 | 결과 표시 |
| --- | --- | --- | --- |
| **서버 Whisper (OpenAI 호환)** — OpenAI `whisper-1`·`gpt-4o-transcribe-diarize`, Groq `whisper-large-v3-turbo`, 자체 호스팅 `stt-server/`(faster-whisper)·Speaches | 서버 | 제공자 요금 (자체 호스팅은 이용료 없음) | 실제 인식 |
| **브라우저 Whisper** — transformers.js + ONNX Runtime Web (Web Worker) | 담당자 브라우저 | 없음 (모델만 처음 한 번 내려받음) | 실제 인식 |
| **데모 받아쓰기** | 서버 | 없음 | 예시 문장 — 화면에 **데모** 표시. 개발·시험 전용(운영 빌드는 `STT_DEMO_ENABLED` 기본 `false` 라 목록에 없음) |

STT 이용료 없이도 실제로 동작하는 두 가지(브라우저 Whisper, 자체 호스팅 서버)를 함께 제공합니다.

## 1. 화면에서의 흐름

1. **올리면 바로 받아쓰기** — 끌어 놓는 칸 아래 `고급 설정`(접혀 있음)에 `올리면 바로 받아쓰기` 스위치와 방법·언어가 있습니다. 실제 서버 받아쓰기가 연결되어 있으면 기본으로 켜져 있고 서버 기본 언어(기본 한국어)로 받아씁니다. 서버 받아쓰기가 없고 브라우저 Whisper 를 쓸 수 있으면(서버 기본 방법이 브라우저일 때 — `STT_DEFAULT_PROVIDER=demo` 로 정하면 꺼짐) 역시 기본으로 켜져 있고, 접힌 줄에 “올리면 이 브라우저에서 한국어로 바로 받아써요 · 끝날 때까지 이 탭을 열어 두세요”가 보입니다. 이때는 녹음 준비(분석·오디오 추출)가 끝나는 순간 이 탭에서 브라우저 Whisper 가 받아쓰기를 시작하고(`src/components/stt/browser-auto.ts`), 여러 개를 올리면 한 번에 하나씩 차례로 받아씁니다. 작업공간의 다른 탭에 있어도 이어지고, 자동으로 시작한 받아쓰기를 취소하거나 스위치를 끄면 남은 대기열을 비웁니다. 둘 다 없으면 “받아쓰기 서버가 아직 연결되지 않았어요 · 설정 보기” 한 줄만 보입니다.
2. **화상 답변 받아쓰기** — 인터뷰이가 초대 링크로 녹화한 답변은 서버 받아쓰기가 있으면 서버가 바로 받아씁니다. 서버 받아쓰기가 없으면 서버는 데모 전사를 붙이지 않고(`STT_DEFAULT_PROVIDER=demo` 로 정한 배포만 예외 — `src/lib/interview/live.ts`), 담당자가 녹음 탭의 '화상 답변'을 열어 두면 받아쓰기 전 답변을 이 브라우저가 한 번에 하나씩 **Whisper Small** 로 받아씁니다(`src/components/interview/use-answer-transcription.ts`). 답변이 짧아 Small 도 금방 끝나고, Base 는 짧은 한국어 조각을 지어낸 문장으로 바꾸는 일이 있어서입니다. 브라우저로 받아써도 서버 받아쓰기와 같이 질문 문장이 첫 구간으로 붙고, 한 응답자의 답변이 모두 받아써지면 정리가 시작됩니다(`importBrowserTranscript`). 자동으로 시작한 받아쓰기는 담당자가 고른 받아쓰기 설정을 덮어쓰지 않습니다.
3. **받아쓰기 전** → 줄의 `받아쓰기 시작` 한 번으로 기본 설정(마지막에 고른 방법·언어, 처음에는 서버 기본값)으로 대화상자 없이 시작합니다.
   방법(서버에서 받아쓰기 / 이 브라우저에서 받아쓰기 + 모델 / 데모)과 언어(한국어·영어·일본어·중국어·자동 감지)를 고르려면 줄의 `녹음 메뉴`(⋯) → `설정을 골라 받아쓰기`. 이 대화상자에 인터뷰 정보의 **용어 힌트**가 보이고, 서버 Whisper 요청에 함께 전달됩니다.
4. **기다리는 중 → 받아쓰는 중**: 줄의 칩 대신 진행 표시가 나옵니다 — “받아쓰기 차례를 기다리는 중이에요” → 움직이는 캡슐 막대 + “받아쓰는 중이에요 · 40%” + 진행 막대 + “다른 화면으로 가도 계속돼요 · 단계 문구”(긴 녹음은 `2/5 구간`처럼 몇 번째 조각인지, 재시도 중이면 `2/3번째 시도`). 줄의 `취소` 버튼.
   브라우저 Whisper 는 **모델 내려받기 %**, **받아쓰기 % (n/N 부분)**, 녹음 길이를 따로 보여 주고, “이 브라우저에서 받아쓰는 중이라 탭을 닫으면 멈춰요”를 덧붙입니다.
4. **받아쓰기 완료**: `받아쓰기 완료` 칩(+ 데모면 `데모` 칩)과 “받아쓰기 완료” 알림, `문장 N개 · 제공자 · 모델 · 언어`, 전사문 앞 3문장 미리보기(시간 포함), `전사문에서 보기`(딥 링크 `?tab=editor&media=<id>`). 메뉴의 `다시 받아쓰기`(확인 대화상자: 지금 전사문은 버전 기록에 남고 새 결과로 바뀜).
5. **받아쓰기 실패**: `받아쓰기 실패` 칩과 “받아쓰지 못했어요” 아래 원인 한 줄 + 오류 코드 + `다시 시도`(마지막 설정 그대로). 주소·HTTP 상태·모델·환경 변수 이름 같은 기술 상세는 `기술 상세 보기`를 펼쳐야 보입니다. 새로고침해도 남아 있습니다. 메뉴의 `설정을 바꿔 다시 받아쓰기`. 다시 받아쓰기가 실패해도 이전 전사문은 그대로 남고 그 사실을 표시합니다(“이전 전사문(문장 N개)은 그대로 있어요”).
6. **취소됨**: `취소됨` 칩, “받아쓰기를 취소했어요”, `다시 받아쓰기`.
7. 목록 머리의 **받아쓰기 전 녹음 모두 받아쓰기 (N)**: 받아쓰기 전이고 진행 중인 작업도 없는 녹음이 2개 이상일 때만 보입니다. “녹음 N개를 받아쓸까요?”로 개수를 확인한 뒤(방법·언어는 접힌 `고급 설정`) 서버 제공자로 한 번에 시작합니다.

상태는 작업 대기열(`jobs`, type `transcribe`)에 저장되며 녹음 목록이 받아쓰는 중일 때 1.5초마다 새로 고쳐집니다. 상태가 바뀌면(완료·실패·취소) 전사문·버전 기록·인터뷰 통계 캐시를 무효화하고, 서버 받아쓰기 결과를 알림으로 알립니다.
같은 상태는 인터뷰 머리의 상태 칩(`받아쓰기 전` · `받아쓰는 중` · `받아쓰기 실패` …)과 홈의 '확인할 일'(받아쓰기 실패 → 그 인터뷰의 녹음 탭)에도 보입니다.

## 2. 구현 파일

| 파일 | 내용 |
| --- | --- |
| `src/lib/stt/service.ts` | `startTranscription(mediaId, {provider, language, model})` — 검증(녹음 준비·오디오 존재·진행 중 409·제공자 설정·언어/모델 형식), 대기열 등록, 활동 기록. 브라우저 작업 수명 주기 `reportBrowserProgress` · `failBrowserJob` · `importBrowserTranscript` |
| `src/lib/stt/transcribe-job.ts` | `transcribeHandler` (concurrency 1, maxAttempts 2) — openai·demo 실행, `writeTranscriptFromStt` 저장(이전 전사문은 `retranscribe` 버전 기록), 결과 `{segmentCount, durationMs, chunks, …}`, onFail/onCancel 활동 기록·임시 파일 정리. 진행 보고는 0.65초 뒤 마지막 상태를 한 번 더 기록해 단계 문구가 멈춰 보이지 않게 함 |
| `src/lib/stt/run-server.ts` | 서버 STT 실행: 분할 계획 → 구간 추출 → 구간별 STT(재시도) → 시간 보정·병합. 구간 결과를 `DATA_DIR/tmp/stt/<jobId>/` 에 저장해 **작업 재시도·서버 재시작 시 끝난 구간은 다시 보내지 않음**(이용료 절감). 재시도 사이에 분할 계획이 바뀌면(`STT_CHUNK_SECONDS`·파일 길이 변경) 이전 계획의 구간 결과는 버리고, 구간 결과에 시간 범위를 남겨 계획과 맞을 때만 다시 쓴다(문장 중복·시간 역전 방지). 단계 문구에는 제공자·모델 이름을 넣지 않음 |
| `src/lib/stt/chunking.ts` | ffmpeg `silencedetect`(stderr 를 줄 단위로 해석 — 긴 녹음도 잘림 없음), `planChunks`(경계 ±20% 안 무음 중앙, 없으면 강제 절단, 1.2배 이하 나머지는 합침), `extractChunk`(16kHz mono MP3 재인코딩) |
| `src/lib/stt/providers/openai.ts` | openai SDK `audio.transcriptions.create` (`maxRetries: 0`), prompt 구성(용어 힌트 + 직전 구간 끝부분 — **Whisper 토큰 예산** 안에서, 반복 환각이면 제외), 구간 재시도(지수 백오프·`Retry-After` 우선·최대 3회), `verbose_json` 거부 시 `json` 으로 자동 낮춤 |
| `src/lib/stt/http-fetch.ts` | STT 전용 fetch(node:http/https) — Node 내장 fetch 의 300초 응답 대기 한도 없이 `STT_TIMEOUT_SEC` 만 적용(자체 호스팅 CPU 서버 대비), gzip/br 해제 |
| `src/lib/stt/errors.ts` | 제공자 오류 → 화면 원인 한 줄(해요체)·코드, 기술 상세(주소·HTTP 상태·모델·환경 변수 이름)는 `detail` 로, API 키·토큰 가리기, 무료 한도 문구 `FREE_LIMIT_MESSAGE` |
| `src/lib/stt/normalize.ts` | verbose_json · diarized_json(화자) · words · SRT/VTT · json/text(시간 없음) 정규화, 무음 환각 제거, 언어 코드 정규화, 브라우저 결과 정리 |
| `src/lib/stt/providers/demo.ts` | 데모 받아쓰기(첫 문장 `※ 데모 결과예요 — 실제 받아쓰기가 아니에요.`, 녹음 길이에 고르게 배치) |
| `src/lib/stt/options.ts` | 언어·브라우저 모델 목록·표시 이름 (서버·클라이언트 공용) |
| `src/workers/whisper.worker.ts`, `whisper-protocol.ts` | 브라우저 Whisper Web Worker — `pipeline('automatic-speech-recognition')`, WebGPU(실제 GPU 어댑터일 때)→실패 시 WASM, `return_timestamps`, `chunk_length_s: 30`, `stride_length_s: 5`, 모델 내려받기·구간 진행률·부분 문장 보고 |
| `src/components/stt/browser-runner.ts` | 메인 스레드 실행기(모듈 저장소 + `useSyncExternalStore`): 오디오 받기·16kHz 디코딩·작업자 실행·5초마다 생존 신호·결과 등록·실패 보고·취소, 탭 닫기 경고 및 `sendBeacon` 실패 보고, WebGPU 확인 |
| `src/components/stt/transcription-controls.tsx` | 녹음 줄의 받아쓰기 부품 — 상태 칩 `TranscriptionChip`, 주요 행동 1개 `TranscriptionAction`(받아쓰기 시작·취소·다시 받아쓰기), 메뉴 항목 `TranscriptionMenuItems`, 본문 `TranscriptionBody`(진행·실패·취소·미리보기), `TranscribeAllButton` |
| `src/components/stt/start-transcription-dialog.tsx`, `use-transcription.ts`, `prefs.ts` | `설정을 골라 받아쓰기`·`다시 받아쓰기`·`설정을 바꿔 다시 받아쓰기` 대화상자(다시 받아쓰기에서는 방법·언어가 `고급 설정`으로 접힘), 시작·취소 훅, 마지막 선택 기억(localStorage) |
| `src/components/media/upload-dropzone.tsx`, `media-list.tsx` | 끌어 놓는 칸과 `고급 설정`(올리면 바로 받아쓰기·방법·언어), 녹음 목록 줄 |
| `src/app/api/media/[mediaId]/transcribe/route.ts` | `POST {provider?, language?, model?}` → `{job, media}` (진행 중이면 409) |
| `src/app/api/jobs/[jobId]/client/route.ts` | `PATCH`/`POST {progress?, stage?}` 생존 신호 · `{status:"failed", message, detail?, code?}` 실패 보고 (끝난 작업이면 409 → 브라우저가 멈춤) |
| `src/app/api/media/[mediaId]/transcript/import/route.ts` | `POST {jobId, model, language, segments[]}` 브라우저 결과 등록 → 전사문 저장 + 작업 완료 (빈 결과면 작업 실패 + 422) |
| `stt-server/` | 자체 호스팅 STT 서버(FastAPI + faster-whisper, OpenAI 호환), `requirements.txt`(고정), `Dockerfile`(CPU/GPU), `README.md`, `smoke-test.sh` |
| `tests/mocks/stt.ts` | OpenAI 호환 STT 목 (multipart 해석, 모드: ok·auth_error·rate_limit·server_error·empty·diarized·text_only·bad_request·reject_verbose·delayMs·failTimes·failAfter, 받은 필드 기록 `GET /stt/__requests`) |
| `tests/unit/stt-*.test.ts`, `tests/e2e/f02-*.spec.ts` | 단위·통합·E2E 테스트 |

## 3. 동작 방식

### 3.1 서버 제공자 (OpenAI 호환)

- 입력: F01 이 만든 받아쓰기용 오디오(`audio.mp3`, 16kHz mono 48kbps ≈ 시간당 21MB).
- **분할**: 길이가 `STT_CHUNK_SECONDS × 1.2` 이하면 그대로 한 번에 보냅니다. 더 길면 녹음 전체의 무음 구간을 찾아(-35dB, 0.35초 이상) 각 경계 ±20% 안의 무음 한가운데에서 자르고(없으면 그 지점에서), 구간을 `-ss/-t` 로 다시 인코딩해 `DATA_DIR/tmp/stt/<jobId>/` 에 만든 뒤 차례로 보냅니다. 무음 검출·구간 추출은 입력을 mp3 디먹서로 고정해(`-format_whitelist mp3 -f mp3`) 올린 원본 형식을 다시 해석하지 않습니다. 응답 시각에 구간 시작 시각을 더해 이어 붙이고 임시 파일은 지웁니다.
- **요청**: `file`(audio/mpeg), `model`, `response_format`(`verbose_json`, 모델 이름에 `diarize` 가 있으면 `diarized_json` + `chunking_strategy: auto`), `timestamp_granularities: ["segment"]`(verbose_json), `language`(자동 감지면 생략), `prompt`(용어 힌트 `용어: …` + 직전 구간 끝부분 — diarize 모델은 미지원이라 생략).
- **prompt 토큰 예산**: Whisper 는 prompt 의 **마지막 224토큰**만 쓰고(faster-whisper 는 223) 넘친 **앞부분**을 조용히 버립니다. 용어 힌트가 앞에 오므로, 글자 수로만 자르면(한글은 고유명사 기준 글자당 약 1토큰) 가장 먼저 적은 — 보통 가장 중요한 — 인터뷰이·회사 이름이 빠졌습니다. 그래서 글자 종류별 토큰 어림값(한글 1.25 · 영문 0.35 · 숫자 0.6 · 문장부호 1 · 한자 1.6 …, 실제 Whisper 다국어 토크나이저보다 넉넉하게)으로 예산을 맞춥니다:
  - 용어 힌트는 **적은 순서대로** 넣다가 약 130토큰(한글 고유명사 약 15~20개, 약 100자)을 넘기 전에 멈춥니다 — 뒤쪽 용어가 빠지고 앞쪽 용어는 남습니다. 중요한 용어를 앞에 적어 주세요.
  - 직전 구간 문맥은 남은 예산(전체 약 200토큰) 안에서 끝부분만(최대 160자, 낱말 단위) 붙입니다.
  - 실제 토크나이저(`openai/whisper-tiny` tokenizer.json)로 무작위 용어 목록 2,000개를 재 보면 가장 긴 prompt 도 168토큰으로 224토큰 창 안에 들어갑니다.
- **재시도**: 429·5xx·연결 실패·시간 초과는 구간 단위로 최대 3회(지수 백오프, `Retry-After` 우선) 다시 보내고, 그래도 안 되면 재시도 가능 오류로 작업 대기열에 넘겨 한 번 더(최대 2회 시도) 실행합니다 — 이때 끝난 구간은 저장된 결과를 씁니다. 그 사이 `STT_CHUNK_SECONDS` 를 바꿔 재시작하면(시간 초과·용량 초과 안내에 따라) 새 분할 계획으로 처음부터 받아쓰고, 이전 계획의 구간 결과는 섞지 않습니다.
- **오류 → 사유** (작업에 저장, 화면 `ErrorNotice` — 화면에는 원인 한 줄, 기술 값은 접힌 상세):

| 코드 | 상황 | 화면 원인 한 줄(요약) | 재시도 |
| --- | --- | --- | --- |
| `STT_NOT_CONFIGURED` | `STT_BASE_URL` 없음 | 서버 받아쓰기가 연결되지 않았어요. 이 브라우저에서 받아쓸 수 있어요 (상세: 관리자 설정 이름) | – |
| `STT_AUTH` | 401/403 | 받아쓰기 서버의 API 키가 맞지 않거나 권한이 없어요. 설정에서 연결을 확인해 주세요 | 아니오 |
| `STT_QUOTA` | 429 + insufficient_quota | 오늘 무료 받아쓰기 시간을 다 썼어요. 내일 다시 시도하거나 브라우저에서 받아쓸 수 있어요 | 아니오 |
| `STT_RATE_LIMIT` | 429 | 받아쓰기 요청이 잠시 몰렸어요 — 잠시 후 자동으로 다시 시도 (제공자 메시지에 하루 한도가 보이면 무료 한도 문구) | 예 |
| `STT_TOO_LARGE` | 413 | 녹음 조각이 받아쓰기 서버가 받는 크기를 넘었어요 (상세: `STT_CHUNK_SECONDS` 줄이기) | 아니오 |
| `STT_BAD_REQUEST` | 400/415/422 | 받아쓰기 서버가 요청을 받지 않았어요. 언어 설정이나 녹음 형식을 확인해 주세요 (상세: 제공자 메시지) | 아니오 |
| `STT_NOT_FOUND` | 404 | 받아쓰기 서버 주소나 모델 이름이 맞지 않아요 (상세: 주소·모델) | 아니오 |
| `STT_UNAVAILABLE` | 5xx·연결 실패 | 받아쓰기 서버에 연결하지 못했어요 / 잠시 문제가 생겼어요 (상세: 주소·HTTP 503 …) | 예 |
| `STT_TIMEOUT` | 시간 초과 | 받아쓰기 서버가 N초 안에 답하지 않았어요 | 예 |
| `STT_EMPTY` | 결과 없음 | 녹음에서 말소리를 찾지 못했어요 | 아니오 |
| `AUDIO_MISSING` 등 | 파일 문제 | 받아쓰기용 소리 파일을 찾을 수 없어요 | 아니오 |

  기술 상세에는 `HTTP 상태 · 서버 주소 · 모델 · 제공자 메시지` 가 남고, API 키·`Bearer` 토큰·`sk-…` 형태 값은 `***` 로 가립니다.
- **응답 정규화**: verbose_json 구간(초→ms, 신뢰도 = exp(avg_logprob)), Whisper 자체 기준(no_speech_prob ≥ 0.6 이고 avg_logprob ≤ −1)의 무음 환각 구간 제외, diarized_json 화자(`화자 A`), 단어만 있는 응답은 문장으로 묶음, SRT/VTT 문자열, 시간 없는 `json/text` 는 문장으로 나누고 `hasTimestamps=false`.
- 결과는 `writeTranscriptFromStt` 로 저장(source `stt`, provider `openai`, model, language — 자동 감지면 응답 언어). 기존 전사문은 `retranscribe`(다시 받아쓰기) 버전 기록으로 남습니다.

### 3.2 데모 제공자

실제 인식 없이 예시 인터뷰 문장을 녹음 길이에 맞춰 배치합니다(첫 문장은 데모 안내문). `isDemo=true`, source `demo` 로 저장되어 녹음 목록·전사문 등에서 **데모** 로 표시됩니다. 진행 상태를 보이도록 `STT_DEMO_DELAY_MS`(기본 2.4초) 동안 단계를 나눠 보고합니다.

### 3.3 브라우저 Whisper

> **음성이 어디에 있나**: 인식은 담당자 브라우저에서 하고 **외부 STT 서비스로 음성을 보내지 않습니다**(이용료 없음). 다만 올린 원본과 추출한 16kHz 오디오는 다른 방법과 마찬가지로 **이 서버(`DATA_DIR`)에 보관**되고, 브라우저는 이 서버의 `/api/media/:id/audio` 에서 오디오를 받아 옵니다. `설정을 골라 받아쓰기` 대화상자도 이렇게 안내합니다("음성이 브라우저 밖으로 나가지 않는다"고 하지 않습니다). 처음 한 번 Hugging Face 에서 모델 파일만 내려받습니다.

1. `POST /api/media/:id/transcribe {provider:"browser", language, model}` → 서버가 `processing` 작업을 만듭니다(서버는 이 작업을 집어가지 않음).
2. 브라우저가 `/api/media/:id/audio` 를 받아 `AudioContext({sampleRate:16000})` 로 디코딩(안 되면 `OfflineAudioContext` 로 다시 표본화)해 Float32Array 를 Web Worker 로 넘깁니다(전송 가능 객체 — 복사 없음).
3. Worker(`new Worker(new URL("../../workers/whisper.worker.ts", import.meta.url), {type:"module"})` — Turbopack 이 작업자 묶음을 따로 만듭니다)에서 `pipeline("automatic-speech-recognition", model, {device, dtype})` 실행.
   - 장치: 실제 GPU 어댑터가 있으면 WebGPU(인코더 fp32·Turbo 는 fp16, 디코더 q4), 아니면 WASM(인코더·디코더 q8). WebGPU 초기화에 실패하면 WASM 으로 다시 시도.
   - ONNX Runtime WASM 바이너리는 **이 앱이 번들한 같은 출처 파일**(`/_next/static/media/ort-wasm-simd-threaded.asyncify.*.wasm`)을 씁니다. transformers.js 기본값(jsDelivr CDN)을 쓰지 않으므로 CDN 이 막힌 환경에서도 동작합니다. 모델 파일만 huggingface.co 에서 내려받아 브라우저 캐시(Cache Storage)에 저장합니다.
   - 진행률: 모델 내려받기(`progress_total`), 받아쓰기는 30초 창 단위(`WhisperTextStreamer.on_finalize` 횟수 / 창 수), 부분 인식 문장.
4. 5초마다 `PATCH /api/jobs/:id/client {progress, stage}` (생존 신호). 2분 끊기면 서버가 `BROWSER_ABANDONED` 로 실패 처리. 작업이 취소·종료되어 409 가 오면 브라우저도 멈춥니다.
5. 끝나면 `POST /api/media/:id/transcript/import` → 서버가 작업(provider browser·processing·같은 녹음)을 확인하고 저장(source `browser`) 후 작업 완료. 실패는 `PATCH {status:"failed", message}` → `BROWSER_STT_FAILED`.
6. 실행 중 탭을 닫으려 하면 브라우저 경고, 실제로 닫히거나 새로고침되면 `sendBeacon` 으로 `BROWSER_TAB_CLOSED`(“브라우저 탭이 닫히거나 새로고침되어 받아쓰기가 멈췄어요.”)를 남깁니다.
7. 모델: `whisper-tiny`(확인용 · 약 41MB), `whisper-base`(기본 · 약 77MB), `whisper-small`(약 249MB), `whisper-large-v3-turbo`(WebGPU+shader-f16 필요). 한 번에 하나만 실행합니다(다른 녹음을 받아쓰는 중이면 `받아쓰기 시작`이 막히고 이유를 알려 줌).

### 3.4 자체 호스팅 STT 서버 (`stt-server/`)

FastAPI + faster-whisper 1.2.1, OpenAI 호환 `POST /v1/audio/transcriptions`(json·text·verbose_json·srt·vtt), `GET /v1/models`, `GET /health`, 선택적 Bearer 키, VAD. 실행·Docker·환경 변수는 [`stt-server/README.md`](../../stt-server/README.md) 참고. 앱은 `STT_BASE_URL=http://<호스트>:8000/v1` 로 연결합니다.

## 4. 설정 (서버 환경 변수)

| 이름 | 기본값 | 설명 |
| --- | --- | --- |
| `STT_BASE_URL` | (없음) | OpenAI 호환 주소 (예: `https://api.openai.com/v1`, `https://api.groq.com/openai/v1`, `http://127.0.0.1:8000/v1`). `STT_API_KEY`(또는 `OPENAI_API_KEY`)만 있으면 OpenAI 로 간주 |
| `STT_API_KEY` | (없음) | API 키 — 서버에서만 사용, 로그·화면에 남기지 않음. 자체 호스팅에 키가 없으면 비워 두세요 |
| `STT_MODEL` | `whisper-1` | 모델 (`diarize` 포함 시 화자 구분 형식 자동) |
| `STT_LABEL` | 자동 | 화면 표시 이름 (예: `Groq Whisper`, `자체 Whisper 서버`) |
| `STT_LANGUAGE` | `ko` | 기본 언어 (`auto` = 자동 감지). 올리면 바로 받아쓰기도 이 언어로 시작 |
| `STT_CHUNK_SECONDS` | `600` | 분할 길이(초, 최소 60) |
| `STT_TIMEOUT_SEC` | `900` | 구간 하나의 응답 대기 한도(초) |
| `STT_DEFAULT_PROVIDER` | 자동 | `openai` · `browser` · `demo` (비우면 STT 설정 시 openai, 아니면 browser) |
| `STT_BROWSER_ENABLED` / `STT_DEMO_ENABLED` | `true` / 운영 빌드 `false`(개발·시험 `true`) | 브라우저 Whisper·데모 받아쓰기 사용 여부 |
| `STT_DEMO_DELAY_MS` | `2400` | 데모 진행 표시 시간(ms) |
| `STT_RETRY_BASE_MS` | `1000` | 구간 재시도 백오프 시작값(ms, 테스트용 조정) |

## 5. 검수 방법

준비: `npm run build && npm start` (또는 E2E 와 같이 목 서버 사용). `새 인터뷰`를 만들고 녹음 탭에 음성 파일(예: `tests/fixtures/jfk-speech.mp3`)을 올립니다.

1. **상태가 바뀐다**: 녹음 줄의 `받아쓰기 시작`(방법·언어를 고르려면 `녹음 메뉴` → `설정을 골라 받아쓰기`). 줄이 `받아쓰기 전` → “받아쓰기 차례를 기다리는 중이에요” → “받아쓰는 중이에요 · n%”(막대·단계 문구) → `받아쓰기 완료` 로 바뀌는지 봅니다. 받아쓰는 중 `취소` 를 누르면 `취소됨`.
2. **성공 시 전사문이 나온다**: 완료되면 `문장 N개 · 제공자 · 모델 · 언어` 와 전사문 앞부분(시간 포함)이 줄에 나오고, `전사문에서 보기` 로 전사문 탭에서 전체 문장과 시간 정보를 볼 수 있습니다. 새로고침해도 그대로입니다.
   - 계정 없이 실제 인식 확인: `설정을 골라 받아쓰기` → 방법 `이 브라우저에서 받아쓰기`, 모델 `Whisper Tiny` 또는 `Base`, 언어 `영어` → *“And so my fellow Americans, ask not what your country can do for you…”*
   - 이용료 없는 서버 인식: `stt-server` 실행 후 `STT_BASE_URL=http://127.0.0.1:8000/v1` 로 앱 재시작 → `서버에서 받아쓰기`(올리면 바로 받아쓰기가 기본으로 켜짐).
   - 데모: 방법 `데모` → 결과와 줄에 `데모` 칩, 첫 문장이 데모 안내문.
3. **실패 시 사유가 보인다**: 예) `STT_API_KEY` 를 틀린 값으로 두고 서버 받아쓰기로 시작 → `받아쓰기 실패` 칩과 “받아쓰지 못했어요” · “받아쓰기 서버의 API 키가 맞지 않거나 권한이 없어요…” · 코드 `STT_AUTH`. `기술 상세 보기`를 펼치면 HTTP 401·주소·`STT_API_KEY`(키 값은 `***`). 새로고침해도 남아 있고, 키를 고친 뒤 `다시 시도` 하면 완료됩니다. 서버 주소를 꺼 두면 “받아쓰기 서버에 연결하지 못했어요”, 무음 파일이면 “녹음에서 말소리를 찾지 못했어요”.
4. 긴 녹음: `STT_CHUNK_SECONDS=60` 으로 2~3분 녹음을 올리면 단계 문구가 `1/3 구간` → `2/3` → `3/3` 으로 바뀌고 문장 시각이 원본 기준으로 이어집니다.

## 6. 테스트

| 명령 | 내용 |
| --- | --- |
| `npx vitest run tests/unit/stt-*.test.ts` | 정규화(verbose/diarized/words/SRT/VTT/text, 무음 환각·시간 보정), 분할 계획·실제 ffmpeg 무음 검출·구간 추출, 오류 매핑(화면 문구에 HTTP 상태·주소·모델·환경 변수 이름이 없고 상세에만 있음, 크레딧 부족·하루 한도·분당 한도 구분)·키 가리기·Retry-After, 처리기(목 STT HTTP 서버: 단일·3구간·429 재시도·401·계속되는 503·구간 결과 재사용·**재시도 사이 분할 계획 변경 시 이전 구간 결과 버림**·빈 결과·형식 낮춤·diarize·자동 감지·취소·다시 받아쓰기 기록·데모·오디오 없음), **Whisper prompt 토큰 예산**(40개 용어 + 직전 구간 → 앞쪽 용어 유지), 서비스(검증·브라우저 수명 주기·STT 전용 fetch) |
| `STT_INTEGRATION_URL=http://127.0.0.1:8000/v1 npx vitest run tests/unit/stt-server-integration.test.ts` | **실제 stt-server(faster-whisper)** 로 올리기 → 분석 → 자동 받아쓰기 → 저장 전체 파이프라인, 긴 녹음 3구간 분할 (환경 변수가 없으면 건너뜀) |
| `E2E_PORT=3410 E2E_MOCK_PORT=3411 npx playwright test tests/e2e/f02-transcription.spec.ts tests/e2e/f02-browser-whisper.spec.ts` | 목 Whisper 성공(상태 전환·미리보기·용어 힌트·딥 링크), 브라우저 Whisper 안내 문구(외부 STT 로 보내지 않음·원본은 이 서버에 보관), 실패 원인(API 키)·새로고침 유지·환경 변수 이름은 기술 상세에만·다시 시도, 데모 칩, 취소, 다시 받아쓰기(버전 증가), 올린 뒤 자동 받아쓰기 + 긴 녹음 분할, 받아쓰기 전 녹음 모두 받아쓰기, **브라우저 Whisper(whisper-tiny) 실제 인식** (huggingface.co 에 접속할 수 없으면 사유를 남기고 건너뜀) |

이 저장소에서 확인한 실제 인식 결과:

- 브라우저 Whisper (whisper-tiny, WASM, headless Chromium): `And so my fellow Americans ask not what your country can do for you, ask what you can do for your country.`
- 자체 호스팅 stt-server (faster-whisper tiny, CPU int8): `And so, my fellow Americans, ask not what your country can do for you, ask what you can do for your country.`

## 7. 알려진 한계

- 화자 구분은 diarize 모델(OpenAI `gpt-4o-transcribe-diarize`)을 쓸 때만 됩니다. 긴 녹음을 나눠 보내면 구간마다 화자 표시(A/B)가 서로 일치하지 않을 수 있어 전사문의 `화자 이름`으로 정리해야 합니다.
- `gpt-4o-transcribe` 처럼 `verbose_json` 을 지원하지 않는 모델은 본문만 받아 **시간 정보 없이** 문장으로 나눠 저장합니다(`시간 정보 없음` 표시).
- 브라우저 Whisper 는 탭이 열려 있어야 하고 한 번에 하나만 실행합니다. 교차 출처 격리(COOP/COEP)가 없으면 WASM 은 단일 스레드라 CPU 실행이 느립니다. 녹음 전체를 메모리에 올리므로 아주 긴 녹음(수 시간)은 서버 방식을 권장합니다. 모델은 huggingface.co 에서 내려받습니다.
- 작은 Whisper 모델(tiny)은 같은 말을 반복하는 환각이 생길 수 있습니다. 실제 사용은 `large-v3-turbo`(서버) 또는 `base` 이상(브라우저)을 권장합니다. 정확도·처리 시간은 모델·장비·녹음 상태에 따라 달라 수치를 약속하지 않습니다.
- 다시 받아쓰기가 실패하면 이전 전사문은 유지되지만, 그 이전에 고친 내용과 합치지는 않습니다(새 결과로 바뀌며 이전 것은 버전 기록에 있음).
- 서버 작업 실행기는 한 번에 받아쓰기 1건씩(concurrency 1) 처리합니다. 여러 녹음을 한꺼번에 받아쓰면 차례로 진행됩니다.
- 용어 힌트는 Whisper prompt 창(224토큰) 때문에 앞쪽 약 130토큰(한글 고유명사 15~20개 정도)만 전달됩니다. 용어가 많으면 중요한 것부터 적어 주세요. 토큰 수는 어림값이라 드물게 쓰는 한글 음절이 아주 많으면 실제 토큰이 더 많을 수 있습니다.
