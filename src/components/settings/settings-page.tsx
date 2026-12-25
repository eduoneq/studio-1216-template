"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/controls";
import { PageHeader } from "@/components/common/page-header";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import { SetupCallout } from "@/components/common/setup-callout";
import { MailSettingsGroup } from "@/components/mail/mail-settings";
import { GoogleAccountGroup } from "@/components/settings/google-account";
import { GuestSettingsSections } from "@/components/guest/settings-sections";
import { useSystemStatus } from "@/lib/client/queries";
import { useIsClient } from "@/lib/client/hooks";
import { errorMessage } from "@/lib/client/api";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ProviderStatus, SystemStatusDTO } from "@/lib/types";

/** 서버 환경 변수 — 이름만 안내한다. 값은 서버에만 둔다 */
const ENV_VARS: Array<{ name: string; use: string; when: string }> = [
  { name: "STUDIO_PASSWORD", use: "담당자 로그인", when: "배포 환경에서는 켜 둬요. 비우면 로그인 없이 열려요." },
  { name: "DATABASE_URL", use: "데이터베이스(Postgres)", when: "Vercel 에서는 꼭 필요해요. 없으면 데이터가 남지 않아요." },
  { name: "BLOB_READ_WRITE_TOKEN", use: "큰 녹음 올리기", when: "4.5MB 를 넘는 녹음·영상을 올릴 때 필요해요. 없으면 큰 파일 올리기가 연결 필요로 남아요." },
  { name: "CRON_SECRET", use: "예약 작업 인증", when: "받아쓰기·정리 작업을 주기적으로 이어 갈 때 써요." },
  { name: "STT_BASE_URL · STT_API_KEY", use: "서버 받아쓰기", when: "없으면 담당자 브라우저의 Whisper 로 받아써요(이용료 없음)." },
  { name: "LLM_PROVIDER", use: "AI 방식", when: "운영에서는 anthropic(Claude)으로 둬요. 자체 모델을 쓸 때만 openai-compatible 이에요." },
  { name: "ANTHROPIC_API_KEY", use: "정리 · 질문하기 · 꼬리질문 · 사전 리서치(웹 검색)", when: "없으면 정리·질문하기·사전 리서치·원고가 연결 필요로 멈춰요. 데모 결과로 대신하지 않아요." },
  { name: "LLM_BASE_URL · LLM_MODEL", use: "OpenAI 호환 LLM", when: "Claude 대신 자체 모델을 쓸 때 함께 넣어요." },
  { name: "TTS_API_KEY", use: "화상 답변 질문 음성", when: "없으면 브라우저 음성으로 읽고 연결 필요가 붙어요." },
  { name: "GOOGLE_CLIENT_ID · GOOGLE_CLIENT_SECRET", use: "구글 계정 연결(구글 문서·Gmail)", when: "없으면 구글 계정 묶음에 '개발자 설정 필요'가 보이고 연결 버튼이 생기지 않아요." },
  { name: "GOOGLE_REDIRECT_URI · GOOGLE_GMAIL_SCOPE · GOOGLE_TOKEN_KEY", use: "구글 연결 세부 설정(선택)", when: "비우면 지금 주소의 콜백, Gmail 임시보관함+보내기, STUDIO_SESSION_SECRET 암호화를 써요. send 로 두면 바로 보내기만 써요." },
  { name: "HIGGSFIELD_API_KEY_ID · HIGGSFIELD_API_KEY_SECRET", use: "비주얼(커버·카드 이미지)", when: "없으면 비주얼을 만들지 않아요. 브랜드 이미지는 그대로 보여요." },
  { name: "SMTP_HOST · SMTP_PORT · SMTP_USER · SMTP_PASS · SMTP_FROM", use: "메일 보내기(서버 설정)", when: "없으면 위 '메일 보내기'에서 화면으로 연결해요. 넣으면 이 값이 우선이고 화면에서는 바꿀 수 없어요." },
  { name: "MAIL_SECRET_KEY", use: "메일 비밀번호 암호화", when: "없으면 STUDIO_SESSION_SECRET 으로 암호화해요. Vercel 에서 둘 다 없으면 메일 연결을 저장하지 않아요." },
];

const STEPS: Array<{ title: string; body: React.ReactNode }> = [
  { title: "연결할 기능의 이름을 확인해요", body: "위 연결 상태에서 '연결 필요'인 기능과 아래 표의 환경 변수 이름을 찾아요." },
  { title: "서버에만 넣어요", body: "Vercel 환경 변수나 서버의 .env 에 이름과 값을 넣어요. 앱 화면·저장소·채팅에는 키를 붙이지 않아요." },
  { title: "다시 배포해요", body: "배포가 끝나면 이 화면의 상태가 '연결됨'으로 바뀌어요. 그 전에는 결과를 만들지 않아요." },
];

