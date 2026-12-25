# 스튜디오1216 Vercel 배포

이 문서는 클라이언트가 앱을 **Vercel 프로젝트 하나**로 받아 실제로 쓰게 할 때 필요한 설정만 적습니다. 로컬·Docker(SQLite + 디스크)는 그대로 동작하고, Vercel 에서는 Postgres 와 Blob 이 필수입니다.

## 어떻게 나뉘는가

| 구성 | 어디에 | 이유 |
| --- | --- | --- |
| Next.js 앱 | Vercel | 화면과 API |
| Postgres | Neon 또는 Supabase | 서버리스에는 SQLite 파일이 남지 않음 |
| 파일 | Vercel Blob (비공개) | 함수 요청 본문 한도는 약 4.5MB. 인터뷰 원본은 브라우저가 Blob 으로 직접 업로드 |
| 음성 인식 | OpenAI `whisper-1` (또는 Groq, 또는 따로 띄운 `stt-server`) | Vercel 함수가 HTTP 로 호출. `stt-server` 는 Vercel 안에 넣지 않음 |
| 정리·질문하기 | Anthropic Claude, 또는 OpenAI 호환 LLM | 운영 빌드에서 키가 없으면 **연결 필요**로 멈춤(데모 결과로 대신하지 않음) |
| 작업 실행 | 응답 후 `after()` + 하루 1회 cron | 상시 프로세스가 없음. 긴 받아쓰기는 함수 시간 한도 안에서 이어 가고, 끊기면 다음 요청이 재개 |

FFmpeg 는 의존성 `ffmpeg-static`·`ffprobe-static` 으로 리눅스 바이너리를 함수에 넣습니다. 시스템 패키지를 따로 설치하지 않습니다.

## Vercel 프로젝트 설정

| 항목 | 값 |
| --- | --- |
| Framework preset | Next.js |
| Root directory | 저장소 루트 (`.`) |
| Install command | `npm ci` |
| Build command | `npm run build` (`next build`) |
| Output directory | 비움 (Next.js 기본값). `NEXT_OUTPUT=standalone` 은 Docker 용이므로 Vercel 에는 넣지 않음 |
| Node.js | 22.x |
| Function max duration | `vercel.json` 이 API 라우트에 **300초**. 운영은 **Pro 팀**에 둡니다 — Hobby 는 약관(4조)상 개인·비상업 용도만 허용하고, GitHub 조직 소유 비공개 저장소를 배포하지 못합니다(2026-12-24 Vercel 문서 확인) |
| Cron | `vercel.json` 의 `/api/cron/jobs`, 매일 03:00 UTC. Hobby 도 하루 1회는 허용. 작업의 주 경로는 cron 이 아니라 업로드·화면 요청 직후의 `after()` |
| Function region | `vercel.json` 의 `regions` — **`sin1`(싱가포르)**. 데이터베이스와 같은 지역에 둡니다 |

**함수 리전은 데이터베이스 리전과 맞춥니다.** 앱은 쿼리마다 함수와 Postgres 사이를 한 번씩 오가므로, 둘이 멀면 화면 하나에 수 초가 쌓입니다. 2026-12-03 같은 DB 로 리전만 바꿔 잰 값(로그인 후 API 응답, 3~4회 평균):

| 함수 리전 | 인터뷰 목록 `/api/projects` | 홈 요약 `/api/dashboard` |
| --- | --- | --- |
| `iad1` (미국 동부, Vercel 기본값) | 약 6.8초 | 약 7.4초 |
| `hnd1` (도쿄) | 약 2.2초 | 약 2.4초 |
| `icn1` (서울) | 약 1.9초 | 약 2.1초 |
| `sin1` (싱가포르) | 약 0.2초 | 약 0.2초 |

데이터베이스를 다른 지역에 새로 만들면 `regions` 도 그 지역의 Vercel 리전으로 바꾸세요.

## 환경 변수

모두 서버 전용입니다. `NEXT_PUBLIC_` 로 만들지 마세요. Vercel 에서는 Production / Preview 에 넣고 다시 배포합니다.

### 필수 (Vercel 에서 핵심 흐름을 실제로 돌리려면)

