/**
 * Canonical OpenAPI TypeScript contract re-exports for PlataformaMicro frontend.
 *
 * All R3 backend request/response shapes come exclusively from
 * `packages/contracts/typescript/src/schema.ts` generated from FastAPI OpenAPI.
 */

import type { components, paths } from "../../../../../packages/contracts/typescript/src/schema";

export type ApiSchemas = components["schemas"];
export type ApiPaths = paths;

export type PlanStateEnum = ApiSchemas["PlanStateEnum"];
export type RecommendationStatusEnum = ApiSchemas["RecommendationStatusEnum"];
export type RecommendationMethodEnum = ApiSchemas["RecommendationMethodEnum"];
export type LearningOriginEnum = ApiSchemas["LearningOriginEnum"];
export type ModelAvailabilityStatus = ApiSchemas["ModelAvailabilityStatus"];
export type RiskLevelEnum = ApiSchemas["RiskLevelEnum"];
export type AttemptStatus = ApiSchemas["AttemptStatus"];
export type ActivityType = ApiSchemas["ActivityType"];
export type FeedbackPolicy = ApiSchemas["FeedbackPolicy"];
export type StudyConditionEnum = ApiSchemas["StudyConditionEnum"];
export type KCRelationshipTypeEnum = ApiSchemas["KCRelationshipTypeEnum"];
export type KCRelationshipItem = ApiSchemas["KCRelationshipItem"];
export type KCRelationshipCreateRequest = ApiSchemas["KCRelationshipCreateRequest"];
export type SectionStudyConfigUpdateRequest = ApiSchemas["SectionStudyConfigUpdateRequest"];
export type RelearningStatusSummary = ApiSchemas["RelearningStatusSummary"];

export type ColdStartContext = ApiSchemas["ColdStartContext"];
export type MicrocontentSummary = ApiSchemas["MicrocontentSummary"];
export type RecommendationItemResponse = ApiSchemas["RecommendationItemResponse"];
export type RecommendationStartRequest = ApiSchemas["RecommendationStartRequest"];
export type RecommendationStartResponse = ApiSchemas["RecommendationStartResponse"];
export type CompleteRecommendationResponse = ApiSchemas["CompleteRecommendationResponse"];
export type AdaptationEvaluationResponse = ApiSchemas["AdaptationEvaluationResponse"];
export type EvaluationResultItem = ApiSchemas["EvaluationResultItem"];
export type AdaptationProcessSummary = ApiSchemas["AdaptationProcessSummary"];
export type AttemptEvaluationSummary = ApiSchemas["AttemptEvaluationSummary"];
export type RecommendationTransitionSummary = ApiSchemas["RecommendationTransitionSummary"];
export type RecoverAdaptationResponse = ApiSchemas["RecoverAdaptationResponse"];

export type HorizonPrediction = ApiSchemas["HorizonPrediction"];
export type KCRetentionPrediction = ApiSchemas["KCRetentionPrediction"];
export type StudentRetentionSummaryResponse = ApiSchemas["StudentRetentionSummaryResponse"];

export type VideoEmbedMetadata = ApiSchemas["VideoEmbedMetadata"];
export type MicrocontentDetailResponse = ApiSchemas["MicrocontentDetailResponse"];
export type MicrocontentListItem = ApiSchemas["MicrocontentListItem"];
export type MicrocontentCreateRequest = ApiSchemas["MicrocontentCreateRequest"];
export type MicrocontentUpdateRequest = ApiSchemas["MicrocontentUpdateRequest"];
export type RecordExposureRequest = ApiSchemas["RecordExposureRequest"];
export type RecordExposureResponse = ApiSchemas["RecordExposureResponse"];

export type QuestionOptionPublic = ApiSchemas["QuestionOptionPublic"];
export type StudentQuestionItem = ApiSchemas["StudentQuestionItem"];
export type StudentActivityDetail = ApiSchemas["StudentActivityDetail"];
export type StartAttemptRequest = ApiSchemas["StartAttemptRequest"];
export type StartAttemptResponse = ApiSchemas["StartAttemptResponse"];
export type SubmitAnswerRequest = ApiSchemas["SubmitAnswerRequest"];
export type AnswerFeedback = ApiSchemas["AnswerFeedback"];
export type SubmitAnswerResponse = ApiSchemas["SubmitAnswerResponse"];
export type SubmitAttemptResponse = ApiSchemas["SubmitAttemptResponse"];
export type AttemptQuestionReview = ApiSchemas["AttemptQuestionReview"];
export type KCResultSummary = ApiSchemas["KCResultSummary"];
export type AttemptResultsResponse = ApiSchemas["AttemptResultsResponse"];

export type StudentCourseItem = ApiSchemas["StudentCourseItem"];
export type StudentCourseCard = ApiSchemas["StudentCourseCard"];
export type UpcomingReviewItem = ApiSchemas["UpcomingReviewItem"];
export type StudentActivityListItem = ApiSchemas["StudentActivityListItem"];
export type ContractStudentAnalyticsSummary = ApiSchemas["StudentAnalyticsSummary"];
export type ContractStudentDashboardResponse = ApiSchemas["StudentDashboardResponse"];

