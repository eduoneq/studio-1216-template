# S12-F06 TXT/결과 문서 다운로드·간단 보관

> 검수 기준: **TXT 또는 결과 문서를 내려받고, 같은 프로젝트에서 다시 열 수 있다.**
> 화면: 인터뷰 › **내보내기** 탭 (`?tab=archive`). 결과 문서는 **정리 보고서**, 보관된 파일은 **내보낸 파일** 목록입니다.

인터뷰 작업공간의 **내보내기** 탭에서 전사문·정리·질문하기 기록·정리 보고서를 TXT·SRT·VTT·DOCX·Markdown·JSON 파일로 만들어 바로 내려받는다. 자주 쓰는 3개(전사문 TXT · 정리 보고서 DOCX · 자막 SRT)는 버튼 하나로 만들고 내려받고, 나머지는 `다른 형식`에서 고른다. 만든 파일은 서버에 저장되고 `exports` 표에 기록되어, 같은 인터뷰의 **내보낸 파일** 목록에서 언제든 **다시 열기(앱 안 미리보기)·다시 내려받기·삭제**할 수 있다. 모형(데모) 결과는 화면뿐 아니라 **파일 안과 파일 이름에도 ‘데모’로 표시**한다.

## 화면

| 영역 | 내용 |
| --- | --- |
| 검수·내보내기 | 탭 맨 위 — 단계마다 승인한 결과만 저장·복사하고, 승인한 결과 + 자막 2종을 전체 묶음 .zip 으로 저장·메일 보내기. 저장한 파일은 '내보낸 파일'에도 남는다(범위 `review`) — [검수·내보내기](review.md) |
| 바로 내려받기 | 자주 쓰는 3개 버튼: `전사문` TXT(시간·화자 포함) · `정리 보고서` DOCX(요약·핵심 발언·다음 질문) · `자막` SRT(영상 편집기·플레이어용). 누르면 바로 만들어 내려받고 "파일을 내보냈어요." 알림이 뜬다. 녹음이 2개 이상이면 위 `녹음` 칸에서 고른다(`모든 녹음을 한 문서로` — 자막은 첫 녹음만). 막힌 버튼은 같은 사유끼리 한 줄로 묶어 보여 주고, 해결할 탭으로 가는 링크(예: `정리로 이동`)를 붙인다. 전사문이 하나도 없으면 "아직 내보낼 전사문이 없어요" + `녹음으로 이동`. 데모 전사문이면 "데모 결과예요. 실제 받아쓰기가 아니에요. 내보낸 파일 이름과 내용에도 ‘데모’가 붙어요", 정리를 만든 뒤 전사문이 바뀌었으면 "정리 보고서에 ‘다시 만들기 권장’이 들어가요" 안내 |
| 다른 형식 | 처음엔 접혀 있다. 펼치면 내용(전사문 · 정리 · 질문하기 기록 · 정리 보고서, 각각 지금 상태 요약) · 녹음 · 형식(TXT · SRT · VTT · DOCX · Markdown · JSON) · 옵션(시간 표시 · 화자 표시 · 보고서에 전사문 전체 포함 — 고른 내용·형식에 의미 있는 것만) · 형식 설명 · `만들고 내려받기` |
| 촬영본 편집 | `바로 내려받기` 아래 섹션 — 자막 줄 목록(불러오기·유지/삭제·AI 불필요 구간)과 무음을 합친 컷으로 컷 목록(XML·EDL)·컷 리스트(CSV)·자막(원본 시간 SRT·컷 반영 SRT·VTT)·음성(M4A)·영상(MP4)을 만들고, 숏폼 후보·텍스트 원고 초안을 만든다. 만든 파일은 아래 '내보낸 파일'에 들어간다 — [촬영본 편집 AI](footage-edit.md) · [무음 빼기](silence.md) |
| 내보낸 파일 | 최신순 한 줄 목록: 제목 · 형식 칩 · 파일 이름 · 크기 · 시각 · 근거 버전("전사문 v3 기준") · `데모` 칩 · 만든 뒤 전사문이 바뀌었으면 `전사문 바뀜` · `다시 열기` · `내려받기` · 삭제. 휴대폰 너비에서는 버튼이 아이콘만 보인다(터치 영역 36px). 비었으면 "아직 내보낸 파일이 없어요" |
| 메일 · 공유 링크 · ZIP | 내보낸 파일 줄의 `...` 메뉴(`메일로 보내기` · `공유 링크 복사`)와 `여러 개 고르기`(`메일로 보내기` · `묶어 받기(ZIP)`) — [결과 전달](delivery.md) |
| 비주얼 | 탭 맨 아래 섹션 — [Higgsfield 비주얼](higgsfield.md) |

