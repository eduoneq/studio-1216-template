import { apiRoute, json } from "@/lib/server/http";
import { sendTestMail } from "@/lib/mail/service";

// 응답 뒤 after() 로 대기 작업을 이어 처리하므로 다른 API 와 같은 300초로 둔다(짧으면 이어 받은 작업이 중간에 잘린다)
export const maxDuration = 300;

/** 저장된 연결로 시험 메일 (보내는 주소로) */
export const POST = apiRoute(async () => json({ mail: await sendTestMail() }));
