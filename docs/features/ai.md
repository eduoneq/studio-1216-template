# S12-F04 정리(요약·핵심 발언·질문지 초안) · S12-F05 질문하기(전사 근거 AI 질의)

> **S12-F04 검수 기준**: 요약, 핵심 발언, 질문지 초안이 생성되고, 고쳐 저장할 수 있다.
> **S12-F05 검수 기준**: 질문에 대한 답과 출처 구간이 함께 보이고, 그 구간으로 이동할 수 있다.

인터뷰 작업공간의 **정리** 탭과 그 오른쪽 **질문하기** 패널(휴대폰은 정리 아래 `질문하기` 줄을 눌러 여는 시트)입니다. 화면에서는 질문지 초안을 **다음 질문**, 출처 구간을 **근거**라고 부릅니다.
둘 다 저장된 전사문(S12-F03 에서 담당자가 고친 최신 버전)을 근거로 하며, 모든 결과에 근거 문장이 연결되어 누르면 전사문의 그 문장으로 이동합니다(`?tab=editor&media=<id>&seg=<문장 id>&t=<ms>`, 여러 문장 근거는 `&segEnd=<마지막 문장 id>` 까지 함께 강조).

| AI 제공자 | 선택 | 정리 (F04) | 질문하기 (F05) | 화면 표시 |
| --- | --- | --- | --- | --- |
| **Claude** (기본 `claude-opus-5-5`) | `LLM_PROVIDER=anthropic` 또는 `ANTHROPIC_API_KEY` 만 설정 | 구조화 출력(`output_config.format`, Zod 스키마) | 인용(citations) — 녹음별 custom content document, 문장 1개 = 블록 1개 | 만든 곳·모델 |
| **OpenAI 호환 LLM** (Ollama·vLLM·LM Studio 등) | `LLM_PROVIDER=openai-compatible` + `LLM_BASE_URL` (+ `LLM_CONTEXT_TOKENS` 권장, §4.1) | `response_format: json_schema`(strict) → 거부되면 `json_object` 로 낮춤 | 모델이 고른 문장 ID(`M1-S3`) → 근거 문장 | 만든 곳·모델 |
| **데모** (키 없음) | 키가 없거나 `LLM_PROVIDER=demo` | 규칙 기반 발췌(긴 발언·숫자 발언·자주 나온 낱말·정해진 질문 틀) | 낱말 겹침 검색 + 찾은 문장 인용 | 정리 탭 맨 위 한 줄 “데모 결과예요. 실제 AI 정리가 아니에요.”, 질문하기 패널·답에 **데모** 칩 |

데모 결과는 본문도 AI 분석인 척하지 않습니다(예: 개요 첫 문장 “데모 결과예요. 실제 AI 정리가 아니라 전사문에서 문장을 골라 만든 정리예요.”, 질문하기 답은 “데모: …”로 시작).

**데모 받아쓰기를 근거로 만든 결과**도 데모입니다. 실제 AI(Claude 등)가 만들었어도 근거 전사문이 데모 받아쓰기 결과면 정리 탭 맨 위 한 줄 “데모 받아쓰기를 근거로 만든 정리예요. 실제 인터뷰 내용과 달라요.”(`data-testid="ai-notice"`, `data-demo="true"`)와 답의 `데모 받아쓰기 기준` 칩(`data-testid="qa-demo-basis"`)이 붙고,
내보낸 파일에도 `데모`가 들어갑니다. 데모 여부는 **만든 시점에** 근거마다 기록하므로(`sources[].isDemo`) 나중에 같은 녹음을 실제 STT 로 다시 받아써도
이미 만든 결과의 데모 표시는 남고(“전사문이 바뀌었어요. 정리를 다시 만들면 반영돼요”와 함께) 다시 만들어야 풀립니다. 실제 받아쓰기로 만든 결과는 나중에 데모로 다시 받아써도 데모가 붙지 않습니다.
기록이 없는 예전 결과만 현재 전사문 상태로 판단합니다(`isDemoSource`, 화면 DTO 의 `basedOnDemo` 와 내보낸 파일이 같은 규칙).

AI 가 연결되지 않았으면 정리 탭 맨 위 같은 자리에 “AI 정리는 연결 후 쓸 수 있어요.” + `설정 보기`(`/settings`) 한 줄만 둡니다. 환경 변수 이름이나 배포 단계는 작업 화면에 쓰지 않고 설정 화면에서 안내합니다.

## 1. 화면에서의 흐름

### 1.1 정리 (S12-F04)

1. **처음 만들기** — “정리를 아직 만들지 않았어요”와 버튼 하나 `정리 만들기`. 받아쓰기가 끝난 녹음이 2개 이상일 때만 ‘정리에 쓸 녹음’ 목록(기본: 모두 선택, 문장 수·길이·`데모 받아쓰기` 칩)이 보이고, 1개면 “<녹음 이름> 전사문으로 만들어요” 한 줄입니다.
   받아쓰기가 끝난 녹음이 없으면 “받아쓰기가 끝나면 정리를 만들 수 있어요”(녹음도 없으면 “아직 녹음이 없어요”) + `녹음 탭으로 가기`.
2. **만드는 중** — 움직이는 캡슐 막대(`ProcessingVisual`, 움직임 줄이기 설정이면 멈춤) + “정리하는 중이에요 · n%” + 단계 문구(진행률에 따라 “전사문을 읽는 중이에요” → “AI가 정리를 쓰는 중이에요” → “근거 문장을 잇는 중이에요”, 재시도 대기면 “잠시 뒤 다시 시도해요”) + 지난 시간 + “다른 화면으로 가도 계속돼요” + `만들기 취소`.
   서버에서 계속 진행되므로 다른 탭으로 가도 됩니다.
3. **정리 화면** — 머리: `정리` · 상태 칩(`3개 중 N개 검토 완료` · `검토 완료` · `정리하는 중` · `다시 만들지 못함`), 아래 한 줄에 만든 곳·모델·만든 시각과 **근거 “녹음 이름 전사문 버전 3”**(데모 받아쓰기면 `(데모 받아쓰기)`).
   데모·연결 필요는 탭 맨 위 한 줄(위 설명), 근거 전사문이 바뀌었으면 **“전사문이 바뀌었어요. 정리를 다시 만들면 반영돼요”** + `다시 만들기`.
