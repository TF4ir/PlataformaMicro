"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  extractErrorMessage,
  learningApi,
  type AttemptResultsResponse,
  type RecoverAdaptationResponse,
  type StudentDashboardResponse,
  type SubmitAttemptResponse,
} from "@/lib/api/learning";
import { AdaptationRecoveryBanner } from "@/components/student/adaptation-recovery-banner";
import { StudentFlowStepper } from "@/components/student/flow-stepper";
import { MASTERY_THRESHOLDS } from "@/lib/data-provenance";
import { formatStudentDateTime } from "@/lib/student-plan";
import {
  formatDurationSeconds,
  readQuizSubmitContext,
  resolveQueryAttemptId,
  resolveResultsAdaptationState,
  saveQuizSubmitContext,
} from "@/lib/student-flow";
import { buildRelearningFeedbackCopy } from "@/lib/study-condition";

export default function QuizResultsFeedbackPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const activityId = Array.isArray(params?.id)
    ? params.id[0]
    : (params?.id as string);
  const attemptId = useMemo(
    () => resolveQueryAttemptId(searchParams),
    [searchParams]
  );

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<AttemptResultsResponse | null>(null);
  const [submitContext, setSubmitContext] = useState<
    SubmitAttemptResponse | RecoverAdaptationResponse | null
  >(null);
  const [dashboardFallback, setDashboardFallback] =
    useState<StudentDashboardResponse | null>(null);

  const fetchResults = useCallback(async () => {
    if (!attemptId) {
      setError("No se especificó un identificador de intento válido.");
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const storedContext = readQuizSubmitContext(attemptId);
      setSubmitContext(storedContext);

      const resultsData = await learningApi.getAttemptResults(attemptId);
      setResults(resultsData);

      // If submitContext was not passed (e.g. page reload or opened from /progress),
      // or if the cached context was still pending/failed, consult /dashboard to confirm live state.
      if (
        !storedContext ||
        storedContext.adaptation?.status === "pending" ||
        storedContext.adaptation?.status === "failed"
      ) {
        const dash = await learningApi.getDashboard().catch(() => null);
        setDashboardFallback(dash);
      }
    } catch (err: unknown) {
      setError(
        extractErrorMessage(
          err,
          "Error al obtener los resultados de este intento."
        )
      );
    } finally {
      setLoading(false);
    }
  }, [attemptId]);

  useEffect(() => {
    void fetchResults();
  }, [fetchResults]);

  const handleAdaptationRecovered = useCallback(
    async (recoveredResponse?: RecoverAdaptationResponse) => {
      if (!attemptId) return;
      const updatedContext: SubmitAttemptResponse = {
        ...(submitContext || {
          attempt_id: attemptId,
          activity_id: activityId || null,
          status: "completed",
        }),
        attempt_id: attemptId,
        status: "completed",
        evaluation:
          recoveredResponse?.evaluation ?? submitContext?.evaluation ?? null,
        recommendation_transition:
          submitContext?.recommendation_transition ??
          recoveredResponse?.recommendation_transition ??
          null,
        adaptation: recoveredResponse?.adaptation ?? {
          status: "completed",
          recoverable: false,
          error_code: null,
          new_recommendations_count:
            submitContext?.adaptation?.new_recommendations_count ?? 0,
          updated_at: new Date().toISOString(),
        },
      };
      setSubmitContext(updatedContext);
      saveQuizSubmitContext(updatedContext);

      const freshDash = await learningApi.getDashboard().catch(() => null);
      if (freshDash) {
        setDashboardFallback(freshDash);
      }
    },
    [activityId, attemptId, submitContext]
  );

  const adaptationState = useMemo(() => {
    if (!attemptId) return null;
    return resolveResultsAdaptationState({
      attemptId,
      submitContext,
      dashboard: dashboardFallback,
      startedAt: results?.started_at,
      completedAt: results?.completed_at,
    });
  }, [
    attemptId,
    dashboardFallback,
    results?.completed_at,
    results?.started_at,
    submitContext,
  ]);

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center space-y-4 px-6">
        <Loader2 className="w-10 h-10 text-nexo-primary animate-spin" />
        <p className="text-sm font-medium text-slate-600">
          Cargando resultados de tu intento...
        </p>
      </div>
    );
  }

  if (error || !results || results.total_questions <= 0) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6">
        <Card className="max-w-md w-full p-8 text-center space-y-5 rounded-3xl border-slate-200 shadow-sm bg-white">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            <h2 className="text-xl font-bold text-slate-900">
              Resultados no disponibles
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {error ||
                (results
                  ? "Este intento no tiene respuestas registradas, por lo que no genera un resultado."
                  : "No pudimos cargar los resultados de este intento.")}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-3 pt-1">
            {attemptId && (
              <Button
                type="button"
                variant="outline"
                onClick={() => void fetchResults()}
                className="flex-1 rounded-xl gap-2 min-h-[44px]"
              >
                <RefreshCw className="w-4 h-4" />
                Reintentar
              </Button>
            )}
            <Button asChild className="w-full bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold rounded-xl min-h-[44px]">
              <Link href="/dashboard" className="flex-1">
                Ir a Mi plan
              </Link>
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const scorePercent = Math.round(results.score * 10) / 10;
  const isHighMastery = scorePercent >= MASTERY_THRESHOLDS.consolidated;
  const isMediumMastery =
    scorePercent >= MASTERY_THRESHOLDS.inProgress &&
    scorePercent < MASTERY_THRESHOLDS.consolidated;

  const completedDateText = formatStudentDateTime(results.completed_at);
  const durationText = formatDurationSeconds(
    adaptationState?.durationSeconds ?? null
  );
  const relearningStatus =
    results.relearning_status ??
    (submitContext && "relearning_status" in submitContext
      ? submitContext.relearning_status
      : null);
  const relearningCopy = relearningStatus
    ? buildRelearningFeedbackCopy({
        score: scorePercent,
        criterion: relearningStatus.mastery_criterion_percent,
        criterionMet: relearningStatus.criterion_met,
        attemptsUsed: relearningStatus.attempts_used,
        maxAttempts: relearningStatus.max_attempts,
        cumulativeSeconds: relearningStatus.cumulative_seconds,
      })
    : null;

  return (
    <div className="min-h-screen bg-white py-8 px-4 sm:px-6">
      <main className="max-w-3xl mx-auto w-full space-y-6">
        <StudentFlowStepper currentStep="results" requiresQuiz />

        {/* BLOQUE 1: Puntaje + confirmación de repaso completado */}
        <Card className="rounded-3xl border-slate-200/80 p-6 sm:p-8 shadow-xs bg-white space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div
                className={cn(
                  "h-12 w-12 rounded-2xl flex items-center justify-center flex-shrink-0",
                  isHighMastery
                    ? "bg-emerald-100 text-emerald-700"
                    : isMediumMastery
                    ? "bg-teal-50 text-nexo-primary"
                    : "bg-amber-50 text-amber-700"
                )}
              >
                {isHighMastery ? (
                  <Check className="h-6 w-6 stroke-[3]" />
                ) : (
                  <Sparkles className="h-6 w-6" />
                )}
              </div>

              <div className="space-y-1">
                <Badge
                  variant={
                    isHighMastery
                      ? "success"
                      : isMediumMastery
                      ? "info"
                      : "warning"
                  }
                  className="text-[10px] font-bold uppercase tracking-wider"
                >
                  {isHighMastery
                    ? "Consolidado en esta práctica"
                    : isMediumMastery
                    ? "Buen avance"
                    : "Refuerzo sugerido"}
                </Badge>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
                  {isHighMastery
                    ? `¡Excelente trabajo, ${results.student_name.split(" ")[0]}!`
                    : isMediumMastery
                    ? `¡Buen esfuerzo, ${results.student_name.split(" ")[0]}!`
                    : `¡Buen intento, ${results.student_name.split(" ")[0]}!`}
                </h1>
                <p className="text-xs sm:text-sm text-slate-500">
                  {results.activity_title} · {results.course_name}
                </p>
              </div>
            </div>

            <div className="sm:text-right bg-slate-50 sm:bg-transparent rounded-2xl p-3 sm:p-0 flex sm:block items-baseline justify-between">
              <p className="text-3xl sm:text-4xl font-black text-slate-900">
                {scorePercent}%
              </p>
              <p className="text-xs font-semibold text-nexo-primary">
                {results.correct_answers}/{results.total_questions} aciertos
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-3 border-t border-slate-100 text-xs text-slate-500">
            {durationText && (
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-teal-700" />
                {durationText}
              </span>
            )}
            {completedDateText && <span>Completado: {completedDateText}</span>}
            {adaptationState?.recommendationTransition?.current_status ===
              "completed" && (
              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold ml-auto">
                <CheckCircle2 className="w-4 h-4" />
                Repaso completado en tu plan
              </span>
            )}
          </div>
        </Card>

        {/* BLOQUE 1B: Estado de Reaprendizaje (HE3 — Nelson, criterio >= 80%) */}
        {relearningStatus && relearningCopy && (
          <Card
            className={cn(
              "rounded-2xl border p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4",
              relearningStatus.criterion_met
                ? "border-emerald-200 bg-emerald-50/70"
                : "border-amber-200 bg-amber-50/60"
            )}
          >
            <div className="space-y-1">
              <Badge
                variant={relearningStatus.criterion_met ? "success" : "warning"}
                className="text-[10px] font-bold uppercase tracking-wider"
              >
                {relearningCopy.badgeLabel}
              </Badge>
              <p className="text-sm font-bold text-slate-900">
                {relearningCopy.headline}
              </p>
              <p className="text-xs text-slate-700 leading-relaxed">
                {relearningCopy.description}
              </p>
              <p className="text-[11px] font-medium text-slate-600 pt-0.5">
                Intentos realizados: {relearningStatus.attempts_used} de{" "}
                {relearningStatus.max_attempts} · Tiempo acumulado:{" "}
                {formatDurationSeconds(relearningStatus.cumulative_seconds) ||
                  `${relearningStatus.cumulative_seconds} s`}
              </p>
            </div>
            {relearningStatus.can_retry && relearningCopy.ctaLabel && (
              <Button
                asChild
                className="bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold rounded-xl text-xs min-h-[44px] px-5 shrink-0"
              >
                <Link href={`/quiz/${activityId}?origin=direct`}>
                  {relearningCopy.ctaLabel}
                </Link>
              </Button>
            )}
          </Card>
        )}

        {/* BLOQUE 2: Próxima acción única o recuperación */}
        {adaptationState?.needsRecovery && attemptId ? (
          <AdaptationRecoveryBanner
            attemptId={attemptId}
            onRecovered={handleAdaptationRecovered}
          />
        ) : (
          <Card className="rounded-2xl border-slate-200/80 bg-slate-50/70 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-0.5">
              <p className="text-sm font-bold text-slate-900">
                {adaptationState?.isCompleted
                  ? "Plan de aprendizaje actualizado"
                  : "Evaluación registrada"}
              </p>
              <p className="text-xs text-slate-600">
                {adaptationState?.isCompleted &&
                (adaptationState.adaptation?.new_recommendations_count ?? 0) > 0
                  ? `${adaptationState.adaptation?.new_recommendations_count} nueva(s) sugerencia(s) listas en tu plan.`
                  : "Continúa con tus siguientes pasos cuando estés listo."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button asChild className="bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold rounded-xl text-xs gap-1.5 min-h-[44px] px-5">
                <Link href="/dashboard">
                  {adaptationState?.isCompleted
                    ? "Ver mi plan actualizado"
                    : "Volver a mi plan"}
                  <ChevronRight className="w-4 h-4" />
                </Link>
              </Button>
              <Button asChild
                variant="ghost"
                className="rounded-xl text-xs text-slate-600 min-h-[40px]"
              >
                <Link href="/progress">
                  Mi progreso
                </Link>
              </Button>
            </div>
          </Card>
        )}

        {/* BLOQUE 3: Temas y revisión colapsable de preguntas */}
        <section aria-labelledby="pedagogical-feedback-heading" className="space-y-4">
          <h2
            id="pedagogical-feedback-heading"
            className="text-base font-bold text-slate-900"
          >
            Resumen por tema
          </h2>

          {results.kc_summaries && results.kc_summaries.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {results.kc_summaries.map((kc) => {
                const masteryRate = Math.round(kc.mastery_rate);
                const isConsolidated =
                  masteryRate >= MASTERY_THRESHOLDS.consolidated;
                const isConsolidating =
                  masteryRate >= MASTERY_THRESHOLDS.inProgress &&
                  masteryRate < MASTERY_THRESHOLDS.consolidated;

                return (
                  <Card
                    key={kc.knowledge_component_id}
                    className="p-4 rounded-2xl border-slate-200/80 shadow-2xs space-y-2 bg-white"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 line-clamp-1">
                        {kc.knowledge_component_name}
                      </span>
                      <Badge
                        variant={
                          isConsolidated
                            ? "success"
                            : isConsolidating
                            ? "info"
                            : "warning"
                        }
                        className="text-[10px] flex-shrink-0"
                      >
                        {masteryRate}%
                      </Badge>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {kc.correct_answers} de {kc.total_questions} respuestas correctas
                    </p>
                  </Card>
                );
              })}
            </div>
          )}

          {results.questions && results.questions.length > 0 && (
            <details className="rounded-2xl border border-slate-200/80 bg-white overflow-hidden">
              <summary className="cursor-pointer px-5 py-4 text-sm font-bold text-slate-900 hover:bg-slate-50 flex items-center justify-between select-none">
                <span>Revisión de preguntas ({results.questions.length})</span>
                <span className="text-xs font-semibold text-teal-700">
                  Mostrar / ocultar
                </span>
              </summary>

              <div className="p-4 sm:p-5 pt-1 space-y-3 border-t border-slate-100">
                {results.questions.map((q, index) => (
                  <div
                    key={q.question_id}
                    className="p-4 rounded-2xl border border-slate-200/80 bg-slate-50/40 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-500">
                        Pregunta {index + 1}
                        {q.knowledge_component_name
                          ? ` · ${q.knowledge_component_name}`
                          : ""}
                      </span>
                      <Badge
                        variant={q.is_correct ? "success" : "warning"}
                        className="text-[10px] font-bold"
                      >
                        {q.is_correct ? "Correcta" : "Por reforzar"}
                      </Badge>
                    </div>

                    <p className="text-sm font-bold text-slate-900 leading-snug">
                      {q.question_text}
                    </p>

                    <div className="space-y-1.5 text-xs">
                      <div
                        className={cn(
                          "px-3 py-2 rounded-xl border flex items-center gap-2",
                          q.is_correct
                            ? "bg-emerald-50/70 border-emerald-200 text-emerald-900"
                            : "bg-amber-50/70 border-amber-200 text-amber-950"
                        )}
                      >
                        {q.is_correct ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
                        ) : (
                          <X className="w-3.5 h-3.5 text-amber-700 flex-shrink-0" />
                        )}
                        <span>
                          <strong>Tu respuesta:</strong>{" "}
                          {q.selected_option_text || "No respondida"}
                        </span>
                      </div>

                      {!q.is_correct && q.correct_option_text && (
                        <div className="px-3 py-2 rounded-xl bg-emerald-50/70 border border-emerald-200 text-emerald-900 flex items-center gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
                          <span>
                            <strong>Correcta:</strong> {q.correct_option_text}
                          </span>
                        </div>
                      )}
                    </div>

                    {q.explanation && (
                      <p className="text-xs text-slate-600 leading-relaxed pt-1">
                        {q.explanation}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </details>
          )}
        </section>
      </main>
    </div>
  );
}
