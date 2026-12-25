import { customAlphabet } from "nanoid";

// URL·파일명에 안전한 문자만 사용 (경로 탐색 방지)
const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const gen = customAlphabet(alphabet, 16);

export function newId(prefix?: string): string {
  return prefix ? `${prefix}_${gen()}` : gen();
}

const ID_RE = /^(?:[a-z]{1,6}_)?[0-9a-zA-Z]{8,32}$/;

export function isValidId(id: unknown): id is string {
  return typeof id === "string" && ID_RE.test(id);
}