## 무엇을 만들었나

| 범위(scope) | 형식 | 내용 |
| --- | --- | --- |
| 전사문 `transcript` | TXT · SRT · VTT · DOCX · JSON | 녹음 하나 또는 모든 녹음. 머리말(인터뷰·녹음·날짜·전사문 버전·제공자) + `[00:04] 김대표: 문장` |
| 정리 `drafts` | Markdown · DOCX · TXT · JSON | 요약(한 줄·개요·핵심 내용+근거·주제) · 핵심 발언(인용·화자·시간·맥락) · 다음 질문(심화/명확화/사실 확인/새 주제) + 섹션별 **검토 완료/검토 전** |
| 질문하기 기록 `qa` | Markdown · DOCX · TXT · JSON | 질문(추천 질문/직접 질문) · 답(근거 번호 [1]) · 근거 목록(녹음·시간·인용문). 답이 나온 질문만, 오래된 순 |
| 정리 보고서 `report` | DOCX · Markdown · JSON | 위 전부를 한 문서로 + (선택) 전사문 전체. 아직 없는 항목은 ‘아직 만들지 않았어요’·‘아직 없어요’로 표시 |
| 사전 리서치 `research` | DOCX · Markdown · TXT · JSON | 리서치 리포트(요약·타임라인·확인된 사실·인터뷰 포인트·출연자에게 확인할 것·확인 필요) · 채택한 질문(단계·근거) · 공개자료 목록 + 부분별 **승인됨/승인 전**. 자세히: [research.md](research.md) |
| 검수·내보내기 `review` | Markdown · SRT · ZIP (등록한 항목의 형식) | 검수·내보내기 구역에서만 만든다(`POST /api/projects/:id/review/export`·`/review/zip`). 승인한 결과물 하나 또는 전체 묶음 — [검수·내보내기](review.md) |
| 촬영본 편집 `cut` | XML · EDL · CSV · SRT · VTT · M4A · MP4 | 촬영본 편집 섹션에서만 만든다(`POST /api/media/:id/cut`·`POST /api/media/:id/edit/clip`, 이 표의 `POST …/exports` 로는 만들지 않음). 편집용 컷 목록·컷 리스트·원본 시간/컷 반영 자막·음성·영상·숏폼. 파일 이름 `…_무음뺌_…`(무음만)·`…_컷반영_…`(줄 삭제 포함)·`…_숏폼_…`. M4A·MP4 는 '다시 열기'에서 바로 재생 — [촬영본 편집 AI](footage-edit.md) · [무음 빼기](silence.md) |

- 첫 번째 형식이 범위별 기본값이다 (전사문 → TXT, 정리·질문하기 기록 → Markdown, 정리 보고서 → DOCX). 자주 쓰는 3개 버튼은 이 중 전사문 TXT · 정리 보고서 DOCX · 전사문 SRT 를 같은 API 로 만든다.
- 파일의 받아쓰기·AI 제공자 표기는 내부 id·언어 코드 대신 화면(녹음 탭, 전사문 머리)과 같은 표시 이름을 쓴다:
  `전사문: v3 · 문장 5개 · Mock Whisper · whisper-1 · 한국어`(서버 STT 는 받아쓰기 당시 작업에 기록된 `STT_LABEL`, 없으면 현재 설정), 데모 받아쓰기는 `데모 전사 · 한국어`(“demo · demo” 아님),
  정리는 `Claude · claude-opus-5-5`. 같은 규칙을 `src/lib/exports/labels.ts`(`transcriptSourceLabel`)로 화면과 함께 쓴다. JSON 은 기계 판독용이라 원래 id 를 그대로 둔다.
- 옵션: **시간 표시**·**화자 표시**(전사문 문장), **보고서에 전사문 전체 포함**. 해당 범위·형식에 의미 있는 옵션만 화면에 보이고, 내보내기 기록에도 그 값만 남는다.

### 형식별 규칙

