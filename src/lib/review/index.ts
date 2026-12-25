import "server-only";
import { draftKeyQuotesItem, draftQuestionsItem, draftSummaryItem } from "./items/drafts";
import { editCutListItem, editShortformItem, editTextsItem } from "./items/edit";
import { researchQuestionsItem, researchReportItem } from "./items/research";
import { preInterviewNotesItem } from "./items/pre-interview";
import { scriptDraftItem } from "./items/script";
import { cutSubtitleItem, originalSubtitleItem } from "./items/subtitles";
import { registerReviewItem } from "./registry";

/**
 * ⑥ 검수·내보내기 — 등록된 항목. API 는 이 파일을 거쳐 등록부를 쓴다.
 * 다른 단계의 항목은 아래에 registerReviewItem(…) 한 줄씩 덧붙인다 (docs/features/review.md).
 */
registerReviewItem(researchReportItem);
registerReviewItem(researchQuestionsItem);
registerReviewItem(draftSummaryItem);
registerReviewItem(draftKeyQuotesItem);
registerReviewItem(draftQuestionsItem);
registerReviewItem(editCutListItem);
registerReviewItem(editShortformItem);
registerReviewItem(editTextsItem);
registerReviewItem(originalSubtitleItem);
registerReviewItem(cutSubtitleItem);
registerReviewItem(preInterviewNotesItem);
registerReviewItem(scriptDraftItem);

export { getReviewItem, listReviewItems, registerReviewItem, reviewItems, unregisterReviewItem } from "./registry";
export type { ReviewEntry, ReviewFile, ReviewItem } from "./registry";
export { copyReviewItem, getReviewOverview, saveReviewBundle, saveReviewItem } from "./service";
export { listApprovedQuotesForVisuals, type ApprovedQuoteForVisuals } from "./visuals";
