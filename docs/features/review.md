# ⑥ 검수·내보내기 — 단계마다 승인한 결과만 내보내기

> 기준: **각 단계에서 승인한 결과만 내보낼 수 있습니다. 게시는 담당자가 직접 합니다.**
> 화면: 인터뷰 › **내보내기** 탭(`?tab=archive`) 맨 위 **검수·내보내기**. 아래의 기존 구역(바로 내려받기 · 촬영본 편집(무음 빼기를 넓힌 구역) · 내보낸 파일 · 비주얼) 순서는 그대로입니다.

AI 결과는 모두 초안이고, 담당자가 단계마다 승인한 것만 파일로 나갑니다. 단계마다 '승인한 결과물'을 **등록부**에 한 항목으로 등록하면 이 목록·저장·복사·전체 묶음(zip)·메일 보내기에 같이 나옵니다. 여러 채널에 자동으로 올리는 기능은 없습니다.

```
 내보내기 탭
 ┌ 검수·내보내기 ───────────────────────────────────────────────┐
 │ 각 단계에서 승인한 결과만 내보낼 수 있습니다. 게시는 담당자가 직접 합니다. │
 │ 정리                                                          │
 │   요약            Markdown  승인됨   2026.12.23 14:05 승인   [복사][저장] │
 │   핵심 발언       Markdown  승인 전  정리 탭에서 승인하기     (막힘)       │
 │   질문지 (다음 질문) Markdown 승인 전                         (막힘)       │
 │ 편집                                                          │
 │   컷 리스트       CSV       승인 전  촬영본 편집에서 승인하기  (막힘)      │
 │   숏폼 후보 · 텍스트 원고 3종  Markdown  아직 없음                         │
 │ 자막                                                          │
 │   자막 (원본 타임코드)   SRT  함께 담기  녹음 기준            [복사][저장] │
 │   자막 (컷 반영 타임코드) SRT  함께 담기  무음 빼기 설정 기준  [복사][저장] │
 │ 전체 묶음  ZIP  승인한 결과 1개 + 자막 2개 · 인터뷰_전체묶음_YYMMDD.zip      │
 │                                         [zip 저장] [메일로 보내기]          │
 └───────────────────────────────────────────────────────────────┘
   바로 내려받기 · 촬영본 편집 · 내보낸 파일(저장한 파일이 여기에도 남음) · 비주얼
```

| 부분 | 하는 일 | 일상 비유 |
| --- | --- | --- |
| 등록부(registry) | 단계별 결과물 목록과 '승인됐는지 읽는 법'·'파일 만드는 법'을 모아 둔 곳 | 결재 서류함의 칸 |
| 승인(approval) | 그 단계 화면에서 담당자가 켠 확인 표시. 정리는 구역별 '검토 완료' | 결재 도장 |
| 함께 담기(include) | 승인 대상이 아니라 있으면 묶음에 같이 넣는 파일(자막) | 서류에 붙이는 첨부 |
| 전체 묶음(zip) | 승인한 결과 + 자막 2종을 압축 파일 하나로 | 결재 끝난 서류를 봉투 하나에 |

## 화면

