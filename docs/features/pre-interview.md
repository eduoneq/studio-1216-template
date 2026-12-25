# 사전 인터뷰 (녹음 탭 '인터뷰' 영역 · 출연자 휴대폰 화면)

촬영 전에 출연자가 자기 휴대폰에서 질문에 글이나 말로 답하는 기능입니다. 담당자는 질문을 검수하고 채널을 골라 출연자 전용 링크를 만들어 보냅니다. 출연자 답은 질문별로 담당자 화면에 들어오고, 담당자는 답을 고치거나 직접 받아 적고, 요약·핵심 발언·본 촬영 추가 질문을 담은 '사전 인터뷰 노트'를 만들어 승인한 뒤 내보냅니다.

```
 담당자(녹음 탭 > 인터뷰 > [사전 인터뷰])
   질문 넣기(직접 · 준비 탭 질문지 가져오기) ─ 검수 체크 ─ 채널 고르기 ─ [링크 만들기] ─ 안내 메일 보내기 · 링크·카카오톡 문구 복사(보냄 표시)
                                              │ /i/<토큰>?ch=<채널>
 출연자(휴대폰)                                 ▼
   시작(동의 2개) ─ 질문 1 ─ (AI 꼬리 질문) ─ 질문 2 … ─ 확인(원고 받을 이메일) ─ [답변 보내기] ─ 완료
        └ 적는 대로 자동 저장 · 같은 링크로 다시 열면 마지막 자리에서 이어서
                                              │
 담당자                                        ▼
   답변 현황(5초마다 다시 읽기) ─ [전체 요약·핵심 발언 정리](작업 큐) ─ 고치기 ─ 승인 체크 ─ 정리에 걸린 시간(분) ─ .md·.docx 내보내기
                                                        └ 본 촬영 추가 질문 ─ [질문지에 넣기] → 준비 탭 질문지 끝(질문지 승인 풀림)
```

## 검수 기준

| 기준 | 확인 위치 |
| --- | --- |
| 예상 시간 = 질문 수 × 2분을 5분 단위로 올림(최소 5분) | 단위 `estimateMinutes` · E2E 시작 화면 '질문 3개 · 약 10분' |
| 링크를 만들면 채널이 고정되고, 다른 채널로 다시 만들 수 없음 | 단위 '채널 고정' · E2E 채널 버튼 비활성 |
| 링크 다시 만들기 = 이전 토큰 무효, 답변지는 새 링크로 이어짐 | 단위 '링크 다시 만들기' · E2E '새 링크로 바뀐 주소예요' |
| 자동 저장·이어 하기(답·건너뜀·마지막 위치) | 단위 '자동 저장' · E2E 새로고침 후 '지난번에 적은 답을 불러왔어요' |
| 꼬리 질문: 켜짐 + AI 연결 + 답 40자 이상, 질문마다 1개, 세션 최대 N개. 데모·키 없음이면 만들지 않음 | 단위 `canInsertFollowup` · 목 Claude 시험 |
| 노트 인용은 답변 원문과 그대로 맞는 것만 남김 | 단위 `verifyNoteQuotes`·`mapNoteOutput` |
| 이름·연락처·이메일은 AI 에 보내지 않음(답변 속 이메일·전화번호도 가림) | 단위 — 목 Claude 가 받은 요청 본문 검사 |
| 말로 답하기: 받아쓰기만 하고 녹음 파일은 남기지 않음 | 단위 — 받아쓰기 뒤 데이터 폴더 파일·`media_files` 행 변화 없음 |
| 승인 전 내보내기 거절, 노트를 고치면 승인이 풀림 | 단위 · E2E |
| 화상 답변(mode video) 그대로 | 단위 '화상 답변 회귀' · E2E `virtual-interview.spec.ts` |
| 질문지 가져오기 = 준비 탭 채택한 질문만(이미 있는 질문은 건너뜀), 질문지 승인 전이면 가져오되 '준비 탭 질문지가 아직 승인 전이에요' | 단위 `pre-interview-connect` · E2E '연결' |
| 질문지에 넣기 = 준비 탭 '질문 직접 추가'(origin manual)로 끝에, 질문지 승인이 풀림, 같은 질문은 다시 넣지 않음 | 단위 `pre-interview-connect` · E2E '연결'(준비 탭에 '직접 추가'로 보임) |
| 안내 메일 = 설정 › 메일 보내기 연결로 보냄, 보내면 단계 3 완료, 받는 주소는 출연자 정보 이메일로 미리 채움, 미연결이면 비활성 + 설정 링크 | 단위(시험 SMTP) · E2E(시험 SMTP) |
| 성과 기록 '사전 인터뷰 정리에 걸린 시간 (분)'은 노트 카드 승인 체크 아래(정보 시트에서는 뺌) | E2E '연결' · `guest-flow.spec.ts` |
| Postgres: 빈 DB 에 `drizzle-pg` 0000~0011 적용 후 같은 흐름 | `tests/unit/pre-interview-pg.test.ts`(`STUDIO_PG_URL` 있을 때) |
| 출연자 화면 390px 가로 넘침 0, 키보드만으로 끝까지 | E2E |

