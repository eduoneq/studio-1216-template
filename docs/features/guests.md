# 출연 신청 · 출연 확정 · 출연자 정보 · 채널 · 진행 현황과 성과 기록

> 검수 기준: **신청서가 신청함에 들어오고, 출연 확정 한 번으로 인터뷰와 출연자 정보가 만들어지며, 출연자 정보를 고치면 저장되고, 성과 기록이 홈의 진행 현황·% 단축에 반영된다. 다른 주소의 출연 안내 페이지가 공개 신청 받기로 신청서를 보낼 수 있다.**
> 화면: 공개 **신청 화면** (`/interview`, 로그인 없음) · 담당자 **신청함** (`/intake`) · 인터뷰 › **준비 탭 맨 위 출연자 정보** (`?tab=prep`, 고치는 칸은 여기 한 곳) · 머리의 `정보` 시트 맨 위 출연자 요약 한 줄과 **성과 기록**(사전 인터뷰 정리 · 편집, `?tab=overview`) · 자료조사 시간은 준비 탭 질문지 승인 아래 · **홈** 의 '진행 현황'·'성과 기록' · **설정** 의 '채널 · 성과 기록'.

출연을 원하는 분이 신청서를 보내면(이 앱의 신청 화면, 또는 다른 곳에 있는 출연 안내 페이지에서 공개 신청 받기로) 담당자 신청함의 **출연 신청** 묶음에 들어옵니다. 담당자는 신청 내용을 펼쳐 보고 `출연 확정`(채널 고르기) 또는 `보류`를 고릅니다. 출연 확정은 한 번의 트랜잭션으로 **새 인터뷰 + 출연자 정보**를 만들고 신청을 확정으로 바꾼 뒤, 출연자에게 보낼 **확정 안내 메일**을 보여 줍니다. `문구 복사`는 언제나 되고, 설정 › 메일 보내기로 메일 계정을 연결했으면 `메일로 보내기`로 바로 보냅니다([메일 보내기](delivery.md)와 같은 연결·활동 기록). 출연자 단계는 화상 답변(사전 인터뷰)·검수 결과에 따라 **앞으로만** 자동으로 바뀝니다.

```
 출연 안내 페이지(다른 주소) ── POST /api/public/apply (CORS·숨은 칸·횟수 제한·크기 제한)
                                         │
 이 앱 신청 화면 /interview?ch=<채널> ── POST /api/pre ──────┤
                                         ▼
 신청함 /intake ─ [출연 신청 N]  펼치기(전체 내용) ─ 출연 확정(채널 고르기) ─┬─ 새 인터뷰(projects)
                │                                  └ 보류(되돌릴 수 있음)    ├─ 출연자 정보(guests)
                │ 출연 신청 등록(담당자가 대신 적기)                          ├─ 신청 → 확정
                │ 확정 출연자 바로 추가(신청 없이)                            └─ 활동 기록
                └ [출연 확정 N]  → 인터뷰 열기                                    │
                                                                              ▼
                                       확정 안내 메일(buildConfirmationMail) · 문구 복사 · 메일로 보내기(연결 후)
 인터뷰 › 준비 탭 맨 위 ─ 출연자 정보(자동 저장 · 동의 기록 · 단계 · 안내 메일)
        ›  준비 탭 질문지 승인 아래 ─ 성과 기록: 자료조사 시간
        ›  녹음 탭 사전 인터뷰 노트 승인 아래 ─ 성과 기록: 사전 인터뷰 정리 시간
        ›  정보 시트 ─ 출연자 요약 한 줄 · '준비 탭에서 보기' ─ 성과 기록(편집)
                │ 단계 자동 전환(앞으로만): 화상 답변 마치기·답변 받아쓰기 끝 → 원고·촬영
                │                          검수 전체 묶음 저장·승인 결과 메일 → 완료
                                         │
 홈 ─ 진행 현황(신청 검토 · 사전 인터뷰 · 원고·촬영 · 완료) · 성과 기록(평균 분 · % 단축 막대)
 설정 ─ 채널(추가 · 이름·문의 메일 · 기본 채널 · 순서) · 성과 기록 기준(도입 전 분)
```

## 화면