| 영역 | 내용 |
| --- | --- |
| 안내 | '각 단계에서 승인한 결과만 내보낼 수 있습니다. 게시는 담당자가 직접 합니다.' |
| 줄 | 형식 아이콘 · 이름 · 형식 칩(`Markdown`·`SRT` …) · 상태 칩(`승인됨` 성공 / `승인 전` 중립 점 / `함께 담기` / `아직 없음`) · 승인 시각이나 기준 설명 · `복사`(텍스트 형식만) · `저장`. 휴대폰 너비에서는 버튼이 아이콘만 보인다(터치 36px) |
| 막힌 줄 | `복사`·`저장`이 꺼지고 아래에 사유(예: '정리 탭에서 이 구역의 '검토 완료'를 켜면 내보낼 수 있어요.')와 승인하는 곳 링크(예: `정리 탭에서 승인하기`, `촬영본 편집에서 승인하기`, `촬영본 편집에서 만들기`). 버튼은 `aria-describedby` 로 사유를 가리킨다 |
| 저장 | 파일을 만들어 내려받고 '내보낸 파일' 목록에도 남긴다(범위 `review`, 제목 `검수 · 이름`) |
| 복사 | 파일 내용을 클립보드로('‘요약’ 내용을 복사했어요.') |
| 전체 묶음 | '승인한 결과 N개 + 자막 M개 · 파일 이름'. 승인한 결과가 하나도 없으면 `zip 저장`·`메일로 보내기`가 꺼지고 '승인한 결과가 아직 없어요. 단계마다 승인하면 묶어서 받을 수 있어요.' |
| zip 저장 | `인터뷰이름_전체묶음_YYMMDD.zip` 을 만들어 내려받고 '내보낸 파일'에 남긴다 |
| 메일로 보내기 | 같은 묶음(승인 상태가 그대로면 다시 만들지 않음)을 첨부해 기존 메일 보내기 대화상자를 연다. 합계 20MB 를 넘으면 링크로 보낸다 — [결과 전달](delivery.md) |
| 비주얼 만들기 | `visuals: true` 인 항목이 승인되면 줄에 `비주얼 만들기` 링크(`?tab=archive#visuals`). 지금은 핵심 발언 · 촬영 대본·기사 초안 · 숏폼 후보 · 텍스트 원고 |

버튼 색: 이 구역의 버튼은 모두 outline·ghost 다. 채운 보라 버튼은 탭에 하나(촬영본 편집의 `무음 빼고 만들기` — 줄 삭제가 들어가면 같은 버튼이 `컷 반영해 만들기`)만 둔다(DESIGN.md The One Violet Rule).

## 등록된 항목

