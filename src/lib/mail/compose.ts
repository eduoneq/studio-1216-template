import { formatBytes } from "@/lib/media/formats";
import { formatDocDateTime } from "@/lib/exports/time";

/**
 * 메일 본문 — 텍스트 + 간단한 HTML(인라인 스타일, 평면·한 색). 사용자가 쓴 글은 모두 이스케이프한다.
 * 순수 함수라 단위 테스트에서 그대로 확인한다.
 */

export interface ComposedMail {
  subject: string;
  text: string;
  html: string;
}

export interface ComposeFile {
  fileName: string;
  sizeBytes: number;
  url?: string;
}

const INK = "#0F172A";
const MUTED = "#475569";
const LINE = "#E2E8F0";
const LINK = "#5A23CC";

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function frame(inner: string): string {
  return [
    '<!doctype html><html lang="ko"><head><meta charset="utf-8"></head>',
    `<body style="margin:0;padding:24px;background:#ffffff;color:${INK};font-family:Pretendard,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;font-size:15px;line-height:1.6;word-break:keep-all;">`,
    `<div style="max-width:560px;margin:0 auto;">${inner}`,
    `<p style="margin:32px 0 0;padding-top:16px;border-top:1px solid ${LINE};color:${MUTED};font-size:13px;">스튜디오1216에서 보낸 메일이에요.</p>`,
    "</div></body></html>",
  ].join("");
}

function paragraphs(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((block) => `<p style="margin:0 0 12px;">${escapeHtml(block).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

export function composeTestMail(input: { host: string; providerLabel: string; now: number; timeZone: string }): ComposedMail {
  const at = formatDocDateTime(input.now, input.timeZone);
  const subject = "스튜디오1216 메일 연결이 끝났어요";
  const lines = [
    "스튜디오1216에서 보낸 시험 메일이에요.",
    "이 메일이 보이면 메일 연결이 끝난 거예요. 이제 내보낸 파일을 이 계정으로 보낼 수 있어요.",
    "",
    `메일 서비스: ${input.providerLabel}`,
    `보내는 서버: ${input.host}`,
    `연결한 시각: ${at}`,
  ];
  const html = frame(
    [
      `<p style="margin:0 0 12px;">${escapeHtml(lines[0]!)}<br>${escapeHtml(lines[1]!)}</p>`,
      `<p style="margin:16px 0 0;color:${MUTED};font-size:13px;">${escapeHtml(lines[3]!)}<br>${escapeHtml(lines[4]!)}<br>${escapeHtml(lines[5]!)}</p>`,
    ].join(""),
  );
  return { subject, text: lines.join("\n") + "\n\n스튜디오1216에서 보낸 메일이에요.\n", html };
}

export function composeExportMail(input: { subject: string; message: string; files: ComposeFile[]; mode: "attach" | "link"; linkExpiresAt: number | null; timeZone: string }): ComposedMail {
  const total = input.files.reduce((s, f) => s + f.sizeBytes, 0);
  const head = input.mode === "attach" ? `첨부한 파일 ${input.files.length}개 · ${formatBytes(total)}` : `파일 받기 ${input.files.length}개 · ${formatBytes(total)}`;
  const until = input.linkExpiresAt ? formatDocDateTime(input.linkExpiresAt, input.timeZone) : null;
  const linkNote = input.mode === "link" && until ? `아래 링크는 ${until}까지 열려요. 로그인 없이 받을 수 있어요.` : null;

  const textLines: string[] = [input.message.trim(), "", head];
  if (linkNote) textLines.push(linkNote);
  for (const f of input.files) {
    textLines.push(`- ${f.fileName} (${formatBytes(f.sizeBytes)})`);
    if (input.mode === "link" && f.url) textLines.push(`  ${f.url}`);
  }
  textLines.push("", "스튜디오1216에서 보낸 메일이에요.");

  const items = input.files
    .map((f) => {
      const size = `<span style="color:${MUTED};">(${escapeHtml(formatBytes(f.sizeBytes))})</span>`;
      const name = input.mode === "link" && f.url ? `<a href="${escapeHtml(f.url)}" style="color:${LINK};">${escapeHtml(f.fileName)}</a>` : escapeHtml(f.fileName);
      return `<li style="margin:0 0 6px;">${name} ${size}</li>`;
    })
    .join("");
  const html = frame(
    [
      paragraphs(input.message.trim()),
      `<p style="margin:24px 0 8px;font-weight:600;">${escapeHtml(head)}</p>`,
      linkNote ? `<p style="margin:0 0 8px;color:${MUTED};font-size:13px;">${escapeHtml(linkNote)}</p>` : "",
      `<ul style="margin:0;padding:0 0 0 18px;">${items}</ul>`,
    ].join(""),
  );
  return { subject: input.subject, text: textLines.join("\n") + "\n", html };
}

/** 글만 있는 메일(출연 확정 안내 등) — 본문은 사용자가 쓴 글처럼 이스케이프하고 문단으로 나눈다 */
export function composeMessageMail(input: { subject: string; text: string }): ComposedMail {
  const body = input.text.trim();
  return { subject: input.subject, text: `${body}\n\n스튜디오1216에서 보낸 메일이에요.\n`, html: frame(paragraphs(body)) };
}
