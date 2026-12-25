# 과업2 촬영본 편집 AI (불필요 구간 · 숏폼 후보 · 텍스트 원고)

> 검수 기준: **촬영본 자막을 줄 단위로 보고 AI가 표시한 불필요 구간(사담·말더듬·반복·NG·준비 멘트)을 사람이 확인·승인한 뒤, 무음 빼기와 합친 컷으로 컷 목록·컷 리스트(CSV)·자막 2종·음성·영상을 만든다. 같은 자막으로 숏폼 후보와 블로그·뉴스레터·스레드 원고 초안을 만들고, 각각 확인 체크를 남긴다.**
> 화면: 인터뷰 › **내보내기** 탭 (`?tab=archive`) › `바로 내려받기` 아래 **촬영본 편집** 섹션(예전 '무음 빼기' 섹션을 넓힘). 만든 파일은 아래 **내보낸 파일** 목록에 들어간다.

녹음 하나를 고르면 그 녹음의 자막 줄 목록이 보인다. 기본은 전사문이고, 프리미어 '자막 만들기'·클로바노트·Whisper 결과를 파일로 불러오거나 붙여 넣어 목록을 바꿀 수 있다. 줄을 누르면 유지/삭제가 바뀌고, `불필요 구간 찾기`를 누르면 AI가 뺄 줄을 사유와 함께 표시한다. `컷 구간을 확인했고 승인합니다`를 체크하면 아래 '파일 만들기'에서 무음과 삭제 줄을 합친 컷으로 결과물을 만든다. `하이라이트 찾기`는 숏폼 후보를, `텍스트 원고 만들기`는 원고 3종 초안을 만든다.

**자리를 내보내기 탭으로 정한 이유**: 컷 계획이 무음 빼기와 하나로 합쳐지고(같은 '파일 만들기'·같은 작업 `media_cut`), 결과물이 바로 아래 '내보낸 파일'에 쌓이기 때문이다. 전사문 탭은 문장 글을 고치는 곳이라, 촬영본 컷(줄을 빼는 결정)과 섞지 않았다. 탭 구성은 바꾸지 않았다.

## 화면

| 영역 | 내용 |
| --- | --- |
| 지금 목록 | `전사문 v3` 또는 불러온 파일 이름. `파일 불러오기`(SRT·VTT·TXT, UTF-8 이 아니면 EUC-KR 로 다시 읽음) · `붙여 넣기`(펼침 입력 칸) · (불러온 목록이면) `전사문에서 다시 불러오기`. 안내 한 줄 "… 불러오면 지금 목록을 바꿔요." 전사문 목록인데 그 뒤 전사문을 고쳤으면 "목록을 만든 뒤 전사문을 고쳤어요…" + 다시 불러오기 |
| 숫자 4칸 | `전체 자막 줄` · `삭제 표시` · `원본 발화 길이`(시간 있는 줄 구간의 합, 겹침은 한 번) · `남길 길이`(삭제 표시 없는 줄 구간의 합). 휴대폰은 2×2 |
| 버튼 | `불필요 구간 찾기` · `하이라이트 찾기` · `텍스트 원고 만들기`(outline) · `삭제 표시 모두 해제`(ghost). AI가 연결되지 않았거나 데모 제공자면 `데모` 칩 + "… 규칙으로 표시해요. 실제 AI 판단이 아니에요." 마지막 표시: 제공자 · 시각 · "목록에 없는 줄 번호 N개는 버렸어요" |
| 자막 줄 표 | `시간 \| 자막 줄 \| 사유`. 줄 전체가 버튼(`aria-pressed`) — 누르거나 Enter·Space 로 유지/삭제. ↑↓·Home·End 로 줄 이동(포커스가 한 줄에만). 삭제 줄은 회색 면 + 취소선. 사유 칩: AI·규칙이면 사유(사담·말더듬·반복·NG·준비 멘트·군말), 사람이 바꾸면 `직접 표시`. 줄 높이 44px 이상 |
| 컷 승인 | `컷 구간을 확인했고 승인합니다` 체크 + 체크한 시각. 줄을 바꾸거나 목록을 다시 불러오면 풀린다. 삭제 줄이 없으면 체크할 수 없다 |
| 파일 만들기 | `뺄 구간` 칩: `무음만` · `줄 삭제만` · `둘 다`(삭제 줄이 있으면 기본). 무음이 들어가면 기존 민감도·최소 무음 길이·남길 여백과 `무음 찾기`. 결과 한 줄 "삭제 줄 2곳 · 3초 줄어요 (0:11 → 0:09)" + 구간 막대 + `들어 보기`. 만들 파일은 무음 빼기와 같고, 줄 삭제가 들어가면 `컷 리스트 CSV`·`원본 시간 자막 SRT`가 기본으로 골라진다. 주요 버튼 `컷 반영해 만들기`(무음만이면 `무음 빼고 만들기`) — 줄 삭제가 들어갔는데 컷 승인 전이면 흐리고 "위의 ‘컷 구간을 확인했고 승인합니다’를 체크하면 만들 수 있어요" |
| 숏폼 후보 AI 초안 | 후보마다 번호 · 제목 · `00:04 ~ 00:11 · 6초 · 자막 3~6줄`(후보 안에 삭제 줄이 있으면 "삭제 표시 줄 1초는 빼고 만들어요") · 이유 · `들어 보기`(그 구간만 재생) · `음성 만들기` · (영상이면) `영상 만들기` · `비주얼 만들기`(링크 자리, `?tab=archive#visuals`). `숏폼 후보를 확인했습니다`를 체크해야 만들기 버튼이 켜진다 |
| 텍스트 원고 AI 초안 | `블로그` · `뉴스레터` · `스레드` 탭 + 글 칸(직접 써도 됨). 칸 아래 `확인 필요`(경고 칩) + 전사 줄에서 찾지 못한 숫자·영문 낱말·이름 칩, 없으면 "원고의 숫자·이름을 모두 전사 줄에서 찾았어요". `원고 저장` · "저장됨 · v2" · `비주얼 만들기`. 다른 곳에서 먼저 저장했으면 "다른 곳에서 먼저 저장한 내용이 있어요…" + `새 원고 불러오기`. `원고의 사실과 표현을 확인했고 승인합니다` — 고친 원고를 저장하기 전에는 체크할 수 없고, 저장·다시 만들기로 풀린다 |