| 순서 | id | 이름 | 형식 | 묶음 이름 | 종류 | 승인 근거 | 파일 이름 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | `research.report` | 리서치 리포트 | md | 준비 | 승인 | 준비 탭 '출처와 대조했고 리포트를 승인합니다'(`research.report_approved_at`, `getResearchApproval`). 리포트 내용이 없으면 '아직 없음' | `인터뷰_사전리서치_리서치리포트.md` (리포트 + 출처) |
| 200 | `script.draft` | 촬영 대본·기사 초안 | md | 준비 | 승인 · 비주얼 | 정리 탭 '원고·전달'의 승인 체크(`scripts.approved_at`). 승인하는 곳 `#script-approval`. 원고를 고치면 승인이 풀린다 — [원고·전달](script.md) | `인터뷰_검수_원고.md` (두 원고) |
| 300 | `questionnaire` | 질문지 (채택한 질문) | md | 준비 | 승인 | 준비 탭 '질문지를 검토했고 승인합니다'(`research.questions_approved_at`). 상태 옆 '채택 N/M'. 질문이 없으면 '아직 없음' | `인터뷰_사전리서치_질문지.md` (채택한 질문 + 출처) |
| 400 | `preInterview.notes` | 사전 인터뷰 노트 | md | 준비 | 승인 · 비주얼 | 녹음 탭 사전 인터뷰의 '전사와 인용을 확인했고 노트를 승인합니다'(`pre_interview_notes.approved_at`). 노트를 고치면 풀림 — [사전 인터뷰](pre-interview.md) | `인터뷰_사전인터뷰노트.md` |
| 500 | `drafts.summary` | 요약 | md | 정리 | 승인 | 정리 탭 요약의 '검토 완료'(`ai_drafts.review.summary.reviewed`) | `인터뷰_정리_요약.md` |
| 510 | `drafts.keyQuotes` | 핵심 발언 | md | 정리 | 승인 · 비주얼 | 핵심 발언의 '검토 완료' | `인터뷰_정리_핵심발언.md` |
| 520 | `drafts.questionnaire` | 다음 질문 | md | 정리 | 승인 | 다음 질문의 '검토 완료'. 질문지 자리(`questionnaire`)는 사전 리서치의 채택한 질문이 쓰고, 정리의 다음 질문은 이 id 로 옮겼다 | `인터뷰_정리_다음질문.md` |
| 600 | `edit.cutList` | 컷 리스트 | csv | 편집 | 승인 | 촬영본 편집의 '컷 구간을 확인했고 승인합니다'(`media_edits.cut_approved_at`). 기준 녹음: 삭제 표시를 한 가장 최근 편집, 그 녹음에 '줄 삭제만·둘 다'로 만든 결과물이 있으면 그 녹음. 그 결과물의 방식·설정으로, 없으면 '줄 삭제만'으로 createCut 과 같이 다시 계산(`planCutFor`). 상태 옆 '무음 + 줄 삭제 2줄 기준 (최소 무음 0.8초 · 여백 0.2초) · 녹음' | `인터뷰_컷반영_녹음.csv` (촬영본 편집의 컷 리스트와 같은 바이트) |
| 700 | `edit.shortform` | 숏폼 후보 | md | 편집 | 승인 · 비주얼 | '숏폼 후보를 확인했습니다'(`highlights_approved_at`). 후보가 있는 가장 최근 편집 | `인터뷰_숏폼후보_녹음.md` |
| 800 | `edit.texts` | 텍스트 원고 3종 | md | 편집 | 승인 · 비주얼 | '원고의 사실과 표현을 확인했고 승인합니다'(`scripts_approved_at`). 원고가 있는 가장 최근 편집. 한 파일에 블로그·뉴스레터·스레드 차례로(원고마다 확인 시각 · '확인 필요') | `인터뷰_텍스트원고_녹음.md` |
| 900 | `subtitles.original` | 자막 (원본 타임코드) | srt | 자막 | 함께 담기 | 시간이 있는 전사문이 있으면 | `인터뷰_전사문_녹음.srt` ('자막 SRT'와 같은 바이트) |
| 910 | `subtitles.cut` | 자막 (컷 반영 타임코드) | srt | 자막 | 함께 담기 | 컷 결과물(무음 빼기·촬영본 편집)을 한 번 이상 만들었을 때. 마지막 컷 결과물의 방식(무음만·줄 삭제만·둘 다)과 설정으로 createCut 과 같이 다시 계산(`planCutFor`, 저장해 둔 무음 분석을 다시 쓰고 ffmpeg 로 자르지 않음). 숏폼 파일은 기준이 아니다. 줄 삭제가 들어간 결과물인데 그 뒤 삭제 표시를 바꿔 컷 승인이 풀렸으면 '아직 없음'과 까닭. 상태 옆 '무음 빼기 설정 기준 (최소 무음 0.8초 · 여백 0.2초)' 또는 '무음 + 줄 삭제 2줄 기준 (…)' | `인터뷰_무음뺌_녹음.srt` · `인터뷰_컷반영_녹음.srt` (그 결과물의 자막과 같은 바이트) |

- 자막의 기준 녹음: 마지막으로 컷 결과물을 만든 녹음, 없으면 시간이 있는 첫 전사문의 녹음(녹음 순서). 녹음이 여럿이면 자막은 그 녹음 하나만 담는다.
- 데모 결과면 파일 이름 끝과 내용에 '데모'가 붙는다(기존 내보내기와 같음).
- 촬영본 편집 항목은 녹음이 여럿이면 녹음 하나(위 기준)만 담는다. 컷 리스트(csv)는 복사하지 않고 저장·묶음으로만 내보낸다(`COPYABLE_FORMATS` 에 csv 를 넣지 않음).

### 다른 단계 항목을 붙일 자리 (순서표)

