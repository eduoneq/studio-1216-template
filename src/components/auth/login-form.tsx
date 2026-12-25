"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/client/api";
import { safeNextPath } from "@/lib/client/safe-next";

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  return (
    <form
      className="grid gap-5"
      onSubmit={async (e) => {
        e.preventDefault();
        setLoading(true);
        setError(null);
        let failed = false;
        try {
          await api("/api/auth/login", { method: "POST", json: { password } });
          // 돌아갈 주소는 같은 출처의 경로만 (역슬래시·제어 문자·다른 출처 → "/")
          router.replace(safeNextPath(params.get("next"), window.location.origin));
          router.refresh();
        } catch (err) {
          failed = true;
          setError(errorMessage(err));
        } finally {
          setLoading(false);
          // 실패하면 비밀번호 칸으로 돌아가 바로 다시 입력할 수 있게 한다 (오류 문구는 Field 가 role=alert 로 읽어 준다)
          if (failed) {
            inputRef.current?.focus();
            inputRef.current?.select();
          }
        }
      }}
    >
      <Field label="접근 비밀번호" htmlFor="password" error={error}>
        <Input
          ref={inputRef}
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="h-11 text-md"
          autoFocus
          required
          aria-invalid={Boolean(error)}
        />
      </Field>
      <Button type="submit" size="lg" className="text-md" loading={loading}>
        로그인
      </Button>
    </form>
  );
}
