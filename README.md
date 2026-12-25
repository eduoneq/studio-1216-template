# 스튜디오1216

**인터뷰 녹음·영상을 올리면 받아쓰기 → 전사문 듣고 고치기 → 정리(요약·핵심 발언·다음 질문) → 근거와 함께 답하는 질문하기 → 내보내기까지 한 흐름으로 처리하는 웹 앱** (MVP+ 과업 S12-F01 ~ F06).

![스튜디오1216 홈 — Higgsfield 로 만든 노트북 목업에 실제 화면을 합성](docs/images/hero-laptop.webp)

<sub>화면 이미지는 예시 데이터로 만든 실제 앱 화면이며, 기기 목업·브랜드 사진은 Higgsfield 생성물입니다.</sub>

## 무엇을 하나

| ID | 기능 | 화면 | 핵심 |
| --- | --- | --- | --- |
| S12-F01 | 인터뷰 프로젝트·음성·영상 파일 입력 | 인터뷰 › 녹음 | 끌어 놓으면 바로 올리기(대용량 스트리밍·진행률·취소), FFmpeg 분석, **실패한 녹음은 원인과 함께 목록에 남음** |
| S12-F02 | STT 전사 (처리 상태·실패 안내) | 인터뷰 › 녹음 | 올리면 바로 받아쓰기. 받아쓰기 전 · 기다리는 중 · 받아쓰는 중(진행률·단계) · 받아쓰기 완료 · 받아쓰기 실패(원인·다시 시도) · 취소됨. 서버 Whisper / 브라우저 Whisper / 데모 |
| S12-F03 | 전사 수정·저장·시간 정보 | 인터뷰 › 전사문 | 캡슐 막대 파형 플레이어, 읽기·교정 모드(글은 바로 고치고 시간·화자는 펼쳐서), 나누기·합치기, 찾아 바꾸기, 화자 이름, 버전 기록·충돌 감지·되돌리기 |
| S12-F04 | 요약·핵심 발언·질문지 초안 | 인터뷰 › 정리 | Claude 구조화 출력 → 접힌 세 섹션(요약 · 핵심 발언 · 다음 질문)을 펼쳐 고쳐 저장, 섹션별 검토 완료, 근거 칩 |
| S12-F05 | 전사 근거 AI 질의·출처 구간 표시 | 인터뷰 › 정리 › 질문하기 패널 | 추천 질문 + 직접 질문, Claude 인용(citations)으로 근거 문장 표시, 누르면 전사문의 그 문장으로 이동 |
| S12-F06 | TXT/결과 문서 다운로드·간단 보관 | 인터뷰 › 내보내기 | 자주 쓰는 3개(전사문 TXT · 정리 보고서 DOCX · 자막 SRT) + 다른 형식(VTT · Markdown · JSON 등), '내보낸 파일'에서 다시 열기 |
| + | Higgsfield 비주얼 (선택) | 인터뷰 › 내보내기 › 비주얼 | 인터뷰 커버·핵심 발언 카드 배경·모션 클립 생성 (후속 '다매체 발행' 준비) |
| + | 바로 녹음 | 인터뷰 › 녹음 | 녹음 탭에서 마이크로 바로 녹음. 녹음하는 동안 질문 목록과 실시간 자막(미리보기)을 보고 `이 질문으로`로 질문 시각을 표시 → 마치면 올리기 → 받아쓰기 → 전사문에 '질문' 구간 → 정리 자동 시작. 탭이 닫혀도 이 브라우저에 남은 녹음을 되살림. 자세히: [docs/features/live-recording.md](docs/features/live-recording.md) |
| 과업1 | 사전 리서치 | 인터뷰 › 준비 | 출연자 정보와 공개자료(직접 넣은 자료 + Claude 웹 검색)로 출처 번호가 붙은 리서치 리포트와 질문지 초안을 만듦. 출처 없는 문장은 '확인 필요', 질문은 단계·근거·채택, 리포트·질문지 승인 체크. 채택한 질문은 바로 녹음·화상 답변·내보내기로. 연락처는 AI에 보내지 않음. 자세히: [docs/features/research.md](docs/features/research.md) |
| 과업2 | 무음 빼기 (불필요 구간 제거) | 인터뷰 › 내보내기 › 촬영본 편집 | 민감도·최소 무음 길이·여백으로 무음 찾기 → 줄어드는 길이·구간 막대·들어 보기 → 편집용 컷 목록(XML·EDL) · 무음 뺀 자막(SRT·VTT) · 음성(M4A) · 영상(MP4). 자세히: [docs/features/silence.md](docs/features/silence.md) |
| 과업2 | 촬영본 편집 AI | 인터뷰 › 내보내기 › 촬영본 편집 | 자막 줄 목록(전사문 또는 SRT·클로바노트·Whisper 불러오기) → AI 불필요 구간(사담·말더듬·반복·NG·준비 멘트) → 컷 승인 → 무음과 합친 컷의 컷 리스트 CSV·자막 2종·음성·영상, 숏폼 후보(구간 재생·단독 파일), 텍스트 원고 3종 초안('확인 필요' 표시), 승인 체크 3개. 키가 없으면 '데모' 규칙. 자세히: [docs/features/footage-edit.md](docs/features/footage-edit.md) |
| ⑥ | 검수·내보내기 | 인터뷰 › 내보내기 맨 위 | 각 단계에서 승인한 결과만 저장·복사(정리의 요약·핵심 발언·질문지는 구역별 '검토 완료'가 승인), 자막 2종(원본 / 컷 반영 타임코드)은 함께 담기, 승인한 결과 + 자막을 `인터뷰이름_전체묶음_YYMMDD.zip` 으로 저장·메일 보내기. 승인 전 항목은 API 에서도 막힘. 자세히: [docs/features/review.md](docs/features/review.md) |
| + | 결과 전달 (메일 · 공유 링크 · ZIP) | 설정 › 메일 보내기 · 인터뷰 › 내보내기 › 내보낸 파일 | 대표님 메일(Gmail·네이버·다음·직접 입력)을 앱 비밀번호로 연결(시험 메일 성공 시 저장, 비밀번호는 암호화)해 내보낸 파일을 메일로 보내기(20MB 넘으면 링크), 로그인 없이 받는 공유 링크(기본 7일, 언제든 끊기), 여러 파일을 ZIP 으로 묶어 받기. 자세히: [docs/features/delivery.md](docs/features/delivery.md) |
| + | 사전 신청 · 화상 답변 (부가) | 신청함 · 인터뷰 › 녹음 › 화상 답변 | 공개 사전 신청 화면(`/interview`)에서 받은 신청을 신청함에서 확인, 초대 링크(`/i/…`)로 들어온 인터뷰이가 질문을 듣고 녹화해 답함 |