휴대폰 너비(390px): 가로 넘침 0, 편집 영역 버튼 44px(E2E 확인). 진행 중인 AI 작업은 버튼 자리에 캡슐 막대 + "불필요 구간을 찾는 중이에요" + `취소`, 끝나면 알림("불필요 구간을 표시했어요." 등).

## 동작 방식

```
목록 ─ GET /api/media/:id/edit → { edit, jobs{cuts,highlights,scripts}, ai, durationMs }
  │      아직 저장 전이면 전사문에서 바로 만든 목록(id null). 처음 바꿀 때 media_edits 행을 만든다
  ├ 불러오기 ─ POST …/edit/import {from:"text", text, fileName} | {from:"transcript"}
  │      SRT·VTT·Whisper `[t --> t]`·시간 붙은 텍스트 `[00:04] 화자: 문장`·클로바노트 `참석자 1 00:04`
  │      시간이 하나도 없으면 400 IMPORT_NO_TIMES. 녹음 길이를 넘는 줄은 빼고 알림에 개수
  ├ 줄 표시 ─ PATCH …/edit/lines {changes:[{id,cut}]} | {clearAll:true} → 컷 승인 풀림
  ├ AI ─ POST …/edit/ai {kind} → 202, 작업 edit_ai (targetId "<편집 id>:<종류>", 종류마다 하나씩)
  │      Claude: 정리 초안과 같은 send() + 구조화 출력(Zod 스키마), 모델·effort 는 설정 그대로
  │      모델은 줄 번호만 고른다 → 서버가 번호를 검사(없는 번호·역순·시간 없는 줄은 버리고 개수 기록)
  │      그 사이 목록을 새로 불러왔으면(lines_rev 다름) 결과를 버리고 EDIT_LINES_CHANGED 로 실패
  ├ 승인 ─ POST …/edit/approve {key, approved, version} → 시각 저장. 화면이 본 version 과 다르면 409 EDIT_CHANGED
  ├ 원고 저장 ─ PATCH …/edit/scripts {baseVersion, scripts} → 원고 버전 +1, 원고 승인 풀림. 다르면 409 VERSION_CONFLICT
  ├ 컷 반영 ─ POST /api/media/:id/cut {mode:"lines"|"both", editVersion, …} (무음 빼기와 같은 API)
  │      컷 승인 전 400 CUT_NOT_APPROVED · 화면이 본 뒤 바뀌면 409 EDIT_CHANGED · 승인 뒤 전사문이 바뀌면 409 EDIT_STALE
  └ 숏폼 ─ POST …/edit/clip {highlightId, output} → 201, 작업 media_cut(종류 clip). 숏폼 승인 전 400
```