export type ScoreEvolutionItem = ApiSchemas["ScoreEvolutionItem"];
export type KCObservedMetrics = ApiSchemas["KCObservedMetrics"];
export type KCPredictiveEstimate = ApiSchemas["KCPredictiveEstimate"];
export type StudentKCMasteryProgress = ApiSchemas["StudentKCMasteryProgress"];
export type StudentProgressActivityHistory = ApiSchemas["StudentProgressActivityHistory"];
export type StudentProgressDetailResponse = ApiSchemas["StudentProgressDetailResponse"];

// R3.5A Teacher Analytics & Activity Results Contracts
export type ProficiencyDistributionItem = ApiSchemas["ProficiencyDistributionItem"];
export type TeacherStudentQuickItem = ApiSchemas["TeacherStudentQuickItem"];
export type TeacherSectionSummary = ApiSchemas["TeacherSectionSummary"];
export type TeacherObservedSummary = ApiSchemas["TeacherObservedSummary"];
export type RetentionBandDistribution = ApiSchemas["RetentionBandDistribution"];
export type TeacherPredictiveSummary = ApiSchemas["TeacherPredictiveSummary"];
export type AdaptiveRecommendationsStatusSummary =
  ApiSchemas["AdaptiveRecommendationsStatusSummary"];
export type TopRecommendedKCItem = ApiSchemas["TopRecommendedKCItem"];
export type NoContentAvailableKCItem = ApiSchemas["NoContentAvailableKCItem"];
export type AdaptiveCycleSummary = ApiSchemas["AdaptiveCycleSummary"];
export type TeacherDashboardResponse = ApiSchemas["TeacherDashboardResponse"];

export type TeacherKCDetailItem = ApiSchemas["TeacherKCDetailItem"];
export type TeacherUnitItem = ApiSchemas["TeacherUnitItem"];
export type TeacherCourseDetail = ApiSchemas["TeacherCourseDetail"];

export type TeacherStudentPredictiveSnapshot =
  ApiSchemas["TeacherStudentPredictiveSnapshot"];
export type TeacherStudentRecord = ApiSchemas["TeacherStudentRecord"];
export type TeacherStudentKCDetail = ApiSchemas["TeacherStudentKCDetail"];
export type TeacherStudentActivityHistoryItem =
  ApiSchemas["TeacherStudentActivityHistoryItem"];
export type TeacherStudentRecommendationItem =
  ApiSchemas["TeacherStudentRecommendationItem"];
export type TeacherStudentObservedSummary = ApiSchemas["TeacherStudentObservedSummary"];
export type TeacherStudentDetailResponse = ApiSchemas["TeacherStudentDetailResponse"];

export type TeacherAiInsight = ApiSchemas["TeacherAiInsight"];
export type SectionReportsMetric = ApiSchemas["SectionReportsMetric"];
export type HeatmapKCItem = ApiSchemas["HeatmapKCItem"];
export type HeatmapStudentRow = ApiSchemas["HeatmapStudentRow"];
export type HeatmapData = ApiSchemas["HeatmapData"];
export type TeacherKCObservedMetrics = ApiSchemas["TeacherKCObservedMetrics"];
export type TeacherKCPredictiveSummary = ApiSchemas["TeacherKCPredictiveSummary"];
export type KCPerformanceItem = ApiSchemas["KCPerformanceItem"];
export type TeacherQuestionErrorMetric = ApiSchemas["TeacherQuestionErrorMetric"];
export type ScoreDistributionBucket = ApiSchemas["ScoreDistributionBucket"];
export type GrowthTrajectoryItem = ApiSchemas["GrowthTrajectoryItem"];
export type ActivityTypeBreakdownItem = ApiSchemas["ActivityTypeBreakdownItem"];
export type TeacherReportsResponse = ApiSchemas["TeacherReportsResponse"];

export type SectionResultMetric = ApiSchemas["SectionResultMetric"];
export type QuestionResultMetric = ApiSchemas["QuestionResultMetric"];
export type KCResultMetric = ApiSchemas["KCResultMetric"];
export type StudentAttemptSummary = ApiSchemas["StudentAttemptSummary"];
export type ActivityResultsResponse = ApiSchemas["ActivityResultsResponse"];

// R4.3 Inline Document Generation & Manual Question Authoring Contracts
export type InlineExtractionSummary = ApiSchemas["InlineExtractionSummary"];
export type InlineGenerationJobResponse = ApiSchemas["InlineGenerationJobResponse"];
export type TextGenerationRequest = ApiSchemas["TextGenerationRequest"];
export type ManualQuestionCreateRequest = ApiSchemas["ManualQuestionCreateRequest"];
export type ManualQuestionUpdateRequest = ApiSchemas["ManualQuestionUpdateRequest"];