| 영역 | 내용 |
| --- | --- |
| 신청 화면 `/interview` | 이름 · 연락처(전화번호, "안내 연락에만 써요") · 이메일("사전 인터뷰 링크와 원고를 받을 주소예요") · 인터뷰 주제 · 하고 싶은 이야기. 연락처와 이메일 중 하나는 꼭 적는다. `더 적기 · 공개 링크, 채널, 소속, 가능한 일정 (선택)`을 펼치면 공개 링크(한 줄에 하나, 최대 10개) · 채널(기본 '잘 모르겠어요') · 소속 · 역할 · 가능한 일정. 주소에 `?ch=<채널 주소용 이름>`이 있으면 그 채널을 미리 고르고 "<채널> 출연 신청이에요."를 보여 준다. 동의 두 개(개인정보 수집·이용 / 출연 확정 시 음성·영상 녹화와 콘텐츠 공개)를 모두 체크해야 `출연 신청 보내기`가 켜진다. 잘못 적은 칸은 그 칸으로 커서가 가고, 링크 오류면 `더 적기`가 펼쳐진다 |
| 신청함 `/intake` | 머리: `출연 신청 등록` · `확정 출연자 바로 추가` · `신청 화면 열기`. 두 묶음 — **출연 신청 N**(새 신청 · 확인함, 줄을 누르면 전체 내용: 연락처 · 이메일 · 소속 · 주제 · 이야기 · 공개 링크 · 가능한 일정 · 고른 채널 · 들어온 곳 · 동의 기록, 그리고 `출연 확정` · `보류`)과 **출연 확정 N**(이름 · 주제 · 채널 · 단계 칩, 누르면 그 인터뷰의 준비 탭). 처음 펼친 새 신청은 '확인함'이 된다. 보류한 신청은 '보류한 신청 N건' 아래에 접혀 있고 `보류 풀기`로 되돌린다. 신청도 확정도 없으면 빈 화면 그림과 안내 |
| 출연 확정 대화상자 | "어느 채널 인터뷰인가요?"(라디오 카드, 신청서의 채널 → 없으면 기본 채널을 미리 고름) · 인터뷰 이름(기본 "<이름> 인터뷰") · `출연 확정`. 확정되면 같은 대화상자에 받는 사람 · 제목 · (연결했으면) 보내는 주소 · 본문과 `문구 복사` · `메일로 보내기` · `인터뷰 열기`. 메일 연결 전이면 `메일로 보내기` 대신 메일 보내기 화면과 같은 "먼저 메일을 연결해 주세요 / 설정에서 보내는 메일 계정을 한 번 연결하면 여기서 바로 보낼 수 있어요. 연결 전에는 메일을 보내지 않아요."와 `설정에서 연결하기`(`/settings?connect=mail`). 주요 버튼은 보낼 수 있고 아직 안 보냈으면 `메일로 보내기`, 아니면 `인터뷰 열기` |
| 출연 신청 등록 | 전화·대면으로 받은 신청을 담당자가 대신 적는다. 받은 동의를 체크해야 등록된다. 들어온 곳은 '담당자 등록' |
| 확정 출연자 바로 추가 | 신청 없이 출연이 정해진 분. 채널 · 이름(필수) · 연락처 · 이메일 · 주제 · 이야기 · 받은 동의(선택). 인터뷰와 출연자 정보가 함께 만들어지고 확정 안내 메일 문구가 나온다 |
| 출연자 정보(준비 탭 맨 위, 접는 카드) | 이름 · `연락처 (AI에 보내지 않음)` · `이메일 (원고 받을 주소, AI에 보내지 않음)` · 인터뷰 주제 · 하고 싶은 이야기 · 공개 링크 · 채널 · 동의(두 체크 상자, `동의 완료`/`동의 전` 칩, "동의 기록: 2026. 12. 9. 오후 5:34:30 · 출연 신청서"(담당자가 체크했으면 '담당자 기록'), 동의 전이면 "녹화와 공개 전에 출연자의 두 동의가 모두 있어야 해요. 받은 동의만 체크해요.") · 단계(사전 인터뷰 · 원고·촬영 · 완료, 화살표 키로 이동). 고치면 0.7초 뒤 자동 저장되고 머리에 '저장하는 중 / 저장됨 / 저장하지 못했어요 + 다시 시도'. 머리의 `안내 메일`은 확정 안내 메일 대화상자(초안 · 문구 복사 · 보내기 · "보냈어요 · 시각 · a***@…")를 연다 — 확정 때 메일을 연결하지 않았어도 나중에 여기서 보낸다. 출연자 정보가 없는 인터뷰는 `출연자 정보 추가`. 카드는 리서치 리포트가 없으면 펼쳐져 있고, 있으면 접혀서 '이름 · 채널 · 단계'와 동의 칩만 보인다. 인터뷰 정보 시트에는 같은 요약 한 줄과 `준비 탭에서 보기`만 있다(고치는 칸을 두 곳에 두지 않는다). 출연자 정보가 있으면 리서치 입력의 이름 · 주제 · 하고 싶은 이야기 · 공개 링크는 이 값을 쓴다([사전 리서치](research.md)) |
| 성과 기록 | "이번 인터뷰 자료조사에 걸린 시간 (분)"은 준비 탭 질문지 승인 아래, "사전 인터뷰 정리에 걸린 시간 (분)"은 녹음 탭 사전 인터뷰 노트 승인 아래, "편집 작업에 걸린 시간 (분)"은 정보 시트의 출연자 요약 아래. 숫자만, 비우면 기록을 지운다. 자동 저장 |
| 홈 | **진행 현황**: 신청 검토(새 신청 + 확인함) · 사전 인터뷰 · 원고·촬영 · 완료 — 각 줄은 신청함으로 간다. **성과 기록**: 자료조사 · 사전 인터뷰 정리 각각 "평균 N분 · N% 단축"(기준보다 길면 "N% 더 걸림")과 막대 두 개(위: 평균, 아래: 기준). 기록이 없으면 '기록 없음'. 아래에 "인터뷰 N건 · … 기준(도입 전): 자료조사 1,200분, 사전 인터뷰 정리 90분." |
| 설정 › 채널 · 성과 기록 | 채널 목록(이름 · 주소용 이름 `?ch=<slug>` · 문의 메일 — 칸에서 나가거나 Enter 로 저장, 비어 있으면 "비어 있어요 · 확정되면 적어 주세요") · `기본으로` · 위/아래 순서 · `채널 추가`(이름 · 주소용 이름 · 문의 메일). 성과 기록 기준: 자료조사 · 사전 인터뷰 정리(도입 전 분, 기본값 표시) |