### AI 세 가지

| 버튼 | 보내는 것 | 받는 것(스키마) | 서버 검사 |
| --- | --- | --- | --- |
| 불필요 구간 찾기 | 모든 줄 `[L12 \| 00:04 \| 화자] 문장` | `{ picks: [{ line, reason }] }` reason = chitchat·stutter·repeat·ng·warmup·filler | 없는 번호·잘못된 사유·중복은 버림. 이전 AI·데모 표시는 지우고 **직접 표시는 그대로** |
| 하이라이트 찾기 | 삭제 줄을 뺀 줄(번호는 전체 기준 그대로) | `{ highlights: [{ title, startLine, endLine, reason }] }` | 줄 경계로 시각을 맞춤. 없는 번호·역순·시간 없는 줄·3초 미만·3분 초과·앞 후보와 겹침은 버림. 최대 5개 |
| 텍스트 원고 만들기 | 삭제 줄을 뺀 줄 | `{ blog, newsletter, thread, facts[] }` | 원고마다 2만 자까지. facts(모델이 적은 고유명사)는 '확인 필요' 계산에 쓴다 |

- 긴 자막 줄 글은 `cache_control` 로 캐시하고 지시는 뒤에 둔다. 응답이 길이 한도에서 잘리면 "자막 줄이 많으면 녹음을 나눠 불러와 다시 해 주세요"로 실패한다(작업 2번까지 시도).
- OpenAI 호환 제공자도 같은 스키마(`json_schema`, 지원하지 않으면 `json_object`)로 동작한다.
- **데모(정직성 원칙)**: 키가 없거나 `LLM_PROVIDER=demo` 면 규칙으로 만들고 제공자를 `데모 규칙`으로 적는다 — 짧은 감탄사만 있는 줄(군말), '다시 할게요'(NG), 앞부분의 마이크·시작 확인(준비 멘트), '음… 그러니까'(말더듬), 다음 줄과 같은 말(반복, 앞의 것), '잠깐만요'(사담). 숏폼 후보는 숫자·강조 표현이 많은 20~60초 구간 3곳, 원고는 남길 줄을 그대로 옮기고 머리에 "[데모] 규칙으로 전사 문장을 옮겨 만든 초안이에요…"를 붙인다(새 사실을 쓰지 않음).

### '확인 필요' (`src/lib/media/edit/facts.ts`)

원고에 쓴 숫자(단위 포함: 37%, 12월), 영문 낱말, 모델이 facts 로 적은 이름 중 **지금 목록의 자막 줄에서 찾을 수 없는 것**. 목록 번호(`1.`·`1/5`)와 데모 안내 줄은 보지 않는다. 결정적 규칙이라 화면에서 글을 고칠 때마다 다시 센다. 내보내기 MD 머리에도 `> 확인 필요: …` 로 남는다.

### 합친 컷 계획 (`combineCutPlan`, `src/lib/media/silence/plan.ts`)

- 삭제 줄 → 뺄 구간(`lineCutRanges`): 바로 이어지는 삭제 줄 사이의 틈(숨·무음)도 함께 빼고, 남길 줄과 겹치는 부분은 빼지 않는다(남길 말이 잘리지 않게).
- 무음 뺄 구간(`planCut`, 여백 남김)과 합쳐 겹치는 것은 한 번만 뺀다. 사이에 남는 0.1초 미만 조각은 함께 뺀다.
- `둘 다`에서는 분석한 무음 원래 구간을 함께 넘겨, **말소리가 남지 않는 조각**(지운 줄 옆 무음에 남긴 여백)도 뺀다 — 남길 말 앞뒤 여백은 그대로. 화면 계산과 서버 계산이 같은 함수를 쓴다.
- 숏폼 후보 자르기도 후보 구간에서 삭제 줄 구간을 뺀 조각들로 만든다.

