import { describe, expect, it } from "vitest";
import { PHONE_PATTERN, replaceContacts } from "@/lib/privacy/contacts";
import { redactContacts as redactResearch } from "@/lib/research/shared";
import { redactContacts as redactScript } from "@/lib/script/shared";
import { maskContacts } from "@/lib/pre-interview/shared";

const LABELS = { email: "[E]", phone: "[P]" };

/** 연락처로 보고 가려야 하는 표기 */
const PHONES = [
  "010-1234-5678",
  "01012345678",
  "010 1234 5678",
  "010.1234.5678",
  "02-123-4567",
  "(02) 123-4567",
  "(02)123-4567",
  "053) 123-4567",
  "031-555-1234",
  "070-1234-5678",
  "0505-123-4567",
  "+82 10-1234-5678",
  "+82 10 1234 5678",
  "+82-10-1234-5678",
  "+821012345678",
  "+82 (0)2 123 4567",
  "+82 2-123-4567",
  "1588-1234",
  "1644 5678",
];

/** 연락처가 아닌 숫자 — 그대로 남아야 한다 */
const NOT_PHONES = [
  "2026-12-23",
  "3,500원",
  "2025년 4월",
  "사업자 123-45-67890",
  "주문번호 2024123456789",
  "1999 2026",
];

describe("연락처 정규식 하나 — privacy/contacts", () => {
  it.each(PHONES)("%s 를 전화번호로 본다", (phone) => {
    expect(replaceContacts(`연락 ${phone} 로 주세요`, LABELS)).toBe("연락 [P] 로 주세요");
  });

  it.each(NOT_PHONES)("%s 는 그대로 둔다", (text) => {
    expect(replaceContacts(text, LABELS)).toBe(text);
  });

  it("이메일을 가린다", () => {
    expect(replaceContacts("메일 kim.dae@shop.co.kr 또는 a_b+c@x.io", LABELS)).toBe("메일 [E] 또는 [E]");
  });

  it("전역 정규식이라 여러 번 불러도 결과가 같다(lastIndex 남지 않음)", () => {
    const t = "010-1111-2222 와 02-333-4444";
    expect(replaceContacts(t, LABELS)).toBe("[P] 와 [P]");
    expect(replaceContacts(t, LABELS)).toBe("[P] 와 [P]");
    expect(PHONE_PATTERN.lastIndex).toBe(0);
  });
});

describe("리서치·원고·사전 인터뷰가 같은 규칙으로 가린다", () => {
  const text = "연락 +82 10-1234-5678, (02) 123-4567, haneul@example.com 2026년 3월 12일";

  it("세 모듈 모두 +82 휴대폰과 괄호 지역번호를 놓치지 않는다", () => {
    for (const out of [redactResearch(text), redactScript(text), maskContacts(text)]) {
      expect(out).not.toMatch(/1234-5678|123-4567|@/);
      expect(out).toContain("2026년 3월 12일");
    }
  });

  it("모듈마다 표시만 다르다", () => {
    expect(redactResearch(text)).toBe("연락 (연락처 가림), (연락처 가림), (이메일 가림) 2026년 3월 12일");
    expect(redactScript(text)).toBe("연락 [연락처], [연락처], [이메일] 2026년 3월 12일");
    expect(maskContacts(text)).toBe("연락 [연락처], [연락처], [이메일] 2026년 3월 12일");
  });
});