## 파일

| 부분 | 역할 | 파일 |
| --- | --- | --- |
| 표 | `pre_interview_requests` 에 `email`·`links`(JSON)·`channel_id`·`source`('form'·'apply'·'staff') 추가. 새 표 `channels`·`guests`·`project_metrics`·`metric_baselines`·`apply_rate_limits` | `drizzle/0007_guests.sql`, `drizzle-pg/0007_guests.sql`, `src/lib/db/schema.ts` |
| 신청서 검증 | 이름 · 전화번호 · 이메일 · 주제 · 이야기 · 공개 링크 · 동의. 오류에 칸 이름을 붙인다 | `src/lib/pre/validate.ts`, `src/lib/guests/links.ts` |
| 신청 저장소 | 저장 · 목록 · 상태(확인함 · 보류 · 되돌리기) | `src/lib/pre/repo.ts` |
| 공개 신청 받기 | 허용 출처 · CORS 머리 · 접속 주소 키 · 횟수 제한 | `src/lib/pre/public-apply.ts`, `src/app/api/public/apply/route.ts` |
| 출연자 정보 | `getGuest` · `updateGuest` · `confirmPreRequest`(트랜잭션) · `createDirectGuest` · `addGuestToProject` · 성과 기록 · 기준 · 홈 요약 | `src/lib/guests/repo.ts` |
| AI 로 보내는 값 | `guestForAi(guest)` — 이름 · 주제 · 이야기 · 공개 링크만(연락처 · 이메일 · 동의 기록 제외) | `src/lib/guests/ai.ts` |
| 확정 안내 메일 | `buildConfirmationMail(guest, channel)` — 받는 사람 · 제목 · 본문(순수 함수). 보내기 `sendConfirmationMail` · 마지막 보낸 기록 `lastConfirmationMail`(활동 기록에서 읽음) | `src/lib/guests/mail.ts`, `src/lib/guests/send-mail.ts`, 메일 보내기 공용 `sendMessageMail`·`composeMessageMail`(`src/lib/mail/service.ts`·`compose.ts`) |
| 단계 자동 전환 | `advanceGuestStage(projectId, to, reason)` — 앞으로만, 바꿨으면 활동 기록 | `src/lib/guests/auto-stage.ts`. 거는 곳: `finishRun`(`src/lib/interview/repo.ts`) · `continueInterviewPipeline`(`src/lib/interview/pipeline.ts`) · `saveReviewBundle`(`src/lib/review/service.ts`) · `sendExports`(`src/lib/mail/service.ts`, 검수 출처 파일이 있을 때) |
| 단계 · 성과 계산 | 단계 이름, 성과 칸 이름, `summarizeMetrics`(평균 · % 단축) | `src/lib/guests/stages.ts`, `src/lib/guests/metrics.ts` |
| 채널 | `listChannels()` · `getChannel(id)` · 주소용 이름으로 찾기 · 추가 · 고치기(기본 · 순서) | `src/lib/channels/repo.ts` |
| 신청 화면 | 공개 신청서 | `src/components/interview/pre-interview-form.tsx`, `src/app/interview/page.tsx` |
| 신청함 | 두 묶음 · 펼친 내용 · 대화상자(확정 · 등록 · 바로 추가) | `src/components/intake/intake-page.tsx`, `src/components/intake/request-dialogs.tsx` |
| 출연자 정보 화면 | 출연자 정보 · 성과 기록 · 자동 저장 · 채널 고르기 · 안내 메일 | `src/components/guest/*` |
| 붙인 자리 | 준비 탭 맨 위(`GuestCard` → `GuestSection`, `src/components/research/guest-card.tsx`), 정보 시트 맨 위 요약(`GuestSheetSummary`), 준비 탭 질문지 아래 자료조사 시간(`WorkMinutesField`, `src/components/research/research-panel.tsx`), 홈(`GuestDashboardCards`), 설정(`GuestSettingsSections`) | `src/components/project/workspace.tsx`, `src/components/dashboard/dashboard.tsx`, `src/components/settings/settings-page.tsx` |