## 결과물

| 결과물 | 형식 | 내용 |
| --- | --- | --- |
| 편집용 컷 목록 | XML · EDL | 무음 빼기와 같다(시퀀스 이름 `인터뷰 · 컷 반영 · 원본 이름`) |
| 컷 리스트 | CSV (UTF-8 BOM, CRLF) | 머리 `시작,끝,길이,사유,유지/삭제`, 시각 `00:00:04.000`. 시간 순서로 남길 구간과 뺄 구간을 한 줄씩. 뺄 구간 사유 = 겹치는 삭제 줄 사유 + 무음이면 `무음`(예: `직접 표시 · 무음`), 둘 다 아니면 `짧은 조각` |
| 원본 시간 자막 | SRT | 원본 녹음 시간 그대로, 삭제 표시 줄은 뺀다(원본 위에서 편집할 때) |
| 컷 반영 자막 | SRT · VTT | 뺀 뒤 시간축으로 옮긴 자막(무음 빼기와 같은 변환기) |
| 컷 반영 음성·영상 | M4A · MP4 | 작업 `media_cut`. 진행 문구 "컷 반영 영상을 만드는 중이에요" |
| 숏폼 | M4A · MP4 | 후보 하나씩. 파일 이름 `인터뷰_숏폼_녹음_1_제목.mp4`, 기록에 `variant: "clip"`·`highlightId`·`startMs`·`endMs` |

- 파일 이름: 줄 삭제가 들어가면 `인터뷰_컷반영_녹음.확장자`, 원본 시간 자막은 `…_원본시간.srt`. 무음만이면 예전과 같은 `…_무음뺌_…`.
- 내보낸 파일 기록 옵션: `{ mode, noiseDb(무음 없으면 null), minSilenceMs, paddingMs, removedMs, keptMs, cutCount, cutLines, editVersion }`, 자막은 `subtitle: "source" | "cut"`.
- 숏폼 후보 MD·원고 MD 는 파일로 미리 만들지 않고, 다음 단계(검수·내보내기)가 그때의 내용·승인 시각을 넣어 만든다.

## 검수·내보내기에 등록한 항목

내보내기 탭 맨 위 '검수·내보내기' 목록(등록부, [review.md](review.md))에 편집 묶음으로 세 줄이 나온다. 승인 전이면 '촬영본 편집에서 승인하기'(이 구역 제목으로 이동)와 까닭이 보이고, 저장·복사·전체 묶음은 서버에서도 막힌다.

| 순서 · id | 승인 근거 | 내용 |
| --- | --- | --- |
| 600 `edit.cutList` 컷 리스트 (CSV) | '컷 구간을 확인했고 승인합니다' | 삭제 표시를 승인한 녹음의 마지막 '줄 삭제만·둘 다' 결과물 설정(없으면 '줄 삭제만')으로 createCut 과 같은 `planCutFor` 로 다시 계산 — 만든 CSV 와 같은 바이트 |
| 700 `edit.shortform` 숏폼 후보 (MD) | '숏폼 후보를 확인했습니다' | 후보마다 제목·구간·이유, 확인 시각·데모 표시. 승인되면 '비주얼 만들기' 링크 |
| 800 `edit.texts` 텍스트 원고 3종 (MD) | '원고의 사실과 표현을 확인했고 승인합니다' | 블로그·뉴스레터·스레드를 한 파일에, 원고마다 확인 시각·'확인 필요'. 승인되면 '비주얼 만들기' 링크 |

자막 (컷 반영 타임코드)(910)도 마지막 컷 결과물의 방식(무음만·줄 삭제만·둘 다)을 따라 같은 `planCutFor` 로 다시 계산한다. 줄 삭제가 들어간 결과물인데 그 뒤 삭제 표시를 바꿔 승인이 풀렸으면 묶음에 담지 않는다.

## 다음 단계가 읽는 함수