| 형식 | 규칙 |
| --- | --- |
| TXT | **UTF-8 BOM + CRLF** (Windows 메모장·한글에서 깨지지 않음). 녹음이 1시간 미만이면 `[00:04]`, 1시간 이상이면 문서 전체를 `[00:01:23]` 로 맞춘다. 화자가 바뀌면 빈 줄 |
| SRT | `번호 / HH:MM:SS,mmm --> HH:MM:SS,mmm / 문장`, CRLF, UTF-8 BOM. 시간 없는 문장은 건너뛰고 재생 순서로 정렬. 끝 시간이 없으면 다음 문장 시작 또는 글자 수(1.5~6초)로 추정. 시간이 하나도 없으면 `문장 시간이 없어 자막을 만들 수 없어요` |
| VTT | `WEBVTT` + NOTE(인터뷰·녹음·전사문 버전), `HH:MM:SS.mmm`, 화자 표시 시 `<v 김대표>`, `< > &` 이스케이프, BOM 없음 |
| Markdown | GFM. 제목 → 기본 정보 표 → (데모·다시 만들기 권장 안내) → 요약 → 핵심 발언(인용 블록) → 다음 질문(범주별) → 질문하기 기록 → (전사문 전체). 사용자·AI 문장은 모두 이스케이프(`3~5년` 의 물결표, 줄 머리 `2026.` 번호, `<태그>`, `*` 등이 서식으로 바뀌지 않음) |
| DOCX | Markdown 과 같은 구조를 `docx` 패키지로: 제목·제목 1/2 스타일, 기본 정보 **표**, 인용 블록(왼쪽 막대), 데모(보라)·다시 만들기 권장(주황) 상자, 글꼴 **맑은 고딕(East Asian)/Malgun Gothic**, 언어 ko-KR, A4·여백 2cm, 머리글(인터뷰 이름·문서 종류), 바닥글 `스튜디오1216 · 생성 일시 2026.11.10 15:05 · 1 / 3` |
| JSON | `schema: "studio1216.export/v1"`, 인터뷰·범위·옵션·`containsDemo`, 전사문 문장(ms + `00:00:04.200`)·정리(검토 상태·근거 버전)·질문하기(답 블록·인용) 전체 |

### 데모 표시 (구현 원칙)

전사문(`transcripts.is_demo`)·정리(`ai_drafts.is_demo`)·질문하기(`qa_entries.is_demo`) 중 파일에 들어가는 것이 데모이거나, **AI 결과의 근거 전사문이 데모**이면
(근거 전사문의 데모 여부는 AI 결과를 **만든 시점에 기록한 값** `sources[].isDemo` — 나중에 같은 녹음을 실제 STT 로 다시 받아써도 그 정리·답은 데모로 남고,
실제 받아쓰기로 만든 정리는 나중에 데모로 다시 받아써도 데모가 아니다. 기록이 없는 예전 결과만 현재 전사문으로 판단. 화면 `basedOnDemo` 와 같은 규칙 `isDemoSource`):

- 문서 제목 끝에 `(데모)`, 기본 정보 표에 `데모: 포함 — …`, 맨 위 안내 상자 `데모 · 이 문서에는 데모 결과가 들어 있어요 …`
- 해당 섹션 제목에 `(데모)` (예: `## 요약 (데모)`, `### Q1. … (데모)` — 데모 받아쓰기를 근거로 만든 정리·답도 포함), 자막은 **모든 줄 앞에 `[데모]`**
- 파일 이름 끝에 `_데모` (예: `김대표 인터뷰_전사문_interview-1_데모.txt`), '내보낸 파일' 목록에 `<DemoBadge/>` (‘데모’ 칩)

파일 이름: `인터뷰이름_범위_녹음이름.확장자` — 범위 조각은 `전사문` · `정리` · `질문하기` · `정리보고서` (예: `김대표 인터뷰_전사문_interview-1.txt`, `김대표 인터뷰_정리보고서.docx`).

## 파일

