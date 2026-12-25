import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/layout/logo";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="px-4 py-5 sm:px-8">
        <Logo height={20} />
      </header>
      <main className="flex flex-1 flex-col items-center justify-center gap-5 px-4 pb-24 text-center">
        <h1 className="text-xl font-semibold">페이지를 찾을 수 없어요</h1>
        <Button asChild>
          <Link href="/">홈으로 가기</Link>
        </Button>
      </main>
    </div>
  );
}