## 동작 방식

- **출연 확정(트랜잭션)**: 신청과 채널을 확인한 뒤 한 트랜잭션에서 인터뷰(이름 "<이름> 인터뷰", 인터뷰이 = 이름, 설명 = 주제) → 출연자 정보(신청서의 이름 · 연락처 · 이메일 · 주제 · 이야기 · 공개 링크 · 동의 시각, 단계 '사전 인터뷰') → 신청 상태 '확정'과 채널 → 활동 기록 순으로 쓴다. 중간에 실패하면 모두 되돌린다. 동의는 신청서로 받았으면 '출연 신청서', 담당자가 등록했으면 '담당자 기록'으로 남긴다.
- 이미 확정한 신청은 다시 확정하거나 보류할 수 없다(409 `ALREADY_CONFIRMED`). 확정으로 만든 인터뷰를 지우면 그 신청은 '확인함'으로 보여 다시 확정할 수 있다.
- **출연자 정보 고치기**: 바뀐 칸만 PATCH 로 보낸다. 이메일 · 공개 링크는 서버가 검증하고 정리한 값(예: `instagram.com/x` → `https://instagram.com/x`)을 화면에 다시 넣는다. 인터뷰의 인터뷰이가 예전 이름과 같으면 이름을 고칠 때 함께 바뀐다. 담당자가 동의 체크 상자를 켜면 그 시각을, 끄면 비운다.
- **AI 로 보내지 않는 값**: 연락처 · 이메일 · 동의 기록은 AI 요청에 넣지 않는다. 출연자 정보를 AI 에 쓸 때는 `guestForAi`(이름 · 주제 · 이야기 · 공개 링크)만 쓴다. 개인정보 처리 안내(`/legal/privacy`)의 '출연 신청과 출연자 정보'에 같은 내용을 적었다.
- **확정 안내 메일**: 제목 `[<채널>] 출연 확정 안내드립니다`. 본문은 인사 · 확정 안내 · 인터뷰 주제 · "사전 인터뷰 링크를 이 메일로 보내드릴게요" · 문의(채널 문의 메일, 없으면 "이 메일에 답장으로") · "<채널> 드림". `문구 복사`는 "제목: …"과 본문을 한 덩어리로 복사한다(받는 사람은 화면에 따로 보인다).
- **확정 안내 메일 보내기**: 설정 › 메일 보내기에서 연결한 계정(또는 서버 `SMTP_*`)으로 출연자 정보의 이메일에 보낸다. 제목 · 본문은 화면 초안과 같은 `buildConfirmationMail` 로 서버가 만든다(화면에서 고친 글을 보내지 않는다 — 고쳐 쓰려면 복사해 쓰는 메일에서 보낸다). 본문은 글 + 간단한 HTML(내보낸 파일 메일과 같은 틀). 보내면 활동 기록에 `mail.sent` · "메일을 보냈어요: s***@example.com · 출연 확정 안내"(주소는 가림, `data.kind = guest_confirmation`)를 남기고, 화면의 "보냈어요 · 시각 · 가린 주소"는 이 기록에서 읽는다. 이메일이 없으면 400 `GUEST_NO_EMAIL`, 연결 전이면 409 `MAIL_NOT_CONNECTED`. 안내 메일은 단계 근거가 아니다.
- **단계 자동 전환(앞으로만)**: 근거가 생기면 서버가 그 자리에서 바로 단계를 앞으로 옮긴다. 지금 단계가 근거의 단계와 같거나 뒤면 그대로 두므로, 담당자가 손으로 고른 뒤 단계는 되돌리지 않는다(손으로 앞 단계로 되돌린 뒤 새 근거가 오면 다시 앞으로 간다). 같은 순간 손으로 바꾼 값을 덮지 않게 읽은 단계 그대로일 때만 바꾼다. 바꾸면 활동 기록 `guest.stage` "출연자 단계를 '원고·촬영'(으)로 자동으로 바꿨어요 · <근거>".
- **진행 현황**: 신청 검토 = 새 신청 + 확인함(보류 · 확정 제외). 사전 인터뷰 · 원고·촬영 · 완료 = 인터뷰가 남아 있는 출연자 정보의 단계 수.