## 화면

### 출연자 (`/i/<토큰>`, 휴대폰 우선)

초대 링크를 열면 `GET /api/i/:token` 의 `mode` 를 먼저 읽어 `pre` 면 사전 인터뷰, 아니면 기존 화상 답변 화면을 엽니다(`src/components/interview/invite-client.tsx`).

| 단계 | 내용 |
| --- | --- |
| 시작 | 머리에 채널 이름(글자), 오른쪽 '질문 N개 · 약 M분'(누르면 질문 목록). 제목 `<이름>님, 사전 인터뷰에 오신 걸 환영해요`(이름이 없으면 '출연자'). 요약 칸 3개, 초대에 이름이 없으면 이름 칸. 동의 2개를 모두 체크해야 `인터뷰 시작하기`가 켜짐 |
| 질문 | 한 화면에 한 질문. 위쪽 진행 바(`role=progressbar`, 이름·값 있음), 머리 'n / N'(누르면 질문 목록으로 이동), 꼬리표 `질문 n`/`꼬리 질문`, `내 답변` 글 칸, `말로 답하기`. 아래 고정 버튼 `이전` + `건너뛰기`/`다음`/`마치기` |
| 확인 | `마지막 단계`, 질문과 답 목록(없으면 '(건너뜀)'), `원고 받을 이메일`(초대에 적은 주소를 미리 채움, 형식이 틀리면 '이메일 주소를 확인해 주세요.'), `답변 고치기` `답변 보내기` |
| 완료 | 3단계 표시(체크는 아이콘), `받는 메일 미리보기`(채널 메일이 비면 보낸 사람·문의 줄을 뺌), `내 답변 복사해 두기`. 같은 링크로 다시 열어도 완료 화면 |

- 화면 틀은 화상 답변(`respondent.tsx`)의 `Shell` 과 같은 폭·여백(`max-w-xl`, `px-4`)과 같은 부품(Checkbox `size-5`, Button `lg`)을 씁니다.
- 자동 저장: 글을 멈추고 0.7초 뒤, 칸을 떠날 때, 질문을 옮길 때 저장합니다. 실패하면 2·4·8·15초 간격으로 조용히 다시 저장하고, 3번 잇달아 실패하면 '답변을 저장하지 못하고 있어요…'를 보입니다. 화면을 닫거나 다른 앱으로 넘어가면 남은 답을 `keepalive` 요청으로 보냅니다.
- 꼬리 질문은 `다음`을 누를 때 서버에 요청하고 10초 안에 오지 않으면 꼬리 질문 없이 넘어갑니다.

### 담당자 (녹음 탭 > 인터뷰 영역 > `사전 인터뷰`)

녹음 탭 아래 인터뷰 영역에 방식 전환(`사전 인터뷰` | `화상 답변`)이 있습니다. 고른 방식은 이 브라우저에 기억하고(`localStorage` `studio1216.interview-mode.<인터뷰 id>`), 기억이 없으면 사전 인터뷰를 시작한 인터뷰만 사전 인터뷰로 엽니다(기본 화상 답변).