| 파일 | 역할 |
| --- | --- |
| `src/lib/exports/catalog.ts` | (화면·서버 공용) 범위·형식 목록, 허용 조합, MIME·확장자, 옵션 정리, **막힌 사유**(`exportBlockReason`), 근거 표시(`describeSources`)·이후 수정 감지(`isExportOutdated`), API 응답 타입 |
| `src/lib/exports/model.ts` | 변환기 입력 구조(`ExportContext`)와 AI 표 JSON 방어적 정리(`normalizeDraftContent` 등), XML 에 못 넣는 제어 문자 제거 |
| `src/lib/exports/time.ts` | SRT/VTT 타임코드, 본문 시각, 지정 시간대로 생성 일시 표기 |
| `src/lib/exports/document.ts` | 결과 문서 **중간 표현(블록 목록)** — Markdown·DOCX·TXT 가 같은 구조를 갖도록 한 번만 조립 |
| `src/lib/exports/formatters/{plain,markdown,docx,subtitles,json,index}.ts` | 형식별 순수 변환기와 진입점 `renderExport()` |
| `src/lib/exports/filename.ts` | 한글 파일 이름(`인터뷰_범위_녹음.확장자`), OS 금지 문자·NFC 정리, 내보낸 파일 제목 |
| `src/lib/exports/labels.ts` | (화면·서버 공용) 전사문 제공자 표시 이름 — STT 제공자(`STT_LABEL`)·모델·언어 이름. 전사문 머리도 사용 |
| `src/lib/exports/repo.ts` | `exports` 표 CRUD, 데이터 수집(전사문: `loadProjectTranscripts`, 정리·질문하기: `ai_drafts`·`qa_entries` 직접 조회), 화면용 내보내기 가능 여부 |
| `src/lib/exports/service.ts` | `createExport` · `deleteExport` · `readExportPreview` · `listExports` |
| `src/app/api/projects/[projectId]/exports/route.ts` | `GET` 목록(최신순) + `available`, `POST` 만들기 |
| `src/app/api/exports/[exportId]/route.ts` | `GET`/`HEAD` 내려받기(첨부·한글 파일명·Range), `DELETE` |
| `src/app/api/exports/[exportId]/preview/route.ts` | `GET` `{ format, content, truncated, title, fileName }` (DOCX 는 409) |
| `src/components/archive/archive-panel.tsx` | 내보내기 탭 본문 `ArchivePanel({project})` — 바로 내려받기 · 내보낸 파일 |
| `src/components/archive/export-presets.tsx` · `export-helpers.ts` | 자주 쓰는 3개 버튼(녹음 선택·막힌 사유 묶음·안내 줄)과 `다른 형식` 접기, 버튼과 폼이 같이 쓰는 규칙 |
| `src/components/archive/export-form.tsx` | `다른 형식` 폼 (내용·녹음·형식·옵션·안내·만들고 내려받기) |
| `src/components/archive/archive-list.tsx` | ‘내보낸 파일’ 한 줄 목록 (다시 열기·내려받기·삭제, 빈 상태) |
| `src/components/mail/*` · `src/components/share/*` · `src/lib/mail/*` · `src/lib/share/*` | 내보낸 파일의 메일 보내기 · 공유 링크 · 묶어 받기(ZIP) — [delivery.md](delivery.md) |
| `src/components/archive/document-viewer.tsx` · `markdown-view.tsx` | 다시 열기 대화상자 (Markdown 안전 렌더링 / 고정폭 원문 / DOCX 안내) |
| `src/components/archive/choice-group.tsx` · `use-exports.ts` | 칩 모양 라디오(Radix RadioGroup), TanStack Query 훅·내려받기 시작 |
| `tests/unit/exports-formatters.test.ts` · `exports-service.test.ts` · `exports-api.test.ts` | 단위 테스트 |
| `tests/e2e/f06-archive.spec.ts` | E2E (검수 시나리오) |

## 동작 방식

```
내보내기 탭 ─ POST /api/projects/:id/exports {scope, format, mediaId?, options}
   │        ├ 범위×형식 검증 · 녹음 소속 확인 · 옵션 정리
   │        ├ 데이터 수집 (전사문 / ai_drafts / qa_entries(완료)) → 없으면 400 + 한국어 사유
   │        ├ 중간 표현 조립 → TXT·MD·DOCX·SRT·VTT·JSON 변환
   │        ├ DATA_DIR/exports/<projectId>/<exportId>.<ext> 저장(임시 파일→이름 바꾸기), DB 에는 상대 경로
   │        └ exports 행(제목·파일명·MIME·크기·옵션·근거 버전) + 활동 기록 + 인터뷰 갱신 → ExportDTO
   └→ <a download> 로 GET /api/exports/:id (Content-Disposition: attachment; filename*=UTF-8''…) → 알림
내보낸 파일 ─ GET /api/projects/:id/exports → 다시 열기: GET /api/exports/:id/preview · 내려받기 · 삭제(DELETE)
```