구현 원칙에 따라 **실제 결과가 아닌 데모 출력은 화면과 문서에 항상 `데모`로 표시**합니다. 명세: [docs/spec.md](docs/spec.md) · 검수 가이드: [docs/acceptance.md](docs/acceptance.md)

### 화면 구성

| 자리 | 화면 |
| --- | --- |
| 사이드바 | `새 인터뷰`(이름 1칸) · **홈**(확인할 일 · 숫자로 보기 · 진행 중 작업 · 최근 인터뷰) · **인터뷰**(목록·검색) · **신청함**(사전 신청) · **설정**(연결 상태 · 연결 방법 · 시스템) · '연결 상태' 한 줄 · 사용 안내 · 밝은/어두운 화면 |
| 인터뷰 작업공간 머리 | 한 줄: 뒤로 · 인터뷰 이름 · 상태 칩(예: 받아쓰기 전 · 전사문 검토 · 정리 검토 · 내보냄) · `정보`(인터뷰 정보 · 커버 · 최근 활동 · 삭제) · 다음 할 일 버튼 하나 |
| 인터뷰 작업공간 탭 | **녹음**(바로 녹음 · 파일 올리기, 아래에 화상 답변) → **전사문** → **정리**(오른쪽에 질문하기 패널, 휴대폰은 시트) → **내보내기**(아래에 비주얼) |
| 운영 안내 (`/guide`) | 사용 안내와 설정 화면에서 링크: 쓰는 순서, 연결 필요의 뜻, 공개 신청 주소 |