4. **접힌 세 섹션** — 요약 · 핵심 발언 · 다음 질문. 섹션 머리에는 제목 · 개수 · 상태 칩(`검토 전`/`검토 완료`) · `검토 완료` 토글 · 섹션 메뉴(⋯)만 있습니다.
   - 접혀 있을 때는 읽기용 미리 보기: 요약 제목·개요 2줄, 첫 핵심 발언(로고의 따옴표로 여는 큰 인용문), 질문 3개(나머지는 “외 N개”)
   - 섹션 메뉴: `[섹션] 다시 만들기`(예: `요약 다시 만들기`) · `처음 만든 내용으로 되돌리기` · `정리 전체 다시 만들기`
   - 섹션 머리를 누르면 펼쳐져 편집 칸이 나옵니다(펼친 섹션은 근거 칩으로 전사문에 다녀와도 펼친 채로 남고, 새로고침하면 다시 접힘)
     - **요약**: 한 줄 요약 · 개요 · 핵심 내용 목록(추가·삭제·항목 메뉴의 위로/아래로 옮기기) · 주제어 칩(추가·삭제)
     - **핵심 발언**: 인용문 · 화자 · 맥락. 전사문 원문에서 고친 인용이면 “전사문 원문과 달라진 인용이에요. 쓰기 전에 원문과 맞춰 봐야 해요.”
     - **다음 질문**: 질문 · 유형(심화 / 명확화 / 사실 확인 / 새 주제) · 의도
   - 모든 항목 아래 근거 칩 `근거 03:12`(녹음이 여럿이면 녹음 이름), 핵심 발언의 첫 근거는 화자·시각 칩 `김대표 · 00:32` → 전사문의 그 문장으로 이동
5. **저장** — 고친 내용과 검토 완료 표시는 바뀐 것이 있을 때만 화면 아래에 떠오르는 저장 막대(“고친 내용 N곳이 아직 저장되지 않았어요” · `변경 취소` · `저장`, Ctrl/⌘+S)로 한 번에 저장합니다. 저장하지 않은 수정은 탭을 오가도 유지되고, 새로고침·창 닫기 전에는 경고합니다.
   다른 곳에서 먼저 저장되었으면(409) “다른 곳에서 정리를 먼저 저장했어요” — `새 내용 불러오기` / `내 수정으로 덮어쓰기` 를 고르게 합니다.
6. **다시 만들기** — 전체(`정리 전체 다시 만들기` — 녹음 다시 선택, 고친 내용이 있으면 경고) 또는 섹션 하나(확인 대화상자 “요약만 다시 만들까요?”). 섹션 하나만 다시 만들면 **다른 섹션의 수정 내용과 검토 완료 표시는 그대로** 둡니다. 저장하지 않은 수정이 있으면 먼저 저장하거나 변경을 취소하게 합니다.
7. **실패** — “정리를 만들지 못했어요”(이미 정리가 있으면 “정리를 다시 만들지 못했어요. 이전 정리는 그대로 있어요”) 아래 원인 한 줄 + `다시 만들기`/`다시 시도`(마지막 요청과 같은 섹션·녹음). 오류 코드와 기술 상세(키 이름·HTTP 상태 등)는 `기술 상세 보기`로 접혀 있고, 새로고침해도 남습니다. 취소는 “만들기를 취소했어요”로 따로 보입니다.

### 1.2 질문하기 (S12-F05)

1. **패널** — 데스크톱은 정리 오른쪽에 붙은 패널(화면을 따라 내려오고 답 목록만 안에서 스크롤), 휴대폰은 정리 아래 `질문하기` 줄을 눌러 여는 옆 시트입니다. 예전 주소 `?tab=qa` 로 들어오면 데스크톱은 입력 칸에 커서가 놓이고, 휴대폰은 시트가 열린 채 시작합니다(닫으면 주소가 `tab=drafts`).
2. **추천 질문**(비용상 권장) — 칩 6개: 핵심 주장과 근거 · 언급된 숫자·지표 · 앞으로의 계획·목표 · 어려움·문제점 · 다시 확인할 발언 · 인상적인 일화.
   같은 전사문(버전까지)·같은 제공자로 이미 답한 질문은 **새로 호출하지 않고 이전 답을 다시 보여 줍니다**(“같은 전사문으로 받은 이전 답이에요. 새로 받으려면 답 메뉴의 ‘지금 전사문으로 다시 묻기’를 누르면 돼요.”). 답을 만드는 중인 같은 질문도 중복 등록하지 않습니다.
3. **직접 질문** — `QA_FREEFORM_ENABLED=true`(기본)일 때 `물어볼 질문` 칸 하나. Enter 보내기 / Shift+Enter 줄바꿈(한글 조합 중 Enter 는 무시), 500자까지.
4. **물어볼 녹음** — 받아쓰기가 끝난 녹음이 둘 이상이면 녹음 체크리스트(데모 받아쓰기면 `데모 받아쓰기` 칩).
5. **답 목록(최신순)** — 질문 · 추천 질문 표시 · 데모 칩(데모 제공자 `데모` / 데모 받아쓰기 근거 `데모 받아쓰기 기준`) · 시각 · 질문 메뉴(⋯).
   - 기다리는 중·만드는 중: “차례를 기다리는 중이에요” / “답을 만드는 중이에요”(추천 질문 칩에도 움직이는 캡슐 막대)
   - 완료: 답 글 안의 위 첨자 **근거 번호 1 2 …** + 아래 **근거 줄 “`근거 03:12` · (녹음 이름 ·) “인용문…””** — 누르면 `?tab=editor&media=…&seg=<첫 문장 id>&segEnd=<마지막 문장 id>&t=<시작 ms>` 로 이동해 **근거 범위의 문장을 모두 강조**(한 문장이면 `segEnd` 없음)
   - 데모 받아쓰기를 근거로 한 답이면 `데모 받아쓰기 기준` 칩(`data-testid="qa-demo-basis"`)
   - 근거가 하나도 없으면 답은 남기고 **“근거 문장을 찾지 못했어요. 이 답은 전사문에서 직접 확인한 뒤 써야 해요.”**
   - 답을 받은 뒤 전사문이 바뀌었으면 “이 답을 받은 뒤 전사문이 바뀌었어요. 다시 물으면 바뀐 전사문으로 답해요.” — 질문 메뉴의 `지금 전사문으로 다시 묻기`
   - 근거가 된 녹음이 삭제되었으면 그 근거 줄·번호는 **막힘**(`aria-disabled`, `녹음 삭제됨`, 툴팁 “녹음이 삭제되어 열 수 없어요”)이고 “근거 녹음 중 삭제된 녹음이 있어요…” 안내.
     예전에 복사한 딥링크로 열어도 다른 녹음의 같은 시각 문장을 근거처럼 강조하지 않습니다(전사문에 “근거가 된 녹음이 삭제됐어요”).
   - 실패: “답을 만들지 못했어요” + 원인 한 줄 + `다시 묻기`(실패 기록을 새 질문으로 바꿈)
   - 삭제: 질문 메뉴의 `삭제`(확인 대화상자 “이 질문과 답을 삭제할까요?”, 만드는 중이면 작업 취소 후 삭제)