| 근거 | 거는 곳 | 단계 |
| --- | --- | --- |
| 화상 답변(사전 인터뷰) 참여를 마침 | `finishRun` — 응답자의 `마치기`(`POST /api/i/:token/runs/:runId/finish`) | 원고·촬영 |
| 화상 답변 녹화의 받아쓰기가 끝남(서버 · 브라우저) | `continueInterviewPipeline` — 답변 녹화의 전사가 저장된 바로 뒤 | 원고·촬영 |
| 검수·내보내기 전체 묶음 .zip 저장 | `saveReviewBundle` — 묶음 저장 · 활동 기록 바로 뒤 | 완료 |
| 검수에서 승인한 결과를 메일로 보냄 | `sendExports` — 보낸 파일 중 검수 출처(`scope = review`)가 있을 때, 보낸 바로 뒤 | 완료 |

녹음 탭의 파일 올리기 · 바로 녹음은 본 인터뷰 녹음일 수 있어 근거로 쓰지 않는다.
- **성과 기록 계산**: 종류(자료조사 · 사전 인터뷰 정리)마다 기록된 인터뷰의 평균 분(반올림)과 `% 단축 = round((기준 − 평균) / 기준 × 100)`. 기준 기본값은 자료조사 1,200분 · 사전 인터뷰 정리 90분이며 설정에서 바꾼다. '인터뷰 N건'은 두 종류 중 하나라도 기록한 인터뷰 수. 편집 시간은 기록만 하고 홈 카드에는 내지 않는다(기준 없음).
- **채널 기본값**: `0007_guests.sql` 이 채널 3개를 넣는다(`INSERT OR IGNORE` / `ON CONFLICT DO NOTHING` — 여러 번 적용해도 늘지 않고, 설정에서 고친 값을 덮어쓰지 않는다).

| 이름 | 주소용 이름 | 문의 메일 | 기본 |
| --- | --- | --- | --- |
| 하고잡 | `hagojob` | `hagojob101@gmail.com` | 예 |
| 북톡 | `booktalk` | (비어 있음) | |
| 우리집인테리어 | `woorijip` | (비어 있음) | |

`booktalk`·`woorijip` 주소용 이름과 두 채널의 빈 문의 메일은 임시값이다 — **확정 시 교체**(설정 › 채널에서 문의 메일을 적으면 된다. 주소용 이름은 화면에서 바꾸지 않으므로 바꿔야 하면 DB 의 `channels.slug` 를 고친다).

### 공개 신청 받기의 보호

| 보호 | 규칙 |
| --- | --- |
| 허용 출처(CORS) | 브라우저 요청의 `Origin` 이 `APPLY_ALLOWED_ORIGINS` 또는 이 앱 자신의 주소일 때만 `Access-Control-Allow-Origin` 을 붙인다. 다른 출처는 `OPTIONS`·`POST` 모두 403(허용 머리 없음). `Origin` 이 없는 서버 간 호출은 CORS 대상이 아니어서 받는다 |
| 숨은 칸 | `website`(공개 신청 받기) · `companyUrl`(신청 화면)이 채워져 있으면 저장하지 않고 성공처럼 201 로 답한다 |
| 횟수 제한 | DB 의 1시간 고정 창. 같은 접속 주소 10건, 전체 300건. 넘으면 429 + `Retry-After`. 접속 주소는 비밀값을 섞은 해시 앞 24자만 저장하고 지난 창의 기록은 다음 신청 때 지운다. 신청 화면(`/api/pre`)과 같은 수를 센다 |
| 크기 제한 | 본문 16KB(신청 화면은 32KB). 넘으면 413 |
| 응답 | 성공 `{ ok: true }` 또는 `{ ok: false, error: { code, message, field? } }`. 저장한 신청의 ID · 내부 오류 상세는 돌려주지 않는다 |

접속 주소: `TRUSTED_PROXY_HOPS` 가 있으면 로그인 제한과 같은 규칙, Vercel 에서는 `X-Forwarded-For` 의 값, 그 밖에는 주소를 믿을 수 없어 전체 상한만 적용한다.

## API

