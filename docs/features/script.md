# ④ 원고·전달 (촬영 대본 · 인터뷰 기사 초안)

사전 인터뷰를 바탕으로 **촬영 대본**과 **인터뷰 기사 초안**을 만들고, 담당자가 직접 고치거나 피드백으로 다듬은 뒤 승인하고 출연자·채널에 보냅니다.
모든 원고는 초안이고, 승인한 원고만 내려받거나 보낼 수 있습니다.

## 1. 화면 위치

정리 탭의 왼쪽 열, **정리 아래**에 `원고·전달` 묶음을 둡니다(`src/components/project/tabs/drafts-tab.tsx`).
탭 구조(녹음 → 전사문 → 정리 → 내보내기)는 그대로입니다.

- 원고는 정리 결과(다음 질문·한 줄 요약·핵심 발언)를 자료로 쓰므로, 정리를 확인한 다음 아래로 이어지는 흐름이 자연스럽습니다.
- 데스크톱에서는 오른쪽 질문하기 패널이 계속 보여 원고의 인용을 전사문에서 확인할 수 있습니다.
- 하위 전환(정리 ↔ 원고)으로 두면 정리가 가려져 인용을 맞춰 보기 어렵습니다.
- 휴대폰에서는 정리 → `질문하기` 줄 → 원고·전달 순서입니다.

## 2. 흐름

1. **원고에 쓰는 자료** — 출연자 · 채널 · 질문지 · 사전 인터뷰 답변 · 사전 인터뷰 노트 · 전사문 여섯 줄. 있으면 성공 체크와 개수, 없으면 `아직 없어요`.
   질문지·답변·전사문 중 하나가 있어야 `원고 만들기`를 누를 수 있습니다.
2. **만드는 중** — 정리와 같은 진행 카드(캡슐 막대 · 단계 문구 · 지난 시간 · `원고 만들기 취소`). 다른 화면으로 가도 서버에서 계속됩니다(작업 종류 `script`).
3. **원고 카드** — 세그먼트 탭 `촬영 대본` / `기사 초안`, 글 칸 하나씩.
   - 고치면 0.9초 뒤 자동 저장합니다. 상태 한 줄: `고친 내용을 곧 저장해요` → `저장하는 중` → `모든 변경 저장됨 · v(버전)`, 실패하면 `저장하지 못했어요` + `다시 시도`.
   - 저장 전 수정은 탭을 옮겨도 이어서 저장되고(모듈 저장소), 새로고침·창 닫기 전에는 경고합니다.
   - 버전이 맞지 않으면(409) 정리와 같은 안내 — `새 내용 불러오기` / `내 수정으로 덮어쓰기`.
   - 확인 결과: 원문에서 찾지 못한 인용(‘확인 필요’), AI 가 바꿨지만 고친 대로 되돌린 줄, 자리를 찾지 못한 사람이 고친 줄, 피드백 반영 요약.
   - 아래 한 줄: 만든 곳·모델·만든 시각 · `직접 고친 곳 N곳` · 근거 자료.
4. **원고 다시 만들기** — 머리 오른쪽(outline). 직접 고친 곳이 있으면 확인 대화상자("직접 고친 곳 N곳이 새 원고로 바뀌어요…")를 거칩니다.
5. **내 피드백** — 도움말 "고칠 방향을 적으면 AI가 두 원고에 반영해요. 직접 고친 부분은 유지하라고 함께 알려요." · 예시 placeholder · `피드백 반영해서 고치기`.
   AI 연결 전(데모)에는 버튼이 꺼지고 "피드백 반영은 AI 연결 후 쓸 수 있어요." + `설정 보기`.