## 2. 구현 파일

| 파일 | 내용 |
| --- | --- |
| `src/lib/ai/llm.ts` | 제공자 계층 `getLlmProvider()` (anthropic · openai-compatible · demo), 설정 확인 `assertProviderReady`, 입력 한도 `assertContextSize`(글자 수 + 제공자별 컨텍스트 확인 `assertFits` — 잘라 보내지 않고 사유 안내) |
| `src/lib/ai/providers/anthropic.ts` | Claude — effort 별 `max_tokens`(`CLAUDE_MAX_TOKENS`), 16K 초과는 `beta.messages.stream(...).finalMessage()`. 정리: `output_config: {effort, format: {type: "json_schema", schema}}` 후 `stop_reason` 확인·직접 파싱 / 질문하기: 인용 문서 + `output_config: {effort}`. `fallbacks: "default"`(beta `server-side-fallback-2026-07-01` — 거부되면 한 번 빼고 다시 보내고 프로세스 동안 기억), 프롬프트 캐시(`cache_control`), `timeout`·`maxRetries: 1` |
| `src/lib/ai/providers/openai-compatible.ts` | openai SDK `chat.completions` — json_schema(strict) → json_object 낮춤, `<think>`·코드 울타리 제거, Zod 검증. 컨텍스트(§4.1): `LLM_CONTEXT_TOKENS` 로 `max_tokens`·사전 확인, 서버 컨텍스트 초과 오류 → `CONTEXT_TOO_LARGE`, `usage.prompt_tokens` 로 조용한 잘림 감지 → `AI_CONTEXT_TRUNCATED`. `organization/project: null`(환경의 OPENAI_ORG_ID·OPENAI_PROJECT_ID 를 LLM 서버로 보내지 않음) |
| `src/lib/ai/providers/demo.ts` | 데모(결정적·외부 호출 없음) — 발췌형 요약·핵심 발언·질문 틀, 낱말 겹침 검색(진행자 질문이 맞으면 바로 다음 답변 문장을 근거로) |
| `src/lib/ai/context.ts` | 전사문 컨텍스트 — 녹음 `M1`, 문장 `M1-S12` ID, 정리 프롬프트 줄 `[M1-S12 \| 03:12 \| 김대표] …`, 인용 블록 `[03:12] 김대표: …`, ID 해석(대소문자·괄호·목록·범위 `M1-S2~S4`), 알 수 없는 ID 제거, `sources` |
| `src/lib/ai/drafts.ts` | 정리 구조화 출력 스키마(요청한 섹션만), 시스템 프롬프트(한국어·사실 지어내기 금지·인용은 원문 그대로·다음 질문), 결과 정리(항목 id, 근거 매핑, **인용 원문 확인**), 섹션 병합·검토 초기화, 섹션별 근거 전사문 |
| `src/lib/ai/qa.ts` | 질문하기 프롬프트, `content_block_location`(0부터, **끝 미포함**) → 문장 id·시간·라벨, 답 블록 정리·근거 중복 제거, 문장 ID → 블록 범위(OpenAI 호환) |
| `src/lib/ai/errors.ts` | SDK 오류 → 한국어 원인 한 줄·코드(아래 표), 관리자용 조치는 기술 상세로, `stop_reason` 확인(refusal·max_tokens·context window) |
| `src/lib/ai/presets.ts` | 추천 질문 6종 (`QaPreset`, 화면용 `QaPresetDTO` — `label` 은 칩, `question` 은 모델에 보내는 문장) |
| `src/lib/ai/shared.ts` | 브라우저·서버 공용: 섹션·유형 라벨, 제공자 표시 이름, 빈 값, 저장 스키마 `DraftContentSchema`, 저장 전 정리 `normalizeDraftContent`, 비교 유틸, **데모 받아쓰기 근거 규칙** `isDemoSource`·`basedOnDemoSources`(화면 DTO·내보낸 파일 공통) |
| `src/lib/ai/repo.ts` | `ai_drafts`·`qa_entries` 저장소 — `startDraftGeneration`(400/409), `saveDraftEdits`(낙관적 버전 409), `toDraftDTO`(최신 작업·stale·`basedOnDemo`), `toQaDTO`(`basedOnDemo`), `askQuestion`(검증·재사용·재시도), `deleteQaEntry` |
| `src/lib/ai/drafts-job.ts` | `draftsHandler` (`ai_drafts`, 동시 2, 최대 2회) — 생성·병합·검토 초기화·섹션별 근거 기록, onFail(이전 내용 유지 + 사유), onCancel(이전 상태 복원) |
| `src/lib/ai/qa-job.ts` | `qaHandler` (`qa`, 동시 3, 최대 2회) — 답·근거 저장, onFail/onCancel 사유 저장 |
| `src/app/api/projects/[projectId]/drafts/route.ts` | `GET` → `{draft: DraftDTO \| null, lastRequest}` · `POST {mediaIds?, sections?}` → 202 `{draft, lastRequest}` (전사문 없음 400 `NO_TRANSCRIPTS`, 만드는 중 409 `DRAFT_GENERATING`, AI 설정 없음 400 `AI_NOT_CONFIGURED`) |
| `src/app/api/drafts/[draftId]/route.ts` | `PATCH {baseVersion, content?, review?}` → `{draft, lastRequest}` (버전 불일치 409 `VERSION_CONFLICT`, 만드는 중 409) |
| `src/app/api/projects/[projectId]/qa/route.ts` | `GET` → `{entries: QaDTO[]}` 최신순 · `POST {question? \| presetKey?, mediaIds?, force?, retryOf?}` → `{entry, reused}` (새 질문 202, 재사용 200, 직접 질문 꺼짐 400 `QA_FREEFORM_DISABLED`) |
| `src/app/api/qa/[qaId]/route.ts` | `DELETE` → `{ok: true}` |
| `src/app/api/qa/presets/route.ts` | `GET` → `{presets, freeformEnabled, provider}` |
| `src/components/drafts/*` | `DraftsPanel`(drafts-panel — 머리·안내·접힌 섹션·저장 막대), 섹션 카드·미리 보기·편집기·근거 칩(draft-sections), 만들기·진행 카드(generate-panel), 핵심 발언 따옴표 표시(highlights-card), 데모·연결 필요 한 줄(ai-notice), 쿼리·저장 전 수정·펼친 섹션 저장소(use-drafts), 지난 시간(use-now) |
| `src/components/qa/*` | `QaPanel`(qa-panel — 추천 질문·입력 칸·답 목록), 답 카드·근거 번호·근거 줄(qa-entry), 쿼리(use-qa) |
| `src/components/project/tabs/drafts-tab.tsx` | 정리 탭 배치 — 데스크톱 2단(정리 · 질문하기 패널), 휴대폰은 `질문하기` 줄 + 옆 시트, `?tab=qa` 처리 |
| `tests/mocks/anthropic.ts` | Claude Messages API 목 (아래) + 단위 테스트용 독립 서버 `startAnthropicMockServer()` |
| `tests/unit/ai-*.test.ts`, `tests/e2e/f04-*.spec.ts`, `tests/e2e/f05-*.spec.ts` | 단위·E2E 테스트 |

