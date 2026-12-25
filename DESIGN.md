---
name: 스튜디오1216
description: 인터뷰 녹음을 듣고 고치는 원고. 흰 종이, 슬레이트 잉크, 보라 한 점, 그리고 로고의 캡슐 막대가 소리를 그린다.
colors:
  primary: "#7a3bff"
  primary-hover: "#6429e6"
  primary-pressed: "#5a23cc"
  accent: "#f1ebff"
  secondary-ink: "#5a23cc"
  logo-violet: "#6a38fd"
  highlight: "#fde68a"
  highlight-soft: "#fffbeb"
  paper: "#ffffff"
  surface: "#f5f5f5"
  line: "#e2e8f0"
  line-strong: "#ced0d1"
  wave: "#bfc4cb"
  ink: "#0f172a"
  muted-ink: "#575b5c"
  subtle-ink: "#6b6e71"
  success: "#15803d"
  success-soft: "#f0fdf4"
  warning: "#b45309"
  warning-soft: "#fffbeb"
  danger: "#c62828"
  danger-soft: "#fef2f2"
typography:
  display:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, system-ui, Apple SD Gothic Neo, Noto Sans KR, Malgun Gothic, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 600
    lineHeight: "2.125rem"
  headline:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, system-ui, Apple SD Gothic Neo, Noto Sans KR, Malgun Gothic, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 600
    lineHeight: "1.875rem"
  title:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, system-ui, Apple SD Gothic Neo, Noto Sans KR, Malgun Gothic, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: "1.625rem"
  transcript:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, system-ui, Apple SD Gothic Neo, Noto Sans KR, Malgun Gothic, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: "1.75rem"
  body:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, system-ui, Apple SD Gothic Neo, Noto Sans KR, Malgun Gothic, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: "1.375rem"
    fontFeature: "\"ss06\""
  control:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, system-ui, Apple SD Gothic Neo, Noto Sans KR, Malgun Gothic, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: "1.375rem"
  body-sm:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, system-ui, Apple SD Gothic Neo, Noto Sans KR, Malgun Gothic, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: "1.25rem"
  label:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, system-ui, Apple SD Gothic Neo, Noto Sans KR, Malgun Gothic, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: "1.125rem"
  caption:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, system-ui, Apple SD Gothic Neo, Noto Sans KR, Malgun Gothic, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: "1.125rem"
rounded:
  sm: "6px"
  md: "8px"
  xl: "12px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  card: "20px"
  dialog: "24px"
  page: "32px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.paper}"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-primary-active:
    backgroundColor: "{colors.primary-pressed}"
  button-secondary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.secondary-ink}"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "36px"
  button-outline:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "36px"
  button-outline-hover:
    backgroundColor: "{colors.surface}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "36px"
  button-ghost-hover:
    backgroundColor: "{colors.surface}"
  button-play:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.paper}"
    rounded: "{rounded.full}"
    size: "40px"
  input:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "4px 12px"
    height: "36px"
  chip-neutral:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.muted-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "1px 6px"
  chip-info:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.secondary-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "1px 6px"
  chip-success:
    backgroundColor: "{colors.success-soft}"
    textColor: "{colors.success}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "1px 6px"
  chip-warning:
    backgroundColor: "{colors.warning-soft}"
    textColor: "{colors.warning}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "1px 6px"
  chip-danger:
    backgroundColor: "{colors.danger-soft}"
    textColor: "{colors.danger}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "1px 6px"
  chip-demo:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.primary}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "1px 6px"
  card:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
    padding: "20px"
  dialog:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
    padding: "24px"
  tooltip:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    typography: "{typography.caption}"
    rounded: "{rounded.md}"
    padding: "6px 10px"
  nav-item:
    textColor: "{colors.muted-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "36px"
  nav-item-active:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
  tab-underline:
    textColor: "{colors.muted-ink}"
    typography: "{typography.control}"
    padding: "0 12px"
    height: "44px"
  tab-underline-active:
    textColor: "{colors.ink}"
  segment-row:
    textColor: "{colors.ink}"
    typography: "{typography.transcript}"
    rounded: "{rounded.md}"
    padding: "10px 12px"
  segment-row-active:
    backgroundColor: "{colors.highlight-soft}"
  time-chip:
    textColor: "{colors.subtle-ink}"
    typography: "{typography.caption}"
    rounded: "{rounded.sm}"
    height: "24px"
  time-chip-active:
    textColor: "{colors.primary}"
  capsule-bar:
    rounded: "{rounded.full}"
    width: "3px"
    height: "18px"
  save-bar-floating:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
    padding: "8px 12px"
    height: "48px"
---

# Design System: 스튜디오1216

## Overview

**Creative North Star: "듣고 고치는 원고"**

이 시스템은 인터뷰 녹음을 '듣고 고치는 원고'로 다룹니다. 화면의 주인은 파형과 문장이고, 메뉴·버튼·상태 표시는 종이 여백처럼 물러섭니다. 흰 종이 바탕(paper)과 슬레이트 잉크 글자(ink), 회색 면(surface)과 머리카락 선(line)으로 짠 평면 위에서, 보라 한 점이 '지금 들리는 곳, 지금 고른 것, 다음에 누를 것'만 가리킵니다.

