/**
 * 시험용 작은 MIME 읽개 — 앱이 만든 메일 원문을 앱 코드와 따로 풀어서 확인한다(제목 RFC 2047, 첨부 RFC 2231, base64 본문).
 */

export interface ParsedMail {
  headers: Record<string, string>;
  subject: string;
  to: string;
  from: string;
  text: string;
  attachments: Array<{ filename: string; contentType: string; data: Buffer }>;
}

function unfold(head: string): Record<string, string> {
  const out: Record<string, string> = {};
  const lines = head.split("\r\n");
  let cur = "";
  const flush = () => {
    const i = cur.indexOf(":");
    if (i > 0) out[cur.slice(0, i).trim().toLowerCase()] = cur.slice(i + 1).trim();
  };
  for (const line of lines) {
    if (/^[ \t]/.test(line)) cur += line.replace(/^[ \t]+/, " ");
    else {
      if (cur) flush();
      cur = line;
    }
  }
  if (cur) flush();
  return out;
}

export function decodeWords(value: string): string {
  // 이어진 encoded-word 사이 공백은 없앤다(RFC 2047 6.2)
  const joined = value.replace(/\?=\s+=\?/g, "?==?");
  return joined.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, _cs: string, enc: string, data: string) =>
    enc.toUpperCase() === "B" ? Buffer.from(data, "base64").toString("utf8") : data.replace(/_/g, " ").replace(/=([0-9A-F]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16))),
  );
}

function param(header: string, name: string): string | null {
  const star = new RegExp(`${name}\\*=([^;]+)`, "i").exec(header);
  if (star) {
    const v = star[1]!.trim();
    const m = /^([^']*)'[^']*'(.*)$/.exec(v);
    return decodeURIComponent(m ? m[2]! : v);
  }
  const plain = new RegExp(`${name}="([^"]*)"|${name}=([^;\\s]+)`, "i").exec(header);
  if (!plain) return null;
  return decodeWords(plain[1] ?? plain[2] ?? "");
}

function splitHeadBody(raw: string): [string, string] {
  const i = raw.indexOf("\r\n\r\n");
  return i < 0 ? [raw, ""] : [raw.slice(0, i), raw.slice(i + 4)];
}

function decodeBody(headers: Record<string, string>, body: string): Buffer {
  const enc = (headers["content-transfer-encoding"] ?? "").toLowerCase();
  if (enc === "base64") return Buffer.from(body.replace(/\s+/g, ""), "base64");
  return Buffer.from(body, "utf8");
}

export function parseMail(raw: string): ParsedMail {
  const [head, body] = splitHeadBody(raw);
  const headers = unfold(head);
  const ct = headers["content-type"] ?? "text/plain";
  const result: ParsedMail = { headers, subject: decodeWords(headers.subject ?? ""), to: headers.to ?? "", from: decodeWords(headers.from ?? ""), text: "", attachments: [] };
  const boundary = param(ct, "boundary");
  if (!/^multipart\//i.test(ct) || !boundary) {
    result.text = decodeBody(headers, body).toString("utf8");
    return result;
  }
  const parts = body.split(`--${boundary}`).slice(1);
  for (const part of parts) {
    if (part.startsWith("--")) break;
    const [ph, pb] = splitHeadBody(part.replace(/^\r\n/, ""));
    const phs = unfold(ph);
    const pct = phs["content-type"] ?? "text/plain";
    const disp = phs["content-disposition"] ?? "";
    const data = decodeBody(phs, pb.replace(/\r\n$/, ""));
    if (/attachment/i.test(disp)) {
      result.attachments.push({ filename: param(disp, "filename") ?? param(pct, "name") ?? "", contentType: pct.split(";")[0]!.trim(), data });
    } else if (/^text\/plain/i.test(pct)) {
      result.text = data.toString("utf8");
    }
  }
  return result;
}