## 3. 동작 방식

### 3.1 전사문 컨텍스트와 근거 ID

`loadProjectTranscripts(projectId, mediaIds?)` 로 고른 녹음의 최신 전사문을 읽고, 녹음마다 `M1, M2 …`, 문장마다 `M1-S1, M1-S2 …` 를 붙입니다.
정리 프롬프트에는 `[M1-S12 | 03:12 | 김대표] 본문` 형태로 넣고 모델이 `refs` 에 이 ID 를 적게 합니다. 돌아온 ID 는 실제 문장(`SegmentRef {mediaId, segmentId, startMs, endMs}`)으로 바꾸며
**전사문에 없는 ID 는 버립니다.** 만들 때 쓴 전사문은 `sources [{mediaId, transcriptId, version, isDemo}]` 으로 저장됩니다(`isDemo` = 만든 시점에 그 전사문이 데모 받아쓰기였는지).

### 3.2 정리 만들기 (S12-F04)

- `POST` → 정리 행(인터뷰당 1개)을 `generating` 으로 바꾸고 `ai_drafts` 작업(`targetId` = 정리 id, payload `{mediaIds, sections}`)을 대기열에 넣습니다. 기존 내용은 그대로 둡니다.
- 작업: 요청한 섹션만 담은 Zod 스키마로 **구조화 출력**을 요청 → `stop_reason` 확인 → 파싱 → 정리:
  - 항목마다 id(`kp_`/`kq_`/`qn_`), 근거 매핑, 공백 정리
  - **핵심 발언 원문 확인**: 공백·문장부호를 무시하고 근거 문장(연속 최대 3개) 안에 그대로 있는지 확인 → 근거가 틀렸으면 전체 전사문에서 찾아 근거를 바로잡고 → 원문에서 찾을 수 없으면 근거 문장의 **원문으로 바꿉니다**(근거도 없으면 버림). 화자는 전사문의 화자 표기를 우선합니다.
- 병합: **다시 만든 섹션만** 현재 내용(담당자 수정본)·AI 원본(`generatedContent`)에서 바꾸고, 그 섹션의 검토 완료 표시를 초기화합니다. `status: ready`, `version + 1`, `generatedAt`.
- **섹션별 근거**: 섹션마다 어떤 전사문 버전으로 만들었는지 작업 결과(`jobs.result.basis`)에 기록하고, 정리 `sources` 는 섹션 근거의 합집합(같은 전사문은 가장 오래된 버전)입니다.
  → 한 섹션이라도 예전 전사문으로 만들었으면 “전사문이 바뀌었어요. 정리를 다시 만들면 반영돼요”(`areSourcesStale`)가 남고, 세 섹션을 모두 다시 만들면 사라집니다. 데모 여부도 섹션별로 계산합니다
  (데모 제공자 `isDemo`, 데모 받아쓰기 근거 `sources[].isDemo` — 내용이 있는 섹션 중 하나라도 데모 받아쓰기로 만들었으면 그 전사문은 `isDemo: true`).
- 최종 실패: `status: failed` + 사유(이전 내용 유지). 취소: 이전 내용이 있으면 `ready` 로 복원, 없으면 `CANCELED` 사유. ‘만드는 중’으로 남았는데 작업이 끝나 있으면(비정상 종료) 실패로 보여 다시 만들 수 있게 합니다.
- 화면의 단계 문구는 서버 단계 문구 대신 진행률로 고릅니다(모델 이름이 작업 화면에 드러나지 않게).
- `PATCH`: `DraftContentSchema` 로 검증(길이·개수 제한) → 저장 전 정리(빈 항목 제거, 중복 id 재발급) → `baseVersion` 이 다르면 409 → 내용·검토(`reviewedAt` 은 서버가 기록) 저장, `version + 1`.

### 3.3 질문하기 (S12-F05)