| 이름 | 필수 | 용도 | 어디서 |
| --- | --- | --- | --- |
| `DATABASE_URL` | Vercel 필수. 로컬은 생략(SQLite) | Postgres 연결 문자열. 스키마는 첫 요청에 `drizzle-pg/*.sql` 을 순서대로 적용 | [Neon](https://neon.tech) → 프로젝트 → Connection string → **Pooled**. 또는 [Supabase](https://supabase.com) → Project Settings → Database → URI (pooler, 포트 6543). `?sslmode=require` 를 붙임 |
| `BLOB_READ_WRITE_TOKEN` | Vercel 에서 필수(크기와 무관 — 없으면 파일이 함수의 임시 폴더에만 남아 다음 요청에서 찾지 못함) | 비공개 Blob 읽기/쓰기. 브라우저 직접 업로드 토큰 발급 | Vercel 프로젝트 → Storage → Blob → 토큰. 환경 변수 이름은 반드시 `BLOB_READ_WRITE_TOKEN` |
| `STUDIO_PASSWORD` | 공개 URL 이면 필수 | 로그인 비밀번호. 비우면 누구나 API 에 접근 | 직접 정함. 긴 임의의 문자열 |
| `STT_API_KEY` | 서버 받아쓰기에 필수 | OpenAI 호환 `/audio/transcriptions`. `OPENAI_API_KEY` 도 같은 역할 | [OpenAI](https://platform.openai.com/api-keys) 또는 Groq 콘솔 |
| `STT_BASE_URL` | OpenAI 기본값을 쓸 때는 생략 가능. Groq·자체 서버는 필수 | 키가 있으면 기본값 `https://api.openai.com/v1` | Groq: `https://api.groq.com/openai/v1`. 자체 서버: `https://<호스트>/v1` |
| `ANTHROPIC_API_KEY` | 실제 정리·질문하기에 필수 | Claude. 운영 빌드에서 없으면 정리·질문하기·사전 리서치·원고·사전 인터뷰 노트·촬영본 편집 AI 가 **연결 필요**로 멈춤 | [Claude Console](https://platform.claude.com/) → API Keys. 고객 조직 관리자가 서비스 계정(service account)에 묶은 키를 만들면 만든 사람이 조직을 떠나도 키가 멈추지 않음 |

키가 없는 기능은 성공한 것처럼 보이지 않습니다. 설정 화면의 연결 상태와 사이드바의 '연결 상태' 한 줄에 **연결 필요**가 나오고, 작업 화면에는 '연결 필요' 한 줄과 `설정 보기` 링크만 보이며, 해당 동작은 사유와 함께 실패합니다.

**운영 빌드에는 데모가 없습니다.** `NODE_ENV=production`(Vercel·`next start`·Docker)이면 데모 받아쓰기(`STT_DEMO_ENABLED`)는 기본으로 꺼져 받아쓰기 고르기·설정 목록에 나오지 않고, AI 키가 빠져도 원고 뼈대·노트·편집 규칙 같은 데모 결과로 대신하지 않습니다(`src/lib/ai/demo-guard.ts`). 데모는 개발(`next dev`)과 자동 시험(Playwright 가 `STT_DEMO_ENABLED=true`·`E2E_LLM_PROVIDER=demo` 를 직접 넣음)에서만 씁니다. 운영 환경 변수에 `STT_DEMO_ENABLED`·`LLM_PROVIDER=demo`·`STUDIO_ENABLE_TEST_ROUTES` 를 넣지 마세요.

### 선택

| 이름 | 기본 | 용도 |
| --- | --- | --- |
| `STUDIO_SESSION_SECRET` | 비밀번호에서 파생 | 세션 쿠키 서명. 비밀번호를 바꿔도 세션을 유지하려면 따로 지정 |
| `CRON_SECRET` | 없음 | `/api/cron/jobs` 인증. 없으면 cron 은 503. `after()` 만으로도 작업은 진행 |
| `STT_MODEL` | `whisper-1` | Groq 는 `whisper-large-v3-turbo`. 화자 구분 모델은 이름에 `diarize` 가 있을 때 `diarized_json` |
| `STT_LABEL` | 주소로 추정 | 화면에 보일 이름 |
| `STT_LANGUAGE` | `ko` | `en`, `ja`, `auto` |
| `TTS_API_KEY` | 없음. `OPENAI_API_KEY` 또는 OpenAI STT 키가 있으면 그걸 사용 | 화상 답변 질문 음성. 없으면 브라우저 `speechSynthesis` 이고 화면에 연결 필요 |
| `TTS_BASE_URL` | `https://api.openai.com/v1` | OpenAI 호환 `/audio/speech` |
| `TTS_MODEL` | `tts-1` | 음성 모델 |
| `TTS_VOICE` | `nova` | 음성 이름 |
| `STT_CHUNK_SECONDS` | `600` | 긴 녹음을 나누는 길이(초). OpenAI 한 요청은 25MB |
| `STT_TIMEOUT_SEC` | `900` | 구간 하나 대기. 함수 `maxDuration` 보다 길면 함수가 먼저 끊기고, 다음 요청이 캐시된 구간부터 재개 |
| `STT_DEFAULT_PROVIDER` | 자동(서버 받아쓰기가 없으면 `browser`) | `openai` · `browser` |
| `STT_BROWSER_ENABLED` | `true` | 브라우저 Whisper. 서버 키가 없어도 받아쓰기 가능. 탭을 열어 두어야 함 |
| `STT_DEMO_ENABLED` | 운영 빌드 꺼짐 · 개발 켜짐 | 예시 문장(개발·시험 전용). **운영에 넣지 않음** |
| `LLM_PROVIDER` | 키 유무로 자동(운영 빌드에서 키가 없으면 `anthropic` 연결 필요) | 운영 권장값 `anthropic`. `openai-compatible` 은 자체 모델용. `demo` 는 개발·시험 전용 |
| `ANTHROPIC_MODEL` | `claude-opus-5-5` | 계정에서 쓸 수 있는 모델로 바꿈. **운영 설정값: `claude-haiku-5-5`**(2026-12-03, 정리·질문하기의 구조화 출력·근거 인용을 이 모델로 확인) |
| `ANTHROPIC_EFFORT` | `medium` | `low` `medium` `high` `xhigh` `max` |
| `ANTHROPIC_FALLBACKS` | `default` | `off` 면 안전 정책 대체 모델 재시도 안 함 |
| `LLM_BASE_URL` | 없음 | Ollama·vLLM. Vercel 에서 집 PC 의 `localhost` 는 닿지 않음 |
| `LLM_API_KEY` | 없음 | 호환 서버가 키를 요구할 때 |
| `LLM_MODEL` | `qwen3:14b` | 호환 서버 모델 이름 |
| `LLM_MAX_INPUT_CHARS` | 제공자 기본 | 한 번에 보낼 전사문 글자 수 |
| `LLM_CONTEXT_TOKENS` | 없음 | 호환 서버 컨텍스트. 넘치면 보내지 않고 사유를 안내 |
| `LLM_TIMEOUT_SEC` | `600` | |
| `QA_FREEFORM_ENABLED` | `true` | `false` 면 질문하기에서 추천 질문만(직접 질문 칸 닫힘) |
| `HIGGSFIELD_API_KEY_ID` | 없음 | 커버·카드·모션. 없으면 내보내기 탭 아래 비주얼이 **연결 필요**이고 결과를 만들지 않음 |
| `HIGGSFIELD_API_KEY_SECRET` | 없음 | [Higgsfield Console](https://console.higgsfield.ai) |
| `HIGGSFIELD_IMAGE_MODEL` | `recraft/v4.1/text-to-image` | |
| `HIGGSFIELD_VIDEO_MODEL` | `bytedance/seedance-2.0/image-to-video` | |
| `HIGGSFIELD_EXPIRES_AFTER_SEC` | 없음 | 3600–604800 정수(초). 범위 밖은 무시 |
| `GOOGLE_CLIENT_ID` | 없음 | 구글 계정 연결(원고 → 구글 문서·Gmail). 없으면 설정의 구글 계정 묶음이 **개발자 설정 필요**. 구글 클라우드 설정은 [features/google.md](features/google.md) 2장 |
| `GOOGLE_CLIENT_SECRET` | 없음 | 승인된 리디렉션 URI `https://<앱 주소>/api/settings/google/callback` |
| `GOOGLE_REDIRECT_URI` | 요청 주소 기준 | 사용자 지정 도메인을 붙이면 그 주소로 고정(옛 `*.vercel.app` 으로 열어도 같은 URI) |
| `GOOGLE_GMAIL_SCOPE` | `compose` | `send` 면 보내기만(임시보관함 없음, 제한 범위를 쓰지 않음) |
| `GOOGLE_TOKEN_KEY` | `STUDIO_SESSION_SECRET` | 연결 키 암호화 재료. 바꾸면 대표님이 다시 연결해야 함 |
| `MAX_UPLOAD_MB` | `2048` | 파일당 한도. Blob 직접 업로드도 이 값을 넘기면 거절 |
| `FFMPEG_PATH` / `FFPROBE_PATH` | Vercel 은 정적 바이너리 | 직접 지정할 때만 |
| `JOB_WORKER_ENABLED` | `true` | `false` 면 대기열을 실행하지 않음 (테스트용) |
| `JOB_BUDGET_MS` | `240000` | `after()` 한 번이 작업을 붙잡는 시간. `maxDuration` 보다 짧게 |
| `TRUSTED_PROXY_HOPS` | `0`, Vercel 에서는 `1` | 로그인 시도 제한의 접속 주소 판단. Vercel 은 `X-Forwarded-For` 를 접속 주소 하나로 덮어쓰므로 기본 `1` — 한 사람이 10번 틀려도 다른 담당자는 막히지 않음. 직접 넣은 값이 먼저 |
| `STUDIO_TIMEZONE` | `Asia/Seoul` | 문서에 찍는 시각 |
| `DATA_DIR` | 로컬 `./data`, Vercel 은 `/tmp` | Vercel 에서는 영속 저장소가 아님. 넣지 않아도 됨 |
| `NEXT_OUTPUT` | 비움 | `standalone` 은 Docker 만 |
| `MAIL_SECRET_KEY` | `STUDIO_SESSION_SECRET` → `STUDIO_PASSWORD` 에서 파생 | 설정 화면에서 연결한 메일 앱 비밀번호의 암호화 키(긴 임의의 문자열). Vercel 에서 이 값·`STUDIO_SESSION_SECRET`·`STUDIO_PASSWORD` 가 모두 없으면 메일 연결을 저장하지 않음. 바꾸면 메일을 다시 연결해야 하므로 세션 비밀값과 따로 두기를 권장 |
| `SMTP_HOST` · `SMTP_PORT` · `SMTP_SECURE` · `SMTP_USER` · `SMTP_PASS` · `SMTP_FROM` | 없음 · `465` · 포트가 465 면 `true` | 화면 대신 서버 설정으로 메일 연결. 있으면 화면 연결보다 우선하고 화면에서 바꿀 수 없음. `SMTP_FROM` 은 `이름 <주소>` |
| `STUDIO_PUBLIC_URL` | 요청 주소 | 메일에 넣는 공유 링크·사전 인터뷰 링크의 앱 주소. 사용자 지정 도메인을 붙이면 그 주소(예: `https://app.studio1216.kr` — 확정 시 교체) |
| `STUDIO_MAIL_TEST_SMTP` | 없음 | **시험 전용**(`STUDIO_ENABLE_TEST_ROUTES=1` 일 때만). 모든 메일을 시험 SMTP 로 보냄. 운영에 넣지 않음 |

## 사용자 지정 도메인

회사 홈페이지(`studio1216.kr`·`www`)는 다른 Vercel 프로젝트가 쓰고 있으므로 앱은 **하위 도메인**(예: `app.studio1216.kr` — 이름은 확정 시 교체)으로 붙입니다. 홈페이지 레코드는 건드리지 않습니다. 도메인 관리는 후이즈(whois.co.kr, 네임서버 `ns1~ns4.whoisdomain.kr`)입니다.

1. Vercel 프로젝트 → Settings → Domains → **Add Existing** → `app.studio1216.kr`. 대시보드가 이 프로젝트 전용 CNAME 값(`<영문숫자>.vercel-dns-0xx.com` 형식)을 보여 줍니다 — 옛 안내의 `cname.vercel-dns.com` 대신 **화면에 나온 값**을 씁니다.
2. 앱 프로젝트가 홈페이지와 **다른 Vercel 팀**에 있으면 TXT 소유 확인도 요구합니다. 이름은 `_vercel`(루트 도메인에 붙음), 값은 `vc-domain-verify=…`. 같은 팀이면 필요 없습니다. 팀 Domains 화면의 **Verify & Claim** 은 루트 도메인을 그 팀으로 가져가므로 누르지 않습니다.
3. 후이즈 → 도메인 활용/부가서비스 → 네임서버 고급설정 → `studio1216.kr` → **CNAME 레코드 관리** → 신청란 추가 → 호스트 `app`(도메인명은 자동으로 붙으므로 빼고), 값은 1번에서 복사한 CNAME → 신청하기. TXT 가 필요하면 **SPF(TXT) 레코드 관리**에서 호스트 `_vercel`, 값은 따옴표 없이.
4. 반영 확인: `dig +short CNAME app.studio1216.kr @ns1.whoisdomain.kr` 가 `….vercel-dns-0xx.com.` 이면 정상(끝에 `.studio1216.kr.` 이 붙어 나오면 값 끝 점 처리 문제). Vercel 화면이 Valid Configuration 으로 바뀌면 인증서가 자동 발급됩니다. 확인: `curl -sI https://app.studio1216.kr/api/health`.
5. 환경 변수 `STUDIO_PUBLIC_URL=https://app.studio1216.kr`(메일 속 링크), 구글을 쓰면 `GOOGLE_REDIRECT_URI=https://app.studio1216.kr/api/settings/google/callback` 와 구글 클라우드의 승인된 리디렉션 URI·승인된 도메인(`studio1216.kr`)을 바꾸고 다시 배포합니다.
6. 옛 `<프로젝트>.vercel.app` 은 `next.config.ts` 의 `redirects()` 에 host 조건(`has: [{ type: "host", value: "<프로젝트>\\.vercel\\.app" }]`, `permanent: true`)으로 새 도메인에 넘기되 `/api/cron` 은 빼세요. Vercel cron 은 리디렉션을 따라가지 않으므로 Settings → Domains 의 Redirect to(경로를 뺄 수 없음)는 쓰지 않습니다. 화면 링크(화상 답변 초대·사전 인터뷰 링크)는 담당자가 연 주소를 따르므로, 담당자는 새 주소로 들어오게 안내합니다.
7. 홈페이지의 '내 인터뷰 하러가기'·사전 신청 버튼 링크를 `https://app.studio1216.kr/interview` 로 바꿉니다. 공개 신청 허용 출처(`APPLY_ALLOWED_ORIGINS`)는 기본값이 홈페이지 두 주소라 그대로 둡니다.

계정을 고객 소유로 옮기는 전체 순서는 [TRANSFER.md](TRANSFER.md)에 있습니다.

## 데이터베이스 마이그레이션

별도 명령을 서버에서 돌리지 않습니다. `DATABASE_URL` 이 있으면 프로세스(또는 서버리스 인스턴스)가 Postgres 에 처음 붙을 때 `drizzle-pg/*.sql` 을 이름 순으로 적용하고, 적용한 파일 이름을 `schema_migrations` 에 적습니다(이미 적은 것은 건너뜀).

로컬에서 미리 확인하고 싶으면 Postgres 를 띄운 뒤:

```bash
DATABASE_URL=postgresql://... npm run dev
```

첫 API 호출(예: 인터뷰 목록)이 테이블을 만듭니다. 실패하면 응답과 서버 로그에 연결 오류가 남습니다. 풀러 문자열이 `sslmode=require` 인지, 비밀번호의 특수문자가 URL 인코딩됐는지 확인하세요.

새 마이그레이션을 운영에 올리기 전에는 데이터가 든 DB 에 얹어 보는 리허설을 돌립니다. 전용 빈 Postgres 를 하나 띄우고(지웠다 다시 만들므로 다른 DB 주소를 넣지 마세요):

```bash
docker run -d --rm --name pg-upgrade -e POSTGRES_PASSWORD=pg -e POSTGRES_DB=studio -p 55498:5432 postgres:17-alpine
STUDIO_PG_UPGRADE_URL="postgres://postgres:pg@127.0.0.1:55498/studio?sslmode=disable" npx vitest run tests/unit/migration-upgrade-pg.test.ts
docker rm -f pg-upgrade
```

`tests/unit/migration-upgrade-pg.test.ts` 는 운영이 이미 가진 마이그레이션(`BASE`)만 적용해 모든 표에 행을 넣은 뒤, 앱 연결로 나머지를 적용해 행 수 유지·새 NOT NULL 칸 기본값·모든 표 읽기·옛 칸만 넣는 INSERT(이전 코드)를 확인합니다. 운영에 새 마이그레이션이 들어가면 `BASE` 에 그 이름을 더합니다. 미리보기 배포도 운영과 같은 DB 를 쓰므로, 미리보기를 여는 순간 운영 DB 에 마이그레이션이 적용됩니다 — 열·표만 더하는 마이그레이션이라야 운영 코드가 그대로 돕니다.

SQLite 스키마(`drizzle/`)와 Postgres 스키마는 컬럼 의미가 같습니다. 정수 시각은 epoch 밀리초, 참/거짓은 0/1, JSON 은 텍스트입니다. 로컬 SQLite 파일을 Postgres 로 옮기는 도구는 포함되어 있지 않습니다.

## 외부 서비스와 비용 (대략)

가격은 각 서비스 요금표가 바뀝니다. 아래는 2026년 기준의 감입니다.

| 서비스 | 무엇에 쓰나 | 대략 |
| --- | --- | --- |
| Vercel Pro | 300초 함수, 팀 배포, 비공개 저장소 배포. Hobby 는 개인·비상업 전용 | 요금은 Vercel 요금표(Pro 기본료에 배포 좌석 1개 포함, 좌석 추가는 따로) |
| Vercel Blob | 원본·추출 오디오·내보낸 파일·비주얼 | 저장 GB·전송량. 인터뷰 수백 시간은 수 GB 단위 |
| Neon 또는 Supabase | Postgres. 무료 한도 안에서 시작 가능 | 무료 티어 후 저장·컴퓨트. 연결은 풀러 사용 |
| OpenAI Whisper | 서버 받아쓰기. 25MB 단위로 나눠 호출 | 분당 과금 (`whisper-1`). 1시간 인터뷰가 한 건의 주요 비용 |
| Groq Whisper | 더 빠른 대체 | Groq 요금표 |
| Anthropic | 정리(요약·핵심 발언·다음 질문)·질문하기(인용) | 입력 토큰이 전사문 길이에 비례. 같은 질문은 저장된 답을 재사용 |
| 브라우저 Whisper | 키 없이 담당자 PC 에서 받아쓰기 | 모델 다운로드만. 서버 STT 비용 없음. 긴 파일·탭을 닫으면 중단 |
| 데모 받아쓰기·데모 AI | 개발·자동 시험에서만 흐름 확인(운영 빌드 기본 꺼짐) | 비용 없음. 실제 인식·요약이 아님 |
| 자체 `stt-server` | GPU/CPU 서버에 Docker 로 따로 배포 후 `STT_BASE_URL` | 서버 임대비. API 과금 없음. Vercel 프로젝트 안에 들어가지 않음 |
| Higgsfield | 선택. 커버·모션 | 생성당 과금. 키 없으면 동작하지 않음 |
| FFmpeg | 분석·16kHz mp3 추출·무음 구간 | 라이선스(LGPL/GPL 빌드) 외에 호출 비용 없음 |

## 배포 후 확인할 것

1. **설정**(`/settings`)의 '시스템'에 데이터베이스 Postgres, 파일 저장소 Vercel Blob, FFmpeg 사용 가능, 접근 비밀번호 사용 중이 보이는지. 맨 위 '지금 막혀 있는 설정'과 '연결 상태'에서 빠진 항목은 **연결 필요**.
2. `새 인터뷰`(이름 1칸) → 녹음 탭에 짧은 음성을 끌어 놓기 → "녹음을 준비하는 중이에요" → 준비 완료 또는 실패 원인.
3. 받아쓰기(서버 STT 또는 브라우저 Whisper) → 전사문 탭에서 문장 시간을 고쳐 저장한 뒤 새로고침해도 유지. 받아쓰기 고르기와 설정 › 받아쓰기에 '데모 받아쓰기'가 없어야 합니다.
4. 정리 탭의 `정리 만들기`와 오른쪽 질문하기. 키가 없으면 '연결 필요' 한 줄, 키가 있는데 실패하면 원인.
5. 내보내기 탭의 `전사문 TXT` 버튼으로 받고 '내보낸 파일'에 남는지 확인.
6. 설정 › 메일 보내기에서 메일을 연결해 시험 메일을 받고, 내보낸 파일의 `...` › `공유 링크 복사` 주소를 로그인하지 않은 창에서 열어 받아지는지 확인([features/delivery.md](features/delivery.md)).

## 알려진 한계

- **함수 시간.** 한 번의 `after()` 는 `JOB_BUDGET_MS`(기본 240초)까지만 작업을 붙잡습니다. 더 긴 받아쓰기는 구간 결과를 저장해 두었다가 다음 화면 요청이나 cron 이 이어 갑니다. 그 사이에 상태는 받아쓰는 중으로 남을 수 있습니다. 모든 API 라우트의 `maxDuration` 은 300초입니다 — 어느 요청의 `after()` 가 작업을 이어 받아도 같은 한도로 끝까지 돕니다. 웹 검색 리서치(최대 240초)는 남은 예산이 200초 이상일 때만 집습니다(`minBudgetMs`, `src/lib/jobs/worker.ts` `canClaimWithinBudget`). 시간 한도에 잘린 작업은 다음 배수가 되살리되, 시도 4번(`JOB_REVIVE_ATTEMPT_LIMIT`)에 닿으면 `TIME_LIMIT` 실패로 끝냅니다(같은 비용을 끝없이 다시 쓰지 않게).
- **임시 디스크.** 분석·재생은 Blob 에서 `/tmp` 로 받은 뒤 FFmpeg 와 Range 응답을 합니다. 인스턴스 `/tmp` 보다 큰 원본(보통 수백 MB 이상)은 녹음 목록에 `준비 실패`로 남습니다. 추출된 mp3(16kHz mono)는 원본 영상보다 작습니다.
- **Whisper 25MB.** 구간이 25MB 를 넘으면 그 받아쓰기는 실패 원인을 남깁니다. `STT_CHUNK_SECONDS` 를 줄이세요.
- **브라우저 Whisper** 는 사용자 컴퓨터와 열린 탭에 의존합니다. 탭을 닫으면 실패로 기록됩니다.
- **화자 구분**은 모델이 `diarize` 를 지원할 때만 자동입니다. 구간을 나누면 화자 표기가 구간마다 달라질 수 있습니다.
- **Horizontal scale.** 작업 잠금은 DB 의 원자적 `UPDATE` 입니다. 인스턴스가 여러 개여도 같은 줄을 두 번 집지 않게 되어 있습니다. 진행률 하트비트가 20초 이상 끊기면 다른 인스턴스가 그 작업을 다시 대기열에 넣습니다.
- **cron** 은 백업입니다. Vercel Hobby 의 하루 1회 제한 때문에 기본 일정은 `0 3 * * *` 입니다. Pro 에서는 `*/5 * * * *` 로 바꿔도 됩니다.
- **로그인 시도 제한**은 인스턴스 메모리입니다. 인스턴스가 여러 개면 횟수가 인스턴스마다 셉니다.
- **SQLite → Postgres 이관**은 자동이 아닙니다.
- **영상 편집, OpenCut, 다매체 발행, 실시간 음성 인터뷰, 결제, 인스타그램 DM** 은 범위 밖입니다.
- **Higgsfield·Claude 실계정 과금 호출**은 이 저장소의 자동 테스트가 목 서버로만 확인합니다. 운영 키로 짧은 파일 한 건을 직접 확인하세요.