| 메서드·경로 | 설명 | 주요 오류 |
| --- | --- | --- |
| `POST /api/public/apply` (로그인 없음) | 다른 주소의 출연 안내 페이지가 보내는 신청서. 아래 형식 → 201 `{ ok: true }` | 400 `VALIDATION`·`CONSENT_REQUIRED`·`BAD_JSON`(+ `field`), 403 `ORIGIN_NOT_ALLOWED`, 413 `PAYLOAD_TOO_LARGE`, 429 `RATE_LIMITED`, 500 `UNAVAILABLE` |
| `OPTIONS /api/public/apply` | CORS 사전 요청 — 허용 출처 204, 아니면 403 | |
| `GET /api/public/channels` (로그인 없음) | 신청 화면의 채널 고르기 `{ channels: [{ slug, name, isDefault }] }` | |
| `POST /api/pre` (로그인 없음) | 이 앱 신청 화면의 신청서 → 201 `{ ok, id, createdAt }` | 400(+ `issues[].path`), 413, 429 |
| `GET /api/pre` | 신청 목록 `{ requests: PreRequestDTO[] }` | |
| `PATCH /api/pre/:id` | `{ status: "received" \| "reviewed" \| "declined" }` | 409 `ALREADY_CONFIRMED` |
| `POST /api/pre/:id/confirm` | `{ channelId, title? }` → 201 `{ projectId, guest, channel }` | 404 신청 · 채널 없음, 409 `ALREADY_CONFIRMED` |
| `POST /api/pre/manual` | 담당자가 대신 적는 신청(들어온 곳 'staff') | 400 |
| `POST /api/pre/direct` | 확정 출연자 바로 추가 → 201 `{ projectId, guest, channel }` | 400, 404 채널 |
| `GET /api/pre/confirmed` | 출연 확정 목록 `{ guests: [{ guest, projectTitle, channelName }] }` | |
| `GET /api/pre/summary` | 홈 요약 `{ summary: { progress, metrics } }` | |
| `GET`·`PUT /api/pre/baselines` | 성과 기록 기준 `{ baselines: { research, pre_interview }, defaults }` | 400 |
| `GET`·`POST /api/channels` | 채널 목록 · 추가 `{ name, slug, email }` | 400, 409 같은 주소용 이름 |
| `PATCH /api/channels/:id` | `{ name?, email?, makeDefault?: true, move?: "up" \| "down" }` → `{ channel, channels }` | 400, 404 |
| `GET`·`POST`·`PATCH /api/projects/:projectId/guest` | 출연자 정보 읽기 · 추가 · 고치기(바뀐 칸만) | 400(+ `issues[].path`), 404, 409 이미 있음 |
| `GET /api/projects/:projectId/metrics` | 이 인터뷰의 성과 기록 `{ metrics: { research, pre_interview, edit } }`(각각 `{ minutes, updatedAt }` 또는 `null`) | |
| `GET /api/projects/:projectId/guest/confirm-mail` | 마지막으로 보낸 확정 안내 메일 `{ last: { sentAt, to(가린 주소) } \| null }` | 404 |
| `POST /api/projects/:projectId/guest/confirm-mail` | 확정 안내 메일 보내기 → `{ sent: { sentAt, to } }` | 400 `GUEST_NO_EMAIL`, 404, 409 `MAIL_NOT_CONNECTED`·`MAIL_KEY_CHANGED`, 메일 서버 오류는 [메일 보내기](delivery.md)와 같은 코드 |
| `PUT /api/projects/:projectId/metrics/:kind` | `kind` = `research`·`pre_interview`·`edit`, `{ minutes: 1~100000 정수 \| null }`(null 은 지우기) | 400 `BAD_KIND`·`VALIDATION`, 404 |

### 공개 신청 받기 형식

`Content-Type: application/json`, UTF-8, 16KB 까지.

| 칸 | 형식 | 필수 | 설명 |
| --- | --- | --- | --- |
| `name` | 문자열 | 예 | 1~40자 |
| `phone` | 문자열 | `phone`·`email` 중 하나 | 전화번호(숫자 8~15자리, `-`·공백·괄호·`+` 허용). 안내 연락용 |
| `email` | 문자열 | `phone`·`email` 중 하나 | 사전 인터뷰 링크와 원고를 받을 주소 |
| `topic` | 문자열 | 예 | 인터뷰 주제, 2자 이상 |
| `story` | 문자열 | 예 | 하고 싶은 이야기, 10자 이상(4,000자까지 저장) |
| `links` | 문자열 배열 또는 여러 줄 글 | 아니오 | 공개 링크(웹사이트 · 유튜브 · 인스타그램), 최대 10개 · 500자. `http`·`https` 만, 주소만 적으면 `https://` 를 붙인다 |
| `channel` | 문자열 | 아니오 | 채널 주소용 이름(`hagojob` 등). 모르는 값이면 비워 두고 담당자가 확정할 때 고른다 |
| `consentPrivacy` | `true` | 예 | 개인정보 수집 · 이용 동의(이름 · 연락처 · 이메일 · 신청 내용, 인터뷰 제작 안내 목적) |
| `consentRecording` | `true` | 예 | 출연이 확정되면 음성 · 영상 녹화와 콘텐츠 공개 동의(촬영 당일 다시 확인) |
| `website` | 문자열 | 아니오 | 숨은 칸. 화면에 보이지 않게 두고 비워서 보낸다 |