- **근거 버전**: 파일마다 어떤 전사문(버전)을 근거로 했는지 `sources` 에 남긴다(전사문은 현재 버전, 정리·질문하기는 만들 당시 근거 버전). 목록에 `전사문 v3 기준`, 이후 전사문이 바뀌면 `전사문 바뀜` 표시.
- **내보낸 파일은 만든 시점의 스냅샷**이다. 같은 파일을 다시 열면 언제나 처음 내려받은 파일과 같은 바이트가 나온다(E2E 에서 비교).
- 근거 시간은 문장이 이후 고쳐졌으면 **현재 시간**을 따르고, 문장이 지워졌으면 만들 당시 시간을 쓴다. 인터뷰에 전사문이 있는 녹음이 여럿이면 `[interview-1.m4a 00:04]` 처럼 녹음 이름을 붙인다.
- 정리가 만드는 중·실패라 내용이 없으면 정리 내보내기는 이유와 함께 막고, 보고서에서는 ‘아직 만들지 않았어요’로 표시한다. 정리를 만든 뒤 전사문이 바뀌었으면 파일에 ‘다시 만들기 권장’ 안내가 들어간다.
- 화면의 막힌 사유는 서버 검증과 같은 함수(`exportBlockReason`)를 쓰며, 해결할 탭으로 가는 링크를 함께 보여 준다(예: ‘정리로 이동’, ‘녹음으로 이동’). 그래도 서버가 거절하면 사유를 `<ErrorNotice>` 로 남긴다.

## API

| 메서드·경로 | 설명 | 주요 오류 |
| --- | --- | --- |
| `GET /api/projects/:projectId/exports` | `{ exports: ExportDTO[] (최신순), available }` | 404 인터뷰 없음 |
| `POST /api/projects/:projectId/exports` | 본문 `{ scope, format, mediaId?, options?: { timestamps, speakers, includeTranscript } }` → 201 `{ export }` | 400 `VALIDATION`·`BAD_FORMAT`·`NO_TRANSCRIPT`·`NO_TIMESTAMPS`·`SUBTITLE_NEEDS_FILE`·`NO_DRAFT`·`DRAFT_GENERATING`·`DRAFT_FAILED`·`NO_QA`·`EMPTY_REPORT`, 404 다른 인터뷰의 녹음 |
| `GET`·`HEAD /api/exports/:exportId` | 첨부 파일 내려받기 (Range 지원) | 400 `BAD_ID`, 404 `NOT_FOUND`·`FILE_MISSING` |
| `DELETE /api/exports/:exportId` | 파일 + 기록 삭제 | 404 |
| `GET /api/exports/:exportId/preview` | `{ format, content, truncated, title, fileName }` — BOM 제거·LF 통일, 2MB 까지 (XML·EDL 포함) | 409 `PREVIEW_UNSUPPORTED`(DOCX·M4A·MP4 — 음성·영상은 내려받기 주소로 재생) |

`ExportDTO.options` 에는 정리된 옵션과 서버가 기록한 `demo`(데모 내용 포함 여부)가 들어 있다.