6. **승인** — 체크 `원고를 확인했고 출연자에게 보내도 돼요`와 승인 시각. **원고 글을 고치면 승인이 풀립니다**(덧붙일 말·받는 사람만 바꾸면 그대로).
7. **전달**
   - `메일에 덧붙일 말 (출연자에게)`, `받는 사람: <출연자 메일>, <채널 메일>`(연결된 주소가 없으면 직접 적는 칸 두 개).
   - `1. 구글 문서 만들기 (편집 권한 공유)` · 메일 보내는 방법(`Gmail 임시보관함에 넣기` / `바로 보내기`) · `2. 메일 보내기 (…)`. 승인해야 켜집니다.
     - 구글 계정 연결: 문서를 만들고 받는 사람 모두에게 편집 권한을 줍니다. 만든 뒤에는 `구글 문서 열기` 링크가 보이고 버튼은 `1. 구글 문서 다시 공유하기`가 됩니다(새 문서 없이 공유만 다시).
       메일은 Gmail 로 같은 문서를 PDF 로 붙이고 본문에 문서 링크를 넣습니다(`2. 메일 보내기 (PDF 첨부 + 문서 링크)`). 문서를 아직 안 만들었으면 메일 보낼 때 만들고 공유합니다.
     - 메일 연결(SMTP)만: 방법은 `바로 보내기` 하나, 버튼은 `2. 메일 보내기 (DOCX 첨부)`. 두 원고 DOCX 를 붙여 보냅니다(합계 20MB 를 넘으면 기존 메일 보내기처럼 링크).
       구글 문서 만들기는 꺼지고 "구글 문서 만들기와 Gmail 임시보관함은 설정에서 구글 계정을 연결하면 쓸 수 있어요" + `설정으로 가기`(`/settings#google`).
     - 아무것도 연결하지 않았으면 모두 꺼지고 "설정에서 구글 계정(또는 메일)을 연결하면 쓸 수 있어요" + `설정으로 가기`(`/settings#connect`).
   - 늘 쓸 수 있는 것: `내려받을 원고`(두 원고 한 파일 · 촬영 대본만 · 기사 초안만) + `DOCX 로 내려받기`(승인 필요), `메일 문구 복사`, `비주얼 만들기`(`?tab=archive#visuals`).
   - 받는 메일 미리보기: 제목 `[<채널>] 인터뷰 원고 전달드립니다`(채널이 없으면 대괄호 없이)와 본문.
8. **전달 기록** — 시간순(오래된 것 위). 원고 만듦 · 피드백 반영 · 원고 승인 · 승인 풀림 · DOCX 내려받기 · 구글 문서 생성 · 편집 권한 공유 · 메일 보냄 · Gmail 임시보관함에 넣음 · 출연자가 문서 수정.

채운 보라 버튼은 원고가 없을 때의 `원고 만들기` 하나뿐입니다. 정리가 아직 없어 정리 카드에 `정리 만들기`가 보이는 동안에는 `원고 만들기`도 outline 입니다.

## 3. 원고 형식

촬영 대본(`renderShootingScript`):

```
하고잡 촬영 대본 — 김하늘 대표

[오프닝]
진행 멘트

[도입]
Q. 질문
- 예상 흐름: …
- 놓치지 말 것: …

[성장] … [위기] … [현재] … [조언] …

[클로징]
진행 멘트
```

- 제목은 코드가 정합니다(채널·이름이 없으면 그 부분을 뺌). 질문이 없는 단계는 빠집니다.
- 질문지에 단계 꼬리표가 없으면 순서대로 다섯 단계에 고르게 나눕니다(`assignStages`).

인터뷰 기사 초안(`renderArticle`): `“인용 제목”` / 부제 / `■ 소제목` 3~4개 / 문단(직접 인용 위주).

## 4. 자료와 AI

### 4.1 자료 모으기 — `src/lib/script/bridges.ts`

다른 단계의 데이터를 이 파일 한 곳에서 읽습니다. 지금은 이 앱에 있는 데이터로 채웁니다.

| 자료 | 지금 읽는 곳 | 나중에 바꿀 곳 |
| --- | --- | --- |
| 출연자(이름·주제·하고 싶은 이야기) | 인터뷰의 인터뷰이·설명, 화상 답변 응답자 이름 | ① 출연자 정보 |
| 채널 | 없음(`아직 없어요`) | ① 출연자 정보 |
| 질문지(단계·질문) | 정리의 다음 질문(단계 없음) | ② 준비 탭 채택 질문 |
| 사전 인터뷰 답변 | 화상 답변의 질문·받아쓰기 | ③ 사전 인터뷰 |
| 사전 인터뷰 노트 | 없음 | ③ 사전 인터뷰 요약·핵심 발언 |
| 전사문 | 녹음 받아쓰기(화상 답변 녹화 제외) + 정리(한 줄 요약·개요·핵심 발언) | 그대로 |

