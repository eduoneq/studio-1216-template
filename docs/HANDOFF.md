# 인수인계 — 스튜디오1216 (2026-12)

이 문서는 운영 중인 스튜디오1216 의 배포 상태, 화면 개편에서 정한 기술 결정, 검증 방법, 다음에 할 일을 적습니다. 디자인 규칙 전체는 [DESIGN.md](../DESIGN.md), 제품 사실·용어는 [PRODUCT.md](../PRODUCT.md), 배포 설정은 [DEPLOY.md](DEPLOY.md)에 있습니다.

## 실사용 전환과 이전 준비 (2026-12-24)

운영을 고객 계정으로 옮기기 전에 데모·시험 자료를 걷어 냈습니다. 이전 순서는 [TRANSFER.md](TRANSFER.md).

- 운영 빌드에 데모 없음: `NODE_ENV=production` 이면 `STT_DEMO_ENABLED` 기본값이 `false`(받아쓰기 목록·설정에 데모 없음, 기본 받아쓰기 `browser`), LLM 자동 선택의 마지막 값이 `anthropic`(키가 없으면 '연결 필요'). 원고·사전 인터뷰 노트·촬영본 편집 AI 는 Claude 가 없을 때 데모 결과로 대신하지 않고 `AI_NOT_CONFIGURED`(400)로 멈춥니다(`src/lib/ai/demo-guard.ts` · `getConfig().llm.demoFallback`). `LLM_PROVIDER=demo`·`STT_DEMO_ENABLED=true` 를 직접 넣은 경우만 예외입니다. 개발(`next dev`)·단위 시험은 그대로 데모를 씁니다. Playwright 는 `next start`(운영 빌드)라 `STT_DEMO_ENABLED=true` 를 직접 넣습니다(`playwright.config.ts`).
- 관리자 안내 문구에서 'LLM_PROVIDER=demo 로 데모를 쓸 수 있어요'를 지웠습니다(`research/repo.ts`, `ai/providers/anthropic.ts`, `server/system.ts`).
- 사용 안내 영상 `public/help/tutorial.mp4`·`.webm` 과 `scripts/record-tutorial.mjs` 삭제(옛 4탭 화면·'데모 결과예요'가 찍힘). 사용 안내 대화상자·`/guide`·이용 안내의 데모 설명을 '연결 필요' 기준으로 고쳤습니다.
- 로그인 시도 제한의 주소 판단: Vercel 은 `X-Forwarded-For` 를 실제 접속 주소로 덮어쓰므로 `TRUSTED_PROXY_HOPS` 가 비어 있으면 Vercel 에서 1, 그 밖은 0(`src/lib/server/auth.ts` `trustedProxyHops`). 전에는 Vercel 에서도 0 이라 모든 접속이 한 주소로 묶여, 누군가 10번 틀리면 전원이 15분 막힐 수 있었습니다.
- 운영 자료 비움: 인터뷰 4건(모두 시험), 출연자 1명, Blob 파일 6개를 API 로 백업(GET 86건 200, Blob 6개 크기 일치)한 뒤 DELETE(200 → 404). 지운 뒤 인터뷰 0 · 출연자 0 · 신청 0 · Blob 0. 채널 3개는 기본값이라 남겼습니다. 백업은 개발사가 보관합니다.
- 사전 인터뷰 노트 카드: 화면 정보 `ai.demoFallback`(`src/lib/pre-interview/sheet.ts`)이 거짓이면(운영 빌드 + AI 없음) 정리 버튼을 막고 '노트 정리는 AI 연결 후 쓸 수 있어요'로 안내합니다. 설정의 사전 리서치 설명·사용 안내의 운영 안내 설명에서도 데모 언급을 뺐습니다.
- Postgres 끊긴 연결 다시 맺기: `src/lib/db/pg-worker.mjs` 는 연결 하나를 계속 쓰는데, 서버 쪽에서 끊기면(Neon Free 의 5분 대기, 풀러·네트워크, 서버 재시작) 다시 맺지 않아 그 인스턴스의 쿼리가 모두 실패할 수 있었습니다. 이제 `error`·`end` 로 끊김을 표시하고 다음 쿼리 전에 새로 연결합니다. 트랜잭션 밖 SELECT 는 끊김 오류면 한 번 더 보내고 쓰기는 다시 보내지 않습니다. 트랜잭션 도중 끊기면 ROLLBACK 이 올 때까지 나머지 문장을 오류로 돌려줍니다(서버가 앞부분을 이미 되돌렸으므로 나머지만 저장되는 일을 막음). 시험 `tests/unit/pg-reconnect.test.ts`(`STUDIO_PG_URL` 전용) — 고치기 전 코드에서 2건 실패, 고친 뒤 통과. Postgres 17·18.7 에서 PG 시험 9개 파일과 마이그레이션 리허설(`STUDIO_PG_UPGRADE_URL`) 통과.
- 점검(수정 후, 마지막 회차 `6e9029d` + 문서): typecheck 0 · lint 0 · 단위 74 파일 869 통과(13 건너뜀 — `STUDIO_PG_URL` 등 외부 서버 전용) · build 0 · E2E 135 통과 · 6 건너뜀(데모 모드 1·비교 캡처 2·장시간 녹음 3) · 실패 0(2026-12-24). 미리보기 실호출: 읽기 16항목(받아쓰기 목록 `openai`·`browser`, 화면 '데모' 0회, 안내 영상 404, 시험용 샘플 경로 404 등) + 시험 인터뷰 만들기→사전 인터뷰 `demoFallback:false`→연속 조회 10회→삭제 7항목 통과. 옛 DB 의 활동 기록에는 시험 인터뷰를 지운 기록('인터뷰를 지웠어요')이 남습니다 — 새 DB 로 옮기면 비어서 시작합니다. 수정 전 1회차의 f03 '커서 위치에서 나누기·합치기' 1건은 브라우저 충돌(`Target crashed`)로, 단독 재실행 12/12 통과.

## 운영 상태 (2026-12-23)

| 항목 | 값 |
| --- | --- |
| 운영 커밋 | `ce24a24` (`claude/epic-fermat-f01f5g` 빠른 전진 푸시 → Vercel 자동 배포 `dpl_7pkwUmLmfn8PvZM55KXTUSq5B9ta`, 이전 `298352b`·`dpl_3xM2KUvDX7mKn568Uvv2N4qbtVMi`) |
| 데이터베이스 | 마이그레이션 0004~0013 적용(미리보기를 처음 연 순간 같은 운영 DB 에 적용, 0012 번호 없음) |
| 환경 변수 | 2026-12-13 표와 같음 — 새로 꼭 넣어야 하는 값 없음 |
| 꺼져 있는 기능(키·연결 필요) | 구글 문서·Gmail(`GOOGLE_CLIENT_ID`·`GOOGLE_CLIENT_SECRET`), 사전 인터뷰 말로 답하기(`STT_BASE_URL`), 비주얼(Higgsfield 키). 메일 보내기는 설정 화면에서 대표님이 연결 |
| 공개 신청 받기 | `POST /api/public/apply` 열림(허용 출처 `https://studio1216.kr`, `https://www.studio1216.kr`). 출연 안내 페이지 쪽 보내기 연결은 아직 없음 |

