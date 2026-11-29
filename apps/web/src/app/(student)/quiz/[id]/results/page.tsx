"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  BookOpen,
  CalendarClock,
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
import { EmpatheticCallout } from "@/components/student/empathetic-callout";
import { MASTERY_THRESHOLDS } from "@/lib/data-provenance";
import { formatStudentDateTime } from "@/lib/student-plan";
import {
  formatDurationSeconds,
  readQuizSubmitContext,
  resolveQueryAttemptId,
  resolveResultsAdaptationState,
  saveQuizSubmitContext,
} from "@/lib/student-flow";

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
        <Loader2 className="w-10 h-10 text-[#0A635F] animate-spin" />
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
            <Link href="/dashboard" className="flex-1">
              <Button className="w-full bg-[#0A635F] hover:bg-[#0B2D34] text-white font-semibold rounded-xl min-h-[44px]">
                Ir a Mi plan
              </Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  const scorePercent = Math.round(results.score * 10) / 10;
  const incorrectCount = Math.max(
    0,
    results.total_questions - results.correct_answers
  );
  const isHighMastery = scorePercent >= MASTERY_THRESHOLDS.consolidated;
  const isMediumMastery =
    scorePercent >= MASTERY_THRESHOLDS.inProgress &&
    scorePercent < MASTERY_THRESHOLDS.consolidated;

  const completedDateText = formatStudentDateTime(results.completed_at);
  const durationText = formatDurationSeconds(
    adaptationState?.durationSeconds ?? null
  );
  const topicNames = Array.from(
    new Set(
      (results.kc_summaries || [])
        .map((kc) => kc.knowledge_component_name)
        .filter(Boolean)
    )
  );

  return (
    <div className="min-h-screen bg-white flex flex-col justify-between py-10 px-4 sm:px-6">
      <main className="max-w-3xl mx-auto w-full space-y-10 my-auto">
        {/* ============================================================ */}
        {/* BLOQUE 1: Resultado de evaluación                            */}
        {/* ============================================================ */}
        <section
          aria-labelledby="evaluation-result-heading"
          className="space-y-6"
        >
          <div className="text-center space-y-3">
            <div
              className={cn(
                "mx-auto h-16 w-16 rounded-full flex items-center justify-center shadow-sm",
                isHighMastery
                  ? "bg-[#d1fae5] text-[#059669]"
                  : isMediumMastery
                  ? "bg-teal-50 text-[#0A635F]"
                  : "bg-amber-50 text-amber-700"
              )}
            >
              {isHighMastery ? (
                <Check className="h-8 w-8 stroke-[3]" />
              ) : (
                <Sparkles className="h-8 w-8" />
              )}
            </div>

            <div>
              <Badge
                variant={
                  isHighMastery
                    ? "success"
                    : isMediumMastery
                    ? "info"
                    : "warning"
                }
                className="px-3.5 py-1 text-[11px] font-bold tracking-wider uppercase"
              >
                {isHighMastery
                  ? "CONSOLIDADO EN ESTA PRÁCTICA"
                  : isMediumMastery
                  ? "BUEN AVANCE"
                  : "REFUERZO SUGERIDO"}
              </Badge>
            </div>

            <h1
              id="evaluation-result-heading"
              className="text-3xl font-extrabold text-slate-900 tracking-tight"
            >
              {isHighMastery
                ? `¡Excelente trabajo, ${results.student_name.split(" ")[0]}!`
                : isMediumMastery
                ? `¡Buen esfuerzo, ${results.student_name.split(" ")[0]}!`
                : `¡Buen intento, ${results.student_name.split(" ")[0]}!`}
            </h1>
            <p className="text-sm text-slate-600 max-w-xl mx-auto">
              {results.activity_title} · {results.course_name}
            </p>
            {topicNames.length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                {topicNames.map((topic) => (
                  <Badge
                    key={topic}
                    variant="outline"
                    className="text-[11px] bg-slate-50 text-slate-700"
                  >
                    {topic}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <Card className="rounded-2xl border-slate-200/80 p-4 text-center space-y-1 shadow-xs bg-slate-50/60">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                PUNTUACIÓN
              </p>
              <p className="text-2xl sm:text-3xl font-black text-slate-900">
                {scorePercent}%
              </p>
              <p className="text-[11px] text-slate-500 font-medium">
                Nota observada
              </p>
            </Card>

            <Card className="rounded-2xl border-slate-200/80 p-4 text-center space-y-1 shadow-xs bg-slate-50/60">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                ACIERTOS / POR REFORZAR
              </p>
              <p className="text-2xl sm:text-3xl font-black text-[#0A635F]">
                {results.correct_answers}
                <span className="text-base font-semibold text-slate-400">
                  /{results.total_questions}
                </span>
              </p>
              <p className="text-[11px] text-slate-500 font-medium">
                {incorrectCount === 0
                  ? "Todas acertadas"
                  : `${incorrectCount} por reforzar`}
              </p>
            </Card>

            <Card className="rounded-2xl border-slate-200/80 p-4 text-center space-y-1 shadow-xs bg-slate-50/60">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                FECHA DE CIERRE
              </p>
              <p className="text-xs sm:text-sm font-bold text-slate-800 pt-1.5 inline-flex items-center justify-center gap-1">
                <CalendarClock className="w-3.5 h-3.5 text-teal-700 flex-shrink-0" />
                <span>{completedDateText || "Completado"}</span>
              </p>
              <p className="text-[11px] text-slate-500 font-medium">
                Intento registrado
              </p>
            </Card>

            <Card className="rounded-2xl border-slate-200/80 p-4 text-center space-y-1 shadow-xs bg-slate-50/60">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                TIEMPO EMPLEADO
              </p>
              <p className="text-lg sm:text-xl font-black text-slate-800 pt-1 inline-flex items-center justify-center gap-1">
                <Clock className="w-4 h-4 text-teal-700 flex-shrink-0" />
                <span>{durationText || "No registrado"}</span>
              </p>
              <p className="text-[11px] text-slate-500 font-medium">
                Duración de sesión
              </p>
            </Card>
          </div>
        </section>

        {/* ============================================================ */}
        {/* BLOQUE 3 (Top Callout if adaptation failed or rec completed)  */}
        {/* Estado de actualización del plan y próxima acción            */}
        {/* ============================================================ */}
        <section
          aria-labelledby="plan-update-heading"
          className="space-y-4"
        >
          <div className="flex items-center justify-between">
            <div>
              <h2
                id="plan-update-heading"
                className="text-lg font-bold text-slate-900"
              >
                Estado de actualización de tu plan
              </h2>
              <p className="text-xs text-slate-500">
                Sincronización de tu repaso y próximas recomendaciones
              </p>
            </div>
          </div>

          {/* Recommendation completion confirmation (independent of score) */}
          {adaptationState?.recommendationTransition?.current_status ===
            "completed" && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="text-xs sm:text-sm font-bold text-slate-900">
                  Tu repaso quedó completado en tu plan
                </p>
                <p className="text-xs text-slate-600">
                  Esta actividad de repaso fue marcada como finalizada y tu respuesta ayudará a programar el mejor momento para volver a practicar.
                </p>
              </div>
            </div>
          )}

          {/* Partial failure / pending recovery using shared AdaptationRecoveryBanner */}
          {adaptationState?.needsRecovery && attemptId ? (
            <AdaptationRecoveryBanner
              attemptId={attemptId}
              onRecovered={handleAdaptationRecovered}
            />
          ) : adaptationState?.isCompleted ? (
            <Card className="rounded-2xl border border-teal-200 bg-gradient-to-r from-teal-50/80 to-emerald-50/50 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-xl bg-white border border-teal-200 text-emerald-700 flex items-center justify-center flex-shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-slate-900">
                    Tu plan de aprendizaje ya está actualizado
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {(adaptationState.adaptation?.new_recommendations_count ?? 0) >
                    0
                      ? `Se incorporaron ${adaptationState.adaptation?.new_recommendations_count} nueva(s) sugerencia(s) de repaso según tu desempeño.`
                      : "Tus métricas y próximos repasos ya reflejan esta evaluación."}
                  </p>
                </div>
              </div>
              <Link href="/dashboard" className="flex-shrink-0">
                <Button className="bg-[#0A635F] hover:bg-[#0B2D34] text-white font-semibold rounded-xl text-xs gap-2 min-h-[44px] w-full sm:w-auto">
                  Ver mi plan actualizado
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </Link>
            </Card>
          ) : (
            <Card className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900">
                  Evaluación registrada en tu historial
                </h3>
                <p className="text-xs text-slate-600">
                  Consulta tu plan de aprendizaje para revisar tus próximas actividades sugeridas.
                </p>
              </div>
              <Link href="/dashboard" className="flex-shrink-0">
                <Button className="bg-[#0A635F] hover:bg-[#0B2D34] text-white font-semibold rounded-xl text-xs gap-2 min-h-[44px] w-full sm:w-auto">
                  Ver mi plan
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </Link>
            </Card>
          )}
        </section>

        {/* ============================================================ */}
        {/* BLOQUE 2: Retroalimentación pedagógica                       */}
        {/* ============================================================ */}
        <section
          aria-labelledby="pedagogical-feedback-heading"
          className="space-y-6"
        >
          <div>
            <h2
              id="pedagogical-feedback-heading"
              className="text-lg font-bold text-slate-900"
            >
              Retroalimentación pedagógica
            </h2>
            <p className="text-xs text-slate-500">
              Desglose por tema y explicaciones aprobadas para cada pregunta completada
            </p>
          </div>

          {/* Knowledge Component Breakdown */}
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
                    className="p-4 rounded-2xl border-slate-200/80 shadow-xs space-y-2 bg-white"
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
                        {isConsolidated
                          ? "Consolidado"
                          : isConsolidating
                          ? "En consolidación"
                          : "Refuerzo sugerido"}
                      </Badge>
                    </div>

                    <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
                      <span>
                        {kc.correct_answers} de {kc.total_questions} respuestas acertadas
                      </span>
                      <span className="font-bold text-slate-800">
                        {masteryRate}%
                      </span>
                    </div>

                    <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                      <div
                        className={cn(
                          "h-1.5 rounded-full transition-all",
                          isConsolidated
                            ? "bg-emerald-500"
                            : isConsolidating
                            ? "bg-[#0A635F]"
                            : "bg-amber-500"
                        )}
                        style={{ width: `${masteryRate}%` }}
                      />
                    </div>
                  </Card>
                );
              })}
            </div>
          )}

          {/* Detailed Question Review */}
          {results.questions && results.questions.length > 0 && (
            <div className="space-y-4">
              {results.questions.map((q, index) => (
                <Card
                  key={q.question_id}
                  className="p-5 md:p-6 rounded-2xl border-slate-200/80 shadow-xs space-y-4 bg-white"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge
                      variant="outline"
                      className="text-[10px] font-semibold text-slate-600"
                    >
                      Pregunta {index + 1}
                    </Badge>
                    <Badge
                      variant={q.is_correct ? "success" : "warning"}
                      className="text-[10px] font-bold"
                    >
                      {q.is_correct ? "CORRECTA" : "POR CONSOLIDAR"}
                    </Badge>
                  </div>

                  <p className="text-sm font-bold text-slate-900 leading-snug">
                    {q.question_text}
                  </p>

                  {/* Answers Comparison */}
                  <div className="space-y-2 pt-1 text-xs">
                    <div
                      className={cn(
                        "p-3 rounded-xl border flex items-center justify-between",
                        q.is_correct
                          ? "bg-emerald-50/60 border-emerald-200 text-emerald-900"
                          : "bg-amber-50/70 border-amber-200 text-amber-950"
                      )}
                    >
                      <div className="flex items-center gap-2">
                        {q.is_correct ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                        ) : (
                          <X className="w-4 h-4 text-amber-700 flex-shrink-0" />
                        )}
                        <span>
                          <strong>Tu respuesta:</strong>{" "}
                          {q.selected_option_text || "No respondida"}
                        </span>
                      </div>
                    </div>

                    {!q.is_correct && q.correct_option_text && (
                      <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200 text-emerald-900 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                        <span>
                          <strong>Respuesta correcta:</strong>{" "}
                          {q.correct_option_text}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Backend-approved explanation */}
                  {q.explanation && (
                    <div className="pt-2 border-t border-slate-100">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                        EXPLICACIÓN PEDAGÓGICA
                      </p>
                      <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                        {q.explanation}
                      </p>
                    </div>
                  )}

                  {q.knowledge_component_name && (
                    <div className="text-[11px] text-teal-700 font-medium">
                      Tema: {q.knowledge_component_name}
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}

          <EmpatheticCallout title="Tus respuestas fortalecen tu aprendizaje">
            Cada práctica registrada permite que el sistema ajuste tus repasos oportunos según tu avance real.
          </EmpatheticCallout>
        </section>

        {/* Bottom Navigation Action Buttons */}
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
          <Link href="/dashboard" className="w-full sm:w-auto">
            <Button
              size="lg"
              className="w-full sm:w-auto bg-[#0A635F] hover:bg-[#0B2D34] text-white font-semibold rounded-xl px-6 gap-2 shadow-sm min-h-[44px]"
            >
              {adaptationState?.isCompleted
                ? "Ver mi plan actualizado"
                : "Ir a Mi plan"}
              <ChevronRight className="w-4 h-4" />
            </Button>
          </Link>

          <Link href="/progress" className="w-full sm:w-auto">
            <Button
              variant="outline"
              size="lg"
              className="w-full sm:w-auto rounded-xl px-6 font-semibold text-slate-700 min-h-[44px]"
            >
              Ver mi progreso
            </Button>
          </Link>

          <Link href="/courses" className="w-full sm:w-auto">
            <Button
              variant="ghost"
              size="lg"
              className="w-full sm:w-auto rounded-xl px-6 font-semibold text-slate-600 gap-2 min-h-[44px]"
            >
              <BookOpen className="w-4 h-4" />
              Ir a mis cursos
            </Button>
          </Link>
        </div>
      </main>
    </div>
  );
}
