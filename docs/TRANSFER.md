# 운영 이전 — 저장소·Vercel·DB·파일·키를 고객 소유로 옮기기

이 문서는 개발사 계정에서 돌던 운영을 고객 계정으로 옮기는 기술 순서를 적습니다. 배포 설정 전체는 [DEPLOY.md](DEPLOY.md), 운영 상태와 결정은 [HANDOFF.md](HANDOFF.md)에 있습니다.

## 무엇을 어떻게 옮기나

```
┌ GitHub 저장소 ─────┐   Transfer ownership(소유 이전, 비공개 유지)
├ Vercel 프로젝트 ───┤   Claim 링크(프로젝트 이전) — 환경 변수·도메인·배포 기록·cron·리전이 따라감
├ Postgres(Neon) ────┤   새로 만듦 → DATABASE_URL 교체 (표는 앱이 첫 연결 때 만듦)
├ Vercel Blob ───────┤   새로 만듦 → BLOB_READ_WRITE_TOKEN 교체 (Blob 은 프로젝트 이전에 따라가지 않음)
├ Claude API 키 ─────┤   고객 조직에서 새로 만듦 → ANTHROPIC_API_KEY 교체
└ 비밀값 5종 ────────┘   새로 만듦 → STUDIO_PASSWORD·STUDIO_SESSION_SECRET·CRON_SECRET·MAIL_SECRET_KEY·GOOGLE_TOKEN_KEY
```

| 대상 | 방법 | 따라가는 것 | 따라가지 않는 것 |
| --- | --- | --- | --- |
| GitHub 저장소 | Settings → General → Danger Zone → Transfer ownership | 코드·기록·이슈. 옛 주소는 새 주소로 넘어감 | 협업자 권한(다시 초대) |
| Vercel 프로젝트 | Vercel REST `POST /projects/{id}/transfer-request` 로 받은 code → `https://vercel.com/claim-deployment?code=…` (24시간 유효) | 환경 변수·도메인·배포 기록·cron·Git 연결·리전, 다운타임 없음(10초~10분) | Blob 저장소, Marketplace 통합, 로그 |
| Postgres | 새 Neon 프로젝트(AWS ap-southeast-1) | — | 데이터(2026-12-24 비움, 백업은 개발사 보관) |
| 파일 | 새 Blob 저장소(icn1, Private) | — | 파일(2026-12-24 비움) |

운영 자료는 2026-12-24 에 모두 시험 자료로 확인해 백업 후 지웠습니다(인터뷰 4건, 출연자 1명, Blob 파일 6개). 채널 3개(하고잡·북톡·우리집인테리어)는 마이그레이션의 기본값이라 새 DB 에도 다시 생깁니다.

## 순서

값 교체(4~7)를 Git 연결 교체(8)보다 먼저 합니다. Vercel 환경 변수는 다음 배포부터 적용되므로, 값을 모두 바꾼 뒤 9단계의 첫 배포 한 번으로 반영합니다.

**4~9단계 동안 새 배포를 만들지 않습니다**(Redeploy, 커밋, 옛 저장소 푸시 모두). 값이 반쯤 바뀐 배포(예: 새 DB + Blob 토큰 없음)는 올리기가 실패합니다. 9단계가 실패해도 지금 운영 배포는 옛 값으로 계속 돌고, 옛 DB·Blob·키는 11단계까지 지우지 않으므로 그 자리에서 고쳐 다시 배포합니다.

사전 조건: 고객 Vercel 계정에 GitHub 로그인 연결(커밋 작성자에 Vercel 계정이 연결되어 있지 않으면 승인 방식과 상관없이 배포가 실패), 고객이 Claude Console 조직 관리자(서비스 계정 키는 관리자만).