- 미리보기 실제 호출(2026-12-23, 커밋 `019f05b`, 운영과 같은 DB): health 200(postgres), 로그인, 화면 6개 200, 개인정보 안내 'AI 처리와 국외 이전', 공개 신청 CORS(허용 출처 204 · 다른 출처 403), 채널 3개, 검수 항목 12개, 사전 리서치 웹 검색 실호출 1회(`claude-haiku-5-5`, 112초, 웹 검색 8회 · 페이지 5개 · 공개자료 40개, 질문 8개). 시험 인터뷰는 지웠습니다(DELETE 200 → 404). 활동 기록에는 '인터뷰를 지웠어요' 한 줄이 남습니다. 보호 우회 키는 쓰고 회수했습니다(남은 키 0). 시험한 미리보기 배포는 지웠습니다.
- 운영 확인(ce24a24): health 200(postgres), `/login`·`/legal/privacy`·`/legal/terms` 200, 개인정보 안내 'AI 처리와 국외 이전', 로그인 없이 `/api/projects` 401, 공개 신청 CORS 허용 출처 204 · 다른 출처 403.

## 운영 상태 (2026-12-13)

| 항목 | 값 |
| --- | --- |
| 운영 주소 | `https://studio-1216.vercel.app` |
| 배포 방식 | GitHub 기본 브랜치 `claude/epic-fermat-f01f5g` 에 푸시하면 Vercel 이 운영으로 자동 배포 |
| 함수 리전 | `sin1`(싱가포르) — 데이터베이스와 같은 지역 (`vercel.json`) |
| 데이터 | Postgres(`DATABASE_URL`) · Vercel Blob(`BLOB_READ_WRITE_TOKEN`) |
| 환경 변수(이름) | `DATABASE_URL`, `BLOB_READ_WRITE_TOKEN`, `STUDIO_PASSWORD`, `STUDIO_SESSION_SECRET`, `CRON_SECRET`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` |
| 받아쓰기 | 서버 받아쓰기 키 없음 → 담당자 브라우저의 Whisper(녹음: Base, 화상 답변: Small) |
| 정리·질문하기 | Claude `claude-haiku-5-5` (`ANTHROPIC_MODEL`) |
| 꺼져 있는 기능 | 화상 답변 AI 꼬리질문(서버 받아쓰기 키 필요), 서버 음성 질문 읽기(OpenAI TTS 키 필요), 비주얼(Higgsfield 키 필요) — 화면에 '연결 필요'로 보임 |

- 화상 답변: 서버 받아쓰기가 없으면 서버는 데모 전사를 붙이지 않습니다. 담당자가 녹음 탭의 '화상 답변'을 열어 두면 받아쓰기 전 답변을 이 브라우저가 한 번에 하나씩 Whisper Small 로 받아쓰고, 한 응답자의 답변이 모두 받아써지면 정리가 시작됩니다.
- AI 꼬리질문은 서버 받아쓰기(OpenAI 호환 STT 키)와 Claude 키가 **둘 다** 있어야 켜집니다(`src/lib/interview/live.ts` `followupReady`).
- 화상 답변 녹화 형식: 인터뷰이 브라우저가 녹화할 수 있는 형식을 WebM(VP8·Opus) → WebM → MP4(H.264·AAC) → MP4 순서로 골라 녹화합니다. WebM 을 녹화하지 못하는 브라우저(iOS 18.4 미만 Safari 등)는 MP4 로 녹화합니다. 녹화기 생성·시작이 실패하거나 허용 목록 밖 형식으로 녹화되면 다음 후보로 넘어가고, 그 기기에서 실패한 후보는 다시 시도할 때 건너뜁니다. 서버는 WebM·MP4 만 받고, 실제 녹화 형식에 맞춰 `original.webm`/`original.mp4` 로 저장합니다(`src/lib/interview/recording-format.ts`). 녹화를 지원하지 않는 브라우저에서는 '참여하기' 전에 안내가 나오고 초대 링크를 쓰지 않습니다.
- 파일 삭제: 프로젝트·녹음을 지우면 Blob 에서도 그 폴더 아래 파일을 접두사(`media/<id>/` 등)로 모두 지웁니다(`src/lib/server/storage.ts` `removeDataPath`·`removeTree`). Blob 에는 폴더가 없어 키 하나만 지우면 하위 파일이 남기 때문입니다.
- 화상 답변 재시도: 녹화 중 카메라·마이크가 끊기거나 녹화기가 스스로 멈추면 끊긴 답은 보내지 않고 '다시 시도'를 보입니다(장치를 다시 켜고 그 질문을 처음부터 녹화). 올리기·마치기 요청이 실패해 다시 누르면 이미 만든 답변 자리를 다시 쓰고, 서버의 '다 올렸어요'(`complete`)·마치기(`finish`)는 같은 요청을 두 번 받아도 같은 결과를 돌려줍니다.

## 통합·출고 전 점검 (2026-12-23)

작업자 8명(사전 리서치, 무음 빼기·촬영본 편집, 결과 전달, 녹음 길이·구글 연결, 출연 신청, 사전 인터뷰, 원고·전달, 비주얼 넓히기)의 결과를 한 갈래로 합치면서 정한 것과, 운영 배포 전에 고친 것입니다.

- 성과 기록 자리: 자료조사 시간은 준비 탭 질문지 아래, 사전 인터뷰 정리 시간은 녹음 탭 사전 인터뷰 노트 아래, 편집 시간만 정보 시트에 둡니다(`src/components/guest/guest-section.tsx`).
- 채널 정본: `channels` 표 하나. 사전 인터뷰 링크의 채널 목록도 이 표에서 읽고, 출연자에게 고른 채널 → 기본 채널 → 나머지 순으로 보입니다(`src/lib/pre-interview/channels.ts`).
- 설정 화면의 채운 보라 버튼은 '메일 연결하기' 하나 — 구글 계정 묶음 버튼은 모두 outline.
- 연락처 가림: 리서치·사전 인터뷰·원고가 같은 정규식(`src/lib/privacy/contacts.ts`)을 씁니다. `+82 10-…`, `(02) 123-4567`, `0505-…`, 대표번호(15xx·16xx·18xx)를 가리고 날짜·금액·사업자번호는 그대로 둡니다.
- 공개 신청 횟수 제한: 보낸 곳(접속 주소 해시) 한도를 먼저 보고, 그 곳이 막히면 전체 칸을 올리지 않습니다 — 한 곳이 계속 보내도 다른 신청자가 막히지 않습니다(`src/lib/pre/public-apply.ts`).
- 함수 시간: 짧던 라우트 7개(`maxDuration` 60·180)를 300으로, 리서치 `minBudgetMs`, 되살리기 한도 4번(위 DEPLOY.md '알려진 한계').
- 개인정보 처리 안내에 'AI 처리와 국외 이전'(Anthropic, 미국 — 보내는 내용·가리는 내용·웹 검색·Higgsfield 에는 영어 장면 설명만)을 더했습니다.
- 마이그레이션 리허설: 운영 스키마(0000~0003)에 행을 넣은 뒤 0004~0013 을 얹는 시험 `tests/unit/migration-upgrade-pg.test.ts`(DEPLOY.md '데이터베이스 마이그레이션'). Postgres 마이그레이션 번호 0012 는 비어 있습니다 — 파일 이름 순으로 적용하므로 빠진 번호는 문제가 되지 않습니다.
- 로컬 SQLite 주의: drizzle 의 SQLite 마이그레이터는 마지막으로 적용한 것보다 `when` 이 이른 항목을 건너뜁니다. 작업자 갈래 중간 상태로 만든 로컬 DB(`data/`)는 지우고 다시 만드세요. Postgres(`drizzle-pg`)는 파일 이름으로 적용 여부를 보므로 상관없습니다.

## 바로 녹음 (2026-12-13)

녹음 탭에 마이크로 바로 녹음하는 기능을 더했습니다. 자세한 구성은 [features/live-recording.md](features/live-recording.md)에 있습니다.

- 흐름: `바로 녹음` → 마이크 열기 → `녹음 시작` → (질문 표시 · 실시간 자막) → `녹음 마치기` → 기존 올리기 → 받아쓰기 → 전사문에 '질문' 구간 → 정리 자동 시작(그 인터뷰에 정리가 아직 없을 때만). 운영처럼 서버 받아쓰기 키가 없으면 받아쓰기는 담당자 브라우저의 Whisper 가 이어서 합니다.
- 데이터: `media_files.source`(`upload`·`live`), `media_files.live_markers`(JSON). 마이그레이션 `drizzle/0003_live_recording.sql`(SQLite)·`drizzle-pg/0003_live_recording.sql`(Postgres) — 열만 더하므로 이전 코드와 함께 돌아갑니다.
- 실시간 자막: 기기 안 인식이 되면 기본, 아니면 담당자가 켤 때만 브라우저 서버 인식(Chrome 은 Google). 개인정보 처리 안내 '보관'에 적었습니다.
- 녹음 지키기: 2초마다 IndexedDB 에 조각 저장 → 탭이 닫혀도 '올리지 못한 녹음'에서 되살림. 쓰는 중인 녹음은 Web Locks 로 표시해 다른 탭이 건드리지 않습니다.
- 길이 없는 WebM: Chrome 녹음기의 WebM 은 머리에 길이가 없어 서버가 '0.5초 미만'으로 실패시키던 것을, 길이가 없으면 스트림 복사로 끝까지 읽어 재도록 고쳤습니다(`src/lib/media/ffmpeg.ts` `measureDuration`). 화상 답변의 WebM 녹화도 같은 분석을 거치므로 함께 고쳐집니다. 이전 자동 시험은 화상 답변의 MP4 경로만 '준비 완료'까지 확인했습니다.
- 질문 구간 시각: 앞 문장이 끝난 뒤·다음 문장 시작 전으로 맞춥니다. 말하는 도중에 '이 질문으로'를 누르면 받아쓰기 문장과 겹쳐 전사문에 '앞 문장과 겹쳐요' 경고가 붙던 것을 실제 녹음 시험에서 찾아 고쳤습니다.
- 긴 녹음 점검(2026-12-23, '3~5분을 넘기면 녹음이 이어지지 않는다' 알림): 정식 Chrome 159(데스크톱)에서는 자막 켬·끔 모두 630초 녹음 → 올리기 → 준비(630.06초) → 받아쓰기 → 정리까지 끊기지 않아 재현되지 않았습니다. 휴대폰·장치 의존 원인을 막도록 고쳤습니다 — 화면 꺼짐 방지를 다른 앱에 다녀온 뒤에도 다시 요청(예전에는 한 번 놓이면 다시 요청하지 않음), 마이크가 끊기거나 녹음기가 멈추거나 조각이 12초 넘게 오지 않으면 앞부분을 저장해 올리고 새 파일(`… 이어서 2`)로 이어서 녹음, 음소거 안내, 자막에는 마이크 트랙 복제본을 넘김, 화상 답변에도 화면 꺼짐 방지·녹화 비트레이트 상한·답변 시간 안내. 화상 답변은 질문의 답변 시간(기본 90초, 최대 600초)이 끝나면 녹화가 저절로 끝나는 설계입니다. 점검표·시험 방법은 [features/live-recording.md](features/live-recording.md) '긴 녹음 점검'.
- 미리보기 실제 시험(2026-12-13, 커밋 `44253fe`, 운영과 같은 DB·Blob): 정식 Chrome + 가짜 마이크(한국어 인터뷰 음성 61초)로 `바로 녹음` → 브라우저 서버 자막(Chrome 음성 인식 실제 문장) → 질문 표시 → `녹음 마치기` → Blob 업로드 → 브라우저 Whisper Base 받아쓰기 20~25초 → 전사문 00:05 '질문' 구간(겹침 경고 없음) → 정리 자동 시작 → `ready`(provider `anthropic`, model `claude-haiku-5-5`, `isDemo=false`, 16~25초) → 새로 고침 뒤 '올리지 못한 녹음' 되살림 확인. 시험 인터뷰는 실행마다 지웠습니다(DELETE 200).

## 사전 리서치 (2026-12-23)

인터뷰 작업공간 맨 앞에 '준비' 탭을 더했습니다. 자세한 구성은 [features/research.md](features/research.md)에 있습니다.

- 흐름: 출연자 정보 → 공개자료(직접 넣은 자료 + Claude 웹 검색 결과, 한 목록 번호) → `리서치 리포트 만들기` → 리포트(요약·타임라인·확인된 사실·인터뷰 포인트·출연자에게 확인할 것·확인 필요) + 질문지(단계·근거·채택) → 승인 체크 2개. 채택한 질문만 바로 녹음·화상 답변·내보내기로 넘어갑니다.
- 데이터: 표 `research`(인터뷰당 1행). 마이그레이션 `drizzle/0004_research.sql`(SQLite)·`drizzle-pg/0004_research.sql`(Postgres, `IF NOT EXISTS`) — 표만 더합니다.
- 웹 검색은 Claude 연결에서만 됩니다(`web_search` 최대 8번·`web_fetch` 최대 6쪽). OpenAI 호환 연결은 직접 넣은 자료만으로, 데모는 AI 없이 자료 문장을 옮겨 틀만 만듭니다.
- 연락처·이메일은 AI에 보내기 전에 가립니다. 승인 읽기 함수는 `getResearchApproval(projectId)`(`src/lib/research/repo.ts`)입니다.
- 내보내기 범위 `research`를 더하면서, 내보내기 API(`src/app/api/projects/[projectId]/exports/route.ts`)의 범위 검사를 목록(`EXPORT_SCOPES`)에서 읽도록 바꿨습니다.
- 준비 탭 맨 위 ① 출연자 정보: 출연자 정보 묶음(자동 저장·동의 기록·단계·채널·안내 메일)을 정보 시트에서 준비 탭 맨 위 접는 카드로 옮겼습니다. 정보 시트에는 요약 한 줄과 `준비 탭에서 보기`만 남았고, 신청함의 확정 출연자 링크는 `?tab=prep` 으로 엽니다. 출연자 정보가 있으면 리서치 입력의 이름·주제·하고 싶은 이야기·공개 링크는 출연자 정보 값을 씁니다(`applyGuestFields`, 서버도 미리 채움·만들기 시작에서 다시 덮음, 연락처·이메일 제외).
- 성과 기록 '이번 인터뷰 자료조사에 걸린 시간 (분)'은 질문지 승인 아래로 옮겼습니다. 사전 인터뷰 정리·편집 시간은 아직 정보 시트에 있습니다.

## ⑥ 검수·내보내기 (2026-12-23)

내보내기 탭 맨 위에 '각 단계에서 승인한 결과만 내보낼 수 있습니다. 게시는 담당자가 직접 합니다.' 구역을 더했습니다. 자세한 구성·항목 등록 방법은 [features/review.md](features/review.md)에 있습니다.

- 등록부: `src/lib/review/registry.ts`. 단계마다 결과물 하나를 `registerReviewItem` 으로 등록하면 목록·저장·복사·전체 묶음·메일에 같이 나옵니다. 다른 단계(리서치 리포트·촬영 대본·질문지·사전 인터뷰 노트·컷 리스트·숏폼 후보·텍스트 원고)는 `src/lib/review/index.ts` 에 한 줄씩 붙이면 됩니다(자리 순서표는 review.md).
- 지금 등록한 항목: 정리의 요약·핵심 발언·질문지(다음 질문, 구역별 '검토 완료'가 승인), 자막 원본 타임코드·컷 반영 타임코드(승인 대상 아님 '함께 담기'). 질문지는 자리 id `questionnaire` 로 두어 사전 질문지가 생기면 같은 id 로 바꿉니다.
- 승인 확인은 서버가 합니다: 승인 전 항목은 `POST /api/projects/:id/review/export`·`/review/zip` 에서도 409.
- 저장한 파일은 기존 내보내기 경로(범위 `review`, 전체 묶음은 형식 `zip`)로 '내보낸 파일'에 남습니다. 표·열을 더하지 않아 마이그레이션이 없습니다.
- 컷 반영 자막은 마지막 무음 빼기 결과물의 설정과 저장해 둔 무음 분석으로 다시 계산합니다(ffmpeg 를 다시 돌리지 않음).
- 비주얼 연결 자리: 승인한 핵심 발언을 읽는 `listApprovedQuotesForVisuals(projectId)`(`src/lib/review/visuals.ts`)와 줄의 `비주얼 만들기` 링크(`?tab=archive#visuals`). 비주얼 구역에 `id="visuals"` 를 두면 그 자리로 옮겨 갑니다.

