"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpen,
  CalendarClock,
  CheckCircle,
  ChevronRight,
  Clock,
  Compass,
  Info,
  RefreshCw,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  extractErrorMessage,
  studentLearningApi,
  type StudentProgressDetailResponse,
} from "@/lib/api/learning";
import {
  MASTERY_THRESHOLDS,
  UNAVAILABLE_TEXT,
  formatCountMetric,
  formatMetricWithMeta,
  observedPercentageValue,
} from "@/lib/data-provenance";
import { mapRetentionBand } from "@/lib/pedagogical-empathy";
import { formatStudentDateTime } from "@/lib/student-plan";
import { useStudentReviewAnnouncements } from "@/components/student/review-announcements-provider";
import {
  buildQuizResultsUrl,
  mapPredictiveDisclaimer,
  normalizeProgressKCItem,
} from "@/lib/student-flow";

export default function StudentProgressPage() {
  const { isControlGroup } = useStudentReviewAnnouncements();
  const [progressData, setProgressData] =
    useState<StudentProgressDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadProgress = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await studentLearningApi.getProgress();
      setProgressData(data);
    } catch (err: unknown) {
      setError(
        extractErrorMessage(
          err,
          "No fue posible cargar la información de tu progreso."
        )
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProgress();
  }, [loadProgress]);

  const normalizedKCs = useMemo(
    () => (progressData?.kc_breakdown || []).map(normalizeProgressKCItem),
    [progressData?.kc_breakdown]
  );

  if (loading && !progressData) {
    return (
      <div className="space-y-8 pb-12 animate-pulse" aria-busy="true">
        <div className="space-y-2">
          <div className="h-8 w-64 bg-slate-200 rounded" />
          <div className="h-4 w-96 max-w-full bg-slate-100 rounded" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div className="h-32 bg-slate-100 rounded-2xl" />
          <div className="h-32 bg-slate-100 rounded-2xl" />
          <div className="h-32 bg-slate-100 rounded-2xl" />
          <div className="h-32 bg-slate-100 rounded-2xl" />
        </div>
        <div className="h-64 bg-slate-100 rounded-3xl" />
        <div className="grid grid-cols-1 gap-4">
          <div className="h-48 bg-slate-100 rounded-3xl" />
          <div className="h-48 bg-slate-100 rounded-3xl" />
        </div>
      </div>
    );
  }

  if (error && !progressData) {
    return (
      <div className="space-y-6 pb-12 max-w-2xl mx-auto">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900">
            Mi progreso y consolidación
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Rendimiento observado en tus evaluaciones y estimación de apoyo para tus repasos.
          </p>
        </div>

        <Card className="rounded-2xl border border-slate-200/90 border-t-[3px] border-t-amber-500 bg-white p-6 sm:p-8 shadow-xs space-y-4">
          <div className="flex items-start gap-3">
            <div className="h-11 w-11 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center flex-shrink-0">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-slate-900">
                No pudimos consultar tu progreso en este momento
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {error}. Si el servicio estaba iniciándose, espera unos segundos y vuelve a intentarlo.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 pt-1">
            <Button
              type="button"
              onClick={() => void loadProgress()}
              className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl gap-2 min-h-[44px]"
            >
              <RefreshCw className="w-4 h-4" />
              Reintentar
            </Button>
            <Button asChild variant="outline" className="rounded-xl min-h-[44px]">
              <Link href="/dashboard">
                Volver a Mi plan
              </Link>
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const analytics = progressData?.analytics;
  const evolution = progressData?.evolution || [];
  const activityHistory = progressData?.activity_history || [];
  const metricMeta = analytics?.metric_meta;

  const completedActivitiesText = analytics
    ? metricMeta?.completed_activities_count
      ? formatMetricWithMeta(
          metricMeta.completed_activities_count,
          analytics.completed_activities_count
        )
      : formatCountMetric(analytics.completed_activities_count).display
    : UNAVAILABLE_TEXT;

  const accuracyMetric = analytics
    ? metricMeta?.observed_accuracy_percentage
      ? {
          display: formatMetricWithMeta(
            metricMeta.observed_accuracy_percentage,
            analytics.observed_accuracy_percentage,
            { unit: "%", decimals: 1 }
          ),
          isObserved:
            metricMeta.observed_accuracy_percentage.status === "observed" &&
            typeof analytics.observed_accuracy_percentage === "number",
        }
      : (() => {
          const calc = observedPercentageValue(
            analytics.observed_accuracy_percentage,
            analytics.total_answers,
            { decimals: 1 }
          );
          return {
            display: calc.display,
            isObserved: calc.status === "observed",
          };
        })()
    : { display: UNAVAILABLE_TEXT, isObserved: false };

  const consolidatedText = analytics
    ? metricMeta?.consolidated_concepts_count
      ? formatMetricWithMeta(
          metricMeta.consolidated_concepts_count,
          analytics.consolidated_concepts_count
        )
      : formatCountMetric(analytics.consolidated_concepts_count).display
    : UNAVAILABLE_TEXT;

  const totalConceptsText = analytics
    ? metricMeta?.total_concepts_count
      ? formatMetricWithMeta(
          metricMeta.total_concepts_count,
          analytics.total_concepts_count
        )
      : formatCountMetric(analytics.total_concepts_count).display
    : UNAVAILABLE_TEXT;

  const conceptsAreObserved = Boolean(
    analytics &&
      typeof analytics.consolidated_concepts_count === "number" &&
      typeof analytics.total_concepts_count === "number" &&
      (!metricMeta ||
        (metricMeta.consolidated_concepts_count.status === "observed" &&
          metricMeta.total_concepts_count.status === "observed"))
  );

  const weeklyMinutesText = analytics
    ? metricMeta?.weekly_learning_minutes
      ? formatMetricWithMeta(
          metricMeta.weekly_learning_minutes,
          analytics.weekly_learning_minutes,
          { unit: "min" }
        )
      : formatCountMetric(analytics.weekly_learning_minutes, { unit: "min" })
          .display
    : UNAVAILABLE_TEXT;

  const hasAnyEvaluations =
    activityHistory.length > 0 || (analytics?.total_answers ?? 0) > 0;
  const canonicalDisclaimer = mapPredictiveDisclaimer(
    normalizedKCs[0]?.predictive.disclaimerCode ??
      "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE"
  );

  return (
    <div className="space-y-6 pb-12 max-w-5xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Mi progreso
          </h1>
          <p className="text-slate-600 text-sm">
            Tu rendimiento observado separado de las estimaciones de apoyo para planificar repasos.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void loadProgress()}
            disabled={loading}
            className="rounded-xl text-xs text-slate-500 gap-1.5 min-h-[40px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Actualizar
          </Button>
          {!isControlGroup && (
            <Button asChild
              variant="outline"
              size="sm"
              className="rounded-xl text-xs gap-1.5 border-teal-200 text-teal-800 hover:bg-teal-50 min-h-[40px]"
            >
              <Link href="/recommendations">
                <Sparkles className="w-3.5 h-3.5 text-teal-600" aria-hidden="true" />
                Mis repasos
              </Link>
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0" />
            <span>No pudimos actualizar los datos más recientes ({error}).</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void loadProgress()}
            className="rounded-lg text-xs bg-white"
          >
            Reintentar
          </Button>
        </div>
      )}

      {/* 4 Compact Observed Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Card className="rounded-xl border-slate-200/90 nexo-observed-card p-4 bg-white space-y-1">
          <p className="text-xs font-medium text-slate-500">
            Evaluaciones completadas
          </p>
          <p className="text-2xl font-extrabold text-slate-900 tabular-nums">
            {completedActivitiesText}
          </p>
          <p className="text-[11px] font-medium text-emerald-700 flex items-center gap-1">
            <CheckCircle className="w-3 h-3" aria-hidden="true" />
            Observado
          </p>
        </Card>

        <Card className="rounded-xl border-slate-200/90 nexo-observed-card p-4 bg-white space-y-1">
          <p className="text-xs font-medium text-slate-500">
            Precisión observada
          </p>
          <p className="text-2xl font-extrabold text-slate-900 tabular-nums">
            {accuracyMetric.display}
          </p>
          <p className="text-[11px] text-slate-600 tabular-nums">
            {accuracyMetric.isObserved
              ? `${analytics?.total_answers ?? 0} respuestas`
              : "Sin respuestas aún"}
          </p>
        </Card>

        <Card className="rounded-xl border-slate-200/90 nexo-observed-card p-4 bg-white space-y-1">
          <p className="text-xs font-medium text-slate-500">
            Temas consolidados
          </p>
          <p className="text-2xl font-extrabold text-slate-900 tabular-nums">
            {conceptsAreObserved ? (
              <>
                {consolidatedText}
                <span className="text-sm font-normal text-slate-600">
                  /{totalConceptsText}
                </span>
              </>
            ) : (
              <span className="text-base font-semibold text-slate-600">
                {consolidatedText}
              </span>
            )}
          </p>
          <p className="text-[11px] text-teal-700 tabular-nums">
            Meta ≥ {MASTERY_THRESHOLDS.consolidated}%
          </p>
        </Card>

        <Card className="rounded-xl border-slate-200/90 nexo-observed-card p-4 bg-white space-y-1">
          <p className="text-xs font-medium text-slate-500">
            Tiempo semanal
          </p>
          <p className="text-2xl font-extrabold text-slate-900 tabular-nums">
            {weeklyMinutesText}
          </p>
          <p className="text-[11px] text-slate-600 flex items-center gap-1">
            <Clock className="w-3 h-3 text-teal-600" aria-hidden="true" />
            Últimos 7 días
          </p>
        </Card>
      </div>

      {/* Empty State when student has no evaluations yet */}
      {!hasAnyEvaluations && (
        <Card className="rounded-3xl border-dashed border-slate-200 bg-white p-6 text-center space-y-3">
          <h2 className="text-base font-bold text-slate-900">
            Aún no tienes evaluaciones registradas
          </h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Completa tu diagnóstico o primer cuestionario para ver aquí tu evolución.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <Button asChild className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs font-semibold min-h-[40px] gap-1">
              <Link href="/dashboard">
                Ir a Mi plan
                <ChevronRight className="w-4 h-4" />
              </Link>
            </Button>
            <Button asChild
              variant="outline"
              className="rounded-xl text-xs font-semibold min-h-[40px] gap-1"
            >
              <Link href="/courses">
                <Compass className="w-4 h-4" />
                Explorar cursos
              </Link>
            </Button>
          </div>
        </Card>
      )}

      {/* Evolution Chart */}
      <Card className="rounded-xl border-slate-200/90 nexo-observed-card p-5 sm:p-6 bg-white space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Evolución en cuestionarios
          </h2>
          <p className="text-xs text-slate-500">
            Puntajes observados cronológicamente
          </p>
        </div>

        {evolution.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 space-y-1.5">
            <TrendingUp className="w-8 h-8 text-slate-300 mx-auto" />
            <p>Sin evaluaciones completadas aún.</p>
          </div>
        ) : (
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={evolution}
                margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="accuracyGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="rgb(var(--nexo-primary-text-rgb))" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="rgb(var(--nexo-primary-text-rgb))" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="var(--nexo-chart-grid)"
                />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--nexo-chart-tick)" }} />
                <YAxis
                  domain={[0, 100]}
                  tick={{ fontSize: 11, fill: "var(--nexo-chart-tick)" }}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--nexo-chart-tooltip-bg)",
                    borderColor: "var(--nexo-chart-tooltip-border)",
                    color: "var(--nexo-chart-tooltip-text)",
                    borderRadius: "12px",
                  }}
                  labelStyle={{ color: "var(--nexo-chart-tooltip-text)", fontWeight: 600 }}
                  itemStyle={{ color: "var(--nexo-chart-tooltip-text)" }}
                  formatter={(val: unknown) => [`${val}%`, "Precisión observada"]}
                  labelFormatter={(_label, payload) =>
                    payload?.[0]?.payload?.activity_title || String(_label)
                  }
                />
                <Area
                  type="monotone"
                  dataKey="accuracy"
                  stroke="rgb(var(--nexo-primary-text-rgb))"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#accuracyGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      {/* Observed Performance vs Predictive Estimate (with single top progressive disclosure) */}
      <section aria-labelledby="kc-progress-heading" className="space-y-3.5">
        <div className="space-y-1.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2
                id="kc-progress-heading"
                className="text-lg font-bold text-slate-900"
              >
                Progreso por tema
              </h2>
              <p className="text-xs text-slate-500">
                Datos observados en tus prácticas frente a la estimación actual de repaso
              </p>
            </div>
          </div>

          <details className="text-xs text-slate-600 rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
            <summary className="cursor-pointer list-none inline-flex items-center gap-1.5 font-semibold text-teal-800 hover:text-teal-950 select-none">
              <Info className="w-3.5 h-3.5" />
              ¿Qué significa la estimación?
            </summary>
            <p className="mt-2 text-slate-600 leading-relaxed">
              {canonicalDisclaimer}
            </p>
          </details>
        </div>

        {normalizedKCs.length === 0 ? (
          <Card className="rounded-2xl border-slate-200/80 p-6 text-center text-xs text-slate-500">
            No se encontraron temas asociados a tus cursos matriculados.
          </Card>
        ) : (
          <div className="space-y-3">
            {normalizedKCs.map((kc) => {
              const bandInfo = mapRetentionBand(kc.predictive.retentionBand);
              const lastActFormatted = formatStudentDateTime(
                kc.observed.lastActivityAt
              );
              const estimatedAtFormatted = formatStudentDateTime(
                kc.predictive.estimatedAt
              );

              return (
                <Card
                  key={kc.kcId}
                  className="rounded-2xl border-slate-200/80 p-4 sm:p-5 shadow-2xs bg-white space-y-3"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-semibold text-teal-700">
                        {kc.courseName
                          ? `${kc.courseName} · ${kc.unitTitle}`
                          : kc.unitTitle}
                      </p>
                      <h3 className="text-base font-bold text-slate-900">
                        {kc.kcName}
                      </h3>
                    </div>
                  </div>

                  {/* Two Visually Differentiated Columns for GE; Observed Only for GC */}
                  <div className={isControlGroup ? "grid grid-cols-1 gap-3" : "grid grid-cols-1 md:grid-cols-2 gap-3"}>
                    {/* Columna 1: Tu rendimiento observado */}
                    <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                          Tu rendimiento observado
                        </h4>
                        <span className="text-sm font-bold text-slate-900 tabular-nums">
                          {kc.observed.accuracyPercentage !== null
                            ? `${kc.observed.accuracyPercentage}%`
                            : "Sin evidencia"}
                        </span>
                      </div>

                      {kc.observed.accuracyPercentage !== null && (
                        <Progress
                          value={kc.observed.accuracyPercentage}
                          className="h-1.5"
                          indicatorClassName="bg-nexo-primary"
                        />
                      )}

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 pt-0.5">
                        <span>
                          Intentos:{" "}
                          <strong className="text-slate-800">
                            {kc.observed.attemptsCount ?? "—"}
                          </strong>
                        </span>
                        <span>
                          Aciertos:{" "}
                          <strong className="text-slate-800">
                            {kc.observed.correctAnswers !== null
                              ? `${kc.observed.correctAnswers}/${kc.observed.totalAnswers}`
                              : `${kc.observed.totalAnswers} resp.`}
                          </strong>
                        </span>
                        {!isControlGroup && (
                          <span>
                            Repasos:{" "}
                            <strong className="text-slate-800">
                              {kc.observed.completedReviews ?? "—"}
                            </strong>
                          </span>
                        )}
                        {lastActFormatted && (
                          <span className="text-slate-600">
                            · {lastActFormatted}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Columna 2: Estimación de consolidación (solo Grupo Experimental) */}
                    {!isControlGroup && (
                      <div className="rounded-xl nexo-estimated-card border-dashed border-indigo-300/90 p-3.5 flex flex-col justify-between gap-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <h4 className="text-[11px] font-bold uppercase tracking-wider text-indigo-900">
                              Estimación de consolidación (modelo predictivo)
                            </h4>
                            <Badge
                              variant="outline"
                              className="text-[10px] border-indigo-300 bg-indigo-100/70 text-indigo-900 font-semibold shrink-0"
                            >
                              Estimado
                            </Badge>
                          </div>
                          <Badge
                            variant={bandInfo.variant}
                            className="text-[10px] shrink-0"
                          >
                            {bandInfo.badgeLabel}
                          </Badge>
                        </div>

                        <p className="text-xs text-slate-700 leading-relaxed">
                          {bandInfo.copy}
                        </p>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <CalendarClock className="w-3 h-3 text-teal-700" aria-hidden="true" />
                            {estimatedAtFormatted || "Pendiente de evaluación"}
                          </span>
                          {(bandInfo.band === "suggested_reinforcement" ||
                            bandInfo.band === "ideal_review") && (
                            <Button
                              asChild
                              variant="outline"
                              size="sm"
                              className="h-8 rounded-lg text-[11px] font-semibold border-teal-300 bg-white text-teal-900 hover:bg-teal-50 gap-1"
                            >
                              <Link href="/recommendations">
                                Repasar tema
                                <ChevronRight className="w-3 h-3" aria-hidden="true" />
                              </Link>
                            </Button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* Evaluation History */}
      <Card className="rounded-2xl border-slate-200/80 p-5 shadow-2xs bg-white space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Historial de evaluaciones
          </h2>
        </div>

        {activityHistory.length === 0 ? (
          <div className="py-5 text-center space-y-2">
            <BookOpen className="w-7 h-7 text-slate-500 mx-auto" aria-hidden="true" />
            <p className="text-xs text-slate-500">
              Aún no has completado evaluaciones en tus cursos.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Stacked Cards (no horizontal scroll) */}
            <div className="space-y-2.5 md:hidden">
              {activityHistory.map((item) => {
                const formattedDate =
                  formatStudentDateTime(item.completed_at) || "—";
                return (
                  <div
                    key={item.attempt_id}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 leading-snug">
                          {item.activity_title}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                          {item.course_name} ·{" "}
                          <span className="tabular-nums">{formattedDate}</span>
                        </p>
                      </div>
                      <span className="inline-flex items-center rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-xs font-extrabold text-slate-900 tabular-nums shrink-0">
                        {Math.round(item.score * 10) / 10}%
                      </span>
                    </div>

                    {item.activity_id && item.attempt_id && (
                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="w-full rounded-xl text-xs font-semibold border-teal-200 bg-white text-teal-800 hover:bg-teal-50 min-h-[40px]"
                      >
                        <Link
                          href={buildQuizResultsUrl(
                            item.activity_id,
                            item.attempt_id
                          )}
                        >
                          Revisar resultados
                          <ChevronRight className="w-3.5 h-3.5 ml-1" aria-hidden="true" />
                        </Link>
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Clean Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-600 uppercase font-bold tracking-wider text-[10px]">
                    <th className="py-2.5 px-3 font-semibold">Cuestionario</th>
                    <th className="py-2.5 px-3 font-semibold">Curso</th>
                    <th className="py-2.5 px-3 font-semibold">Fecha</th>
                    <th className="py-2.5 px-3 font-semibold">Puntaje</th>
                    <th className="py-2.5 px-3 text-right font-semibold">
                      Acciones
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activityHistory.map((item) => {
                    const formattedDate =
                      formatStudentDateTime(item.completed_at) || "—";
                    return (
                      <tr
                        key={item.attempt_id}
                        className="hover:bg-slate-50/60 transition-colors"
                      >
                        <td className="py-3 px-3 font-semibold text-slate-900">
                          {item.activity_title}
                        </td>
                        <td className="py-3 px-3 text-slate-500">
                          {item.course_name}
                        </td>
                        <td className="py-3 px-3 text-slate-500 tabular-nums">
                          {formattedDate}
                        </td>
                        <td className="py-3 px-3">
                          <span className="font-bold text-slate-900 tabular-nums">
                            {Math.round(item.score * 10) / 10}%
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right">
                          {item.activity_id && item.attempt_id ? (
                            <Button asChild
                              variant="ghost"
                              size="sm"
                              className="text-xs text-teal-700 hover:text-teal-900 min-h-[34px]"
                            >
                              <Link
                                href={buildQuizResultsUrl(
                                item.activity_id,
                                item.attempt_id
                                )}
                              >
                                Revisar
                              </Link>
                            </Button>
                          ) : (
                            <span className="text-[11px] text-slate-600">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