밀도는 30분에서 2시간 이어서 앉아 쓰는 작업 도구의 밀도입니다. 본문 14px, 전사문 읽기 16px, 메타 12px로 한 화면에 문장이 많이 보이게 하되 줄 높이를 넉넉히 둡니다. 장식은 로고에서 온 두 가지뿐입니다. 로고의 음성 막대(캡슐 막대)가 파형·처리 중 표시·음량 표시를 그리고, 로고의 따옴표가 핵심 발언을 엽니다. 브랜드 사물 사진(연회색 스튜디오에 보라 사물 하나)은 빈 화면과 첫 화면에만 둡니다.

움직임은 짧고 한 번입니다. 들어오는 것은 하나의 곡선(cubic-bezier(0.22, 1, 0.36, 1))으로 8px 떠오르고, 닫히는 것은 짝 곡선으로 더 빨리 빠집니다. 계속 움직이는 것은 실제로 처리 중인 캡슐 막대뿐이며, 운영체제의 움직임 줄이기 설정이 켜지면 전부 멈춥니다. 그라데이션·글로우·유리 효과는 쓰지 않습니다(브랜드 약속).

**Key Characteristics:**
- 흰 종이 + 슬레이트 잉크 + 1px 머리카락 선의 평면. 그림자는 떠 있는 것에만.
- 보라 #7A3BFF 한 색이 주요 행동·선택·재생 진행을 맡고, 노랑 형광펜이 '지금 들리는 문장'을 맡는다.
- Pretendard 한 가족, 7단계 크기, 400/500/600 세 굵기.
- 모서리 6·8·12 세 단계. 완전한 원은 캡슐 막대와 원형 재생 버튼 같은 '소리' 모양에만.
- 로고의 캡슐 막대가 시그니처: 처리 중이면 움직이고, 재생 중이면 음량을 따르고, 아니면 로고 비율로 서 있다.
- 밝은 화면과 어두운 화면은 같은 이름의 팔레트를 바꿔 끼울 뿐, 컴포넌트는 한 벌.

## Colors

흰 종이와 슬레이트 잉크 위에 보라 한 점. 색은 뜻이 있을 때만 켭니다. 모든 값은 `src/app/globals.css` 의 `--palette-*` 가 정본이며, 아래는 밝은 화면 값입니다(어두운 화면 값은 같은 파일의 `.dark` 블록과 `.impeccable/design.json` 의 `colorMeta.*.dark`).

