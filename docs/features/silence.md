# 과업2 무음 빼기 (불필요 구간 제거)

> 검수 기준: **녹음에서 말이 없는 구간을 찾아 빼고, 편집용 컷 목록(XML·EDL) · 무음 뺀 자막(SRT·VTT) · 무음 뺀 음성(M4A) · 무음 뺀 영상(MP4)을 만들어 같은 인터뷰에서 다시 열고 내려받을 수 있다.**
> 화면: 인터뷰 › **내보내기** 탭 (`?tab=archive`) › `바로 내려받기` 아래 **촬영본 편집** 섹션의 '파일 만들기'(`뺄 구간` = `무음만`). 만든 파일은 아래 **내보낸 파일** 목록에 들어간다.
>
> 2026-12-23 이후 이 섹션은 [촬영본 편집 AI](footage-edit.md)로 넓어졌다. 자막 줄 목록에서 표시한 삭제 줄을 무음과 합쳐 뺄 수 있고(`줄 삭제만`·`둘 다`), 결과물에 컷 리스트 CSV·원본 시간 자막이 더해졌다. 아래 내용은 `무음만`일 때의 동작이며 예전과 같다.

녹음 하나를 고르고 민감도·최소 무음 길이·남길 여백을 정한 뒤 `무음 찾기`를 누르면, 서버가 받아쓰기용 음성(`audio.mp3`)에서 ffmpeg `silencedetect` 로 무음 구간을 찾는다. 화면은 "무음 23곳 · 1분 12초 줄어요 (24:10 → 22:58)" 한 줄과 구간 막대를 보여 주고, `들어 보기`로 뺄 부분을 건너뛰며 원본을 미리 들을 수 있다. 결과물 4종 중 고른 것을 `무음 빼고 만들기`로 만든다. 컷 목록·자막은 바로 만들고, 음성·영상은 작업(`media_cut`)으로 만든다.

편집 프로그램용 결과는 **표준 컷 목록**이다. FCP7 XML(xmeml v5)은 Premiere Pro·DaVinci Resolve 의 가져오기로, EDL(CMX3600)은 EDL 을 읽는 편집 프로그램으로 연다. OpenCut 은 공식 가져오기 형식이 확인되지 않아 전용 형식은 만들지 않았다.

## 화면

| 영역 | 내용 |
| --- | --- |
| 녹음 | 준비가 끝난(소리가 있는) 녹음만. 2개 이상이면 오른쪽 위 `녹음` 칸에서 고른다(이름 · 영상/음성 · 길이). 없으면 "녹음 준비가 끝나면 무음을 뺄 수 있어요." + `녹음으로 이동` |
| 민감도 | 칩 3개: `조용한 곳 -40dB` · `보통 -35dB`(기본) · `시끄러운 곳 -30dB`. 이 값보다 작은 소리를 무음으로 본다. 바꾸면 그 민감도로 다시 찾는다(서버가 민감도별 결과를 저장) |
| 최소 무음 길이 | `0.5초` · `0.8초`(기본) · `1.2초` · `2초`. 여백을 남긴 뒤 이보다 짧은 무음은 빼지 않는다. 바꾸면 다시 찾지 않고 화면에서 바로 다시 계산 |
| 남길 여백 | `짧게 0.1초` · `보통 0.2초`(기본) · `넉넉하게 0.35초`. 무음 양끝(말 앞뒤 숨)에 남긴다. 바로 다시 계산 |
| 무음 찾기 | 처음 한 번 누른다(이 섹션의 주요 버튼). 찾는 동안 캡슐 막대 + "무음을 찾는 중이에요". 실패하면 사유(`ErrorNotice`) + `다시 시도` |
| 결과 | "무음 N곳 · 줄어드는 길이 줄어요 (원래 길이 → 뺀 뒤 길이)", 구간 막대(남길 부분 = 파형 회색, 뺄 부분 = 진한 회색, 그라데이션 없음), `들어 보기`/`멈추기`(원본 재생 중 뺄 부분은 건너뜀, 재생 위치 세로선). 뺄 무음이 없으면 "이 설정으로는 뺄 무음이 없어요…", 전체가 무음이면 "녹음 전체가 무음으로 잡혔어요" |
| 만들 파일 | 체크 상자 + 형식 칩 + 설명 한 줄. 기본 선택: 영상이면 XML·SRT·MP4, 음성이면 M4A·SRT. 음성 녹음에는 영상 항목을 보여 주지 않는다. 막힌 항목은 흐리게 + 사유(+ `녹음으로 이동`·`전사문으로 이동`). 데모 전사문이면 `데모` 칩 + "파일 이름과 내용에 ‘데모’가 붙어요" |
| 무음 빼고 만들기 | 주요 버튼. 아래 한 줄: 무엇을 바로 만들고 무엇을 작업으로 만드는지. 컷 목록·자막을 만들면 알림 "컷 목록·자막을 만들었어요." |
| 진행 | 음성·영상 작업: 캡슐 막대 + "무음 뺀 파일을 만드는 중이에요 · 42%" + 진행 막대 + 단계 문구 + `취소`. 끝나면 알림 "무음 뺀 파일을 만들었어요." 실패하면 사유(`ErrorNotice`), 취소하면 한 줄 안내 |
| 다시 열기 | 내보낸 파일에서 M4A·MP4 는 앱 안에서 바로 재생(`<audio>`·`<video>`, 내려받기 주소의 Range 사용), XML·EDL·SRT·VTT 는 원문. 아래에 "무음 N곳 · X 뺐어요 · 길이 m:ss"(받아쓰기용 음질이면 함께 표시) |