| 카드 | 내용 |
| --- | --- |
| 출연자에게 사전 인터뷰 링크 보내기 | 5단계 표시(질문지 승인 · 링크 만들기 · 출연자에게 보내기 · 출연자 진행 중 · 답변 도착), '답변 현황: n/N 완료 · <도착 시각> 도착 (꼬리 질문 k개 포함)', 검수 체크, `어느 채널 인터뷰인가요?`, 출연자 이름·원고 받을 이메일(AI에 보내지 않음, 링크 전에는 출연자 정보로 미리 채움), `출연자 전용 링크` + 복사, `카카오톡용 문구 복사`, `메일로 보내기`(대화상자: 보내는 주소 · 받는 사람(출연자 정보 이메일) · 제목·본문 · `보내기`. 메일 연결 전이면 비활성 + '먼저 메일을 연결해 주세요.' · `설정에서 연결하기`), `링크 다시 만들기`, 펼치기 `안내 메일 초안 미리보기` |
| 질문별 답변 | 질문·답 고치기(칸을 떠날 때 저장), `꼬리 질문`(AI, 바로 아래에 들어감), 지우기, `질문 추가`·여러 줄 붙여넣기, `준비 탭 질문지 가져오기 <채택 수>`(채택한 질문이 없으면 비활성, 승인 전이면 '준비 탭 질문지가 아직 승인 전이에요' · `준비 탭 열기`), `출연자 화면 미리보기`(저장하지 않음), 자동 꼬리 질문 체크 + 최대 개수, 펼치기 `자유 녹취 (질문 없이 받아쓰기·붙여넣기)` |
| 사전 인터뷰 노트 | `전체 요약·핵심 발언 정리`, 요약(고칠 수 있음), 핵심 발언(원문 인용 + 쓰임새, 인용 문장은 고칠 수 없고 뺄 수 있음), 본 촬영 추가 질문(질문 + 근거 발언 + `질문지에 넣기`, 이미 질문지에 있으면 '준비 탭 질문지에 있어요'), 승인 체크와 승인 시각, 성과 기록 `사전 인터뷰 정리에 걸린 시간 (분)`(출연 신청 기능의 칸을 그대로 씀, 자동 저장), `.md 내보내기` `.docx 내보내기`, 승인 뒤 `비주얼 만들기`(내보내기 탭 `?tab=archive#visuals` 링크) |

- 출연자가 답하는 동안(링크가 있고 아직 보내기 전)은 5초마다, 노트를 만드는 동안은 2초마다 묶음을 다시 읽습니다. 고치는 중인 칸은 덮어쓰지 않습니다.
- 녹음 탭 위쪽에 채운 보라 버튼(파일 고르기)이 있어 이 영역의 주 동작은 연한 보라(secondary) 하나만 씁니다: 링크 전에는 `링크 만들기`, 링크 뒤나 답이 있으면 `전체 요약·핵심 발언 정리`.

## 파일

| 부분 | 역할 | 파일 |
| --- | --- | --- |
| 순수 규칙 | 예상 시간, 질문 칸 순서, 꼬리 질문 판단, 진행 단계, 안내 메일·카카오톡·받는 메일 문구, 연락처 가리기, 원문 대조, 데모 노트 | `src/lib/pre-interview/shared.ts` |
| 채널 | 설정 › 채널의 channels 표를 읽음(출연자 정보 채널 → 기본 채널 → 설정 순서), `listChannelsForInvite(projectId)` | `src/lib/pre-interview/channels.ts` |
| 저장 | 세션·질문·링크·답변지·답 읽고 쓰기, 출연자 상태·동의·저장·보내기, 꼬리 질문 끼우기 | `src/lib/pre-interview/repo.ts` |
| 말로 답하기 | 녹음 본문을 메모리로 읽어 OpenAI 호환 받아쓰기로 바로 보냄 | `src/lib/pre-interview/speech.ts` |
| Claude | 꼬리 질문 한 문장, 노트 구조화 출력 | `src/lib/pre-interview/claude.ts` |
| 노트 | 노트 행·원문 줄 만들기·생성 시작·고치기·승인, `getPreInterviewApproval(projectId)` | `src/lib/pre-interview/note.ts`, `note-job.ts` |
| 검수 등록 | 검수·내보내기 등록부 항목 `preInterview.notes` | `src/lib/review/items/pre-interview.ts` |
| 내보내기 | 노트 문서(.md·.docx), 내보낸 파일 목록에 `사전 인터뷰 노트`로 남김 | `src/lib/pre-interview/note-export.ts` |
| 묶음·비주얼 데이터 | 담당자 묶음(`buildSheet`), 승인한 노트의 핵심 발언 + 화자 읽기(`listPreInterviewQuotesForVisuals`) | `src/lib/pre-interview/sheet.ts` |
| 질문지 연결 | 준비 탭 질문지 상태(`questionnaireState`), 채택한 질문 읽기, 질문지 끝에 넣기 — 사전 리서치 `getResearchRow`·`saveResearchEdits`·`newManualQuestion` 를 씀 | `src/lib/pre-interview/questionnaire-bridge.ts` |
| 안내 메일 | `buildInviteMail` 을 메일 연결로 보내기(`sendMessageMail`), 보냄 표시·원고 받을 이메일 채우기 | `src/lib/pre-interview/invite-mail.ts`, `src/components/pre-interview/invite-mail-dialog.tsx` |
| 출연자 화면 | 흐름·자동 저장·꼬리 질문·확인·완료, 실제(http)·미리보기(memory) 연결부, 녹음 | `src/components/pre-interview/respondent-flow.tsx`, `adapter.ts`, `use-speech-answer.ts` |
| 담당자 화면 | 묶음 읽기·폴링, 링크 카드, 질문 카드, 노트 카드 | `src/components/pre-interview/manager-panel.tsx`, `link-card.tsx`, `questions-card.tsx`, `note-card.tsx`, `use-pre-sheet.ts` |
| 방식 전환 | 인터뷰 영역의 `사전 인터뷰` · `화상 답변` | `src/components/project/tabs/interview-tab.tsx` |
| 마이그레이션 | 0008 (아래 '데이터') | `drizzle/0008_pre_interview.sql`, `drizzle-pg/0008_pre_interview.sql` |

