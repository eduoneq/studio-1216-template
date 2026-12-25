# 결과 전달 — 메일 보내기 · 공유 링크 · 묶어 받기(ZIP)

> 검수 기준: **설정에서 메일 계정을 연결해 시험 메일을 받고, 내보낸 파일을 메일·로그인 없는 공유 링크·ZIP 으로 전달할 수 있다.**
> 화면: **설정 › 연결 상태 › 메일 보내기**, 인터뷰 › **내보내기** 탭 › **내보낸 파일** 목록, 공개 받기 화면 `/s/<토큰>`.

내보낸 파일([내보내기](exports.md))을 다른 사람에게 건네는 세 가지 길입니다. 여러 채널 자동 올리기는 이 기능에 들어 있지 않습니다.

```
 설정 ─ 메일 보내기 ─ [메일 연결하기] ─ 1 서비스 고르기 ─ 2 준비하기 ─ 3 연결하기
                                                                    │ 연결 확인(SMTP) → 시험 메일(내 주소로)
                                                                    └ 성공했을 때만 저장(앱 비밀번호는 AES-256-GCM 암호문)
 내보내기 탭 ─ 내보낸 파일
   ├ 줄마다 [...] ─ 메일로 보내기 ─ 받는 사람·참조·제목·메시지 ─ 첨부(합계 20MB 이하) 또는 링크
   │              └ 공유 링크 복사 ─ 7일 링크를 만들어 바로 복사(기간 1·7·30일, 언제든 끊기)
   └ [여러 개 고르기] ─ 메일로 보내기(여러 파일) · 묶어 받기(ZIP)
 받는 사람 ─ /s/<토큰> ─ 파일 이름·크기·만료 시각 ─ [내려받기] (로그인 없음)
```

| 부분 | 하는 일 | 일상 비유 |
| --- | --- | --- |
| 메일 연결 | 대표님 메일 계정(SMTP)으로 보내도록 한 번 연결 | 우체국에 보내는 사람 도장 등록 |
| 앱 비밀번호 | 메일 서비스가 프로그램용으로 따로 만들어 주는 비밀번호 | 집 열쇠 대신 택배함 전용 번호 |
| 공유 링크 | 주소만 알면 로그인 없이 파일 하나를 받는 링크 | 기간이 정해진 보관함 열쇠 |
| 묶어 받기(ZIP) | 고른 파일을 압축 파일 하나로 | 서류를 봉투 하나에 담기 |

## 화면