휴대폰 너비(390px)에서는 이름 칸이 칩 위로 올라가고 만들 파일이 한 줄에 하나씩 놓인다(가로 넘침 0, E2E 확인).

## 결과물

| 결과물 | 형식 | 만드는 방법 | 내용 |
| --- | --- | --- | --- |
| 편집용 컷 목록 | XML (FCP7 xmeml v5) | 바로 | 시퀀스 1개(`인터뷰 · 무음 뺌 · 원본 이름`), 프레임레이트(29.97·23.976·59.94 는 `ntsc` TRUE), 영상이면 비디오 트랙 1 + 오디오 트랙(채널 수만큼, 최대 8), 음성이면 오디오 트랙만. 클립마다 `start/end`(타임라인)·`in/out`(원본) 프레임. 원본 파일은 `<file id="file-1">` 하나(첫 클립에 전체 정의, 나머지는 참조), `pathurl` 은 `file://localhost/<URL 인코딩한 원본 이름>` |
| 편집용 컷 목록 | EDL (CMX3600) | 바로 | `TITLE:` · `FCM: NON-DROP FRAME` · 이벤트 줄(`AX`, 영상 `AA/V`·음성 `AA`, `C`, 원본 in/out · 기록 in/out 타임코드) · `* FROM CLIP NAME: 원본 이름` |
| 무음 뺀 자막 | SRT · VTT | 바로 (전사문 필요) | 기존 자막 변환기(`renderSrt`·`renderVtt`)에 무음을 뺀 시간으로 옮긴 문장을 넣는다. 뺀 구간 경계에 걸친 문장은 잘라 맞추고, 0.1초보다 짧아진 문장은 뺀다. 화자 표시 포함 |
| 무음 뺀 음성 | M4A (AAC 128k) | 작업 | 원본에서 채널 수를 유지해 만든다. 서버 한도보다 큰 원본이면 받아쓰기용 음성(64k)에서 만들고 제목·파일 이름에 `받아쓰기용 음질`을 붙인다 |
| 무음 뺀 영상 | MP4 (H.264 + AAC 160k) | 작업 | `libx264 -preset veryfast -crf 20 -pix_fmt yuv420p`, `+faststart`. 다시 압축하므로 화질이 조금 달라질 수 있다(원본 화질 그대로 편집하려면 XML) |

- **한 가지 컷 계획**: 모든 결과물은 같은 계획(`planCut`)에서 나오고, XML·EDL·MP4 는 같은 프레임 경계(`frameClips`)를 쓴다. 그래서 MP4 길이 = XML 타임라인 길이(±1프레임, 단위 테스트), 음성·영상 길이 차이는 50ms 미만이다.
- 파일 이름: `인터뷰_무음뺌_녹음.확장자` (예: `김대표 인터뷰_무음뺌_interview-1.mp4`), 데모 자막은 끝에 `_데모`, 받아쓰기용 음질이면 `_받아쓰기용 음질`.
- 내보낸 파일 기록(`exports`): 범위 `cut`, 형식 `xml`·`edl`·`srt`·`vtt`·`m4a`·`mp4`, 옵션 `{ noiseDb, minSilenceMs, paddingMs, removedMs, keptMs, cutCount }` (+ 컷 목록은 `frameRate`·`assumedFrameRate`, 작업 결과는 `jobId`, 데모면 `demo`).
- 프레임레이트: 새로 올린 녹음은 녹음 준비 작업에서 영상 `avg_frame_rate`(또는 `r_frame_rate`)를 읽어 `media_files.frame_rate` 에 저장한다. 예전에 올린 녹음은 컷 목록·영상을 만들 때 원본을 다시 읽어 채운다. 원본이 없거나 읽을 수 없으면 30fps 로 가정하고 파일 안(XML·EDL 주석)에 "녹음에서 프레임레이트를 읽지 못해 30fps 로 가정했어요…"를 남긴다.

