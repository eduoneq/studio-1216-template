"use client";

/**
 * ④ 원고·전달 — 전달 묶음과 전달 기록.
 * 보내는 길(구글 문서·Gmail·메일)은 deliveryCapabilities() 결과로 켜고 끈다. 연결 전에는 버튼을 끄고
 * '설정에서 구글 계정(또는 메일)을 연결하면 쓸 수 있어요'와 설정으로 가는 링크를 보인다.
 * 구글 계정이면 문서(편집 권한 공유) + Gmail(PDF 첨부 + 문서 링크), 메일 연결만 있으면 DOCX 첨부로 바로 보내기.
 * 늘 쓸 수 있는 것: DOCX 로 내려받기 · 메일 문구 복사 · 비주얼 만들기(내보내기 탭 비주얼로 이동).
 */
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Copy, Download, ExternalLink, FileText, ImageIcon, Mail, Unplug } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { ChoiceGroup } from "@/components/archive/choice-group";
import { triggerDownload } from "@/components/archive/use-exports";
import { errorMessage } from "@/lib/client/api";
import { buildScriptMail, NOTE_MAX_CHARS, scriptMailClipboardText } from "@/lib/script/shared";
import { formatDateTime } from "@/lib/format";
import type { DeliveryLogDTO, ProjectDTO, ScriptDTO, ScriptPart, ScriptResponse } from "@/lib/types";
import { useDeliverScript, useScriptExport, type ScriptFields } from "./use-script";

const PART_CHOICES: Array<{ value: ScriptPart; label: string }> = [
  { value: "both", label: "두 원고 한 파일" },
  { value: "shooting", label: "촬영 대본만" },
  { value: "article", label: "기사 초안만" },
];

const MAIL_MODE_CHOICES: Array<{ value: "draft" | "send"; label: string }> = [
  { value: "draft", label: "Gmail 임시보관함에 넣기" },
  { value: "send", label: "바로 보내기" },
];

export const CONNECT_TEXT = "설정에서 구글 계정(또는 메일)을 연결하면 쓸 수 있어요";
export const GOOGLE_ONLY_TEXT = "구글 문서 만들기와 Gmail 임시보관함은 설정에서 구글 계정을 연결하면 쓸 수 있어요";
const MAIL_ONLY_TEXT = "메일 보내기는 설정에서 Gmail 권한(또는 메일)을 연결하면 쓸 수 있어요";