| 영역 | 내용 |
| --- | --- |
| 설정 › 메일 보내기 | 상태 칩(`연결됨`·`연결 필요`·`다시 연결 필요`). 연결 전: 안내 + `메일 연결하기` + `연결 안내 복사`. 연결 뒤: 보내는 주소 · 서비스 · 보내는 이름 · 마지막 확인 시각, `시험 메일 보내기` · `다시 연결` · `연결 끊기`(확인 대화상자) · `연결 안내 복사`. 서버 환경 변수(`SMTP_*`)로 연결돼 있으면 '서버 설정으로 연결됨 · host:port. 이 화면에서는 바꿀 수 없어요.' |
| 메일 연결 대화상자 | 1 `서비스 고르기`(Gmail · 네이버 메일 · 다음 메일 · 직접 입력) → 2 `준비하기`(서비스별 준비 단계, Gmail 은 앱 비밀번호 화면·Google 도움말 링크, '서비스 화면 이름은 바뀔 수 있어요.') → 3 `연결하기`(메일 주소 · 앱 비밀번호(보기/가리기) · 보내는 이름, 직접 입력은 서버 주소 · 포트 · 보안 방식) → `연결하고 시험 메일 보내기` → `연결됐어요`. 실패하면 사유를 `연결하지 못했어요` 상자로 보여 주고 저장하지 않음 |
| 연결 안내 주소 | `/settings?connect=mail` — 열면 연결 대화상자가 바로 열림. `연결 안내 복사`는 이 주소와 준비할 것(서비스 고르기 · 앱 비밀번호 · 시험 메일)을 대표님께 보낼 글로 복사 |
| 내보낸 파일 | 줄마다 `...`(메일·공유 링크) 메뉴: `메일로 보내기` · `공유 링크 복사`. 위 `여러 개 고르기` → 체크박스 · 'N개 골랐어요' · `모두 고르기`/`모두 빼기` · `메일로 보내기` · `묶어 받기(ZIP)` · 고르기 그만. 삭제 확인 문구에 '이 파일의 공유 링크도 함께 끊겨요' |
| 메일로 보내기 | 보내는 주소, 받는 사람(칩 — 쉼표·세미콜론·엔터로 추가, 엔터로는 보내지 않음), 최근 보낸 주소(이 브라우저에 8개까지), `참조 넣기`, 제목(`[스튜디오1216] 인터뷰이름 결과 파일`), 메시지(기본 3줄), 첨부할 파일 목록과 합계. 합계 20MB 이하면 `첨부 대신 링크로 보내기` 스위치, 넘으면 '합계가 20MB 를 넘어 링크로 보내요…'. 연결 전이면 '먼저 메일을 연결해 주세요' + `설정에서 연결하기` |
| 공유 링크 | 기간(1일·7일·30일) + `링크 만들기`, 링크 주소 + `복사`, 살아 있는 링크 목록(만료 시각 · 만든 때 · 내려받기 횟수 · `복사` · `끊기`). 메뉴의 `공유 링크 복사`로 열면 이 브라우저가 아는 링크를 복사하고, 없으면 7일 링크를 만들어 복사 |
| 공개 받기 `/s/<토큰>` | 로고 · '파일 받기' · 파일 이름 · 형식·크기 · (음성·영상은 재생기) · `내려받기` · 'YYYY.MM.DD HH:MM까지 받을 수 있어요.' · 개인정보 처리 안내 링크. 만료·끊김·없는 링크는 모두 '링크가 만료됐거나 끊겼어요' |

## 대표님이 메일을 연결하는 순서

담당자가 설정 › 메일 보내기의 `연결 안내 복사`로 받은 글을 대표님께 보냅니다. 대표님은 글 속 주소(`…/settings?connect=mail`)를 열고 아래대로 합니다.

