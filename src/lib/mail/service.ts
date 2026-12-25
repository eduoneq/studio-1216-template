import "server-only";
import fs from "node:fs";
import type { SendMailOptions } from "nodemailer";
import { getExportRow } from "@/lib/exports/repo";
import { resolveTimeZone } from "@/lib/exports/time";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { isValidId } from "@/lib/server/ids";
import { localFile } from "@/lib/server/storage";
import type { ExportRow } from "@/lib/db/schema";
import { createShareLink, revokeShareLinks } from "@/lib/share/service";
import { advanceGuestStage } from "@/lib/guests/auto-stage";
import {
  MAIL_ATTACH_LIMIT_BYTES,
  MAIL_DEFAULT_FROM_NAME,
  MAIL_FILES_MAX,
  MAIL_MAX_RECIPIENTS,
  MAIL_MESSAGE_MAX,
  MAIL_PROVIDERS,
  MAIL_SUBJECT_MAX,
  defaultMailMessage,
  defaultMailSubject,
  describeRecipients,
  isEmailAddress,
  maskEmail,
  type MailConnectBody,
  type MailProviderId,
  type MailSendMode,
  type MailSendResult,
  type MailStatusDTO,
} from "./catalog";
import { composeExportMail, composeMessageMail, composeTestMail } from "./compose";
import { envMailConfig } from "./env";
import { mapSmtpError } from "./errors";
import { deleteMailSettingsRow, getMailSettingsRow, saveMailSettingsRow, updateMailSettingsRow } from "./repo";
import { MAIL_KEY_MISSING_REASON, MailSecretError, decryptSecret, encryptSecret, getMailKey, requireMailKey } from "./secret";
import { MAIL_DEADLINE_MS, MAIL_SEND_DEADLINE_MS, sendSmtp, verifySmtp, type SmtpConnection } from "./transport";

/**
 * 메일 보내기 (결정 A6).
 *  - 연결: 설정 > 메일 연결(Gmail·네이버·다음·직접 입력, 앱 비밀번호) → 연결 확인 → 자기 주소로 시험 메일 → 성공하면 암호화 저장
 *  - 서버 환경 변수 SMTP_* 가 있으면 그것이 우선(화면에서 바꿀 수 없음)
 *  - 보내기: 첨부 합계 20MB 이하면 첨부, 넘거나 '링크로 보내기'면 공유 링크(7일)를 본문에
 *  - 비밀번호는 응답·로그·오류 상세에 나오지 않는다
 */

interface Sender {
  source: "env" | "app";
  provider: MailProviderId;
  conn: SmtpConnection;
  fromName: string;
  fromAddress: string;
}

const HOST_RE = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

function timeZone(): string {
  return resolveTimeZone(process.env.STUDIO_TIMEZONE);
}

function decryptProblem(err: unknown): { code: string; message: string } {
  if (err instanceof MailSecretError && err.reason === "KEY_CHANGED") {
    return { code: "MAIL_KEY_CHANGED", message: "서버의 암호화 키가 바뀌어 저장한 비밀번호를 풀 수 없어요. 메일을 다시 연결해 주세요." };
  }
  if (err instanceof MailSecretError && err.reason === "NO_KEY") {
    return { code: "MAIL_KEY_MISSING", message: MAIL_KEY_MISSING_REASON };
  }
  return { code: "MAIL_SECRET_BROKEN", message: "저장한 비밀번호를 읽지 못했어요. 메일을 다시 연결해 주세요." };
}

