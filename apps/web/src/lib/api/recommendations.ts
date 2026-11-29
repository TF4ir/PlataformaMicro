/**
 * Adaptive Spaced Repetition Recommendations & Retention Inference API Client
 * Connects Next.js web application to FastAPI /api/v1/students/me endpoints.
 * All contract payloads are sourced from packages/contracts/typescript/src/schema.ts.
 */

import { apiFetch } from "./client";
import type {
  AdaptationEvaluationResponse,
  CompleteRecommendationResponse,
  EvaluationResultItem,
  HorizonPrediction,
  KCRetentionPrediction,
  MicrocontentSummary,
  ModelAvailabilityStatus,
  RecommendationItemResponse,
  RecommendationMethodEnum,
  RecommendationStartRequest,
  RecommendationStartResponse,
  RecommendationStatusEnum,
  RiskLevelEnum,
  StudentRetentionSummaryResponse,
} from "./contracts";

export type RecommendationStatus = RecommendationStatusEnum;
export type RecommendationMethod = RecommendationMethodEnum;
export type RiskLevel = RiskLevelEnum;

export type {
  AdaptationEvaluationResponse,
  CompleteRecommendationResponse,
  EvaluationResultItem,
  HorizonPrediction,
  KCRetentionPrediction,
  MicrocontentSummary,
  ModelAvailabilityStatus,
  RecommendationItemResponse,
  RecommendationStartRequest,
  RecommendationStartResponse,
  StudentRetentionSummaryResponse,
};

export interface GetRecommendationsOptions extends RequestInit {
  includeExpired?: boolean;
}

export async function getStudentRetention(
  tau: number = 0.650,
  kcId?: string,
  options?: RequestInit
): Promise<StudentRetentionSummaryResponse> {
  const query = new URLSearchParams();
  query.set("tau", tau.toString());
  if (kcId) query.set("knowledge_component_id", kcId);

  return apiFetch<StudentRetentionSummaryResponse>(
    `/api/v1/students/me/retention?${query.toString()}`,
    { method: "GET", ...(options || {}) },
    "student"
  );
}

export async function getStudentRecommendations(
  includeCompleted: boolean = false,
  options?: GetRecommendationsOptions
): Promise<RecommendationItemResponse[]> {
  const { includeExpired = false, ...fetchOptions } = options || {};
  const query = new URLSearchParams();
  if (includeCompleted) query.set("include_completed", "true");
  if (includeExpired) query.set("include_expired", "true");

  const qs = query.toString();
  return apiFetch<RecommendationItemResponse[]>(
    `/api/v1/students/me/recommendations${qs ? `?${qs}` : ""}`,
    { method: "GET", cache: "no-store", ...fetchOptions },
    "student"
  );
}

export async function startRecommendation(
  recommendationId: string,
  idempotencyKey?: string,
  options?: RequestInit
): Promise<RecommendationStartResponse> {
  const payload: RecommendationStartRequest = idempotencyKey
    ? { idempotency_key: idempotencyKey }
    : {};

  return apiFetch<RecommendationStartResponse>(
    `/api/v1/students/me/recommendations/${recommendationId}/start`,
    {
      method: "POST",
      body: JSON.stringify(payload),
      ...(options || {}),
    },
    "student"
  );
}

export async function evaluateRecommendations(
  tau: number = 0.650,
  options?: RequestInit
): Promise<AdaptationEvaluationResponse> {
  return apiFetch<AdaptationEvaluationResponse>(
    `/api/v1/students/me/recommendations/evaluate?tau=${tau}`,
    { method: "POST", ...(options || {}) },
    "student"
  );
}

export async function completeRecommendation(
  recommendationId: string,
  options?: RequestInit
): Promise<CompleteRecommendationResponse> {
  return apiFetch<CompleteRecommendationResponse>(
    `/api/v1/students/me/recommendations/${recommendationId}/complete`,
    { method: "POST", ...(options || {}) },
    "student"
  );
}
