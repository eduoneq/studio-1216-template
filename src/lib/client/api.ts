"use client";

/**
 * 브라우저 → API 호출 헬퍼. 서버 오류 본문 { error: { code, message, detail } } 를 ApiError 로 변환한다.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: string | null;
  readonly issues: unknown;
  constructor(status: number, code: string, message: string, detail: string | null = null, issues?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.issues = issues;
  }
}

async function toApiError(res: Response): Promise<ApiError> {
  let body: { error?: { code?: string; message?: string; detail?: string; issues?: unknown } } | null = null;
  try {
    body = await res.json();
  } catch {
    /* 본문 없음 */
  }
  if (res.status === 401 && typeof window !== "undefined" && body?.error?.code === "UNAUTHORIZED") {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    // 세션 만료: 클라이언트 캐시를 모두 버리도록 전체 페이지 이동이 의도된 동작
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = `/login?next=${next}`;
  }
  return new ApiError(
    res.status,
    body?.error?.code ?? `HTTP_${res.status}`,
    body?.error?.message ?? "요청을 처리하지 못했어요.",
    body?.error?.detail ?? (body?.error?.message ? null : `HTTP ${res.status}`),
    body?.error?.issues,
  );
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(path, {
      ...rest,
      headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(headers ?? {}) },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
      credentials: "same-origin",
    });
  } catch (err) {
    throw new ApiError(0, "NETWORK", "서버에 연결하지 못했어요. 네트워크 상태를 확인해 주세요.", (err as Error).message);
  }
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/**
 * XHR 로 원본 파일 업로드 (fetch 는 업로드 진행률을 주지 않는다).
 */
export function uploadFile(
  url: string,
  file: Blob,
  opts: { onProgress?: (loaded: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) opts.onProgress?.(e.loaded, e.total);
    };
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body);
      else {
        const err = (body as { error?: { code?: string; message?: string; detail?: string } } | null)?.error;
        reject(new ApiError(xhr.status, err?.code ?? `HTTP_${xhr.status}`, err?.message ?? "녹음을 올리지 못했어요.", err?.detail ?? (err?.message ? null : `HTTP ${xhr.status}`)));
      }
    };
    xhr.onerror = () => reject(new ApiError(0, "NETWORK", "올리는 중에 네트워크가 끊겼어요. 연결을 확인한 뒤 다시 올려 주세요."));
    xhr.onabort = () => reject(new ApiError(0, "ABORTED", "올리기를 취소했어요."));
    opts.signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "알 수 없는 문제가 생겼어요.";
}