아래는 기획 문서의 순서다. 해당 단계가 생기면 그 단계의 승인 저장소를 만든 쪽이 아래 방법으로 한 항목을 등록한다. 100 · 300 은 사전 리서치가 등록했다(`src/lib/review/items/research.ts`). 600~800 은 촬영본 편집이 등록했다(`src/lib/review/items/edit.ts`).

| 순서 | 권장 id | 이름 | 형식 | 묶음 이름 |
| --- | --- | --- | --- | --- |
| 100 | `research.report` | 리서치 리포트 (등록함) | md | 준비 |
| 200 | `script.draft` | 촬영 대본·기사 초안 (등록함) | md | 준비 |
| 300 | `questionnaire` | 질문지 (채택한 질문) (등록함 — 정리의 '다음 질문'은 `drafts.questionnaire`) | md | 준비 |
| 400 | `preInterview.notes` | 사전 인터뷰 노트 | md | 준비 |
| 600 | `edit.cutList` | 컷 리스트 | csv (등록함 · `SCOPE_FORMATS.review` 에 csv 추가) | 편집 |
| 700 | `edit.shortform` | 숏폼 후보 (등록함) | md | 편집 |
| 800 | `edit.texts` | 텍스트 원고 3종 (등록함) | md | 편집 |

## 항목을 등록하는 방법

1. 항목 파일을 만든다(예: `src/lib/review/items/research.ts`). `getApproval` 은 그 단계의 승인 저장소를 읽고, `render` 는 파일을 만든다. 승인 확인은 등록부가 먼저 하므로 `render` 는 만들기만 한다.
2. `src/lib/review/index.ts` 에 `registerReviewItem(…)` 한 줄을 덧붙인다.
3. 이 문서의 '등록된 항목' 표에 한 줄을 더한다.

아래는 형태를 보여 주는 예시다(`loadResearchReport` 는 예시 이름). 실제 구현은 `src/lib/review/items/research.ts`(`getResearchApproval` · `buildResearchDocument(ctx, part)`)에 있다.

```ts
// src/lib/review/items/research.ts
import "server-only";
import { EXPORT_FORMAT_INFO } from "@/lib/exports/catalog";
import { buildExportFileName } from "@/lib/exports/filename";
import { requireProject } from "@/lib/projects/repo";
import type { ReviewItem } from "../registry";
import { loadResearchReport } from "@/lib/research/repo"; // 그 단계의 저장소 (예시)

export const researchReportItem: ReviewItem = {
  id: "research.report",
  label: "리서치 리포트",
  format: "md",
  group: "준비",
  order: 100,
  // kind: "approval" 이 기본. 승인 대상이 아니면 kind: "include"
  place: { tab: "files", label: "준비 탭에서 승인하기" }, // '승인 전'일 때 가는 곳 (?tab=), 같은 탭 안이면 anchor: "요소-id"
  // visuals: true,  // 승인되면 '비주얼 만들기' 링크
  getApproval: (projectId) => {
    const report = loadResearchReport(projectId);
    if (!report) return null; // 아직 없음 → 줄은 '아직 없음', 저장·묶음에서 빠짐
    return {
      approved: report.approved,
      approvedAt: report.approvedAt,
      reason: report.approved ? undefined : "준비 탭에서 리포트를 승인하면 내보낼 수 있어요.",
      note: report.isDemo ? "데모 결과" : undefined,
    };
  },
  render: (projectId) => {
    const project = requireProject(projectId);
    const report = loadResearchReport(projectId)!;
    return {
      // 파일 이름은 기존 규칙(인터뷰이름_범위_…, NFC)을 따른다 — buildExportFileName 의 note 로 이름을 붙이거나 같은 꼴로 직접 만든다
      fileName: buildExportFileName({ projectTitle: project.title, scope: "review", format: "md", note: "리서치리포트", demo: report.isDemo }),
      mime: EXPORT_FORMAT_INFO.md.mimeType,
      body: report.markdown,
      demo: report.isDemo,
    };
  },
};

// src/lib/review/index.ts 에 한 줄
registerReviewItem(researchReportItem);
```

