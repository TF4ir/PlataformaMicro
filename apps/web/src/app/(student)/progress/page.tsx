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
import {
  buildQuizResultsUrl,
  normalizeProgressKCItem,
} from "@/lib/student-flow";

export default function StudentProgressPage() {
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
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">
            Mi progreso y consolidación
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Rendimiento observado en tus evaluaciones y estimación de apoyo para tus repasos.
          </p>
        </div>

        <Card className="rounded-3xl border border-amber-200 bg-amber-50/50 p-6 sm:p-8 space-y-4">
          <div className="flex items-start gap-3">
            <div className="h-11 w-11 rounded-2xl bg-white border border-amber-200 text-amber-700 flex items-center justify-center flex-shrink-0">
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
              className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl gap-2 min-h-[44px]"
            >
              <RefreshCw className="w-4 h-4" />
              Reintentar
            </Button>
            <Link href="/dashboard">
              <Button variant="outline" className="rounded-xl min-h-[44px]">
                Volver a Mi plan
              </Button>
            </Link>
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

  return (
    <div className="space-y-8 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">
            Mi progreso y consolidación
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Comparamos tu rendimiento observado en cuestionarios por separado de las estimaciones de apoyo para planificar repasos.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadProgress()}
            disabled={loading}
            className="rounded-xl text-xs gap-1.5 min-h-[40px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Actualizar
          </Button>
          <Link href="/recommendations">
            <Button
              variant="outline"
              className="rounded-xl text-xs gap-1.5 border-teal-200 text-teal-800 hover:bg-teal-50 min-h-[40px]"
            >
              <Sparkles className="w-4 h-4 text-teal-600" />
              Mis repasos sugeridos
            </Button>
          </Link>
        </div>
      </div>

      {/* Refresh Error Banner when stale data exists */}
      {error && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0" />
            <span>No pudimos actualizar los datos más recientes ({error}).</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void loadProgress()}
            className="rounded-lg text-xs"
          >
            Reintentar
          </Button>
        </div>
      )}

      {/* 4 Objective Observed Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <Card className="rounded-2xl border-slate-200/80 p-5 shadow-xs bg-white space-y-3">
          <p className="text-xs font-semibold text-slate-500">
            Actividades completadas
          </p>
          <p className="text-3xl font-extrabold text-slate-900">
            {completedActivitiesText}
          </p>
          <p className="text-xs font-semibold text-emerald-600 flex items-center gap-1">
            <CheckCircle className="w-3.5 h-3.5" />
            Cuestionarios evaluados
          </p>
        </Card>

        <Card className="rounded-2xl border-slate-200/80 p-5 shadow-xs bg-white space-y-3">
          <p className="text-xs font-semibold text-slate-500">
            Precisión observada
          </p>
          <p className="text-2xl sm:text-3xl font-extrabold text-slate-900">
            {accuracyMetric.display}
          </p>
          <p className="text-xs font-medium text-slate-400">
            {accuracyMetric.isObserved
              ? `En ${analytics?.total_answers ?? 0} respuestas registradas`
              : "Aún no hay respuestas observadas"}
          </p>
        </Card>

        <Card className="rounded-2xl border-slate-200/80 p-5 shadow-xs bg-white space-y-3">
          <p className="text-xs font-semibold text-slate-500">
            Conceptos consolidados
          </p>
          <p className="text-3xl font-extrabold text-slate-900">
            {conceptsAreObserved ? (
              <>
                {consolidatedText}
                <span className="text-lg font-normal text-slate-400">
                  /{totalConceptsText}
                </span>
              </>
            ) : (
              <span className="text-lg font-semibold text-slate-600">
                {consolidatedText}
              </span>
            )}
          </p>
          <p className="text-xs font-medium text-teal-700">
            Umbral observado: ≥ {MASTERY_THRESHOLDS.consolidated}% de precisión
          </p>
        </Card>

        <Card className="rounded-2xl border-slate-200/80 p-5 shadow-xs bg-white space-y-3">
          <p className="text-xs font-semibold text-slate-500">
            Tiempo de microestudio
          </p>
          <p className="text-3xl font-extrabold text-slate-900">
            {weeklyMinutesText}
          </p>
          <p className="text-xs font-medium text-slate-400 flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-teal-600" />
            Lectura activa y repasos (7 días)
          </p>
        </Card>
      </div>

      {/* Empty State when student has no evaluations yet */}
      {!hasAnyEvaluations && (
        <Card className="rounded-3xl border-dashed border-slate-200 bg-white p-8 text-center space-y-4">
          <div className="mx-auto h-12 w-12 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center">
            <Sparkles className="w-6 h-6" />
          </div>
          <div className="space-y-1.5 max-w-lg mx-auto">
            <h2 className="text-lg font-bold text-slate-900">
              Aún no tienes evaluaciones registradas
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Cuando completes tu diagnóstico o tus primeros cuestionarios verás aquí tus resultados observados y cómo evoluciona cada tema.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <Link href="/dashboard">
              <Button className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs font-semibold min-h-[44px] gap-1.5">
                Ir a Mi plan
                <ChevronRight className="w-4 h-4" />
              </Button>
            </Link>
            <Link href="/courses">
              <Button
                variant="outline"
                className="rounded-xl text-xs font-semibold min-h-[44px] gap-1.5"
              >
                <Compass className="w-4 h-4" />
                Explorar cursos
              </Button>
            </Link>
          </div>
        </Card>
      )}

      {/* Evolution Chart */}
      <Card className="rounded-3xl border-slate-200/80 p-6 md:p-8 shadow-xs bg-white space-y-6">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Evolución observada en cuestionarios
          </h2>
          <p className="text-xs text-slate-500">
            Puntajes reales obtenidos en tus actividades evaluadas cronológicamente
          </p>
        </div>

        {evolution.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 space-y-2">
            <TrendingUp className="w-9 h-9 text-slate-300 mx-auto" />
            <p>
              No hay evaluaciones completadas aún para graficar tu evolución.
            </p>
          </div>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={evolution}
                margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="accuracyGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0A635F" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#0A635F" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="#f1f5f9"
                />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#64748b" }} />
                <YAxis
                  domain={[0, 100]}
                  tick={{ fontSize: 11, fill: "#64748b" }}
                />
                <Tooltip
                  formatter={(val: unknown) => [`${val}%`, "Precisión observada"]}
                  labelFormatter={(_label, payload) =>
                    payload?.[0]?.payload?.activity_title || String(_label)
                  }
                />
                <Area
                  type="monotone"
                  dataKey="accuracy"
                  stroke="#0A635F"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#accuracyGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      {/* ===================================================================== */}
      {/* Strict Semantic Separation: Observed Performance vs Predictive Estimate */}
      {/* ===================================================================== */}
      <section
        aria-labelledby="kc-progress-heading"
        className="space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2
              id="kc-progress-heading"
              className="text-xl font-bold text-slate-900"
            >
              Progreso por componente de conocimiento (KC)
            </h2>
            <p className="text-xs text-slate-500">
              Separación clara entre tu rendimiento observado y las estimaciones de apoyo para planificar repasos
            </p>
          </div>
        </div>

        {normalizedKCs.length === 0 ? (
          <Card className="rounded-3xl border-slate-200/80 p-8 text-center text-xs text-slate-500">
            No se encontraron componentes de conocimiento asociados a tus cursos matriculados.
          </Card>
        ) : (
          <div className="space-y-4">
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
                  className="rounded-3xl border-slate-200/80 p-5 sm:p-6 shadow-xs bg-white space-y-5"
                >
                  {/* KC Header */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-700">
                        {kc.courseName
                          ? `${kc.courseName} · ${kc.unitTitle}`
                          : kc.unitTitle}
                      </p>
                      <h3 className="text-lg font-bold text-slate-900">
                        {kc.kcName}
                      </h3>
                    </div>

                    <Badge
                      variant={bandInfo.variant}
                      className="text-xs self-start sm:self-auto"
                    >
                      {bandInfo.badgeLabel}
                    </Badge>
                  </div>

                  {/* Two Visually Differentiated Columns */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Column 1: Tu rendimiento observado */}
                    <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 sm:p-5 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                          Tu rendimiento observado
                        </h4>
                        <Badge variant="outline" className="text-[10px] bg-white">
                          Datos empíricos
                        </Badge>
                      </div>

                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div className="rounded-xl bg-white border border-slate-200/60 p-3 space-y-0.5">
                          <p className="text-[11px] text-slate-500">
                            Intentos realizados
                          </p>
                          <p className="text-base font-bold text-slate-900">
                            {kc.observed.attemptsCount !== null
                              ? kc.observed.attemptsCount
                              : "—"}
                          </p>
                        </div>

                        <div className="rounded-xl bg-white border border-slate-200/60 p-3 space-y-0.5">
                          <p className="text-[11px] text-slate-500">
                            Respuestas correctas / totales
                          </p>
                          <p className="text-base font-bold text-slate-900">
                            {kc.observed.correctAnswers !== null
                              ? `${kc.observed.correctAnswers} / ${kc.observed.totalAnswers}`
                              : `${kc.observed.totalAnswers} resp.`}
                          </p>
                        </div>

                        <div className="rounded-xl bg-white border border-slate-200/60 p-3 space-y-1.5 col-span-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] text-slate-500">
                              Precisión observada
                            </span>
                            <span className="text-sm font-bold text-slate-900">
                              {kc.observed.accuracyPercentage !== null
                                ? `${kc.observed.accuracyPercentage}%`
                                : "Sin evidencia suficiente"}
                            </span>
                          </div>
                          {kc.observed.accuracyPercentage !== null && (
                            <Progress
                              value={kc.observed.accuracyPercentage}
                              className="h-1.5"
                              indicatorClassName="bg-[#0A635F]"
                            />
                          )}
                        </div>

                        <div className="rounded-xl bg-white border border-slate-200/60 p-3 space-y-0.5">
                          <p className="text-[11px] text-slate-500">
                            Repasos completados
                          </p>
                          <p className="text-base font-bold text-slate-900">
                            {kc.observed.completedReviews !== null
                              ? kc.observed.completedReviews
                              : "—"}
                          </p>
                        </div>

                        <div className="rounded-xl bg-white border border-slate-200/60 p-3 space-y-0.5">
                          <p className="text-[11px] text-slate-500">
                            Última actividad
                          </p>
                          <p className="text-xs font-semibold text-slate-800 leading-snug">
                            {lastActFormatted || "Sin actividad registrada"}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Column 2: Estimación de consolidación (modelo predictivo) */}
                    <div className="rounded-2xl border border-teal-200/80 bg-gradient-to-br from-teal-50/70 to-sky-50/60 p-4 sm:p-5 flex flex-col justify-between space-y-4">
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-xs font-bold uppercase tracking-wider text-teal-900">
                            Estimación de consolidación (modelo predictivo)
                          </h4>
                          <Badge
                            variant={bandInfo.variant}
                            className="text-[10px]"
                          >
                            {bandInfo.badgeLabel}
                          </Badge>
                        </div>

                        <p className="text-xs sm:text-sm text-slate-700 leading-relaxed font-medium">
                          {bandInfo.copy}
                        </p>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-600">
                          <span className="inline-flex items-center gap-1">
                            <CalendarClock className="w-3.5 h-3.5 text-teal-700" />
                            Última actualización:{" "}
                            <strong>
                              {estimatedAtFormatted ||
                                "Pendiente de evaluación"}
                            </strong>
                          </span>
                          {kc.predictive.modelVersion && (
                            <span className="inline-flex items-center gap-1 text-slate-500 font-mono text-[10px] bg-white/80 px-2 py-0.5 rounded-md border border-teal-100">
                              Modelo: {kc.predictive.modelVersion}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="rounded-xl bg-white/85 border border-teal-200/60 p-3 flex items-start gap-2 text-[11px] text-slate-600 leading-relaxed">
                        <Info className="w-4 h-4 text-teal-700 flex-shrink-0 mt-0.5" />
                        <span>{kc.predictive.disclaimerText}</span>
                      </div>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* Evaluation History */}
      <Card className="rounded-3xl border-slate-200/80 p-6 md:p-8 shadow-xs bg-white space-y-6">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Historial de evaluaciones
          </h2>
          <p className="text-xs text-slate-500">
            Registro cronológico de cuestionarios completados con tus puntajes observados
          </p>
        </div>

        {activityHistory.length === 0 ? (
          <div className="py-6 text-center space-y-3">
            <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-xs text-slate-500">
              Aún no has completado evaluaciones en tus cursos.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-slate-400 uppercase font-bold tracking-wider text-[10px]">
                  <th className="py-3 px-4 font-semibold">CUESTIONARIO</th>
                  <th className="py-3 px-4 font-semibold">CURSO</th>
                  <th className="py-3 px-4 font-semibold">FECHA</th>
                  <th className="py-3 px-4 font-semibold">PUNTAJE OBSERVADO</th>
                  <th className="py-3 px-4 text-right font-semibold">
                    ACCIONES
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
                      <td className="py-3.5 px-4 font-semibold text-slate-900">
                        {item.activity_title}
                      </td>
                      <td className="py-3.5 px-4 text-slate-500">
                        {item.course_name}
                      </td>
                      <td className="py-3.5 px-4 text-slate-500">
                        {formattedDate}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="font-bold text-slate-900">
                          {Math.round(item.score * 10) / 10}%
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {item.activity_id && item.attempt_id ? (
                          <Link
                            href={buildQuizResultsUrl(
                              item.activity_id,
                              item.attempt_id
                            )}
                          >
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-xs text-teal-700 hover:text-teal-900 min-h-[36px]"
                            >
                              Revisar respuestas
                            </Button>
                          </Link>
                        ) : (
                          <span className="text-[11px] text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