### 컷 계획 규칙 (`src/lib/media/silence/plan.ts`)

- 무음마다 양끝에 여백을 남기고 가운데만 뺀다. 파일 맨 앞 무음은 뒤쪽 여백만, 맨 끝 무음은 앞쪽 여백만 남긴다(처음·끝 30ms 안쪽이면 처음·끝 무음으로 본다).
- 여백을 남긴 뒤 남은 무음이 최소 무음 길이보다 짧으면 빼지 않는다.
- 뺄 구간 사이에 남는 0.1초 미만 조각(잡음·숨소리 한 번)은 뺄 구간에 합친다 — 0.1초만 번쩍이는 컷을 만들지 않는다.
- `mapTime`(원본 시각 → 뺀 뒤 시각), `remapSegments`(자막 문장 옮기기: 경계에서 자르고 0.1초 미만은 버림).

## 파일

| 파일 | 역할 |
| --- | --- |
| `src/lib/media/silence/plan.ts` | (순수) 무음 정리·컷 계획 `planCut`·시각 옮기기 `mapTime`·`remapSegments` |
| `src/lib/media/silence/timecode.ts` | (순수) 프레임레이트 해석(NTSC 판정)·프레임/타임코드(NDF)·프레임 경계 클립 `frameClips` |
| `src/lib/media/silence/options.ts` | (화면·서버 공용) 선택지·결과물 설명·막힌 사유 `cutOutputBlockReason`·영상 예상 시간·API 타입 |
| `src/lib/media/silence/xml.ts` · `edl.ts` | FCP7 XML · CMX3600 EDL 생성 |
| `src/lib/media/silence/analyze.ts` | 무음 찾기(`detectSilences`, 0.3초 이상) + 민감도별 저장(`media_files.silence_cache`) |
| `src/lib/media/silence/service.ts` | `createCut`(컷 목록·자막 바로 만들기 + 작업 넣기)·`getCutInfo`·프레임레이트 보충·자막 옮기기 |
| `src/lib/media/silence/ffmpeg-cut.ts` | ffmpeg 한 번으로 자르고 잇기(`-filter_complex_script`, `trim`/`atrim` + `concat`), 진행률·시간 한도 감시 |
| `src/lib/media/silence/cut-job.ts` | 작업 `media_cut` (M4A·MP4, 취소 즉시 중단, 재시도 없음) |
| `src/lib/media/silence/store.ts` · `limits.ts` | 결과 파일 저장(내보낸 파일 기록) · 서버 처리 한도(환경 변수) |
| `src/app/api/media/[mediaId]/silence/route.ts` | `POST` 무음 찾기 |
| `src/app/api/media/[mediaId]/cut/route.ts` | `GET` 최근 작업·한도, `POST` 만들기 |
| `src/components/silence/silence-section.tsx` | 무음 빼기 섹션 (설정·결과·만들 파일·진행) |
| `src/components/silence/silence-bar.tsx` · `use-skip-preview.ts` · `use-silence.ts` | 구간 막대 · 들어 보기(뺄 부분 건너뛰기) · TanStack Query 훅(작업 진행 1.5초 새로고침·완료 알림) |
| `drizzle/0005_silence.sql` · `drizzle-pg/0005_silence.sql` | `media_files.frame_rate`(실수)·`silence_cache`(JSON 텍스트) 열 추가 |
| `tests/unit/silence-plan.test.ts` · `silence-cutlist.test.ts` · `silence-media.test.ts` | 단위·실제 ffmpeg 통합 테스트 |
| `tests/e2e/silence.spec.ts` | E2E (검수 시나리오) |