export function getMailStatus(): MailStatusDTO {
  const envCfg = envMailConfig();
  if (envCfg) {
    const ok = Boolean(envCfg.fromAddress);
    return {
      source: "env",
      configured: ok,
      provider: "custom",
      providerLabel: "서버 설정",
      address: envCfg.fromAddress,
      fromName: envCfg.fromName,
      host: envCfg.host,
      port: envCfg.port,
      secure: envCfg.secure,
      verifiedAt: null,
      problem: ok ? null : { code: "MAIL_ENV_FROM", message: "SMTP_FROM(또는 메일 주소 모양의 SMTP_USER)이 없어 보내는 주소를 정하지 못했어요." },
      canSave: false,
      saveBlockedReason: "서버 환경 변수(SMTP_*)로 연결돼 있어 이 화면에서는 바꿀 수 없어요.",
    };
  }
  const key = getMailKey({ create: false });
  const keyAvailable = Boolean(key) || !process.env.VERCEL;
  const row = getMailSettingsRow();
  const base = { canSave: keyAvailable, saveBlockedReason: keyAvailable ? null : MAIL_KEY_MISSING_REASON };
  if (!row) {
    return { source: "none", configured: false, provider: null, providerLabel: null, address: null, fromName: null, host: null, port: null, secure: null, verifiedAt: null, problem: null, ...base };
  }
  let problem: MailStatusDTO["problem"] = null;
  try {
    decryptSecret(row.passwordEnc, key);
  } catch (err) {
    problem = decryptProblem(err);
  }
  return {
    source: "app",
    configured: !problem,
    provider: row.provider,
    providerLabel: MAIL_PROVIDERS[row.provider]?.label ?? row.provider,
    address: row.fromAddress,
    fromName: row.fromName || MAIL_DEFAULT_FROM_NAME,
    host: row.host,
    port: row.port,
    secure: row.secure,
    verifiedAt: row.verifiedAt,
    problem,
    ...base,
  };
}

/** 시스템 상태용 요약 — 주소는 가린다 */
export function getMailSummary(): { configured: boolean; source: "env" | "app" | "none"; provider: MailProviderId | null; address: string | null } {
  try {
    const s = getMailStatus();
    return { configured: s.configured, source: s.source, provider: s.provider, address: s.address ? maskEmail(s.address) : null };
  } catch {
    // 데이터베이스 연결 전(배포 설정 필요)에도 시스템 상태는 보여야 한다
    return { configured: false, source: "none", provider: null, address: null };
  }
}

function resolveSender(): Sender {
  const envCfg = envMailConfig();
  if (envCfg) {
    if (!envCfg.fromAddress) throw new AppError("MAIL_ENV_FROM", "SMTP_FROM(또는 메일 주소 모양의 SMTP_USER)이 없어 보내는 주소를 정하지 못했어요.", { status: 503 });
    return {
      source: "env",
      provider: "custom",
      conn: { host: envCfg.host, port: envCfg.port, secure: envCfg.secure, username: envCfg.username, password: envCfg.password },
      fromName: envCfg.fromName,
      fromAddress: envCfg.fromAddress,
    };
  }
  const row = getMailSettingsRow();
  if (!row) throw new AppError("MAIL_NOT_CONNECTED", "먼저 메일을 연결해 주세요. 설정 > 메일 보내기에서 연결할 수 있어요.", { status: 409 });
  let password: string;
  try {
    password = decryptSecret(row.passwordEnc);
  } catch (err) {
    const p = decryptProblem(err);
    throw new AppError(p.code, p.message, { status: 409 });
  }
  return {
    source: "app",
    provider: row.provider,
    conn: { host: row.host, port: row.port, secure: row.secure, username: row.username, password },
    fromName: row.fromName || MAIL_DEFAULT_FROM_NAME,
    fromAddress: row.fromAddress,
  };
}