## 동작

### 세션·링크·채널

- 인터뷰마다 사전 인터뷰 세션은 하나(`interview_sessions.mode = 'pre'`), 답변지(run)도 하나입니다. 화상 답변 목록(`listSessions`)은 `mode = 'video'` 만 돌려주고, 화상 답변 저장(`saveSession`)은 사전 인터뷰 세션을 고치지 않습니다.
- 링크는 검수 체크(`reviewed_at`) 뒤에만 만들 수 있습니다. 질문 문구를 고치거나 질문을 더하면 검수가 풀립니다(이미 만든 링크는 그대로 열림).
- 링크를 처음 만들 때 채널 이름·주소 조각·문의 메일을 세션에 복사해 고정합니다. 다른 채널로 만들려 하면 409 `CHANNEL_LOCKED`.
- 링크 다시 만들기: 이전 초대에 `revoked_at` 을 적고 답변지를 새 초대로 옮깁니다. 이전 토큰으로 열면 '새 링크로 바뀐 주소예요', 저장·시작·보내기는 410. 이미 보낸 답변지는 보낸 상태 그대로입니다.
- 링크는 30일 동안 열립니다. 담당자가 링크 전에 답을 적으면 쓰지 않는 초대 자리를 만들어 답변지를 걸어 두고, 링크를 만들면 그 답변지가 새 링크로 옮겨집니다(동의 전에는 출연자 화면에 답을 보이지 않음).
- 링크·카카오톡 문구를 복사하거나 안내 메일을 보내면 `shared_at` 을 적어 '출연자에게 보내기' 단계를 완료로 봅니다.
- 안내 메일(`POST /link/mail { to }`): 세션에 고정한 채널·지금 링크(`STUDIO_PUBLIC_URL` > 요청 주소)·질문 수로 `buildInviteMail` 제목·본문을 만들어 설정 › 메일 보내기 연결로 한 통 보냅니다(출연 확정 안내와 같은 `sendMessageMail`). 연결 전이면 409 `MAIL_NOT_CONNECTED`, 주소가 틀리면 400 `MAIL_BAD_ADDRESS`, 링크 기간이 지났으면 409 `LINK_EXPIRED`. 보내면 원고 받을 이메일이 비어 있을 때만 받는 주소로 채웁니다. 활동 기록에는 주소를 가려 '메일을 보냈어요: h\*\*\*@example.com · 사전 인터뷰 안내'로 남깁니다.
- 링크 칸의 이름·원고 받을 이메일과 안내 메일 받는 사람은 출연자 정보(출연 신청 기능 `getGuest`)의 이름·이메일로 미리 채웁니다.

### 말로 답하기