**연락처·이메일은 AI 에 보내지 않습니다.** 출연자 정보는 `pickGuest` 가 이름·주제·하고 싶은 이야기만 남기고,
AI 에 보내는 모든 글은 `redactContacts` 로 메일 주소를 `[이메일]`, 전화번호를 `[연락처]`로 바꿉니다.

### 4.2 만들기

- `scriptEngine()` — Anthropic 이 설정되어 있고 데모가 아니면 Claude, 아니면 **데모 뼈대**(`buildDemoScript`).
- Claude: `src/lib/ai/providers/anthropic.ts` 의 `send()` 와 구조화 출력(`ScriptGenerateSchema`, `ScriptReviseSchema`)을 그대로 씁니다.
  모델은 설정값(`getConfig().llm.anthropic.model`), 깊이는 `output_config.effort`. thinking·temperature·prefill·강제 tool_choice 는 보내지 않습니다. 자료 블록은 프롬프트 캐시 대상입니다.
- 데모 뼈대: 질문지(없으면 답변의 질문)로 틀을 만들고, 진행 멘트와 '놓치지 말 것'은 빈 자리 안내, 예상 흐름과 기사 인용에는 **실제 답변·전사 문장만** 씁니다. 화면에 `데모 뼈대` 칩과 기사 부제 "데모 뼈대예요. 실제 AI 원고가 아니에요…".

### 4.3 인용 원문 대조 — `src/lib/script/quotes.ts`

원고의 `“…”`·`"…"` 안 문장(6자 이상)을 사전 인터뷰 답변과 전사문(이웃 문장 1~3개 묶음)에서 찾습니다(`normalizeForMatch` 로 띄어쓰기·문장부호 무시).
찾지 못하면 따옴표를 빼고 뒤에 ` (확인 필요)` 를 붙이고, 그 문장을 `checks.unverifiedQuotes` 에 남깁니다.

### 4.4 사람이 고친 줄 지키기 — `src/lib/script/edits.ts`

- `findHumanEdits(마지막 AI 결과, 지금 글)` — 줄 단위 최장 공통 부분열로 사람이 새로 쓰거나 고친 줄(앞 줄과 함께)과 지운 줄을 찾습니다. 자리만 옮긴 줄은 지운 것으로 치지 않습니다.
- 피드백 반영 지시에 `<human_edits_shooting_script>`·`<human_edits_article>`(`- 고침:` / `- 지움:`)를 넣고 "유지하라"고 알립니다.
- 결과에서 사람이 고친 줄이 바뀌었으면 비슷한 줄(글자 2개 묶음 Dice ≥ 0.5)을 사람이 쓴 줄로 되돌리고, 빠졌으면 앞 줄 뒤에 다시 넣고, 사람이 지운 줄이 다시 들어왔으면 뺍니다(`preserveHumanEdits`).
  자리를 찾지 못한 줄은 `checks.unrestoredLines` 로 화면에 경고합니다.
- 저장하는 '마지막 AI 결과'는 되돌리기 전의 AI 글이라, 되돌린 줄은 다음 피드백에서도 사람이 고친 줄로 지켜집니다.
- `직접 고친 곳 N곳`은 한 줄을 고친 것을 한 곳으로 셉니다(`countHumanEdits`).

## 5. 데이터 (마이그레이션 0010)

| 표 | 열 |
| --- | --- |
| `scripts` (인터뷰당 1행) | `shooting_script`·`article`(지금 글), `generated_*`(마지막 AI 결과), `feedback`, `delivery_note`, `recipients`(JSON), `checks`(JSON), `status`(generating·ready·failed), `provider`·`model`·`is_demo`, `error_*`, `version`, `approved_at`, `generated_at`, `google_doc_id`·`google_doc_url`·`google_doc_approved_at`(만든 구글 문서와 그때의 승인 시각) |
| `delivery_logs` | `project_id`, `seq`(인터뷰마다 1부터), `kind`, `detail`(메일 주소는 가려서 저장), `created_at` |

SQLite `drizzle/0010_script.sql`, Postgres `drizzle-pg/0010_script.sql`(IF NOT EXISTS). 표 추가만 합니다.

## 6. API

