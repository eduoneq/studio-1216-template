import { z } from "zod";
import { apiRoute, json, readJson } from "@/lib/server/http";
import { disconnectMail, getMailStatus, verifyAndSave } from "@/lib/mail/service";

/** 메일 연결 상태 — 비밀번호는 돌려주지 않는다 */
export const GET = apiRoute(async () => json({ mail: getMailStatus() }));

const ConnectBody = z.object({
  provider: z.enum(["gmail", "naver", "daum", "custom"]),
  host: z.string().max(253).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  secure: z.boolean().optional(),
  username: z.string().min(1).max(254),
  password: z.string().min(1).max(256),
  fromName: z.string().max(60).optional(),
});

// 응답 뒤 after() 로 대기 작업을 이어 처리하므로 다른 API 와 같은 300초로 둔다(짧으면 이어 받은 작업이 중간에 잘린다)
export const maxDuration = 300;

/** 연결하고 시험 메일 보내기 — 연결 확인과 시험 메일이 모두 성공해야 저장한다 */
export const POST = apiRoute(async (req) => {
  const body = await readJson(req, ConnectBody, { maxBytes: 16 * 1024 });
  return json({ mail: await verifyAndSave(body) });
});

/** 연결 끊기 — 저장한 연결(비밀번호 포함)을 지운다 */
export const DELETE = apiRoute(async () => json({ mail: disconnectMail() }));
