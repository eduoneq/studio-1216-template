import { AppError } from "@/lib/server/errors";
import { LinkError, normalizeLinks } from "@/lib/guests/links";

/**
 * 출연 신청 검증 — 이 앱의 신청 화면(/interview), 출연 안내 페이지의 공개 신청(/api/public/apply),
 * 담당자 대신 입력이 같은 규칙을 쓴다.
 */
export interface ApplicationInput {
  name: string;
  /** 연락처(전화번호 위주). 예전 신청 화면은 이메일을 여기에 넣었다 → 이메일 칸이 비어 있으면 옮긴다 */
  contact: string;
  email?: string;
  organization?: string;
  role?: string;
  topic: string;
  story: string;
  scheduleNote?: string;
  links?: string | readonly string[];
  channelId?: string | null;
  consentPersonal: boolean;
  consentVoice: boolean;
}

export interface CleanApplication {
  name: string;
  contact: string;
  email: string;
  organization: string;
  role: string;
  topic: string;
  story: string;
  scheduleNote: string;
  links: string[];
  channelId: string | null;
}

export type ApplicationField = "name" | "contact" | "email" | "topic" | "story" | "links" | "consentPersonal" | "consentVoice";

/** 검증 오류 — field 로 어느 칸인지 알린다 */
export function applicationError(field: ApplicationField, message: string, code = "VALIDATION"): AppError & { field: ApplicationField } {
  const err = new AppError(code, message, { status: 400 }) as AppError & { field: ApplicationField };
  Object.defineProperty(err, "field", { value: field, enumerable: true });
  return err;
}

export function errorField(err: unknown): ApplicationField | null {
  const f = (err as { field?: unknown } | null)?.field;
  return typeof f === "string" ? (f as ApplicationField) : null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_CHARS_RE = /^[0-9+\-().\s]+$/;

export function isValidEmail(value: string): boolean {
  return value.length <= 120 && EMAIL_RE.test(value);
}

export function isValidPhone(value: string): boolean {
  if (!PHONE_CHARS_RE.test(value)) return false;
  const digits = value.replace(/\D/g, "").length;
  return digits >= 8 && digits <= 15;
}

export function cleanApplication(input: ApplicationInput): CleanApplication {
  const name = input.name.trim().slice(0, 40);
  let contact = input.contact.trim().slice(0, 120);
  let email = (input.email ?? "").trim().slice(0, 120);
  if (!email && contact.includes("@")) {
    email = contact;
    contact = "";
  }
  const topic = input.topic.trim().slice(0, 200);
  const story = input.story.trim().slice(0, 4000);
  if (name.length < 1) throw applicationError("name", "이름을 적어 주세요.");
  if (contact && !isValidPhone(contact)) throw applicationError("contact", "연락처는 전화번호로 적어 주세요(예: 010-1234-5678).");
  if (email && !isValidEmail(email)) throw applicationError("email", "이메일 주소를 확인해 주세요.");
  if (!contact && !email) throw applicationError("contact", "연락처나 이메일 중 하나는 적어 주세요.");
  if (topic.length < 2) throw applicationError("topic", "인터뷰 주제를 적어 주세요.");
  if (story.length < 10) throw applicationError("story", "하고 싶은 이야기를 10자 이상 적어 주세요.");
  let links: string[];
  try {
    links = normalizeLinks(input.links ?? []);
  } catch (err) {
    if (err instanceof LinkError) throw applicationError("links", err.message);
    throw err;
  }
  if (!input.consentPersonal) throw applicationError("consentPersonal", "개인정보 수집·이용에 동의해야 신청할 수 있어요.", "CONSENT_REQUIRED");
  if (!input.consentVoice) throw applicationError("consentVoice", "음성·영상 녹화와 콘텐츠 공개에 동의해야 신청할 수 있어요.", "CONSENT_REQUIRED");
  return {
    name,
    contact,
    email,
    organization: (input.organization ?? "").trim().slice(0, 80),
    role: (input.role ?? "").trim().slice(0, 80),
    topic,
    story,
    scheduleNote: (input.scheduleNote ?? "").trim().slice(0, 500),
    links,
    channelId: input.channelId ?? null,
  };
}