함께 고친 공용 파일: `lib/types.ts`(작업 종류 `media_cut`, 형식 `xml`·`edl`·`m4a`·`mp4`, 범위 `cut`, `MediaDTO.frameRate`), `lib/db/schema.ts`, `lib/jobs/handlers.ts`, `lib/media/ffmpeg.ts`(프레임레이트 읽기)·`process-job.ts`·`repo.ts`, `lib/exports/catalog.ts`·`filename.ts`·`document.ts`·`formatters/index.ts`·`service.ts`, `components/archive/archive-panel.tsx`(섹션 자리)·`document-viewer.tsx`(재생)·`archive-list.tsx`(형식 아이콘), `components/project/tabs/archive-tab.tsx`.

## 동작 방식

```
무음 찾기 ─ POST /api/media/:id/silence {noiseDb}
   │        ├ 녹음 준비 전이면 400 MEDIA_NOT_READY
   │        ├ 저장해 둔 결과(같은 민감도)가 있으면 그대로 ({cached: true})
   │        └ ffmpeg silencedetect(noise=-35dB, d=0.3) on audio.mp3 → silence_cache 저장 → {durationMs, silences}
화면 ─ planCut(최소 길이·여백) 으로 줄어드는 길이·구간 막대를 바로 계산 (설정을 바꿔도 서버를 다시 부르지 않음)
무음 빼고 만들기 ─ POST /api/media/:id/cut {noiseDb, minSilenceMs, paddingMs, outputs[]}
   │        ├ 같은 계획을 서버에서 다시 계산, 결과물마다 막힌 사유 검사(화면과 같은 함수)
   │        ├ XML·EDL·SRT·VTT → 바로 만들어 exports(scope=cut) 기록
   │        └ M4A·MP4 → 작업 media_cut 1개 (이미 돌고 있으면 409 CUT_IN_PROGRESS)
작업 media_cut ─ (M4A) 원본 또는 받아쓰기용 음성 → AAC
              └ (MP4) 프레임레이트 확인 → 반 프레임 보정한 trim 구간 → libx264+AAC → 내보낸 파일
```

- ffmpeg 입력 제한(`-f` 허용 목록, 업로드와 같은 `UPLOAD_DEMUXERS`)은 그대로 쓴다. 필터 그래프는 파일(`-filter_complex_script`)로 넘겨 명령 길이 제한을 피한다(컷이 수백 개여도 됨).
- 취소하면 실행 중인 ffmpeg 를 바로 멈추고 만들던 `.part` 파일과 필터 스크립트를 지운다(통합 테스트).
- 저장소가 Blob 이면 원본을 `/tmp` 로 받아 쓰고, 결과를 올린 뒤 받은 원본과 로컬 결과를 지운다.

### Vercel(서버리스) 한도

함수 시간 300초 · 작업 예산 240초 · `/tmp` 수백 MB 안에서 끝나거나 **명확한 사유로 실패**해야 한다(무한 재시도 없음).

- **시작 전**: 영상은 `남길 길이 ÷ (CUT_VIDEO_SPEED × 1080p 대비 화소 비율) + 10초` 로 예상 시간을 계산해 `CUT_VIDEO_MAX_SECONDS`(기본 200초)를 넘으면 막는다 — "영상은 서버 처리 시간 한도(약 200초) 안에 끝나지 않아요. XML 컷 목록으로 편집 프로그램에서 열어 주세요." 원본이 `CUT_VIDEO_SOURCE_MAX_MB`(기본 200MB)보다 크면 같은 안내로 막는다. 화면은 이 항목을 흐리게 하고 사유를 보여 준다.
- **도는 중**: 인코딩을 8초 이상 해 본 뒤 실제 속도로 남은 시간을 계산해 예산을 넘을 것 같으면 바로 멈추고 `CUT_TIME_LIMIT` 로 실패한다(같은 안내 문구, 재시도 없음).
- 작업은 한 번만 시도한다(`maxAttempts 1`). 서버리스에서 함수가 중간에 끊겨 다시 잡힌 작업은 `CUT_INTERRUPTED` 로 끝낸다.
- Docker(상시 서버)는 기본 한도가 없다(환경 변수로 켤 수 있다).

## API

