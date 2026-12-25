import { apiRoute, json } from "@/lib/server/http";
import { getModelsResponse } from "@/lib/higgsfield/service";

/** 사용할 수 있는 Higgsfield 모델과 설정 여부 (키는 내보내지 않는다) */
export const GET = apiRoute(async () => json(getModelsResponse()));