/** 연결 입력 정리 — 프리셋은 서버 주소를 고정하고, 직접 입력은 주소·포트·보안 방식을 검사한다 */
export function normalizeConnectInput(input: MailConnectBody): { provider: MailProviderId; conn: SmtpConnection; fromName: string; fromAddress: string } {
  const preset = MAIL_PROVIDERS[input.provider];
  if (!preset) throw new AppError("BAD_PROVIDER", "메일 서비스를 골라 주세요.", { status: 400 });
  const username = input.username.trim();
  if (!username) throw new AppError("MAIL_USERNAME", "메일 주소를 넣어 주세요.", { status: 400 });
  let host: string;
  let port: number;
  let secure: boolean;
  if (input.provider === "custom") {
    host = (input.host ?? "").trim().toLowerCase();
    if (!HOST_RE.test(host)) throw new AppError("MAIL_HOST", "보내는 메일 서버 주소를 확인해 주세요(예: smtp.example.com).", { status: 400 });
    port = Number(input.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new AppError("MAIL_PORT", "포트는 1~65535 사이 숫자예요. 보통 465(SSL) 또는 587(STARTTLS)이에요.", { status: 400 });
    secure = input.secure ?? port === 465;
  } else {
    host = preset.host!;
    port = preset.port;
    secure = preset.secure;
    if (!isEmailAddress(username)) throw new AppError("MAIL_USERNAME", `${preset.label} 주소 전체를 넣어 주세요(예: name@${preset.id === "gmail" ? "gmail.com" : preset.id === "naver" ? "naver.com" : "daum.net"}).`, { status: 400 });
  }
  const fromAddress = isEmailAddress(username) ? username : null;
  if (!fromAddress) throw new AppError("MAIL_USERNAME", "아이디 칸에 보내는 메일 주소 전체를 넣어 주세요.", { status: 400 });
  // 서비스가 만들어 준 앱 비밀번호에는 띄어쓰기가 없다 — 화면에 띄어 보인 그대로 붙여 넣어도 되게 지운다
  const password = input.provider === "custom" ? input.password.replace(/^\s+|\s+$/g, "") : input.password.replace(/\s+/g, "");
  if (!password) throw new AppError("MAIL_PASSWORD", "앱 비밀번호를 넣어 주세요.", { status: 400 });
  const fromName = (input.fromName ?? "").replace(/[\r\n<>"]/g, " ").trim().slice(0, 60) || MAIL_DEFAULT_FROM_NAME;
  return { provider: input.provider, conn: { host, port, secure, username, password }, fromName, fromAddress };
}

async function sendTestTo(sender: Sender, providerLabel: string): Promise<void> {
  const mail = composeTestMail({ host: sender.conn.host, providerLabel, now: Date.now(), timeZone: timeZone() });
  await sendSmtp(sender.conn, { from: { name: sender.fromName, address: sender.fromAddress }, to: sender.fromAddress, subject: mail.subject, text: mail.text, html: mail.html });
}

/** 연결 확인 → 시험 메일 → 성공하면 암호화 저장. 실패하면 저장하지 않고 사유를 돌려준다 */
export async function verifyAndSave(input: MailConnectBody): Promise<MailStatusDTO> {
  if (envMailConfig()) throw new AppError("MAIL_ENV_MANAGED", "서버 환경 변수(SMTP_*)로 연결돼 있어 이 화면에서는 바꿀 수 없어요.", { status: 409 });
  const key = requireMailKey(); // 네트워크에 나가기 전에 저장할 수 있는지부터
  const n = normalizeConnectInput(input);
  const sender: Sender = { source: "app", provider: n.provider, conn: n.conn, fromName: n.fromName, fromAddress: n.fromAddress };
  const label = MAIL_PROVIDERS[n.provider].label;
  try {
    await verifySmtp(n.conn);
    await sendTestTo(sender, label);
  } catch (err) {
    throw mapSmtpError(err, { provider: n.provider, secrets: [n.conn.password] });
  }
  const now = Date.now();
  saveMailSettingsRow({
    provider: n.provider,
    host: n.conn.host,
    port: n.conn.port,
    secure: n.conn.secure,
    username: n.conn.username!,
    fromName: n.fromName,
    fromAddress: n.fromAddress,
    passwordEnc: encryptSecret(n.conn.password!, key),
    verifiedAt: now,
    lastError: null,
    updatedAt: now,
  });
  logEvent({ type: "mail.connected", level: "success", message: `메일을 연결했어요: ${maskEmail(n.fromAddress)} · ${label}` });
  return getMailStatus();
}

/** 저장된 연결로 시험 메일 (자기 주소로) */
export async function sendTestMail(): Promise<MailStatusDTO> {
  const sender = resolveSender();
  const label = sender.source === "env" ? "서버 설정" : MAIL_PROVIDERS[sender.provider].label;
  try {
    await sendTestTo(sender, label);
  } catch (err) {
    const mapped = mapSmtpError(err, { provider: sender.provider, secrets: [sender.conn.password] });
    if (sender.source === "app") updateMailSettingsRow({ lastError: `${mapped.code}: ${mapped.message}`, updatedAt: Date.now() });
    throw mapped;
  }
  if (sender.source === "app") updateMailSettingsRow({ verifiedAt: Date.now(), lastError: null, updatedAt: Date.now() });
  return getMailStatus();
}

export function disconnectMail(): MailStatusDTO {
  if (envMailConfig()) throw new AppError("MAIL_ENV_MANAGED", "서버 환경 변수(SMTP_*)로 연결돼 있어 이 화면에서는 끊을 수 없어요.", { status: 409 });
  const row = getMailSettingsRow();
  deleteMailSettingsRow();
  if (row) logEvent({ type: "mail.disconnected", message: `메일 연결을 끊었어요: ${maskEmail(row.fromAddress)}` });
  return getMailStatus();
}

export interface SendExportsInput {
  projectId: string;
  exportIds: string[];
  to: string[];
  cc?: string[];
  subject?: string;
  message?: string;
  mode?: MailSendMode;
  origin: string;
}

function checkAddresses(list: string[], what: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const v = raw.trim();
    if (!v) continue;
    if (!isEmailAddress(v)) throw new AppError("MAIL_BAD_ADDRESS", `${what} 주소 '${v.slice(0, 80)}'를 확인해 주세요.`, { status: 400 });
    if (seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
  }
  return out;
}

function cleanHeaderText(s: string, max: number): string {
  return s.replace(/[\r\n]+/g, " ").trim().slice(0, max);
}

/** 내보낸 파일을 메일로 — 20MB 이하 첨부, 넘거나 링크 모드면 공유 링크 */
export async function sendExports(input: SendExportsInput): Promise<MailSendResult> {
  const project = requireProject(input.projectId);
  const to = checkAddresses(input.to, "받는 사람");
  const cc = checkAddresses(input.cc ?? [], "참조").filter((a) => !to.some((t) => t.toLowerCase() === a.toLowerCase()));
  if (!to.length) throw new AppError("MAIL_NO_RECIPIENT", "받는 사람 주소를 넣어 주세요.", { status: 400 });
  if (to.length + cc.length > MAIL_MAX_RECIPIENTS) throw new AppError("MAIL_TOO_MANY", `받는 사람과 참조를 합쳐 ${MAIL_MAX_RECIPIENTS}명까지 보낼 수 있어요.`, { status: 400 });

  const ids = [...new Set(input.exportIds)];
  if (!ids.length) throw new AppError("NO_FILES", "보낼 파일을 하나 이상 골라 주세요.", { status: 400 });
  if (ids.length > MAIL_FILES_MAX) throw new AppError("TOO_MANY_FILES", `한 번에 ${MAIL_FILES_MAX}개까지 보낼 수 있어요.`, { status: 400 });
  const rows: ExportRow[] = ids.map((id) => {
    const row = isValidId(id) ? getExportRow(id) : undefined;
    if (!row || row.projectId !== project.id) throw new AppError("NOT_FOUND", "이 인터뷰에서 내보낸 파일을 찾을 수 없어요. 이미 지웠을 수 있어요.", { status: 404 });
    return row;
  });

  const sender = resolveSender();
  const totalBytes = rows.reduce((s, r) => s + (r.sizeBytes || 0), 0);
  const mode: "attach" | "link" = input.mode === "link" || totalBytes > MAIL_ATTACH_LIMIT_BYTES ? "link" : "attach";
  const subject = cleanHeaderText(input.subject?.trim() || defaultMailSubject(project.title), MAIL_SUBJECT_MAX);
  const message = (input.message?.trim() || defaultMailMessage(project.title)).slice(0, MAIL_MESSAGE_MAX);

  const createdLinks: string[] = [];
  let linkExpiresAt: number | null = null;
  const files: Array<{ fileName: string; sizeBytes: number; url?: string }> = [];
  const attachments: NonNullable<SendMailOptions["attachments"]> = [];
  try {
    for (const row of rows) {
      const fileName = row.fileName.normalize("NFC");
      if (mode === "link") {
        const link = createShareLink({ exportId: row.id, origin: input.origin });
        createdLinks.push(link.id);
        linkExpiresAt = link.expiresAt;
        files.push({ fileName, sizeBytes: row.sizeBytes, url: link.url });
      } else {
        const abs = await localFile(row.storagePath);
        files.push({ fileName, sizeBytes: row.sizeBytes });
        attachments.push({ filename: fileName, content: fs.createReadStream(abs), contentType: row.mimeType });
      }
    }
    const mail = composeExportMail({ subject, message, files, mode, linkExpiresAt, timeZone: timeZone() });
    await sendSmtp(
      sender.conn,
      {
        from: { name: sender.fromName, address: sender.fromAddress },
        to,
        cc: cc.length ? cc : undefined,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        attachments: attachments.length ? attachments : undefined,
      },
      MAIL_SEND_DEADLINE_MS,
    );
  } catch (err) {
    if (createdLinks.length) revokeShareLinks(createdLinks);
    for (const a of attachments) (a.content as fs.ReadStream | undefined)?.destroy?.();
    throw mapSmtpError(err, { provider: sender.provider, secrets: [sender.conn.password] });
  }

  logEvent({
    projectId: project.id,
    type: "mail.sent",
    level: "success",
    message: `메일을 보냈어요: ${describeRecipients([...to, ...cc])} · 파일 ${rows.length}개${mode === "link" ? " (링크)" : ""}`,
    data: { files: rows.length, recipients: to.length + cc.length, mode },
  });
  if (rows.some((r) => r.scope === "review")) advanceGuestStage(project.id, "done", "검수에서 승인한 결과를 메일로 보냈어요");
  touchProject(project.id);
  return { mode, to: to.length, cc: cc.length, files: rows.length, totalBytes, linkExpiresAt };
}

export interface SendMessageInput {
  projectId: string;
  to: string;
  subject: string;
  text: string;
  /** 활동 기록에 붙일 이름(예: '출연 확정 안내') */
  label: string;
  /** 활동 기록 data.kind */
  kind: string;
}

/**
 * 첨부 없이 글만 보내는 메일 한 통(출연 확정 안내 등). 연결·오류·활동 기록은 내보낸 파일 보내기와 같다.
 * 활동 기록에는 받는 주소를 가려 남긴다(a***@naver.com).
 */
export async function sendMessageMail(input: SendMessageInput): Promise<{ sentAt: number; to: string }> {
  const project = requireProject(input.projectId);
  const [to] = checkAddresses([input.to], "받는 사람");
  if (!to) throw new AppError("MAIL_NO_RECIPIENT", "받는 사람 주소를 넣어 주세요.", { status: 400 });
  const sender = resolveSender();
  const mail = composeMessageMail({ subject: cleanHeaderText(input.subject, MAIL_SUBJECT_MAX), text: input.text.slice(0, MAIL_MESSAGE_MAX) });
  try {
    await sendSmtp(sender.conn, { from: { name: sender.fromName, address: sender.fromAddress }, to, subject: mail.subject, text: mail.text, html: mail.html }, MAIL_DEADLINE_MS);
  } catch (err) {
    throw mapSmtpError(err, { provider: sender.provider, secrets: [sender.conn.password] });
  }
  const sentAt = Date.now();
  logEvent({
    projectId: project.id,
    type: "mail.sent",
    level: "success",
    message: `메일을 보냈어요: ${describeRecipients([to])} · ${input.label}`,
    data: { kind: input.kind, recipients: 1, to: maskEmail(to), sentAt },
  });
  touchProject(project.id);
  return { sentAt, to: maskEmail(to) };
}