| 함수 | 파일 | 돌려주는 것 |
| --- | --- | --- |
| `getEditApproval(projectId)` | `src/lib/media/edit/repo.ts` | 녹음별 `{ mediaId, mediaName, editId, cutApprovedAt, highlightsApprovedAt, scriptsApprovedAt, cutLines, highlights, hasScripts, uncheckedFacts }` (최근 바뀐 순) |
| `buildEditDeliverables(mediaId)` | `src/lib/media/edit/service.ts` | `{ files, missing, approvals }` — 최근 컷 리스트 CSV·원본 시간 자막·컷 반영 자막(내보낸 파일), 숏폼 후보 MD·원고 3종 MD(지금 내용). 없는 것은 `missing` 에 사유. 내용은 `readDeliverableExport(file)` |
| `listEditForVisuals(projectId)` | `src/lib/media/edit/service.ts` | 비주얼(Higgsfield) 단계용: 숏폼 후보 `{ id, title, reason, startMs, endMs, quote(삭제 줄 뺀 인용), approved, isDemo }` · 블로그 원고 제목·부제. Higgsfield 는 여기서 부르지 않는다 |

## 데이터

- 표 `media_edits`(녹음당 1행, `media_id` 고유): `source`(transcript·import)·`source_name`·`transcript_id`·`transcript_version`·`lines`(JSON: id·시작·끝·화자·문장·cut·reason·by)·`lines_rev`(목록을 바꿀 때 +1)·`cut_meta`·`highlights`·`highlights_meta`·`scripts`·`scripts_meta`·`scripts_version`·승인 시각 3개·`version`(저장마다 +1, 낙관적 잠금).
- 마이그레이션 `drizzle/0009_media_edits.sql`(journal idx 9) · `drizzle-pg/0009_media_edits.sql`(`IF NOT EXISTS`) — 표와 색인만 더한다. 기존 데이터는 그대로.
- 작업 종류 `edit_ai`(동시 2개, 2번까지 시도), 내보낸 파일 형식 `csv` 추가(범위 `cut`). 대시보드 '진행 중 작업'에서는 "촬영본 편집 AI" → 내보내기 탭.
- 새 환경 변수·의존성 없음. AI 는 기존 `LLM_PROVIDER`·`ANTHROPIC_*` 설정을 그대로 쓴다.

## 파일

| 파일 | 역할 |
| --- | --- |
| `src/lib/media/edit/model.ts` | (순수, 화면·서버 공용) 줄·사유·숫자 4칸·삭제 줄 구간·AI 번호 적용·숏폼 후보 맞추기·API 타입 |
| `src/lib/media/edit/import.ts` | (순수) 자막·텍스트 불러오기 파서 |
| `src/lib/media/edit/facts.ts` · `render.ts` · `rules.ts` | '확인 필요' · CSV·MD 글 · 데모 규칙 |
| `src/lib/media/edit/ai.ts` · `ai-job.ts` | 프롬프트·스키마·제공자 호출 · 작업 `edit_ai` |
| `src/lib/media/edit/repo.ts` · `service.ts` · `cut-source.ts` | 저장(버전 지킴·승인)·화면 상태·숏폼 자르기·다음 단계 함수 · 컷 계획용 자막 원본 |
| `src/app/api/media/[mediaId]/edit/**` | `GET` 상태, `import`·`lines`·`ai`·`approve`·`scripts`·`clip` |
| `src/components/edit/*` | 줄 목록·숏폼 후보·원고 블록, 구간 듣기, TanStack Query 훅(줄 표시는 차례대로 보내고 화면을 먼저 바꿈) |
| `src/components/silence/silence-section.tsx` | 섹션 '촬영본 편집' — 목록 · 파일 만들기(뺄 구간 칩) · 숏폼 · 원고 |
| `tests/unit/edit-model.test.ts` · `edit-service.test.ts` · `edit-claude.test.ts` · `edit-cut.test.ts` | 순수 규칙 · 데모 흐름·승인·409 · Claude 목 요청 모양·번호 검사 · 실제 ffmpeg |
| `tests/e2e/edit.spec.ts` | E2E (검수 시나리오, 데모 모드는 `E2E_LLM_PROVIDER=demo`) |

