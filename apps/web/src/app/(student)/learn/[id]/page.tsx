"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Compass,
  Loader2,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SafeVideoEmbed } from "@/components/microcontent/safe-video-embed";
import { PhotosynthesisDiagram } from "@/components/student/photosynthesis-diagram";
import { StudentFlowStepper } from "@/components/student/flow-stepper";
import { cn } from "@/lib/utils";
import { ApiClientError } from "@/lib/api/client";
import { extractErrorMessage } from "@/lib/api/learning";
import {
  getMicrocontent,
  recordExposure,
  type MicrocontentDetailResponse,
  type MicrocontentSectionItem,
} from "@/lib/api/microcontents";
import {
  completeRecommendation,
  getStudentRecommendations,
  startRecommendation,
  type RecommendationItemResponse,
} from "@/lib/api/recommendations";
import {
  resolveContentTitle,
  resolveKnowledgeComponentName,
  selectContentRenderer,
} from "@/lib/data-provenance";
import {
  mapReasonCode,
  mapRetentionBand,
} from "@/lib/pedagogical-empathy";
import {
  formatDurationMinutes,
  formatStartConflictMessage,
} from "@/lib/student-plan";
import {
  buildExposurePayload,
  buildQuizNavigationUrl,
  formatCompleteConflictGuidance,
  normalizeMicrocontentSections,
  resolveLearnCompletionAction,
  resolveLearnFlowContext,
  type CompleteConflictGuidance,
} from "@/lib/student-flow";

interface LearnPageProps {
  params: {
    id: string;
  };
}

interface StoredExposureSession {
  sessionId: string;
  idempotencyKey: string;
  recorded: boolean;
}

function getExposureStorageKey(
  microcontentId: string,
  origin: string,
  recommendationId: string | null
): string {
  return `plataforma_micro:learn_exposure:${microcontentId}:${
    recommendationId ? `rec:${recommendationId}` : `origin:${origin}`
  }`;
}

function getOrCreateExposureSession(storageKey: string): StoredExposureSession {
  if (typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoredExposureSession>;
        if (parsed.sessionId && parsed.idempotencyKey) {
          return {
            sessionId: parsed.sessionId,
            idempotencyKey: parsed.idempotencyKey,
            recorded: Boolean(parsed.recorded),
          };
        }
      }
    } catch {
      // Ignore storage access errors
    }
  }

  const fresh: StoredExposureSession = {
    sessionId:
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    idempotencyKey:
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    recorded: false,
  };

  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(storageKey, JSON.stringify(fresh));
    } catch {
      // Ignore storage write errors
    }
  }
  return fresh;
}

function markExposureSessionRecorded(
  storageKey: string,
  session: StoredExposureSession
): void {
  const updated: StoredExposureSession = { ...session, recorded: true };
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(storageKey, JSON.stringify(updated));
    } catch {
      // Ignore storage write errors
    }
  }
}