| 메서드·경로 | 설명 | 주요 오류 |
| --- | --- | --- |
| `POST /api/media/:mediaId/silence` | 본문 `{ noiseDb: -40 \| -35 \| -30 }` → `{ mediaId, noiseDb, durationMs, silences: [{startMs, endMs}], analyzedAt, cached }` | 400 `VALIDATION`·`MEDIA_NOT_READY`, 404, 500 `SILENCE_ANALYZE_FAILED`, 503 `SILENCE_ANALYZE_TIMEOUT` |
| `GET /api/media/:mediaId/cut` | `{ job: JobDTO \| null (최근 media_cut), limits }` | 404 |
| `POST /api/media/:mediaId/cut` | 본문 `{ noiseDb, minSilenceMs(200~10000), paddingMs(0~1000), outputs: ("xml"\|"edl"\|"srt"\|"vtt"\|"audio"\|"video")[] }` → 201 `{ exports: ExportDTO[], job: JobDTO \| null, plan: { durationMs, keptMs, removedMs, cutCount } }` | 400 `NO_OUTPUT`·`NOTHING_TO_CUT`·`ALL_SILENT`·`NO_TRANSCRIPT`·`NO_TIMESTAMPS`·`NOT_VIDEO`·`CUT_SOURCE_TOO_LARGE`·`CUT_TIME_LIMIT`·`NO_CUES_AFTER_CUT`, 409 `CUT_IN_PROGRESS` |

작업 실패 코드: `CUT_TIME_LIMIT`(처리 시간 한도) · `CUT_ENCODE_FAILED`(ffmpeg 실패, 상세에 마지막 출력) · `CUT_INTERRUPTED` · `NO_FILE`(원본·받아쓰기용 음성 없음). 만든 파일은 기존 내보내기 API(`GET /api/exports/:id` 내려받기·Range, `GET /api/exports/:id/preview` 는 XML·EDL·SRT·VTT 원문)로 연다.

## 설정

| 환경 변수 | 기본값 | 설명 |
| --- | --- | --- |
| `CUT_VIDEO_MAX_SECONDS` | Vercel `200` · 그 외 `0`(한도 없음) | 무음 뺀 음성·영상 작업의 처리 예산(초). 영상은 시작 전 예상 시간도 이 값과 비교한다 |
| `CUT_VIDEO_SPEED` | `1` | 1080p 기준 예상 인코딩 속도(실시간 배수). 시작 전 예상 시간 계산에만 쓴다 |
| `CUT_VIDEO_SOURCE_MAX_MB` | Vercel `200` · 그 외 `0` | 영상을 만들 수 있는 원본 크기(MB) |
| `CUT_AUDIO_SOURCE_MAX_MB` | Vercel `300` · 그 외 `0` | 음성을 원본에서 만들 수 있는 원본 크기(MB). 넘으면 받아쓰기용 음성으로 만든다 |

추가 의존성은 없다(ffmpeg 는 기존 `ffmpeg-static`/시스템 ffmpeg). 마이그레이션 `0005_silence` 가 열 2개를 더한다(기존 데이터는 그대로).

## 검수 방법

1. 받아쓰기가 끝난 인터뷰(영상 녹음이면 더 좋다)를 열고 **내보내기** 탭 → **무음 빼기**.
2. 민감도 `보통`, 최소 무음 길이 `0.8초`, 여백 `보통`으로 `무음 찾기` → "무음 N곳 · … 줄어요 (원래 → 뺀 뒤)"와 구간 막대가 보인다. `들어 보기`로 들으면 무음이 건너뛰어진다. 최소 길이·여백을 바꾸면 숫자와 막대가 바로 바뀐다.
3. 만들 파일에서 `편집용 컷 목록 XML`·`무음 뺀 자막 SRT`·`무음 뺀 영상 MP4`(음성 녹음이면 `무음 뺀 음성 M4A`)를 고르고 `무음 빼고 만들기`.
   - XML·SRT 는 바로 **내보낸 파일**에 생긴다. 영상·음성은 진행률이 보이고, 끝나면 알림과 함께 목록에 들어간다.
4. 내보낸 파일에서 MP4(또는 M4A) `다시 열기` → 앱 안에서 재생되고 길이가 "뺀 뒤" 길이와 같다. `내려받기`로 받은 파일 이름이 `인터뷰_무음뺌_녹음.mp4` 다.
5. XML 을 내려받아 원본 파일과 같은 폴더에 두고 Premiere Pro(`파일 › 가져오기`) 또는 DaVinci Resolve(`File › Import › Timeline`)로 연다 → 시퀀스의 컷이 무음을 뺀 자리와 맞는다. 원본이 다른 폴더면 편집 프로그램에서 원본을 다시 연결한다.
6. 막힌 사유: 전사문이 없는 녹음은 자막이 흐리고 "아직 전사문이 없어요…" + `녹음으로 이동`. (Vercel) 긴 영상은 영상 항목이 흐리고 "서버 처리 시간 한도 … XML 컷 목록으로 편집 프로그램에서 열어 주세요".

