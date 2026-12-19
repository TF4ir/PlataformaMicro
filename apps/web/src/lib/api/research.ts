/**
 * Research Exports API Client (Zero PII — Ley N.° 29733).
 * Downloads CSV/JSON datasets from FastAPI `/api/v1/research/exports/*`.
 */

import { API_BASE_URL, ApiClientError, apiFetch, getAuthToken } from "@/lib/api/client";
import type { StudyCondition } from "@/lib/study-condition";

export type ResearchExportKind =
  | "interaction-logs"
  | "retention-summary"
  | "recommendations-audit";

export interface ResearchExportParams {
  course_id?: string;
  section_id?: string;
  study_condition?: StudyCondition;
  from_ts?: string;
  to_ts?: string;
}

function buildQuery(params: ResearchExportParams, format: "json" | "csv"): string {
  const qs = new URLSearchParams();
  qs.set("format", format);
  if (params.course_id) qs.set("course_id", params.course_id);
  if (params.section_id) qs.set("section_id", params.section_id);
  if (params.study_condition) qs.set("study_condition", params.study_condition);
  if (params.from_ts) qs.set("from_ts", params.from_ts);
  if (params.to_ts) qs.set("to_ts", params.to_ts);
  return `?${qs.toString()}`;
}

export async function fetchResearchExportJson<T = Record<string, unknown>>(
  kind: ResearchExportKind,
  params: ResearchExportParams = {},
): Promise<T> {
  return apiFetch<T>(
    `/api/v1/research/exports/${kind}${buildQuery(params, "json")}`,
    { cache: "no-store" },
    "teacher",
  );
}

export async function downloadResearchExportCsv(
  kind: ResearchExportKind,
  params: ResearchExportParams = {},
): Promise<string> {
  const token = await getAuthToken();
  if (!token) {
    throw new ApiClientError(
      "Sesión no autenticada para exportar datos.",
      401,
      "UNAUTHENTICATED",
    );
  }

  const url = `${API_BASE_URL}/api/v1/research/exports/${kind}${buildQuery(params, "csv")}`;
  const res = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "text/csv",
    },
    cache: "no-store",
  });

  if (!res.ok) {
    throw new ApiClientError(
      `No se pudo exportar ${kind} (HTTP ${res.status}).`,
      res.status,
    );
  }
  return res.text();
}