예전 탭 주소 `?tab=qa` · `?tab=visuals` · `?tab=interview` · `?tab=overview` 는 각각 정리의 질문하기 · 내보내기의 비주얼 · 녹음의 화상 답변 · 정보 시트로 열립니다.

## 화면

| 녹음 (S12-F01·F02) | 전사문 (S12-F03) |
| --- | --- |
| ![녹음](docs/images/files.webp) | ![전사문](docs/images/editor.webp) |
| **정리 (S12-F04)** | **정리 · 질문하기 패널 (S12-F05)** |
| ![정리](docs/images/drafts.webp) | ![정리 · 질문하기 패널](docs/images/qa.webp) |
| **내보내기 · 내보낸 파일 (S12-F06)** | **내보내기 · 비주얼** |
| ![내보내기 · 내보낸 파일](docs/images/archive.webp) | ![내보내기 · 비주얼](docs/images/visuals.webp) |
| **실패 원인 표시** | **어두운 화면** |
| ![실패 원인 표시](docs/images/failed.webp) | ![어두운 화면의 전사문](docs/images/editor-dark.webp) |
| **홈 · 확인할 일** | **설정 · 연결 상태** |
| ![홈 · 확인할 일](docs/images/dashboard.webp) | ![설정 · 연결 상태](docs/images/settings.webp) |

<p align="center"><img src="docs/images/hero-tablet.webp" width="62%" alt="태블릿 목업 속 전사문 화면"> <img src="docs/images/mobile-files.webp" width="20%" alt="휴대폰 속 녹음 탭"></p>

## 빠른 시작

### 로컬 (개발·시연)

필요: Node.js 22 이상, FFmpeg(`ffmpeg`, `ffprobe` 가 PATH 에 있어야 함)

```bash
npm ci
```

```bash
cp .env.example .env.local
```

```bash
npm run dev
```

http://localhost:3000 에서 엽니다. 개발 모드(`npm run dev`)는 **API 키가 하나도 없어도** 바로 써 볼 수 있습니다.
- 받아쓰기: `브라우저 Whisper` (무료 — 담당자 PC 에서 실행되어 외부 STT 서비스로 음성을 보내지 않음, 올린 녹음은 이 서버에 보관, 처음 한 번 모델을 내려받음) 또는 데모
- 정리·질문하기: 데모(규칙 기반, 화면에 `데모` 표시)

