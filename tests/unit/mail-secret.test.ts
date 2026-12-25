import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MailSecretError, decryptSecret, encryptSecret, getMailKey, requireMailKey } from "@/lib/mail/secret";
import { getConfig, resetConfigForTests } from "@/lib/server/config";

const ENV_KEYS = ["MAIL_SECRET_KEY", "STUDIO_SESSION_SECRET", "STUDIO_PASSWORD", "VERCEL"] as const;
const saved: Record<string, string | undefined> = {};
for (const k of ENV_KEYS) saved[k] = process.env[k];

function setEnv(values: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>>) {
  for (const k of ENV_KEYS) {
    const v = values[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetConfigForTests();
}

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  resetConfigForTests();
});

describe("메일 비밀번호 암호화 (AES-256-GCM)", () => {
  it("암호화 왕복: 원문이 저장 값에 나오지 않고 같은 값으로 풀린다", () => {
    setEnv({ MAIL_SECRET_KEY: "test-mail-secret-key-0123456789" });
    const password = "abcd efgh ijkl mnop 비밀";
    const a = encryptSecret(password);
    const b = encryptSecret(password);
    expect(a).not.toContain(password);
    expect(a).not.toContain(Buffer.from(password).toString("base64"));
    expect(a.split(".")).toHaveLength(5);
    expect(a.startsWith("v1.")).toBe(true);
    expect(a).not.toBe(b); // IV 가 매번 다르다
    expect(decryptSecret(a)).toBe(password);
    expect(decryptSecret(b)).toBe(password);
  });

  it("변조 감지: 암호문·태그·IV 한 글자만 바뀌어도 TAMPERED", () => {
    setEnv({ MAIL_SECRET_KEY: "test-mail-secret-key-0123456789" });
    const enc = encryptSecret("app-password-16ch");
    const parts = enc.split(".");
    for (const i of [2, 3, 4]) {
      const p = [...parts];
      const s = p[i]!;
      p[i] = (s[0] === "A" ? "B" : "A") + s.slice(1);
      expect(() => decryptSecret(p.join("."))).toThrowError(MailSecretError);
      try {
        decryptSecret(p.join("."));
      } catch (err) {
        expect((err as MailSecretError).reason).toBe("TAMPERED");
      }
    }
    expect(() => decryptSecret("garbage")).toThrowError(/바뀌었어요/);
  });

  it("키가 바뀌면 KEY_CHANGED (변조와 구분)", () => {
    setEnv({ MAIL_SECRET_KEY: "first-key-aaaaaaaaaaaaaaaaaaaaaa" });
    const enc = encryptSecret("pw-1234");
    setEnv({ MAIL_SECRET_KEY: "second-key-bbbbbbbbbbbbbbbbbbbbbb" });
    try {
      decryptSecret(enc);
      throw new Error("풀리면 안 됨");
    } catch (err) {
      expect(err).toBeInstanceOf(MailSecretError);
      expect((err as MailSecretError).reason).toBe("KEY_CHANGED");
    }
  });

  it("키 재료 우선순위: MAIL_SECRET_KEY > STUDIO_SESSION_SECRET > 접근 비밀번호 > 로컬 키 파일", () => {
    setEnv({ MAIL_SECRET_KEY: "m-key", STUDIO_SESSION_SECRET: "s-key", STUDIO_PASSWORD: "pw" });
    expect(getMailKey()!.source).toBe("MAIL_SECRET_KEY");
    setEnv({ STUDIO_SESSION_SECRET: "s-key", STUDIO_PASSWORD: "pw" });
    expect(getMailKey()!.source).toBe("STUDIO_SESSION_SECRET");
    setEnv({ STUDIO_PASSWORD: "pw" });
    expect(getMailKey()!.source).toBe("STUDIO_PASSWORD");
    setEnv({});
    const file = path.join(getConfig().dataDir, "mail-secret.key");
    fs.rmSync(file, { force: true });
    expect(getMailKey({ create: false })).toBeNull();
    const k = getMailKey();
    expect(k!.source).toBe("key-file");
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    // 같은 파일을 다시 읽으면 같은 키
    expect(getMailKey()!.kid).toBe(k!.kid);
  });

  it("Vercel 에서 비밀값이 하나도 없으면 저장을 거절한다(관리자 사유)", () => {
    setEnv({ VERCEL: "1" });
    expect(getMailKey()).toBeNull();
    expect(() => requireMailKey()).toThrowError(/MAIL_SECRET_KEY/);
    try {
      requireMailKey();
    } catch (err) {
      expect((err as { code: string }).code).toBe("MAIL_KEY_MISSING");
    }
    setEnv({ VERCEL: "1", STUDIO_SESSION_SECRET: "prod-session-secret" });
    expect(getMailKey()!.source).toBe("STUDIO_SESSION_SECRET");
  });
});