## 결과 전달 — 메일·공유 링크·ZIP (2026-12-23)

내보낸 파일을 메일·로그인 없는 공유 링크·ZIP 으로 건네는 기능을 더했습니다. 자세한 구성은 [features/delivery.md](features/delivery.md)에 있습니다.

- 메일: 설정 › 메일 보내기에서 대표님 메일(Gmail · 네이버 · 다음 · 직접 입력)을 앱 비밀번호로 연결합니다. 연결 확인 → 시험 메일 성공 뒤에만 저장하고, 앱 비밀번호는 DB 에 AES-256-GCM 암호문으로만 둡니다. 첨부 합계가 20MB 를 넘으면 공유 링크로 보냅니다.
- 연결 안내: `/settings?connect=mail` 을 열면 연결 대화상자가 바로 열립니다. 설정의 `연결 안내 복사`가 이 주소와 준비할 것을 글로 복사합니다.
- 공유 링크: 로그인 없이 받는 `/s/<토큰>`, 기본 7일(1·7·30일), 언제든 끊기. DB 에는 토큰 해시만 두고, 링크 주소는 만든 브라우저에만 기억합니다. 접속 비밀번호가 켜져 있어도 `/s/`·`/api/s/` 는 열립니다(`src/proxy.ts`).
- 묶어 받기: 고른 내보낸 파일을 `인터뷰이름_결과물_YYMMDD.zip` 으로(한글 이름 UTF-8 표시 0x800 · NFC · 같은 이름 ` (2)`).
- 데이터: `mail_settings`·`share_links` 표. 마이그레이션 `drizzle/0006_delivery.sql`(SQLite, journal idx 6)·`drizzle-pg/0006_delivery.sql`(Postgres, `IF NOT EXISTS`) — 표만 더하므로 이전 코드와 함께 돌아갑니다.
- 암호화 키: `MAIL_SECRET_KEY` > `STUDIO_SESSION_SECRET` > `STUDIO_PASSWORD` 순. 운영에는 `STUDIO_SESSION_SECRET` 이 있어 추가 설정 없이 연결할 수 있지만, 그 값을 바꾸면 메일을 다시 연결해야 하므로 `MAIL_SECRET_KEY` 를 따로 넣어 두는 것을 권합니다.
- 시험: 실제 로컬 SMTP 서버(`tests/mocks/smtp.ts`)로 단위·E2E 를 돌립니다. 실제 Gmail·네이버·다음 발송은 자동 시험에 없습니다(아래 다음에 할 일).