| 요청 | 하는 일 | 오류 |
| --- | --- | --- |
| `GET /api/projects/:id/script` | 원고 · 자료 목록 · 채널·이름 · 보내는 길 · 가린 받는 사람 · 데모 여부 · 기록 | |
| `POST /api/projects/:id/script` | 만들기·다시 만들기 시작(202) | 400 `NO_SCRIPT_INPUT`·`CONTEXT_TOO_LARGE`, 409 `SCRIPT_GENERATING` |
| `PATCH /api/projects/:id/script` | 자동 저장·승인 `{baseVersion, shootingScript?, article?, feedback?, deliveryNote?, recipients?, approved?}` | 409 `VERSION_CONFLICT`·`SCRIPT_GENERATING` |
| `POST /api/projects/:id/script/feedback` | 피드백 반영 시작(202) `{baseVersion, feedback}` | 400 `AI_NOT_CONFIGURED`·`NO_SCRIPT`, 409 |
| `POST /api/projects/:id/script/export` | 내려받기 `{part, format}` → 내보낸 파일(201) | 400 `SCRIPT_NOT_APPROVED` |
| `POST /api/projects/:id/script/deliver` | `{action:"google_doc"}` · `{action:"mail", mode:"draft"\|"send"}` → `{ok, docUrl?, via?:"gmail"\|"smtp"}` | 400 `DELIVERY_NOT_CONNECTED`·`SCRIPT_NOT_APPROVED`·`NO_RECIPIENT`·`BAD_RECIPIENT`, 구글 오류(`GOOGLE_*`)·메일 오류(`MAIL_*`·`SMTP_*`)는 그대로 |

서버 읽기 함수: `getScriptApproval(projectId)`(승인 여부·시각·버전), `listScriptForVisuals(projectId)`(기사 제목·부제·핵심 발언 문구·화자, 승인 여부), `appendDeliveryLog(projectId, kind, detail)`.

## 7. 내려받기

내보내기 범위 `script`(원고)로 내보낸 파일 목록에 남습니다. 파일 이름은 `<인터뷰 제목>_원고[_촬영대본|_기사초안][_데모].docx`.
문서에는 데모 안내(데모일 때), 인터뷰·문서 종류·승인 시각 표, 두 원고가 들어갑니다. 내보내기 탭의 범위 선택에는 넣지 않았습니다(승인이 필요한 원고는 정리 탭에서 내려받음).

## 8. 보내기 연결

`src/lib/script/bridges.ts` 가 구글 계정(`src/lib/google/delivery.ts`)과 메일 연결(`src/lib/mail/service.ts`)을 한 모양으로 묶습니다.

| 함수 | 하는 일 |
| --- | --- |
| `deliveryCapabilities()` | `{ googleDocs, gmail, smtp }` — `googleDeliveryCapabilities()` 의 문서·Gmail(임시보관함 또는 보내기), `getMailSummary().configured`. 구글 상태를 읽다 실패하면 구글 쪽은 false |
| `createGoogleDoc({title, html, editors, existingDocId?})` | `deliverScriptViaGoogle({…, mail: null})` — 문서 만들기 + 편집 권한 공유. `existingDocId` 면 공유만 다시 |
| `sendScriptMail({…, google, smtp})` | `google` 이 있으면 Gmail(문서 PDF 첨부 + 링크, 같은 승인의 문서가 있으면 그 문서를 쓰고 공유는 다시 하지 않음), 없으면 `sendExports`(DOCX 첨부). 임시보관함은 Gmail 만 |
| `DeliveryFailure` | 어댑터가 중간에 실패하면 `deliveryPartial(err)` 로 그때까지 한 일(문서·기록)을 담아 던진다 |