자동 검증:

```bash
npx vitest run tests/unit/silence-plan.test.ts tests/unit/silence-cutlist.test.ts tests/unit/silence-media.test.ts
npm run build && E2E_PORT=3450 E2E_MOCK_PORT=3451 npx playwright test tests/e2e/silence.spec.ts
```

- 단위: 컷 계획(여백·최소 길이·처음/끝 무음·짧은 조각 합치기), 시각 옮기기·자막 경계, 프레임레이트 해석(NTSC), 프레임 경계, XML 구조(트랙·`in/out`·`ntsc`·`pathurl`)·음성 전용 XML, EDL 타임코드, 필터 스크립트, 시간 한도 계산.
- 실제 ffmpeg(24초 시험 음성·영상, 25fps·29.97fps): 무음 4곳 찾기·저장 재사용·준비 전 400, 컷 목록·자막·M4A(채널 유지, 길이 ±40ms, 다시 실행해도 중복 없음), MP4 길이 = 남길 길이 ±1프레임·음성/영상 차이 < 50ms·fps 유지, 예전 녹음 프레임레이트 보충·원본 없으면 30fps 가정 안내, 막힌 사유와 409, 취소 즉시 중단(임시 파일 없음), 도는 중 시간 한도.
- E2E: 분석 전·분석 후 화면, 설정 바꾸면 바로 다시 계산, 음성 → XML·SRT·M4A 만들기 → 다시 열기 재생(길이)·XML 원문·SRT 시간 당김 → 내려받기(한글 파일 이름), 영상 업로드 → 자막 막힌 사유 → 진행률 → MP4 재생(640px·17.4초)·XML 25fps, 390px 가로 넘침 0.
- `SILENCE_OTIO_DUMP=<폴더>` 로 통합 테스트를 돌리면 XML·EDL 을 남긴다. OpenTimelineIO 0.18.1(`fcp_xml`·`cmx_3600` 어댑터)로 읽어 클립 4개 · 길이 17.4초가 맞는 것을 확인했다(OTIO 는 저장소 의존성에 넣지 않음).

## 알려진 제한

- **Premiere Pro·DaVinci Resolve 에서 실제로 열어 보는 확인은 하지 않았다.** XML·EDL 은 FCP7 xmeml v5·CMX3600 규격과 OpenTimelineIO 파서로 검증했다. 음성 전용 XML 은 비디오 형식 정의만 두고 비디오 트랙은 넣지 않는다.
- EDL 원본 타임코드는 `00:00:00:00` 에서 시작한다고 본다. 카메라 파일처럼 원본에 시작 타임코드가 박혀 있으면 편집 프로그램에서 원본 타임코드 대신 파일 시작 기준으로 맞춰야 한다. 드롭 프레임(DF) 타임코드는 만들지 않는다(NDF).
- 컷 목록의 원본 경로는 파일 이름만 들어간다(`file://localhost/<이름>`). 편집 프로그램에서 원본을 다시 연결해야 할 수 있다.
- 무음 판단은 소리 크기만 본다(말·음악·잡음을 구분하지 않는다). 배경 음악이 큰 녹음은 무음이 적게 잡힌다 — 민감도를 `시끄러운 곳`으로 바꾼다.
- 무음 찾기는 받아쓰기용 음성(`audio.mp3`)으로 한다. 원본과 시작 지연이 다른 파일이면 컷이 수십 ms 어긋날 수 있다.
- 무음 뺀 영상은 다시 압축한다(H.264 CRF 20). 원본 화질 그대로 편집하려면 XML 을 쓴다. Vercel 에서는 처리 시간 한도 안에 끝나는 영상만 만든다(실제 Vercel 인코딩 속도는 측정하지 않았다 — `CUT_VIDEO_SPEED` 로 조정).
- 무음 뺀 음성·영상은 한 녹음에 한 작업씩 만든다(도는 중이면 409). 내보낸 파일은 스냅샷이라 설정을 바꾸면 다시 만들어야 한다.
