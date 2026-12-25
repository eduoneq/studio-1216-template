import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";

/**
 * 메일 비밀번호 암호화 (AES-256-GCM).
 *
 * 키 재료(위에서부터 처음 있는 것):
 *  1) MAIL_SECRET_KEY
 *  2) STUDIO_SESSION_SECRET
 *  3) 접근 비밀번호(STUDIO_PASSWORD)가 켜져 있으면 그 비밀번호에서 파생
 *  4) 로컬(Vercel 이 아님): DATA_DIR/mail-secret.key 를 만들어 쓴다(권한 0600)
 *  Vercel 에서 1~3 이 모두 없으면 저장을 거절한다(서버 인스턴스의 파일은 남지 않는다).
 * 키 = HKDF-SHA256(키 재료, salt, info) 32바이트. 키 재료가 바뀌면 저장된 비밀번호를 풀 수 없고 다시 연결해야 한다.
 *
 * 저장 형식: `v1.<kid>.<iv>.<tag>.<ciphertext>` (모두 base64url). kid 는 키 지문 앞 8자 — 키가 바뀐 것과 변조를 구분한다.
 */

export type MailKeySource = "MAIL_SECRET_KEY" | "STUDIO_SESSION_SECRET" | "STUDIO_PASSWORD" | "key-file";

export interface MailKey {
  key: Buffer;
  kid: string;
  source: MailKeySource;
}

const KEY_FILE = "mail-secret.key";
const HKDF_SALT = "studio1216.mail";
const HKDF_INFO = "smtp-password.v1";
const AAD = Buffer.from("studio1216:mail_settings:v1");

function env(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

function derive(material: string | Buffer, source: MailKeySource): MailKey {
  const key = Buffer.from(crypto.hkdfSync("sha256", material, HKDF_SALT, HKDF_INFO, 32));
  const kid = crypto.createHash("sha256").update(key).digest("base64url").slice(0, 8);
  return { key, kid, source };
}

function keyFilePath(): string {
  return path.join(/*turbopackIgnore: true*/ getConfig().dataDir, KEY_FILE);
}

function readOrCreateKeyFile(create: boolean): Buffer | null {
  const file = keyFilePath();
  try {
    const raw = fs.readFileSync(/*turbopackIgnore: true*/ file, "utf8").trim();
    if (raw.length >= 43) return Buffer.from(raw, "base64url");
  } catch {
    /* 아직 없음 */
  }
  if (!create) return null;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const material = crypto.randomBytes(32).toString("base64url");
  try {
    // 'wx' — 동시에 두 요청이 만들어도 하나만 쓴다
    fs.writeFileSync(/*turbopackIgnore: true*/ file, material + "\n", { mode: 0o600, flag: "wx" });
  } catch {
    const raw = fs.readFileSync(/*turbopackIgnore: true*/ file, "utf8").trim();
    return Buffer.from(raw, "base64url");
  }
  return Buffer.from(material, "base64url");
}

/**
 * 지금 쓸 수 있는 키. 없으면 null (Vercel 이고 비밀값이 하나도 없음).
 * create=false 면 로컬 키 파일을 새로 만들지 않는다(상태 조회용).
 */
export function getMailKey(opts: { create?: boolean } = {}): MailKey | null {
  const mailKey = env("MAIL_SECRET_KEY");
  if (mailKey) return derive(mailKey, "MAIL_SECRET_KEY");
  const session = env("STUDIO_SESSION_SECRET");
  if (session) return derive(session, "STUDIO_SESSION_SECRET");
  const { auth } = getConfig();
  if (auth.enabled && auth.password) return derive(`studio1216:mail:${auth.password}`, "STUDIO_PASSWORD");
  if (process.env.VERCEL) return null;
  const material = readOrCreateKeyFile(opts.create ?? true);
  return material ? derive(material, "key-file") : null;
}

/** Vercel 에서 키가 없을 때 저장을 막는 사유 (관리자용) */
export const MAIL_KEY_MISSING_REASON =
  "비밀번호를 암호화할 키가 없어 메일 연결을 저장하지 않았어요. 관리자가 서버 환경 변수 MAIL_SECRET_KEY(또는 STUDIO_SESSION_SECRET)를 넣고 다시 배포하면 저장할 수 있어요.";

export function requireMailKey(): MailKey {
  const key = getMailKey({ create: true });
  if (!key) throw new AppError("MAIL_KEY_MISSING", MAIL_KEY_MISSING_REASON, { status: 503 });
  return key;
}

export function encryptSecret(plain: string, key: MailKey = requireMailKey()): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key.key, iv);
  cipher.setAAD(AAD);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", key.kid, iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(".");
}

export type DecryptFailure = "KEY_CHANGED" | "TAMPERED" | "NO_KEY";

export class MailSecretError extends Error {
  readonly reason: DecryptFailure;
  constructor(reason: DecryptFailure) {
    super(reason === "KEY_CHANGED" ? "암호화 키가 바뀌었어요." : reason === "NO_KEY" ? "암호화 키가 없어요." : "저장한 값이 바뀌었어요.");
    this.name = "MailSecretError";
    this.reason = reason;
  }
}

/** 암호문을 푼다. 키가 바뀌었으면 KEY_CHANGED, 값이 바뀌었으면(변조·손상) TAMPERED */
export function decryptSecret(stored: string, key: MailKey | null = getMailKey({ create: false })): string {
  if (!key) throw new MailSecretError("NO_KEY");
  const parts = stored.split(".");
  if (parts.length !== 5 || parts[0] !== "v1") throw new MailSecretError("TAMPERED");
  const [, kid, ivB64, tagB64, ctB64] = parts as [string, string, string, string, string];
  if (kid !== key.kid) throw new MailSecretError("KEY_CHANGED");
  try {
    const iv = Buffer.from(ivB64, "base64url");
    const tag = Buffer.from(tagB64, "base64url");
    if (iv.length !== 12 || tag.length !== 16) throw new Error("bad shape");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key.key, iv);
    decipher.setAAD(AAD);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new MailSecretError("TAMPERED");
  }
}
