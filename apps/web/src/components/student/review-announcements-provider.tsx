"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, PlayCircle, Sparkles, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useStartRecommendation } from "@/hooks/use-start-recommendation";
import {
  getStudentRecommendations,
  type RecommendationItemResponse,
} from "@/lib/api/recommendations";
import { useRole } from "@/lib/role-context";
import {
  buildReviewAnnouncementCopy,
  countActiveRecommendations,
  dismissBannerForSession,
  filterActiveRecommendations,
  readBannerDismissed,
  RECOMMENDATIONS_CHANGED_EVENT,
  selectFeaturedAnnouncementRecommendation,
  shouldShowReviewAnnouncementBanner,
} from "@/lib/review-announcements";
import {
  containsForbiddenPedagogicalLanguage,
  mapReasonCode,
  mapRetentionBand,
} from "@/lib/pedagogical-empathy";

interface ReviewAnnouncementsContextValue {
  recommendations: RecommendationItemResponse[];
  activeCount: number;
  hasInProgress: boolean;
  featuredRecommendation: RecommendationItemResponse | null;
  dismissedInSession: boolean;
  isLoading: boolean;
  dismissBanner: () => void;
  refreshRecommendations: () => Promise<void>;
}

const ReviewAnnouncementsContext = createContext<ReviewAnnouncementsContextValue>({
  recommendations: [],
  activeCount: 0,
  hasInProgress: false,
  featuredRecommendation: null,
  dismissedInSession: false,
  isLoading: false,
  dismissBanner: () => {},
  refreshRecommendations: async () => {},
});

export function useStudentReviewAnnouncements() {
  return useContext(ReviewAnnouncementsContext);
}

export function ReviewAnnouncementsProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname() || "";
  const { role, isAuthenticated, currentUser } = useRole();

  const [recommendations, setRecommendations] = useState<RecommendationItemResponse[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [dismissedInSession, setDismissedInSession] = useState(false);
  const lastFetchedUserIdRef = useRef<string | null>(null);
  const previousPathRef = useRef<string>(pathname);

  const isAuthRoute =
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname === "/recovery" ||
    pathname.startsWith("/recovery/");

  const shouldTrack =
    isAuthenticated &&
    role === "student" &&
    !pathname.startsWith("/teacher") &&
    !isAuthRoute;

  useEffect(() => {
    setDismissedInSession(readBannerDismissed());
  }, []);

  const refreshRecommendations = useCallback(async () => {
    if (!shouldTrack) {
      return;
    }
    setIsLoading(true);
    try {
      // Read-only GET: never calls /start, /complete, or /evaluate on mount
      const items = await getStudentRecommendations(false);
      setRecommendations(filterActiveRecommendations(items));
    } catch {
      // Non-blocking: sidebar/banner fail silently on transient errors
    } finally {
      setIsLoading(false);
    }
  }, [shouldTrack]);

  useEffect(() => {
    if (!shouldTrack) {
      if (!isAuthenticated || role !== "student") {
        setRecommendations([]);
        lastFetchedUserIdRef.current = null;
      }
      return;
    }

    const uid = currentUser?.id ?? "__authenticated__";
    const cameFromFocusedFlow =
      previousPathRef.current.startsWith("/learn") ||
      previousPathRef.current.startsWith("/quiz");

    if (lastFetchedUserIdRef.current !== uid || cameFromFocusedFlow) {
      lastFetchedUserIdRef.current = uid;
      void refreshRecommendations();
    }
    previousPathRef.current = pathname;
  }, [shouldTrack, isAuthenticated, role, currentUser?.id, pathname, refreshRecommendations]);

  useEffect(() => {
    if (!shouldTrack || typeof window === "undefined") return;
    const handleChanged = () => {
      void refreshRecommendations();
    };
    window.addEventListener(RECOMMENDATIONS_CHANGED_EVENT, handleChanged);
    return () => {
      window.removeEventListener(RECOMMENDATIONS_CHANGED_EVENT, handleChanged);
    };
  }, [shouldTrack, refreshRecommendations]);

  const dismissBanner = useCallback(() => {
    dismissBannerForSession();
    setDismissedInSession(true);
  }, []);

  const activeCount = useMemo(
    () => countActiveRecommendations(recommendations),
    [recommendations],
  );
  const hasInProgress = useMemo(
    () => recommendations.some((r) => r.status === "in_progress"),
    [recommendations],
  );
  const featuredRecommendation = useMemo(
    () => selectFeaturedAnnouncementRecommendation(recommendations),
    [recommendations],
  );

  const value = useMemo<ReviewAnnouncementsContextValue>(
    () => ({
      recommendations,
      activeCount,
      hasInProgress,
      featuredRecommendation,
      dismissedInSession,
      isLoading,
      dismissBanner,
      refreshRecommendations,
    }),
    [
      recommendations,
      activeCount,
      hasInProgress,
      featuredRecommendation,
      dismissedInSession,
      isLoading,
      dismissBanner,
      refreshRecommendations,
    ],
  );

  return (
    <ReviewAnnouncementsContext.Provider value={value}>
      {children}
    </ReviewAnnouncementsContext.Provider>
  );
}

