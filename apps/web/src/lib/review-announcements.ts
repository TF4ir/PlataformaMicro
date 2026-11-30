/**
 * Pure presentation & visibility rules for Global Student Review Announcements (R4.4).
 *
 * Intentionally free of React/Next imports so Node's native test runner (`node --test`)
 * can verify route gating, sessionStorage dismissal, active counts, and empathetic copy
 * against `pedagogical-empathy.ts`.
 */

import type { RecommendationItemResponse } from "./api/contracts";
import type {
  ReasonCodeMapping,
  RetentionBandMapping,
} from "./pedagogical-empathy";

export interface PedagogicalEmpathyMappers {
  mapReasonCode: (reasonCode: string | null | undefined) => ReasonCodeMapping;
  mapRetentionBand: (retentionBand: string | null | undefined) => RetentionBandMapping;
  containsForbiddenPedagogicalLanguage: (text: string) => boolean;
}

export const REVIEW_BANNER_DISMISS_STORAGE_KEY =
  "nexo.review_announcement_dismissed_v1";

export const RECOMMENDATIONS_CHANGED_EVENT = "nexo:recommendations-changed";

export function isActiveRecommendationStatus(
  status: string | null | undefined,
): boolean {
  return status === "pending" || status === "delivered" || status === "in_progress";
}

export function filterActiveRecommendations<
  T extends Pick<RecommendationItemResponse, "status" | "expires_at">,
>(recommendations: readonly T[], nowMs: number = Date.now()): T[] {
  return recommendations.filter((rec) => {
    if (!isActiveRecommendationStatus(rec.status)) return false;
    if (rec.expires_at) {
      const expiresMs = Date.parse(rec.expires_at);
      if (Number.isFinite(expiresMs) && expiresMs <= nowMs) {
        return false;
      }
    }
    return true;
  });
}

export function countActiveRecommendations(
  recommendations: readonly Pick<RecommendationItemResponse, "status" | "expires_at">[],
  nowMs: number = Date.now(),
): number {
  return filterActiveRecommendations(recommendations, nowMs).length;
}

export function selectFeaturedAnnouncementRecommendation(
  recommendations: readonly RecommendationItemResponse[],
  nowMs: number = Date.now(),
): RecommendationItemResponse | null {
  const active = filterActiveRecommendations(recommendations, nowMs);
  if (active.length === 0) return null;

  const inProgress = active.find((r) => r.status === "in_progress");
  if (inProgress) return inProgress;

  return [...active].sort(
    (a, b) => (a.priority_rank ?? 99) - (b.priority_rank ?? 99),
  )[0];
}

export interface ReviewBannerVisibilityInput {
  pathname: string;
  role: string | null | undefined;
  activeCount: number;
  hasInProgress: boolean;
  dismissedInSession: boolean;
}

/**
 * Determine whether the contextual top review announcement banner should be rendered.
 * - Never shown to non-students or on teacher/auth/focused routes (/quiz, /learn).
 * - Shown on secondary routes (/courses, /progress, /recommendations, etc.) when activeCount > 0.
 * - Shown on /dashboard ONLY when a review is already `in_progress` to resume cleanly
 *   without visually duplicating the main pending recommendations card in /dashboard.
 */
export function shouldShowReviewAnnouncementBanner({
  pathname,
  role,
  activeCount,
  hasInProgress,
  dismissedInSession,
}: ReviewBannerVisibilityInput): boolean {
  if (role !== "student") return false;
  if (activeCount <= 0 || dismissedInSession) return false;
  if (!pathname || pathname.startsWith("/teacher")) return false;

  if (
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname === "/recovery" ||
    pathname.startsWith("/recovery/") ||
    pathname === "/learn" ||
    pathname.startsWith("/learn/") ||
    pathname === "/quiz" ||
    pathname.startsWith("/quiz/")
  ) {
    return false;
  }

  if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) {
    return hasInProgress;
  }

  return true;
}

export interface ReviewAnnouncementCopy {
  badgeLabel: string;
  headline: string;
  description: string;
  ctaLabel: "Continuar repaso" | "Comenzar repaso";
  countLabel: string;
  isInProgress: boolean;
}

/**
 * Derive 100% empathetic announcement copy strictly from `reason_code` and `retention_band`,
 * never leaking raw backend `decision_reason` strings or alarmist phrases.
 */
export function buildReviewAnnouncementCopy(
  featured: Pick<
    RecommendationItemResponse,
    "knowledge_component_name" | "course_name" | "reason_code" | "retention_band" | "status"
  >,
  activeCount: number,
  empathy: PedagogicalEmpathyMappers,
): ReviewAnnouncementCopy {
  const isInProgress = featured.status === "in_progress";
  const reason = empathy.mapReasonCode(featured.reason_code);
  const band = empathy.mapRetentionBand(featured.retention_band);

  const rawBadgeLabel = isInProgress ? "Repaso en curso" : reason.label || band.badgeLabel;
  const kcTitle = featured.knowledge_component_name?.trim() || "tu tema recomendado";
  const coursePrefix = featured.course_name?.trim() ? `${featured.course_name.trim()} · ` : "";

  const headline = isInProgress
    ? `Retoma tu repaso: ${coursePrefix}${kcTitle}`
    : `${rawBadgeLabel}: ${coursePrefix}${kcTitle}`;

  const baseDesc = isInProgress
    ? "Ya iniciaste esta actividad breve. Retómala cuando estés listo para consolidarla."
    : reason.description || band.copy;

  const safeBadge = empathy.containsForbiddenPedagogicalLanguage(rawBadgeLabel)
    ? "Repaso sugerido"
    : rawBadgeLabel;
  const safeHeadline = empathy.containsForbiddenPedagogicalLanguage(headline)
    ? `Repaso sugerido: ${coursePrefix}${kcTitle}`
    : headline;
  const safeDesc = empathy.containsForbiddenPedagogicalLanguage(baseDesc)
    ? "Te sugerimos un repaso breve para seguir consolidando este concepto a tu ritmo."
    : baseDesc;

  return {
    badgeLabel: safeBadge,
    headline: safeHeadline,
    description: safeDesc,
    ctaLabel: isInProgress ? "Continuar repaso" : "Comenzar repaso",
    countLabel:
      activeCount === 1
        ? "1 repaso sugerido"
        : `${activeCount} repasos sugeridos`,
    isInProgress,
  };
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export function readBannerDismissed(
  storage?: StorageLike | null,
): boolean {
  try {
    const store =
      storage ??
      (typeof window !== "undefined" ? window.sessionStorage : null);
    if (!store) return false;
    return store.getItem(REVIEW_BANNER_DISMISS_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function dismissBannerForSession(
  storage?: StorageLike | null,
): void {
  try {
    const store =
      storage ??
      (typeof window !== "undefined" ? window.sessionStorage : null);
    if (!store) return;
    store.setItem(REVIEW_BANNER_DISMISS_STORAGE_KEY, "1");
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function clearBannerDismissalForSession(
  storage?: StorageLike | null,
): void {
  try {
    const store =
      storage ??
      (typeof window !== "undefined" ? window.sessionStorage : null);
    store?.removeItem?.(REVIEW_BANNER_DISMISS_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
