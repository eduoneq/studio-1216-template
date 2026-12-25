"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { ClipboardList, Home, LogOut, Menu as MenuIcon, Mic2, Moon, Settings2, Sun, X } from "lucide-react";
import { Logo } from "./logo";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogTitle, DialogTrigger, SheetContent } from "@/components/ui/dialog";
import { Tooltip } from "@/components/ui/menu";
import { useSystemStatus } from "@/lib/client/queries";
import { useIsClient, useMediaQuery } from "@/lib/client/hooks";
import { api } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { CreateProjectButton } from "@/components/projects/create-project-dialog";
import { HelpButton } from "@/components/help/help-dialog";
import { LiveHost } from "@/components/live/live-pill";

const NAV = [
  { href: "/", label: "홈", icon: Home, match: (p: string) => p === "/" },
  { href: "/projects", label: "인터뷰", icon: Mic2, match: (p: string) => p.startsWith("/projects") },
  { href: "/intake", label: "신청함", icon: ClipboardList, match: (p: string) => p.startsWith("/intake") },
];
const NAV_SETTINGS = { href: "/settings", label: "설정", icon: Settings2, match: (p: string) => p.startsWith("/settings") || p.startsWith("/guide") };

type NavItem = (typeof NAV)[number];

/** 현재 경로를 읽는 부분은 Suspense 안에서 — 정적 셸에는 활성 표시 없는 링크가 들어간다 */
function NavLinks({ items, onNavigate, label }: { items: NavItem[]; onNavigate?: () => void; label: string }) {
  return (
    <React.Suspense fallback={<NavLinksView items={items} pathname={null} onNavigate={onNavigate} label={label} />}>
      <NavLinksActive items={items} onNavigate={onNavigate} label={label} />
    </React.Suspense>
  );
}

function NavLinksActive(props: { items: NavItem[]; onNavigate?: () => void; label: string }) {
  const pathname = usePathname();
  return <NavLinksView {...props} pathname={pathname} />;
}

function NavLinksView({ items, pathname, onNavigate, label }: { items: NavItem[]; pathname: string | null; onNavigate?: () => void; label: string }) {
  return (
    <nav className="grid gap-0.5" aria-label={label}>
      {items.map(({ href, label: text, icon: Icon, match }) => {
        const active = pathname !== null && match(pathname);
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-base transition-colors",
              active ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
            )}
          >
            <Icon className={cn("size-4 shrink-0 stroke-[1.75]", active && "text-primary")} aria-hidden />
            {text}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * 연결 상태 한 줄 — 데모로 동작하거나 연결이 필요한 기능 수만 알린다. 자세한 건 설정에서.
 */
function ConnectionLine() {
  const { data } = useSystemStatus();
  if (!data) return <div className="h-9" />;
  const stt = data.stt.providers.find((p) => p.id === data.stt.defaultProvider);
  const items = [
    { demo: stt?.demo ?? false, ok: stt?.configured ?? false },
    { demo: data.llm.provider.demo, ok: data.llm.provider.configured },
  ];
  const demo = items.filter((i) => i.demo).length;
  const missing = items.filter((i) => !i.demo && !i.ok).length;
  const tone = missing ? "bg-warning" : demo ? "bg-demo" : "bg-success";
  const text = missing ? `연결 필요 ${missing}` : demo ? `데모 ${demo}` : "모두 연결됨";
  return (
    <Link
      href="/settings"
      className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
      data-testid="connection-line"
    >
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", tone)} />
      <span className="flex-1">연결 상태</span>
      <span className="tabular text-xs">{text}</span>
    </Link>
  );
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useIsClient();
  const dark = mounted && resolvedTheme === "dark";
  return (
    <Tooltip content={dark ? "밝은 화면" : "어두운 화면"}>
      <Button variant="ghost" size="icon-sm" onClick={() => setTheme(dark ? "light" : "dark")} aria-label={dark ? "밝은 화면으로 전환" : "어두운 화면으로 전환"}>
        {dark ? <Sun /> : <Moon />}
      </Button>
    </Tooltip>
  );
}

function LogoutButton() {
  const { data } = useSystemStatus();
  const router = useRouter();
  if (!data?.auth.enabled) return null;
  return (
    <Tooltip content="로그아웃">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="로그아웃"
        onClick={async () => {
          await api("/api/auth/logout", { method: "POST" });
          router.replace("/login");
        }}
      >
        <LogOut />
      </Button>
    </Tooltip>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  // 화면이 넓어지면(데스크톱 사이드바) 모바일 메뉴를 닫아 화면이 잠기지 않게 한다
  const isDesktop = useMediaQuery("(min-width: 1024px)");

  return (
    <div className="flex min-h-dvh">
      {/* 데스크톱 사이드바 */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col overflow-y-auto border-r border-sidebar-border bg-sidebar px-3 pb-3 lg:flex">
        <Link href="/" className="flex h-14 shrink-0 items-center px-2.5" aria-label="STUDIO 1216 홈">
          <Logo height={18} />
        </Link>
        <CreateProjectButton className="mt-2 w-full justify-start" variant="outline" />
        <div className="mt-4">
          <NavLinks items={NAV} label="주 메뉴" />
        </div>
        <div className="mt-auto grid gap-0.5 border-t pt-3">
          <NavLinks items={[NAV_SETTINGS]} label="설정 메뉴" />
          <ConnectionLine />
          <div className="mt-1 flex items-center gap-0.5 px-1">
            <HelpButton />
            <ThemeToggle />
            <LogoutButton />
          </div>
        </div>
      </aside>

      {/* 모바일 상단바 + 메뉴 시트 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background px-4 lg:hidden">
          <Link href="/" aria-label="STUDIO 1216 홈" className="flex items-center">
            <Logo height={16} />
          </Link>
          <div className="flex items-center gap-0.5">
            <HelpButton />
            <ThemeToggle />
            {/* Radix Dialog(시트): 초점 이동·가두기, Esc 닫기, 닫으면 '메뉴 열기'로 초점 복귀 */}
            <Dialog open={mobileOpen && !isDesktop} onOpenChange={setMobileOpen}>
              <DialogTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="메뉴 열기">
                  <MenuIcon />
                </Button>
              </DialogTrigger>
              <SheetContent className="gap-3 lg:hidden" overlayClassName="lg:hidden" aria-describedby={undefined} data-testid="mobile-menu">
                <DialogTitle className="sr-only">메뉴</DialogTitle>
                <div className="flex h-10 items-center justify-between">
                  <Logo height={16} />
                  <DialogClose asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="메뉴 닫기">
                      <X />
                    </Button>
                  </DialogClose>
                </div>
                <CreateProjectButton className="w-full justify-start" variant="outline" />
                <NavLinks items={NAV} label="주 메뉴" onNavigate={() => setMobileOpen(false)} />
                <div className="mt-auto grid gap-0.5 border-t pt-3">
                  <NavLinks items={[NAV_SETTINGS]} label="설정 메뉴" onNavigate={() => setMobileOpen(false)} />
                  <ConnectionLine />
                  <div className="flex justify-end">
                    <LogoutButton />
                  </div>
                </div>
              </SheetContent>
            </Dialog>
          </div>
        </header>
        <main id="main" className="min-w-0 flex-1 px-4 pb-16 pt-5 sm:px-6 lg:px-8 lg:pt-6">
          <div className="mx-auto w-full max-w-[1360px]">{children}</div>
        </main>
        {/* 바로 녹음이 이어지는 동안 다른 화면에서도 보이는 작은 표시 */}
        <LiveHost />
      </div>
    </div>
  );
}