메일 보내기 · 공유 링크 · 묶어 받기(ZIP) API 는 [delivery.md](delivery.md#api)에 있다. 내보낸 파일을 지우면 그 파일의 공유 링크도 함께 지워진다.

## 설정

| 환경 변수 | 기본값 | 설명 |
| --- | --- | --- |
| `STUDIO_TIMEZONE` | `Asia/Seoul` | 파일에 찍는 생성 일시·검토 일시의 시간대(IANA 이름). 서버가 UTC 로 돌아도 한국 시간으로 표기한다. 잘못된 값이면 기본값 |
| `DATA_DIR` | `./data` | 내보낸 파일은 `DATA_DIR/exports/<projectId>/` 에 저장. 인터뷰를 지우면 함께 지워진다 |

추가 의존성은 없다(`docx`, `react-markdown`, `remark-gfm` 은 기존 패키지).

## 검수 방법

1. 인터뷰를 열고 **녹음** 탭에서 파일을 올려 받아쓴다(또는 받아쓰기가 끝난 인터뷰를 연다).
2. **내보내기** 탭 → '바로 내려받기'의 `전사문 TXT` 버튼.
   - 파일 `인터뷰이름_전사문_녹음이름.txt` 가 내려받아진다. Windows 메모장·한글에서 열어 한글이 깨지지 않고 `[00:04] 화자: 문장` 처럼 시간이 붙어 있는지 확인한다.
   - 시간·화자를 빼고 싶으면 `다른 형식`을 펼쳐 내용 **전사문**, 형식 **TXT**, 옵션 ‘시간 표시’·‘화자 표시’를 바꾼 뒤 `만들고 내려받기`.
3. 아래 **내보낸 파일**에 파일이 생긴다. 페이지를 새로고침하거나 다른 메뉴에 다녀온 뒤 같은 인터뷰의 내보내기 탭을 다시 연다 → 파일이 그대로 있고 `다시 열기`를 누르면 같은 내용이 보인다. `내려받기`로 다시 받을 수 있다.
4. 결과 문서: `정리 보고서 DOCX` 버튼(또는 `다른 형식`에서 **정리**·**정리 보고서** → **DOCX**) → 내려받아 워드·한글에서 연다. 요약·핵심 발언·다음 질문·질문하기 기록과 검토 상태가 들어 있고, 바닥글에 ‘스튜디오1216 · 생성 일시’가 있다. Markdown 으로 만들면 앱 안에서 서식 있는 미리보기로 다시 열린다.
5. 자막: `자막 SRT` 버튼(VTT 는 `다른 형식`) → 영상 플레이어(VLC·팟플레이어 등)나 편집기에서 자막이 시간에 맞게 나오는지 확인한다.
6. 막힌 사유: 정리도 질문하기 기록도 없는 인터뷰에서는 `정리 보고서 DOCX` 버튼이 막히고 "보고서에 넣을 내용이 없어요…"와 `정리로 이동` 링크가 보인다(`다른 형식`에서 내용 **정리**를 고르면 "아직 정리가 없어요…"). 문장 시간이 없는 전사문에서는 `자막 SRT` 가 막히고 ‘문장 시간이 없어 자막을 만들 수 없어요…’가 보인다.
7. 데모: 데모 받아쓰기로 만든 파일은 파일 이름에 `_데모`, 문서 첫머리에 데모 안내, '내보낸 파일'에 ‘데모’ 칩이 붙는다.

자동 검증:

```bash
npx vitest run tests/unit/exports-formatters.test.ts tests/unit/exports-service.test.ts tests/unit/exports-api.test.ts
npx next build && E2E_PORT=3440 E2E_MOCK_PORT=3441 npx playwright test tests/e2e/f06-archive.spec.ts --trace off
```

E2E 는 실제 브라우저 다운로드를 받아 내용(BOM·시간·문장), 파일 이름(한글), 새로고침 뒤 다시 열기 내용 일치, DOCX 압축 해제 후 `word/document.xml` 의 한국어 요약·핵심 발언·질문하기 기록, SRT 시간 줄 형식, 삭제, 데모 표시, 막힌 버튼의 사유, `다른 형식`이 처음에 접혀 있는지, 390px 너비 레이아웃(가로 넘침 0·터치 높이 36px 이상)을 확인한다. DOCX 레이아웃은 LibreOffice 로 PDF 변환해 눈으로도 확인했다.

## 알려진 제한

- 내보낸 파일은 **만든 시점의 스냅샷**이다. 전사문·정리를 고친 뒤에는 자동으로 바뀌지 않으므로(목록에 ‘전사문 바뀜’ 표시) 다시 만들어야 한다. 용량 제한·자동 정리는 없고 삭제는 수동이다(간단 보관).
- DOCX 는 앱 안 미리보기를 지원하지 않는다(내려받아 워드·한글·Google 문서에서 연다). HWP·PDF 는 만들지 않는다(한글에서 DOCX 를 열 수 있다).
- 미리보기는 2MB 까지 보여 준다(넘으면 앞부분 + 안내).
- 자막은 글자 수 기준 줄 나눔을 하지 않는다 — 긴 문장은 한 자막에 그대로 들어가고 플레이어가 줄을 바꾼다.
- 파일 속 근거 시간은 `[00:04]` 텍스트 표기이며 앱으로 돌아가는 링크는 넣지 않았다(내려받은 파일에서는 상대 링크를 쓸 수 없다).
- 정리·질문하기 데이터는 S12-F04/F05 가 쓰는 표를 직접 읽는다. 필드가 일부 빠져 있어도 정리해서 내보내지만, 그 기능이 스키마 밖의 필드를 쓰면 파일에는 나오지 않는다.
- (테스트 환경) Linux 의 headless Chromium 은 브라우저 프로세스 로캘이 UTF-8 이 아니면 한글 다운로드 파일명을 `download` 로 저장한다. 서버 헤더(RFC 5987)는 정상이며, E2E 파일에서 테스트 브라우저를 `LANG=C.UTF-8` 로 띄워 해결했다.