함께 고친 공용 파일: `lib/types.ts`(작업 `edit_ai`, 형식 `csv`), `lib/db/schema.ts`, `drizzle/meta/_journal.json`, `lib/jobs/handlers.ts`, `lib/ai/llm.ts`(선택 메서드 `generateStructured`)·`providers/anthropic.ts`·`providers/openai-compatible.ts`, `lib/exports/catalog.ts`(범위 이름 '촬영본 편집', CSV)·`filename.ts`, `lib/media/silence/*`(뺄 구간 종류·CSV·원본 시간 자막·숏폼), `components/archive/archive-list.tsx`·`document-viewer.tsx`, `components/dashboard/dashboard.tsx`, `lib/client/job-links.ts`, `tests/mocks/anthropic.ts`.

## API

| 메서드·경로 | 설명 | 주요 오류 |
| --- | --- | --- |
| `GET /api/media/:mediaId/edit` | 화면 상태 | 404 |
| `POST /api/media/:mediaId/edit/import` | `{ from: "text", text, fileName? }` 또는 `{ from: "transcript" }` → `{ state, message }` | 400 `IMPORT_NO_TIMES`·`IMPORT_EMPTY`·`IMPORT_TOO_LARGE`(1MB)·`IMPORT_TOO_MANY`(5,000줄)·`IMPORT_OUT_OF_RANGE`·`NO_TRANSCRIPT`, 409 `EDIT_AI_RUNNING` |
| `PATCH /api/media/:mediaId/edit/lines` | `{ changes: [{ id, cut }] }` 또는 `{ clearAll: true }` | 400 `NOTHING_TO_SAVE`, 409 `EDIT_LINE_NOT_FOUND`·`VERSION_CONFLICT` |
| `POST /api/media/:mediaId/edit/ai` | `{ kind: "cuts" \| "highlights" \| "scripts" }` → 202 `{ job, state }` | 400 `NO_EDIT_LINES`·`NO_TIMESTAMPS`·`CONTEXT_TOO_LARGE`, 409 `EDIT_AI_RUNNING` |
| `POST /api/media/:mediaId/edit/approve` | `{ key: "cut" \| "highlights" \| "scripts", approved, version }` | 400 `EDIT_NOT_SAVED`·`NO_LINE_CUTS`·`NO_HIGHLIGHTS`·`NO_SCRIPTS`, 409 `EDIT_CHANGED` |
| `PATCH /api/media/:mediaId/edit/scripts` | `{ baseVersion, scripts: { blog?, newsletter?, thread? } }` | 409 `VERSION_CONFLICT`·`EDIT_AI_RUNNING` |
| `POST /api/media/:mediaId/edit/clip` | `{ highlightId, output: "audio" \| "video" }` → 201 `{ job }` | 400 `HIGHLIGHTS_NOT_APPROVED`·`NOT_VIDEO`·`CUT_TIME_LIMIT`·`NOTHING_TO_KEEP`, 404, 409 `CUT_IN_PROGRESS` |
| `POST /api/media/:mediaId/cut` | 무음 빼기 API 에 `mode`(`silence` 기본·`lines`·`both`)·`editVersion` 추가, 결과물에 `csv`·`srt_source` 추가 | 400 `CUT_NOT_APPROVED`·`NO_LINE_CUTS`, 409 `EDIT_CHANGED`·`EDIT_STALE` (+ 무음 빼기 오류) |

작업 실패 코드(`edit_ai`): `EDIT_LINES_CHANGED`(그 사이 목록을 새로 불러옴) · `AI_TRUNCATED` · `AI_BAD_OUTPUT` · `AI_EMPTY` + 제공자 공통 오류.

## 검수 방법

1. 받아쓰기가 끝난 인터뷰 → **내보내기** 탭 → **촬영본 편집**. 숫자 4칸과 자막 줄 표가 보인다.
2. (선택) `파일 불러오기`로 프리미어·클로바노트·Whisper 자막을 고르거나 `붙여 넣기` → "SRT 자막에서 자막 N줄을 불러왔어요". 시간이 없는 글은 "시간이 없는 글이라 컷을 만들 수 없어요…".
3. `불필요 구간 찾기` → 뺄 줄에 사유 칩이 붙고 `삭제 표시` 숫자가 바뀐다. 줄을 눌러(또는 ↑↓ + Space) 고친다.
4. `컷 구간을 확인했고 승인합니다` 체크 → 파일 만들기에서 `줄 삭제만` 또는 `둘 다` → 만들 파일(컷 리스트 CSV·원본 시간 자막·컷 반영 자막·음성/영상) → `컷 반영해 만들기`. 내보낸 파일에서 CSV `다시 열기` → 구간마다 시작·끝·길이·사유·유지/삭제.
5. `하이라이트 찾기` → 후보를 `들어 보기` → `숏폼 후보를 확인했습니다` 체크 → `음성 만들기`/`영상 만들기` → 내보낸 파일에 `…_숏폼_…`.
6. `텍스트 원고 만들기` → 세 탭의 원고와 `확인 필요` 칩 → 고쳐 `원고 저장` → `원고의 사실과 표현을 확인했고 승인합니다` 체크.
7. AI 키 없이(데모) 열면 버튼 옆 `데모` 칩과 "실제 AI 판단이 아니에요", 결과 사유·원고에 `데모 규칙`·`[데모]`.

