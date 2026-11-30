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
import { Progress } from "@/components/ui/progress";
import { SafeVideoEmbed } from "@/components/microcontent/safe-video-embed";
import { PhotosynthesisDiagram } from "@/components/student/photosynthesis-diagram";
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
  mapRecommendationStatus,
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
          <Link href={exitHref}>
            <Button className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl min-h-[44px]">
              {origin === "catalog" ? "Ir al catálogo" : "Regresar al panel"}
            </Button>
          </Link>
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
  const recStatusInfo = recommendation
    ? mapRecommendationStatus(recommendation.status)
    : null;

  const originBadgeLabel =
    origin === "recommendation"
      ? "REPASO ADAPTATIVO"
      : origin === "catalog"
      ? "EXPLORACIÓN DE CATÁLOGO"
      : "LECTURA GUIADA";

  const analogyText =
    currentSection.analogy?.text || currentSection.analogy?.body || "";

  return (
    <div className="flex flex-col md:flex-row min-h-screen bg-white">
      {/* Left Stepper Sidebar (Desktop) */}
      <aside className="hidden md:flex w-72 border-r border-slate-200 p-6 flex-col justify-between flex-shrink-0 bg-slate-50/50">
        <div className="space-y-6">
          <Link
            href={exitHref}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors py-1"
          >
            <ChevronLeft className="w-4 h-4" />
            {exitLabel}
          </Link>

          <div className="space-y-2">
            <Badge
              variant={origin === "recommendation" ? "info" : "secondary"}
              className="text-[10px] uppercase font-bold tracking-wider"
            >
              {originBadgeLabel}
            </Badge>
            <h2 className="text-xl font-bold text-slate-900 leading-snug">
              {resolveContentTitle(microcontent)}
            </h2>
            <p className="text-xs text-slate-600 font-medium">
              {microcontent.course_name
                ? `${microcontent.course_name} · ${kcName}`
                : kcName}
            </p>
            <p className="text-[11px] text-slate-500 inline-flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-teal-700" />
              Duración estimada: {totalDurationLabel}
            </p>
          </div>

          <nav className="space-y-2 pt-2" aria-label="Pasos de la lectura">
            {sections.map((step) => {
              const isPast = step.id < activeStep;
              const isCurrent = step.id === activeStep;

              return (
                <button
                  key={step.id}
                  type="button"
                  onClick={() => setActiveStep(step.id)}
                  className={cn(
                    "w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-xs font-semibold transition-all text-left min-h-[44px]",
                    isCurrent
                      ? "bg-white text-slate-900 shadow-xs border border-slate-200/80"
                      : "text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                  )}
                >
                  <div
                    className={cn(
                      "h-6 w-6 rounded-full flex items-center justify-center text-[11px] font-bold flex-shrink-0",
                      isPast
                        ? "bg-emerald-100 text-emerald-700"
                        : isCurrent
                        ? "bg-[#0A635F] text-white"
                        : "bg-slate-200 text-slate-600"
                    )}
                  >
                    {isPast ? <Check className="w-3.5 h-3.5" /> : step.id}
                  </div>
                  <span className={cn(isCurrent && "font-bold")}>
                    {step.navTitle}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="text-[11px] text-slate-500 space-y-1">
          <p>
            Paso {activeStep} de {sections.length}
          </p>
          {origin === "recommendation" && recommendation && (
            <p className="text-teal-700 font-medium">
              {recommendation.requires_quiz
                ? "Siguiente: cuestionario breve"
                : "Cierre directo al finalizar"}
            </p>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Focused Header */}
        <header className="h-16 border-b border-slate-200/80 px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <Link
              href={exitHref}
              className="md:hidden inline-flex items-center p-2 -ml-2 text-slate-500 hover:text-slate-900 rounded-lg flex-shrink-0"
              title={exitLabel}
            >
              <ChevronLeft className="w-5 h-5" />
            </Link>
            <div className="text-xs font-semibold text-slate-600 truncate">
              {activeStep} de {sections.length} · {currentSection.navTitle}
            </div>
          </div>

          <div className="flex-1 max-w-xs sm:max-w-xl mx-2">
            <Progress
              value={(activeStep / sections.length) * 100}
              className="h-2"
              indicatorClassName="bg-[#0A635F]"
            />
          </div>

          <div className="text-xs font-medium text-slate-500 flex-shrink-0 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            {currentSection.durationMinutes > 0
              ? `${currentSection.durationMinutes} min`
              : totalDurationLabel}
          </div>
        </header>

        {/* Scrollable Lesson Body */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-8 md:px-16 py-6 sm:py-10 max-w-4xl mx-auto w-full space-y-6 sm:space-y-8">
          {/* Empathetic Adaptive Review Context Banner */}
          {origin === "recommendation" &&
            recommendation &&
            reasonInfo &&
            bandInfo &&
            completionAction.kind !== "recommendation_mismatch" && (
            <div className="rounded-2xl border border-teal-200/80 bg-gradient-to-r from-teal-50/90 to-sky-50/60 p-4 sm:p-5 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={bandInfo.variant} className="text-[11px]">
                  {bandInfo.badgeLabel}
                </Badge>
                {recStatusInfo && (
                  <Badge variant={recStatusInfo.variant} className="text-[11px]">
                    {recStatusInfo.label}
                  </Badge>
                )}
                <span className="text-[11px] font-semibold text-teal-800 inline-flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5" />
                  {reasonInfo.label}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                {reasonInfo.description}
              </p>
            </div>
          )}

          {/* Voluntary Catalog Context Notice */}
          {origin === "catalog" && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 sm:p-4 flex items-center gap-3 text-xs text-slate-600">
              <Compass className="w-4 h-4 text-teal-700 flex-shrink-0" />
              <span>
                Exploración voluntaria desde el catálogo de cursos. Esta lectura registra tu práctica sin alterar tu plan adaptativo pendiente.
              </span>
            </div>
          )}

          {/* Recommendation unavailable / warning notice */}
          {origin === "recommendation" &&
            recLoadError &&
            completionAction.kind !== "recommendation_mismatch" && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
              <div className="space-y-2">
                <p>{recLoadError}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void loadContentAndContext()}
                  className="rounded-lg text-xs h-8"
                >
                  Reintentar verificación
                </Button>
              </div>
            </div>
          )}

          {/* Main Title & Lead */}
          <div className="space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-teal-700">
              {currentSection.tag || "Concepto clave"}
            </p>
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold text-slate-900 tracking-tight">
              {currentSection.heading || microcontent.title}
            </h1>
            <p className="text-slate-600 text-sm sm:text-base leading-relaxed">
              {currentSection.lead}
            </p>
          </div>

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
            <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 sm:p-5 text-center overflow-x-auto">
              <code className="text-xs sm:text-sm md:text-base font-bold text-slate-800 tracking-wide font-mono whitespace-nowrap">
                {currentSection.formula}
              </code>
            </div>
          )}

          {/* Body paragraphs */}
          {currentSection.body && (
            <div className="prose prose-teal text-slate-700 text-sm sm:text-base leading-relaxed whitespace-pre-line">
              <p>{currentSection.body}</p>
            </div>
          )}

          {/* Analogy Callout Box */}
          {currentSection.analogy && (currentSection.analogy.title || analogyText) && (
            <div className="rounded-2xl bg-[#f0fdfa] border-l-4 border-l-[#0f766e] border border-[#ccfbf1] p-4 sm:p-5 flex items-start gap-3 sm:gap-4">
              <div className="h-9 w-9 rounded-xl bg-teal-100 text-[#0f766e] flex items-center justify-center flex-shrink-0 mt-0.5">
                <Sparkles className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                {currentSection.analogy.title && (
                  <h4 className="text-sm font-bold text-[#115e59]">
                    {currentSection.analogy.title}
                  </h4>
                )}
                {analogyText && (
                  <p className="text-xs sm:text-sm leading-relaxed text-[#134e4a]/90">
                    {analogyText}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Key Takeaways */}
          {currentSection.keyTakeaways &&
            currentSection.keyTakeaways.length > 0 && (
              <div className="space-y-4 pt-2">
                <h3 className="text-lg font-bold text-slate-900">
                  Qué debes recordar
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {currentSection.keyTakeaways.map((item, idx) => (
                    <div
                      key={idx}
                      className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs space-y-2"
                    >
                      <span className="text-xs font-bold text-teal-700">
                        {item.label ||
                          (item.number ? `#${item.number}` : `#${idx + 1}`)}
                      </span>
                      <p className="text-xs sm:text-sm font-medium text-slate-700 leading-relaxed">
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
            <Card className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5 space-y-3">
              <div className="flex items-start gap-2.5 text-xs text-amber-950">
                <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                <p className="leading-relaxed font-medium">
                  {conflictGuidance.message}
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                {conflictGuidance.quizHref && (
                  <Button
                    type="button"
                    onClick={() =>
                      void handleContinueToReviewQuiz(conflictGuidance.quizHref!)
                    }
                    className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs min-h-[44px] gap-2"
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
                    className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs min-h-[44px] gap-2"
                  >
                    {startingRec ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Activando repaso...
                      </>
                    ) : (
                      "Iniciar repaso ahora"
                    )}
                  </Button>
                )}
                {conflictGuidance.goToPlan && (
                  <Link href="/dashboard">
                    <Button
                      variant="outline"
                      className="rounded-xl text-xs min-h-[44px]"
                    >
                      Volver a Mi plan
                    </Button>
                  </Link>
                )}
              </div>
            </Card>
          )}

          {/* Completion Confirmation Card */}
          {completionConfirmed === "review_completed" && (
            <Card className="rounded-3xl border border-emerald-200 bg-emerald-50/70 p-6 space-y-4">
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center flex-shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-slate-900">
                    ¡Repaso completado!
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    Tu lectura y avance quedaron registrados en tu historial. Ya puedes volver a tu plan actualizado.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-3">
                <Link href="/dashboard">
                  <Button className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs font-semibold gap-2 min-h-[44px]">
                    Ver mi plan actualizado
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </Link>
                <Link href="/recommendations">
                  <Button
                    variant="outline"
                    className="rounded-xl text-xs font-semibold min-h-[44px]"
                  >
                    Ir a Mis repasos
                  </Button>
                </Link>
              </div>
            </Card>
          )}

          {completionConfirmed === "reading_recorded" && (
            <Card className="rounded-3xl border border-teal-200 bg-teal-50/70 p-6 space-y-4">
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-xl bg-teal-100 text-teal-800 flex items-center justify-center flex-shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-slate-900">
                    Lectura registrada
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    Guardamos esta sesión de estudio en tu historial de aprendizaje.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-3">
                {origin === "catalog" ? (
                  <>
                    <Link href="/courses">
                      <Button className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs font-semibold gap-2 min-h-[44px]">
                        <BookOpen className="w-4 h-4" />
                        Volver a mis cursos
                      </Button>
                    </Link>
                    <Link href="/dashboard">
                      <Button
                        variant="outline"
                        className="rounded-xl text-xs font-semibold min-h-[44px]"
                      >
                        Ir a Mi plan
                      </Button>
                    </Link>
                  </>
                ) : (
                  <>
                    <Link href="/dashboard">
                      <Button className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs font-semibold gap-2 min-h-[44px]">
                        Ir a Mi plan
                        <ChevronRight className="w-4 h-4" />
                      </Button>
                    </Link>
                    <Link href="/courses">
                      <Button
                        variant="outline"
                        className="rounded-xl text-xs font-semibold gap-2 min-h-[44px]"
                      >
                        <BookOpen className="w-4 h-4" />
                        Explorar mis cursos
                      </Button>
                    </Link>
                  </>
                )}
              </div>
            </Card>
          )}

          {/* Mismatch or missing linked quiz notice */}
          {completionConfirmed === null &&
            completionAction.kind === "recommendation_mismatch" && (
              <Card className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5 space-y-3">
                <p className="text-xs sm:text-sm text-amber-950 font-medium">
                  La recomendación indicada corresponde a otra microlección. Abre la lectura correcta para continuar tu repaso sin inconvenientes.
                </p>
                <div className="flex flex-wrap gap-3">
                  <Link href={completionAction.learnHref}>
                    <Button className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs min-h-[44px] gap-2">
                      Abrir lectura del repaso
                      <ArrowRight className="w-4 h-4" />
                    </Button>
                  </Link>
                  <Link href="/dashboard">
                    <Button
                      variant="outline"
                      className="rounded-xl text-xs min-h-[44px]"
                    >
                      Volver a Mi plan
                    </Button>
                  </Link>
                </div>
              </Card>
            )}

          {completionConfirmed === null &&
            completionAction.kind === "quiz_missing_activity" && (
              <Card className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5 space-y-3">
                <p className="text-xs sm:text-sm text-amber-950 font-medium">
                  Este repaso indica un cuestionario asociado que aún no está disponible. Regresa a tu plan para actualizar tus sugerencias.
                </p>
                <div className="flex flex-wrap gap-3">
                  <Link href="/dashboard">
                    <Button className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs min-h-[44px]">
                      Volver a Mi plan
                    </Button>
                  </Link>
                  <Link href="/recommendations">
                    <Button
                      variant="outline"
                      className="rounded-xl text-xs min-h-[44px]"
                    >
                      Ver mis repasos
                    </Button>
                  </Link>
                </div>
              </Card>
            )}

          {/* Terminal state notice when opening an already closed recommendation */}
          {completionConfirmed === null &&
            completionAction.kind === "already_terminal" && (
              <Card className="rounded-2xl border border-slate-200 bg-slate-50 p-5 space-y-3">
                <p className="text-xs sm:text-sm text-slate-700 font-medium">
                  {completionAction.recommendationStatus === "completed"
                    ? "Este repaso ya fue completado anteriormente. Puedes releer el contenido libremente."
                    : "Esta recomendación ya venció o fue archivada. Consulta tu plan para ver tus repasos activos."}
                </p>
                <div className="flex flex-wrap gap-3">
                  <Link href="/dashboard">
                    <Button className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs min-h-[44px]">
                      Ir a Mi plan
                    </Button>
                  </Link>
                  <Link href="/recommendations">
                    <Button
                      variant="outline"
                      className="rounded-xl text-xs min-h-[44px]"
                    >
                      Ver mis repasos
                    </Button>
                  </Link>
                </div>
              </Card>
            )}

          {/* Bottom Navigation & R3.0 Closure Controls */}
          <div className="pt-8 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              {activeStep > 1 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setActiveStep((prev) => prev - 1)}
                  className="rounded-xl text-xs gap-1 min-h-[44px]"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Anterior
                </Button>
              )}
              <span className="text-xs text-slate-500">
                {isLastStep
                  ? "Has llegado al final de la lectura"
                  : `Paso ${activeStep} de ${sections.length}`}
              </span>
            </div>

            {completionConfirmed === null && (
              <div className="flex flex-wrap items-center gap-3">
                {!isLastStep ? (
                  <Button
                    type="button"
                    size="lg"
                    onClick={() => setActiveStep((prev) => prev + 1)}
                    className="bg-[#0A635F] hover:bg-[#0B2D34] text-white font-semibold rounded-xl gap-2 shadow-sm min-h-[44px]"
                  >
                    Siguiente paso
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                ) : completionAction.kind === "quiz_required" ? (
                  <Button
                    type="button"
                    size="lg"
                    disabled={submitting}
                    onClick={() =>
                      void handleContinueToReviewQuiz(completionAction.quizHref)
                    }
                    className="bg-[#0A635F] hover:bg-[#0B2D34] text-white font-semibold rounded-xl gap-2 shadow-sm min-h-[44px]"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Preparando cuestionario...
                      </>
                    ) : (
                      <>
                        <ClipboardCheck className="w-4 h-4" />
                        {completionAction.ctaLabel}
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </Button>
                ) : completionAction.kind === "complete_review" ? (
                  <Button
                    type="button"
                    size="lg"
                    disabled={submitting}
                    onClick={() => void handleCompleteReview()}
                    className="bg-[#0A635F] hover:bg-[#0B2D34] text-white font-semibold rounded-xl gap-2 shadow-sm min-h-[44px]"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Finalizando repaso...
                      </>
                    ) : (
                      <>
                        <Check className="w-4 h-4" />
                        {completionAction.ctaLabel}
                      </>
                    )}
                  </Button>
                ) : completionAction.kind === "free_study" ? (
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Link href={completionAction.backHref}>
                      <Button
                        type="button"
                        variant="outline"
                        className="rounded-xl text-xs font-semibold min-h-[44px]"
                      >
                        {completionAction.backLabel}
                      </Button>
                    </Link>
                    <Button
                      type="button"
                      size="lg"
                      disabled={submitting}
                      onClick={() => void handleFinishFreeStudy()}
                      className="bg-[#0A635F] hover:bg-[#0B2D34] text-white font-semibold rounded-xl gap-2 shadow-sm min-h-[44px]"
                    >
                      {submitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Registrando lectura...
                        </>
                      ) : (
                        <>
                          <Check className="w-4 h-4" />
                          {completionAction.ctaLabel}
                        </>
                      )}
                    </Button>
                  </div>
                ) : (
                  <Link href="/dashboard">
                    <Button
                      type="button"
                      variant="outline"
                      className="rounded-xl text-xs font-semibold min-h-[44px]"
                    >
                      Volver a Mi plan
                    </Button>
                  </Link>
                )}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
