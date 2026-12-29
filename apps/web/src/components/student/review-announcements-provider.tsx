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
import {
  isControlStudyCondition,
  STUDY_CONDITION_CHANGED_EVENT,
  type StudyCondition,
} from "@/lib/study-condition";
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
  studyCondition: StudyCondition;
  isControlGroup: boolean;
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
  studyCondition: "experimental",
  isControlGroup: false,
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
  const [studyCondition, setStudyCondition] = useState<StudyCondition>("experimental");
  const lastFetchedUserIdRef = useRef<string | null>(null);
  const previousPathRef = useRef<string>(pathname);
  const isControlGroup = isControlStudyCondition(studyCondition);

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
    if (!shouldTrack || isControlGroup) {
      if (isControlGroup) {
        setRecommendations([]);
      }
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
  }, [shouldTrack, isControlGroup]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleStudyCondition = (event: Event) => {
      const detail = (event as CustomEvent<StudyCondition | undefined>).detail;
      if (
        detail === "experimental" ||
        detail === "control_no_platform" ||
        detail === "control_static"
      ) {
        setStudyCondition(detail);
        if (isControlStudyCondition(detail)) {
          setRecommendations([]);
        }
      }
    };
    window.addEventListener(STUDY_CONDITION_CHANGED_EVENT, handleStudyCondition);
    return () => {
      window.removeEventListener(STUDY_CONDITION_CHANGED_EVENT, handleStudyCondition);
    };
  }, []);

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
      studyCondition,
      isControlGroup,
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
      studyCondition,
      isControlGroup,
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
    isControlGroup,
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
  const visible =
    !isControlGroup &&
    shouldShowReviewAnnouncementBanner({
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
      className="w-full border-b border-teal-200/80 bg-teal-50/75 px-4 sm:px-6 lg:px-8 py-2"
    >
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="h-7 w-7 rounded-lg bg-nexo-primary text-white flex items-center justify-center shrink-0">
            {copy.isInProgress ? (
              <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </div>
          <p className="text-xs font-semibold text-slate-900 truncate">
            {copy.headline}
          </p>
          {activeCount > 1 && (
            <Badge
              variant="outline"
              className="hidden sm:inline-flex text-[10px] font-semibold bg-white text-teal-800 border-teal-200 shrink-0"
            >
              {copy.countLabel}
            </Badge>
          )}
          {(startError || conflictNotice) && (
            <span className="hidden md:inline text-[11px] font-medium text-amber-800 truncate">
              · {conflictNotice || startError}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isStarting}
            onClick={() => handleStartRecommendation(featuredRecommendation.id)}
            className="border-teal-300 bg-white hover:bg-teal-50 text-teal-900 font-semibold rounded-lg text-xs h-8 px-2.5 gap-1"
          >
            <span>{isStarting ? "Abriendo..." : copy.ctaLabel}</span>
            <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </Button>

          {activeCount > 1 && (
            <Link
              href="/recommendations"
              className="hidden sm:inline-flex text-xs font-medium text-teal-800 hover:text-teal-950 px-2 py-1 rounded-lg hover:bg-teal-100/60 transition-colors"
            >
              Ver plan
            </Link>
          )}

          <button
            type="button"
            onClick={dismissBanner}
            aria-label="Ocultar aviso durante esta sesión"
            title="Ocultar aviso durante esta sesión"
            className="p-1.5 text-slate-600 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors min-h-[32px] min-w-[32px] flex items-center justify-center"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </aside>
  );
}