**운영 빌드(`npm start`·Vercel·Docker)에는 데모가 없습니다.** 데모 받아쓰기는 꺼지고, AI 키가 없으면 데모 결과 대신 '연결 필요'로 멈춥니다([DEPLOY.md](docs/DEPLOY.md#필수-vercel-에서-핵심-흐름을-실제로-돌리려면)).

운영과 같은 빌드로 실행하려면:

```bash
npm run build && npm start
```

### Vercel (운영)

운영 주소 `studio-1216.vercel.app` 은 Vercel 에서 Postgres(DB) · Vercel Blob(파일) · 응답 뒤 작업 실행(`after()`)으로 동작합니다. 프로젝트 설정·환경 변수·리전(`sin1`)·배포 후 확인 순서: **[docs/DEPLOY.md](docs/DEPLOY.md)** · 고객 계정으로 옮기는 순서: **[docs/TRANSFER.md](docs/TRANSFER.md)**

### Docker (단일 서버 배포)

```bash
cp .env.example .env
```

```bash
docker compose up -d --build
```

- 데이터(SQLite DB·올린 원본·내보낸 파일·비주얼)는 `studio-data` 볼륨(`/data`)에 저장됩니다 — **백업 대상**.
- 외부에 공개할 때는 `.env` 에 **`STUDIO_PASSWORD` 를 반드시 설정**하세요(로그인 화면이 생깁니다). HTTPS 는 앞단 프록시(Caddy·Nginx 등)에서 처리하고, 프록시를 두면 **`TRUSTED_PROXY_HOPS`** 와 **`APP_BIND=127.0.0.1`**(앱 포트를 프록시에만 열기)도 맞추세요 — 아래 [보안](#보안).

### 자체 호스팅 STT 함께 띄우기 (STT 이용료 없음)

```bash
docker compose --profile stt up -d --build
```

`.env` 에 `STT_BASE_URL=http://stt:8000/v1`, `STT_MODEL=large-v3-turbo`, `STT_LABEL=자체 Whisper 서버` 를 넣습니다. GPU·세부 설정은 [stt-server/README.md](stt-server/README.md).

## 연결 설정

모든 키는 서버 환경 변수에만 저장되고 브라우저로 전달되지 않습니다. 전체 목록과 설명: [docs/DEPLOY.md 환경 변수 표](docs/DEPLOY.md#환경-변수)(로컬 시작용 예시는 [.env.example](.env.example)) · 현재 상태는 앱의 **설정** 화면(연결 상태)과 사이드바의 '연결 상태' 한 줄에서 확인합니다. 키가 없는 기능은 작업 화면에 '연결 필요' 한 줄과 `설정 보기` 링크만 보입니다.

### 받아쓰기 (S12-F02)

| 방식 | 설정 | 특징 |
| --- | --- | --- |
| 자체 호스팅 Whisper | `STT_BASE_URL=http://<서버>:8000/v1` (`stt-server/`, faster-whisper) | 이용료 없음, 녹음이 외부 업체로 나가지 않음. CPU/GPU |
| OpenAI | `STT_API_KEY=<키>` (`STT_MODEL=whisper-1`, 화자 구분은 `gpt-4o-transcribe-diarize`) | 문장별 시간 정보, 사용량 과금 |
| Groq | `STT_BASE_URL=https://api.groq.com/openai/v1` `STT_MODEL=whisper-large-v3-turbo` | 빠름, 사용량 과금 |
| 브라우저 Whisper | 설정 불필요 (`STT_BROWSER_ENABLED`) | transformers.js — 담당자 PC 에서 실행, 탭을 열어 두어야 함 |
| 데모 | 개발·시험 전용 (`STT_DEMO_ENABLED`, 운영 빌드는 기본 꺼짐) | 흐름 확인용 예시 문장, `데모` 표시 |

긴 녹음은 무음 구간 근처에서 나눠(`STT_CHUNK_SECONDS`, 기본 600초) 차례로 받아쓰고 시간 정보를 이어 붙입니다. 인터뷰 정보의 **용어 힌트**(고유명사)는 서버 받아쓰기에 함께 전달됩니다.

### AI — 정리·질문하기 (S12-F04·F05)

| 방식 | 설정 | 특징 |
| --- | --- | --- |
| Claude (Anthropic) | `ANTHROPIC_API_KEY=<키>` (`ANTHROPIC_MODEL` 미지정 시 `claude-opus-5-5`, 운영 설정은 `claude-haiku-5-5` · `ANTHROPIC_EFFORT`) | 구조화 출력으로 정리, **인용(citations)** 으로 근거를 문장 단위로 연결, 전사문 프롬프트 캐싱 |
| 오픈소스 LLM | `LLM_PROVIDER=openai-compatible` `LLM_BASE_URL=http://localhost:11434/v1` `LLM_MODEL=…` `LLM_CONTEXT_TOKENS=…` | Ollama·vLLM 등 로컬 모델. 근거는 모델이 고른 문장 ID 로 연결. 서버 컨텍스트를 늘리고(Ollama `OLLAMA_CONTEXT_LENGTH`·`num_ctx`, vLLM `--max-model-len`) 같은 값을 `LLM_CONTEXT_TOKENS` 로 — 넘치면 잘라 보내지 않고 사유를 안내 |
| 데모 | 개발·시험에서 키 없음 (운영 빌드는 `LLM_PROVIDER=demo` 를 직접 넣을 때만) | 규칙 기반 요약·키워드 검색, `데모` 표시 |

비용 조절: 질문하기는 **추천 질문**(프리셋) 칩을 먼저 보여 주고, 같은 전사문에 같은 질문은 이전 답을 재사용합니다. `QA_FREEFORM_ENABLED=false` 면 직접 질문 입력 칸을 닫고 추천 질문만 씁니다.

### Higgsfield (선택)

`HIGGSFIELD_API_KEY_ID`, `HIGGSFIELD_API_KEY_SECRET` (Higgsfield Console 발급). 자세히: [docs/features/higgsfield.md](docs/features/higgsfield.md)

### 메일 (선택)

설정 화면 › 메일 보내기에서 연결합니다(환경 변수 없이). 앱 비밀번호 암호화 키는 `MAIL_SECRET_KEY`(없으면 `STUDIO_SESSION_SECRET` → `STUDIO_PASSWORD` 에서 파생). 서버 설정으로 고정하려면 `SMTP_HOST`·`SMTP_USER`·`SMTP_PASS`(+ `SMTP_PORT`·`SMTP_FROM`). 자세히: [docs/features/delivery.md](docs/features/delivery.md)

### 구글 계정 (선택)

`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (구글 클라우드 OAuth 클라이언트, 웹 애플리케이션). 대표님이 설정 › 구글 계정 연결로 계정을 연결하면 원고를 구글 문서로 만들어 편집 권한을 나누고, PDF 를 붙여 Gmail 로 보내거나 임시보관함에 넣을 수 있습니다. 자세히: [docs/features/google.md](docs/features/google.md)

## 보안

**접근 비밀번호** — 외부에 공개하면 `STUDIO_PASSWORD` 를 반드시 설정하세요. 담당자 화면과 API 는 로그인 세션(HttpOnly·SameSite=Lax 서명 쿠키)을 요구합니다. 다만 인터뷰이·외부 방문자가 쓰는 아래 경로는 비밀번호 없이 열립니다.

| 경로 | 받는 것 | 보호 |
| --- | --- | --- |
| `/i/<토큰>` · `/api/i/<토큰>/*` | 화상 답변 녹화(초대 링크로 들어온 인터뷰이, WebM·MP4 만) | 추측할 수 없는 토큰 · 만료일 · 1회/다회 사용 제한 |
| `/interview`(= `/pre`) · `POST /api/pre` | 사전 신청(이름·연락처·주제·미리 전할 내용·동의) | 동의 필수 · 봇 차단 숨은 칸 · 신청 목록 조회(`GET`)는 로그인 필요 |
| `/legal/*` | 개인정보 처리 안내 · 이용약관 · 음성·영상 동의 | 읽기 전용 |
| `/login` · `/api/health` | 로그인 · 상태 확인(DB 종류·실행기 여부만) | — |

**로그인 시도 제한** — 15분 동안 접속 주소별 10번, 전체 50번까지 시도할 수 있고 넘으면 `429`(남은 시간 안내, `Retry-After`)로 막습니다. 성공한 로그인은 세지 않습니다. 접속 주소는 **`TRUSTED_PROXY_HOPS`**(앞단 프록시 수, 기본 `0`)만큼만 `X-Forwarded-For` 를 믿고 정합니다.

| 배포 | `TRUSTED_PROXY_HOPS` | 프록시 설정 |
| --- | --- | --- |
| 앱 포트를 직접 공개 (프록시 없음) | `0` (기본) | 클라이언트가 보낸 `X-Forwarded-For`·`X-Real-IP` 는 위조할 수 있어 쓰지 않습니다. 모든 요청을 한 묶음으로 세므로, 누군가 계속 틀리면 다른 사람의 새 로그인도 잠시(최대 15분) 막힐 수 있습니다(이미 로그인한 세션은 그대로). |
| Caddy 한 대 | `1` | 기본 `reverse_proxy` 로 충분합니다 — 믿지 않는 클라이언트가 보낸 헤더를 지우고 실제 주소를 넣습니다. |
| Nginx 한 대 | `1` | `proxy_set_header X-Forwarded-For $remote_addr;` (클라이언트 값을 덮어씀). `$proxy_add_x_forwarded_for` 를 써도 맨 오른쪽(Nginx 가 붙인 실제 주소)만 쓰므로 안전합니다. |
| CDN/로드밸런서 → Nginx → 앱 | `2` | 각 단계가 받은 연결 주소를 뒤에 붙이도록 설정합니다(오른쪽에서 N번째가 실제 클라이언트). |

앱 포트(3000)가 프록시를 거치지 않고도 열려 있으면 그 경로로 `X-Forwarded-For` 를 위조할 수 있으니, 프록시를 둘 때는 앱 포트를 외부에 공개하지 마세요. `docker compose` 는 `.env` 에 `APP_BIND=127.0.0.1` 을 넣으면 같은 서버의 프록시만 앱 포트에 닿습니다(기본: 비워 둠 — IPv4·IPv6 모든 주소에 공개).

**업로드 원본** — 형식은 파일 **확장자 허용 목록**으로만 판단합니다(브라우저가 보낸 MIME 은 쓰지 않음). 분석·오디오 추출은 FFmpeg 의 **디먹서 허용 목록**(`-format_whitelist`: mov/mp4·mp3·wav·flac·ogg·matroska/webm·aac·asf·avi·mpegts·mpeg·amr·aiff 등)으로만 열어, 다른 파일·URL 을 가리키는 재생 목록·매니페스트(HLS `.m3u8`·DASH `.mpd`·ffconcat)는 이름을 바꿔 올려도 `지원하지 않는 파일 형식` 으로 실패합니다(서버의 다른 파일·내부 주소를 읽지 않음). 오류 상세에는 서버 절대 경로를 남기지 않습니다.

**저장 파일 응답** — 원본·오디오·비주얼·내보낸 파일은 확장자 고정 표의 Content-Type 과 `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox …`(스크립트 실행 불가)로 내려 줍니다. 분석이 끝나지 않은 원본은 항상 첨부(다운로드)로만 줍니다.

**요청 본문 한도** — JSON API 는 기본 1MB(로그인 4KB, 전사문 저장·브라우저 Whisper 결과 등록 24MB·전체 200만 자)까지 받고, 넘으면 `413` 입니다. 길이를 알리지 않는(chunked) 본문도 읽으면서 세다가 멈춥니다. 파일 올리기는 `MAX_UPLOAD_MB` 로 따로 제한합니다.

## Higgsfield 활용

1. **브랜드 사진** — 기본 인터뷰 커버, 정보 시트의 커버 선택, 빈 화면 그림, 로그인 화면 사진은 Higgsfield 로 만든 인터뷰 스튜디오 사물 사진 8장(GPT Image 2.6 — 마이크와 원고 · 따옴표 · 헤드폰 · 원고 묶음 · 녹음기 · 마주 앉은 의자 · 두 잔 · 교정 연필)입니다. 연한 회색 스튜디오 배경에 사물 하나와 보라 한 점, 글자는 없습니다. `scripts/build-brand-assets.mjs` 가 원본을 웹용 WebP 로 바꿔 `public/brand/covers` 에 두고 생성 프롬프트를 기록합니다(아래 [디자인](#디자인)). 장식 영상은 쓰지 않습니다.
2. **앱 안 생성** — 키를 설정하면 인터뷰마다 내보내기 탭 아래 **비주얼**에서
   - **커버 이미지**: 인터뷰 정보·정리의 주제어로 추천 프롬프트 → 예상 비용 확인 → 커버 생성 → 커버로 지정 (Recraft V4.1 색 지정 · Qwen Image 3 · Z-Image Turbo · Grok Image 2.0)
   - **핵심 발언 카드**: 정리의 핵심 발언을 골라 4:5 배경 생성(또는 흰 바탕·브랜드 사진) → 발언·화자·인터뷰 이름·워드마크를 얹은 카드를 PNG 로 저장
   - **모션 클립**: 완성된 이미지를 짧은 영상으로 (Seedance 2.0 · Kling 3.0 · Hailuo 2.3)
   생성 결과는 Higgsfield 보존 기간(7일)과 상관없이 즉시 이 서버에 저장됩니다. 실패·콘텐츠 정책 거부(과금 없음)·잔액 부족 등은 사유와 함께 남습니다.
3. **문서 이미지** — README 의 기기 사진은 Higgsfield 그린스크린 목업(Nano Banana 2)에 실제 앱 화면을 합성했습니다(`scripts/compose_mockup.py`).

## 디자인

| 항목 | 위치 · 규칙 |
| --- | --- |
| 색·글자 토큰 | `src/app/globals.css` 의 `--palette-*` (밝은 화면 `:root`, 어두운 화면 `.dark`). 주 색 보라 `#7A3BFF`(버튼·링크·포커스·선택에만), 글자 `#0F172A`, 회색 면 `#F5F5F5`, 선 `#E2E8F0`. 글꼴 Pretendard |
| 로고 | `public/brand/logo` — 원본 PNG 에서 따낸 심볼·워드마크 SVG(밝은 바탕용·어두운 바탕용), 로고 보라 `#6A38FD`. 화면에서는 `src/components/layout/logo.tsx` 로 씁니다 |
| 커버 사진 | `public/brand/covers`(8장 × md 720px · lg 1600px WebP). 생성 기록은 `public/brand/manifest.json` 과 이미지별 `*.webp.json`(Higgsfield GPT Image 2.6 · 원본 파일 이름 · 프롬프트). 다시 만들기: `npm run brand:build`(`scripts/build-brand-assets.mjs`) |
| 시그니처 | 로고의 캡슐 막대(`src/components/common/capsule-bars.tsx`). 받아쓰는 중·정리하는 중처럼 실제로 처리할 때만 움직이고, 전사문을 재생하는 동안에는 소리 크기를 따르며, 그 밖에는 로고 비율로 멈춰 있습니다. 전사문 파형도 같은 캡슐 막대(폭 3px · 간격 2px)로 그립니다 |
| 모션 | 곡선 하나(`--ease-studio`)로 짧게 움직입니다. 나타날 때 한 번 올라오고, 누르면 살짝 눌립니다. 크기·위치 대신 transform·opacity 만 움직이고, 기기의 움직임 줄이기 설정(`prefers-reduced-motion`)이 켜져 있으면 움직임을 멈춥니다 |
| 쓰지 않는 것 | 그라데이션 · 글로우 · 흐린 유리 효과 · 과한 그림자 |

디자인 규칙 전체(색·글자 크기·간격·모서리·모션·금지 패턴)는 [DESIGN.md](DESIGN.md) 에 정리합니다.

## 검수

명세의 검수 기준별 확인 방법과 자동 테스트: **[docs/acceptance.md](docs/acceptance.md)**

| 검증 (2026-12-13 기준) | 결과 |
| --- | --- |
| 단위 테스트 | 448 통과 (41개 파일 중 2개는 외부 서버가 있을 때만) · 3 건너뜀(자체 STT 서버·Postgres 통합 — 서버 주소가 있을 때만). ffmpeg 는 `ffmpeg-static` 기준 — 인코더가 빠진 ffmpeg 에서 생기는 4건 실패는 [docs/HANDOFF.md](docs/HANDOFF.md#검증-방법) |
| E2E (목 API) | 96 통과 — 기능별 65(F01~F06 52 · Higgsfield 비주얼 13) + 보안·화면 접근성 19 + 올리기→받아쓰기→전사문 수정→정리→질문하기→근거 이동→내보내기 전체 흐름 1 + 화상 답변 7 + 바로 녹음 3 + 테스트 인프라 1 |
| E2E 데모 AI 모드 | 12 통과 · 4 건너뜀(목 AI 가 필요한 실패·취소 시나리오) — F04·F05 대상 |
| 실제 음성 인식 | 브라우저 Whisper(tiny)·자체 STT 서버(faster-whisper tiny)로 `jfk-speech.mp3` → "…ask not what your country can do for you, ask what you can do for your country." |

Claude·Higgsfield·OpenAI/Groq 는 비용이 들어 개발 환경에서 실제 호출하지 않고 문서 규격대로 만든 목 서버로 검증했습니다. 운영 키로 한 번 확인하세요(아래 한계 참고).

## 개발

| 명령 | 설명 |
| --- | --- |
| `npm run dev` | 개발 서버 |
| `npm run build` / `npm start` | 운영 빌드·실행 (`NEXT_OUTPUT=standalone` 이면 Docker 용 standalone) |
| `npm run typecheck` · `npm run lint` | 타입 검사 · ESLint |
| `npm test` | 단위 테스트 (Vitest) |
| `npm run test:e2e` | E2E (Playwright — 목 API 서버와 앱을 함께 띄움, 먼저 `npm run build`) |
| `npm run db:generate` | 스키마 변경 후 마이그레이션 SQL 생성 (`drizzle/`) |
| `npm run brand:build` | 브랜드 커버 사진(Higgsfield 생성물) 다시 만들기 |

```
src/app/            화면(App Router)과 API(/api/*)
src/components/     UI — 기능별 폴더: media(녹음) · stt(받아쓰기) · editor(전사문) · drafts(정리) · qa(질문하기) · archive(내보내기) · visuals(비주얼)
src/lib/            서버 로직 — db(스키마), jobs(작업 실행기), media, stt, transcripts, ai, exports, higgsfield
src/workers/        브라우저 Whisper Web Worker
stt-server/         자체 호스팅 Whisper 서버 (Python · FastAPI · faster-whisper)
tests/              unit · e2e · mocks(외부 API 목) · fixtures
docs/               명세 · 아키텍처 · 검수 가이드 · 기능별 문서 · 이미지
```

문서: [아키텍처](docs/architecture.md) · [받아쓰기(STT)](docs/features/stt.md) · [전사문](docs/features/editor.md) · [정리·질문하기](docs/features/ai.md) · [출연 신청·출연자 정보](docs/features/guests.md) · [사전 리서치](docs/features/research.md) · [사전 인터뷰](docs/features/pre-interview.md) · [원고·전달](docs/features/script.md) · [내보내기](docs/features/exports.md) · [결과 전달](docs/features/delivery.md) · [검수·내보내기](docs/features/review.md) · [Higgsfield 비주얼](docs/features/higgsfield.md) · [구글 계정 연결](docs/features/google.md)

## 알려진 한계 · 후속

- **화자 구분**은 화자 구분 모델(`gpt-4o-transcribe-diarize`)에서만 자동이며, 긴 녹음을 나누면 구간마다 A/B 표기가 달라질 수 있습니다(전사문의 `화자 이름`으로 한 번에 정리). 정확도·속도·파일 길이 한도는 모델·장비·녹음에 따라 달라 수치를 약속하지 않습니다.
- **바로 녹음의 실시간 자막**은 브라우저 음성 인식에 따릅니다(미리보기이고 저장하지 않음). 기기 안 인식을 지원하는 브라우저는 기본으로 켜지고, 그렇지 않으면 담당자가 켤 때만 브라우저 회사의 서버 인식을 씁니다. 자동 시험은 음성 인식 흉내로 했고, 실제 Chrome 의 기기 안 한국어 자막과 휴대폰 녹음은 실제 기기에서 확인이 필요합니다.
- **브라우저 Whisper**는 탭을 열어 두어야 하고, 큰 모델은 WebGPU 가 필요합니다. 몇 시간짜리 녹음은 서버 받아쓰기를 쓰세요.
- **Claude·Higgsfield** 연결은 공식 문서 규격과 목 서버로 검증했고 실제 계정 호출은 하지 않았습니다 — 운영 키로 첫 정리·질문하기·생성을 확인하세요.
- 내보낸 파일은 만든 시점의 **스냅샷**입니다(이후 고친 내용은 다시 내보내기). HWP·PDF 출력은 없습니다.
- Docker 배포는 **단일 서버** 구성(SQLite + 프로세스 내 작업 실행기)이고, Vercel 배포는 Postgres + Blob + 응답 뒤 작업 실행(`after()`, 하루 1회 cron 백업)입니다. 자세히: [docs/DEPLOY.md](docs/DEPLOY.md)
- 명세상 제외: 영상 편집, OpenCut, 다매체 발행, 실시간 보이스 인터뷰, PG, 자동 매출 연동, 인스타 DM.

## 오픈소스

Next.js · React · Tailwind CSS · Radix UI · SQLite/better-sqlite3 · Drizzle ORM · FFmpeg · wavesurfer.js · OpenAI Whisper · faster-whisper · transformers.js · docx · Pretendard 등 — 전체 목록과 라이선스: [docs/architecture.md](docs/architecture.md#사용한-오픈소스)
