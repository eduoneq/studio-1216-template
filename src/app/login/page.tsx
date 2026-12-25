import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { LoginForm } from "@/components/auth/login-form";
import { Logo } from "@/components/layout/logo";
import { HelpButton } from "@/components/help/help-dialog";
import { LEGAL_PATHS, PRE_INTERVIEW_PATH } from "@/lib/public-paths";

export const metadata: Metadata = { title: "로그인" };

/** 로고 + 비밀번호 칸 + 버튼 한 화면. 넓은 화면에서만 오른쪽에 브랜드 사진 한 장 */
export default function LoginPage() {
  return (
    <div className="flex min-h-dvh bg-background">
      <div className="flex min-w-0 flex-1 flex-col px-4 py-5 sm:px-8">
        <div className="flex items-center justify-between">
          <Logo height={20} />
          <HelpButton />
        </div>
        <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          <h1 className="text-xl font-semibold">로그인</h1>
          <p className="mt-1 text-base text-muted-foreground">스튜디오1216 담당자 화면이에요</p>
          <div className="mt-8">
            <Suspense>
              <LoginForm />
            </Suspense>
          </div>
        </main>
        <nav className="flex flex-wrap justify-center gap-x-5 text-xs text-muted-foreground" aria-label="안내">
          <Link href={PRE_INTERVIEW_PATH} className="inline-flex min-h-9 items-center hover:text-foreground">
            사전 신청
          </Link>
          <Link href={LEGAL_PATHS.terms} className="inline-flex min-h-9 items-center hover:text-foreground">
            이용약관
          </Link>
          <Link href={LEGAL_PATHS.privacy} className="inline-flex min-h-9 items-center hover:text-foreground">
            개인정보 처리 안내
          </Link>
          <Link href={LEGAL_PATHS.voice} className="inline-flex min-h-9 items-center hover:text-foreground">
            음성·영상 동의
          </Link>
        </nav>
      </div>
      <div className="hidden w-[44%] max-w-[44rem] shrink-0 p-3 lg:block">
        <div className="relative h-full overflow-hidden rounded-xl bg-muted">
          <Image src="/brand/login-portrait.webp" alt="" fill sizes="44vw" priority className="object-cover object-bottom" />
        </div>
      </div>
    </div>
  );
}