function StateBadge({ p }: { p: ProviderStatus }) {
  if (p.demo) return <DemoBadge />;
  return p.configured ? (
    <Badge variant="success">
      <CheckCircle2 /> 연결됨
    </Badge>
  ) : (
    <Badge variant="warning">
      <CircleAlert /> 연결 필요
    </Badge>
  );
}

function EnvNames({ names }: { names: string[] }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {names.map((n) => (
        <code key={n} className="rounded-sm border bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
          {n}
        </code>
      ))}
    </span>
  );
}

/** 연결 하나 — 이름 · 상태 칩, 설명, 연결 전이면 넣을 환경 변수 이름 */
function ProviderRow({ p, title, env, note, isDefault }: { p: ProviderStatus; title?: string; env?: string[]; note?: string; isDefault?: boolean }) {
  const needsEnv = env && (!p.configured || p.demo);
  return (
    <li className="grid gap-1.5 py-3 first:pt-0 last:pb-0" data-testid={`provider-${p.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{title ?? p.label}</span>
        <StateBadge p={p} />
        {isDefault ? <Badge variant="outline">기본</Badge> : null}
      </div>
      <p className="max-w-[72ch] text-sm text-muted-foreground">{note ?? p.detail}</p>
      {needsEnv ? <EnvNames names={env} /> : null}
    </li>
  );
}

function Group({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-3 px-4 py-4 md:grid-cols-[200px_minmax(0,1fr)] md:gap-6 md:px-5">
      <div>
        <h3 className="text-base font-semibold">{title}</h3>
        <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
      </div>
      <ul className="grid divide-y">{children}</ul>
    </div>
  );
}

/** 연결 전이면 무엇이 열리는지 한 줄 (환경 변수 이름은 아래 칩에만) */
const UNLOCKS = {
  openai: "연결하면 올린 녹음을 서버에서 받아써요. OpenAI · Groq · 자체 Whisper 서버 중 하나를 쓸 수 있어요.",
  llm: "연결하면 요약 · 핵심 발언 · 다음 질문 · 질문하기를 실제 모델로 만들어요. 연결 전에는 예시 문장을 만들지 않아요.",
  higgsfield: "연결하면 커버와 핵심 발언 카드 이미지를 만들어요. 연결 전에는 만들지 않고, 가짜 결과도 만들지 않아요.",
  research: "준비 탭의 웹 검색은 Claude 연결에서만 돼요. 다른 AI 연결에서는 직접 넣은 공개자료로 리포트를 만들어요.",
} as const;

function Connections({ data }: { data: SystemStatusDTO }) {
  const llm = data.llm.provider;
  const llmEnv = llm.id === "openai-compatible" ? ["LLM_BASE_URL", "LLM_MODEL"] : ["LLM_PROVIDER", "ANTHROPIC_API_KEY"];
  const hf = data.higgsfield;
  return (
    <section aria-labelledby="connections-title" className="grid gap-3">
      <h2 id="connections-title" className="text-lg font-semibold">
        연결 상태
      </h2>
      <div className="divide-y rounded-xl border bg-card" data-testid="connections">
        <Group title="받아쓰기" description="녹음을 글로 바꿔요">
          {data.stt.providers.map((p) => (
            <ProviderRow
              key={p.id}
              p={p}
              env={p.id === "openai" ? ["STT_BASE_URL", "STT_API_KEY"] : undefined}
              note={p.id === "openai" && !p.configured ? UNLOCKS.openai : undefined}
              isDefault={p.id === data.stt.defaultProvider}
            />
          ))}
        </Group>
        <Group title="AI" description="정리 · 질문하기 · 꼬리질문 · 사전 리서치(웹 검색)">
          <ProviderRow p={llm} env={llmEnv} note={!llm.configured && !llm.demo ? UNLOCKS.llm : undefined} />
          {llm.id !== "anthropic" ? (
            <ProviderRow
              p={{ id: "research", label: "사전 리서치 웹 검색", configured: false, demo: false, detail: UNLOCKS.research }}
              env={["LLM_PROVIDER", "ANTHROPIC_API_KEY"]}
            />
          ) : null}
        </Group>
        <Group title="비주얼" description="커버 · 핵심 발언 카드 이미지">
          <ProviderRow p={hf} title="Higgsfield" env={["HIGGSFIELD_API_KEY_ID", "HIGGSFIELD_API_KEY_SECRET"]} note={hf.configured ? undefined : UNLOCKS.higgsfield} />
        </Group>
        <MailSettingsGroup />
        <GoogleAccountGroup />
      </div>
    </section>
  );
}

function HowToConnect() {
  return (
    <section id="connect" aria-labelledby="connect-title" className="grid scroll-mt-20 gap-5 border-t pt-8">
      <div>
        <h2 id="connect-title" className="text-lg font-semibold">
          연결 방법
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">키 값은 서버에만 두고, 이 화면에는 이름만 보여요.</p>
      </div>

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

      <ol className="grid gap-4">
        {STEPS.map((s, i) => (
          <li key={s.title} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-2">
            <span className="tabular font-semibold text-subtle-foreground" aria-hidden>
              {i + 1}
            </span>
            <div className="max-w-[72ch]">
              <p className="font-medium">{s.title}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className="grid gap-2">
        <h3 className="text-base font-semibold">환경 변수</h3>
        <div className="divide-y overflow-hidden rounded-xl border bg-card" role="table" aria-label="환경 변수">
          <div role="row" className="hidden bg-muted px-4 py-2 text-sm text-muted-foreground md:grid md:grid-cols-[minmax(0,1.1fr)_minmax(0,0.8fr)_minmax(0,1.6fr)] md:gap-4">
            <span role="columnheader">이름</span>
            <span role="columnheader">쓰임</span>
            <span role="columnheader">없을 때</span>
          </div>
          {ENV_VARS.map((v) => (
            <div key={v.name} role="row" className="grid gap-1 px-4 py-3 text-sm md:grid-cols-[minmax(0,1.1fr)_minmax(0,0.8fr)_minmax(0,1.6fr)] md:gap-4">
              <span role="cell" className="break-all font-mono text-xs text-foreground md:pt-0.5">
                {v.name}
              </span>
              <span role="cell" className="font-medium md:font-normal">
                {v.use}
              </span>
              <span role="cell" className="text-muted-foreground">
                {v.when}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Row({ label, value, mono, warn }: { label: string; value: string; mono?: boolean; warn?: boolean }) {
  return (
    <div className="grid gap-0.5 px-4 py-2.5 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 break-all text-sm", mono && "font-mono text-xs", warn && "text-warning")}>{value}</dd>
    </div>
  );
}

function SystemInfo({ data }: { data: SystemStatusDTO }) {
  const onVercel = data.deployment.target === "vercel";
  return (
    <section aria-labelledby="system-title" className="grid gap-3 border-t pt-8">
      <h2 id="system-title" className="text-lg font-semibold">
        시스템
      </h2>
      <dl className="divide-y rounded-xl border bg-card">
        <Row label="접근 비밀번호" value={data.auth.enabled ? "사용 중" : "꺼짐 (STUDIO_PASSWORD)"} warn={!data.auth.enabled} />
        <Row label="데이터베이스" value={data.deployment.database === "postgres" ? "Postgres (DATABASE_URL)" : "로컬 SQLite"} warn={onVercel && data.deployment.database !== "postgres"} />
        <Row label="파일 저장소" value={data.deployment.storage === "blob" ? "Vercel Blob" : data.storage.dataDir} mono={data.deployment.storage !== "blob"} warn={onVercel && data.deployment.storage !== "blob"} />
        <Row label="남은 저장 공간" value={data.storage.freeBytes !== null ? formatBytes(data.storage.freeBytes) : "확인할 수 없어요"} />
        <Row label="올리기 한도" value={`파일당 ${formatBytes(data.storage.maxUploadMb * 1024 * 1024)} (MAX_UPLOAD_MB)`} />
        <Row label="FFmpeg" value={data.ffmpeg.available ? `사용 가능 (${data.ffmpeg.version})` : "없음"} warn={!data.ffmpeg.available} />
        <Row label="작업 실행기" value={`${data.worker.running ? "실행 중" : "멈춤"} · 대기 ${data.worker.queued} · 처리 중 ${data.worker.processing}`} warn={!data.worker.running} />
        <Row label="버전" value={data.version} />
      </dl>
    </section>
  );
}

export function SettingsPage() {
  const { data: status, error, refetch, isRefetching } = useSystemStatus();
  // 사이드바의 연결 상태 줄이 같은 쿼리를 먼저 받아 두면 하이드레이션 때 서버 HTML(자리 모양)과 달라진다 — 붙은 뒤에 그린다
  const mounted = useIsClient();
  const data = mounted ? status : undefined;

  return (
    <div className="grid gap-8">
      <PageHeader
        title="설정"
        description="받아쓰기 · AI · 비주얼 · 메일 연결 상태와 연결 방법이에요"
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/guide">
              운영 안내 보기 <ArrowRight />
            </Link>
          </Button>
        }
      />
      {error ? (
        <ErrorNotice
          title="설정을 불러오지 못했어요"
          error={{ code: "LOAD_FAILED", message: errorMessage(error) }}
          action={
            <Button size="xs" variant="outline" loading={isRefetching} onClick={() => void refetch()}>
              다시 시도
            </Button>
          }
        />
      ) : null}
      {!data ? (
        error ? null : (
          <div className="grid gap-3">
            <Skeleton className="h-6 w-32" />
            <Skeleton className="h-80 rounded-xl" />
          </div>
        )
      ) : (
        <>
          <SetupCallout needs={data.deployment.needs} />
          <Connections data={data} />
          <GuestSettingsSections />
          <HowToConnect />
          <SystemInfo data={data} />
        </>
      )}
    </div>
  );
}