| 서비스 | 미리 할 일 | 넣는 값 |
| --- | --- | --- |
| Gmail | Google 계정 › 보안에서 2단계 인증 켜기 → 앱 비밀번호 화면(<https://myaccount.google.com/apppasswords>)에서 앱 이름(예: 스튜디오1216)으로 16자리 비밀번호 만들기 | Gmail 주소 전체 + 16자리 앱 비밀번호(띄어쓰기는 빼고 저장). 회사·학교 계정은 관리자가 앱 비밀번호를 막았을 수 있음(<https://support.google.com/accounts/answer/185833>) |
| 네이버 메일 | 메일 › 환경설정 › POP3/IMAP 설정에서 'IMAP/SMTP 사용' 켜기 → 내정보 › 보안 설정에서 2단계 인증 켜기 → 애플리케이션 비밀번호 만들기 | 네이버 메일 주소 전체 + 애플리케이션 비밀번호 |
| 다음 메일 | 메일 › 환경설정 › IMAP/POP3 에서 'IMAP/SMTP 사용' 켜기 → (카카오 계정 2단계 인증을 쓰면) 카카오 계정 › 보안에서 앱 비밀번호 만들기 | 다음 메일 주소 전체 + 비밀번호(2단계 인증이면 앱 비밀번호) |
| 직접 입력 | 메일 서비스의 SMTP 안내에서 서버 주소·포트·보안 방식 확인, 필요하면 SMTP 사용 켜기 | 서버 주소 · 포트(465 = SSL/TLS, 587 = STARTTLS) · 아이디(보통 주소 전체) · 비밀번호 |

- 프리셋 서버: Gmail `smtp.gmail.com:465`, 네이버 `smtp.naver.com:465`, 다음 `smtp.daum.net:465`(모두 SSL/TLS). 프리셋은 서버 주소를 화면에서 바꿀 수 없습니다.
- 서비스 화면 메뉴 이름은 바뀔 수 있습니다. 네이버·다음은 공식 안내 주소를 확인하지 못해 링크 없이 화면 경로만 적었습니다.
- 시험 메일은 연결한 주소 자신에게 갑니다(제목 '스튜디오1216 메일 연결이 끝났어요'). 받은편지함에서 확인하면 연결이 끝난 것입니다.

## 파일

| 파일 | 역할 |
| --- | --- |
| `src/lib/mail/catalog.ts` | (화면·서버 공용) 서비스 프리셋·준비 단계, 주소 검사·가리기(`maskEmail`), 한도(첨부 20MB · 받는 사람+참조 10명 · 파일 20개), 기본 제목·메시지, 연결 안내 글(`mailConnectGuideText`), API 타입 |
| `src/lib/mail/secret.ts` | 앱 비밀번호 암호화(AES-256-GCM, HKDF-SHA256 키, 형식 `v1.<키 id>.<iv>.<tag>.<암호문>`, AAD 고정). 키 우선순위와 키 바뀜·변조 구분 |
| `src/lib/mail/transport.ts` | nodemailer 11 SMTP 연결 옵션(제한 시간, TLS 1.2 이상, 587 은 STARTTLS 필수, 파일·URL 첨부 읽기 막음), 전체 마감 시간(연결 20초 · 보내기 120초), 시험용 SMTP 돌림 |
| `src/lib/mail/errors.ts` | SMTP 오류 → 한국어 사유 코드(`MAIL_AUTH`·`MAIL_TIMEOUT`·`MAIL_HOST`·`MAIL_TLS`·`MAIL_RECIPIENT`·`MAIL_TOO_LARGE`·`MAIL_CONNECTION`·`MAIL_REJECTED`·`MAIL_RETRY`·`MAIL_FAILED`), 기술 상세에서 비밀번호·base64·AUTH 문자열·서버 경로 가리기 |
| `src/lib/mail/env.ts` | 서버 환경 변수 `SMTP_*` 연결(있으면 화면 연결보다 우선) |
| `src/lib/mail/repo.ts` · `compose.ts` · `service.ts` | `mail_settings` 한 줄(id `default`) 읽고 쓰기, 시험 메일·결과 메일 본문(텍스트 + 인라인 스타일 HTML), 연결 확인·저장·보내기·끊기. 글 한 통 보내기 `sendMessageMail`·`composeMessageMail`(출연 확정 안내 메일이 씀, [출연 신청](guests.md)) |
| `src/lib/share/catalog.ts` · `service.ts` | 공유 링크 기간·토큰 모양·응답 헤더, 토큰 만들기(32바이트 base64url)·해시(SHA-256) 저장·찾기(시간 일정 비교)·끊기·내려받기 횟수, 링크 주소의 앱 주소(`publicOrigin`) |
| `src/lib/share/zip.ts` | ZIP 스트림(fflate, 한글 이름 UTF-8 표시 0x800 · NFC · 같은 이름 ` (2)`), ZIP 이름 `인터뷰이름_결과물_YYMMDD.zip`, 텍스트 계열만 압축 |
| `src/app/api/settings/mail/route.ts` · `test/route.ts` | `GET` 상태 · `POST` 연결(확인 → 시험 메일 → 저장) · `DELETE` 끊기 · `POST test` 시험 메일 |
| `src/app/api/projects/[projectId]/send/route.ts` | `POST` 메일 보내기 |
| `src/app/api/projects/[projectId]/exports/zip/route.ts` | `POST` 묶어 받기 |
| `src/app/api/exports/[exportId]/share/route.ts` · `[linkId]/route.ts` | 공유 링크 목록·만들기 · 끊기 |
| `src/app/api/s/[token]/route.ts` · `src/app/s/[token]/page.tsx` | 공개 내려받기(로그인 없음, Range) · 공개 받기 화면 |
| `src/proxy.ts` · `src/lib/public-paths.ts` | `/s/` 화면은 접속 비밀번호가 켜져 있어도 로그인 없이 열고 `X-Robots-Tag: noindex, nofollow` · `Cache-Control: private, no-store` · `Referrer-Policy: no-referrer` |
| `src/components/mail/*` | 설정 묶음(`mail-settings.tsx`) · 연결 대화상자(`connect-dialog.tsx`) · 메일로 보내기(`send-dialog.tsx`) · 훅·최근 주소(`use-mail.ts`) |
| `src/components/share/*` | 공유 링크 대화상자 · 공개 화면 조각 · 훅(링크 주소 기억 · 복사 · ZIP 내려받기) |
| `src/components/archive/archive-list.tsx` | 내보낸 파일 목록의 메뉴·여러 개 고르기·선택 막대 |
| `drizzle/0006_delivery.sql` · `drizzle-pg/0006_delivery.sql` | `mail_settings` · `share_links` 표(추가만, PG 는 `IF NOT EXISTS`) |

## 동작 방식

### 메일 연결과 비밀번호 보관

- 연결 순서: 입력 정리(프리셋은 서버 고정, 앱 비밀번호의 띄어쓰기 제거, 아이디는 주소 전체) → 암호화 키 확인 → SMTP 연결·로그인 확인 → 연결한 주소로 시험 메일 → **성공했을 때만** `mail_settings` 에 저장. 실패하면 아무것도 저장하지 않습니다.
- 앱 비밀번호는 DB 에 AES-256-GCM 암호문으로만 남고, 화면·API 응답·활동 기록·오류 상세에 다시 나오지 않습니다. 화면에는 비밀번호를 보여 주는 칸이 없습니다(연결할 때 입력 칸의 보기/가리기만).
- 암호화 키 우선순위: `MAIL_SECRET_KEY` > `STUDIO_SESSION_SECRET` > `STUDIO_PASSWORD` 에서 만든 키 > (Vercel 이 아닐 때) `DATA_DIR/mail-secret.key`(처음 연결할 때 만들고 권한 0600). Vercel 에서 앞의 셋이 모두 없으면 저장하지 않고 '비밀번호를 암호화할 키가 없어…' 안내를 보여 줍니다.
- 키가 바뀌면(예: `STUDIO_SESSION_SECRET` 교체) 저장된 비밀번호를 풀 수 없어 상태가 `다시 연결 필요`가 되고 '서버의 암호화 키가 바뀌어…' 안내가 나옵니다. 다시 연결하면 됩니다.
- 서버 환경 변수 `SMTP_HOST`·`SMTP_USER`·`SMTP_PASS`(+ `SMTP_PORT`·`SMTP_SECURE`·`SMTP_FROM`)가 있으면 그 연결이 우선하고, 화면에서는 바꾸거나 끊을 수 없습니다.

### 메일 보내기

- 받는 주소는 형식 검사 후 받는 사람 + 참조 합쳐 10명까지, 파일은 20개까지. 다른 인터뷰의 파일은 404.
- 첨부 합계가 20MB 이하면 첨부로, 넘거나 `첨부 대신 링크로 보내기`를 켜면 파일마다 7일 공유 링크를 만들어 본문에 넣습니다. 링크로 보내다 실패하면 만든 링크를 바로 끊습니다.
- 첨부 이름은 내보낸 파일 이름(NFC) 그대로, 파일은 저장소에서 스트림으로 읽습니다(Blob 저장소면 `/tmp` 사본).
- 활동 기록에는 주소를 가려 남깁니다(예: '메일을 보냈어요: c\*\*\*@example.com 외 1명 · 파일 1개').

### 공유 링크

- 토큰은 32바이트 무작위 값(43자 base64url)이고, DB 에는 SHA-256 해시만 저장합니다. 토큰 원문(=링크 주소)은 만든 브라우저의 저장소(`studio1216.share.tokens`)에만 남습니다. 그래서 다른 브라우저에서는 링크 목록에 '이 브라우저에서 만든 링크가 아니라 주소를 다시 볼 수 없어요'가 나오고, 끊기는 어디서나 됩니다.
- 링크 주소의 앱 주소는 `STUDIO_PUBLIC_URL` > `X-Forwarded-Host`(Vercel 등) > `Host` 순서로 정하고, 화면의 링크 대화상자는 지금 연 앱 주소를 씁니다.
- 내려받기 횟수는 처음부터 받는 요청만 셉니다(이어 받기 Range·HEAD·재생기 `?inline=1` 은 세지 않음). `?inline=1` 은 음성·영상에만 적용되고 그 밖의 형식은 항상 첨부로 내려 줍니다.
- 만료·끊김·없는 토큰·모양이 틀린 토큰·지워진 파일은 모두 같은 404 `SHARE_GONE`('링크가 만료됐거나 끊겼어요.'). 내보낸 파일이나 인터뷰를 지우면 링크도 함께 지워집니다(외래 키 cascade).

### 묶어 받기(ZIP)

- 고른 파일(최대 50개, 합계 200MB)을 확인한 뒤 ZIP 을 스트림으로 보냅니다. 받는 쪽이 읽는 만큼만 파일을 더 읽어 메모리를 적게 씁니다.
- ZIP 안 이름: 내보낸 파일 이름을 NFC 로 맞추고, 같은 이름(대소문자 무시)은 `이름 (2).확장자`. 한글 이름에는 UTF-8 표시(일반 목적 플래그 0x800)가 붙어 Windows 탐색기·macOS 에서 깨지지 않습니다.
- TXT·SRT·VTT·Markdown·JSON 은 압축, DOCX(이미 압축된 형식)는 그대로 담습니다.
- ZIP 이름: `인터뷰이름_결과물_YYMMDD.zip`(날짜는 `STUDIO_TIMEZONE`, 기본 한국 시간).

## API

| 메서드·경로 | 설명 | 주요 오류 |
| --- | --- | --- |
| `GET /api/settings/mail` | `{ mail: MailStatusDTO }` — 출처(env·app·none) · 서비스 · 주소 · 보내는 이름 · 서버 · 마지막 확인 · 문제 · 저장 가능 여부 | — |
| `POST /api/settings/mail` | 본문 `{ provider, host?, port?, secure?, username, password, fromName? }` → 연결 확인 + 시험 메일 + 저장 → `{ mail }` | 400 `MAIL_AUTH`·`MAIL_HOST`·`MAIL_PORT`·`MAIL_TLS`·`MAIL_USERNAME`·`MAIL_PASSWORD`, 409 `MAIL_ENV_MANAGED`, 503 `MAIL_KEY_MISSING`, 504 `MAIL_TIMEOUT` |
| `DELETE /api/settings/mail` | 연결 끊기(저장한 암호문도 삭제) | 409 `MAIL_ENV_MANAGED` |
| `POST /api/settings/mail/test` | 저장된 연결로 시험 메일 → `{ mail }` | 409 `MAIL_NOT_CONNECTED`, SMTP 오류 |
| `POST /api/projects/:projectId/send` | 본문 `{ exportIds(1~20), to(1~10), cc?, subject?, message?, mode?: "auto" \| "link" }` → `{ result: { mode: "attach" \| "link", to, cc, files, totalBytes, linkExpiresAt } }`(주소 대신 사람 수) | 400 `MAIL_BAD_ADDRESS`·`MAIL_NO_RECIPIENT`·`MAIL_TOO_MANY`·`NO_FILES`·`TOO_MANY_FILES`, 404, 409 `MAIL_NOT_CONNECTED`, SMTP 오류 |
| `POST /api/projects/:projectId/exports/zip` | 본문 `{ exportIds(1~50) }` → `application/zip` 스트림(`Content-Disposition` 한글 이름, `X-Zip-Files`) | 400 `NO_FILES`·`TOO_MANY_FILES`·`ZIP_TOO_LARGE`, 404 |
| `GET /api/exports/:exportId/share` | 살아 있는 링크 `{ links: ShareLinkDTO[] }`(토큰 없음) | 404 |
| `POST /api/exports/:exportId/share` | 본문 `{ days?: 1 \| 7 \| 30 }`(기본 7) → 201 `{ link: { …, token, url } }` | 400 `BAD_DURATION` |
| `DELETE /api/exports/:exportId/share/:linkId` | 끊기(이미 끊긴 링크도 200) | 404 다른 파일의 링크 |
| `GET`·`HEAD /api/s/:token` | **로그인 없음.** 첨부 내려받기(Range), `?inline=1` 은 음성·영상 재생용 | 404 `SHARE_GONE` |

## 설정

| 환경 변수 | 기본값 | 설명 |
| --- | --- | --- |
| `MAIL_SECRET_KEY` | (없음) | 앱 비밀번호 암호화 키(긴 무작위 문자열). 없으면 `STUDIO_SESSION_SECRET` → `STUDIO_PASSWORD` → `DATA_DIR/mail-secret.key` 순. **Vercel 에서는 이 값이나 `STUDIO_SESSION_SECRET` 을 넣어야** 화면에서 연결할 수 있다. 바꾸면 메일을 다시 연결해야 한다 |
| `SMTP_HOST` · `SMTP_PORT` · `SMTP_SECURE` · `SMTP_USER` · `SMTP_PASS` · `SMTP_FROM` | (없음) · 465 · 포트가 465 면 true | 화면 대신 서버 설정으로 메일을 연결할 때. `SMTP_FROM` 은 `이름 <주소>` 또는 주소 |
| `STUDIO_PUBLIC_URL` | (없음) | 메일 속 공유 링크에 쓸 앱 주소(예: `https://studio.example.com`). 없으면 요청 주소(`X-Forwarded-Host`·`Host`) |
| `STUDIO_MAIL_TEST_SMTP` | (없음) | **시험 전용.** `STUDIO_ENABLE_TEST_ROUTES=1` 일 때만, 모든 메일을 `호스트:포트`의 시험 SMTP 로 보낸다(E2E 의 목 서버). 운영에 넣지 않는다 |

추가 패키지: `nodemailer` 11.1.0, `fflate` 0.8.4(실행), `smtp-server` 3.23.1 · `mailparser` 3.15.9(시험용 개발 의존성).

## 검수 방법

1. 설정 › 연결 상태 › **메일 보내기**에서 `메일 연결하기` → 서비스 고르기 → 준비하기 → 메일 주소·앱 비밀번호 → `연결하고 시험 메일 보내기`. 연결한 주소의 받은편지함에 '스튜디오1216 메일 연결이 끝났어요'가 오고, 화면이 `연결됨`으로 바뀐다. 비밀번호를 틀리게 넣으면 '메일 서비스가 로그인을 거절했어요…'가 나오고 저장되지 않는다.
2. `연결 안내 복사` → 붙여 넣은 글의 주소를 새 창에서 열면 연결 대화상자가 바로 열린다.
3. 인터뷰 › 내보내기 탭에서 `전사문 TXT` 등으로 파일을 만든 뒤, 내보낸 파일 줄의 `...` › `메일로 보내기` → 받는 사람을 넣고 `보내기`. 받은 메일에 같은 파일이 첨부돼 있다.
4. `...` › `공유 링크 복사` → 복사된 주소를 로그인하지 않은 다른 브라우저(시크릿 창)에서 열어 `내려받기`. 같은 파일이 받아지고, 링크 목록의 '내려받기 N번'이 늘어난다. `끊기` 뒤 같은 주소를 다시 열면 '링크가 만료됐거나 끊겼어요'.
5. `여러 개 고르기` → 파일 두 개 이상 체크 → `묶어 받기(ZIP)` → `인터뷰이름_결과물_YYMMDD.zip` 을 풀어 파일 수와 한글 이름을 확인한다(Windows 탐색기 포함).

실제 메일 서비스 확인(한 번, 대표님 계정 또는 시험 계정으로): 설정 › 메일 보내기에서 Gmail 또는 네이버를 연결하고 시험 메일이 받은편지함에 오는지 본 뒤, 내보낸 파일 하나를 자기 주소로 보내 첨부가 열리는지 확인한다.

자동 검증:

```bash
npx vitest run tests/unit/mail-secret.test.ts tests/unit/mail-send.test.ts tests/unit/share-links.test.ts tests/unit/zip-exports.test.ts
npm run build && E2E_PORT=3460 E2E_MOCK_PORT=3461 E2E_SMTP_PORT=3462 npx playwright test tests/e2e/delivery.spec.ts
# Postgres(0006 마이그레이션·upsert·불리언·삭제 연쇄) — 로컬 Postgres 가 있을 때만
STUDIO_PG_URL=postgresql://… npx vitest run --no-file-parallelism tests/unit/share-pg.test.ts
```

- 단위: 실제 로컬 SMTP 서버(`tests/mocks/smtp.ts`, smtp-server + mailparser)로 연결·시험 메일·첨부·링크 모드·20MB 자동 링크·오류 사유를 확인하고, 응답·로그·오류 상세·DB 에 비밀번호가 없는지 확인한다(테스트 이름에 `[비밀번호 비노출]`). 공유 링크는 해시 저장·기간·헤더·바이트 일치·횟수·같은 404·삭제 연쇄·접속 비밀번호를 켠 상태의 공개 경로를, ZIP 은 중앙 디렉터리의 0x800 표시·NFC·` (2)`·바이트 일치를(파이썬 `zipfile` 로도) 확인한다.
- E2E: 목 SMTP(3462) → 설정 연결(직접 입력, 틀린 비밀번호 → 올바른 비밀번호) → 시험 메일 수신 → 연결 안내 주소로 대화상자 열기 → 내보내기 → 메일(첨부·참조) 수신 내용 비교 → 공유 링크를 로그인 정보 없는 새 브라우저 컨텍스트에서 받아 바이트 비교 → 끊기 → 404 → 여러 개 골라 링크로 메일 → ZIP 파일 수·이름·0x800, 390px 에서 설정·대화상자·내보낸 파일·공개 화면의 가로 넘침 0 과 버튼 36px 이상(공개 화면 내려받기 44px). `E2E_CAPTURE_DIR=<폴더>` 를 주면 1440·390 캡처를 남긴다.

## 알려진 제한

- 실제 Gmail·네이버·다음 메일로 보내는 것은 자동 시험에 들어 있지 않다(목 SMTP 로 확인). 위 '실제 메일 서비스 확인'을 한 번 해야 한다.
- 네이버·다음의 공식 SMTP 안내 주소는 확인하지 못해 화면 경로만 안내한다. 네이버는 오랫동안 쓰지 않으면 SMTP 사용이 꺼질 수 있다는 안내가 있다(공식 문서 미확인) — 그때는 'IMAP/SMTP 사용'을 다시 켜고 `다시 연결`.
- 공개 받기 화면(`/s/<토큰>`)은 페이지를 스트리밍으로 그리기 때문에 만료·끊긴 링크도 HTTP 200 + '링크가 만료됐거나 끊겼어요' 화면 + `noindex` 로 응답한다. 파일 내려받기 주소(`/api/s/<토큰>`)는 404 다.
- 링크 주소는 만든 브라우저만 다시 볼 수 있다(DB 에는 해시만). 다른 브라우저에서는 새 링크를 만들거나 끊기만 할 수 있다.
- 메일 첨부는 합계 20MB 까지다. 받는 쪽 메일 서비스의 크기 제한이 더 작으면 '링크로 보내기'로 다시 보낸다.
- ZIP 은 한 번에 50개·200MB 까지다(Vercel 함수 시간·`/tmp` 여유를 고려).
- (이 기능 밖) 인터뷰 이름이 아주 길면 작업공간 머리글이 390px 에서 가로로 넘친다(시험에서 20자 이름일 때 58px). 내보낸 파일 영역은 넘치지 않는다.