- 출연자 브라우저가 마이크를 32kbps(`audio/webm;codecs=opus` → `audio/webm` → `audio/mp4` → `audio/ogg;codecs=opus`)로 녹음하고, 멈추거나 3분이 되면 `POST /api/i/:token/pre/speech?key=` 로 한 번 보냅니다.
- 서버는 본문을 메모리로만 읽어(최대 4MB) 받아쓰기 서버로 넘기고 글만 돌려줍니다. 데이터 폴더·Blob·녹음 목록(`media_files`)에 쓰지 않습니다. 그래서 동의 문구 '녹음 파일은 남지 않아요'를 그대로 씁니다. 답 칸에는 받아쓴 글을 덧붙이고, 답에는 `speech_status`(done·failed)만 남습니다.
- 받아쓰기 서버(`STT_BASE_URL`)가 없거나 브라우저가 녹음할 수 없으면 버튼을 숨기고 '키보드의 마이크 버튼을 누르면…' 안내만 둡니다. 데모 전사로 꾸미지 않습니다.

### AI 꼬리 질문

- 쓰는 조건: 세션 설정이 켜짐 + `LLM_PROVIDER` 가 anthropic(또는 키로 자동) + `ANTHROPIC_API_KEY`. 데모·키 없음이면 만들지 않습니다.
- 출연자 진행: 답 40자 이상, 그 질문에 꼬리 질문이 없고, 세션 최대(기본 2, 1~5) 안일 때 질문 바로 다음에 하나 끼웁니다. 담당자는 질문 카드의 `꼬리 질문`으로 답이 있는 질문에 직접 만들 수 있습니다(질문마다 1개, 40자 조건과 세션 최대 개수는 적용하지 않음 — 서버 `managerAddFollowup`).
- 요청에는 질문 문구와 답(이메일·전화번호를 가린 글)만 보냅니다. `output_config.effort: "low"`, 모델은 설정의 Claude 모델.

### 사전 인터뷰 노트

- `전체 요약·핵심 발언 정리` → 작업 큐 `pre_interview_note`(동시 2, 최대 2번 시도). 답과 자유 녹취를 문장으로 나눠 `[M1-S2 | 질문 1 | 출연자] 문장` 줄로 보냅니다. 출연자 이름은 줄에 넣지 않고, 답 속 이메일·전화번호는 `[이메일]`·`[연락처]`로 가립니다.
- Claude 구조화 출력(`summary.overview`, `keyQuotes[{quote, context, refs}]`, `questionnaire[{question, rationale, refs}]`)을 받아, 인용·근거 발언이 답변 원문에 그대로 있는지 대조합니다(공백·따옴표·끝 부호만 너그럽게). 맞지 않는 인용은 빼고, 근거 발언이 원문에 없으면 근거 줄의 원문 문장으로 바꿉니다.
- AI 연결 전(데모): 답한 질문의 첫 문장을 인용으로, 답하지 않은 질문을 추가 질문으로 담은 규칙 노트를 만들고 '데모' 표시를 붙입니다. 꾸며 낸 문장은 넣지 않습니다.
- 노트를 고쳐 저장하면 승인이 풀립니다. 인용 문장은 저장할 때 원래 문장으로 되돌립니다(쓰임새·질문·요약은 고칠 수 있음). 다시 정리해도 승인이 풀립니다.
- 승인: `전사와 인용을 확인했고 노트를 승인합니다` + 시각. 다른 단계는 `getPreInterviewApproval(projectId)` 로 승인 여부를 읽습니다.
- 검수·내보내기 등록부: 항목 `preInterview.notes`(순서 400, 묶음 '준비', md, 비주얼 링크)로 등록했습니다(`src/lib/review/items/pre-interview.ts`). 내보내기 탭 '검수·내보내기'에서 승인한 노트를 저장·복사·전체 묶음에 넣을 수 있고, 승인 전이면 서버가 409 로 막습니다. 파일 내용은 노트 내보내기(.md)와 같습니다(`renderApprovedNote`).
- 내보내기: 승인한 노트만(아니면 409 `NOT_APPROVED`). `.md`·`.docx`, 내보낸 파일 범위 `pre_interview_note`, 파일 이름 `<인터뷰 이름>_사전인터뷰노트.<확장자>`. 문서에는 채널·출연자 이름·답변 수, 요약, 핵심 발언, 본 촬영 추가 질문, 질문별 답변, 자유 녹취가 들어가고 연락처·이메일은 넣지 않습니다.

### 연결 자리