## 정한 것

| # | 결정 | 어디에 반영 |
| --- | --- | --- |
| 1 | 화면 구성은 작업 순서 탭 4개(녹음 · 전사문 · 정리 · 내보내기). 예전 탭 주소(`?tab=qa·visuals·interview·overview`)는 별칭으로 계속 동작 | `src/lib/client/workspace-nav.ts`, `src/components/project/workspace.tsx` |
| 2 | 작업공간 머리는 한 줄(뒤로 · 제목 · 상태 칩 하나 · 정보 · 다음 할 일). 진행 6단계 표시는 상태 칩으로 대체 | `src/lib/client/project-stage.ts` |
| 3 | 화면 말투는 해요체, 화면 용어는 PRODUCT.md 용어집. 서버 오류 문구도 같은 기준(기술 내용은 접힌 '기술 상세'로) | `src/lib/**/errors.ts`, 각 화면 |
| 4 | 주 색 #7A3BFF 는 주요 행동·선택·재생 진행에만. 데모·연결 필요 안내는 중립 면 + 아이콘 | DESIGN.md |
| 5 | 지금 재생 중인 문장의 면은 브랜드 토큰 '재생 중 문장 강조'(#FDE68A 계열). 어두운 화면은 중립 면 한 단계(`--now-row`, `--now-region`) | `src/app/globals.css` |
| 6 | 시그니처는 로고의 캡슐 막대: 처리 중(받아쓰는 중·정리하는 중)일 때만 움직이고, 재생 중에는 음량을 따른다. 움직임 줄이기 설정이면 멈춤 | `src/components/common/capsule-bars.tsx`, `src/components/editor/player.tsx` |
| 7 | 핵심 발언의 따옴표는 로고 심볼의 따옴표 벡터 | `src/components/common/logo-quotes.tsx` |
| 8 | 커버 사진은 빈 화면·로그인·정보 시트·비주얼에만. 인터뷰 목록·홈에는 담당자가 고른 커버가 있을 때만 작은 썸네일(16:9) | `src/components/projects/cover-thumb.tsx` |
| 9 | 장식 영상(배경 루프)은 쓰지 않는다. 처리 중 표시는 코드로 그린 캡슐 막대 | `src/lib/brand.ts` |
| 10 | 앱 안 Higgsfield 생성(커버·카드 배경)의 기본 스타일도 같은 세계(연한 회색 스튜디오 + 보라 사물 하나) | `src/lib/higgsfield/prompts.ts`, `models.ts` |
| 11 | 서버 받아쓰기가 없을 때도 '올리면 바로 받아쓰기': 녹음 준비가 끝나는 순간 이 탭의 브라우저 Whisper 가 시작(한 번에 하나씩, 작업공간 어느 탭에서든 이어짐) | `src/components/stt/browser-auto.ts` |
| 12 | 상태 칩은 '녹음 준비 중'(올리기·분석)과 '받아쓰는 중'(받아쓰기 작업)을 나눠 셈 | `src/lib/projects/repo.ts`, `src/lib/client/project-stage.ts` |
| 13 | 바로 녹음은 기존 올리기·받아쓰기를 그대로 쓰고, 출처(`source=live`)와 질문 표시만 더한다. 정리는 받아쓰기가 끝나면 정리가 없을 때만 자동으로 시작 | `src/lib/media/live.ts`, `src/components/live/use-live-uploads.ts` |
| 14 | 실시간 자막은 미리보기(저장 안 함). 기기 안 인식 우선, 브라우저 서버 인식은 담당자가 켤 때만 | `src/lib/live/captions.ts`, `src/app/legal/privacy/page.tsx` |
| 15 | 바로 녹음은 한 번에 하나. 녹음 상태는 탭을 옮겨도 이어지고, 다른 화면에서는 오른쪽 아래 작은 표시로 보인다 | `src/components/live/live-session.ts`, `live-pill.tsx` |
| 16 | 탭은 5개(준비 · 녹음 · 전사문 · 정리 · 내보내기). 처음 열리는 탭은 녹음 그대로 | `src/lib/client/workspace-nav.ts` |
| 17 | 사전 리서치 수집은 Claude 내장 웹 검색·페이지 읽기로 한다(기획의 AgentReach 수집 단계는 로컬 CLI라 서버에서 실행할 수 없어 같은 단계를 이 도구로 구현). 운영 모델·effort 설정은 그대로 | `src/lib/research/claude.ts` |
| 18 | 수집 호출과 정리 호출을 나누고, 출처 번호는 실제 공개자료에만 붙인다. 출처 없는 문장은 '확인 필요'로 | `src/lib/research/organize.ts` |
| 19 | 직접 넣은 자료와 웹 결과는 한 목록 번호(직접 1..M, 웹 M+1..). 웹 검색이 없어도 직접 넣은 자료만으로 리포트를 만든다 | `src/lib/research/shared.ts`, `job.ts` |
| 20 | 리포트·질문지 승인은 따로, 승인 시각을 저장하고 고치면 그 부분 승인이 풀린다. 다른 기능에는 채택한 질문만 넘긴다 | `src/lib/research/repo.ts`, `src/components/live/use-live-questions.ts` |
| 21 | 데모는 웹 검색 없이 직접 넣은 자료의 문장을 그대로 옮기고 질문은 틀로 만들며 '데모'로 표시한다 | `src/lib/research/demo.ts` |

## 배포 수정 (2026-12-03)

Vercel 배포에서 녹음을 올리면 분석·오디오 추출이 'FFmpeg 설정 필요'로 실패하고, 화면마다 수 초씩 걸리던 문제를 고쳤습니다.

| 원인 | 수정 | 어디에 |
| --- | --- | --- |
| `config.ts` 가 `ffmpeg-static`·`ffprobe-static` 을 변수 이름으로 `require` 해서, 빌드의 파일 추적이 패키지와 바이너리를 함수에 넣지 않음 | API 라우트에 두 바이너리(리눅스 x64)를 명시적으로 포함. 패키지 해석이 실패해도 함수 루트 `node_modules` 의 고정 경로로 찾음 | `next.config.ts`, `src/lib/server/config.ts` |
| npm 12 는 `allowScripts` 승인이 없는 의존성 설치 스크립트를 실행하지 않음 | `allowScripts` 에 `ffmpeg-static`·`better-sqlite3`(설치 버전 고정) | `package.json` |
| 함수 리전이 기본값 `iad1`(미국 동부)이고 데이터베이스는 싱가포르 — 쿼리마다 왕복이 쌓임 | `regions: ["sin1"]`. API 응답 약 7초 → 약 0.2초(리전별 실측은 DEPLOY.md) | `vercel.json`, `docs/DEPLOY.md` |
| 화상 답변 녹화가 서버 받아쓰기 없이 데모 전사로 처리되고, 그 내용으로 정리가 만들어짐 | 데모 전사는 `STT_DEFAULT_PROVIDER=demo` 배포에서만. 브라우저 받아쓰기 결과에도 질문 구간과 정리 자동 시작을 연결 | `src/lib/interview/live.ts`, `src/lib/stt/service.ts`, `src/components/interview/use-answer-transcription.ts` |

## 브랜드 이미지

- 커버 8장(`public/brand/covers`)과 로그인 세로 사진(`public/brand/login-portrait.webp`)은 Higgsfield 로 만들었습니다. 모델·원본 파일·생성 프롬프트는 `public/brand/manifest.json` 과 각 파일 옆 `.json` 에 있습니다(비밀값 없음).
- 다시 만들기: `npm run brand:build` (`scripts/build-brand-assets.mjs`, cwebp 또는 ffmpeg 필요).

## 검증 방법

```bash
npm run typecheck
```

```bash
npm test
```

```bash
npm run build && npm run test:e2e
```

- 단위 테스트 중 `g1-media-formats` 일부는 테스트용 샘플을 만들 때 ffmpeg 의 libvorbis·libvpx·libwebp 인코더를 씁니다. 이 인코더가 없는 ffmpeg(예: Homebrew 기본 빌드)에서는 4건이 실패하고, `ffmpeg-static`(의존성에 포함) 또는 Docker 이미지의 ffmpeg 로는 통과합니다.
- 배포 뒤에는 DEPLOY.md 의 '배포 후 확인할 것'을 따라 녹음 하나로 올리기 → 받아쓰기 → 정리 → 내보내기를 확인합니다.
- 화면 확인: 화면을 바꾸면 README 의 '화면' 이미지를 함께 갱신합니다. 사용 안내 영상(`public/help/tutorial.*`)과 녹화 스크립트는 옛 화면·데모 결과가 찍혀 있어 2026-12-24 에 지웠습니다. 사용 안내는 대화상자의 글 안내와 `/guide` 로 합니다.

## 다음에 할 일

- 운영 이전: [TRANSFER.md](TRANSFER.md) 1~12단계. 앱 주소(하위 도메인) 이름이 정해지면 DEPLOY.md '사용자 지정 도메인'으로 붙입니다.
- 사전 리서치: 실제 웹 검색 리포트는 2026-12-23 미리보기에서 확인했습니다(위 운영 상태). 다음 실제 사용 때 활동 기록 `리서치 리포트를 만들었어요 · … · Claude 토큰 입력 N · 출력 M` 으로 한 번의 사용료(웹 검색 0.01달러씩 + 토큰)를 계산해 화면 문구를 다시 볼지 정합니다.
- 구글 문서·Gmail: 구글 클라우드에서 OAuth 클라이언트를 만들어 `GOOGLE_CLIENT_ID`·`GOOGLE_CLIENT_SECRET` 을 넣으면 켜집니다([features/google.md](features/google.md) 2장 — 외부 + 프로덕션 게시 권장, 시험 상태는 7일 만료).
- 출연 안내 페이지(studio1216.kr)의 신청서를 `POST /api/public/apply` 로 보내도록 연결합니다([features/guests.md](features/guests.md) '공개 신청 받기' 예시). 이 저장소에는 그 페이지가 없습니다.
- 서버 받아쓰기 키(OpenAI 호환 — OpenAI, 또는 무료 한도가 있는 Groq) 연결: 탭을 닫아도 받아쓰기가 이어지고, 화상 답변의 AI 꼬리질문이 켜집니다.
- Higgsfield 키 연결: 내보내기 탭 아래 비주얼(커버·핵심 발언 카드·짧은 영상)이 켜집니다.
- 실제 인터뷰 녹음으로 화면 문구·정리 결과 확인 후 필요한 문구만 다듬기.
- 화상 답변을 실제 기기에서 한 번씩 확인: iPhone(iOS 18.4 미만이면 MP4 녹화), Android Chrome, 카카오톡 앱 안 브라우저. 자동 시험은 브라우저 흉내(MediaRecorder 대체)로만 했습니다.
- 바로 녹음을 실제 기기에서 확인: 담당자 컴퓨터 Chrome(기기 안 한국어 자막 내려받기 — 이 맥의 Chrome 에서는 내려받기가 끝나지 않아 미확인, 그 경우 서버 자막 스위치로 대신), Safari, 휴대폰 브라우저. 자동 시험은 가짜 마이크와 음성 인식 흉내로 했습니다.
- AI 꼬리질문을 켤 때: `src/lib/interview/live.ts` 의 Claude 호출은 주소가 `https://api.anthropic.com` 으로 고정되어 `ANTHROPIC_BASE_URL` 을 따르지 않습니다(정리·질문하기는 SDK 가 따름).
- 메일 연결을 실제 계정으로 한 번 확인: 설정 › 메일 보내기에서 Gmail 또는 네이버를 연결해 시험 메일이 오는지 보고, 내보낸 파일 하나를 자기 주소로 보내 첨부가 열리는지 확인합니다(자동 시험은 목 SMTP). 운영에 `MAIL_SECRET_KEY` 를 넣는 것도 함께 정합니다.
- 묶어 받은 ZIP 을 Windows 탐색기에서 풀어 한글 이름이 그대로인지 한 번 확인합니다(자동 시험은 ZIP 의 UTF-8 표시와 파이썬 `zipfile` 로 확인).

## 무음 빼기 (2026-12-23)

내보내기 탭에 '무음 빼기'를 더했습니다(과업2 불필요 구간 제거). 자세한 구성은 [features/silence.md](features/silence.md)에 있습니다.

- 흐름: 녹음 고르기 → 민감도(-40·-35·-30dB)·최소 무음 길이·남길 여백 → `무음 찾기`(서버 `silencedetect`, 민감도별로 저장) → '무음 N곳 · X 줄어요' + 구간 막대 + `들어 보기` → 만들 파일 고르기 → `무음 빼고 만들기` → '내보낸 파일'.
- 결과물: 편집용 컷 목록 XML(FCP7 xmeml v5 — Premiere Pro·DaVinci Resolve 가져오기)·EDL(CMX3600), 무음 뺀 자막 SRT·VTT(바로 만듦), 무음 뺀 음성 M4A·영상 MP4(작업 `media_cut`). OpenCut 은 공식 가져오기 형식이 확인되지 않아 표준 컷 목록만 만듭니다.
- 데이터: `media_files.frame_rate`(새 업로드는 녹음 준비 때 저장, 예전 녹음은 컷 목록·영상을 만들 때 원본을 다시 읽어 채움)·`media_files.silence_cache`(JSON). 마이그레이션 `drizzle/0005_silence.sql`·`drizzle-pg/0005_silence.sql` — 열만 더합니다. 내보낸 파일 범위 `cut`, 형식 `xml`·`edl`·`m4a`·`mp4` 추가.
- Vercel: 영상은 시작 전 예상 시간이 `CUT_VIDEO_MAX_SECONDS`(기본 200초)를 넘거나 원본이 `CUT_VIDEO_SOURCE_MAX_MB`(기본 200MB)보다 크면 만들지 않고 'XML 컷 목록으로 편집 프로그램에서 열어 주세요'로 안내합니다. 도는 중에도 실제 속도로 다시 계산해 넘을 것 같으면 바로 멈추고 실패합니다(재시도 없음). Docker 는 기본 한도가 없습니다.
- 확인할 것: XML·EDL 을 Premiere Pro·DaVinci Resolve 에서 실제로 열어 보기(자동 시험은 OpenTimelineIO 0.18.1 파서로만 확인), 운영(Vercel)에서 짧은 영상 하나로 MP4 를 만들어 실제 인코딩 속도를 재고 `CUT_VIDEO_SPEED` 조정, Safari 에서 '다시 열기' 재생.

## 구글 계정 연결 (2026-12-23)

설정 › 연결 상태에 '구글 계정' 묶음을 더했습니다. 대표님 구글 계정을 연결해 두면 원고를 구글 문서로 만들고 편집 권한을 나누고, PDF 를 붙여 Gmail 로 보내거나 임시보관함에 넣습니다. 자세한 구성은 [features/google.md](features/google.md)에 있습니다.

- 흐름: `구글 계정 연결` → 구글 동의 화면(OAuth 2.0, state·PKCE S256) → `/api/settings/google/callback` → refresh token 을 AES-256-GCM 으로 암호화해 저장 → `연결됨`. 상태는 `개발자 설정 필요`·`연결 필요`·`연결됨`·`다시 연결 필요`. 바로 가기 `/settings?connect=google`, 대표님께 보낼 3줄 안내는 `연결 안내 복사`.
- 원고 화면은 `src/lib/google/delivery.ts` 의 `googleDeliveryCapabilities()`·`deliverScriptViaGoogle()` 를 부릅니다(결과 기록 문구 포함).
- 데이터: 표 `google_accounts`(마이그레이션 `drizzle/0011_google.sql`·`drizzle-pg/0011_google.sql`).
- 해야 할 일: 구글 클라우드에 OAuth 클라이언트를 만들고 `GOOGLE_CLIENT_ID`·`GOOGLE_CLIENT_SECRET` 을 Vercel 에 넣기(2장 — 동의 화면은 외부 + **프로덕션**, 시험 상태는 7일마다 만료). 대표님 계정으로 실제 연결 → 문서·공유·PDF·임시보관함 한 번 확인. `gmail.compose`(제한 범위)가 미인증 앱에서 막히면 `GOOGLE_GMAIL_SCOPE=send`.

## 출연 신청 · 출연 확정 · 출연자 정보 (2026-12-23)

출연 신청서를 넓히고(이메일 · 공개 링크 · 채널), 신청함에서 출연 확정(채널 고르기)으로 인터뷰와 출연자 정보를 만들며, 성과 기록(분)을 홈의 진행 현황 · % 단축으로 보여 줍니다. 다른 주소의 출연 안내 페이지는 공개 신청 받기(`POST /api/public/apply`)로 신청서를 보낼 수 있습니다. 자세히: [docs/features/guests.md](features/guests.md).

- 표: `drizzle/0007_guests.sql`(SQLite) · `drizzle-pg/0007_guests.sql`(Postgres) — 열 · 표 추가만, 채널 3개 기본값은 여러 번 적용해도 그대로입니다.
- 환경 변수: `APPLY_ALLOWED_ORIGINS`(비우면 studio1216.kr 두 주소).
- 채널 `booktalk` · `woorijip` 의 주소용 이름과 빈 문의 메일은 임시값입니다. 확정되면 설정 › 채널에서 문의 메일을 적습니다.
- 확정 안내 메일: 설정 › 메일 보내기로 연결했으면 확정 화면과 출연자 정보의 `안내 메일`에서 바로 보냅니다(`POST /api/projects/:id/guest/confirm-mail`). 연결 전이면 메일 보내기 화면과 같은 안내와 `설정에서 연결하기`를 보이고, 문구 복사는 그대로 됩니다. 보낸 기록은 활동 기록(`mail.sent`, 가린 주소)에 남습니다. 표 추가는 없습니다.
- 단계 자동 전환(앞으로만): 화상 답변 `마치기` · 답변 녹화 받아쓰기 끝 → 원고·촬영, 검수 전체 묶음 저장 · 승인 결과 메일 → 완료. 손으로 고른 뒤 단계는 되돌리지 않습니다. 거는 곳은 `src/lib/guests/auto-stage.ts` 를 부르는 네 곳입니다(기능 문서 표).

다음에 할 일:

- 실제 메일 서비스(Gmail 앱 비밀번호 · 네이버 SMTP)로 확정 안내 메일을 한 번 보내 받은편지함에서 확인하기(시험은 시험용 SMTP로만 했음).
- 사전 인터뷰 정리 시간(성과 기록 `pre_interview`)을 사전 인터뷰 노트 카드 아래로 옮기기(출연자 정보와 자료조사 시간은 준비 탭으로 옮겼음).
- 출연 안내 페이지(다른 주소)의 신청서를 공개 신청 받기 형식에 맞춰 연결하고, 운영 주소에서 허용 출처 · 횟수 제한을 한 번 확인하기.

## 사전 인터뷰 (2026-12-23)

출연자가 촬영 전에 자기 휴대폰에서 질문에 글이나 말로 답하는 '사전 인터뷰'를 더했습니다. 자세한 동작·API·검수 방법은 [docs/features/pre-interview.md](features/pre-interview.md).

- 담당자: 녹음 탭 아래 인터뷰 영역에 방식 전환(`사전 인터뷰` | `화상 답변`, 기본 화상 답변). 질문 넣기 → 검수 체크 → 채널(하고잡·북톡·우리집인테리어) → 출연자 전용 링크(`/i/<토큰>?ch=<채널>`) → 답변 현황 → `전체 요약·핵심 발언 정리` → 승인 → .md·.docx.
- 출연자: 같은 `/i/<토큰>` 주소가 방식(`mode`)을 읽어 사전 인터뷰 화면을 엽니다. 자동 저장·이어 하기, 말로 답하기(받아쓰기만, 녹음 파일은 남기지 않음), AI 꼬리 질문, 확인(원고 받을 이메일), 완료.
- 데이터: 마이그레이션 0008(열·표 추가만). 화상 답변은 `mode = 'video'` 세션만 다룹니다.
- 다른 단계가 읽는 것: `getPreInterviewApproval(projectId)`(노트 승인 여부), `listPreInterviewQuotesForVisuals(projectId)`(승인한 노트의 핵심 발언·화자).
- 연결(후속): 준비 탭 질문지 가져오기(채택한 질문만, 승인 전이면 안내)·노트의 추가 질문을 질문지에 넣기(질문 직접 추가 모양, 질문지 승인 풀림), 안내 메일 실제 보내기(설정 › 메일 보내기 연결, 보내면 단계 3), 출연자 정보 이름·이메일 미리 채움, 노트 카드 승인 아래 성과 기록 '사전 인터뷰 정리에 걸린 시간 (분)'(정보 시트에서는 그 칸만 뺌). 채널은 channels 표(설정 › 채널)에서 읽습니다.
- Postgres: 빈 DB 에 `drizzle-pg` 0000~0011 을 적용한 뒤 `tests/unit/pre-interview-pg.test.ts` 와 `pg-roundtrip` 등 PG 시험이 통과했습니다(로컬 Postgres 17).

다음에 할 일:

- 실제 휴대폰(iPhone Safari, Android Chrome, 카카오톡 앱 안 브라우저)에서 말로 답하기·자동 저장·이어 하기 확인. 자동 시험은 데스크톱 Chrome 가짜 마이크로만 했습니다.
- 실제 메일 계정(Gmail·네이버·다음)으로 안내 메일을 한 번 보내 받은편지함에서 링크가 눌리는지 봅니다. 자동 시험은 시험용 SMTP 로만 했습니다. 글 메일이라 HTML 본문 속 주소는 메일 앱의 자동 링크에 기댑니다.
- 출연자가 받는 원고 메일(`buildResultMailPreview`)은 아직 보내지 않습니다. 원고·전달 기능의 보내기에 이을지 정해야 합니다.

## ④ 원고·전달 (2026-12-23)

정리 탭 아래에 `원고·전달` 묶음을 더했습니다. 자세한 내용은 [docs/features/script.md](features/script.md).

- 사전 인터뷰 자료(질문지·화상 답변·전사문·정리)로 촬영 대본과 인터뷰 기사 초안을 만듭니다(작업 종류 `script`). Claude 가 아니면 실제 답변만 인용하는 데모 뼈대.
- 인용은 원문과 대조해 맞지 않으면 따옴표를 빼고 '(확인 필요)'. 피드백 반영 때 사람이 고친 줄은 지시에 넣고, 결과에서 바뀌면 되돌립니다.
- 원고는 자동 저장, 원고를 고치면 승인이 풀립니다. 승인한 원고만 DOCX 로 내려받습니다(내보내기 범위 `script`).
- 보내기: 구글 계정을 연결하면 구글 문서(편집 권한 공유)와 Gmail(문서 PDF 첨부 + 링크, 임시보관함·바로 보내기), 메일 연결(SMTP)만 있으면 DOCX 첨부로 바로 보내기. `src/lib/script/bridges.ts` 가 두 길을 `deliveryCapabilities()` 한 모양으로 묶습니다. 중간에 실패하면 한 일만 기록합니다.
- 검수 등록부 항목 `script.draft`(순서 200, 묶음 '준비', 두 원고 Markdown)를 등록했습니다.
- 표 `scripts`·`delivery_logs` (마이그레이션 0010, SQLite·Postgres). `scripts` 에 만든 구글 문서 열(`google_doc_id`·`google_doc_url`·`google_doc_approved_at`)이 있습니다.

다음에 할 일

- 출연자 정보·채널·준비 탭 채택 질문(단계 꼬리표)·사전 인터뷰 노트가 생기면 `loadScriptInputs`(`src/lib/script/bridges.ts`)에서 그 데이터를 읽게 바꿉니다. 지금은 채널·노트가 '아직 없어요'로 보입니다.
- 비주얼 만들기 링크는 `?tab=archive#visuals` 입니다. 내보내기 탭 비주얼 묶음에 `id="visuals"` 가 없어 위치로 내려가지는 않습니다(`?tab=visuals` 는 비주얼을 펼친 채 엽니다).
- 실제 Claude(운영 모델)로 원고 한 번 만들어 문구·길이를 확인합니다. 자동 시험은 목 Claude 로만 했습니다.
- 실제 구글 계정·메일 계정으로 원고를 한 번 보내 봅니다. 자동 시험은 가짜 구글 서버와 시험용 SMTP 로만 했습니다.
- 메일에서는 같은 승인의 문서를 다시 공유하지 않습니다. 문서를 만든 뒤 받는 사람을 바꿨으면 `구글 문서 다시 공유하기`를 눌러야 새 사람에게 권한이 갑니다.

## 촬영본 편집 AI (2026-12-23)

내보내기 탭의 '무음 빼기' 섹션을 '촬영본 편집'으로 넓혔습니다(탭 구성은 그대로). 자세한 구성은 [features/footage-edit.md](features/footage-edit.md)에 있습니다.

- 흐름: 자막 줄 목록(전사문 기본, SRT·VTT·클로바노트·Whisper·시간 붙은 텍스트 불러오기·붙여 넣기) → 숫자 4칸 → `불필요 구간 찾기`(AI가 줄 번호와 사유만 고르고 서버가 번호를 검사) → 줄을 눌러 유지/삭제 → `컷 구간을 확인했고 승인합니다` → 파일 만들기(`무음만`·`줄 삭제만`·`둘 다`) → 컷 목록·컷 리스트 CSV·원본 시간 자막·컷 반영 자막·음성·영상. `하이라이트 찾기` → 숏폼 후보(구간 재생, 승인 뒤 후보마다 M4A·MP4), `텍스트 원고 만들기` → 블로그·뉴스레터·스레드(고쳐 저장, 409 충돌 규칙, 전사에 없는 숫자·이름은 '확인 필요'). 승인 체크 3개는 시각을 남기고 내용이 바뀌면 풀립니다.
- AI: 정리 초안과 같은 `send()` + 구조화 출력, 모델·effort 는 설정 그대로. 키가 없거나 데모 제공자면 규칙으로 만들고 `데모`·`데모 규칙`으로 표시합니다. 작업 종류 `edit_ai`(2번까지 시도).
- 데이터: 표 `media_edits`(녹음당 1행). 마이그레이션 `drizzle/0009_media_edits.sql`(journal idx 9)·`drizzle-pg/0009_media_edits.sql` — 표와 색인만 더합니다. 내보낸 파일 형식 `csv` 추가.
- 다음 단계가 읽는 함수: `getEditApproval(projectId)`(승인 상태) · `buildEditDeliverables(mediaId)`(검수·내보내기 묶음) · `listEditForVisuals(projectId)`(비주얼용 숏폼 후보·블로그 제목). 화면의 `비주얼 만들기`는 `?tab=archive#visuals` 링크 자리이고 Higgsfield 를 직접 부르지 않습니다.
- 함께 바뀐 동작: '둘 다'에서 지운 줄 옆 무음에 남던 여백 조각(말소리 없음)도 뺍니다. 숏폼 후보 안의 삭제 줄은 숏폼 파일에서 뺍니다. 무음만(예전 동작)의 결과·파일 이름은 그대로입니다.
- 확인할 것: 운영 키로 실제 촬영본 1건에 `불필요 구간 찾기`·`하이라이트 찾기`·`텍스트 원고 만들기`를 돌려 사유·후보·원고 품질 보기(자동 시험은 목 서버), 실제 프리미어·클로바노트·Whisper 내보내기 파일로 불러오기 확인, PG 운영 DB 에 0009 적용 확인.

## 비주얼 넓히기 — 숏폼 표지·세로 카드·기사 대표 이미지·세로 숏폼 (2026-12-23)

내보내기 탭 아래 비주얼 섹션에 탭 3개(숏폼 표지 · 기사 대표 이미지 · 세로 숏폼)와 핵심 발언 카드의 9:16 스토리판을 더했습니다. 자세한 구성은 [features/higgsfield.md](features/higgsfield.md)의 §1·§11 에 있습니다.

- 새 종류: `shortform_cover`(9:16 배경 + 브라우저에서 채널 이름·제목·워드마크 합성 → PNG 1080×1920), `quote_card_story`(9:16 카드 PNG 1080×1920), `article_hero`(16:9·1:1 두 장, 글자 없음), `shortform_vertical`(영상 녹음 구간 → 1080×1920 MP4). 모션 클립은 새 종류 없이 세로 원본을 받습니다.
- Higgsfield 공개 API 확인(2026-12-23): 영상 reframe·upscale 이 없습니다. 세로 숏폼은 이 서버의 ffmpeg '기본 변환'(가운데 자르기·종이색 여백)으로 만들고 화면에 `기본 변환`으로 표시합니다. 이미지→영상(Seedance 2.0)에는 화면비 필드가 없어, 세로 원본을 넣었을 때 결과가 세로인지는 실제 계정으로 확인해야 합니다.
- 출처: `src/lib/higgsfield/sources.ts` 가 세 출처를 읽습니다 — 정리 핵심 발언(`listApprovedQuotesForVisuals`, 승인 전이면 정리 초안), 사전 인터뷰 노트(`listPreInterviewQuotesForVisuals` + `getPreInterviewApproval`, 승인한 노트만), 원고(`listScriptForVisuals` + `getScriptApproval` — 기사 제목·부제와 원문 대조를 통과한 인용, 승인 전 원고도 보임). **승인한 출처가 먼저** 오고, 화면 묶음 이름에 출처 이름과 승인 상태(`검토 완료`·`승인 완료`·`승인 전`)를, 생성 기록에 `출처 …`를 보입니다. 원고 인용은 새 출처 종류 `script_quote` 입니다. 숏폼 후보는 촬영본 편집의 `listEditForVisuals` + `getEditApproval` 을 읽습니다(출처 id `<녹음 id>:<후보 id>`, 묶음 이름 `촬영본 편집 숏폼 후보 · 승인 완료/승인 전`).
- 채널: `channels` 표(설정 › 채널)가 정본입니다(`src/lib/higgsfield/channels.ts`). 이름은 표에서, 소품·채널 사진은 slug 로 `channel-style.ts` 의 레시피(하고잡·북톡·우리집인테리어)에서 맞춥니다. 레시피가 없는 새 채널은 이름만 쓰고, 숏폼 표지·기사 대표 이미지의 처음 채널은 출연자의 채널(`getGuest(projectId).channelId`)입니다. 채널 사진 `public/brand/channels/`(없으면 기존 브랜드 사진으로 대체), 채널 이름은 글자로만 넣습니다.
- 데이터: 마이그레이션 `drizzle/0013_visuals_more.sql`·`drizzle-pg/0013_visuals_more.sql` — `visuals.source_kind · source_id · channel` 열만 더합니다. 새 환경 변수는 없습니다.
- 검수 화면의 '비주얼 만들기' 링크(`?tab=archive#visuals`)로 들어오면 비주얼 섹션(`id="visuals"`)이 펼쳐지고 그 자리까지 내려갑니다.
- 확인할 것: 실제 Higgsfield 키로 숏폼 표지(Recraft 9:16)·기사 1:1·세로 원본 모션을 한 번씩 만들어 결과 크기와 `/estimate` 금액 확인(자동 시험은 목 서버), 운영(Vercel)에서 영상 녹음 하나로 세로 숏폼을 만들어 200초 안에 끝나는지 확인.
- 촬영본 편집의 블로그 원고 제목·부제(`listEditForVisuals` 의 `article`)를 기사 대표 이미지 출처로 이을지 정하기(지금은 ④ 원고·전달의 기사 초안만).