- `POST`: 질문 검증(2~500자) → 같은 전사문·같은 제공자의 완료된 같은 질문이 있으면 재사용(`force` 로 새로 묻기) → `qa_entries`(`queued`) + `qa` 작업.
- Claude 요청 (`messages[0].content`):
  1. 녹음마다 `{type: "document", source: {type: "content", content: [문장 블록…]}, title: 녹음 이름, context: "인터뷰 전사 · …(이 설명은 인용 대상이 아닙니다)", citations: {enabled: true}}` — 문장 블록 텍스트는 `[03:12] 김대표: 본문`
  2. **마지막 문서에만** `cache_control: {type: "ephemeral"}` → 같은 전사문에 대한 다음 질문은 캐시된 앞부분을 재사용
  3. 맨 뒤에 `질문: …`
- 응답의 텍스트 블록마다 `content_block_location` 인용(`document_index` → 녹음, `start_block_index`(0부터) ~ `end_block_index`(**미포함**) → 문장 범위)을 문장 id·시작/끝 시각·라벨 `녹음 이름 · 00:04–00:17`·인용문(전사문 원문)으로 바꿉니다.
  범위를 벗어나면 잘라내고, 남는 문장이 없으면 버립니다. 인용 없는 이웃 블록은 합치고 답 전체 근거는 처음 나온 순서로 중복 제거합니다.
- 인용(citations)은 구조화 출력과 함께 쓸 수 없으므로(400) 질문하기에는 `output_config.format` 을 보내지 않습니다.

### 3.4 Claude 요청 규칙 (claude-opus-5-5 · 운영 claude-haiku-5-5)

> 운영은 `ANTHROPIC_MODEL=claude-haiku-5-5` 로 둔다(2026-12-03). 같은 요청 형태(구조화 출력 + `effort`, 근거 인용, 서버 측 대체 모델 요청)를 이 모델로 실제 호출해 확인했다. Haiku 5.5 도 사고가 기본으로 켜져 있고 `effort` 기본값은 `medium` 이다.

- 사고(thinking)는 항상 켜져 있으므로 `thinking` 파라미터를 보내지 않고 `output_config.effort`(기본 `medium`)로 깊이를 조절합니다. `temperature/top_p/top_k`·assistant prefill·강제 `tool_choice` 는 보내지 않습니다.
- 시스템 프롬프트는 고정 문자열(시각 등 없음) — 프롬프트 캐시 유지.
- 안전 정책 거절 시 서버 측 대체 모델: `betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"` (`ANTHROPIC_FALLBACKS=off` 로 끔). 응답한 모델 이름(`response.model`)을 그대로 기록합니다.
- **길이 한도(`max_tokens`)는 effort 별** — Opus 5.5 는 사고가 항상 켜져 있고 사고 토큰도 `max_tokens` 에 들어가므로, 높은 effort 에서 한도가 낮으면 생각하다 잘립니다(`AI_TRUNCATED`).

  | effort | low | medium(기본) | high | xhigh | max |
  | --- | --- | --- | --- | --- | --- |
  | 정리 | 16000 | 16000 | 32000 | 64000 | 64000 |
  | 질문하기 | 8000 | 16000 | 32000 | 64000 | 64000 |

  16000 을 넘으면 **스트리밍**(`client.beta.messages.stream(params, {signal}).finalMessage()`)으로 받습니다 — 헤더가 바로 오므로 긴 사고·응답도 HTTP 시간 제한(`LLM_TIMEOUT_SEC`)에 걸리지 않습니다.
  `finalMessage()` 는 `create()` 와 같은 메시지를 돌려주므로 `stop_reason`(refusal·max_tokens·context window) 확인·응답 모델 이름·사용량 처리는 같습니다. 스트림 중 오류 이벤트(`event: error`, 상태 코드 없음)는 오류 종류(`error.type`)로 나누고, 받는 도중 끊긴 연결은 재시도할 수 있는 `AI_UNAVAILABLE` 로 바꿉니다.
- 정리의 구조화 출력은 스키마만 보내고(`{type: "json_schema", schema}`) 받은 뒤 직접 파싱합니다 — SDK 의 `.parse()`·스트림 도우미는 잘린 JSON 을 `stop_reason` 확인 전에 파싱하다 예외를 던지기 때문입니다.
- 서버 측 대체 모델을 API·게이트웨이가 거부하면(400 “Unexpected value(s) … anthropic-beta”, “fallbacks: Extra inputs …”) **fallbacks 없이 한 번 다시 보내고** 그 서버 프로세스에서는 계속 뺍니다(서버 로그에 경고). 다시 보내도 같은 오류면 `AI_FALLBACKS_UNSUPPORTED`(기술 상세: `ANTHROPIC_FALLBACKS=off`).
- 클라이언트: `new Anthropic({apiKey, timeout: LLM_TIMEOUT_SEC, maxRetries: 1})` — `ANTHROPIC_BASE_URL` 은 SDK 가 환경 변수에서 읽습니다(E2E 목 서버가 이를 사용).

### 3.5 오류 → 사유 (작업·정리·질문하기 기록에 저장, 화면 `ErrorNotice`)

화면에는 원인 한 줄(해요체)만 보이고, 환경 변수 이름·콘솔 메뉴 같은 관리자용 조치는 접힌 기술 상세의 “관리자:” 항목에 둡니다.

