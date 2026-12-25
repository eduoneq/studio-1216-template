import "server-only";
import path from "node:path";
import { getConfig } from "@/lib/server/config";

/**
 * 화면에 보이는 오류 상세(errorDetail)에서 서버의 절대 경로를 지운다.
 *  - 알려진 파일(입력·출력)의 절대 경로 → 파일 이름만
 *  - 그 밖의 DATA_DIR 아래 경로 → DATA_DIR 기준 상대 경로, DATA_DIR 자체 → "DATA_DIR"
 * FFmpeg 의 stderr·파일 시스템 오류 메시지에는 입력 파일의 절대 경로가 그대로 들어 있다.
 */
export function redactServerPaths(text: string, files: Array<string | null | undefined> = []): string {
  let out = text;
  for (const f of files) {
    if (f) out = out.split(f).join(path.basename(f));
  }
  const dataDir = path.resolve(getConfig().dataDir);
  out = out.split(dataDir + path.sep).join("").split(dataDir).join("DATA_DIR");
  return out;
}
