import type { Metadata } from "next";
import Link from "next/link";
import { LegalArticle, LegalSection, PublicFrame } from "@/components/legal/public-frame";
import { LEGAL_PATHS, PRE_INTERVIEW_PATH } from "@/lib/public-paths";

export const metadata: Metadata = { title: "음성·영상 동의" };

const LINK = "font-medium text-primary underline underline-offset-4 decoration-primary/30 hover:decoration-primary";

export default function VoiceConsentPage() {
  return (
    <PublicFrame width="read">
      <LegalArticle title="음성·영상 녹화 동의 안내" meta="스튜디오1216 · 2026년 11월 23일 기준">
        <p>
          스튜디오1216 인터뷰는 인터뷰이의 목소리와 얼굴이 녹화될 수 있어요. 녹화본은 받아쓰기, 요약, 자막, 편집 참고에 써요. 담당자 계정으로 로그인한 사람만 인터뷰 안에서 재생할 수 있어요.
        </p>
        <LegalSection title="동의가 필요한 시점">
          <ul>
            <li>
              <Link href={PRE_INTERVIEW_PATH} className={LINK}>
                사전 신청
              </Link>
              은 주제와 연락처만 받아요. 이 단계의 동의는 이후 녹화가 있을 수 있음을 확인하는 안내예요. 카메라는 켜지지 않아요.
            </li>
            <li>화상 답변 초대 링크에서는 이름과 녹화·받아쓰기·요약 동의를 다시 받은 뒤에만 카메라와 마이크를 켜요. 동의하지 않으면 참여할 수 없어요.</li>
          </ul>
        </LegalSection>
        <LegalSection title="거부와 중단">
          <p>
            녹화 중에는 브라우저를 닫아 중단할 수 있어요. 이미 보낸 녹화의 삭제는 스튜디오 담당자에게 요청해 주세요. 개인정보 항목은{" "}
            <Link href={LEGAL_PATHS.privacy} className={LINK}>
              개인정보 처리 안내
            </Link>
            에서 확인할 수 있어요.
          </p>
        </LegalSection>
        <p className="text-sm text-muted-foreground">연결하지 않은 AI 음성·요약은 실행하지 않고, 화면에 연결 필요로 표시해요.</p>
      </LegalArticle>
    </PublicFrame>
  );
}