| 상황 | 코드 | 재시도 | 화면 원인 한 줄(요약) · 기술 상세 |
| --- | --- | --- | --- |
| 402 `billing_error` · 400 “credit balance is too low” | `AI_BILLING` | 아니요 | AI 이용 크레딧(잔액)이 부족하거나 결제에 문제가 있어요 · 관리자: Anthropic Console 의 Plans & Billing |
| 429 `enforced_spend_limit_reached` | `AI_SPEND_LIMIT` | 아니요 | 이번 달 AI 사용 한도에 도달해 요청이 막혔어요 · 관리자: Console 의 Limits |
| 401 | `AI_AUTH` | 아니요 | Claude 연결 키가 올바르지 않아요. 설정에서 연결 상태를 확인해야 해요 · 키 이름은 기술 상세 |
| 403 | `AI_AUTH` | 아니요 | 이 연결 키에는 지정한 Claude 모델을 쓸 권한이 없어요 |
| 404 | `AI_MODEL_NOT_FOUND` | 아니요 | 지정한 Claude 모델(…)을 찾지 못했어요 |
| 429 | `AI_RATE_LIMIT` | 예 (`retry-after` 반영) | 사용량이 잠시 한도에 걸렸어요. 잠시 뒤 자동으로 다시 시도해요 |
| 529 / 5xx (스트림 중 `overloaded_error`·`api_error` 포함) | `AI_OVERLOADED` / `AI_UNAVAILABLE` | 예 | 일시적 과부하·서버 오류 — 잠시 뒤 자동으로 다시 시도해요 |
| 연결 실패·시간 초과·스트림 수신 중 끊김 | `AI_UNAVAILABLE` / `AI_TIMEOUT` | 예 | 연결하지 못했어요 / 응답이 너무 늦어요 / 받는 중 연결이 끊어졌어요 |
| 400 “prompt is too long” · “exceed context limit” | `AI_CONTEXT_EXCEEDED` | 아니요 | 전사문이 AI가 한 번에 읽을 수 있는 양을 넘었어요. 녹음을 나눠서 골라야 해요 |
| 400 fallbacks·beta 헤더 거부 (한 번 빼고 다시 보낸 뒤에도) | `AI_FALLBACKS_UNSUPPORTED` | 아니요 | 연결 경로가 대체 모델 요청을 받아들이지 않았어요 · 관리자: `ANTHROPIC_FALLBACKS=off` |
| 400 (그 밖) | `AI_BAD_REQUEST` | 아니요 | 요청 형식을 받아들이지 않았어요 (상세에 제공자 메시지) |
| 413 | `AI_TOO_LARGE` | 아니요 | 전사문이 너무 길어 한 번에 보낼 수 없어요 |
| `stop_reason: refusal` | `AI_REFUSED` | 아니요 | 안전 정책에 따라 이 요청에 답하지 않았어요 (상세에 category) |
| `stop_reason: max_tokens` | `AI_TRUNCATED` | 아니요 | 정리: “녹음 수를 줄이거나 섹션별로 나눠 다시 만들 수 있어요”, 질문하기: “질문할 녹음 수를 줄이거나 질문을 좁혀서 다시 물어볼 수 있어요” (상세에 max_tokens·effort·사고 토큰, `ANTHROPIC_EFFORT` 안내) |
| OpenAI 호환: 컨텍스트 초과(사전 확인·서버 오류) | `CONTEXT_TOO_LARGE` | 아니요 | 한 번에 보낼 수 있는 양을 넘었어요 — 녹음을 나눠 고르기 (관리자: num_ctx·max-model-len·LLM_CONTEXT_TOKENS). JSON 지원 문제로 잘못 안내하지 않음 |
| OpenAI 호환: 서버가 조용히 잘라 냄(`usage.prompt_tokens` 가 보낸 프롬프트의 최솟값 추정보다 적음) | `AI_CONTEXT_TRUNCATED` | 아니요 | AI 서버가 전사문을 끝까지 읽지 못하고 일부를 잘라 냈어요 — 저장하지 않음 (관리자: OLLAMA_CONTEXT_LENGTH·num_ctx) |
| 형식 불일치 | `AI_BAD_OUTPUT` | 예 | 응답을 읽지 못했어요 |
| 전사문 없음 / 너무 김 | `NO_TRANSCRIPTS` / `CONTEXT_TOO_LARGE` | 아니요 | 400 으로 바로 안내 (“받아쓰기가 끝난 녹음이 없어요…”) |

상세에는 HTTP 상태·요청 ID(`request-id`)·제공자 메시지를 남기고 API 키는 가립니다. 일시적 오류는 SDK 가 한 번, 작업 대기열이 한 번 더(최대 2회 시도) 다시 시도합니다.

## 4. 설정 (환경 변수)

| 변수 | 기본값 | 설명 |
| --- | --- | --- |
| `LLM_PROVIDER` | 키 유무로 자동 | `anthropic` · `openai-compatible` · `demo` |
| `ANTHROPIC_API_KEY` | — | Claude API 키 (`ANTHROPIC_AUTH_TOKEN` 도 지원) |
| `ANTHROPIC_MODEL` | `claude-opus-5-5` | |
| `ANTHROPIC_EFFORT` | `medium` | `low`·`medium`·`high`·`xhigh`·`max` — 높을수록 `max_tokens` 도 커지고(§3.4 표) `high` 이상은 스트리밍 |
| `ANTHROPIC_FALLBACKS` | 켜짐 | `off` 면 서버 측 대체 모델을 쓰지 않음 |
| `ANTHROPIC_BASE_URL` | Anthropic API | SDK 가 직접 읽음 (프록시·목 서버) |
| `LLM_BASE_URL` / `LLM_MODEL` / `LLM_API_KEY` | — / `qwen3:14b` / — | OpenAI 호환 LLM |
| `LLM_MAX_INPUT_CHARS` | `40000` | OpenAI 호환 LLM 에 한 번에 보낼 전사문 글자 수 (Claude 는 60만 자) |
| `LLM_CONTEXT_TOKENS` | — | OpenAI 호환 LLM 의 컨텍스트 길이(토큰). 서버 설정과 같은 값 — Ollama `OLLAMA_CONTEXT_LENGTH`/Modelfile `PARAMETER num_ctx`, vLLM `--max-model-len`. 주면 응답 길이를 그 30%(최대 12000)로 잡고 넘칠 프롬프트는 보내지 않고 안내(§4.1) |
| `LLM_TRUNCATION_CHECK` | 켜짐 | `off` 면 `usage.prompt_tokens` 로 조용한 잘림을 감지하지 않음(토큰 수를 다르게 세는 서버용) |
| `LLM_TIMEOUT_SEC` | `600` | AI 요청 시간 제한 |
| `QA_FREEFORM_ENABLED` | `true` | `false` 면 추천 질문만 (직접 질문 칸을 닫음 — 비용 절감) |

### 4.1 로컬 LLM(OpenAI 호환)의 컨텍스트

로컬 모델은 컨텍스트가 작습니다. **Ollama** 의 OpenAI 호환 API 는 요청마다 `num_ctx` 를 바꿀 수 없고, 기본 컨텍스트(수천 토큰)를 넘는 프롬프트는
**경고 없이 일부를 잘라** 처리합니다 — 1시간 인터뷰(문장 ID·시간 표기 포함 약 2~3만 토큰)는 대부분 잘립니다. 서버에서 늘리세요:
`OLLAMA_CONTEXT_LENGTH=32768 ollama serve` 또는 Modelfile `PARAMETER num_ctx 32768`. **vLLM** 은 `--max-model-len` 이 프롬프트 + 응답(기본 12000)보다 커야 합니다.
그리고 같은 값을 `LLM_CONTEXT_TOKENS` 로 알려 주세요. 앱은

