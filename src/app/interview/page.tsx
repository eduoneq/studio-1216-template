import type { Metadata } from "next";
import { PublicFrame } from "@/components/legal/public-frame";
import { PreInterviewForm } from "@/components/interview/pre-interview-form";

export const metadata: Metadata = {
  title: "출연 신청",
  description: "스튜디오1216 인터뷰에 출연하고 싶은 분이 하고 싶은 이야기와 연락처를 남기는 신청이에요. 녹화는 출연이 확정된 뒤 촬영 당일 다시 동의한 뒤에 시작해요.",
  robots: { index: true, follow: false },
};

export default function InterviewEntryPage() {
  return (
    <PublicFrame current="apply">
      <div className="grid gap-10">
        <div className="grid gap-3">
          <h1 className="text-2xl font-semibold">인터뷰 출연 신청</h1>
          <p className="text-md text-muted-foreground">
            하고 싶은 이야기와 연락처를 남겨 주시면, 스튜디오1216이 읽어 보고 출연을 안내해 드려요. 녹화는 출연이 확정된 뒤 촬영 당일 다시 동의한 뒤에 시작해요.
          </p>
        </div>
        <PreInterviewForm />
      </div>
    </PublicFrame>
  );
}