- 질문지 가져오기(`PUT /questionnaire`): 사전 리서치 질문지의 채택한 질문(`adoptedQuestions`, 단계 순서)만 사전 인터뷰 질문 끝에 더합니다. 공백·끝 물음표만 다른 같은 질문(`questionKey`)은 건너뛰고 `{ added, skipped, approved }` 를 돌려줍니다. 질문지 승인 전이어도 가져오고, 화면은 '준비 탭 질문지가 아직 승인 전이에요'를 보입니다. 질문이 늘면 사전 인터뷰 검수가 풀립니다.
- 질문지에 넣기(`POST /questionnaire { prompt, basis }`): 준비 탭의 '질문 직접 추가'와 같은 모양(`newManualQuestion`, origin manual, 채택됨, 근거 '사전 인터뷰: <근거 발언>')으로 질문지 끝에 넣고 `saveResearchEdits` 로 저장합니다. 승인 체크를 보내지 않으므로 준비 탭 규칙대로 질문지 승인이 풀립니다(`approvalReleased`). 같은 질문이 이미 있으면 넣지 않고 200 `added: false`. 질문지가 40개면 409 `QUESTIONNAIRE_FULL`, 리포트를 만드는 중이면 409 `RESEARCH_GENERATING`. 리서치가 아직 없으면 출연자 정보로 미리 채운 초안을 만들어 넣습니다. 준비 탭은 버전이 바뀐 것을 보고 서버 내용을 다시 읽습니다.
- 비주얼: Higgsfield 를 직접 부르지 않습니다. 승인한 노트의 핵심 발언과 화자는 `listPreInterviewQuotesForVisuals(projectId)` 로 읽고, 노트 카드의 `비주얼 만들기`는 내보내기 탭 비주얼 자리로 가는 링크입니다.

## 데이터 (마이그레이션 0008)

열·표 추가만 합니다(SQLite `drizzle/`, Postgres `drizzle-pg/`).

| 표 | 추가 |
| --- | --- |
| `interview_sessions` | `mode`(기본 'video'), `channel_name`, `channel_slug`, `channel_email`, `reviewed_at` |
| `interview_invites` | `respondent_name`, `respondent_email`, `revoked_at`, `shared_at` |
| `interview_runs` | `manuscript_email`, `last_step`, `last_saved_at` |
| `interview_answers` | `answer_text`, `skipped`, `speech_status`, `answer_updated_at` |
| `pre_interview_notes` (새 표) | 인터뷰당 한 행 — `status`, `content`(JSON), `generated_content`, `free_text`, `provider`, `model`, `is_demo`, `error_*`, `approved_at`, `version`, `generated_at` |

## API

출연자(로그인 없이, 토큰으로):

| 요청 | 하는 일 |
| --- | --- |
| `GET /api/i/:token/pre` | 화면 상태(채널, 질문, 동의 뒤에는 답, 이어 할 위치, 꼬리 질문 사용량, 말로 답하기 가능 여부) |
| `POST /api/i/:token/pre/join` `{ name?, consent }` | 동의하고 시작(같은 링크면 이어서) |
| `PUT /api/i/:token/pre/answers` `{ key?, text?, skipped?, step? }` | 답·건너뜀·마지막 위치 저장 |
| `POST /api/i/:token/pre/followup` `{ questionId }` | 꼬리 질문 하나(조건이 안 맞으면 `item: null`) |
| `POST /api/i/:token/pre/speech?key=` 본문 audio | 받아쓰기 글(녹음은 저장하지 않음) |
| `POST /api/i/:token/pre/submit` `{ email }` | 보내기(같은 요청을 다시 보내도 그대로 완료) |

담당자(`/api/projects/:projectId/pre-interview` 아래, 응답은 대부분 묶음 `PreSheetDTO`):