export default function MicrolearningLessonPage({ params }: LearnPageProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [referrerPathname, setReferrerPathname] = useState<string | null>(null);
  useEffect(() => {
    if (typeof document !== "undefined" && document.referrer) {
      try {
        setReferrerPathname(new URL(document.referrer).pathname);
      } catch {
        setReferrerPathname(null);
      }
    }
  }, []);

  const flowContext = useMemo(
    () =>
      resolveLearnFlowContext({
        searchParams,
        referrerPathname,
      }),
    [searchParams, referrerPathname]
  );

  const { origin, recommendationId } = flowContext;
  const exitHref = origin === "catalog" ? "/courses" : "/dashboard";
  const exitLabel = origin === "catalog" ? "Salir al catálogo" : "Salir a Mi plan";

  const [microcontent, setMicrocontent] =
    useState<MicrocontentDetailResponse | null>(null);
  const [recommendation, setRecommendation] =
    useState<RecommendationItemResponse | null>(null);
  const [recLoadError, setRecLoadError] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeStep, setActiveStep] = useState<number>(1);

  const [submitting, setSubmitting] = useState(false);
  const [startingRec, setStartingRec] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [conflictGuidance, setConflictGuidance] =
    useState<CompleteConflictGuidance | null>(null);
  const [completionConfirmed, setCompletionConfirmed] = useState<
    "review_completed" | "reading_recorded" | null
  >(null);

  const inFlightRef = useRef(false);
  const startTimeRef = useRef<Date>(new Date());
  const activeReadingSecondsRef = useRef<number>(0);

  const loadContentAndContext = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      setRecLoadError(null);

      const contentPromise = getMicrocontent(params.id);
      const recsPromise = recommendationId
        ? getStudentRecommendations(true, { includeExpired: true }).catch(
            (recErr: unknown) => {
              setRecLoadError(
                extractErrorMessage(
                  recErr,
                  "No pudimos verificar el estado de este repaso."
                )
              );
              return null;
            }
          )
        : Promise.resolve(null);

      const [contentData, recsList] = await Promise.all([
        contentPromise,
        recsPromise,
      ]);

      setMicrocontent(contentData);
      setActiveStep(1);
      setCompletionConfirmed(null);
      setConflictGuidance(null);
      setActionError(null);
      startTimeRef.current = new Date();
      activeReadingSecondsRef.current = 0;

      if (recommendationId && Array.isArray(recsList)) {
        const matched =
          recsList.find((item) => item.id === recommendationId) ?? null;
        setRecommendation(matched);
        if (!matched) {
          setRecLoadError(
            "No encontramos esta recomendación en tu cuenta o ya no está disponible."
          );
        } else if (
          matched.microcontent?.id &&
          matched.microcontent.id !== contentData.id
        ) {
          setRecLoadError(
            "Esta recomendación corresponde a otro material de estudio. Puedes abrir la lectura asociada desde aquí."
          );
        }
      } else if (!recommendationId) {
        setRecommendation(null);
      }
    } catch (err: unknown) {
      setError(
        extractErrorMessage(err, "Error al cargar la microlección solicitada.")
      );
    } finally {
      setLoading(false);
    }
  }, [params.id, recommendationId]);

  useEffect(() => {
    void loadContentAndContext();
  }, [loadContentAndContext]);

  useEffect(() => {
    const timer = setInterval(() => {
      activeReadingSecondsRef.current += 1;
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const sections: MicrocontentSectionItem[] = useMemo(
    () =>
      normalizeMicrocontentSections(
        microcontent?.content_body,
        microcontent?.title,
        microcontent?.estimated_duration_seconds
      ),
    [microcontent]
  );

  const currentSection =
    sections.find((s) => s.id === activeStep) || sections[0];
  const isLastStep = activeStep >= sections.length;

  const completionAction = useMemo(
    () =>
      resolveLearnCompletionAction({
        origin,
        recommendationId,
        recommendation,
        microcontentId: microcontent?.id ?? params.id,
      }),
    [origin, recommendationId, recommendation, microcontent?.id, params.id]
  );

  const ensureExposureRecorded = async (options: {
    allowRecommendationExposure: boolean;
  }): Promise<void> => {
    if (!microcontent) return;

    // Never send `origin: "recommendation"` to /exposures unless recommendation is in_progress
    if (origin === "recommendation" && !options.allowRecommendationExposure) {
      return;
    }

    const storageKey = getExposureStorageKey(
      microcontent.id,
      origin,
      recommendationId
    );
    const session = getOrCreateExposureSession(storageKey);
    if (session.recorded) {
      return;
    }

    const payload = buildExposurePayload({
      startedAt: startTimeRef.current,
      completedAt: new Date(),
      activeReadingSeconds: activeReadingSecondsRef.current,
      origin,
      recommendationId,
      sessionId: session.sessionId,
      idempotencyKey: session.idempotencyKey,
    });

    await recordExposure(microcontent.id, payload);
    markExposureSessionRecorded(storageKey, session);
  };

  const handleContinueToReviewQuiz = async (quizHref: string) => {
    if (!microcontent || inFlightRef.current) return;
    inFlightRef.current = true;
    setSubmitting(true);
    setActionError(null);
    setConflictGuidance(null);

    try {
      let targetQuizHref = quizHref;
      let isRecommendationInProgress = recommendation?.status === "in_progress";

      // Ensure pending/delivered recommendations transition to `in_progress` via /start
      // before entering quiz so `/submit` can close them to `completed` and /exposures never auto-completes them.
      if (
        recommendationId &&
        recommendation &&
        (recommendation.status === "pending" ||
          recommendation.status === "delivered")
      ) {
        const startRes = await startRecommendation(recommendationId);
        setRecommendation((prev) =>
          prev
            ? {
                ...prev,
                status: startRes.status,
                started_at: startRes.started_at,
                requires_quiz: startRes.requires_quiz,
                linked_activity_id: startRes.linked_activity_id ?? null,
                is_pending: false,
              }
            : prev
        );
        isRecommendationInProgress = startRes.status === "in_progress";
        if (!startRes.requires_quiz) {
          setSubmitting(false);
          inFlightRef.current = false;
          return;
        }
        if (startRes.linked_activity_id) {
          targetQuizHref = buildQuizNavigationUrl(startRes.linked_activity_id, {
            origin: "recommendation",
            recommendationId,
          });
        }
      } else if (recommendationId && !recommendation && conflictGuidance?.quizHref) {
        // Fallback path from 409 QUIZ_REQUIRED_TO_COMPLETE when recommendation list failed to load:
        // verify/start via /start idempotently before proceeding.
        const startRes = await startRecommendation(recommendationId);
        isRecommendationInProgress = startRes.status === "in_progress";
      }

      if (isRecommendationInProgress) {
        await ensureExposureRecorded({ allowRecommendationExposure: true }).catch(
          (expErr) => {
            console.warn("Non-blocking exposure telemetry warning:", expErr);
          }
        );
      }

      router.push(targetQuizHref);
    } catch (err: unknown) {
      if (err instanceof ApiClientError && err.status === 409) {
        setActionError(formatStartConflictMessage(err.code, err.message));
      } else {
        setActionError(
          extractErrorMessage(
            err,
            "No pudimos abrir el cuestionario de repaso. Intenta nuevamente."
          )
        );
      }
      setSubmitting(false);
      inFlightRef.current = false;
    }
  };

  const handleCompleteReview = async () => {
    if (!microcontent || !recommendationId || inFlightRef.current) return;
    inFlightRef.current = true;
    setSubmitting(true);
    setActionError(null);
    setConflictGuidance(null);

    try {
      if (recommendation?.status === "in_progress") {
        await ensureExposureRecorded({ allowRecommendationExposure: true }).catch(
          (expErr) => {
            console.warn("Non-blocking exposure telemetry warning:", expErr);
          }
        );
      }

      await completeRecommendation(recommendationId);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("nexo:recommendations-changed"));
      }
      setRecommendation((prev) =>
        prev
          ? {
              ...prev,
              status: "completed",
              is_pending: false,
              completed_at: new Date().toISOString(),
            }
          : prev
      );
      setCompletionConfirmed("review_completed");
    } catch (err: unknown) {
      if (err instanceof ApiClientError && err.status === 409) {
        const guidance = formatCompleteConflictGuidance(
          {
            code: err.code,
            message: err.message,
            detail: err.detail,
          },
          recommendationId
        );
        setConflictGuidance(guidance);
      } else {
        setActionError(
          extractErrorMessage(
            err,
            "No pudimos registrar el cierre de tu repaso en este momento. Intenta nuevamente."
          )
        );
      }
    } finally {
      setSubmitting(false);
      inFlightRef.current = false;
    }
  };

  const handleStartNotStartedRecommendation = async () => {
    if (!recommendationId || startingRec) return;
    setStartingRec(true);
    setActionError(null);
    try {
      const idempotencyKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : undefined;
      const startRes = await startRecommendation(recommendationId, idempotencyKey);
      setConflictGuidance(null);
      setRecommendation((prev) =>
        prev
          ? {
              ...prev,
              status: startRes.status,
              started_at: startRes.started_at,
              requires_quiz: startRes.requires_quiz,
              linked_activity_id: startRes.linked_activity_id ?? null,
              is_pending: false,
            }
          : prev
      );
    } catch (err: unknown) {
      if (err instanceof ApiClientError && err.status === 409) {
        setConflictGuidance({
          code: err.code || "CONFLICT",
          message: formatStartConflictMessage(err.code, err.message),
          quizHref: null,
          canStartNow: false,
          goToPlan: true,
        });
      } else {
        setActionError(
          extractErrorMessage(
            err,
            "No pudimos activar este repaso. Vuelve a tu plan para reintentarlo."
          )
        );
      }
    } finally {
      setStartingRec(false);
    }
  };

  const handleFinishFreeStudy = async () => {
    if (!microcontent || inFlightRef.current) return;
    inFlightRef.current = true;
    setSubmitting(true);
    setActionError(null);

    try {
      await ensureExposureRecorded({ allowRecommendationExposure: false });
      setCompletionConfirmed("reading_recorded");
    } catch (err: unknown) {
      setActionError(
        extractErrorMessage(
          err,
          "No pudimos guardar tu registro de lectura en este momento. Puedes intentarlo nuevamente o regresar a tus cursos."
        )
      );
    } finally {
      setSubmitting(false);
      inFlightRef.current = false;
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 border-4 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-semibold text-slate-600">
            Cargando microlección...
          </p>
        </div>
      </div>
    );
  }

  if (error || !microcontent) {
    return (
      <div className="max-w-md mx-auto my-16 p-8 bg-white border border-slate-200 rounded-3xl text-center space-y-4 shadow-xs">
        <AlertCircle className="w-12 h-12 text-amber-600 mx-auto" />
        <h2 className="text-xl font-bold text-slate-900">
          No se pudo cargar el contenido
        </h2>
        <p className="text-xs text-slate-600 leading-relaxed">
          {error || "Microlección no disponible en este momento."}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => void loadContentAndContext()}
            className="rounded-xl gap-2 min-h-[44px]"
          >
            <RefreshCw className="w-4 h-4" />
            Reintentar
          </Button>
          <Button asChild className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl min-h-[44px]">
            <Link href={exitHref}>
              {origin === "catalog" ? "Ir al catálogo" : "Regresar al panel"}
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  const contentRenderer = selectContentRenderer({
    content_type: microcontent.content_type,
    content_body: microcontent.content_body,
  });

  const kcName = resolveKnowledgeComponentName(
    microcontent.knowledge_component_name
  );
  const totalDurationLabel = formatDurationMinutes(
    microcontent.estimated_duration_seconds
  );

  const reasonInfo = recommendation
    ? mapReasonCode(recommendation.reason_code)
    : null;
  const bandInfo = recommendation
    ? mapRetentionBand(recommendation.retention_band)
    : null;

  const contextLabel =
    origin === "recommendation"
      ? bandInfo?.badgeLabel || "Repaso sugerido"
      : origin === "catalog"
      ? "Catálogo"
      : "Lectura guiada";

  const analogyText =
    currentSection.analogy?.text || currentSection.analogy?.body || "";

  const showStepper =
    origin === "recommendation" &&
    completionAction.kind !== "recommendation_mismatch";

  const goToStep = (nextStep: number) => {
    const clamped = Math.min(Math.max(1, nextStep), sections.length);
    setActiveStep(clamped);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const progressRatio = sections.length > 0 ? activeStep / sections.length : 1;

  return (
    <div className="min-h-screen bg-white flex flex-col">
      {/* Sticky Minimal Header with GPU scaleX Progress Rail */}
      <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div
          aria-hidden="true"
          className="h-1.5 w-full bg-slate-100 overflow-hidden"
        >
          <div
            className="h-full w-full origin-left bg-nexo-primary transition-transform duration-300 ease-nexo-out"
            style={{ transform: `scaleX(${progressRatio})` }}
          />
        </div>

        <div className="px-4 sm:px-6 py-3 max-w-5xl mx-auto flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-3">
            <Link
              href={exitHref}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors py-1 min-h-[36px]"
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              {exitLabel}
            </Link>

            <span className="text-xs font-medium text-slate-500 inline-flex items-center gap-1.5 tabular-nums">
              <Clock className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
              {totalDurationLabel}
              {sections.length > 1 && ` · ${activeStep}/${sections.length}`}
            </span>
          </div>

          {showStepper && (
            <StudentFlowStepper
              currentStep={completionConfirmed ? "results" : "learn"}
              requiresQuiz={recommendation?.requires_quiz ?? true}
            />
          )}
        </div>
      </header>

      {/* Focused Reading Area (Left Sticky Rail on Desktop when multi-section) */}
      <main
        className={cn(
          "flex-1 px-4 sm:px-6 py-6 sm:py-9 mx-auto w-full",
          sections.length > 1
            ? "max-w-5xl lg:grid lg:grid-cols-[240px_1fr] lg:gap-8 lg:items-start"
            : "max-w-3xl"
        )}
      >
        {/* Desktop Sticky Section Index */}
        {sections.length > 1 && (
          <aside className="hidden lg:block sticky top-28 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 space-y-3">
            <div className="space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Contenido de la lección
              </p>
              <p className="text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 tabular-nums">
                <Clock className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                {totalDurationLabel}
              </p>
            </div>
            <nav aria-label="Índice de secciones" className="space-y-1.5">
              {sections.map((step) => {
                const isPast = step.id < activeStep;
                const isCurrent = step.id === activeStep;
                return (
                  <button
                    key={step.id}
                    type="button"
                    aria-current={isCurrent ? "step" : undefined}
                    onClick={() => goToStep(step.id)}
                    className={cn(
                      "w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-left transition-[background-color,color,border-color,transform] duration-150 active:scale-[0.98] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary",
                      isCurrent
                        ? "bg-white text-nexo-primary border border-teal-300 shadow-2xs"
                        : isPast
                          ? "text-emerald-800 hover:bg-emerald-50/70"
                          : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    )}
                  >
                    <span
                      className={cn(
                        "h-5 w-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 tabular-nums",
                        isPast
                          ? "bg-emerald-100 text-emerald-700"
                          : isCurrent
                            ? "bg-nexo-primary text-white"
                            : "bg-slate-200 text-slate-600"
                      )}
                    >
                      {isPast ? (
                        <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
                      ) : (
                        step.id
                      )}
                    </span>
                    <span className="truncate">{step.navTitle}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        )}

        <div key={activeStep} className="space-y-6 nexo-backdrop-enter min-w-0">
          {/* Compact Lesson Title Block */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <Badge
                variant={
                  origin === "recommendation" && bandInfo
                    ? bandInfo.variant
                    : "secondary"
                }
                className="text-[11px] font-semibold"
              >
                {contextLabel}
              </Badge>
              <span>
                {microcontent.course_name
                  ? `${microcontent.course_name} · ${kcName}`
                  : kcName}
              </span>
            </div>

            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight leading-tight">
              {sections.length > 1
                ? currentSection.heading || resolveContentTitle(microcontent)
                : resolveContentTitle(microcontent)}
            </h1>

            {(currentSection.lead || reasonInfo?.shortDescription) && (
              <p className="text-sm text-slate-600 leading-relaxed max-w-[65ch]">
                {currentSection.lead || reasonInfo?.shortDescription}
              </p>
            )}
          </div>

          {/* Mobile Multi-section Step Pills (only when >1 section) */}
          {sections.length > 1 && (
            <nav
              aria-label="Partes de la lectura"
              className="flex lg:hidden flex-wrap items-center gap-1.5 pb-1"
            >
              {sections.map((step) => {
                const isPast = step.id < activeStep;
                const isCurrent = step.id === activeStep;
                return (
                  <button
                    key={step.id}
                    type="button"
                    aria-current={isCurrent ? "step" : undefined}
                    onClick={() => goToStep(step.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors min-h-[38px] touch-manipulation",
                      isCurrent
                        ? "bg-teal-50 text-nexo-primary border border-teal-300"
                        : isPast
                        ? "bg-emerald-50/70 text-emerald-800 border border-emerald-200"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                    )}
                  >
                    {isPast ? (
                      <Check className="w-3 h-3" aria-hidden="true" />
                    ) : (
                      <span className="tabular-nums">{step.id}.</span>
                    )}
                    <span className="truncate max-w-[160px]">{step.navTitle}</span>
                  </button>
                );
              })}
            </nav>
          )}

        {/* Recommendation unavailable / warning notice */}
        {origin === "recommendation" &&
          recLoadError &&
          completionAction.kind !== "recommendation_mismatch" && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                <span>{recLoadError}</span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void loadContentAndContext()}
                className="rounded-lg text-xs h-8 shrink-0 bg-white"
              >
                Reintentar
              </Button>
            </div>
          )}

        {/* Validated Optional Short Video Embed */}
        {activeStep === 1 && (
          <SafeVideoEmbed
            videoEmbed={microcontent.video_embed}
            contentBody={microcontent.content_body}
            title={microcontent.title}
          />
        )}

        {/* Specialised diagram selected strictly by content_type / diagram_key */}
        {contentRenderer === "photosynthesis" && <PhotosynthesisDiagram />}

        {/* Formula Callout */}
        {currentSection.formula && (
          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 text-center overflow-x-auto">
            <code className="text-xs sm:text-sm md:text-base font-bold text-slate-800 tracking-wide font-mono whitespace-nowrap">
              {currentSection.formula}
            </code>
          </div>
        )}

        {/* Body paragraphs */}
        {currentSection.body && (
          <div className="prose prose-teal max-w-[65ch] text-slate-700 text-sm sm:text-base leading-relaxed whitespace-pre-line">
            <p>{currentSection.body}</p>
          </div>
        )}

        {/* Analogy Callout Box */}
        {currentSection.analogy && (currentSection.analogy.title || analogyText) && (
          <div className="rounded-2xl bg-brand-50 border-l-4 border-l-nexo-primary border border-brand-200 p-4 flex items-start gap-3">
            <Sparkles className="w-4 h-4 text-nexo-primary flex-shrink-0 mt-1" />
            <div className="space-y-1">
              {currentSection.analogy.title && (
                <h4 className="text-sm font-bold text-brand-900">
                  {currentSection.analogy.title}
                </h4>
              )}
              {analogyText && (
                <p className="text-xs sm:text-sm leading-relaxed text-brand-800">
                  {analogyText}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Key Takeaways */}
        {currentSection.keyTakeaways &&
          currentSection.keyTakeaways.length > 0 && (
            <div className="space-y-3 pt-1">
              <h2 className="text-base font-bold text-slate-900">
                Ideas clave
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {currentSection.keyTakeaways.map((item, idx) => (
                  <div
                    key={idx}
                    className="rounded-2xl border border-slate-200/80 bg-slate-50/50 p-4 space-y-1.5"
                  >
                    <span className="text-xs font-bold text-teal-700">
                      {item.label ||
                        (item.number ? `#${item.number}` : `#${idx + 1}`)}
                    </span>
                    <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                      {item.text}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

        {/* Action error / 409 Conflict Guidance */}
        {actionError && (
          <div
            role="alert"
            className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <span>{actionError}</span>
          </div>
        )}

        {conflictGuidance && (
          <Card className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 space-y-3">
            <div className="flex items-start gap-2 text-xs text-amber-950">
              <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
              <p className="font-medium">{conflictGuidance.message}</p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              {conflictGuidance.quizHref && (
                <Button
                  type="button"
                onClick={() =>
                    void handleContinueToReviewQuiz(conflictGuidance.quizHref!)
                  }
                  className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs min-h-[44px] gap-2"
                >
                  Ir al cuestionario de repaso
                  <ArrowRight className="w-4 h-4" />
                </Button>
              )}
              {conflictGuidance.canStartNow && (
                <Button
                  type="button"
                  disabled={startingRec}
                  onClick={() => void handleStartNotStartedRecommendation()}
                  className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs min-h-[44px] gap-2"
                >
                  {startingRec ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Activando...
                    </>
                  ) : (
                    "Iniciar repaso ahora"
                  )}
                </Button>
              )}
              {conflictGuidance.goToPlan && (
                <Button asChild
                  variant="outline"
                  className="rounded-xl text-xs min-h-[44px]"
                >
                  <Link href="/dashboard">
                    Volver a Mi plan
                  </Link>
                </Button>
              )}
            </div>
          </Card>
        )}

        {/* Completion Confirmation Card */}
        {completionConfirmed === "review_completed" && (
          <Card className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="w-6 h-6 text-emerald-600 flex-shrink-0" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  ¡Repaso completado!
                </h3>
                <p className="text-xs text-slate-600">
                  Tu lectura quedó registrada en tu plan.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button asChild className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs font-semibold gap-1.5 min-h-[40px]">
                <Link href="/dashboard">
                  Ver mi plan actualizado
                  <ChevronRight className="w-4 h-4" />
                </Link>
              </Button>
            </div>
          </Card>
        )}

        {completionConfirmed === "reading_recorded" && (
          <Card className="rounded-2xl border border-teal-200 bg-teal-50/70 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="w-6 h-6 text-teal-700 flex-shrink-0" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Lectura registrada
                </h3>
                <p className="text-xs text-slate-600">
                  Guardada en tu historial de estudio.
                </p>
              </div>
            </div>
            <Button asChild className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs font-semibold gap-1.5 min-h-[40px]">
              <Link href={origin === "catalog" ? "/courses" : "/dashboard"}>
                <BookOpen className="w-4 h-4" />
                {origin === "catalog" ? "Volver a mis cursos" : "Ir a Mi plan"}
              </Link>
            </Button>
          </Card>
        )}

        {/* Mismatch or missing linked quiz notice */}
        {completionConfirmed === null &&
          completionAction.kind === "recommendation_mismatch" && (
            <Card className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5 space-y-3">
              <p className="text-xs sm:text-sm text-amber-950 font-medium">
                Esta recomendación apunta a otra microlección.
              </p>
              <div className="flex flex-wrap gap-2.5">
                <Button asChild className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs min-h-[40px] gap-1.5">
                  <Link href={completionAction.learnHref}>
                    Abrir lectura correcta
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </Button>
                <Button asChild variant="outline" className="rounded-xl text-xs min-h-[40px]">
                  <Link href="/dashboard">
                    Volver a Mi plan
                  </Link>
                </Button>
              </div>
            </Card>
          )}

        {completionConfirmed === null &&
          completionAction.kind === "quiz_missing_activity" && (
            <Card className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs sm:text-sm text-amber-950 font-medium">
                El cuestionario asociado aún no está disponible.
              </p>
              <Button asChild variant="outline" className="rounded-xl text-xs min-h-[40px] bg-white">
                <Link href="/dashboard">
                  Volver a Mi plan
                </Link>
              </Button>
            </Card>
          )}

        {completionConfirmed === null &&
          completionAction.kind === "already_terminal" && (
            <Card className="rounded-2xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-700 font-medium">
                {completionAction.recommendationStatus === "completed"
                  ? "Este repaso ya fue completado; puedes releerlo libremente."
                  : "Esta recomendación cerró su vigencia."}
              </p>
              <Button asChild variant="outline" className="rounded-xl text-xs min-h-[40px] bg-white">
                <Link href="/dashboard">
                  Ir a Mi plan
                </Link>
              </Button>
            </Card>
          )}

        </div>
      </main>

      {/* Sticky Thumb-Friendly Bottom Action Bar */}
      <footer className="sticky bottom-0 z-10 border-t border-slate-200/80 bg-white/95 backdrop-blur-md px-4 sm:px-6 py-3">
        <div
          className={cn(
            "mx-auto w-full flex items-center justify-between gap-3",
            sections.length > 1 ? "max-w-5xl" : "max-w-3xl"
          )}
        >
          <div>
            {activeStep > 1 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => goToStep(activeStep - 1)}
                className="rounded-xl text-xs gap-1 min-h-[44px]"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                Anterior
              </Button>
            )}
          </div>

          {completionConfirmed === null && (
            <div className="flex items-center gap-2.5 ml-auto">
              {!isLastStep ? (
                <Button
                  type="button"
                  size="lg"
                  onClick={() => goToStep(activeStep + 1)}
                  className="bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold rounded-xl gap-2 shadow-sm min-h-[44px]"
                >
                  Siguiente sección
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </Button>
              ) : completionAction.kind === "quiz_required" ? (
                <Button
                  type="button"
                  size="lg"
                  disabled={submitting}
                onClick={() =>
                    void handleContinueToReviewQuiz(completionAction.quizHref)
                  }
                  className="bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold rounded-xl gap-2 shadow-sm min-h-[44px]"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      Abriendo cuestionario...
                    </>
                  ) : (
                    <>
                      <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
                      {completionAction.ctaLabel}
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </>
                  )}
                </Button>
              ) : completionAction.kind === "complete_review" ? (
                <Button
                  type="button"
                  size="lg"
                  disabled={submitting}
                  onClick={() => void handleCompleteReview()}
                  className="bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold rounded-xl gap-2 shadow-sm min-h-[44px]"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      Finalizando...
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4" aria-hidden="true" />
                      {completionAction.ctaLabel}
                    </>
                  )}
                </Button>
              ) : completionAction.kind === "free_study" ? (
                <>
                  <Button asChild
                    variant="ghost"
                    className="rounded-xl text-xs font-semibold text-slate-600 min-h-[44px]"
                  >
                    <Link href={completionAction.backHref}>
                      {completionAction.backLabel}
                    </Link>
                  </Button>
                  <Button
                    type="button"
                    size="lg"
                    disabled={submitting}
                    onClick={() => void handleFinishFreeStudy()}
                    className="bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold rounded-xl gap-2 shadow-sm min-h-[44px]"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        Registrando...
                      </>
                    ) : (
                      <>
                        <Check className="w-4 h-4" aria-hidden="true" />
                        {completionAction.ctaLabel}
                      </>
                    )}
                  </Button>
                </>
              ) : (
                <Button asChild
                  variant="outline"
                  className="rounded-xl text-xs font-semibold min-h-[44px]"
                >
                  <Link href="/dashboard">
                    Volver a Mi plan
                  </Link>
                </Button>
              )}
            </div>
          )}
        </div>
      </footer>
    </div>
  );
}
