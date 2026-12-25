/** 앱 안 사용 안내(도움말 대화상자). 작업 순서대로, 화면의 말(용어집)로 적는다. */

export interface TutorialStep {
  id: string;
  title: string;
  body: string;
}

export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    id: "login",
    title: "로그인",
    body: "접근 비밀번호가 켜져 있으면 로그인 화면에서 입력해요. 비밀번호가 없으면 바로 홈으로 들어가요.",
  },
  {
    id: "home",
    title: "홈에서 확인할 일 보기",
    body: "홈 맨 위에 새 사전 신청, 검토할 정리, 받아쓰기 실패가 모여요. 누르면 그 화면으로 바로 가요.",
  },
  {
    id: "new-interview",
    title: "새 인터뷰 만들기",
    body: "새 인터뷰에 이름만 적으면 만들어져요. 인터뷰이·진행자·날짜·메모는 나중에 인터뷰 머리의 '정보'에서 적어요.",
  },
  {
    id: "upload",
    title: "녹음 올리고 받아쓰기",
    body: "녹음 탭에 녹음이나 영상을 끌어 놓고 받아쓰기를 시작해요. 받아쓰는 동안 진행률이 보이고, 실패하면 원인과 다시 시도 버튼이 보여요.",
  },
  {
    id: "edit",
    title: "전사문 고치기",
    body: "전사문 탭에서 문장을 누르면 그 시간부터 들려요. 문장·시간·화자를 고치고 저장하면 버전 기록이 남아요.",
  },
  {
    id: "drafts",
    title: "정리 검토",
    body: "정리 탭에서 요약·핵심 발언·다음 질문을 만들어요. 내용을 확인하고 섹션마다 검토 완료를 눌러요.",
  },
  {
    id: "qa",
    title: "질문하기",
    body: "정리 탭 옆의 질문하기에서 전사문에 물어봐요. 답의 근거를 누르면 그 문장과 시간으로 가요.",
  },
  {
    id: "archive",
    title: "내보내기",
    body: "내보내기 탭에서 전사문·정리 보고서·자막을 버튼 하나로 받아요. 만든 파일은 내보낸 파일에 남아 다시 받을 수 있어요. 문장 시간이 없으면 자막은 만들지 않아요.",
  },
  {
    id: "pre-interview",
    title: "사전 신청과 신청함",
    body: "공개 신청 주소(/interview)는 로그인 없이 주제와 연락처를 받아요. 들어온 신청은 신청함에서 확인해요. 녹화는 화상 답변에서 다시 동의한 뒤에만 시작해요.",
  },
  {
    id: "virtual-interview",
    title: "화상 답변",
    body: "녹음 탭 아래 화상 답변에서 질문과 제한 시간을 저장하고 초대 링크를 보내요. 인터뷰이는 로그인 없이 동의한 뒤 카메라로 답하고, 녹화는 받아쓰기로 이어져요.",
  },
];

/** 지금 화면에서 안내가 먼저 짚어 줄 한 줄 */
export function tutorialContext(pathname: string, tab: string | null): string | null {
  if (pathname.startsWith("/login")) return "로그인 화면이에요. 접근 비밀번호를 입력해 주세요.";
  if (pathname.startsWith("/interview") || pathname === "/pre") return "사전 신청 화면이에요. 주제와 연락처를 남기고 개인정보·녹화 안내에 동의해요.";
  if (pathname.startsWith("/legal")) return "인터뷰이에게 보여 주는 약관·개인정보·음성 동의 안내예요.";
  if (pathname.startsWith("/i/")) return "화상 답변 화면이에요. 이름을 적고 동의한 뒤 카메라를 확인하고 질문에 답해요.";
  if (pathname.startsWith("/guide")) return "운영 안내예요. 쓰는 순서와 연결 필요의 뜻을 볼 수 있어요.";
  if (pathname.startsWith("/intake")) return "신청함이에요. 들어온 사전 신청을 읽고 확인 완료로 표시해요.";
  if (pathname === "/") return "홈이에요. 맨 위 확인할 일부터 보면 돼요.";
  if (pathname === "/projects") return "인터뷰 목록이에요. 새 인터뷰를 만들거나 이어서 작업할 인터뷰를 열어요.";
  if (pathname.startsWith("/settings")) return "설정이에요. 받아쓰기·AI·비주얼 연결 상태와 연결 방법을 볼 수 있어요.";
  if (!pathname.startsWith("/projects/")) return null;
  switch (tab) {
    case "editor":
      return "전사문 탭이에요. 문장을 누르면 그 시간부터 들리고, 고친 뒤 저장해요.";
    case "drafts":
      return "정리 탭이에요. 요약·핵심 발언·다음 질문을 확인하고 검토 완료를 눌러요.";
    case "qa":
      return "질문하기예요. 답의 근거를 누르면 그 문장으로 가요.";
    case "archive":
      return "내보내기 탭이에요. 자주 쓰는 형식을 버튼 하나로 받고, 만든 파일은 내보낸 파일에 남아요.";
    case "visuals":
      return "비주얼은 선택 기능이에요. 연결 전에는 만들지 않아요.";
    case "interview":
      return "화상 답변이에요. 질문을 저장하고 초대 링크를 보내요. 답변 녹화는 녹음 목록에 모여요.";
    case "overview":
      return "인터뷰 정보예요. 이름·인터뷰이·진행자·날짜·메모와 커버를 고쳐요.";
    default:
      return "녹음 탭이에요. 녹음을 올리고 받아쓰기 상태를 확인해요.";
  }
}