| 요청 | 하는 일 |
| --- | --- |
| `GET` · `PUT { followupEnabled?, followupMax? }` | 묶음 · 꼬리 질문 설정 |
| `POST /questions { prompt } \| { lines }` | 질문 하나 · 여러 줄(번호·글머리 제거, 최대 30개) |
| `PATCH /questions/:itemKey { prompt?, answer? }` · `DELETE` | 질문·답 고치기 · 지우기(질문이면 답·꼬리 질문까지) |
| `POST /questions/:itemKey/followup` | 꼬리 질문 만들기(AI) |
| `POST /review { checked }` | 검수 체크 |
| `POST /link { channelSlug, respondentName?, respondentEmail? }` · `PATCH /link { respondentName?, respondentEmail?, shared? }` | 링크 만들기·다시 만들기 · 이름·이메일·보냄 표시 |
| `PUT /free-text { text }` | 자유 녹취 저장 |
| `POST /note` · `PUT /note` | 노트 만들기(202, 작업 큐) · 고친 노트 저장 |
| `POST /note/approve { approved }` · `POST /note/export { format }` | 승인 · 내보내기(md·docx) |
| `POST /link/mail { to }` | 안내 메일 보내기 → `{ sent, sheet }` |
| `PUT /questionnaire` · `POST /questionnaire { prompt, basis }` | 준비 탭 질문지 가져오기 → `{ sheet, added, skipped, approved }` · 질문지에 넣기 → `{ result: { id, added, approvalReleased }, sheet }` |

## 설정

새 환경 변수는 없습니다.

- AI 꼬리 질문·노트: `LLM_PROVIDER`(anthropic 또는 비움) + `ANTHROPIC_API_KEY`, 모델은 `ANTHROPIC_MODEL`. 다른 제공자·데모면 꼬리 질문을 만들지 않고 노트는 데모로 만듭니다.
- 말로 답하기: `STT_BASE_URL`(+ `STT_API_KEY`, `STT_MODEL`, `STT_LANGUAGE`). 비우면 버튼을 숨깁니다.
- Vercel: 받아쓰기 라우트 `maxDuration` 180, 꼬리 질문 60, 안내 메일 300. 노트는 작업 큐(`JOB_BUDGET_MS`)로 돕니다.
- 안내 메일: 설정 › 메일 보내기 연결(또는 `SMTP_*`)을 씁니다([결과 전달](delivery.md)).

## 검수 방법

```bash
npm run typecheck && npm run lint
```

```bash
npx vitest run tests/unit/pre-interview-flow.test.ts tests/unit/pre-interview-connect.test.ts
```

```bash
STUDIO_PG_URL=postgresql://… npx vitest run --no-file-parallelism tests/unit/pre-interview-pg.test.ts tests/unit/pg-roundtrip.test.ts
```

```bash
npm run build && E2E_PORT=3490 E2E_MOCK_PORT=3491 E2E_SMTP_PORT=3492 npx playwright test tests/e2e/pre-interview.spec.ts tests/e2e/virtual-interview.spec.ts tests/e2e/guest-flow.spec.ts
```

- 화면 캡처를 남기려면 E2E 에 `E2E_SHOT_DIR=<폴더>` 를 붙입니다(출연자 시작·질문·녹음·확인·완료 390, 담당자 1440·390, 화상 답변과 나란히 비교, 연결 흐름의 담당자 1440·390과 안내 메일 대화상자 1440·390).
- 안내 메일 E2E 는 시험용 SMTP(`tests/mocks/smtp.ts`, 포트 `E2E_SMTP_PORT`)로만 보냅니다.
- E2E 는 Chrome 가짜 마이크(`--use-fake-device-for-media-stream`), 목 받아쓰기, 목 Claude 로 돕니다.

## 알려진 제한

- 출연자가 받는 '원고 메일'(완료 화면의 받는 메일 미리보기)은 보내지 않습니다. 원고 보내기는 원고·전달 기능이 맡습니다.
- 안내 메일 본문은 글 메일(`composeMessageMail`)이라 HTML 본문의 링크 주소를 따로 누를 수 있는 링크로 만들지 않습니다. 대부분의 메일 앱이 주소를 링크로 바꿔 보여 주지만, 실제 메일 앱별로는 확인하지 않았습니다.
- 실제 메일 서비스(Gmail·네이버·다음)로 안내 메일을 보내 받은편지함에서 보는 것은 확인하지 않았습니다. 자동 시험은 시험용 SMTP 로만 했습니다.
- 말로 답하기·자동 저장을 실제 휴대폰(iPhone Safari, Android Chrome, 카카오톡 앱 안 브라우저)에서는 확인하지 않았습니다. 자동 시험은 데스크톱 Chrome 의 가짜 마이크로만 했습니다.
- 담당자 화면은 5초 간격으로 다시 읽으므로 출연자 답이 최대 5초 늦게 보입니다.
- 한 링크에 출연자 한 명입니다(같은 링크를 다른 사람이 열면 같은 답변지를 이어서 씁니다).