```js
const res = await fetch("https://<앱 주소>/api/public/apply", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    name: "김하늘",
    phone: "010-1234-5678",
    email: "sky@example.com",
    topic: "퇴사 후 동네 빵집을 연 3년",
    story: "회사를 그만두고 빵집을 열기까지의 이야기를 하고 싶어요.",
    links: ["https://instagram.com/skybakery"],
    channel: "hagojob",
    consentPrivacy: true,
    consentRecording: true,
    website: "",
  }),
});
const data = await res.json();
// 201 { ok: true }
// 400 { ok: false, error: { code: "VALIDATION", message: "이메일 주소를 확인해 주세요.", field: "email" } }
// 429 { ok: false, error: { code: "RATE_LIMITED", message: "…" } }  (Retry-After 머리: 초)
```

`field` 는 위 표의 칸 이름이다(연락처 · 이메일이 둘 다 비었으면 `phone`). 화면에 `message` 를 그대로 보여 줘도 되는 한국어 문장이다.

## 설정

| 환경 변수 | 기본값 | 설명 |
| --- | --- | --- |
| `APPLY_ALLOWED_ORIGINS` | `https://studio1216.kr,https://www.studio1216.kr` | 공개 신청 받기를 허용할 출연 안내 페이지 주소(쉼표 구분, 경로 없이). 이 앱 자신의 주소는 언제나 허용 |
| `TRUSTED_PROXY_HOPS` | (없음) | 앱 앞의 프록시 수. 있으면 횟수 제한의 접속 주소를 로그인 제한과 같은 규칙으로 읽는다 |
| `STUDIO_SESSION_SECRET` | | 접속 주소 해시에 섞는 비밀값(없으면 `STUDIO_PASSWORD`) |

채널 · 성과 기록 기준은 환경 변수가 아니라 설정 화면에서 바꾼다(DB 저장).

## 검수 방법

1. 로그아웃한 브라우저에서 `/interview?ch=booktalk` 를 연다 → "북톡 출연 신청이에요."가 보인다. 이름 · 연락처 · 이메일 · 주제 · 이야기를 적고 `더 적기`에서 공개 링크를 두 줄 적는다. 동의 두 개를 체크하고 `출연 신청 보내기` → 완료 화면.
2. 담당자로 `/intake` → **출연 신청 1**. 줄을 눌러 연락처 · 이메일 · 공개 링크(`https://` 가 붙음) · 고른 채널 '북톡' · 들어온 곳 · 동의 기록을 확인한다. 칩이 '확인함'으로 바뀐다.
3. `출연 확정` → 채널을 '하고잡'으로 바꾸고 `출연 확정` → 제목 "[하고잡] 출연 확정 안내드립니다"와 본문이 보인다. `문구 복사` 후 메모장에 붙여 넣어 제목 · 본문을 확인한다. 메일 연결 전이면 "먼저 메일을 연결해 주세요"와 `설정에서 연결하기`가 보인다. 대화상자를 닫으면 **출연 신청 0 · 출연 확정 1**.
4. 출연 확정 줄 → 인터뷰의 준비 탭 맨 위 출연자 정보에 신청서 값과 "동의 기록: … · 출연 신청서"가 있다. 주제 · 링크를 고치고 '저장됨'을 본 뒤 새로고침 → 그대로 남아 있다. 단계를 '원고·촬영'으로 바꾼다.
5. 준비 탭 질문지 아래 자료조사 300, 정보 시트의 사전 인터뷰 정리 30 → 홈의 진행 현황 '원고·촬영 1', 성과 기록 "평균 300분 · 75% 단축", "평균 30분 · 67% 단축". 설정에서 자료조사 기준을 600으로 바꾸면 홈이 "50% 단축"이 된다.
6. 공개 신청 받기: 허용하지 않은 출처의 페이지에서 `fetch` 하면 브라우저 콘솔에 CORS 오류가 나고 신청함에 들어오지 않는다.
7. 메일 보내기: 설정 › 메일 보내기에서 계정을 연결한 뒤, 인터뷰 준비 탭의 출연자 정보 › `안내 메일` → `메일로 보내기`. 출연자 메일함에 "[<채널>] 출연 확정 안내드립니다"가 오고, 대화상자에 "보냈어요 · 시각 · 가린 주소", 정보 시트 '최근 활동'에 같은 기록이 남는다.
8. 단계 자동 전환: 그 인터뷰의 녹음 탭에서 화상 답변 초대 링크를 만들어 답하고 `마치기` → 홈 진행 현황의 사전 인터뷰가 1 줄고 원고·촬영이 1 는다. 정리에서 요약을 '검토 완료'로 승인하고 내보내기 탭의 검수·내보내기에서 전체 묶음을 저장 → 완료가 1 는다. 단계를 손으로 '완료'로 바꾼 인터뷰는 새 화상 답변이 와도 그대로다.

