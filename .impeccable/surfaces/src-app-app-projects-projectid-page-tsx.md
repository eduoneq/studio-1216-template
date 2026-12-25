---
version: 1
slug: "src-app-app-projects-projectid-page-tsx"
primary_target: "src/app/(app)/projects/[projectId]/page.tsx"
related_targets: ["src/components/project/workspace.tsx","src/components/editor/editor-workbench.tsx"]
---

# 인터뷰 작업공간 (src/app/(app)/projects/[projectId])

- 모드: Operate. 담당자가 녹음 → 전사문 → 정리 → 내보내기를 끝낸다.
- 과제·정보: 녹음 파일과 받아쓰기 상태, 문장(시간·화자·글), 정리 3섹션과 근거, 내보내기 프리셋.
- 중요한 상태: 받아쓰는 중(진행률), 실패(원인 한 줄 + 다시 시도), 데모, 연결 필요, 저장 안 됨, 검토 완료.
- 빈도: 하루 여러 번, 한 번에 30분~2시간. 데스크톱 1440 기준, 모바일 390은 확인·검토.
- 손대지 않는 것: 기능·데이터·API, 데모/연결 필요의 정직한 표시, 딥링크(?tab=&media=&seg=&t=) 호환.

## Direction contract

THESIS: 작업공간은 '듣고 고치는 원고'다. 파형과 문장이 화면의 주인이고, 기능 번호대로 늘어선 탭 8개·진행 단계 카드·커버 이미지 머리 영역 같은 SaaS 대시보드 배치를 거부한다.

OWN-WORLD: 흰 종이 바탕(#FFFFFF)과 슬레이트 잉크 글자(#0F172A), 회색 면(#F5F5F5)과 머리카락 선(#E2E8F0). 보라 #7A3BFF는 들은 구간 파형·재생 헤드·지금 소리 나는 문장의 시각 칩·주요 버튼 1개에만. 지금 재생 중인 문장의 면은 브랜드 '재생 중 문장 강조'(#FDE68A 계열, 어두운 화면은 중립 면 한 단계). 로고의 캡슐 막대가 파형·처리 중 표시·음량 표시를 그리고, 로고의 따옴표가 핵심 발언을 연다. radius 6·8·12, 그림자 없는 평면, Pretendard 400/500/600.

STORY: 담당자는 첫 화면에서 지금 이 인터뷰가 어디까지 왔는지(상태 칩 하나)와 다음에 누를 버튼 하나를 본다. 문장을 누르면 그 시간부터 들리고, 고친 곳은 아래 막대가 세어 준다. 정리의 모든 문장은 원문으로 돌아간다.

FIRST VIEWPORT: 위에서 48px 한 줄 헤더(뒤로·제목·상태 칩·정보·주요 버튼 1개), 그 아래 밑줄형 탭 4개(녹음·전사문·정리·내보내기), 본문은 120px 안에서 시작. 전사문 탭은 폭 전체 파형(높이 72, 휴대폰 52, 캡슐 막대 3px/간격 2px)과 재생 조작 한 줄이 상단에 붙고, 아래로 읽기 모드 문장(시간·화자 작은 글씨 + 본문 16px)이 이어진다. 저장 막대는 바뀐 것이 있을 때만 화면 아래에 올라온다.

FORM: 작업 순서 4탭 원고 편집기. seed: none (pinned) — "탭을 작업 순서대로 4개(녹음 → 전사문 → 정리 → 내보내기)로 묶고", "지금의 보라색 브랜드와 Pretendard를 그대로 쓰고 새 디자인 시스템은 만들지 않아요", 그리고 첫 화면 경험은 사용자가 렌더된 전사문 화면(캡슐 막대 파형·읽기 모드·한 줄 헤더·4탭)을 보고 "이대로 전체 진행"으로 승인(D6).

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
