import "server-only";
import { AppError } from "@/lib/server/errors";
import { errorResponse } from "@/lib/server/http";
import { errorField } from "./validate";

/**
 * 칸 검증 오류(applicationError)를 { error: { code, message, issues: [{ path: [칸], message }] } } 로 돌려준다.
 * issues 는 zod 오류와 같은 모양이라 화면은 path[0] 으로 어느 칸인지 안다. 다른 오류는 그대로 던진다(apiRoute 가 처리).
 */
export async function withFieldErrors(fn: () => Response | Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    const field = errorField(err);
    if (field && err instanceof AppError) {
      return errorResponse(err.status, err.code, err.message, null, { issues: [{ path: [field], message: err.message }] });
    }
    throw err;
  }
}