자동 검증:

```bash
npx vitest run tests/unit/apply-public.test.ts tests/unit/guests.test.ts tests/unit/guests-stage-mail.test.ts tests/unit/channels.test.ts tests/unit/pre-interview.test.ts
npm run build && E2E_PORT=3480 E2E_MOCK_PORT=3481 E2E_SMTP_PORT=3482 npx playwright test tests/e2e/guest-flow.spec.ts --trace off
# Postgres(빈 DB에 drizzle-pg 전부 적용): STUDIO_PG_URL=postgresql://… npx vitest run tests/unit/guests-pg.test.ts
```

- 단위: 신청서 검증(전화 · 이메일 · 링크 · 동의), 숨은 칸, 횟수 제한(같은 주소 10건 · 전체 300건 · 429), CORS 허용 · 거절 · 환경 변수, 크기 제한, 출연 확정 트랜잭션과 실패 시 되돌림, 보류 · 되돌리기, `guestForAi` 에 연락처 · 이메일 없음, 확정 안내 메일, 성과 기록 계산 · 저장 · 지우기 · 기준, 채널 기본값을 두 번 적용해도 그대로. 확정 안내 메일(시험용 SMTP — 연결 전 409 · 이메일 없음 400 · 제목·본문·보내는 주소 · 활동 기록의 가린 주소), 단계 자동 전환(마치기 · 받아쓰기 끝 → 원고·촬영, 손으로 고른 완료는 그대로, 손으로 되돌린 뒤 새 근거면 다시 앞으로, 출연자 없음은 그대로, 전체 묶음 · 승인 결과 메일 → 완료, 검수 밖 파일 메일은 그대로).
- E2E: 위 검수 1~5 전 과정(클립보드 내용 포함), 출연 신청 등록 · 보류 · 보류 풀기 · 확정 출연자 바로 추가 · 설정의 채널 문의 메일 · 순서, 공개 신청 받기의 허용 출처 201 · 다른 출처 403(OPTIONS · POST, 저장 안 됨), 메일 연결 전 안내 · 연결 뒤 확정 화면의 보내는 주소 · 준비 탭 출연자 정보의 `안내 메일`로 보내기(시험용 SMTP 수신 · 보낸 기록 · 새로고침 뒤 유지), 화상 답변 참여 · 마치기 → 홈 원고·촬영 +1, 정리 승인 → 검수 전체 묶음 저장 → 홈 완료 +1, 390px 너비에서 신청 화면 · 신청함 · 확정 대화상자 · 준비 탭 출연자 정보 · 정보 시트 요약 · 홈 · 설정 가로 넘침 0. 준비 탭의 출연자 정보 추가 · 고치기 · 새로고침 유지 · 자료조사 시간 → 홈 성과 기록은 `tests/e2e/research.spec.ts` 세 번째 시나리오.

## 알려진 제한

- 확정 안내 메일은 화면 초안 그대로 보낸다(고친 글을 보내려면 복사해 쓰는 메일에서). 구글 계정(Gmail) 연결로는 보내지 않고 설정 › 메일 보내기의 연결만 쓴다.
- 단계 자동 전환은 앞으로만이다. 근거가 사라져도(답변 삭제 · 묶음 삭제) 뒤로 가지 않는다. 신청 검토 → 사전 인터뷰는 출연 확정 자체가 정한다.
- 사전 인터뷰 정리 시간(`pre_interview`)은 아직 정보 시트에 있다. 사전 인터뷰 노트 카드 아래로 옮기는 일은 사전 인터뷰 후속 작업이 맡는다.
- 채널 `booktalk`·`woorijip` 의 주소용 이름과 빈 문의 메일은 임시값이다(확정 시 교체).
- Vercel 의 접속 주소는 플랫폼이 `X-Forwarded-For` 를 실제 주소로 덮어쓴다는 전제로 읽는다. 다른 호스팅에서 앱을 직접 공개하면 `TRUSTED_PROXY_HOPS` 를 정하지 않는 한 전체 상한(1시간 300건)만 걸린다.
- 횟수 제한은 고정 창이라 창 경계 앞뒤로 최대 두 배까지 들어올 수 있다.
- 연락처는 전화번호 형식만 검사한다(실제 번호인지는 확인하지 않는다). 공개 링크는 주소 형식만 검사하고 열어 보지 않는다.
- 출연 안내 페이지(다른 주소)의 신청서 화면은 이 저장소에 없다. 그 페이지가 위 형식으로 보내야 한다.