`scope: "review"` 로 이름을 만들면 `인터뷰_검수_리서치리포트.md` 가 된다. 범위 조각이 필요 없으면 `sanitizeFileNamePart`(`src/lib/exports/filename.ts`)로 `${제목}_${이름}.${확장자}` 를 직접 만든다.

규칙

- id 는 영문 소문자로 시작하고 영문·숫자·점·하이픈(64자 이내). 같은 id 로 다시 등록하면 앞의 정의를 바꾼다.
- `getApproval` 이 던지면 그 항목만 '아직 없음'과 사유로 보이고 목록은 계속 나온다.
- 새 형식(예: csv)이 필요하면 먼저 `ExportFormat`(`src/lib/types.ts`)과 `EXPORT_FORMAT_INFO`·`SCOPE_FORMATS.review`(`src/lib/exports/catalog.ts`)에 더한다. 텍스트 형식이면 `COPYABLE_FORMATS`(`src/lib/review/catalog.ts`)에도 더해야 `복사`가 보인다.
- 전체 묶음에서 '함께 담기' 항목이 `AppError` 로 실패하면 빼고 알리고('…은(는) 만들지 못해 묶음에서 뺐어요.'), 승인한 항목이 실패하면 묶음 전체를 실패로 돌린다.

## 비주얼로 이어지는 데이터

`listApprovedQuotesForVisuals(projectId)`(`src/lib/review/visuals.ts`) — 정리 탭에서 핵심 발언이 승인됐을 때만 핵심 발언 목록(id · 문구 · 화자 · 맥락 · 근거 구간 · 승인 시각 · 데모 여부)을 돌려준다. 비주얼(`src/lib/higgsfield`·`src/components/visuals`)이 카드를 만들 때 읽는다. 이 모듈은 Higgsfield 를 부르지 않는다. 줄의 `비주얼 만들기` 링크는 `?tab=archive#visuals` 로 가며, 비주얼 구역에 `id="visuals"` 가 있으면 그 자리로 옮겨 간다.

촬영본 편집의 숏폼 후보·블로그 원고 제목은 `listEditForVisuals(projectId)`(`src/lib/media/edit/service.ts`, 후보·원고마다 `approved`·`isDemo`)로 읽는다 — [촬영본 편집 AI](footage-edit.md).

## API

| 메서드 · 경로 | 본문 | 응답 |
| --- | --- | --- |
| `GET /api/projects/:id/review` | — | `{ notice, items: ReviewItemDTO[], bundle: { ready, reason, approvedCount, includedCount, fileName } }` |
| `POST /api/projects/:id/review/export` | `{ itemId, mode?: "save" \| "copy" }` | save(기본): 201 `{ export }` · copy: 200 `{ itemId, fileName, text }` |
| `POST /api/projects/:id/review/zip` | — | 201 `{ export, itemIds, skipped }` |

승인 확인은 서버가 한다. 화면이 버튼을 꺼도 API 로 부르면 다시 막는다.

| 오류 코드 | 상태 | 뜻 |
| --- | --- | --- |
| `NOT_APPROVED` | 409 | 승인 전 항목 — '‘요약’ 항목은 아직 승인 전이에요. (사유)' |
| `REVIEW_ITEM_EMPTY` | 409 | 아직 없음(그 단계 데이터가 없음) |
| `NOTHING_APPROVED` | 409 | 전체 묶음: 승인한 결과가 하나도 없음 |
| `REVIEW_ITEM_NOT_FOUND` | 404 | 등록되지 않은 id |
| `NOT_COPYABLE` | 400 | 텍스트가 아닌 형식의 복사 |

저장한 파일은 기존 내보내기 경로(`DATA_DIR/exports/<인터뷰>/<id>.<확장자>` + `exports` 행, 범위 `review`)를 쓴다. 표·열을 더하지 않았으므로 마이그레이션이 없다. 옵션에 `reviewItem`(항목 id)·`kind`·`approvedAt`, 전체 묶음은 `reviewItems`·`files`·`skipped` 를 남긴다.