export function DeliveryCard({
  project,
  data,
  script,
  view,
  approved,
  onEdit,
}: {
  project: ProjectDTO;
  data: ScriptResponse;
  script: ScriptDTO;
  view: ScriptFields;
  /** 저장된 원고가 승인됨 (저장 전 수정이 없을 때만) */
  approved: boolean;
  onEdit: <K extends keyof ScriptFields>(key: K, value: ScriptFields[K]) => void;
}) {
  const pathname = usePathname();
  const exportM = useScriptExport(project.id);
  const deliver = useDeliverScript(project.id);
  const [part, setPart] = React.useState<ScriptPart>("both");
  const [pickedMode, setMailMode] = React.useState<"draft" | "send">("draft");
  const caps = data.capabilities;
  const canMail = caps.gmail || caps.smtp;
  const anyConnected = caps.googleDocs || canMail;
  // 메일 연결(SMTP)만 있으면 임시보관함이 없어 '바로 보내기'만 된다
  const mailMode = caps.gmail ? pickedMode : "send";
  const modeChoices = caps.gmail || !caps.smtp ? MAIL_MODE_CHOICES : MAIL_MODE_CHOICES.filter((c) => c.value === "send");
  // 이번 승인으로 만든 구글 문서 (원고를 고쳐 승인이 풀리면 서버가 null 로 준다)
  const docUrl = script.docUrl;
  const generating = script.status === "generating";

  const guestShown = data.linkedRecipients.guest ?? (view.recipients.guest.trim() || null);
  const channelShown = data.linkedRecipients.channel ?? (view.recipients.channel.trim() || null);
  const mail = buildScriptMail({
    channel: data.channel,
    guestName: data.guestName,
    note: view.deliveryNote,
    docUrl,
    channelEmail: data.linkedRecipients.channel ?? (view.recipients.channel.trim() || null),
    attachPdf: caps.gmail,
  });

  const download = () => {
    exportM.mutate(
      { part },
      {
        onSuccess: (exp) => {
          triggerDownload(exp.downloadUrl, exp.fileName);
          toast.success("원고를 내려받았어요", { description: exp.fileName });
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  const makeDoc = () =>
    deliver.mutate(
      { action: "google_doc" },
      {
        onSuccess: () => toast.success("구글 문서를 만들고 편집 권한을 공유했어요"),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  const sendMail = () =>
    deliver.mutate(
      { action: "mail", mode: mailMode },
      {
        onSuccess: () => toast.success(mailMode === "draft" ? "Gmail 임시보관함에 넣었어요" : "메일을 보냈어요"),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  const copyMail = async () => {
    const ok = await navigator.clipboard
      .writeText(scriptMailClipboardText(mail))
      .then(() => true)
      .catch(() => false);
    if (ok) toast.success("메일 문구를 복사했어요");
    else toast.error("복사하지 못했어요. 아래 미리보기에서 직접 골라 복사해 주세요");
  };

  return (
    <section className="grid gap-5 rounded-xl border bg-card p-4 sm:p-5" data-testid="script-delivery" aria-labelledby="script-delivery-title">
      <div className="grid gap-1">
        <h3 id="script-delivery-title" className="text-base font-semibold">
          전달
        </h3>
        <p className="text-sm text-muted-foreground">승인한 원고를 출연자와 채널에 보내요. 메일 주소는 AI에 보내지 않고, 기록에는 가려서 남겨요.</p>
      </div>

      <Field label="메일에 덧붙일 말 (출연자에게)" htmlFor="script-delivery-note">
        <Textarea
          id="script-delivery-note"
          rows={3}
          value={view.deliveryNote}
          maxLength={NOTE_MAX_CHARS}
          readOnly={generating}
          placeholder="예: 촬영 전에 한 번 읽어 보시고, 바꾸고 싶은 표현이 있으면 알려 주세요."
          onChange={(e) => onEdit("deliveryNote", e.target.value)}
        />
      </Field>

      <div className="grid gap-2">
        <p className="text-sm" data-testid="script-recipients">
          <span className="font-medium">받는 사람:</span>{" "}
          <span className="text-muted-foreground">
            {guestShown ?? "출연자 메일 없음"}, {channelShown ?? "채널 메일 없음"}
          </span>
        </p>
        {data.linkedRecipients.guest && data.linkedRecipients.channel ? null : (
          <div className="grid gap-3 sm:grid-cols-2">
            {data.linkedRecipients.guest ? null : (
              <Field label="출연자 메일" htmlFor="script-recipient-guest">
                <Input
                  id="script-recipient-guest"
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  value={view.recipients.guest}
                  readOnly={generating}
                  placeholder="guest@example.com"
                  onChange={(e) => onEdit("recipients", { ...view.recipients, guest: e.target.value })}
                />
              </Field>
            )}
            {data.linkedRecipients.channel ? null : (
              <Field label="채널 메일" htmlFor="script-recipient-channel">
                <Input
                  id="script-recipient-channel"
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  value={view.recipients.channel}
                  readOnly={generating}
                  placeholder="channel@example.com"
                  onChange={(e) => onEdit("recipients", { ...view.recipients, channel: e.target.value })}
                />
              </Field>
            )}
          </div>
        )}
      </div>

      <div className="grid gap-3 rounded-lg border p-3.5" data-testid="script-send">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" className="justify-start" onClick={makeDoc} disabled={!caps.googleDocs || !approved || deliver.isPending} data-testid="script-google-doc">
            <FileText /> 1. 구글 문서 {docUrl ? "다시 공유하기" : "만들기"} (편집 권한 공유)
          </Button>
          {docUrl ? (
            <Button variant="ghost" asChild data-testid="script-doc-link">
              <a href={docUrl} target="_blank" rel="noreferrer">
                <ExternalLink /> 구글 문서 열기
              </a>
            </Button>
          ) : null}
        </div>
        <div className="grid gap-2">
          <p id="script-mail-mode-label" className="text-sm font-medium">
            메일 보내는 방법
          </p>
          <ChoiceGroup value={mailMode} onChange={setMailMode} choices={modeChoices} labelledBy="script-mail-mode-label" testId="script-mail-mode" />
        </div>
        <Button variant="outline" className="justify-start" onClick={sendMail} disabled={!canMail || !approved || deliver.isPending} data-testid="script-send-mail">
          <Mail /> 2. 메일 보내기 ({caps.gmail || !caps.smtp ? "PDF 첨부 + 문서 링크" : "DOCX 첨부"})
        </Button>
        {caps.googleDocs && canMail ? null : (
          <div role="note" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-muted/50 px-3.5 py-2.5 text-sm" data-testid="delivery-connect">
            <Unplug className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 basis-48 font-medium">{!anyConnected ? CONNECT_TEXT : caps.googleDocs ? MAIL_ONLY_TEXT : GOOGLE_ONLY_TEXT}</span>
            <Button variant="outline" size="xs" asChild>
              <Link href={anyConnected && !caps.googleDocs ? "/settings#google" : "/settings#connect"}>설정으로 가기</Link>
            </Button>
          </div>
        )}
      </div>

      <div className="grid gap-3">
        <div className="grid gap-2">
          <p id="script-part-label" className="text-sm font-medium">
            내려받을 원고
          </p>
          <ChoiceGroup value={part} onChange={setPart} choices={PART_CHOICES} labelledBy="script-part-label" testId="script-part" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={download} disabled={!approved || generating} loading={exportM.isPending} data-testid="script-download">
            {exportM.isPending ? null : <Download />} DOCX 로 내려받기
          </Button>
          <Button variant="outline" onClick={() => void copyMail()} data-testid="script-copy-mail">
            <Copy /> 메일 문구 복사
          </Button>
          <Button variant="ghost" asChild data-testid="script-visuals-link">
            <Link href={`${pathname}?tab=archive#visuals`}>
              <ImageIcon /> 비주얼 만들기
            </Link>
          </Button>
        </div>
        {approved ? null : <p className="text-xs text-muted-foreground">위 체크로 원고를 승인하면 내려받을 수 있어요</p>}
      </div>

      <div className="grid gap-1.5 rounded-lg bg-muted px-3.5 py-3 text-sm" data-testid="script-mail-preview" aria-label="받는 메일 미리보기">
        <p className="text-xs font-medium text-muted-foreground">받는 메일 미리보기</p>
        <p className="font-medium" data-testid="script-mail-subject">
          {mail.subject}
        </p>
        <p className="whitespace-pre-line text-muted-foreground">{mail.body}</p>
      </div>
    </section>
  );
}

/** 전달 기록 — 시간순(오래된 것 위) */
export function DeliveryLogCard({ logs }: { logs: DeliveryLogDTO[] }) {
  return (
    <section className="grid gap-3 rounded-xl border bg-card p-4 sm:p-5" data-testid="script-logs" aria-labelledby="script-logs-title">
      <h3 id="script-logs-title" className="text-base font-semibold">
        전달 기록
      </h3>
      {logs.length ? (
        <ol className="grid">
          {logs.map((l) => (
            <li key={l.id} data-kind={l.kind} data-testid="delivery-log" className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 border-t py-2 text-sm first:border-t-0 first:pt-0 last:pb-0 sm:grid-cols-[8.5rem_minmax(0,1fr)]">
              <span className="text-xs leading-5 text-subtle-foreground tabular">{formatDateTime(l.createdAt)}</span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{l.message}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">아직 기록이 없어요. 원고를 만들고 승인·내려받기·보내기를 하면 여기에 차례로 남아요.</p>
      )}
    </section>
  );
}
