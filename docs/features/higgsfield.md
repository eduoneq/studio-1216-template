# Higgsfield 비주얼 (커버 · 핵심 발언 카드 · 숏폼 표지 · 기사 대표 이미지 · 모션 클립 · 세로 숏폼)

> 위치: 인터뷰 작업공간 › **내보내기** 탭 맨 아래 **비주얼** 섹션(`id="visuals"`). 예전 주소 `?tab=visuals` 나 검수 화면의 '비주얼 만들기' 링크(`?tab=archive#visuals`)로 들어오면 이 섹션을 펼친 채 그 자리까지 스크롤 · 기능 키 `higgsfield`
> 성격: MVP+ 범위 밖의 **선택 기능**. 후속 단계 '다매체 발행'에 쓸 이미지·영상을 미리 만들어 두는 준비 기능이다.

## 1. 무엇을 만들었나

| 기능 | 내용 |
| --- | --- |
| 커버 이미지 | 인터뷰 정보와 정리(주제·한 줄 요약)로 **영어 프롬프트를 추천**하고, 16:9 커버를 만든다(`커버 생성`). 완성되면 생성 기록의 **커버로 지정** 하나로 인터뷰 목록 카드와 홈 '최근 인터뷰'의 이미지가 바뀐다(지정된 것은 `현재 커버`). |
| 핵심 발언 카드 | `카드 크기`로 **4:5 게시물**(PNG 1080×1350, 종류 `quote_card`)과 **9:16 스토리**(PNG 1080×1920, 종류 `quote_card_story`)를 고른다. 발언은 세 출처 — **정리 핵심 발언**(검수의 '검토 완료'), **사전 인터뷰 노트**(승인한 노트만), **원고 기사 초안 인용**(원문 대조를 통과한 직접 인용, 승인 전에도 보임) — 의 묶음에서 고른다(§11). 묶음 이름은 출처 이름 + 승인 상태(예: `원고 기사 초안 인용 · 승인 완료`)이고, **승인한 묶음이 먼저** 오며 처음 고르는 발언도 승인한 묶음의 첫 발언이다. 배경을 만들거나(`카드 배경 생성`) 흰 바탕·브랜드 사진 8장 중에서 고르고, 브라우저에서 로고의 따옴표 · 발언(Pretendard 600) · 화자 · 인터뷰 이름 · STUDIO 1216 워드마크를 얹은 카드를 PNG 로 저장한다(`PNG 저장`). 사진 배경에서는 글자 아래에 흰 반투명 면을 깔아 대비를 지킨다(그라데이션 없음). |
| 숏폼 표지 | **촬영본 편집 숏폼 후보**(묶음 이름 `촬영본 편집 숏폼 후보 · 승인 완료/승인 전`, 승인한 후보가 먼저, §11) 또는 **제목을 직접 적어** 9:16 배경을 만들고(`표지 배경 생성`, 종류 `shortform_cover`), 브라우저에서 **채널 이름(글자) · 숏폼 제목 · STUDIO 1216 워드마크**를 흰 반투명 면 위에 얹어 **PNG(1080×1920)** 로 저장한다(`PNG 저장`). 배경은 흰 바탕 · 생성한 배경(표지·세로 카드) · **채널 사진**(§4 채널 스타일) · 브랜드 사진 8장 중에서 고른다. 데모 출처면 표지 안에 `데모` 도장. |
| 기사 대표 이미지 | **원고 기사 초안의 제목·부제**(묶음 이름 `원고 기사 초안 · 승인 완료/승인 전`, §11) 또는 **제목·부제를 직접 적어** **16:9 와 1:1** 두 크기를 한 번에 만든다(`대표 이미지 생성 (2장)`, 종류 `article_hero`). 이미지에는 글자를 얹지 않는다. 두 크기 모두 인터뷰 커버로 지정할 수 있다. |
| 모션 클립 | 완성된 이미지(커버·카드 배경·숏폼 표지·세로 카드·기사 대표 이미지)를 이미지→영상 모델로 몇 초짜리 **소리 없는 영상**으로 만든다(`모션 클립 생성`). 세로(9:16) 원본을 고르면 '세로(9:16) 원본이에요'를 알린다 — 영상 모델에는 화면비 필드가 없어 따로 보내지 않는다(§11). 숏폼 표지의 `이 배경으로 모션 클립`으로 바로 넘어올 수 있다. |
| 세로 숏폼 (기본 변환) | 이 인터뷰의 **영상 녹음** 한 구간(숏폼 후보의 구간 또는 직접 정한 시작·끝, 1~90초)을 **1080×1920 MP4** 로 바꾼다(`세로 숏폼 만들기`, 종류 `shortform_vertical`). Higgsfield 공개 API 에 영상 세로 변환(reframe)이 없어(§11) **이 서버의 ffmpeg** 로 만든다 — 화면에 `기본 변환` 칩과 이유를 적는다. 맞추는 방식은 **가운데 자르기** 또는 **종이색(#F5F5F5) 여백** 둘뿐이다(흐림 배경 없음). 소리는 원본 그대로, 생성 비용 없음. |
| 생성 기록 | 대기·처리 중(진행 막대·단계 문구), 실패(사유 저장·`ErrorNotice`), 취소, 완료(미리보기)를 보여 준다. 종류로 거르기(전체·커버·카드 배경·숏폼·기사·모션), 출처 이름(`출처 원고 기사 초안 인용` 등, 출처가 있는 생성만)·출처 제목·채널(숏폼 표지·기사), 세로 숏폼은 프롬프트 대신 `기본 변환` 칩·구간·방식·원본 녹음 이름, 모델(세로 숏폼은 '이 서버에서 변환')·예상 비용·크기·길이, **커버로 지정(커버·4:5 카드 배경·기사 대표 이미지만) · 내려받기 · 다시 만들기 · 취소**, 비주얼 메뉴(⋯)의 '카드로 만들기 · 표지로 만들기 · 모션 클립으로 만들기 · 삭제'. 진행 중이면 2초마다 새로고침. |
| 브랜드 사진 | Higgsfield 로 만든 인터뷰 스튜디오 사물 사진 8장(`public/brand/covers`)을 **생성 비용 없이** 인터뷰 커버로 지정한다. 비주얼 본문 맨 아래에 있고, 같은 8장은 API 키가 없어도 인터뷰 머리 `정보` 시트의 '커버'에서 고를 수 있다. |

**구현 원칙 준수**: 키가 설정되면 실제 Higgsfield API 를 호출한다. 키가 없으면 비주얼 섹션에 '연결 필요' 한 줄(“커버·핵심 발언 카드는 연결 후 만들 수 있어요”)과 `설정 보기`만 보이고 생성 화면을 열지 않는다. (세로 숏폼 기본 변환은 Higgsfield 를 부르지 않으므로 **API 는 키 없이도 동작**한다 — 화면은 다른 생성기와 같은 본문 안에 있어 키가 있을 때 보인다.) 연결되어 있으면 섹션 머리의 `펼치기`/`접기`로 본문을 연다(처음엔 접힘). 작업 화면에는 환경 변수 이름을 쓰지 않는다. **비주얼 자체는 모형(데모) 결과를 만들지 않는다.** (서버도 키가 없으면 `409 HF_NOT_CONFIGURED` 로 거절한다.) 다만 핵심 발언 카드의 **문구**는 정리에서 오므로, 정리가 데모 AI 로 만들어졌거나 데모 받아쓰기를 근거로 만들어졌으면 발언 목록·카드 미리보기에 `데모` 칩을, **카드 안에 `데모` 도장**을 넣는다 — 저장한 PNG 에도 그대로 남는다(아래 '데모 발언 카드').

## 2. 동작 방식

```mermaid
sequenceDiagram
  participant UI as 내보내기 탭 비주얼
  participant API as /api/projects/:id/visuals
  participant W as 작업 실행기 (jobs.type=visual)
  participant HF as Higgsfield API
  participant CDN as Higgsfield 결과 CDN
  UI->>API: POST {kind, model, prompt, aspectRatio …}
  API->>API: 검증(모델·화면비·프롬프트·핵심 발언·원본 이미지) → visuals 행(queued) + 작업(최대 3회)
  W->>HF: (모션) POST /files/generate-upload-url → PUT 원본 이미지(인증 없음)
  W->>HF: POST /estimate/<endpoint> (예상 비용, 참고용)
  W->>HF: POST /<endpoint> + Idempotency-Key
  HF-->>W: {request_id}
  loop 2초 → 10초 백오프 + 지터
    W->>HF: GET /requests/{id}/status
  end
  W->>CDN: 결과 내려받기 (https · 최대 200MB · 바이트로 형식 확인)
  W->>W: visuals/<projectId>/<visualId>.<ext> 저장 → ffprobe(크기·길이) → completed
  UI->>API: 2초마다 목록 새로고침 → /api/visuals/<id>/file 로 미리보기
```

- **중복 과금 방지**: 제출 시 `Idempotency-Key` 로 작업의 `idempotencyKey` 를 쓴다. 재시도(예: 429 대기열 가득 참)는 저장해 둔 **같은 본문**을 같은 키로 다시 보내므로 Higgsfield 가 같은 요청으로 처리한다.
- **재시작 후 재개**: 접수되면 `request_id` 를 `visuals.request_id` 와 `jobs.external_id` 에 저장한다. 서버가 재시작되면 작업이 다시 대기열에 들어가고, 저장된 `request_id` 로 **제출 없이 폴링을 이어 간다**.
- **결과 보관**: Higgsfield 결과는 약 7일 뒤 삭제되므로 완료 즉시 이 서버(`DATA_DIR/visuals/…`)로 내려받는다. 화면·내려받기·인터뷰 커버(`/api/visuals/<id>/file`, HTTP Range 지원)는 모두 이 사본을 쓴다.
- **안전한 내려받기**: 결과·업로드 URL 에는 인증 헤더를 보내지 않는다. https 만 허용(로컬 목처럼 API 와 같은 호스트의 http 는 허용), 200MB 제한, Content-Type 이 이미지·영상(또는 octet-stream)이어야 하고 **파일 시그니처(PNG/JPEG/WEBP/GIF/AVIF/HEIC/MP4/MOV/WEBM)로 실제 형식을 확인**한다. API 호출은 리디렉션을 따르지 않는다(키 유출 방지).
- **취소**: 생성 기록의 '취소' → 작업 취소(AbortSignal 로 폴링·다운로드 중단). Higgsfield 쪽 요청도 대기 중이면 `POST /requests/{id}/cancel` 로 취소한다(처리 중이면 Higgsfield 가 거절). 취소 요청에는 취소된 작업의 신호를 넘기지 않고 따로 10초 제한을 둔다.
- **삭제**: 진행 중이면 먼저 취소 → 파일·행 삭제 → 인터뷰 커버였다면 `coverVisualId` 를 해제해 기본 커버로 돌아간다. **비주얼 삭제·인터뷰 삭제로 비주얼·작업 행이 먼저 지워져도** Higgsfield 요청은 취소한다 — `request_id` 를 비주얼 행 → 작업 행 → 작업 실행기가 들고 있는 작업 사본(`ctx.setExternalId` 가 메모리에도 기록) 순으로 찾아 대기 중이면 취소(과금 없음)하고 폴링을 멈춘다. 이렇게 지운 요청은 `MAX_ACTIVE_PER_PROJECT` 에서 빠지므로, 취소하지 않으면 고아 요청이 쌓여 과금될 수 있었다.
- **제한 시간 — 생성 중인 요청은 버리지 않는다**: 한 번의 확인 구간(작업 시도 1회)은 이미지 5분·영상 15분이다. 구간이 끝났는데 결과가 없으면
  - 아직 **대기열**(queued)이면 취소를 시도하고, 받아들여지면 `HF_TIMEOUT`(“…요청을 취소했어요(과금되지 않음)”)으로 끝낸다.
  - **생성 중**(in_progress)이면(또는 취소가 거절되면) 실패로 끝내지 않는다: `HF_STILL_PROCESSING`(재시도 가능, 이미지 30초·영상 60초 뒤)으로 대기열에 돌아가 **다시 제출하지 않고 같은 `request_id` 로 이어서 확인**한다. 이 재확인은 시도 횟수를 쓰지 않는다(작업의 최대 시도 횟수를 하나 늘린다 — 대기열 가득 참·일시적 오류의 재시도 몫은 그대로).
  - 접수(`params.submittedAt`)부터 **이미지 30분·영상 60분**이 지나도 끝나지 않으면 확인을 멈추고 `HF_TIMEOUT` 으로 실패를 남긴다 — 메시지에 `request_id` 와 “Higgsfield에서 계속 처리되어 과금될 수 있어요”를 적는다. 서버가 오래 멈췄다 재개되면 최소 20초는 확인한다(그사이 끝났을 수 있다).
- **표시 상태 정합성**: 재시도 대기·재시작 후 재개 대기는 작업 상태(대기 중 + 단계 문구)로 보여 주고, 작업이 끝났는데 행이 진행 중으로 남은 비정상 상태는 실패로 보여 무한 대기를 막는다.
- 활동 기록(`logEvent`): 요청·완료·실패·취소·삭제.

### 오류 → 사유 (모두 `visuals.error_code / error_message` 에 저장, 기술 상세는 작업에 저장)

| Higgsfield | 코드 | 재시도 | 화면 메시지(요지) |
| --- | --- | --- | --- |
| 키 없음 | `HF_NOT_CONFIGURED` (409) | – | Higgsfield 연결이 필요해요 — 설정 화면에서 연결 방법 확인 |
| 401 | `HF_AUTH` | 아니오 | Higgsfield 인증에 실패했어요 — 설정 화면에서 연결 정보 확인 |
| 402 · 403(잔액 문구) | `HF_BALANCE` | 아니오 | 크레딧(잔액)이 부족해요 |
| 403 + `Cache-Control: no-store` 또는 키 문구(disabled·expired·revoked …) | `HF_KEY_DISABLED` | 아니오 | **연결 키가 비활성화되었거나 만료** — Higgsfield 에서 키 상태 확인·새 키로 교체 (충전 안내를 하지 않는다) |
| 404 (모델) | `HF_MODEL_UNAVAILABLE` | 아니오 | 이 계정에서는 쓸 수 없는 모델 |
| 400/422 | `HF_VALIDATION` | 아니오 | 요청 값을 받지 않았어요 (detail 목록을 상세에). detail 이 `Hf-Expires-After` 를 가리키면 결과 보존 기간 설정이 허용 범위를 벗어났다고 안내하고, 설정 이름(`HIGGSFIELD_EXPIRES_AFTER_SEC`)은 기술 상세에 둔다 |
| 423 | `HF_MODEL_BLOCKED` | 예 | 모델이 잠시 막혀 있어요 — 자동 재시도 |
| 429 | `HF_QUEUE_FULL` | 예 (`retry_after_seconds` 또는 `Retry-After`) | 대기열이 가득 찼어요 — 같은 요청으로 재시도 |
| 5xx·네트워크 | `HF_UNAVAILABLE` | 예 | 일시적 문제 |
| status `nsfw` | `HF_NSFW` | 아니오 | **콘텐츠 정책에 걸려 만들지 못했어요(과금되지 않음)** |
| status `failed` | `HF_FAILED` | 아니오 | 만들지 못했어요(과금되지 않음) |
| 확인 구간(이미지 5분·영상 15분) 끝 — 생성 중 | `HF_STILL_PROCESSING` | 예 (30초·60초 뒤, 시도 횟수 안 씀) | 아직 생성 중 — 다시 제출하지 않고 같은 요청 결과를 계속 확인 |
| 확인 구간 끝 — 대기 중 → 취소됨 | `HF_TIMEOUT` | 아니오 | 대기열에서 오래 기다려 요청을 취소(과금되지 않음) |
| 접수 후 이미지 30분·영상 60분 초과 | `HF_TIMEOUT` | 아니오 | 결과 확인을 멈춤 — `request_id` 와 과금될 수 있음을 안내 |
| 결과 404/410 | `HF_OUTPUT_EXPIRED` | 아니오 | 보존 기간 경과 |
| 결과 형식·크기 | `HF_OUTPUT_INVALID` · `HF_OUTPUT_TOO_LARGE` | 아니오 | 올바른 이미지·영상이 아님 / 200MB 초과 |

오류 상세에는 HTTP 상태와 **`X-Correlation-ID`**, Higgsfield 의 detail 이 남는다(키 값은 절대 남기지 않는다).

### 세로 숏폼 기본 변환 (`src/lib/higgsfield/vertical.ts`, `visual-job.ts runVerticalJob`)

- 검증(`service.ts resolveVertical`): 같은 인터뷰의 **영상** 녹음(`kind=video`, 준비 완료), 시작 < 끝, 길이 1~90초(`VERTICAL_MIN_SEC`·`VERTICAL_MAX_SEC`), 시작이 녹음 길이 안, 끝은 녹음 길이로 줄이고 그 뒤에도 1초 이상. 오류 코드 `VISUAL_MEDIA_REQUIRED · VISUAL_MEDIA_NOT_FOUND · VISUAL_MEDIA_NOT_VIDEO · VISUAL_MEDIA_NOT_READY · VISUAL_RANGE_REQUIRED · VISUAL_RANGE_INVALID · VISUAL_RANGE_TOO_SHORT · VISUAL_RANGE_TOO_LONG`. 예상 비용 요청은 `400 VISUAL_NO_COST`.
- 행: `provider = "local"`, `model = local/ffmpeg-vertical-crop|pad`, `params.vertical = {mediaId, mediaName, startMs, endMs, frame, width:1080, height:1920}`, 작업 최대 2회.
- 처리: `localFile()`(Blob 이면 /tmp 로 받음) → `probeMedia`(영상 트랙 없으면 `VERTICAL_NO_VIDEO`) → ffmpeg `-ss <시작> -i <원본> -t <길이>`, 영상 필터
  - 가운데 자르기: `scale=1080:1920:force_original_aspect_ratio=increase:force_divisible_by=2,crop=1080:1920,setsar=1,format=yuv420p`
  - 종이색 여백: `scale=…:force_original_aspect_ratio=decrease…,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=0xF5F5F5,…` (색은 `BRAND_PALETTE.paper` 에서 계산)
  - libx264 veryfast CRF 21 · AAC 128k(오디오가 없으면 건너뜀) · `+faststart`, `-progress pipe:1` 로 진행률. `.part.mp4` 에 쓰고 끝나면 이름을 바꾼다.
- 제한 시간 200초(`VERTICAL_TIMEOUT_MS`, Vercel 함수 300초·작업 예산 240초 안). 넘으면 `VERTICAL_TIME_LIMIT`(재시도 안 함, “구간을 줄여 주세요”), ffmpeg 실패는 `VERTICAL_ENCODE_FAILED`.
- 결과는 `visuals/<projectId>/<visualId>.mp4`, ffprobe 로 1080×1920·길이를 확인해 저장한다.

### 데모 발언 카드 (구현 원칙: 모형 결과는 '데모' 표시)

핵심 발언 카드의 문구는 정리에서 오므로, 정리가 **데모**이면 카드도 데모로 표시한다. 판단 기준(`repo.ts getDraftForVisuals`): `ai_drafts.is_demo`(데모 AI) **또는** 근거 전사문 중 데모가 있음 — 만들 때 기록한 `sources[].isDemo` 가 있으면 그 값을, 기록이 없는 이전 행은 근거 전사문의 현재 `transcripts.is_demo` 를 쓴다(내보낸 파일과 같은 기준).

- `GET …/visuals/suggest?kind=quote_card` 의 `quotes[].isDemo`
- 발언 목록: 발언마다 `데모` 칩 + 안내(실제 인터뷰 발언이 아닐 수 있고 PNG 에 '데모' 표시가 들어간다)
- 카드 미리보기 머리에 `데모` 칩, **카드 안 오른쪽 위에 `데모` 도장**(`quote-card-demo-stamp`, 고정 데모 보라색) — html-to-image 가 카드 노드를 그대로 그리므로 저장한 1080×1350 PNG 에도 남는다
- 배경 생성 시 `params.quote.isDemo` 로 남겨, 정리가 바뀐 뒤 저장해 둔 문구로 카드를 그려도·생성 기록에서도 `데모` 가 유지된다
- 9:16 세로 카드도 같은 도장을 쓴다. 숏폼 표지·기사 대표 이미지는 출처(`params.origin.isDemo`)가 데모면 미리보기·생성 기록에 `데모` 칩, 숏폼 표지 PNG 안에 `데모 데이터로 만든 표지` 도장

## 3. 모델 (`src/lib/higgsfield/models.ts`)

요청 본문은 모델별 **zod 스키마**로 마지막에 한 번 더 검증한다. 화면비가 정해진 종류(카드 4:5, 세로 카드·숏폼 표지 9:16)는 모델이 그 비율을 지원하지 않으면 가장 가까운 비율로 만들고(`aspect.ts nearestAspectRatio`, 예: 카드 4:5 → Qwen·Z-Image 7:9, Grok 3:4) 카드·표지에서 잘라 쓴다 — 요청 비율은 `params.aspectRatio`, 실제로 보낸 비율은 `params.modelAspectRatio`. 지금 등록부의 이미지 모델 4종은 모두 9:16 을 지원한다. 기사 대표 이미지는 16:9·1:1 만 받는다.

| endpoint id | 종류 | 보내는 값 |
| --- | --- | --- |
| `recraft/v4.1/text-to-image` (**기본 이미지**) | 이미지 | prompt, resolution `1k`, aspect_ratio(14종), output_format `png`, **colors = `BRAND_PALETTE`** 보라 [122,59,255]·잉크 [15,23,42]·종이 [245,245,245], background_color 종이 (§4 마지막 항목 참고) |
| `alibaba/qwen-image-3/text-to-image` | 이미지 | prompt, resolution 1k/2k, aspect_ratio, negative_prompt(기본: 글자·로고 금지), prompt_extend=false, enable_thinking=false |
| `z-image/turbo` | 이미지 | prompt(**800자 이하**), resolution, aspect_ratio |
| `xai/grok-imagine-image-2.0` | 이미지 | prompt, quality `medium`, resolution, aspect_ratio |
| `bytedance/seedance-2.0/image-to-video` (**기본 영상**) | 영상 | image_url, prompt, duration 4–15(정수, 기본 5), resolution 480p/720p/1080p/4k(기본 720p), generate_audio=false |
| `kling-video/v3.0/std/image-to-video` | 영상 | image_url, prompt(필수·2500자), duration 3–15, sound `off`, cfg_scale 0.5 |
| `minimax/hailuo-2.3/standard/image-to-video` | 영상 | image_url, prompt(필수), duration 6/10, prompt_optimizer=false |

`HIGGSFIELD_IMAGE_MODEL` / `HIGGSFIELD_VIDEO_MODEL` 에 등록부에 없는 endpoint id 를 지정하면 '사용자 지정 모델'로 공통 필드(prompt·aspect_ratio / image_url·prompt·duration)만 보낸다.

## 4. 프롬프트 추천 (`src/lib/higgsfield/prompts.ts`)

- 모델은 영어를 가장 잘 따르므로 **영어**로 만든다. 이미지 안에 글자가 생기지 않도록 한국어 원문(제목·발언)은 넣지 않고, 한국어 키워드(정리 주제·한 줄 요약·태그·제목·발언)를 **상징 오브젝트**로 바꾼다. 예: 해외·일본 → 보라 받침의 지구본, 채용·사람 → 인형 말 무리, 성장·매출 → 계단 블록, 공방 → 도자기와 공구 (16종 + 기본 '마이크와 인터뷰 노트').
- 브랜드 스타일 접미사(`prompts.ts` 의 `BRAND_STYLE`): `calm cinematic still life photograph, matte real materials, one violet accent in the exact color #7A3BFF, soft overcast daylight from the left, plain very light warm-grey studio background (#F5F5F5), gentle contact shadows, true colors, no glow, editorial, no text` + `no letters, no words, no numbers, no logos, no watermark`.
- 카드 배경은 **발언 문구 → 발언 맥락 → 인터뷰 정보** 순서로 주제를 찾고(인터뷰 전체 주제가 발언 자체의 주제를 덮지 않게), 위쪽 2/3 를 글자용 여백으로 비워 달라고 요청한다.
- 모션: `slow cinematic push-in, subtle object motion, seamless loop` + 구도·색 유지, 글자·새 오브젝트·흔들림 금지. 원본이 세로면 세로 구도를 지키라는 문장(`vertical`)을 더한다.
- 세로 카드: 9:16 배경, 위쪽 2/3 를 글자용 여백으로. 숏폼 표지: 9:16, 상징 오브젝트를 아래 1/3 에 두고 위쪽 절반을 제목용 여백으로(제목 → 이유 → 인터뷰 정보 순서로 주제). 기사 대표 이미지: 상징 오브젝트를 가운데 두고 사방에 여백을 남겨 16:9·1:1 어느 쪽으로 잘라도 자연스럽게, 글자를 얹지 않는다.
- **채널 스타일**(`src/lib/higgsfield/channel-style.ts`): 하고잡 = 일·창업 소품(작업 앞치마·나무 상자·카운터 벨), 북톡 = 책·책갈피, 우리집인테리어 = 집·가구 소품(원목 스툴·리넨·꽃병). 소품 중 **보라(#7A3BFF) 하나**만, 종이색 배경, 브랜드 사진 manifest 레시피와 같은 문장 구조(사물 → 배경 → 빛 → 스타일 → 구도 → 금지). **채널 목록과 이름은 `channels` 표(설정 › 채널, `src/lib/channels/repo.ts`)가 정본**이다 — `src/lib/higgsfield/channels.ts` 가 표를 읽고, 소품·채널 사진 레시피는 slug 로 `channel-style.ts` 에서 맞춘다(`styleForChannel`, 이름은 표의 이름으로). 표에서 이름을 바꾸면 표지 글자·생성 기록의 채널 이름이 함께 바뀐다. 레시피가 없는 채널(설정에서 새로 더한 채널)은 이름만 쓰고 소품 문장·채널 사진 없이 만든다. 채널 값은 slug·이름·레시피 별칭(띄어쓰기·대소문자·자모 분리 무관, `matchChannel`)으로 표의 채널에 맞추고, 표에 없는 이름은 적힌 그대로 글자로만 쓴다. 숏폼 표지·기사 대표 이미지의 처음 채널은 **이 인터뷰 출연자의 채널**(출연 확정 때 고른 채널, `src/lib/guests/repo.ts getGuest(projectId).channelId`)이다. 채널 이름은 표지에 **글자로만** 넣는다(로고를 만들지 않는다).
- 채널 사진: `public/brand/channels/<slug>-{md,lg}.webp`(Higgsfield 생성물, 출처 `public/brand/channels/manifest.json`과 이미지마다 `.webp.json`). 파일이 없으면 `channelPhoto()` 가 기존 브랜드 사진 중 지정한 1장(하고잡 → 의자, 북톡 → 원고, 우리집인테리어 → 두 잔)으로 바꾸고, 브라우저에서 이미지를 못 불러오면 같은 사진으로 한 번 더 바꾼다.
- 화면에는 **추천 근거**(예: "추천 근거 — 정리 주제: 해외 진출 · 인재 채용 · 상징 오브젝트: 사람·팀")를 한국어로 보여 주고, 담당자는 프롬프트를 자유롭게 고칠 수 있다('추천 프롬프트로 되돌리기').
- 앱 안 생성 요청의 색 지정(`models.ts` 의 `BRAND_PALETTE`, Recraft `colors`·`background_color`)과 스타일 접미사(`prompts.ts` 의 `BRAND_STYLE`)는 화면 토큰(`globals.css`)과 따로 정의되어 있다. 지금 값은 보라 `[122,59,255]`·잉크 `[15,23,42]`·종이 `[245,245,245]` 이다.

## 5. API

| 메서드·경로 | 설명 |
| --- | --- |
| `GET /api/projects/:projectId/visuals` | `{ visuals: VisualDTO[] }` 최신순 (최신 작업 포함) |
| `POST /api/projects/:projectId/visuals` | 생성 요청 `{ kind, model?, prompt, aspectRatio?, resolution?, durationSec?, negativePrompt?, quoteId?, sourceVisualId?, sourceKind?, sourceId?, channel?, title?, reason?, subtitle?, mediaId?, startMs?, endMs?, frame? }` → `201 { visual }`. `kind` = `cover · quote_card · quote_card_story · shortform_cover · article_hero · motion · shortform_vertical`, `sourceKind` = `quote · pre_quote · script_quote · shortform · article · manual`, `frame` = `crop · pad`. 키 없음 409(세로 숏폼 제외), 검증 실패 400, 진행 중 6개 초과 429 |
| `GET /api/projects/:projectId/visuals/suggest?kind=…&quoteId=&sourceKind=&sourceId=&title=&reason=&subtitle=&channel=&aspectRatio=&sourceVisualId=` | `{ suggestion: { prompt, aspectRatio, negativePrompt, basedOn }, quotes, draftAvailable, channel? }` — quote_card 는 정리의 핵심 발언 목록 포함 (`quotes[].isDemo`: 데모 정리의 발언) |
| `GET /api/projects/:projectId/visuals/sources` | `{ sources: VisualSource[], videos, channels, defaultChannel, verticalMaxSec, reframeAvailable }` — 출처(승인한 것 먼저, 같은 승인 상태 안에서는 정리 핵심 발언 → 사전 인터뷰 노트 → 원고 인용 → 숏폼 후보 → 원고 기사 초안. 항목마다 `approved`·`approvedAt`·`sourceLabel`), 세로 숏폼에 쓸 영상 녹음, 채널 목록(`channels` 표 — `{ id, slug, name, moodLabel }`, 레시피 없는 채널은 `moodLabel: null`), 출연자 채널 slug(`defaultChannel`, 없으면 `null`). `reframeAvailable` 은 지금 `false` |
| `GET /api/visuals/:visualId` · `DELETE /api/visuals/:visualId` | 단건 조회 / 삭제(진행 중 취소, 파일 삭제, 커버 해제) |
| `GET·HEAD /api/visuals/:visualId/file` | 저장된 결과 파일 (Range 지원, `?download=1` 이면 첨부 — 한글 파일명) — **인터뷰 커버 주소** |
| `POST /api/visuals/estimate` | 생성과 같은 본문(+선택 `projectId`) → `{ usd, model, modelLabel }` (생성하지 않음. 모션은 원본 업로드 후 계산, 업로드 URL 1시간 재사용) |
| `GET /api/visuals/models` | `{ configured, defaults, models[], providerRetentionDays }` (키는 내보내지 않음) |

## 6. 파일

| 구분 | 파일 |
| --- | --- |
| 서버 | `src/lib/higgsfield/client.ts`(HTTP·오류 매핑·폴링·업로드·내려받기), `models.ts`, `aspect.ts`, `prompts.ts`, `repo.ts`(DTO·CRUD·정리 읽기), `service.ts`(검증·생성·예상 비용·추천·삭제·출처 응답), `visual-job.ts`(작업 처리기 `visualHandler`, 세로 숏폼 `runVerticalJob`), `api-types.ts`(API 형태), **`sources.ts`**(출처 모으기·어댑터), **`source-labels.ts`**(출처 이름·승인 표현, 화면 공용), **`channels.ts`**(channels 표 읽기·출연자 채널), **`channel-style.ts`**(채널 레시피·사진 대체), **`vertical.ts`**(ffmpeg 세로 변환) |
| 라우트 | `src/app/api/projects/[projectId]/visuals/route.ts`, `…/visuals/suggest/route.ts`, **`…/visuals/sources/route.ts`**, `src/app/api/visuals/[visualId]/route.ts`, `…/[visualId]/file/route.ts`, `src/app/api/visuals/estimate/route.ts`, `src/app/api/visuals/models/route.ts` |
| 화면 | `src/components/visuals/visuals-panel.tsx`(내보내기 탭 아래 접힘 섹션 `VisualsSection`(`id="visuals"`) · 연결된 상태의 본문 `VisualsPanel`, 탭 6개), `src/components/project/tabs/archive-tab.tsx`(내보내기 + 비주얼 배치), `cover-generator.tsx`, `quote-card-generator.tsx`(4:5·9:16), `quote-card.tsx`, **`shortform-generator.tsx` · `shortform-cover.tsx`**, **`article-generator.tsx`**, **`vertical-generator.tsx`**, **`source-picker.tsx`**(종류별 묶음 + 직접 적기), `png-export.ts`, `motion-generator.tsx`, `visual-gallery.tsx`, `visual-media.tsx`, `brand-library.tsx`, `generator-fields.tsx`(+ `SegmentedChoice`·`ChannelSelect`), `use-visuals.ts` |
| 자산 | `public/brand/channels/`(채널 사진 3종 × 2크기 + manifest) |
| DB | `drizzle/0013_visuals_more.sql` · `drizzle-pg/0013_visuals_more.sql` — `visuals.source_kind · source_id · channel` 열 추가(SQLite·Postgres, 열 추가만) |
| 테스트 | `tests/mocks/higgsfield.ts`(목 — 세로 요청은 `tests/fixtures/hf-vertical.webp` 576×1024, 1:1 은 `hf-square.webp` 768×768, 세로 원본 모션은 `motion-loop-vertical.mp4` 540×960), `tests/unit/higgsfield-{client,models,prompts,job,visuals-more,sources,channel-style}.test.ts`(sources 는 노트·원고·촬영본 편집·출연자를 실제 표에 넣어 확인), `tests/unit/visual-{vertical,demo-stamp,pg}.test.ts`(pg 는 `STUDIO_PG_URL` 이 있을 때만), `tests/e2e/visuals-{generate,failure,brand,mobile,shortform}.spec.ts` |

## 7. 설정

| 환경 변수 | 설명 |
| --- | --- |
| `HIGGSFIELD_API_KEY_ID`, `HIGGSFIELD_API_KEY_SECRET` | [console.higgsfield.ai](https://console.higgsfield.ai) 에서 발급. (`HF_API_KEY_ID`/`HF_API_KEY_SECRET`, `HF_CREDENTIALS=id:secret` 도 인식) 서버에만 두고 브라우저로 보내지 않는다. |
| `HIGGSFIELD_IMAGE_MODEL` / `HIGGSFIELD_VIDEO_MODEL` | 기본 `recraft/v4.1/text-to-image` / `bytedance/seedance-2.0/image-to-video` |
| `HIGGSFIELD_EXPIRES_AFTER_SEC` | (선택) Higgsfield 쪽 보존 기간 단축(`Hf-Expires-After`, **정수 초 3600 ~ 604800**). 범위를 넘거나(예: 30일 `2592000`) 숫자가 아니면(`7d`) 무시하고 서버 로그에 경고를 남긴다 — 그대로 보내면 Higgsfield 가 모든 생성을 422 로 거부한다. 3600 미만은 3600 으로 올린다. 결과는 이 서버에 따로 저장된다. |
| `HIGGSFIELD_BASE_URL` | 기본 `https://api.higgsfield.ai` (테스트는 목 서버) |
| `HIGGSFIELD_POLL_INITIAL_MS` / `HIGGSFIELD_POLL_MAX_MS` | (선택) 상태 폴링 간격, 기본 2000 / 10000 |

비용: 생성 전 '예상 비용 확인'이 Higgsfield `/estimate` 결과를 보여 주고, 생성 기록에도 예상 비용이 남는다(기사 대표 이미지는 크기마다 따로 계산). 실패·nsfw 는 과금되지 않는다(Higgsfield 정책). 한 인터뷰에서 동시에 진행할 수 있는 생성은 6개(`MAX_ACTIVE_PER_PROJECT`, 새 종류 포함)로 제한해 실수로 비용이 불어나지 않게 했다. 세로 숏폼 기본 변환은 생성 비용이 없다. 이번 확장에 새 환경 변수는 없다.

## 8. 브랜드 사진은 어떻게 만들었나 (Higgsfield 생성물)

앱의 브랜드 사진(`public/brand/covers`)은 Higgsfield 로 만든 실제 생성물이다. 인터뷰 스튜디오 사물 하나(마이크와 원고 · 따옴표 · 헤드폰 · 원고 묶음 · 녹음기 · 마주 앉은 의자 · 두 잔 · 교정 연필)를 연한 회색 스튜디오 배경(`#F5F5F5`)에 두고 보라(`#7A3BFF`) 한 점을 넣었으며, 글자·로고·사람은 넣지 않았다.

- `public/brand/manifest.json` — 출처 기록: `generatedBy: "Higgsfield"`, 이미지 8장(`gpt_image_2_6`)과 각 원본 파일명(`hf_2026…png`)·생성 프롬프트, 기기 목업 2장(`nano_banana_2`). 장식 영상은 없다(`videos` 비어 있음). 이미지마다 `public/brand/covers/<키>-{md,lg}.webp.json` 에도 프롬프트와 만든 시각이 있다.
- `scripts/build-brand-assets.mjs` (`npm run brand:build [-- --src <원본 폴더>]`) — Higgsfield 결과 CDN(계정 기록에 남아 있는 동안 유효)에서 원본을 받거나 `--src` 폴더의 같은 파일명을 쓰고, 웹용으로 최적화한다: 이미지 → WebP `-md`(720px)·`-lg`(1600px), 목업 → `docs/assets/mockups`. 끝나면 manifest 를 다시 쓴다.
- 사용처: `src/lib/brand.ts` 의 `BRAND_COVERS`(커버 키·라벨·모델) — 이 기능의 **브랜드 사진**, 정보 시트의 커버 선택, 기본 인터뷰 커버(인터뷰 id 로 8장 중 하나), 빈 화면 그림(`EMPTY_ART`), 핵심 발언 카드의 사진 배경, 로그인 화면 사진. 이전 브랜드 사진의 커버 키로 저장된 인터뷰는 `canonicalCoverKey` 가 지금의 8장 중 하나로 바꿔 보여 준다.
- 처리 중 표시(`ProcessingVisual`)는 영상이 아니라 코드로 그린 로고의 캡슐 막대다.
- 화면 색 토큰은 사진이 아니라 로고 보라에서 정했다(`src/app/globals.css` 의 `--palette-*`). 앱 안 생성 요청의 색 지정은 §4 마지막 항목 참고.

## 9. 검수 방법

**실제 Higgsfield 로 확인** (키 필요, 생성 비용 발생)

1. 서버에 `HIGGSFIELD_API_KEY_ID` / `HIGGSFIELD_API_KEY_SECRET` 를 넣고 다시 시작 → **설정**의 연결 상태에서 비주얼이 '연결됨', 인터뷰 › 내보내기 탭 아래 **비주얼** 섹션에 '연결 필요' 대신 `펼치기`가 보인다.
2. `펼치기` → **커버 이미지**: 추천 프롬프트 확인 → `예상 비용 확인`(USD 표시) → `커버 생성` → 생성 기록 카드가 대기 → 처리 중(진행 막대·단계) → 완료로 바뀐다 → `커버로 지정` → `현재 커버` 칩, 인터뷰 목록 카드 이미지가 바뀌고 새로고침해도 유지된다.
3. **핵심 발언 카드**(정리 필요): 발언 선택 → `카드 배경 생성`(또는 흰 바탕·브랜드 사진 선택) → 완료되면 미리보기 카드에 따옴표·발언·화자·인터뷰 이름·워드마크가 배경 위에 보인다 → `PNG 저장` → 1080×1350 PNG 가 내려받아진다.
4. **모션 클립**: 완성된 이미지 선택 → 길이 선택 → `모션 클립 생성` → 완료되면 영상 미리보기·내려받기. 숏폼 표지(9:16)를 원본으로 고르면 결과 영상이 세로인지 확인한다(공개 문서에 명시가 없어 실제 계정으로 확인할 항목 — §11).
   - **숏폼 표지**: `제목을 직접 적어 만들기` → 제목·채널(예: 북톡) → 추천 프롬프트가 영어이고 책갈피 소품이 들어갔는지 → `표지 배경 생성` → 완료되면 배경 고르기 → `PNG 저장` → 1080×1920 PNG, 표지에 채널 이름·제목·워드마크.
   - **세로 카드**: 핵심 발언 카드 › `카드 크기` 9:16 스토리 → 배경 생성 → `PNG 저장` → 1080×1920.
   - **세 출처**: 원고·전달에서 원고를 만들고(사전 인터뷰 노트가 있으면 노트도 승인) → 핵심 발언 카드의 발언 목록에 `정리 핵심 발언 · 검토 전`·`사전 인터뷰 노트 · 승인 완료`·`원고 기사 초안 인용 · 승인 전` 묶음이 보이고 승인한 묶음이 맨 위인지 → 원고를 승인하면 `원고 기사 초안 인용 · 승인 완료`가 위로 오는지 → 기사 대표 이미지에 `원고 기사 초안` 묶음(제목·부제)이 보이는지.
   - **숏폼 후보**: 촬영본 편집에서 `하이라이트 찾기` → 숏폼 표지 탭에 `촬영본 편집 숏폼 후보 · 승인 전` 묶음과 후보 제목이 보이는지 → 촬영본 편집에서 숏폼 후보를 승인하면 `승인 완료`로 바뀌고 맨 위에 오는지 → 세로 숏폼 탭에서 그 후보의 구간이 채워지는지.
   - **채널**: 출연 확정 때 채널을 고른 인터뷰에서 숏폼 표지·기사 대표 이미지의 채널이 처음부터 그 채널인지, 설정 › 채널에서 이름을 바꾸면 표지 글자도 바뀌는지.
   - **기사 대표 이미지**: 제목·부제 → 두 크기 체크 → `대표 이미지 생성 (2장)` → 16:9·1:1 두 장, 이미지 안에 글자 없음.
   - **세로 숏폼**: 영상 녹음이 있는 인터뷰 → `세로 숏폼` 탭 → `기본 변환` 안내 확인 → 구간 → `가운데 자르기`/`종이색 여백` → `세로 숏폼 만들기` → 1080×1920 MP4(키 없이도 API 로 동작).
5. 실패 사유: 정책에 걸리는 프롬프트 등으로 실패하면 생성 기록 카드에 “만들지 못했어요”와 원인(코드 포함)이 남고 새로고침 후에도 보인다. `다시 만들기`로 같은 설정을 다시 요청할 수 있다.
6. 키 없이 실행하면 비주얼 섹션에 '연결 필요' 한 줄과 `설정 보기`만 보이고(가짜 결과 없음), 인터뷰 머리 `정보` 시트의 '커버'에서 브랜드 사진을 눌러 커버를 바로 바꿀 수 있다.

**목 서버로 자동 검수** (비용 없음): 아래 E2E 가 위 1–6 을 재현한다.

```bash
npx next build
E2E_PORT=3450 E2E_MOCK_PORT=3451 npx playwright test tests/e2e/visuals-generate.spec.ts tests/e2e/visuals-failure.spec.ts tests/e2e/visuals-brand.spec.ts tests/e2e/visuals-mobile.spec.ts tests/e2e/visuals-shortform.spec.ts --trace off
npx vitest run tests/unit/higgsfield-*.test.ts tests/unit/visual-*.test.ts
```

목 모드(`POST /__mock/state {service:'higgsfield', mode}`): `ok`, `auth_error`, `balance`, `key_disabled`(403 + `Cache-Control: no-store`), `queue_full_once`, `nsfw`, `failed`, `model_unavailable`, `unavailable_once` (+ `pollsToComplete`, `queuedPolls` — 처음 N 번의 상태 조회는 `queued` 이고 그동안만 취소가 받아들여진다). 받은 요청은 `GET <mock>/higgsfield/__requests` 로 확인한다(인증 헤더 형식, Idempotency-Key, 본문, 업로드·결과 요청에 인증이 없었는지, 취소 요청과 `generations[].canceled`).

`visuals-shortform` 은 숏폼 표지 → 완료 → PNG 1080×1920, 모션 9:16(세로 원본 → 540×960, Seedance 본문에 화면비 필드 없음·소리 없음), 기사 2크기(16:9·1:1 요청), 세로 숏폼 기본 변환(1080×1920 MP4, Higgsfield 호출 0), 세 출처(목 Claude 로 원고를 만들어 `원고 기사 초안 인용 · 승인 전` → 승인하면 맨 위로·처음 선택, 기사 묶음 `원고 기사 초안`), 촬영본 편집 숏폼 후보(하이라이트 찾기 → `촬영본 편집 숏폼 후보 · 승인 전` → 승인하면 `승인 완료`, 처음 선택·제목, 출처 id `<녹음 id>:<후보 id>`), `#visuals` 앵커로 펼침, 키 없을 때 '연결 필요'(연결 상태 응답을 가로채 확인 — 서버 쪽은 단위 시험), 390px 넘침 0·터치 44px 를 본다.

자동 검수에 포함된 회귀 시나리오: 생성 중(대기열) 비주얼·인터뷰 삭제 → `POST /requests/{id}/cancel` 202·폴링 중단(`visuals-failure`, 단위 테스트는 실제 작업 실행기로), 확인 구간이 끝나도 생성 중이면 같은 `request_id` 로 계속 확인·시도 횟수 유지, 최대 대기 시간 초과·대기 중 취소(단위), 데모 정리 발언 카드의 칩·PNG 안 도장과 브랜드 사진↔흰 바탕 배경 전환(`visuals-generate`), 비주얼 섹션이 처음엔 접혀 있고 예전 `?tab=visuals` 주소는 펼친 채 시작·정보 시트의 커버 선택(`visuals-brand`), 390px 화면에서 가로 스크롤 없음(`visuals-mobile`).

## 10. 알려진 한계

- 엔드포인트·필드는 docs.higgsfield.ai 모델 문서 기준(2026-11 확인)이며, 이 저장소의 테스트는 목 서버로만 검증했다(실제 계정 호출은 비용 때문에 자동 테스트에 넣지 않음).
- 카드 배경을 고를 때 쓰는 핵심 발언 목록은 `ai_drafts` 를 직접 읽어 제공한다(`/visuals/suggest?kind=quote_card`) — 정리 API 의 응답 형태와 무관하게 동작하도록 했고, 담당자가 고친 현재 내용을 그대로 쓴다.
- 카드 PNG 는 브라우저에서 합성한다(html-to-image). 카드에 쓰인 글자가 속한 Pretendard 조각만 넣어 저장하며, 글꼴을 못 불러오면 시스템 글꼴로 저장된다.
- 상징 오브젝트 추천은 한국어 키워드 사전(16종) 기반이다 — 주제를 정확히 이해하는 것은 아니므로 추천 프롬프트는 출발점이며 자유롭게 고칠 수 있다.
- 확인 구간(이미지 5분·영상 15분)은 시도마다 재지만, 최대 대기 시간(이미지 30분·영상 60분)은 접수 시각부터 잰다. 처리 중인 요청은 Higgsfield 가 취소를 받지 않으므로, 생성 중 취소·삭제하거나 최대 대기 시간을 넘기면 결과만 받지 않는다(과금될 수 있음 — 메시지에 적는다).
- 제출 요청이 Higgsfield 에 닿은 직후·응답 전에 취소하면 `request_id` 를 모를 수 있다(같은 Idempotency-Key 를 다시 쓰지 않는 한 추적 불가).
- 이 컨테이너처럼 로캘이 POSIX 인 환경의 헤드리스 Chromium 은 한글 다운로드 파일명을 "download" 로 바꾼다(앱 문제 아님) — E2E 는 브라우저를 UTF-8 로캘로 띄운다.
- 테스트용 Playwright Chromium 은 H.264 를 재생하지 못해 모션 미리보기는 포스터(원본 이미지)만 보인다(일반 Chrome·Safari·Edge 는 재생).
- 촬영본 편집의 블로그 원고 제목·부제(`listEditForVisuals` 의 `article`)는 아직 기사 대표 이미지 출처로 잇지 않았다 — 기사 출처는 ④ 원고·전달의 기사 초안 하나다.
- 숏폼 후보의 녹음이 영상이 아니면 세로 숏폼은 첫 영상 녹음을 고르고 후보 구간을 그대로 넣는다(구간이 그 영상 길이를 넘으면 '녹음 길이를 벗어났어요').
- 원고 인용의 id 는 문구로 만든다(`scriptQuoteId`, 같은 문구 = 같은 id). 원고에서 인용 문구를 고치면 새 발언으로 보이고, 예전 문구로 만든 카드 배경은 '다른 발언' 배경으로 남는다.
- 세로 숏폼 기본 변환은 가운데 자르기·종이색 여백뿐이다. 말하는 사람을 따라가는 자동 구도(reframe)는 Higgsfield 공개 API 에 없어 만들지 않았다(§11). 한 번에 90초까지, 200초 안에 끝나지 않으면 실패로 끝낸다.
- 숏폼 표지·세로 카드 PNG 는 브라우저에서 합성한다(카드와 같은 html-to-image).

## 11. Higgsfield 공개 API 기능 확인 (2026-12-23) · 출처 어댑터

**확인한 출처** (2026-12-23 읽음): [docs.higgsfield.ai/docs/llms.txt](https://docs.higgsfield.ai/docs/llms.txt) · [models](https://docs.higgsfield.ai/docs/models) · [image-generation](https://docs.higgsfield.ai/docs/models/image-generation.md) · [video-generation](https://docs.higgsfield.ai/docs/models/video-generation.md) · [muse-image-2-0](https://docs.higgsfield.ai/docs/models/muse-image-2-0.md) · [billing-and-retention](https://docs.higgsfield.ai/docs/concepts/billing-and-retention.md) · [openapi.json](https://docs.higgsfield.ai/docs/openapi.json) · [Seedance 2.0 image-to-video API reference](https://open.higgsfield.ai/models/bytedance/seedance-2.0/image-to-video/api-reference) · [Recraft V4.1 text-to-image API reference](https://open.higgsfield.ai/models/recraft/v4.1/text-to-image/api-reference) · [open.higgsfield.ai/explore/video](https://open.higgsfield.ai/explore/video) · [open.higgsfield.ai/pricing](https://open.higgsfield.ai/pricing)

| 항목 | 공개 API 에 있나 | 이 기능에서 |
| --- | --- | --- |
| 영상 reframe (16:9 → 9:16) | **없음** — 모델 카탈로그(이미지 19 + 영상 84 항목)에 영상 세로 변환·outpaint 가 없다. 영상 편집 모델은 시간 연장(extend)·edit 뿐 | **대체안**: 이 서버의 ffmpeg '기본 변환'(가운데 자르기·종이색 여백). `HF_REFRAME_AVAILABLE = false` |
| upscale (이미지·영상) | **없음** | **대체안**: 만들 때 해상도를 고른다 — Seedance 2.0 `resolution` 480p·720p·1080p·4k, Recraft V4.1 Pro(2K) 등 고해상도 모델을 `HIGGSFIELD_IMAGE_MODEL` 로 지정 |
| 9:16 이미지 모델 | 있음 — Recraft V4.1(`aspect_ratio` 14종에 9:16), Muse Image 2.0(기본 2K 9:16), SOUL Standard 등. 등록부의 Qwen·Z-Image·Grok 도 9:16 | 기본 Recraft V4.1 로 9:16 요청, 지원하지 않는 모델은 가장 가까운 비율 |
| 이미지→영상 9:16 | 부분 — Seedance 2.0 image-to-video 필드는 `prompt · duration(4–15) · image_url · resolution · end_image_url · generate_audio` 로 **`aspect_ratio` 가 없다**. 출력 비율이 입력 이미지를 따르는지는 문서에 적혀 있지 않다(**미검증**) | 세로 원본 이미지를 넣고 `generate_audio=false`. 화면 문구는 "영상 비율은 따로 보내지 않고 모델이 원본 이미지를 보고 정해요" |
| 가격 확인 | 잔액 조회 API 는 없다. 요청별 금액은 `POST /estimate/<endpoint>` 응답 `{"usd": "…"}` 가 정확한 값이다. 가격 페이지(open.higgsfield.ai/pricing)는 영상을 초당 USD 로 보여 주고 시기별 할인가가 함께 붙는다 | 생성 전 `예상 비용 확인`(=/estimate), 생성 기록에 예상 비용 저장. 실패·nsfw 는 과금되지 않고 대기 중 취소는 환불, 결과는 7일 보관 |

참고: Claude 의 Higgsfield 커넥터(MCP)에는 reframe·upscale·outpaint 도구가 보이지만, 이 앱이 쓰는 공개 플랫폼 API(api.higgsfield.ai)에서는 찾지 못했다. 공개 API 에 생기면 `HF_REFRAME_AVAILABLE` 과 세로 숏폼 처리기에서 바꾼다.

**출처 어댑터** (`src/lib/higgsfield/sources.ts`): `listVisualSources(projectId)` 가 세 출처(검수·사전 인터뷰·원고)와 촬영본 편집 숏폼 후보를 모으고, **승인한 출처를 먼저** 둔다(안정 정렬 — 같은 승인 상태 안에서는 아래 표 순서). 항목마다 `approved`(승인했는지)·`approvedAt`·`sourceLabel`(화면에 보이는 출처 이름, `source-labels.ts`)을 싣는다.

| 종류 · 출처 이름 | 읽는 함수 (어댑터) | 승인 |
| --- | --- | --- |
| `quote` 정리 핵심 발언 | 검수에서 '핵심 발언'을 승인했으면 `src/lib/review/visuals.ts listApprovedQuotesForVisuals`(어댑터 `loadApprovedQuotes`), 승인 전이면 `ai_drafts` 의 핵심 발언 | 검수의 '검토 완료' (묶음 이름 `검토 완료` / `검토 전`) |
| `pre_quote` 사전 인터뷰 노트 | `src/lib/pre-interview/sheet.ts listPreInterviewQuotesForVisuals` + `note.ts getPreInterviewApproval`(어댑터 `loadPreInterviewNote`) — 승인한 노트의 인용·쓰임새·출연자 이름 | 읽기 함수가 승인한 노트만 돌려준다 (`승인 완료`) |
| `script_quote` 원고 기사 초안 인용 | `src/lib/script/delivery.ts listScriptForVisuals` + `repo.ts getScriptApproval`(어댑터 `loadScript`) — 원문 대조를 통과해 따옴표가 남은 직접 인용. id 는 `scriptQuoteId(문구)` | 원고 승인 (`승인 완료` / `승인 전`, 승인 전 원고도 보인다) |
| `shortform` 촬영본 편집 숏폼 후보 | `src/lib/media/edit/service.ts listEditForVisuals` + `repo.ts getEditApproval`(어댑터 `loadShortformCandidates`) — 녹음별 숏폼 후보의 제목·이유·구간(원본 녹음 ms). 후보 id 가 녹음마다 `h1…` 라 출처 id 는 `<녹음 id>:<후보 id>` | 녹음별 '숏폼 후보' 승인 (`승인 완료` / `승인 전`, 승인 시각은 `highlightsApprovedAt`) |
| `article` 원고 기사 초안 | 같은 `loadScript` 의 기사 제목(따옴표 뺀 인용 제목)·부제. id 는 `script`(원고는 인터뷰마다 하나) | 원고 승인 |

화면 묶음: 핵심 발언 카드는 종류별 묶음을 승인한 묶음부터, 숏폼 표지·세로 숏폼·기사 대표 이미지는 한 종류를 승인 상태로 나눈 묶음(`source-picker.tsx approvalGroups` — 승인 완료 먼저, 다음 승인 전)으로 보인다.

데모 표시: 데모 정리(데모 AI·데모 전사문 근거)·데모 노트·데모 원고(Claude 가 아닌 뼈대)·데모 규칙 숏폼 후보에서 온 문구는 `isDemo` — 화면·PNG 에 '데모' 표시가 남는다.

어댑터 값은 `normalizeSource` 가 다듬는다(빈 문구 제외, 제목 200자·본문 600자, 거꾸로 된 구간은 구간 없음, `isDemo` 는 `true` 일 때만). 어댑터 하나가 예외를 던져도 다른 출처는 보인다. 출처를 바꿔 끼워도 화면·검증·프롬프트는 그대로다. 생성할 때는 출처 문구를 `params.origin` 에 남겨, 출처가 바뀌거나 사라져도 생성 기록·표지를 그릴 수 있다.