1. **직전 점검** — 운영 DB·Blob 이 비어 있는지 확인. 그 뒤 시험 자료가 생겼으면 백업 후 지웁니다.
2. **GitHub 저장소 이전** — 인도 저장소를 고객 계정으로 Transfer(초대는 하루 안에 수락). 고객이 개발사 계정을 협업자로 초대. 비공개 유지 — 공개로 바꾸면 이미 생긴 포크는 회수되지 않고, Vercel Pro 는 비공개 저장소를 그대로 배포합니다.
3. **Vercel 프로젝트 이전** — 개발사가 transfer-request code 를 만들어 고객에게만 보냅니다. 고객이 로그인한 상태로 Claim 링크를 열고 **홈페이지가 있는 팀**을 고릅니다. 같은 팀이면 도메인 TXT 확인이 필요 없습니다. 완료는 `transferCompletedAt` 으로 확인합니다.
4. **새 DB** — Neon New Project, 지역 AWS Asia Pacific (Singapore), Postgres 기본값(18 — 17·18 모두 PG 시험·마이그레이션 리허설 통과, 2026-12-24). Connect 의 pooled 문자열(`-pooler`, `sslmode=require`)을 `DATABASE_URL` 에(Production·Preview, Sensitive — Preview 에도 넣으면 미리보기가 운영 DB 를 함께 쓰므로 미리보기 시험 자료는 지우고, 마이그레이션은 미리보기를 처음 열 때 운영 DB 에 적용됨). `channel_binding=require` 는 pg 드라이버가 읽지 않으므로 그대로 둬도 됩니다. 지역은 함수 리전 `sin1` 과 같아야 합니다(먼 지역은 화면마다 수 초, 2026-12-03 실측). Free 플랜은 5분 쉬면 대기하며 연결을 끊습니다 — `src/lib/db/pg-worker.mjs` 가 다음 쿼리에서 다시 연결합니다(`tests/unit/pg-reconnect.test.ts`).
5. **새 Blob** — 기존 `BLOB_READ_WRITE_TOKEN` 을 지운 뒤 Storage → Create → Blob(icn1, Private) → 프로젝트 연결(이름 앞부분 `BLOB` 그대로).
6. **새 Claude 키** — 고객 Claude Console 에서 Spend limits(`/spending/spend-limits` → Workspace limits) 설정 → Service accounts(`/keys/service-accounts`)에서 서비스 계정을 만들어 Default 워크스페이스에 추가 → API keys(`/keys/api-keys`) → Create key(Linked account: 그 서비스 계정, **Scope: 워크스페이스 하나**, Expires: Never). 조직 범위 키는 요청마다 `anthropic-workspace-id` 헤더가 필요한데 앱(`src/lib/ai/providers/anthropic.ts`)은 보내지 않아 400 으로 멈춥니다. `ANTHROPIC_API_KEY` 교체, `ANTHROPIC_MODEL=claude-haiku-5-5` 유지, `LLM_PROVIDER=anthropic` 추가. 사전 리서치 웹 검색은 조직 Settings → Capabilities 에서 꺼져 있지 않아야 합니다.
7. **비밀값** — 칸마다 `openssl rand -base64 32`(또는 비밀번호 관리자의 32자 이상 무작위 값)로 새로 만듭니다.

   | 이름 | 쓰임 |
   | --- | --- |
   | `STUDIO_PASSWORD` | 앱 로그인(공유 비밀번호 1개) |
   | `STUDIO_SESSION_SECRET` | 로그인 쿠키 서명. 바꾸면 모두 다시 로그인 |
   | `CRON_SECRET` | `/api/cron/jobs`(매일 03:00 UTC) 인증 |
   | `MAIL_SECRET_KEY` | 메일 앱 비밀번호 암호화. 없으면 `STUDIO_SESSION_SECRET` 을 씀(`src/lib/mail/secret.ts`) |
   | `GOOGLE_TOKEN_KEY` | 구글 refresh token 암호화. 없으면 `STUDIO_SESSION_SECRET` 을 씀(`src/lib/google/secret.ts`) |

   메일·구글 키를 따로 두면 `STUDIO_SESSION_SECRET` 을 바꿔도 연결이 끊기지 않습니다. 운영에 넣지 않는 값: `STT_DEMO_ENABLED`, `LLM_PROVIDER=demo`, `STUDIO_ENABLE_TEST_ROUTES`, `STUDIO_MAIL_TEST_SMTP`.
