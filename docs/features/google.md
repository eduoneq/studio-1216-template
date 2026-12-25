# 구글 계정 연결 (구글 문서 · 편집 권한 공유 · PDF · Gmail)

> 위치: 설정 › 연결 상태 › **구글 계정** 묶음 (바로 가기 `/settings?connect=google`) · 서버 `src/lib/google/**` · 원고 전달 어댑터 `src/lib/google/delivery.ts`
> 성격: '④ 원고·전달'의 `1. 구글 문서 만들기 (편집 권한 공유)` → `2. 메일 보내기 (PDF 첨부 + 문서 링크)` 를 **대표님 구글 계정으로** 하기 위한 연결. 원고 화면 자체는 이 문서의 범위가 아니다(원고 화면이 아래 '5. 원고 화면에서 부르는 법'의 두 함수를 부른다).

## 1. 대표님용 연결 안내 (3단계)

1. 설정 화면을 연다 — `https://studio-1216.vercel.app/settings?connect=google` (이 주소로 들어오면 구글 계정 묶음까지 내려가 `구글 계정 연결` 버튼에 커서가 놓인다)
2. `구글 계정 연결` 을 누른다.
3. 원고를 보낼 구글 계정을 고르고 `허용` 을 누른다. ('확인되지 않은 앱' 안내가 나오면 `고급` → `… (으)로 이동` 을 누르면 된다 — 아래 3.3)

돌아오면 묶음에 연결한 메일 주소와 `연결됨` 이 보인다. 담당자가 대표님께 이 안내를 보낼 때는 묶음의 `연결 안내 복사` 로 위 3줄(설정 주소 포함)을 복사해 카카오톡·메일에 붙여 넣는다.

| 상태(칩) | 언제 | 화면 |
| --- | --- | --- |
| `개발자 설정 필요` | 서버에 `GOOGLE_CLIENT_ID` · `GOOGLE_CLIENT_SECRET` 이 없다 | “개발자 설정이 필요해요…” + 비어 있는 환경 변수 이름 + 구글 클라우드에 넣을 **승인된 리디렉션 URI**(복사 버튼). 연결 버튼은 없다 |
| `연결 필요` | 설정은 있고 연결한 계정이 없다 | 기본 버튼 `구글 계정 연결` · `연결 안내 복사`. 토큰을 암호화할 키가 없으면(Vercel 에서 `GOOGLE_TOKEN_KEY`·`STUDIO_SESSION_SECRET`·`STUDIO_PASSWORD` 가 모두 비었을 때) 버튼을 막고 사유를 적는다 |
| `연결됨` | 연결한 계정의 연결 키가 살아 있다 | 메일 주소 · 쓸 수 있는 기능(구글 문서 만들기·공유 · Gmail 임시보관함·보내기) · 연결/마지막 사용 시각 · `다시 연결` · `연결 끊기` |
| `다시 연결 필요` | 구글이 연결 키를 받지 않는다(대표님이 구글 계정에서 접근을 취소, 6개월 미사용, Gmail 권한이 있는 상태에서 비밀번호 변경, 시험 상태 7일 만료 등) 또는 서버 암호화 키가 바뀌었다 | 사유 한 줄 + 기본 버튼 `다시 연결` · `연결 끊기` |

허용 화면에서 일부 항목만 체크하면 연결은 되지만 “허용되지 않은 기능: …” 한 줄이 남고, 그 기능을 쓰는 순간 “설정에서 '다시 연결'을 누르고 … 항목을 허용해 주세요” 라고 안내한다.