자동 검증:

```bash
PATH="<ffmpeg 있는 폴더>:$PATH" npx vitest run tests/unit/edit-model.test.ts tests/unit/edit-service.test.ts tests/unit/edit-claude.test.ts tests/unit/edit-cut.test.ts
npm run build && E2E_PORT=3450 E2E_MOCK_PORT=3451 npx playwright test tests/e2e/edit.spec.ts
E2E_PORT=3450 E2E_MOCK_PORT=3451 E2E_LLM_PROVIDER=demo npx playwright test tests/e2e/edit.spec.ts -g "데모 모드"
```

- 단위: 불러오기 5형식·거절 사유·녹음 길이 맞추기, 숫자 4칸, 삭제 줄 구간(틈 포함·남길 줄 보호), AI 번호 적용(없는 번호·직접 표시 보존), 숏폼 후보 맞추기, 합친 계획(겹침·짧은 조각·말소리 없는 조각), CSV, '확인 필요', 데모 규칙.
- 서버: 데모 흐름(실행 중 409·직접 표시 보존), 승인 시각·풀림·409, 불러오기로 승인·숏폼 후보 초기화, 목록이 바뀐 뒤 AI 결과 버림, 원고 409, 다음 단계 함수 3개, 숏폼 승인 전 400.
- Claude 목: 요청 모양(시스템 프롬프트·스키마 키·캐시·모델), 없는 번호·범위 버림, 삭제 줄 빼고 보내기, '확인 필요'(37%·목상호), 길이 한도 문구.
- 실제 ffmpeg(24초 영상): 줄만 — 16초 MP4·CSV 줄·원본 시간/컷 반영 자막 시각, 둘 다 — 남길 길이 8.8초·사유 `직접 표시 · 무음`, 무음만은 예전 그대로, 승인 뒤 전사문이 바뀌면 409, 숏폼 — 후보 안의 삭제 줄을 빼고 12초.
- E2E: 위 검수 순서 전부(키보드 포함) + 390px 가로 넘침 0·버튼 44px, 데모 모드.

## 알려진 제한

- **실제 Claude 응답 품질(사유 판단·숏폼 고르기·원고 글)은 목 서버로만 확인했다.** 운영 키로 실제 촬영본 1건을 돌려 사유가 맞는지 확인해야 한다.
- 실제 프리미어·클로바노트·Whisper 내보내기 파일로는 시험하지 않았다(각 형식의 대표 모양으로 단위 시험). 이 앱에서 내보낸 SRT·VTT 를 다시 불러오면 머리말(NOTE·전사문 버전)은 건너뛰고, `[데모] 김대표:` 처럼 앞에 붙은 표시는 화자 이름에 함께 들어간다.
- 승인 확인은 편집 행 전체 version 으로 한다. AI 작업이 끝나거나 다른 승인을 체크해 version 이 오른 직후 오래된 화면에서 체크하면 409 "그 사이 편집 내용이 바뀌었어요"가 나고, 화면을 새로 읽은 뒤 다시 체크해야 한다.
- 숏폼 `들어 보기`는 받아쓰기용 음성으로 후보 구간을 처음부터 끝까지 재생한다(삭제 줄도 들린다). 만든 숏폼 파일에서는 삭제 줄이 빠진다.
- 숏폼 후보 MD·원고 MD 는 '내보낸 파일'에 따로 저장하지 않는다(다음 단계가 묶어서 만든다).
- 한 녹음에 종류별 AI 작업 하나, 음성·영상 작업 하나씩만 돈다(도는 중이면 409).
