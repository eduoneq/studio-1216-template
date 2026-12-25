import crypto from "node:crypto";

/**
 * 메일 원문(RFC 5322 + MIME) 만들기 — Gmail API 의 message/rfc822 업로드용.
 *  - 한글 제목·이름: RFC 2047 encoded-word(=?UTF-8?B?…?=). 한 단어 75자 이하, 줄을 접어(CRLF + 공백) 이어 붙인다.
 *  - 한글 첨부 이름: RFC 2231 filename*=UTF-8''… + 옛 메일 프로그램용 RFC 2047 filename="…" 을 함께 둔다.
 *  - 본문: UTF-8 base64(한 줄 76자).
 *  - 머리글 값의 줄바꿈은 지운다(머리글 끼워 넣기 방지).
 */

export interface MailAddress {
  email: string;
  name?: string;
}

export interface MailAttachment {
  filename: string;
  contentType: string;
  data: Buffer;
}

export interface MailMessage {
  from?: MailAddress | null;
  to: string[];
  cc?: string[];
  replyTo?: string | null;
  subject: string;
  text: string;
  attachments?: MailAttachment[];
}

const CRLF = "\r\n";
/** 받는 사람·참조를 합쳐 한 통에 넣는 최대 주소 수(Gmail 은 메일 한 통 500명) */
export const MAX_RECIPIENTS = 100;

const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function isEmail(value: string): boolean {
  return value.length <= 254 && EMAIL_RE.test(value);
}

/** 쉼표·세미콜론·줄바꿈으로 나눈 주소 목록을 정리(공백 제거, 대소문자 무시 중복 제거). 잘못된 주소는 bad 로 */
export function normalizeEmails(values: readonly string[]): { ok: string[]; bad: string[] } {
  const seen = new Set<string>();
  const ok: string[] = [];
  const bad: string[] = [];
  for (const raw of values.flatMap((v) => v.split(/[,;\n]/))) {
    const v = raw.trim();
    if (!v) continue;
    if (!isEmail(v)) {
      bad.push(v);
      continue;
    }
    const key = v.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    ok.push(v);
  }
  return { ok, bad };
}

function stripNewlines(value: string): string {
  return value.replace(/[\r\n]+/g, " ");
}

function isPlainAscii(value: string): boolean {
  return /^[\x20-\x7E]*$/.test(value);
}

/** UTF-8 바이트 45개 이하로 글자 경계에서 자른 조각들 */
function utf8Chunks(value: string, maxBytes: number): string[] {
  const out: string[] = [];
  let cur = "";
  let curBytes = 0;
  for (const ch of value) {
    const b = Buffer.byteLength(ch, "utf8");
    if (curBytes + b > maxBytes && cur) {
      out.push(cur);
      cur = "";
      curBytes = 0;
    }
    cur += ch;
    curBytes += b;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * RFC 2047 머리글 값. ASCII 만이면 그대로, 아니면 encoded-word 여러 개를 접어서 잇는다.
 * 45바이트 → base64 60자 → "=?UTF-8?B?" + 60 + "?=" = 72자 ≤ 75.
 */
export function encodeHeaderValue(value: string): string {
  const v = stripNewlines(value);
  if (isPlainAscii(v)) return v;
  return utf8Chunks(v, 45)
    .map((c) => `=?UTF-8?B?${Buffer.from(c, "utf8").toString("base64")}?=`)
    .join(`${CRLF} `);
}

function quoteDisplayName(name: string): string {
  const n = stripNewlines(name).trim();
  if (!n) return "";
  if (!isPlainAscii(n)) return encodeHeaderValue(n);
  return /[()<>@,;:\\".[\]]/.test(n) ? `"${n.replace(/(["\\])/g, "\\$1")}"` : n;
}

export function formatAddress(a: MailAddress): string {
  const name = a.name ? quoteDisplayName(a.name) : "";
  return name ? `${name} <${a.email}>` : a.email;
}

/** RFC 2231 / 5987 percent-encoding */
function rfc2231(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** 첨부 파일 이름 — 경로 구분자·제어 문자를 빼고 120자로 줄인다 */
export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .trim();
  const chars = [...cleaned];
  return (chars.length > 120 ? chars.slice(0, 120).join("") : cleaned) || "attachment";
}

function base64Lines(data: Buffer): string {
  const b64 = data.toString("base64");
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) lines.push(b64.slice(i, i + 76));
  return lines.join(CRLF);
}

function rfc5322Date(d: Date): string {
  // 예: Wed, 23 Dec 2026 17:40:00 +0000
  return d.toUTCString().replace(/GMT$/, "+0000");
}

function attachmentHeaders(a: MailAttachment): string[] {
  const name = safeFileName(a.filename);
  const ascii = isPlainAscii(name);
  const type = stripNewlines(a.contentType) || "application/octet-stream";
  const quoted = ascii ? `"${name.replace(/(["\\])/g, "\\$1")}"` : `"${utf8Chunks(name, 45).map((c) => `=?UTF-8?B?${Buffer.from(c, "utf8").toString("base64")}?=`).join(" ")}"`;
  return [
    `Content-Type: ${type}; name=${quoted}`,
    ascii ? `Content-Disposition: attachment; filename=${quoted}` : `Content-Disposition: attachment; filename*=UTF-8''${rfc2231(name)}; filename=${quoted}`,
    "Content-Transfer-Encoding: base64",
  ];
}

/** 메일 원문(CRLF). 첨부가 없으면 text/plain 한 부분, 있으면 multipart/mixed */
export function buildMime(msg: MailMessage, opts: { date?: Date; boundary?: string; messageIdDomain?: string } = {}): Buffer {
  const headers: string[] = [];
  headers.push(`Date: ${rfc5322Date(opts.date ?? new Date())}`);
  if (msg.from) headers.push(`From: ${formatAddress(msg.from)}`);
  headers.push(`To: ${msg.to.map((e) => stripNewlines(e)).join(", ")}`);
  if (msg.cc?.length) headers.push(`Cc: ${msg.cc.map((e) => stripNewlines(e)).join(", ")}`);
  if (msg.replyTo) headers.push(`Reply-To: ${stripNewlines(msg.replyTo)}`);
  headers.push(`Subject: ${encodeHeaderValue(msg.subject)}`);
  headers.push(`Message-ID: <${crypto.randomUUID()}@${opts.messageIdDomain ?? "studio1216.local"}>`);
  headers.push("MIME-Version: 1.0");

  const text = msg.text.replace(/\r?\n/g, CRLF);
  const textPart = ["Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", base64Lines(Buffer.from(text, "utf8"))];

  const attachments = msg.attachments ?? [];
  if (!attachments.length) return Buffer.from([...headers, ...textPart].join(CRLF) + CRLF, "utf8");

  const boundary = opts.boundary ?? `studio1216-${crypto.randomBytes(12).toString("hex")}`;
  const lines: string[] = [...headers, `Content-Type: multipart/mixed; boundary="${boundary}"`, "", "This is a multi-part message in MIME format.", `--${boundary}`, ...textPart];
  for (const a of attachments) {
    lines.push(`--${boundary}`, ...attachmentHeaders(a), "", base64Lines(a.data));
  }
  lines.push(`--${boundary}--`, "");
  return Buffer.from(lines.join(CRLF), "utf8");
}