- 문서 HTML 은 `scriptHtml()`(`src/lib/script/export.ts`) — 제목 h1, 구간 h2, 질문 굵게, 목록, 인용 blockquote, 데모 안내.
- 문서 제목 `[<채널>] <출연자> 인터뷰 원고`(채널이 없으면 대괄호 없이, 출연자가 없으면 인터뷰 제목).
- 만든 문서는 `scripts.google_doc_*` 에 그때의 승인 시각과 함께 남깁니다. 원고를 고쳐 승인이 풀리면 화면의 `docUrl` 이 비고, 다시 승인한 뒤 문서를 만들면 새 문서입니다.
- 기록: 어댑터의 단계 문구를 그대로 씁니다 — `doc`→구글 문서 생성, `share`→편집 권한 공유, `draft`→Gmail 임시보관함에 넣음, `send`→메일 보냄(PDF 단계는 기록하지 않음). 메일 연결로 보내면 `메일 보냄: <받는 사람> (DOCX 첨부)`. 주소는 모두 가려 저장합니다.
- 중간에 실패하면(예: Gmail 한도) 한 일(문서 생성·공유)만 기록하고 문서를 남겨 둡니다. 다시 보내면 그 문서를 씁니다.
- 메일 연결로 보낼 때 붙이는 DOCX 는 '내보낸 파일'(범위 `script`)에 남지만 `DOCX 내려받기` 기록은 남기지 않습니다.
- 구글을 `GOOGLE_GMAIL_SCOPE=send` 로 연결하면 임시보관함을 고를 때 구글 어댑터가 `GOOGLE_SCOPE_MISSING`("'바로 보내기'를 고르거나…")으로 알립니다.
- 출연자가 구글 문서를 고친 것은 `appendDeliveryLog(projectId, "guest_edit", …)` 로 남길 자리만 있습니다(감지는 하지 않음).

## 9. 하지 않은 것

실제 구글·메일 계정으로 보낸 확인(시험은 가짜 구글 서버·시험용 SMTP), 출연자 문서 수정 감지, 걸린 시간(분) 표시, 출연 안내 페이지, 다채널 업로드. 비주얼은 링크 자리만 두고 Higgsfield 를 직접 부르지 않습니다.

## 검수 등록부 항목

`script.draft`(`src/lib/review/items/script.ts`) — 순서 200, 묶음 '준비', 형식 md, 비주얼 링크 있음. 승인은 이 화면의 승인 체크(`scripts.approved_at`), 승인하는 곳은 정리 탭의 승인 칸(`#script-approval`). 파일은 두 원고를 담은 Markdown(`<인터뷰 제목>_검수_원고[_데모].md`). 원고가 없으면 '아직 없음'.

## 10. 검증

```bash
npm run typecheck && npm run lint && npm test
```

```bash
npm run build && E2E_PORT=3500 E2E_MOCK_PORT=3501 E2E_SMTP_PORT=3502 npx playwright test tests/e2e/script-delivery.spec.ts tests/e2e/review.spec.ts
```

- 단위: `tests/unit/script.test.ts`(메일 주소 가리기·연락처 지우기·메일 문구·인용 대조·고친 줄·형식·파일 이름), `tests/unit/script-flow.test.ts`(입력 모으기, 데모 인용 0건 지어냄, 목 Claude 요청 형태, 피드백 뒤 고친 줄 유지, 승인 풀림, 버전 충돌, 승인 전 내려받기 거절, 연결 전 보내기 거절, 기록), `tests/unit/script-delivery.test.ts`(가짜 구글 서버: 문서·편집 권한·Gmail 임시보관함 PDF + 링크·다시 공유·승인 풀리면 새 문서·중간 실패 뒤 이어 보내기, 시험용 SMTP: DOCX 첨부 바로 보내기·임시보관함 거절, 받는 사람 확인, 검수 항목 script.draft).
- E2E: `tests/e2e/script-delivery.spec.ts` — 시드 → 만들기(목 Claude) → 직접 고치기 → 다시 만들기 확인 → 피드백 뒤 고친 줄 유지 → 승인 → DOCX(파일 이름·내용) → 연결 필요 → 메일 문구 복사 → 기록 순서 → 고치면 승인 풀림, 구글 계정 연결 뒤 문서 만들기 → 문서 열기 링크 → Gmail 임시보관함(PDF·링크) → 기록 주소 가림, 390px 넘침 없음.
  `E2E_SHOT_DIR=<폴더>` 를 주면 1440·390 캡처를 남깁니다.
- 목 Claude: `tests/mocks/anthropic-script.ts` — 원고 스키마 요청이면 질문지·답변·전사로 원고 JSON(지어낸 인용 하나 포함), 피드백이면 사람이 고친 줄 끝에 ` (목 수정)`을 붙여 되돌리기를 시험합니다.