8. **Git 연결 교체** — Settings → Git 에서 옛 저장소 Disconnect → 고객 저장소 Connect(GitHub 에 Vercel 앱 설치·저장소 허용) → Settings → Environments → Production → Branch Tracking 을 `main` 으로.
9. **첫 배포** — 고객 계정으로 커밋 1개(예: README 한 줄)를 `main` 에 올립니다. Vercel Pro 는 비공개 저장소에서 커밋 작성자가 팀 멤버일 때만 배포하고(팀 Collaboration 설정이 Manual 이면 승인 요청), 인도 커밋의 작성자는 개발사 계정이기 때문입니다. Ready 가 되면 4~7 의 값이 모두 반영됩니다.
10. **도메인** — [DEPLOY.md '사용자 지정 도메인'](DEPLOY.md#사용자-지정-도메인) 1~7. 홈페이지 A 레코드(빈 호스트·`www`)는 건드리지 않습니다.
11. **확인** — 아래 '이전 뒤 확인'.
12. **개발사 쪽 정리** — 개발사 Claude 키 폐기, 옛 DB·Blob 삭제(백업 보관 기간 후), 권한이 정한 만큼만 남았는지 확인.

## 이전 뒤 확인

```bash
curl -s https://<앱 주소>/api/health
```

- `{"ok":true,"database":"postgres",...}` 이면 Postgres 에 연결된 것입니다(옛 DB 도 같은 응답이므로, 새 DB 인지는 Neon 콘솔 Tables 에 `schema_migrations` 등이 생겼는지로 확인).
- 로그인 → 설정 › 연결 상태: 받아쓰기 목록에 `데모 받아쓰기`가 없어야 합니다(운영 빌드는 기본으로 끔). 정리·질문하기가 `Claude` · `claude-haiku-5-5` 로 연결됨.
- 인터뷰 하나를 만들어 짧은 녹음 올리기 → 브라우저 받아쓰기 → 정리 만들기 → 내보내기 → 인터뷰 지우기. 지운 뒤 Blob 목록이 비는지 확인합니다.
- 로그인 없이 `/api/projects` 가 401, 공개 신청 CORS 가 허용 출처 204 · 다른 출처 403.
- 다음 날 프로젝트의 Cron Jobs 화면(Settings 또는 Observability 아래)에서 마지막 실행이 성공인지 봅니다.

## 운영 빌드에 데모가 없다는 것

`NODE_ENV=production` 이면 데모 받아쓰기는 꺼지고, AI 키가 빠져도 원고 뼈대·사전 인터뷰 노트·촬영본 편집 규칙 같은 데모 결과로 대신하지 않고 `AI_NOT_CONFIGURED`(400)로 멈춥니다(`src/lib/ai/demo-guard.ts`, 시험 `tests/unit/production-no-demo.test.ts`). 데모 코드는 소스에 남아 있고 개발(`next dev`)과 자동 시험(Playwright 가 `STT_DEMO_ENABLED=true` 를 넣음)에서만 씁니다. 사전 인터뷰 노트 카드는 `ai.demoFallback` 이 거짓이면 정리 버튼을 막고 '연결 후'로 안내합니다.

## 유지보수 권한

| 어디 | 개발사 권한 | 비고 |
| --- | --- | --- |
| GitHub | 협업자(쓰기) | 브랜치·Pull Request |
| Vercel | A: 팀 Developer — 바로 미리보기·운영 배포, 운영 환경 변수는 못 바꿈 · B: 권한 없음 — Pull Request 만, 고객이 Merge(병합 커밋 작성자가 고객이라 배포됨 — 이전 뒤 실제 확인 필요) | Viewer 는 배포 불가, 계정 공유는 Vercel 약관 위반 |
| Claude Console | developer 역할 | 사용량 확인·본인 키. 운영 서비스 계정 키는 조직 관리자(고객)만. 키 값은 만든 뒤 누구도 다시 볼 수 없음 |
| Neon | 평소 불필요 | 마이그레이션은 앱이 실행 때 적용 |

앱 로그인은 사람별 계정이 없고 `STUDIO_PASSWORD` 하나를 함께 씁니다. 담당자를 빼려면 `STUDIO_PASSWORD` 와 `STUDIO_SESSION_SECRET` 을 함께 바꾸고 다시 배포합니다.