**연결 끊기** — 확인 대화상자(“구글 계정 연결을 끊을까요?”) 뒤 구글에 연결 키 취소를 요청하고(`/revoke`) 서버에 저장한 연결 정보를 지운다. 구글이 응답하지 않아도 서버 쪽 정보는 지운다. 이미 만든 구글 문서와 보낸 메일은 대표님 드라이브·Gmail 에 그대로 남는다. 대표님이 구글 계정 › 보안 › '타사 앱 및 서비스'(<https://myaccount.google.com/connections>)에서 직접 끊어도 되고, 그러면 다음 사용 때 `다시 연결 필요` 로 바뀐다.

## 2. 개발자용 구글 클라우드 설정

대표님 구글 계정(또는 스튜디오가 관리하는 계정)으로 한 번만 한다. 모든 값은 서버 환경 변수로만 넣고 저장소·문서에 적지 않는다.

1. **프로젝트** — <https://console.cloud.google.com> 에서 새 프로젝트(예: `studio1216`).
2. **API 켜기** — `API 및 서비스 › 라이브러리` 에서 **Google Drive API** 와 **Gmail API** 를 사용 설정. (안 켜면 연결은 되지만 문서 만들기·메일에서 “관리자가 구글 클라우드에서 … API 를 켜야 해요” 로 멈춘다 — 오류 코드 `GOOGLE_API_DISABLED`)
3. **OAuth 동의 화면 (Google Auth Platform)**
   - 브랜딩: 앱 이름 `스튜디오1216`, 지원 메일, 개발자 연락처. 앱 홈페이지·개인정보처리방침 주소는 `https://studio-1216.vercel.app/legal/privacy`.
   - 대상(Audience): **외부(External)** 를 고르고 게시 상태를 **프로덕션(In production)** 으로 바꾼다. **시험(Testing) 상태로 두지 않는다** — 시험 상태에서는 연결 키가 7일 뒤 만료되어 대표님이 매주 다시 연결해야 한다(3.2).
   - 데이터 액세스(범위): 아래 4개를 추가한다.

     | 범위 | 분류 | 쓰는 곳 |
     | --- | --- | --- |
     | `openid`, `email` (`…/auth/userinfo.email`) | 기본 | 연결한 계정 주소 표시 |
     | `https://www.googleapis.com/auth/drive.file` | 비민감 | 이 앱이 만든 문서만 — 구글 문서 만들기 · 편집 권한 공유 · PDF 받기 |
     | `https://www.googleapis.com/auth/gmail.compose` (기본) | **제한(restricted)** | Gmail 임시보관함 만들기 + 보내기 |
     | `https://www.googleapis.com/auth/gmail.send` (`GOOGLE_GMAIL_SCOPE=send` 일 때만) | 민감(sensitive) | 보내기만. 임시보관함은 쓰지 않는다 |

4. **클라이언트 ID** — `사용자 인증 정보 › 사용자 인증 정보 만들기 › OAuth 클라이언트 ID` · 유형 **웹 애플리케이션** · 승인된 리디렉션 URI:
   `https://studio-1216.vercel.app/api/settings/google/callback`
   (주소를 바꿔 배포하면 그 주소 + `/api/settings/google/callback` 을 추가한다. 로컬 개발은 `http://localhost:3000/api/settings/google/callback`. 설정 화면의 `개발자 설정 필요` 상태가 지금 서버 기준 주소를 보여 준다.)
5. **환경 변수** — Vercel 프로젝트 설정(Production)에 넣고 다시 배포한다.

| 이름 | 필수 | 값 |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | 예 | 4번의 클라이언트 ID (`….apps.googleusercontent.com`) |
| `GOOGLE_CLIENT_SECRET` | 예 | 4번의 클라이언트 보안 비밀 |
| `GOOGLE_REDIRECT_URI` | 아니오 | 비우면 요청 주소 + `/api/settings/google/callback`. 프록시·여러 도메인으로 주소가 흔들릴 때만 고정 |
| `GOOGLE_GMAIL_SCOPE` | 아니오 | `compose`(기본, 임시보관함 + 보내기) · `send`(보내기만, 제한 범위를 쓰지 않음) |
| `GOOGLE_TOKEN_KEY` | 아니오 | 연결 키 암호화 재료(32자 이상 임의 문자열). 비우면 `STUDIO_SESSION_SECRET` → `STUDIO_PASSWORD`. **바꾸면 저장된 연결을 풀 수 없어 `다시 연결 필요`** |

`GOOGLE_API_BASE_URL` 은 시험 전용(가짜 구글 서버 주소)이고 `STUDIO_ENABLE_TEST_ROUTES=1` 또는 `NODE_ENV=test` 일 때만 읽는다.

### 2.1 게시 방식 고르기

| 방식 | 누가 연결 | 확인되지 않은 앱 화면 | 연결 키 만료 | 비고 |
| --- | --- | --- | --- | --- |
| **외부 + 프로덕션, 미인증 (권장)** | 아무 구글 계정 (누적 100명까지) | 나온다 — `고급` → `이동` 으로 넘어간다 | 7일 만료 없음(취소·6개월 미사용·비밀번호 변경 등만) | 이 서비스는 대표님 계정 1개만 연결한다. 구글 인증 심사는 받지 않는다 |
| 개인 모드(Personal) | **프로젝트를 만든 계정만** | 나오지 않는다 | 7일 만료 없음 | 대표님 계정으로 프로젝트를 만들 때만. 한 번 바꾸면 되돌릴 수 없고 다른 계정은 `client_user_mismatch` |
| 외부 + 시험(Testing) | 시험 사용자로 등록한 계정(최대 100) | 나온다 | **7일 뒤 만료** | 개발 중에만 |
| 내부(Internal) | 같은 Google Workspace 조직 계정 | 나오지 않는다 | 7일 만료 없음 | Workspace 조직이 있을 때만. 개인 Gmail 은 해당 없음 |

## 3. 확인한 사실과 출처 (2026-12-23 구글 공식 문서)

### 3.1 범위 분류

- `drive.file` 은 **비민감**이며 “이 앱이 만들었거나 사용자가 이 앱으로 연 파일”만 다룬다. 파일 만들기(변환 업로드) · 권한 만들기 · 내보내기를 모두 이 범위로 쓴다. — <https://developers.google.com/workspace/drive/api/guides/api-specific-auth>, <https://developers.google.com/identity/protocols/oauth2/scopes>
- `gmail.send` 는 **민감**, `gmail.compose` 는 **제한** 범위. 임시보관함 만들기(`users.drafts.create`)는 `mail.google.com` · `gmail.modify` · `gmail.compose` 중 하나만 받는다 — `gmail.send` 로는 임시보관함을 만들 수 없다. — <https://developers.google.com/workspace/gmail/api/auth/scopes>, <https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.drafts/create>, 제한 범위 목록 <https://support.google.com/cloud/answer/13464325>
- 제한 범위로 **구글 인증을 받으려면** 매년 보안 평가(CASA)를 거쳐야 한다. — <https://support.google.com/cloud/answer/13465431>

### 3.2 미인증 앱 · 게시 상태 · 연결 키 만료

- 미인증 앱은 동의 화면 앞에 '확인되지 않은 앱' 화면이 나올 수 있다. — <https://support.google.com/cloud/answer/7454865>
- 사용자가 100명 미만이면 인증 없이 쓸 수 있고 “사용자는 확인되지 않은 앱 경고를 넘어 로그인할 수 있다”. 내부 앱은 이 화면과 100명 한도가 없다. — <https://support.google.com/cloud/answer/13464323>
- 시험 상태: 시험 사용자로 등록한 계정만(최대 100), 연결 키는 **7일 뒤 만료**(이름·메일·프로필 범위만 요청할 때는 예외). 개인 모드는 프로젝트를 만든 계정만 허용하며 인증·확인되지 않은 앱 화면·7일 만료가 없다. — <https://support.google.com/cloud/answer/15549945>, <https://developers.google.com/identity/protocols/oauth2/production-readiness/overview>
- 연결 키(refresh token)가 멈추는 경우: 사용자가 접근 취소, 6개월 미사용, **Gmail 범위가 있는 상태에서 비밀번호 변경**, 계정·클라이언트당 살아 있는 연결 키 수 초과(오래된 것부터 무효), 시간 제한 접근 만료, 관리자 제한, 시험 상태 7일. — <https://developers.google.com/identity/protocols/oauth2#expiration>

**결론**: 제한 범위(`gmail.compose`)가 대표님 1명 사용까지 막는다는 문구는 공식 문서에 없다. 미인증 프로덕션 앱은 100명 미만에서 경고를 넘어 허용할 수 있으므로 **기능을 빼지 않고 `gmail.compose` 를 기본**으로 했다. 다만 이 동작은 실제 구글 계정으로 확인하지 못했다(미검증, 6장). 막히거나 구글 인증을 받아야 하는 상황이 되면 `GOOGLE_GMAIL_SCOPE=send` 로 바꾸면 민감 범위만 쓰고(보안 평가 대상 아님), 원고 화면은 `Gmail 임시보관함에 넣기` 를 끄고 `바로 보내기` 만 쓴다(`googleDeliveryCapabilities().gmailDraft === false`).

### 3.3 OAuth 흐름

- 웹 서버 흐름: `https://accounts.google.com/o/oauth2/v2/auth` (`access_type=offline` 으로 연결 키, `prompt=consent`, `include_granted_scopes=true`, `state`, `login_hint`) → `https://oauth2.googleapis.com/token` 교환 → 취소 `https://oauth2.googleapis.com/revoke`. — <https://developers.google.com/identity/protocols/oauth2/web-server>
- PKCE `code_challenge_method=S256`(검증자 43~128자). 방법을 빼면 `plain` 으로 처리되므로 항상 `S256` 을 보낸다. — <https://developers.google.com/identity/protocols/oauth2/native-app>
- 사용자는 동의 화면에서 범위를 골라 허용할 수 있다(세분화 동의) — 그래서 응답의 `scope` 로 실제 허용된 기능을 다시 계산한다.

### 3.4 Drive · Gmail API

- 구글 문서로 변환 업로드: `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart` (`multipart/related` — 첫 부분 JSON 메타데이터 `mimeType: application/vnd.google-apps.document`, 둘째 부분 HTML). — <https://developers.google.com/workspace/drive/api/guides/manage-uploads>
- PDF: `GET /drive/v3/files/{id}/export?mimeType=application/pdf`, **내보내기 결과 10MB 한도**. — <https://developers.google.com/workspace/drive/api/reference/rest/v3/files/export>, <https://developers.google.com/workspace/drive/api/guides/ref-export-formats>
- 권한: `POST /drive/v3/files/{id}/permissions` 한 번에 한 사람. `sendNotificationEmail` 은 사용자·그룹에 대해 기본 `true` 이고, 알림을 끈 채 `emailMessage` 를 넣으면 403. — <https://developers.google.com/workspace/drive/api/reference/rest/v3/permissions/create>
- 메일: `POST https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send` · `…/drafts` (`uploadType=media`, 본문 `message/rfc822`). — <https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send>, <https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.drafts/create>
- 할당량: 사용자당 분당 6,000 단위, `messages.send` 100 단위, `drafts.create` 10 단위. — <https://developers.google.com/workspace/gmail/api/reference/quota>

## 4. 동작 방식

```mermaid
sequenceDiagram
  participant UI as 설정 › 구글 계정
  participant S as /api/settings/google/start
  participant G as 구글 로그인
  participant C as /api/settings/google/callback
  participant DB as google_accounts
  UI->>S: 구글 계정 연결 (로그인 세션 필요)
  S->>S: state · PKCE 검증자 생성 → 암호화 쿠키(10분, HttpOnly, SameSite=Lax, Path=/api/settings/google)
  S-->>G: 302 동의 화면 (S256 · offline · consent)
  G-->>C: code · state
  C->>C: 쿠키의 state 와 비교 · 쿠키 지움
  C->>G: code + 검증자 → 토큰 (refresh token · id_token · scope)
  C->>C: id_token(aud 확인) 또는 userinfo 로 메일 주소
  C->>DB: refresh token 을 AES-256-GCM 으로 암호화해 저장 (access token 은 저장하지 않음)
  C-->>UI: 303 /settings?google=connected#google
```

- **저장하는 것**: 연결한 메일 주소, 구글 계정 번호(sub), 허용된 범위 목록, 암호화한 연결 키, 상태(연결됨/다시 연결 필요)와 사유, 연결·마지막 사용 시각 — 표 `google_accounts`(마이그레이션 `0011_google`, 행 하나 `default`). access token 은 서버 메모리에만 잠시 두고(만료 1분 전 갱신) 저장하지 않는다.
- **암호화**: `v1.<키 id>.<iv>.<tag>.<암호문>` · AES-256-GCM · 키는 HKDF-SHA256(`GOOGLE_TOKEN_KEY` → `STUDIO_SESSION_SECRET` → `STUDIO_PASSWORD` → 로컬 `DATA_DIR/google-token.key`, Vercel 에서는 파일 키를 만들지 않음) · 용도별 AAD(`refresh-token`, `oauth-state`). 키가 바뀌어 풀리지 않으면 `다시 연결 필요` 로 바꾸고 토큰을 쓰지 않는다.
- **다른 계정으로 다시 연결**하면 예전 계정의 연결 키를 구글에 취소 요청한 뒤 새 계정으로 바꾼다. 메일 주소를 받지 못했거나 암호화 키가 없어 저장하지 못하면 방금 받은 연결 키도 취소한다.
- **콜백 사유**: 실패하면 `/settings?google=error&reason=<코드>#google` 로 돌아가 화면에 정해진 문구만 보인다(`access_denied` · `state` · `no_refresh` · `no_email` · `exchange` · `config` · `key`). 주소의 글자를 화면에 그대로 쓰지 않는다.
- **주소 기준**: 리디렉션 URI 는 브라우저가 보낸 `Host`(Vercel 은 `x-forwarded-host`) 기준으로 만든다. Next 가 `req.url` 의 호스트를 `localhost` 로 바꾸는 경우가 있어 `127.0.0.1` 로 연 화면에서 쿠키가 다른 호스트에 남는 문제를 막는다. 리디렉션 `Location` 은 상대 주소다.

### 4.1 REST 를 직접 부르는 이유 (googleapis 패키지를 쓰지 않음)

쓰는 엔드포인트가 7개(토큰·취소·userinfo·Drive 업로드·권한·내보내기·Gmail 업로드 2개)뿐이라 `fetch` 로 충분하다. `googleapis` 는 설치 크기가 커서 Vercel 함수 번들·콜드 스타트를 늘리고, 시험에서는 기본 주소만 바꿔 같은 가짜 서버(`tests/mocks/google.ts`)로 돌릴 수 있다. 요청마다 시간 한도(토큰 20초, 문서 만들기 60초, PDF 90초, 메일 60초)를 두고 전체 남은 시간으로 다시 줄인다.

### 4.2 오류 → 한국어 사유

| 구글 응답 | 코드 | 화면 문구(요지) |
| --- | --- | --- |
| `invalid_grant` · `unauthorized_client`, API 401(새 access token 으로 한 번 더 불러도 401) | `GOOGLE_RECONNECT` | 연결이 만료되었거나 취소되었어요 → 설정에서 다시 연결 (상태도 `다시 연결 필요` 로 바뀜) |
| `invalid_client` | `GOOGLE_NOT_CONFIGURED` | 클라이언트 ID·보안 비밀 확인 |
| `accessNotConfigured`, `SERVICE_DISABLED` | `GOOGLE_API_DISABLED` | 구글 클라우드에서 Drive/Gmail API 를 켜야 해요 |
| `insufficientPermissions` · `ACCESS_TOKEN_SCOPE_INSUFFICIENT` | `GOOGLE_SCOPE_MISSING` | 다시 연결하고 모든 항목 허용 |
| Gmail 메시지에 'sending limit' · 'daily sending quota' | `GOOGLE_SEND_LIMIT` | 하루 보내기 한도 — 내일 또는 다른 방법 |
| 429, `rateLimitExceeded` · `userRateLimitExceeded` · `quotaExceeded` · `dailyLimitExceeded` · `RESOURCE_EXHAUSTED` | `GOOGLE_QUOTA` (다시 시도 가능, `Retry-After`) | 1분쯤 뒤 다시 시도 |
| Gmail 400 + 메시지에 To/Cc/Bcc header · recipient · address | `GOOGLE_BAD_ADDRESS` | 받는 사람 주소 확인 |
| Drive `exportSizeLimitExceeded` · 413 | `GOOGLE_TOO_LARGE` | PDF 내보내기 한도 10MB |
| 404 | `GOOGLE_NOT_FOUND` | 문서를 찾지 못했어요 |
| 5xx, 연결 실패 / 시간 초과 | `GOOGLE_UNAVAILABLE` / `GOOGLE_TIMEOUT` | 잠시 뒤 다시 시도 |

기술 상세에는 구글의 HTTP 상태와 사유 코드만 남기고 토큰·본문은 남기지 않는다.

## 5. 원고 화면에서 부르는 법 (`src/lib/google/delivery.ts`, 서버 전용)

```ts
import { googleDeliveryCapabilities, deliverScriptViaGoogle, deliveryPartial } from "@/lib/google/delivery";

const caps = googleDeliveryCapabilities();
// { googleDocs, gmailDraft, gmailSend, account: "대표님 메일" | null, reason: "연결 필요 사유" | null }

const r = await deliverScriptViaGoogle({
  title: "[하고잡] 김하늘 대표 인터뷰 원고",
  html: "<h1>…</h1><p>…</p>",                 // 원고 HTML (조각이어도 됨, utf-8 메타를 붙여 올림)
  shareTo: ["guest@example.com", "channel@example.com"], // 편집 권한 (shareRole 기본 writer)
  mail: {
    to: ["guest@example.com", "channel@example.com"],
    subject: "[하고잡] 인터뷰 원고를 보내 드려요",     // 한글 제목은 RFC 2047 로 인코딩
    text: "메일에 덧붙일 말",                      // 끝에 '문서 링크: …' 를 붙임(appendDocLink 기본 true)
    attachPdf: true,                             // 구글 문서를 PDF 로 내보내 첨부(한글 파일명 RFC 2231)
    mode: "draft",                               // 'draft' = Gmail 임시보관함에 넣기, 'send' = 바로 보내기
    fromName: "하고잡",
  },
});
// r = { account, docId, docUrl, shared[{email, notified}], pdfBytes: Buffer|null, pdfFileName,
//       messageId, draftId, threadId, log: [{ at, step, message }] }
```

- `log[].message` 는 화면 기록에 그대로 쓴다: `구글 문서 생성: …` · `편집 권한 공유: a, b` · `PDF 만들기: ….pdf (12KB)` · `Gmail 임시보관함에 넣음: a, b (PDF 첨부)` · `메일 보냄: a, b (PDF 첨부)`.
- 주소는 **시작 전에 모두** 확인한다(잘못된 주소가 있으면 문서를 만들지 않고 `GOOGLE_BAD_ADDRESS`). 한 메일에 받는 사람·참조 합쳐 100명까지.
- 중간 단계에서 실패하면 `AppError` 를 던지고, 그때까지 한 일은 `deliveryPartial(err)` → `{ docId, docUrl, shared, log, failedStep }`. 다시 시도할 때 `existingDocId: partial.docId` 를 넘기면 문서를 다시 만들지 않는다.
- 공유는 기본으로 구글 초대 메일을 보내지 않는다(메일은 2단계에서 따로 보내므로). 구글 계정이 아닌 주소라 구글이 알림 없는 공유를 거절하면(`invalidSharingRequest`) 초대 메일을 켜서 한 번 더 시도하고 기록에 `(구글 초대 메일: …)` 로 남긴다.
- 시간: 전체 240초(기본, `budgetMs` 10~280초) 안에서 단계마다 남은 시간으로 요청 시간을 줄인다(Vercel 함수 300초).
- 크기: 원고 HTML 5MB, 메일 전체(첨부 포함) 20MB, PDF 는 구글 내보내기 10MB.
- 범위가 부족하면 시작 전에 `GOOGLE_SCOPE_MISSING`(예: `GOOGLE_GMAIL_SCOPE=send` 인데 `mode: "draft"`).

## 6. 시험

| 시험 | 내용 |
| --- | --- |
| `tests/unit/google-mime.test.ts` (19) | 주소 정리 · RFC 2047 한글 제목(75자 이하 인코딩 단어, 접기) · RFC 2231 한글 파일명 · 헤더 줄바꿈 주입 차단 · 첨부 구조를 독립 MIME 해석기(`tests/mocks/mime-parse.ts`)로 되읽기 · 범위 → 기능 · 연결 안내 문구 · 구글 오류 → 원인별 사유 |
| `tests/unit/google-connect.test.ts` (21) | 가짜 구글 서버로 연결(state·PKCE 검증) · 암호화 저장 · 범위별 기능 · 다른 계정 재연결 시 예전 키 취소 · 문서·공유(구글 계정 아닌 주소 재시도)·PDF·임시보관함·보내기 · 할당량·주소 오류·API 꺼짐·10MB 사유 · `invalid_grant` → 다시 연결 필요 · 키 변경 · 연결 끊기 |
| `tests/e2e/google-account.spec.ts` (3) | 설정에서 연결 → `연결됨` → 시험 경로로 문서·공유·PDF·임시보관함·보내기 → `연결 끊기` / 만료(`invalid_grant`) → `다시 연결 필요` → 다시 연결 → 거부 시 안내 / 개발자 설정 필요(390px, 가로 넘침 없음) |

가짜 구글 서버는 E2E 가짜 서버(`tests/mocks/server.ts`)의 `/google/*` 에 있다(`tests/mocks/google.ts`). 시험 경로 `GET/POST /api/dev/google` 은 `STUDIO_ENABLE_TEST_ROUTES=1` 일 때만 열린다.

## 7. 미검증 (실제 구글 계정·클라이언트가 없어 확인하지 못한 것)

- 실제 구글 서버 호출 전부 — 동의 화면 문구, 토큰 응답의 `scope` 표기, Drive 변환 결과(HTML 서식이 구글 문서에 얼마나 남는지), PDF 모양, Gmail 의 한글 제목·파일명 표시.
- 미인증 프로덕션 앱에서 **제한 범위 `gmail.compose`** 를 대표님 계정이 '고급 → 이동'으로 허용할 수 있는지(공식 문서에 막는다는 문구는 없음). 막히면 `GOOGLE_GMAIL_SCOPE=send`.
- 개인 모드에서 제한 범위를 허용하는지(공식 문서에 언급 없음).
- 구글 계정이 아닌 주소에 알림 없이 공유할 때 구글이 거절하는 정확한 응답(코드는 `invalidSharingRequest` 400 으로 가정하고 초대 메일을 켜서 다시 시도).
- Gmail 업로드 엔드포인트의 메일 크기 상한(문서에 숫자 없음 — 코드는 20MB 로 막음)과 계정별 하루 보내기 한도.

진단 한 줄(연결 후 서버에서): `curl -s -b <로그인 쿠키> https://studio-1216.vercel.app/api/settings/google | jq '{state, email, scopes, capabilities, problem}'`