## 코드

| 파일 | 내용 |
| --- | --- |
| `src/lib/review/catalog.ts` | 화면·서버 공용 형태(ReviewItemDTO 등)·안내 문구·상태 이름 |
| `src/lib/review/registry.ts` | 등록부: `ReviewItem`·`registerReviewItem`·`listReviewItems`·상태 계산 |
| `src/lib/review/items/research.ts` · `items/script.ts` · `items/pre-interview.ts` · `items/drafts.ts` · `items/subtitles.ts` | 기본 항목 9개(준비 4 · 정리 3 · 자막 2) |
| `src/lib/review/items/edit.ts` · `items/cut-basis.ts` | 촬영본 편집 항목 3개 · 컷 결과물 기준(방식·설정 읽기, 다시 계산 재료) — 컷 반영 자막도 이것을 쓴다 |
| `src/lib/review/index.ts` | 기본 항목 등록(다른 단계는 여기에 한 줄씩) |
| `src/lib/review/service.ts` | 목록·저장·복사·전체 묶음, 승인 확인 |
| `src/lib/review/visuals.ts` | 비주얼로 이어지는 데이터(승인한 핵심 발언) |
| `src/lib/exports/document.ts` `buildDraftSectionDocument` | 정리의 한 구역만 담은 문서 |
| `src/lib/share/zip.ts` | 묶어 받기와 같은 ZIP(이름 NFC · 0x800 · 같은 이름 ` (2)`). 메모리의 내용(`data`)도 담는다 |
| `src/components/review/*` | 화면 |
| `src/app/api/projects/[projectId]/review/**` | API |

## 시험

| 시험 | 확인하는 것 |
| --- | --- |
| `tests/unit/research-review.test.ts` | 리서치 없음 → '아직 없음', 승인 전 '승인 전'·사유·준비 탭 링크·409, 승인 후 리포트·채택한 질문만 담은 .md(출처 포함, 데모 표시), 고치면 승인 해제 → 다시 409, 전체 묶음에 승인한 리서치 항목만 |
| `tests/unit/review-export.test.ts` | 등록부 순서·바꾸기·잘못된 id·상태 읽기 실패, 승인 전 저장·복사·묶음 409(파일 안 만듦), 승인 후 구역 하나만 담은 .md·복사·원본 자막, 컷 반영 자막 시간 이동(ffmpeg 없이), 전체 묶음 내용·이름(NFC·0x800·`_전체묶음_YYMMDD.zip`), 함께 담기 실패 건너뛰기, 비주얼 데이터 |
| `tests/unit/edit-cut.test.ts` (검수·내보내기 항목) | 실제 ffmpeg: '둘 다'로 만든 뒤 컷 리스트 승인됨·CSV 와 컷 반영 자막이 만든 파일과 같은 바이트, 삭제 표시를 바꾸면 컷 리스트 409 · 컷 반영 자막 '아직 없음', 무음만 만든 경우의 기준, 숏폼 후보·텍스트 원고 승인 전/후 .md(확인 시각·확인 필요·데모) |
| `tests/e2e/review.spec.ts` | 정리 탭에서 요약 '검토 완료' → 검수 목록 '승인됨' → 저장(내려받기·내보낸 파일)·복사 → 승인 전 항목 저장 막힘(화면·API 409) → 전체 묶음 zip 내용(요약 + 자막 2종, 자막은 기존 파일과 같은 바이트) → 메일 보내기(시험용 SMTP, 첨부 바이트 일치) → 390px 넘침 0 · 버튼 36px 이상 |

```bash
npx vitest run tests/unit/review-export.test.ts
npm run build && E2E_PORT=3460 E2E_MOCK_PORT=3461 E2E_SMTP_PORT=3462 E2E_CAPTURE_DIR=scratch/review npx playwright test tests/e2e/review.spec.ts
```