### Primary
- **스튜디오 보라** (#7A3BFF, `--palette-primary`): 채운 주요 버튼, 원형 재생 버튼, 들은 구간의 파형 막대, 진행 막대, 선택된 밑줄 탭의 2px 선, 활성 메뉴 아이콘, 체크·스위치의 켜짐, 현재 문장의 시각, 포커스 링과 입력 커서. 어두운 화면에서는 옅은 라일락으로 바뀌고 그 위 글자는 잉크가 됩니다(값은 `.dark`). 흰 글자와의 대비 5.39:1.
- **누른 보라** (#6429E6 hover, #5A23CC pressed): 주요 버튼의 hover·active, 파형의 재생 헤드(2px). 같은 #5A23CC 는 옅은 보라 면 위 글자색(`secondary-ink`)으로도 쓰입니다.
- **옅은 보라 면** (#F1EBFF, `--palette-accent`): 보조 버튼(따라가기 켜짐 등), 진행·정보 칩, 데모 칩의 바탕. 면으로만 쓰고 글자색으로 쓰지 않습니다.
- **로고 보라** (#6A38FD): 로고 심볼과 핵심 발언의 여는 따옴표에만. 화면 조작 요소에는 쓰지 않습니다.

### Secondary
- **형광펜 노랑** (#FDE68A highlight, #FFFBEB highlight-soft): 지금 재생 중인 문장의 줄 바탕(`--now-row` = highlight-soft), 파형 위 현재 문장 구간(`--now-region` = highlight 38% 섞음), 찾기 일치(`mark` 의 아래쪽 0.45em 형광 줄), 딥링크로 찾아온 문장의 한 번 깜박임. 장식으로 쓰지 않습니다. 어두운 화면에서는 재생 중 문장과 구간에 노랑을 쓰지 않고 중립 면 한 단계(흰색 5%·10%)로 바꿉니다.

### Neutral
- **종이** (#FFFFFF, paper/card/popover): 페이지 바탕, 카드, 메뉴, 대화상자, 사이드바.
- **회색 면** (#F5F5F5, surface): 조용한 버튼의 hover, 활성 내비 항목, 중립 칩, Skeleton, 빈 화면 사진 틀.
- **머리카락 선** (#E2E8F0, line): 모든 1px 테두리와 구분선(전역 `* { border-color }`).
- **진한 선** (#CED0D1, line-strong): 입력·선택 상자의 테두리, 스위치 꺼짐 바탕, 얇은 스크롤바.
- **파형 회색** (#BFC4CB, wave): 아직 듣지 않은 파형 막대.
- **잉크** (#0F172A, ink): 본문 글자, 툴팁 바탕, 대화상자 막(40% 투명), 영상 틀.
- **흐린 잉크** (#575B5C, muted-ink): 보조 설명, 비활성 탭·내비 글자, 화자 이름.
- **옅은 잉크** (#6B6E71, subtle-ink): 문장 시각, placeholder, 시간 눈금. 12px 글자도 흰 바탕에서 AA(5.13:1)를 넘도록 잡은 값입니다.

### Status
- **성공** (#15803D / 바탕 #F0FDF4): 완료·검토 완료·내보냄, 저장됨 체크.
- **주의** (#B45309 / 바탕 #FFFBEB): 정리 검토, 저장 안 됨 점과 떠오른 저장 막대의 테두리(40%), 확인해 볼 곳.
- **실패** (#C62828 / 바탕 #FEF2F2): 실패 칩, 오류 안내, 삭제 버튼. 세 색 모두 흰 바탕 4.5:1 을 넘는 같은 계열 값으로 골랐습니다.

### Named Rules
**The Palette-Only Rule.** 색은 `src/app/globals.css` 의 `--palette-*` 만 바꿉니다. `:root` 가 밝은 화면, `.dark` 가 어두운 화면이고, 화면 토큰(`--primary`, `--background` …), 파생 변수(`--now-row`, `--now-region`)와 Tailwind 색(`brand-*`, `mist-*`, `navy-*`)은 모두 같은 파일에서 이 팔레트를 가리킵니다. 컴포넌트 안에 hex 를 직접 쓰지 않습니다. 예외는 테마와 무관하게 PNG 로 저장되는 핵심 발언 카드뿐입니다.

**The One Violet Rule.** 스튜디오 보라는 세 가지 뜻에만 씁니다: 주요 행동(채운 버튼), 선택(선택된 탭·활성 내비 아이콘·체크·현재 문장의 시각), 재생 진행(들은 파형·재생 헤드·진행 막대·재생 중 음량). 채운 보라 버튼은 한 화면에 하나이고, 다음 할 일 같은 두 번째 행동은 outline 이나 ghost 로 둡니다.

**The Highlighter Rule.** 노랑은 '지금 들리는 문장'과 '찾은 곳'만 칠합니다. 상태나 경고를 노랑으로 표시하지 않습니다(경고는 주의 색 #B45309). 재생 중 문장은 직접 색 대신 `--now-row`·`--now-region` 으로 칠해 어두운 화면에서 중립 면으로 바뀌게 합니다.

## Typography

**Display Font:** Pretendard Variable (with Pretendard, -apple-system, system-ui, Apple SD Gothic Neo, Noto Sans KR, Malgun Gothic, sans-serif)
**Body Font:** Pretendard Variable, 같은 가족 하나
**Label/Mono Font:** 숫자(시각·개수·진행률)는 Pretendard 에 `tabular-nums`(`.tabular`). 고정폭(ui-monospace)은 오류 기술 상세에만.

**Character:** 한 가족을 크기와 세 굵기로만 나눈 조용한 한국어 산세리프입니다. 제목도 본문과 같은 글꼴이라 화면이 원고처럼 한 결로 읽힙니다. 본문 전체에 `ss06` 글자 모양 세트를 켭니다.

### Hierarchy
- **Display** (600, 28px / 34px): 큰 숫자(홈 집계, 화상 답변 남은 시간)와 공개 사전 신청 화면 제목.
- **Headline** (600, 22px / 30px): 화면 제목 한 줄(PageHeader, 작업공간 인터뷰 제목). 한 화면에 하나.
- **Title** (600, 18px / 26px): 대화상자 제목, 섹션 제목. 핵심 발언 인용(500)도 이 크기.
- **Transcript** (400, 16px / 28px): 전사문 문장 읽기·교정. 넉넉한 줄 높이로 오래 읽어도 지치지 않게.
- **Body** (400, 14px / 22px): 기본 본문, 입력 글자, 카드 제목(600).
- **Control** (500, 14px / 22px): 버튼, 밑줄 탭, 메뉴 항목, 활성 내비.
- **Body-sm** (400, 13px / 20px): 보조 설명, 화자 이름(500), 재생 시각, 저장 막대 문구, 작은 버튼.
- **Label** (500, 12px / 18px): 상태 칩, 키캡, 라벨형 메타.
- **Caption** (400, 12px / 18px): 문장 시각, 시간 눈금, 도움말, 오류 줄.

### Named Rules
**The Seven Steps Rule.** 글자 크기는 `text-xs` 12 · `text-sm` 13 · `text-base` 14 · `text-md` 16 · `text-lg` 18 · `text-xl` 22 · `text-2xl` 28 일곱 단계만 씁니다. `text-[13px]` 같은 임의 크기를 만들지 않습니다.

**The Three Weights Rule.** 굵기는 400(본문)·500(조작·칩·강조)·600(제목) 셋뿐입니다. 700 이상은 쓰지 않습니다.

**The Keep-All Rule.** 한국어는 어절 단위로 줄을 바꿉니다(`word-break: keep-all`, 넘치면 `overflow-wrap: anywhere`). 제목은 `text-wrap: balance`, 문단은 `pretty`.

## Layout

앱 셸은 두 가지입니다. 1024px 이상에서는 왼쪽에 240px 흰 사이드바(오른쪽 1px 선)가 고정되고, 위에 56px 로고 줄(로고 높이 18px), 그 아래 '새 인터뷰' outline 버튼, 주 메뉴(홈·인터뷰·신청함), 맨 아래 설정·연결 상태·도움말·화면 밝기·로그아웃이 놓입니다. 1024px 미만에서는 56px 상단바(로고 16px, 아래 1px 선)와 왼쪽에서 나오는 288px 메뉴 시트로 바뀝니다.

본문은 최대 1360px 폭에 좌우 여백 16px(모바일) · 24px(640px 이상) · 32px(1024px 이상), 위 20/24px, 아래 64px 입니다. 간격은 4px 단위로 4·8·12·16 을 주로 쓰고, 카드 안쪽 20px, 대화상자 안쪽 24px 입니다. 중단점은 Tailwind 기본값(640·768·1024·1280)을 그대로 씁니다. 390px 화면에서 가로 스크롤이 없어야 하며, 예외는 탭 줄입니다.

인터뷰 작업공간은 한 줄 헤더(최소 48px: 뒤로 · 제목 · 상태 칩 · 1280px 이상에서 메타 · 정보 · 다음 할 일)와 그 아래 44px 밑줄 탭 4개(녹음 → 전사문 → 정리 → 내보내기)로 시작합니다. 모바일에서 탭 줄은 화면 끝까지 붙고 탭이 같은 폭으로 나뉩니다. 인터뷰 정보는 페이지 영역이 아니라 오른쪽에서 나오는 480px 옆 시트(모바일은 전체 화면)에 둡니다. 전사문 탭은 위에 재생 덱 카드, 그 아래 찾기 줄, 그리고 4rem 시각 열 + 문장 열의 읽기 목록이 이어집니다.

## Elevation & Depth

평면 + 머리카락 선입니다. 쉬는 면(카드, 재생 덱, 문장 목록, 빈 화면)은 그림자 없이 1px 선과 회색 면의 명도 차로만 나뉩니다. 그림자는 '화면 위에 떠 있는 것'임을 알리는 신호로만 쓰며, 대화상자 뒤 막은 잉크 한 색의 반투명(대화상자 40%, 옆 시트 25%)으로 흐림 효과가 없습니다.

### Shadow Vocabulary
- **pop** (`box-shadow: 0 1px 2px rgb(15 23 42 / 0.06), 0 8px 24px rgb(15 23 42 / 0.08)`): 드롭다운 메뉴, 팝오버, 선택 목록, 대화상자, 시트, 옆 시트, 토스트, 바뀐 것이 있을 때 떠오른 저장 막대.
- **card** (`box-shadow: 0 1px 2px rgb(15 23 42 / 0.04)`): 세그먼트 탭의 선택 칸, 떠오른 저장 막대 위 오류 안내처럼 면 위에 아주 살짝 올라선 작은 조각. 카드에는 쓰지 않습니다.

### Named Rules
**The Flat Paper Rule.** 쉬는 면은 평면에 1px 선입니다. `shadow-pop` 은 떠 있는 것에만, 카드에는 그림자를 주지 않습니다.

## Shapes

모서리는 세 단계입니다: 6px(상태 칩, 근거 칩, 문장 시각 칩), 8px(버튼, 입력, 선택 상자, 메뉴 항목, 문장 줄, 작은 아이콘 버튼), 12px(카드, 패널, 메뉴 상자, 대화상자, 저장 막대, 빈 화면). `globals.css` 가 Tailwind 의 `rounded-lg` 를 8px 로, `rounded-2xl`·`rounded-3xl` 을 12px 로 접어 두었기 때문에 다른 이름을 써도 세 단계 밖으로 나가지 않습니다.

완전한 원(9999px)은 로고에서 온 '소리' 모양에만 씁니다: 캡슐 막대 하나하나, 원형 재생 버튼(40px), 진행 막대 트랙, 스위치, 상태 점(6~8px). 버튼이나 카드를 알약 모양으로 만들지 않습니다.

선은 언제나 1px 전체 테두리입니다. 강조는 테두리 색(오류 `danger/25`, 떠오른 저장 막대 `warning/40`)과 바탕 면으로 하고, 한쪽 변만 굵게 칠하지 않습니다. 유일한 굵은 선은 선택된 밑줄 탭 아래 2px 보라 선이며, 이 선은 탭 사이를 미끄러지듯 옮겨 갑니다. 포커스는 2px 보라 outline(간격 2px), 입력 칸은 보라 테두리 + 3px 옅은 보라 링입니다.

## Components

### Buttons
가볍고 단정하게, 누르면 살짝 들어갑니다.
- **Shape:** 부드러운 모서리(8px). 높이는 28·32·36·44px 네 단계(xs·sm·기본·lg), 아이콘 버튼은 28·32·36px 정사각.
- **Primary:** 스튜디오 보라 바탕에 흰 글자, 14px/500, 좌우 16px. 한 화면에 하나.
- **Hover / Focus:** hover 는 누른 보라(#6429E6), active 는 #5A23CC 와 함께 0.98배로 들어갑니다(120ms). 포커스는 2px 보라 outline. 처리 중이면 버튼 안에 캡슐 막대가 움직이고 버튼은 잠깁니다.
- **Secondary / Outline / Ghost:** secondary 는 옅은 보라 면 + #5A23CC 글자(켜진 토글), outline 은 흰 바탕 + 1px 선(다음 할 일, 새 인터뷰), ghost 는 바탕 없이 hover 때만 회색 면. 삭제는 실패 색 채움 또는 실패 색 outline.
- **Icons:** lucide 선 아이콘 16px, 선 굵기 1.75.

### Chips (상태 칩)
- **Style:** 6px 모서리, 12px/500, 좌우 6px. 앞에 아이콘(12px) 또는 6px 점 하나. 테두리는 투명, 데모만 보라 25% 테두리.
- **State:** 색은 뜻이 있을 때만 — 중립(기다림·전), 정보(진행 중·검토할 것), 주의(사람이 볼 것·저장 안 됨), 성공(끝), 실패, 데모(실제 결과 아님). 진행 중일 때만 아이콘 자리에 캡슐 막대가 움직입니다.
- **문구 체계:** 인터뷰 단계 칩은 녹음 대기 · 녹음 확인 필요 · 받아쓰기 전 · 받아쓰는 중 · 받아쓰기 실패 · 전사문 검토 · 정리하는 중 · 정리 실패 · 정리 검토 · 검토 완료 · 내보냄. 작업 칩은 대기 중 · 처리 중 N% · 완료 · 실패 · 취소됨 · 받아쓰기 전. 녹음 칩은 업로드 대기 · 업로드 중 · 분석 중 · 업로드 완료 · 업로드 실패/분석 실패. 문장 칩은 저장 안 됨(주의 점) · 고침(중립). 실제가 아닌 결과에는 데모 칩(플라스크 아이콘)을 붙이고 지우지 않습니다.
- **근거 칩:** 6px 모서리, 1px 선, 흰 바탕, 24~28px 높이, 12px/500 흐린 잉크로 '근거 00:00' 또는 '화자 · 00:00'. hover 하면 테두리와 글자가 보라로 바뀌고, 누르면 그 문장의 시간부터 재생합니다.

### Cards / Containers
- **Corner Style:** 12px.
- **Background:** 종이(paper). 어두운 화면에서는 `--palette-card` 가 바탕보다 한 단계 밝은 슬레이트로 바뀌어 면이 구분됩니다.
- **Shadow Strategy:** 없음(Elevation & Depth 의 Flat Paper Rule).
- **Border:** 1px 머리카락 선.
- **Internal Padding:** 20px(제목 영역 아래 12px), 바닥 줄은 16px 에 위쪽 1px 선.

### Inputs / Fields
- **Style:** 36px 높이, 8px 모서리, 진한 선(#CED0D1) 1px, 흰 바탕, 14px 글자, placeholder 는 옅은 잉크.
- **Focus:** 테두리가 보라로 바뀌고 바깥에 3px 옅은 보라 링(15%).
- **Error / Disabled:** 오류는 실패 색 테두리 + 아래 12px 실패 색 문구(role=alert), 비활성은 50% 투명. 라벨은 13px/500, 도움말은 12px 흐린 잉크.

### Navigation
- **사이드바 항목:** 36px 높이, 8px 모서리, 16px 아이콘 + 14px 글자. 평소 흐린 잉크, hover 회색 면, 현재 위치는 회색 면 + 잉크 500 + 보라 아이콘.
- **연결 상태 줄:** 8px 점(연결 필요 주의 · 데모 보라 · 모두 연결됨 성공) + '연결 상태' + 오른쪽 12px 숫자.
- **밑줄 탭(작업공간):** 44px 높이, 14px/500, 16px 아이콘. 비활성 흐린 잉크, 선택 잉크 + 아래 2px 보라 선이 300ms 로 옮겨 갑니다. 받아쓰는 중이면 녹음 탭 옆에 보라 캡슐 막대가 움직입니다.
- **세그먼트 탭(작은 보기 전환):** 회색 면 트랙(8px 모서리, 안쪽 4px) 안에 28px 칸, 선택 칸은 흰 면 + card 그림자.
- **모바일:** 56px 상단바와 왼쪽 메뉴 시트(Esc·바깥 누르기로 닫힘, 닫으면 연 버튼으로 초점 복귀).

### Capsule Bars (시그니처)
로고 심볼의 음성 막대 다섯 개를 그대로 옮긴 표시입니다. 막대는 완전히 둥근 캡슐이고 색은 글자색(currentColor)을 따릅니다.
- **멈춤:** 로고와 같은 높이 비율(0.42 · 0.7 · 1 · 0.7 · 0.42)로 서 있습니다. 빈 화면의 조용한 표시(옅은 잉크 70%)가 이 상태입니다.
- **live:** 실제로 처리 중(받아쓰는 중·정리하는 중·분석 중·버튼 처리 중·버퍼링)일 때만 막대가 1.1초 주기로 오르내리고, 막대마다 110ms 씩 늦게 출발합니다.
- **levels:** 재생 중에는 미리 계산한 피크에서 재생 위치 앞뒤 값을 읽어 음량을 따라 섭니다(가운데 막대가 가장 크게 유지). 멈추면 로고 비율로 돌아갑니다.
- **크기:** xs 2×10 · sm 2.5×14 · md 3×18 · lg 4×28 · xl 6×44px(막대 폭 × 높이), 막대 사이 간격은 폭의 0.7배.

**The Live-Only Rule.** 캡슐 막대는 실제로 무언가를 처리하는 동안에만 움직입니다. 장식 루프로 돌리지 않고, 처리 중 표시에 다른 스피너를 쓰지 않습니다.

### Waveform & Player (시그니처)
전사문 탭 위의 재생 덱입니다. 흰 카드(12px, 1px 선) 안에 폭 전체 파형, 시간 눈금, 조작 한 줄이 들어갑니다.
- **파형:** 높이 72px(640px 미만 52px), 막대 3px · 간격 2px · 둥근 끝 3px, 높이 92%로 정규화. 들은 구간은 스튜디오 보라, 남은 구간은 파형 회색(--wave), 재생 헤드는 2px 누른 보라. 현재 문장 구간은 `--now-region` 을 4px 모서리로 칠하고 문장이 바뀌면 220ms 로 옮겨 갑니다. 마우스를 올리면 잉크색 1px 선과 시각 라벨이 뜹니다. 처음 그릴 때 왼쪽부터 한 번 차오릅니다(720ms).
- **시간 눈금:** 같은 간격의 눈금을 실제 시각 위치에 둡니다. 간격은 5·10·15·30초, 1·2·5·10·15·30·60분 중 네 칸 안팎이 되는 값. 12px 옅은 잉크, 640px 미만에서는 숨깁니다.
- **조작 줄:** 5초 뒤로(ghost) · 40px 원형 보라 재생 버튼(재생·일시정지 아이콘이 크기·투명도로 바뀜) · 5초 앞으로 · 재생 시각 13px tabular(640px 미만은 1/100초를 숨김) · 음량 캡슐 막대(640px 이상) · 오른쪽에 속도 선택(32px) · 따라가기 토글(켜지면 secondary).
- **대체:** 파형 정보가 없으면 40px 회색 면 막대(들은 부분 보라 25%, 헤드 2px 보라)로 보입니다. 키보드로는 ←/→ 1초, Shift 5초, Home/End 로 움직입니다.

### Transcript Segment (시그니처)
읽기 모드 문장 줄입니다. 평소에는 시각·화자·글만 보이고, 고칠 때만 칸이 열립니다.
- **구성:** 640px 이상은 4rem 시각 열 + 문장 열. 시각 칩(12px tabular, 옅은 잉크)을 누르면 그 문장부터 재생되고, 위에 화자 13px/500, 아래 문장 16px/28px.
- **현재 문장:** 줄 바탕이 `--now-row`(밝은 화면 형광펜 옅은 노랑, 어두운 화면 중립 면 한 단계)로 바뀌고 시각 칩만 보라 500 이 됩니다. 소리가 나는 동안에는 시각 칩의 재생 아이콘 자리에 캡슐 막대가 움직입니다.
- **조작:** 시간·화자 고치기와 더보기 메뉴는 hover·focus·펼침일 때만 나타납니다(보이지 않을 때는 visibility 로 숨겨 터치로 눌리지 않게). 글 칸은 hover 때 옅은 회색 면, 포커스 때 흰 면 + 보라 테두리 + 3px 링.
- **상태:** 저장 안 됨(주의 칩), 고침(중립 칩), 오류는 줄에 실패 색 1px 링 + 아래 12px 문구, 딥링크로 찾아온 문장은 노랑 링이 2.4초 동안 한 번 들어왔다 빠집니다.

### Save Bar
바뀐 것이 있을 때만 화면 아래에서 떠오르는 막대입니다(전사문 편집과 정리 편집이 같은 모양을 씁니다).
- **평소:** 목록 끝의 조용한 한 줄 — 성공 체크 + '모든 변경 저장됨 · v(버전)' 13px 흐린 잉크.
- **떠오름:** 아래 12px 에 붙는 sticky, 흰 면, 12px 모서리, 주의 색 40% 1px 테두리, pop 그림자, 최소 48px. 왼쪽에 주의 점 + '고친 내용 N곳이 아직 저장되지 않았어요', 오른쪽에 실행 취소·다시 실행·변경 취소(ghost)·저장(보라, Ctrl S 키캡).

### Interview Workspace
담당자가 녹음 → 전사문 → 정리 → 내보내기를 끝내는 화면의 구성 규칙입니다.
- **한 줄 헤더:** 뒤로(ghost 아이콘) · 제목 22px/600(한 줄 말줄임) · 상태 칩 하나(처리 중이면 캡슐 막대, 아니면 점) · 메타(인터뷰이 · 날짜 · 길이, 13px, 1280px 이상) · 오른쪽에 정보(ghost)와 다음 할 일(outline + 오른쪽 화살표). 다음 할 일 문구는 상태 칩과 짝입니다(녹음 보기 · 다시 받아쓰기 · 받아쓰기 · 정리하기 · 정리 다시 만들기 · 정리 검토하기 · 내보내기).
- **4탭:** 녹음 · 전사문 · 정리 · 내보내기, 아이콘 + 글. 예전 탭 주소는 새 자리로 열립니다(개요 → 정보 시트, 화상 답변 → 녹음 탭 아래, 질문하기 → 정리 탭 옆 패널, 비주얼 → 내보내기 탭 아래).
- **정보 시트:** 오른쪽 480px 옆 시트, 위 56px 제목 줄 + 닫기, 안쪽 20px.
- **헤더 높이:** 방향 계약은 56px 로 적었지만 지어진 헤더는 최소 48px(위아래 6px) 한 줄입니다. 이 문서는 지어진 쪽을 따릅니다.

### Live Recorder
녹음 탭의 '바로 녹음'. 녹음이 이어지는 동안 담당자가 보는 화면입니다(시안은 Higgsfield 로 만든 화면 콘셉트를 이 체계로 옮김).
- **자리:** 1024px 이상은 왼쪽 열(녹음 카드 위, 실시간 자막 카드 아래)과 오른쪽 22rem 질문 카드. 그보다 좁으면 녹음 → 질문 → 자막 순서로 쌓입니다. 녹음하는 동안 파일 올리기 칸은 이 화면으로 바뀝니다.
- **녹음 카드:** 12px 카드 안쪽 20px. 위에 상태 칩(녹음 대기 중립 · 녹음 중 보라 옅은 면 · 일시정지 주의 · 저장하는 중 캡슐 막대), 가운데에 Display 28px/600 tabular 시각과 xl 캡슐 막대(마이크 소리 크기를 따름, 일시정지면 40% 투명도로 멈춤), 그 아래 조작(대기: 보라 `녹음 시작` 44px · 녹음 중: outline `일시정지` + 보라 `녹음 마치기`). 1px 선 아래에 마이크 이름(대기 중이고 장치가 둘 이상이면 32px 선택 상자)과 흐린 `녹음 버리기`, 그리고 13px 도움말 한 줄.
- **질문 카드:** 제목 16px/600 + 개수, 13px 설명. 묶음(화상 답변 질문 · 정리의 다음 질문 · 직접 추가)이 둘 이상이면 12px 묶음 이름. 줄은 번호 + 14px 질문 + 오른쪽에 표시 시각 칩(12px tabular, 6px 모서리, 1px 링)과 xs outline `이 질문으로`. 지금 질문은 회색 면(8px 모서리)과 보라 번호. 맨 아래 outline `질문 추가`(누르면 입력 칸), 표시가 있으면 1px 선 아래 '표시한 질문 N개' 목록(최근 것 위, 빼기 버튼).
- **실시간 자막 카드:** 제목 + 오른쪽 12px 메타('미리보기 · 이 기기에서 처리' 등). 줄은 3.5rem 시각 열(12px tabular) + 16px/28px 문장, 듣는 중인 문장은 흐린 잉크. 최대 높이 384px 안에서 맨 아래를 보고 있을 때만 따라 내려갑니다. 서버 자막 켜기는 1px 테두리 상자 안의 스위치 + 14px/500 이름 + 12px 안내(어디로 보내지는지).
- **올리지 못한 녹음:** 주의 색 40% 1px 테두리 카드, 줄마다 이름 · 길이 · 크기 · 사유와 `올리기`(outline) · `내려받기` · `지우기`(ghost).
- **떠 있는 표시:** 그 인터뷰의 녹음 탭이 아닌 곳에서만 오른쪽 아래 16px 에 뜨는 12px 모서리 상자(pop 그림자): 캡슐 막대(소리 크기) · '바로 녹음 중' · 시각 · ghost `녹음 탭으로`. 녹음 탭 이름 옆에는 6px 보라 점, 머리 상태 칩은 '바로 녹음 중'.

### Empty State & Brand Imagery
- **빈 화면:** 12px 카드 안 가운데 정렬. 브랜드 사물 사진(176×112px, 12px 모서리, 회색 면 틀) 또는 사진이 없으면 옅은 캡슐 막대. 그 아래 무엇이 비었는지 14px/600 한 줄, 13px 설명, 다음 할 일 버튼 하나.
- **브랜드 사진:** `public/brand/covers` 의 8장(마이크·따옴표·헤드폰·원고·녹음기·의자·두 잔·연필). 연회색 스튜디오(#F5F5F5) 오른쪽 1/3 에 사물 하나, 보라(#7A3BFF) 한 점, 글자·로고·사람 없음. 웹용 WebP 720(md)·1600(lg)이며, 생성 모델과 프롬프트는 `public/brand/manifest.json` 에 남깁니다.
- **로고:** `public/brand/logo` 의 벡터(심볼, 워드마크, 어두운 화면용 워드마크). 원본 그대로 쓰고 다시 그리거나 색을 바꾸지 않습니다.

### Motion
- **곡선:** 들어오는 모든 움직임은 `cubic-bezier(0.22, 1, 0.36, 1)`(--ease-studio). 닫힐 때만 짝 곡선 `cubic-bezier(0.55, 0, 0.75, 0.2)`(--ease-studio-in).
- **시간:** 누름 120ms · 기본 전환 160ms · 페이드 220ms · 떠오름 320ms 네 가지가 뼈대입니다. 메뉴 180ms, 대화상자 240ms(닫힘 140ms), 시트 320ms(닫힘 200ms).
- **등장:** 탭 본문과 펼친 칸은 8px 아래에서 한 번 떠오르고(`.enter`), 목록은 45ms 씩 최대 6개까지 차례로(`.enter-stagger`). 떠 있는 것은 Radix `data-state` 에 맞춰 `.anim-scrim` · `.anim-pop` · `.anim-menu` · `.anim-sheet-*` 로 열고 닫습니다.
- **전환 속성:** 바꾸는 속성만 이름으로 씁니다(색, transform·opacity). 진행 막대는 너비가 아니라 `scaleX` 로 차오릅니다.

**The One Curve Rule.** 새 움직임도 --ease-studio 하나로 만들고, 닫힘에만 --ease-studio-in 을 씁니다. 튀는 스프링·바운스 곡선을 더하지 않습니다.

**The Reduced Motion Rule.** 운영체제의 움직임 줄이기 설정이 켜지면 `globals.css` 의 전역 규칙이 모든 애니메이션과 전환을 0.01ms 로 줄이고 반복을 1회로 멈춥니다. 새 애니메이션은 이 규칙을 벗어나는 방식(JS 타이머로 도는 루프 등)으로 만들지 않습니다.

## Do's and Don'ts

### Do:
- **Do** 색을 바꿀 때는 `src/app/globals.css` 의 `--palette-*` 만 고칩니다(`:root` 밝은 화면, `.dark` 어두운 화면).
- **Do** 스튜디오 보라(#7A3BFF)는 주요 행동·선택·재생 진행에만 쓰고, 채운 보라 버튼은 한 화면에 하나만 둡니다.
- **Do** 로고 보라(#6A38FD)는 로고와 핵심 발언 따옴표에만 씁니다.
- **Do** 글자 크기는 12 · 13 · 14 · 16 · 18 · 22 · 28px 일곱 단계(`text-xs` ~ `text-2xl`), 굵기는 400 · 500 · 600 만 씁니다.
- **Do** 모서리는 6px(칩) · 8px(버튼·입력·문장 줄) · 12px(카드·패널·대화상자)로, 완전한 원은 캡슐 막대·원형 재생 버튼·스위치·점에만 씁니다.
- **Do** 쉬는 면은 평면 + 1px 머리카락 선으로 두고, `shadow-pop` 은 메뉴·대화상자·시트·토스트·떠오른 저장 막대처럼 떠 있는 것에만 줍니다.
- **Do** 처리 중 표시는 캡슐 막대 `live` 로, 불러오는 자리는 Skeleton(`.shimmer`)으로 보입니다.
- **Do** 모든 움직임은 `cubic-bezier(0.22, 1, 0.36, 1)` 하나로 만들고, 움직임 줄이기 설정을 존중합니다.
- **Do** 화면 문구는 해요체로 쓰고, 용어는 PRODUCT.md 의 화면 표준 용어집을 따릅니다. 기술 단어는 설정·고급 설정에서만 씁니다.
- **Do** 데모·연결 필요 표시는 지우지 않고 데모 칩과 연결 상태로 정직하게 보입니다.
- **Do** 숫자(시각·개수·진행률)에는 `.tabular` 를 붙입니다.
- **Do** 새 브랜드 사진을 넣으면 `public/brand/manifest.json` 에 생성 모델과 프롬프트를 남깁니다.

### Don't:
- **Don't** 그라데이션(배경·글자·버튼·막 모두)을 쓰지 않습니다. 불러오는 자리도 한 색이 옅어졌다 돌아올 뿐입니다.
- **Don't** 글로우(번지는 발광 그림자)나 `backdrop-blur`·유리 효과를 쓰지 않습니다. 대화상자 뒤 막은 잉크 한 색의 반투명입니다.
- **Don't** 카드·목록 항목·알림의 한쪽 변에만 굵은 색 띠(`border-l-4` 류)를 붙이지 않습니다. 상태는 칩과 1px 전체 테두리로 보입니다.
- **Don't** 제목 위에 작은 라벨(eyebrow, 대문자·자간 넓힌 머리말)을 달지 않습니다.
- **Don't** 이모지를 화면 문구나 아이콘 대신 쓰지 않습니다. 아이콘은 lucide 선 아이콘(선 굵기 1.75)입니다.
- **Don't** `animate-pulse` · `animate-spin` · `animate-bounce` 를 쓰지 않습니다.
- **Don't** `transition-all` 을 쓰지 않습니다. 바꾸는 속성만 이름으로 적습니다.
- **Don't** `text-[13px]` 같은 임의 px 글자 크기나 700 이상의 굵기를 쓰지 않습니다.
- **Don't** 컴포넌트 안에 hex 색을 직접 쓰지 않습니다(PNG 로 저장되는 핵심 발언 카드만 예외).
- **Don't** 캡슐 막대를 실제 처리와 상관없는 장식 루프로 돌리지 않습니다.
- **Don't** 버튼이나 카드를 알약 모양(완전한 원 모서리)으로 만들지 않습니다.