- 보내기 전에 프롬프트 토큰을 넉넉히 추정(한글 1자 ≈ 1토큰, ASCII 1자 ≈ 0.3토큰)해 `추정 + 응답 한도 > LLM_CONTEXT_TOKENS` 면 보내지 않고 `CONTEXT_TOO_LARGE`(작업을 넣을 때 바로 400),
- 서버가 컨텍스트 초과를 오류로 알리면(vLLM “maximum context length …”) json_object 로 다시 보내지 않고 `CONTEXT_TOO_LARGE`,
- 응답의 `usage.prompt_tokens` 가 보낸 프롬프트로는 나올 수 없을 만큼 적으면(한글 1자 0.35토큰·ASCII 1자 0.2토큰 미만 — 1024토큰 이상일 때만 판단해 프롬프트 캐시로 새로 읽은 토큰만 세는 서버의 작은 값은 무시)
  일부만 보고 만든 결과로 보고 저장하지 않습니다(`AI_CONTEXT_TRUNCATED`).

## 5. 검수 방법

준비: 인터뷰를 만들고 녹음을 올려 받아쓰기를 끝냅니다(F01·F02). AI 키가 없으면 데모로 동작하며 정리 탭 맨 위에 데모 안내 한 줄이 보입니다.

**S12-F04 — 요약, 핵심 발언, 질문지 초안이 생성되고, 고쳐 저장할 수 있다**

1. 인터뷰 › **정리** 탭 → `정리 만들기`(녹음이 여럿이면 쓸 녹음이 체크된 것을 확인).
2. “정리하는 중이에요 · n%” 진행 표시(단계·지난 시간)가 보이다가 **요약 · 핵심 발언 · 다음 질문** 세 섹션이 접힌 채로 나타납니다. 머리 아래 한 줄에 만든 곳·모델·“근거 <녹음 이름> 전사문 버전 1”이 보입니다.
3. 요약 섹션 머리를 눌러 펼치고 한 줄 요약을, 핵심 발언을 펼쳐 첫 인용문을, 다음 질문을 펼쳐 첫 질문과 유형을 고친 뒤 요약의 `검토 완료` 토글을 켭니다 → 화면 아래 저장 막대의 `저장`.
4. 새로고침(또는 다른 탭에 갔다 오기) → 고친 내용·유형·검토 완료 표시가 그대로입니다.
5. (추가) 근거 칩 `근거 00:04`(핵심 발언은 `김대표 · 00:04`) → 전사문의 그 문장으로 이동. 섹션 메뉴의 `처음 만든 내용으로 되돌리기`, `요약 다시 만들기`(다른 섹션 수정 내용 유지).
   전사문 탭에서 문장을 고쳐 저장하고 돌아오면 “전사문이 바뀌었어요. 정리를 다시 만들면 반영돼요”.
6. (실패) AI 키를 틀리게 설정하고 만들기 → 원인 한 줄(“Claude 연결 키가 올바르지 않아요…”)이 남고 새로고침 후에도 보입니다. 키 이름은 `기술 상세 보기`를 펼쳤을 때만 보입니다.

**S12-F05 — 질문에 대한 답과 출처 구간이 함께 보이고, 그 구간으로 이동할 수 있다**

1. 인터뷰 › **정리** 탭 오른쪽 **질문하기** 패널(휴대폰은 `질문하기` 줄을 눌러 시트) → 추천 질문(예: `앞으로의 계획·목표`)을 누르거나 `물어볼 질문` 칸에 직접 적고 Enter.
2. 답 목록에 질문과 상태가 생기고, 완료되면 답 글의 근거 번호 **1** 과 아래 **근거 줄**(`근거 00:04` · “인용문…”)이 함께 보입니다.
3. 근거 줄(또는 번호)을 누르면 **전사문** 탭의 해당 문장으로 이동합니다(주소에 `tab=editor&media=…&seg=…&t=…`).
4. 같은 추천 질문을 다시 누르면 같은 전사문으로 받은 이전 답을 다시 보여 줍니다(추가 비용 없음). 근거가 없는 답은 “근거 문장을 찾지 못했어요…”로 표시됩니다.

## 6. 테스트

- 단위 (`npx vitest run tests/unit/ai-*.test.ts`)
  - `ai-core` — 문장 ID·줄 형식, ID 해석(목록·범위), 알 수 없는 ID 제거, 인용 범위(**끝 미포함**)·잘라내기·라벨, 답 블록 병합·중복 제거, 스키마(섹션 일부), 인용 원문 확인(그대로·근거 바로잡기·원문 교체·버림), 섹션 병합·검토 초기화·섹션별 근거, 저장 전 정리, 데모(결정적·데모 표시·원문 인용·검색·찾지 못함)
  - `ai-drafts` — 400(전사문 없음)·409(만드는 중 만들기/저장)·만들기→수정→다시 열기·버전 충돌·검토 해제/완료·인터뷰 단계, 섹션 다시 만들기(다른 섹션·검토 유지), 전사문 수정 → stale(섹션별), 실패 시 이전 내용 유지·사유, 취소 복원·비정상 상태, 여러 녹음
  - `ai-qa` — 추천 질문, 근거가 문장을 가리킴, 재사용·force·전사문 수정 후 새 질문, 검증·`QA_FREEFORM_ENABLED`, 실패 사유·다시 묻기(retryOf)·삭제(작업 취소), 근거 없는 답
  - `ai-anthropic` — 목 서버로 Claude 요청 형태(모델·effort·format·fallbacks·beta 헤더·thinking/temperature 없음·system·cache_control·문서 블록), 응답 매핑, 오류 사유(auth·permission·refusal·max_tokens·bad_json·429 재시도·529), 키 없음, SDK 오류 클래스 매핑, stop_reason,
    **effort 별 max_tokens·스트리밍**(low~max, 스트림의 citations_delta 매핑, 잘림·거절·스트림 중 오류·연결 끊김·취소), 정리/질문하기 잘림 안내 구분, **결제·월 한도·prompt too long·fallbacks 거부**(한 번 빼고 다시 보내고 기억, 관리자 조치는 상세로), **데모 받아쓰기 근거**(`basedOnDemo` — 실제 받아쓰기로 다시 받아써도 유지, 다시 만들면 풀림, 예전 행은 현재 전사문으로)
  - `ai-openai` — json_schema(strict), json_object 낮춤·`<think>`·코드 울타리, 형식 오류, LLM_BASE_URL 없음, **OPENAI_ORG_ID/PROJECT_ID 헤더를 보내지 않음, vLLM 컨텍스트 400 → CONTEXT_TOO_LARGE(다시 보내지 않음), usage.prompt_tokens 로 잘림 감지·캐시 값 무시·끄기, LLM_CONTEXT_TOKENS 사전 확인·max_tokens, 정리/질문하기 잘림 안내 구분**