export function StudentReviewAnnouncementBanner() {
  const pathname = usePathname() || "";
  const { role } = useRole();
  const {
    activeCount,
    hasInProgress,
    featuredRecommendation,
    dismissedInSession,
    dismissBanner,
    refreshRecommendations,
  } = useStudentReviewAnnouncements();

  const {
    startingRecommendationId,
    startError,
    conflictNotice,
    handleStartRecommendation,
  } = useStartRecommendation({
    onConflictRefresh: refreshRecommendations,
  });

  const effectiveRole = pathname.startsWith("/teacher") ? "teacher" : role;
  const visible = shouldShowReviewAnnouncementBanner({
    pathname,
    role: effectiveRole,
    activeCount,
    hasInProgress,
    dismissedInSession,
  });

  if (!visible || !featuredRecommendation) {
    return null;
  }

  const copy = buildReviewAnnouncementCopy(featuredRecommendation, activeCount, {
    mapReasonCode,
    mapRetentionBand,
    containsForbiddenPedagogicalLanguage,
  });
  const isStarting = startingRecommendationId === featuredRecommendation.id;

  return (
    <aside
      aria-label="Anuncio de repaso sugerido"
      className="w-full border-b border-teal-200/80 bg-gradient-to-r from-teal-50/90 via-white to-sky-50/70 px-4 sm:px-6 lg:px-8 py-3"
    >
      <div className="max-w-7xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-[#0A635F] text-white flex items-center justify-center shrink-0 mt-0.5 shadow-2xs">
            {copy.isInProgress ? (
              <PlayCircle className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="outline"
                className="text-[10px] font-bold bg-teal-100/80 text-teal-900 border-teal-300"
              >
                {copy.badgeLabel}
              </Badge>
              <span className="text-[11px] font-semibold text-teal-800">
                {copy.countLabel}
              </span>
            </div>
            <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">
              {copy.headline}
            </p>
            <p className="text-[11px] sm:text-xs text-slate-600 line-clamp-2">
              {copy.description}
            </p>
            {(startError || conflictNotice) && (
              <p className="text-[11px] font-medium text-amber-800 pt-0.5">
                {conflictNotice || startError}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 pl-12 md:pl-0">
          <Button
            type="button"
            size="sm"
            disabled={isStarting}
            onClick={() => handleStartRecommendation(featuredRecommendation.id)}
            className="bg-[#0A635F] hover:bg-[#0B2D34] text-white font-semibold rounded-xl text-xs h-9 px-3.5 gap-1.5 shadow-2xs"
          >
            <span>{isStarting ? "Abriendo..." : copy.ctaLabel}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Button>

          {activeCount > 1 && pathname !== "/recommendations" && (
            <Link
              href="/recommendations"
              className="text-xs font-semibold text-teal-800 hover:text-teal-950 px-2.5 py-2 rounded-xl hover:bg-teal-100/60 transition-colors"
            >
              Ver plan ({activeCount})
            </Link>
          )}

          <button
            type="button"
            onClick={dismissBanner}
            aria-label="Ocultar aviso durante esta sesión"
            title="Ocultar aviso durante esta sesión"
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}
