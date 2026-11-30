"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiClientError } from "@/lib/api/client";
import { extractErrorMessage } from "@/lib/api/learning";
import { startRecommendation } from "@/lib/api/recommendations";
import {
  buildLearnNavigationUrl,
  formatStartConflictMessage,
} from "@/lib/student-plan";
import { RECOMMENDATIONS_CHANGED_EVENT } from "@/lib/review-announcements";

interface UseStartRecommendationOptions {
  onConflictRefresh?: () => Promise<void> | void;
}

export function useStartRecommendation(
  options: UseStartRecommendationOptions = {}
) {
  const router = useRouter();
  const { onConflictRefresh } = options;
  const inFlightRef = useRef<string | null>(null);

  const [startingRecommendationId, setStartingRecommendationId] = useState<
    string | null
  >(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);

  const clearNotices = useCallback(() => {
    setStartError(null);
    setConflictNotice(null);
  }, []);

  const handleStartRecommendation = useCallback(
    async (recommendationId: string) => {
      if (!recommendationId || inFlightRef.current) {
        return;
      }

      inFlightRef.current = recommendationId;
      setStartingRecommendationId(recommendationId);
      setStartError(null);
      setConflictNotice(null);

      let navigated = false;
      try {
        const idempotencyKey =
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : undefined;
        const result = await startRecommendation(
          recommendationId,
          idempotencyKey
        );
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event(RECOMMENDATIONS_CHANGED_EVENT));
        }
        navigated = true;
        router.push(buildLearnNavigationUrl(result));
      } catch (err: unknown) {
        if (err instanceof ApiClientError && err.status === 409) {
          setConflictNotice(
            formatStartConflictMessage(err.code, err.message)
          );
          if (onConflictRefresh) {
            await onConflictRefresh();
          }
        } else {
          setStartError(
            extractErrorMessage(
              err,
              "No pudimos abrir este repaso en este momento. Intenta nuevamente."
            )
          );
        }
      } finally {
        inFlightRef.current = null;
        if (!navigated) {
          setStartingRecommendationId(null);
        }
      }
    },
    [onConflictRefresh, router]
  );

  return {
    startingRecommendationId,
    startError,
    conflictNotice,
    clearNotices,
    handleStartRecommendation,
  };
}