- E2E (`npx next build` 후 `E2E_PORT=3430 E2E_MOCK_PORT=3431 npx playwright test tests/e2e/f04-drafts.spec.ts tests/e2e/f05-qa.spec.ts --trace off`)
  - f04: 만들기(진행 표시) → 접힌 세 섹션 → 펼쳐서 한 줄 요약·핵심 발언·질문·유형 수정 + 검토 완료 → 저장 → 새로고침 후 유지(API 로도 확인) → 처음 만든 내용으로 되돌리기·변경 취소, Claude 요청 형태 / **첫 화면 버튼 10개 이하, 다시 만들기·되돌리기는 메뉴 안** / **데모 받아쓰기로 만든 정리의 데모 표시**(`ai-notice`) / 섹션 다시 만들기 / 근거 칩·화자 시각 칩 딥링크 / 전사문 수정 → stale / auth_error 원인(새로고침 후에도, 키 이름은 기술 상세에만) → 복구 / 만들기 취소
  - f05: 추천 질문 → 답·근거(00:04–00:17, 끝 미포함) → 클릭 → `tab=editor&media&seg&segEnd&t` → **근거 범위 두 문장 모두 강조** → 재사용 / **데모 받아쓰기 근거 답의 데모 표시** / **근거 녹음 삭제 → 근거 막힘·딥링크가 다른 녹음 문장을 강조하지 않음** / 직접 질문(인용 문서·캐시·질문 위치) / 과부하 사유 → 다시 묻기 / 근거 없음 / 남은 질문 다시 열기·삭제 / **휴대폰 390px 시트·`?tab=qa` 시트 열린 채 시작·닫으면 `tab=drafts`·가로 스크롤 0**
  - `E2E_LLM_PROVIDER=demo` 로 다시 실행하면 데모 표시와 규칙 기반 결과를 검증합니다(목 전용 시나리오는 건너뜀).
- 목 (`tests/mocks/anthropic.ts`): `POST /anthropic/v1/messages` — 구조화 출력이면 요청 본문의 문장 ID 로 만든 스키마 JSON, 인용 문서면 실제 블록 번호·본문으로 만든 `content_block_location` 답.
  모드 `ok`·`auth_error`·`permission_error`·`rate_limit`(retry-after 1)·`spend_limit`·`billing`(402)·`credit_low`·`prompt_too_long`·`reject_fallbacks`·`overloaded`(529)·`server_error`·`stream_overloaded`·`stream_drop`·`refusal`·`no_citations`·`max_tokens`·`bad_json` + `delayMs`·`failTimes`,
  **스트리밍**(`stream: true`) 요청에는 같은 응답을 SSE(`message_start` → `content_block_start`/`content_block_delta`(`text_delta`·`citations_delta`·`signature_delta`)/`content_block_stop` → `message_delta` → `message_stop`)로 보내고, 응답 맨 앞에는 실제 Opus 5.5 처럼 내용이 빈 thinking 블록이 옵니다.
  Anthropic 오류 형식(`{type:"error", error:{type, message}}` + `request-id` 헤더), 실제 API 처럼 잘못된 요청(thinking 비활성·예산, temperature 등, prefill, 강제 tool_choice, 구조화 출력+인용, beta 헤더 없는 fallbacks)은 400.
  받은 요청 기록 `GET /anthropic/__requests`.

## 7. 알려진 한계

- 화면에 응답을 글자 단위로 흘려 보여 주지는 않습니다(큰 `max_tokens` 는 서버에서만 스트리밍으로 받음). 아주 긴 인터뷰 여러 개를 한 번에 정리하면 `AI_TRUNCATED` 가 날 수 있으며, 그때는 녹음을 나누거나 섹션별로 다시 만드세요.
- OpenAI 호환 LLM 의 토큰 수는 글자 수로 어림합니다(토크나이저를 쓰지 않음). `LLM_CONTEXT_TOKENS` 사전 확인은 넉넉히, 잘림 감지는 보수적으로 잡았으며, 토큰을 다르게 세는 서버면 `LLM_TRUNCATION_CHECK=off` 로 끌 수 있습니다.
- 입력 한도(Claude 약 60만 자, OpenAI 호환 `LLM_MAX_INPUT_CHARS`)를 넘으면 잘라 보내지 않고 400 으로 안내합니다(나눠서 정리하는 기능은 없음).
- 저장하지 않은 수정 내용은 같은 브라우저 탭 안에서만 유지됩니다(새로고침하면 사라짐 — 경고 표시).
- 질문하기는 대화형이 아니라 질문마다 독립입니다(이전 질문 맥락을 잇지 않음). 추천 질문 재사용은 같은 전사문 버전·같은 제공자일 때만 적용됩니다.
- OpenAI 호환 LLM 의 근거는 모델이 고른 문장 ID 에 의존하므로 Claude 인용보다 정확도가 낮을 수 있습니다(전사문에 없는 ID 는 버림).
- 데모는 낱말 겹침 규칙이라 문맥을 이해하지 못합니다(화면에 항상 데모 표시).
- 전사문(S12-F03) 화면은 별도 기능에서 구현되며, 여기서는 딥링크 계약(`?tab=editor&media=&seg=&segEnd=&t=`)만 사용합니다.
