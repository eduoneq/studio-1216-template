import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * 작업 화면의 '연결 필요' 한 줄 — 무엇이 연결 전인지와 [설정 보기] 링크만 보인다.
 * 환경 변수 이름과 연결 순서는 설정 화면(/settings#connect)에만 둔다.
 * 완료된 것처럼 보이지 않고, 키 값을 입력받지도 않는다.
 *
 * `unlocks`·`variables`·`compact`·`hideBadge` 는 예전 호출과 맞추려고 받기만 한다(화면에 쓰지 않음).
 */
export function ConnectionGuide({
  title,
  mode = "missing",
  className,
}: {
  title: string;
  unlocks?: string;
  variables?: string[];
  compact?: boolean;
  /** missing: 키가 없어 멈춤. demo: 예시만 동작 중이며 실제 연결은 아직. */
  mode?: "missing" | "demo";
  hideBadge?: boolean;
  className?: string;
}) {
  const missing = mode === "missing";
  return (
    <p role="note" className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-foreground", className)} data-testid="connection-needed">
      <Badge variant={missing ? "warning" : "demo"} dot>
        {missing ? "연결 필요" : "데모"}
      </Badge>
      <span>{title}</span>
      <Link href="/settings#connect" className="font-medium text-primary underline-offset-4 hover:underline">
        설정 보기
      </Link>
    </p>
  );
}
