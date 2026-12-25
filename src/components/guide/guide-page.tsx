import Link from "next/link";
import { ArrowRight, CircleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/common/page-header";
import { LEGAL_PATHS, PRE_INTERVIEW_PATH } from "@/lib/public-paths";

/** 쓰는 순서 — 화면의 말(용어집)과 같은 이름으로 적는다 */
const FLOW: Array<[string, string]> = [
  ["사전 신청", "인터뷰이가 공개 신청 주소에 주제와 연락처를 남기고 개인정보·녹화 안내에 동의해요. 주민등록번호와 결제는 받지 않아요."],
  ["새 인터뷰", "이름만 적으면 바로 만들어져요. 인터뷰이·진행자·날짜·메모는 나중에 인터뷰 머리의 '정보'에서 적어요."],
  ["녹음", "녹음 탭에 녹음이나 영상을 올리고 받아쓰기를 시작해요. 받아쓰는 동안 진행률이 보이고, 실패하면 원인과 다시 시도 버튼이 남아요."],
  ["전사문", "문장을 누르면 그 시간부터 들려요. 문장·시간·화자를 고치고 저장하면 버전 기록이 남아요. 자막은 시간이 있는 문장만 내보내요."],
  ["정리", "요약·핵심 발언·다음 질문을 만들고 섹션마다 검토 완료를 눌러요. AI 연결 전에는 핵심 발언이 연결 필요로 멈추고, 지어낸 발언을 채우지 않아요."],
  ["질문하기", "정리 탭 옆 패널에서 전사문에 물어봐요. 답의 근거를 누르면 그 문장과 시간으로 가요."],
  ["내보내기", "전사문 TXT, 정리 보고서 DOCX, 자막 SRT를 버튼 하나로 받아요. 나머지는 '다른 형식'에 있고, 만든 파일은 내보낸 파일에 남아요."],
  ["화상 답변", "질문을 저장하고 초대 링크를 보내요. 인터뷰이는 동의한 뒤에만 카메라가 켜져요. 질문 음성과 꼬리질문은 연결 전에는 연결 필요로 표시돼요."],
];

export function GuidePage() {
  return (
    <div className="grid gap-8">
      <PageHeader
        title="운영 안내"
        description="쓰는 순서와 연결 필요의 뜻이에요"
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/settings#connect">
              연결 방법 보기 <ArrowRight />
            </Link>
          </Button>
        }
      />

      <section aria-labelledby="guide-flow" className="grid gap-3">
        <h2 id="guide-flow" className="text-lg font-semibold">
          쓰는 순서
        </h2>
        <ol className="divide-y rounded-xl border bg-card">
          {FLOW.map(([title, body], index) => (
            <li key={title} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-2 px-4 py-3.5 md:grid-cols-[1.5rem_120px_minmax(0,1fr)] md:gap-4 md:px-5">
              <span className="tabular font-semibold text-subtle-foreground" aria-hidden>
                {index + 1}
              </span>
              <p className="font-medium">{title}</p>
              <p className="col-start-2 max-w-[72ch] text-sm text-muted-foreground md:col-start-auto">{body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="guide-address" className="grid gap-3 border-t pt-8">
        <h2 id="guide-address" className="text-lg font-semibold">
          공개 신청 주소
        </h2>
        <p className="max-w-[72ch] text-sm text-muted-foreground">studio1216.kr 의 사전 신청 버튼은 이 주소로 연결해요. 로그인 없이 열려요.</p>
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
          <Link href={PRE_INTERVIEW_PATH} className="inline-flex min-h-9 items-center font-medium text-primary underline-offset-4 hover:underline">
            {PRE_INTERVIEW_PATH}
          </Link>
          <span className="text-muted-foreground">같은 화면으로 가는 짧은 주소 /pre</span>
        </p>
        <p className="max-w-[72ch] text-sm">
          들어온 신청은{" "}
          <Link href="/intake" className="font-medium text-primary underline-offset-4 hover:underline">
            신청함
          </Link>
          에서 확인해요. 화상 답변 초대 링크(/i/…)는 각 인터뷰의 녹음 탭에서 따로 만들고, 사전 신청 주소와 달라요.
        </p>
      </section>

      <section aria-labelledby="guide-states" className="grid gap-3 border-t pt-8">
        <h2 id="guide-states" className="text-lg font-semibold">
          연결 필요
        </h2>
        <dl className="grid gap-2.5 text-sm">
          <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-baseline gap-2">
            <dt>
              <Badge variant="warning">
                <CircleAlert /> 연결 필요
              </Badge>
            </dt>
            <dd className="max-w-[72ch]">키나 서버 설정이 없어 그 기능을 실행하지 않은 상태예요. 빈 결과를 완성된 것처럼 보여 주지 않아요.</dd>
          </div>
        </dl>
        <p className="max-w-[72ch] text-sm text-muted-foreground">
          연결 상태와 키를 넣는 방법은{" "}
          <Link href="/settings#connect" className="font-medium text-primary underline-offset-4 hover:underline">
            설정
          </Link>
          에 모았어요. 인스타그램 자동 업로드, 결제, 크롤링은 이 앱에서 하지 않아요.
        </p>
      </section>

      <section aria-labelledby="guide-legal" className="grid gap-3 border-t pt-8">
        <h2 id="guide-legal" className="text-lg font-semibold">
          인터뷰이에게 보여 주는 안내
        </h2>
        <ul className="flex flex-wrap gap-x-5 text-sm">
          <li>
            <Link className="inline-flex min-h-9 items-center font-medium text-primary underline-offset-4 hover:underline" href={LEGAL_PATHS.terms}>
              이용약관
            </Link>
          </li>
          <li>
            <Link className="inline-flex min-h-9 items-center font-medium text-primary underline-offset-4 hover:underline" href={LEGAL_PATHS.privacy}>
              개인정보 처리 안내
            </Link>
          </li>
          <li>
            <Link className="inline-flex min-h-9 items-center font-medium text-primary underline-offset-4 hover:underline" href={LEGAL_PATHS.voice}>
              음성·영상 동의
            </Link>
          </li>
        </ul>
      </section>
    </div>
  );
}
