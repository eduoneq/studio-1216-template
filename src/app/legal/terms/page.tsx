import type { Metadata } from "next";
import { LegalArticle, LegalSection, PublicFrame } from "@/components/legal/public-frame";

export const metadata: Metadata = { title: "이용약관" };

export default function TermsPage() {
  return (
    <PublicFrame width="read">
      <LegalArticle title="이용약관" meta="스튜디오1216 인터뷰 준비·정리 서비스에 적용해요 · 2026년 11월 23일 기준">
        <LegalSection title="서비스">
          <p>
            스튜디오1216은 인터뷰 사전 질문 정리, 녹음·영상 보관, 받아쓰기, 요약, 자막 파일 만들기를 제공해요. 결제, 인스타그램 자동 발송, 정산, 주민등록번호·신분증·통장 사본 수집은 이 서비스에 없어요.
          </p>
        </LegalSection>
        <LegalSection title="이용">
          <p>사전 신청은 본인 또는 인터뷰에 참여할 사람의 내용으로 써 주세요. 타인의 연락처를 허락 없이 남기지 않아요. 관리 화면은 접근 비밀번호가 있는 담당자만 써요.</p>
        </LegalSection>
        <LegalSection title="연결 필요">
          <p>
            AI 요약, 음성 인식, 이미지 생성은 연결된 서비스로만 실행해요. 연결되지 않은 기능은 화면에 연결 필요로 표시하고 실행하지 않아요. 예시 문장으로 결과를 대신 채우지 않아요.
          </p>
        </LegalSection>
        <LegalSection title="책임">
          <p>받아쓰기와 정리는 담당자가 확인한 뒤에 써요. 자동으로 만든 결과는 출발점이고, 사실 확인은 스튜디오와 인터뷰이가 해요.</p>
        </LegalSection>
      </LegalArticle>
    </PublicFrame>
  );
}
