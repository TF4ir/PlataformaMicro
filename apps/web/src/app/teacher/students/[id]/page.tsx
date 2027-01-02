"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Award,
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Clock,
  Info,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  getTeacherStudentDetail,
  type TeacherStudentDetailResponse,
} from "@/lib/api/teacher";
import {
  mapReasonCode,
  mapRecommendationStatus,
} from "@/lib/pedagogical-empathy";
import {
  TEACHER_STUDENT_DETAIL_TABS,
  formatObservedMetric,
  formatPredictiveProbability,
  formatTeacherErrorGuidance,
  mapTeacherPredictiveDisclaimer,
  mapTeacherRetentionBand,
  mapTeacherStudentStatusBadge,
} from "@/lib/teacher-analytics";
import {
  getTabElementIds,
  resolveTabKeyboardNavigation,
} from "@/lib/a11y";
import {
  SampleRigorBanner,
  SampleRigorCompactBadge,
} from "@/components/teacher/sample-rigor-banner";

type StudentDetailTab = (typeof TEACHER_STUDENT_DETAIL_TABS)[number]["id"];

export default function TeacherStudentDetailPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const studentId = params?.id ? decodeURIComponent(params.id) : "";
  const sectionId = searchParams.get("sectionId") || undefined;

  const [detail, setDetail] = useState<TeacherStudentDetailResponse | null>(null);
  const [activeTab, setActiveTab] = useState<StudentDetailTab>("topics");
  const [loading, setLoading] = useState(true);
  const [errorInfo, setErrorInfo] = useState<ReturnType<
    typeof formatTeacherErrorGuidance
  > | null>(null);

  const loadDetail = useCallback(async () => {
    if (!studentId) return;
    try {
      setLoading(true);
      setErrorInfo(null);
      const res = await getTeacherStudentDetail(studentId, sectionId);
      setDetail(res);
    } catch (err: unknown) {
      setErrorInfo(
        formatTeacherErrorGuidance(err, "el seguimiento de este estudiante")
      );
    } finally {
      setLoading(false);
    }
  }, [studentId, sectionId]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  if (loading && !detail) {
    return (
      <div className="space-y-6 pb-10 animate-pulse">
        <div className="h-8 w-44 bg-slate-200 rounded" />
        <div className="h-24 bg-slate-100 rounded-2xl" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="h-24 bg-slate-100 rounded-2xl" />
          <div className="h-24 bg-slate-100 rounded-2xl" />
          <div className="h-24 bg-slate-100 rounded-2xl" />
          <div className="h-24 bg-slate-100 rounded-2xl" />
        </div>
        <div className="h-60 bg-slate-100 rounded-2xl" />
      </div>
    );
  }

  if (errorInfo && !detail) {
    return (
      <div className="space-y-5 pb-10">
        <Button asChild variant="outline" size="sm" className="rounded-xl text-xs gap-1.5">
          <Link href="/teacher/students">
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Estudiantes
          </Link>
        </Button>

        <Card
          className={
            errorInfo.isAccessDenied
              ? "rounded-2xl border-rose-200 bg-rose-50/70 p-6 space-y-4"
              : "rounded-2xl border-amber-200 bg-amber-50/70 p-6 space-y-4"
          }
          role="alert"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className={
                errorInfo.isAccessDenied
                  ? "w-5 h-5 text-rose-600 flex-shrink-0"
                  : "w-5 h-5 text-amber-600 flex-shrink-0"
              }
              aria-hidden="true"
            />
            <div className="space-y-1">
              <h1 className="text-base font-bold text-slate-900">
                {errorInfo.title}
              </h1>
              <p className="text-xs text-slate-700 leading-relaxed">
                {errorInfo.message}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <Button asChild variant="outline" size="sm" className="rounded-xl text-xs bg-white">
              <Link href="/teacher/students">
                Ir a mi nómina
              </Link>
            </Button>
            {!errorInfo.isAccessDenied && (
              <Button
                size="sm"
                onClick={loadDetail}
                className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Reintentar
              </Button>
            )}
          </div>
        </Card>
      </div>
    );
  }

  if (!detail) return null;

  const obs = detail.observed_summary;
  const pred = detail.predictive_summary;
  const statusBadge = mapTeacherStudentStatusBadge(obs?.status);
  const overallPredBand = mapTeacherRetentionBand(pred?.retention_band);
  const disclaimerText = mapTeacherPredictiveDisclaimer(pred?.disclaimer_code);

  const history = detail.activity_history || [];
  const kcs = detail.kc_breakdown || [];
  const recommendations = detail.recommendations || [];
  const evolution = detail.score_evolution || [];

  return (
    <div className="space-y-6 pb-10">
      {/* Compact Header (strictly minimized PII) */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href="/teacher/students"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Estudiantes
          </Link>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={loadDetail}
            disabled={loading}
            className="rounded-xl text-xs text-slate-600 gap-1.5 h-9"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            Actualizar
          </Button>
        </div>

        <Card className="rounded-2xl border-slate-200/80 bg-white p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="h-11 w-11 rounded-xl bg-teal-100 text-teal-800 font-bold text-base flex items-center justify-center flex-shrink-0">
              {detail.full_name.charAt(0)}
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                  {detail.full_name}
                </h1>
                <Badge variant={statusBadge.variant} className="text-[11px]">
                  {statusBadge.label}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-mono bg-slate-100 px-2 py-0.5 rounded-md text-slate-700">
                  Código: {detail.student_code || "Sin código"}
                </span>
                {detail.student_id_pseudo && (
                  <span className="font-mono bg-slate-100 px-2 py-0.5 rounded-md text-slate-500">
                    ID: {detail.student_id_pseudo.slice(0, 8)}…
                  </span>
                )}
                <span className="inline-flex items-center gap-1 text-teal-800 text-[11px]">
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  Sin PII
                </span>
              </div>
              {(detail.sections || []).length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {(detail.sections || []).map((sec) => (
                    <Badge key={sec.id} variant="outline" className="text-[10px]">
                      {sec.name} · {sec.course_name}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          </div>

          <SampleRigorBanner
            compact
            sample={{
              sample_size_students: detail.sample_size_students,
              sample_size_events: detail.sample_size_events,
              period_start: detail.period_start,
              period_end: detail.period_end,
              low_sample_warning: detail.low_sample_warning,
            }}
            contextLabel="Muestra del estudiante"
          />
        </Card>
      </div>

      {/* Compact 4-KPI Observed Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Card className="rounded-2xl border-slate-200/80 bg-white p-4 space-y-0.5">
          <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
            <Award className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
            Precisión observada
          </p>
          <p className="text-2xl font-extrabold text-slate-900">
            {formatObservedMetric(obs?.observed_accuracy)}
          </p>
          <p className="text-[11px] text-slate-500">
            {obs?.correct_answers ?? 0} / {obs?.total_answers ?? 0} aciertos
          </p>
        </Card>

        <Card className="rounded-2xl border-slate-200/80 bg-white p-4 space-y-0.5">
          <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
            <ClipboardCheck className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
            Cuestionarios
          </p>
          <p className="text-2xl font-extrabold text-slate-900">
            {obs?.completed_activities ?? 0}
          </p>
          <p className="text-[11px] text-slate-500">
            {obs?.total_attempts ?? 0} intento(s)
          </p>
        </Card>

        <Card className="rounded-2xl border-slate-200/80 bg-white p-4 space-y-0.5">
          <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
            Repasos cerrados
          </p>
          <p className="text-2xl font-extrabold text-slate-900">
            {obs?.completed_reviews_count ?? 0}
          </p>
          <p className="text-[11px] text-slate-500">
            {obs?.active_recommendations_count ?? 0} pendiente(s)
          </p>
        </Card>

        <Card className="rounded-2xl border-slate-200/80 bg-white p-4 space-y-0.5">
          <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
            Tiempo de lectura
          </p>
          <p className="text-2xl font-extrabold text-slate-900">
            {obs?.total_study_minutes ?? 0} min
          </p>
          <p className="text-[11px] text-slate-500">
            En microcontenidos
          </p>
        </Card>
      </div>

      {/* Clean Tab Bar */}
      <div
        role="tablist"
        aria-label="Secciones de seguimiento individual"
        className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1 w-full sm:w-fit overflow-x-auto"
      >
        {TEACHER_STUDENT_DETAIL_TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          const { tabDomId, panelDomId } = getTabElementIds("teacher-student-detail", tab.id);
          return (
            <button
              key={tab.id}
              id={tabDomId}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={panelDomId}
              tabIndex={isActive ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => {
                const { nextTabId, shouldPreventDefault } = resolveTabKeyboardNavigation({
                  key: e.key,
                  tabs: TEACHER_STUDENT_DETAIL_TABS,
                  currentTabId: activeTab,
                });
                if (shouldPreventDefault) e.preventDefault();
                if (nextTabId) {
                  setActiveTab(nextTabId);
                  document.getElementById(getTabElementIds("teacher-student-detail", nextTabId).tabDomId)?.focus();
                }
              }}
              className={`cursor-pointer whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors min-h-[38px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                isActive
                  ? "bg-white text-nexo-primary shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Progreso por tema */}
      {activeTab === "topics" && (
        <div
          role="tabpanel"
          id={getTabElementIds("teacher-student-detail", "topics").panelDomId}
          aria-labelledby={getTabElementIds("teacher-student-detail", "topics").tabDomId}
          tabIndex={0}
          className="space-y-4 focus:outline-none"
        >
          <Card className="rounded-2xl border-indigo-200/80 bg-indigo-50/40 p-4 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Brain className="w-4 h-4 text-indigo-700" aria-hidden="true" />
                <span className="text-sm font-bold text-slate-900">
                  Resumen predictivo del estudiante
                </span>
                <Badge variant={overallPredBand.variant} className="text-[10px]">
                  {overallPredBand.badgeLabel}
                </Badge>
                <Badge variant="outline" className="text-[10px] gap-1 bg-white">
                  <Lock className="w-3 h-3" aria-hidden="true" />
                  Solo lectura
                </Badge>
              </div>
              <div className="text-[11px] text-slate-600 flex flex-wrap gap-3">
                <span>
                  p_mastery:{" "}
                  <strong>{formatPredictiveProbability(pred?.average_p_mastery)}</strong>
                </span>
                <span>
                  Retención est.:{" "}
                  <strong>
                    {formatPredictiveProbability(pred?.average_estimated_retention)}
                  </strong>
                </span>
                {pred?.latest_model_version && (
                  <span className="font-mono">Modelo: {pred.latest_model_version}</span>
                )}
              </div>
            </div>

            <details className="rounded-xl border border-indigo-200/70 bg-white/80 px-3 py-2 text-[11px] text-indigo-950">
              <summary className="cursor-pointer list-none flex items-center justify-between gap-2 font-medium text-indigo-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded">
                <span className="inline-flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-indigo-700 flex-shrink-0" aria-hidden="true" />
                  ¿Cómo interpretar estas estimaciones?
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-indigo-700" aria-hidden="true" />
              </summary>
              <p className="mt-2 pt-2 border-t border-indigo-100 leading-relaxed text-indigo-950">
                {disclaimerText}
              </p>
            </details>
          </Card>

          {kcs.length === 0 ? (
            <Card className="rounded-2xl border-dashed border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
              No hay temas activos registrados para este estudiante en tus secciones.
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-3.5">
              {kcs.map((kc) => {
                const totalAns = kc.observed_metrics.total_answers ?? 0;
                const obsPct =
                  totalAns > 0
                    ? Number(((kc.observed_metrics.observed_accuracy ?? 0) * 100).toFixed(1))
                    : null;
                const kcBand = mapTeacherRetentionBand(
                  kc.predictive_estimate.retention_band
                );

                return (
                  <Card
                    key={kc.knowledge_component_id}
                    className="rounded-2xl border-slate-200/80 bg-white p-4 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          {kc.knowledge_component_name}
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          {kc.course_name || "Curso"} · {kc.unit_title}
                        </p>
                      </div>
                      <SampleRigorCompactBadge
                        sample={{
                          sample_size_students: kc.sample_size_students,
                          sample_size_events: kc.sample_size_events,
                          low_sample_warning: kc.low_sample_warning,
                        }}
                      />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-teal-800">
                          Rendimiento observado
                        </p>
                        <div className="flex items-baseline justify-between">
                          <span className="text-lg font-extrabold text-slate-900">
                            {formatObservedMetric(obsPct)}
                          </span>
                          <span className="text-[11px] text-slate-600">
                            {kc.observed_metrics.correct_answers ?? 0} / {totalAns} aciertos
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          {kc.observed_metrics.attempts_count ?? 0} intento(s) ·{" "}
                          {kc.observed_metrics.completed_reviews ?? 0} repaso(s)
                        </p>
                      </div>

                      <div className="rounded-lg nexo-estimated-card border-dashed border-indigo-300/90 p-3.5 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-800">
                              Estimación del modelo (solo lectura)
                            </p>
                            <Badge variant="outline" className="text-[10px] border-indigo-300 bg-indigo-100/70 text-indigo-900 font-semibold">
                              Estimado
                            </Badge>
                          </div>
                          <Badge variant={kcBand.variant} className="text-[10px]">
                            {kcBand.badgeLabel}
                          </Badge>
                        </div>
                        <div className="flex flex-wrap gap-4 text-xs text-slate-700 tabular-nums">
                          <span>
                            Dominio est.:{" "}
                            <strong>
                              {formatPredictiveProbability(
                                kc.predictive_estimate.p_mastery
                              )}
                            </strong>
                          </span>
                          <span>
                            Retención est.:{" "}
                            <strong>
                              {formatPredictiveProbability(
                                kc.predictive_estimate.estimated_retention
                              )}
                            </strong>
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          {kc.predictive_estimate.model_version
                            ? `Modelo: ${kc.predictive_estimate.model_version}`
                            : "Fase de exploración inicial"}
                        </p>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Historial y repasos */}
      {activeTab === "history" && (
        <div
          role="tabpanel"
          id={getTabElementIds("teacher-student-detail", "history").panelDomId}
          aria-labelledby={getTabElementIds("teacher-student-detail", "history").tabDomId}
          tabIndex={0}
          className="space-y-4 focus:outline-none"
        >
          {evolution.length > 0 && (
            <Card className="rounded-2xl border-slate-200/80 bg-white p-5 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Evolución observada de puntajes
                </h3>
                <p className="text-xs text-slate-500">
                  Puntajes obtenidos en evaluaciones completadas.
                </p>
              </div>
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={evolution} margin={{ top: 10, right: 12, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--nexo-chart-grid)" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--nexo-chart-tick)" }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: "var(--nexo-chart-tick)" }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "var(--nexo-chart-tooltip-bg)",
                        borderColor: "var(--nexo-chart-tooltip-border)",
                        color: "var(--nexo-chart-tooltip-text)",
                        borderRadius: "12px",
                      }}
                      labelStyle={{ color: "var(--nexo-chart-tooltip-text)", fontWeight: 600 }}
                      itemStyle={{ color: "var(--nexo-chart-tooltip-text)" }}
                      formatter={(val: unknown) => [`${val}%`, "Puntaje observado"]}
                    />
                    <Line
                      type="monotone"
                      dataKey="accuracy"
                      stroke="rgb(var(--nexo-primary-text-rgb))"
                      strokeWidth={2.5}
                      dot={{ r: 4 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>
          )}

          <Card className="rounded-2xl border-slate-200/80 bg-white p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Historial de cuestionarios e intentos
            </h3>

            {history.length === 0 ? (
              <p className="text-xs text-slate-500 py-5 text-center">
                El estudiante aún no registra intentos en tus secciones.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                      <th className="py-2.5 pr-4">Actividad</th>
                      <th className="py-2.5 px-3">Sección</th>
                      <th className="py-2.5 px-3">Origen</th>
                      <th className="py-2.5 px-3">Puntaje observado</th>
                      <th className="py-2.5 px-3">Estado</th>
                      <th className="py-2.5 pl-3 text-right">Fecha</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {history.map((item) => (
                      <tr key={item.attempt_id}>
                        <td className="py-2.5 pr-4 font-semibold text-slate-900">
                          <div>{item.activity_title}</div>
                          <div className="text-[10px] text-slate-600">
                            {item.course_name} · Intento #{item.attempt_number}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">{item.section_name}</td>
                        <td className="py-2.5 px-3">
                          <Badge variant="secondary" className="text-[10px]">
                            {item.origin}
                          </Badge>
                        </td>
                        <td className="py-2.5 px-3 font-bold text-slate-900">
                          {item.score !== null && item.score !== undefined
                            ? `${item.score.toFixed(1)}% (${item.correct_answers ?? 0}/${item.total_questions ?? 0})`
                            : "Sin cierre"}
                        </td>
                        <td className="py-2.5 px-3">
                          <Badge
                            variant={item.status === "completed" ? "success" : "info"}
                            className="text-[10px]"
                          >
                            {item.status === "completed" ? "Completado" : item.status}
                          </Badge>
                        </td>
                        <td className="py-2.5 pl-3 text-right text-slate-500 text-[11px]">
                          {new Date(item.completed_at || item.started_at).toLocaleDateString(
                            "es-PE",
                            {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                            }
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Adaptive Reviews Trace (no raw decision_reason) */}
          <Card className="rounded-2xl border-slate-200/80 bg-white p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Seguimiento de repasos adaptativos
            </h3>
            {recommendations.length === 0 ? (
              <p className="text-xs text-slate-500 py-5 text-center">
                Aún no se han emitido recomendaciones adaptativas para este estudiante.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {recommendations.map((rec) => {
                  const statusMeta = mapRecommendationStatus(rec.status);
                  const reasonMeta = mapReasonCode(rec.reason_code);
                  const bandMeta = mapTeacherRetentionBand(rec.retention_band);

                  return (
                    <div
                      key={rec.id}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <BookOpen className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                          <span className="text-xs font-bold text-slate-900">
                            {rec.microcontent_title}
                          </span>
                          <Badge variant={statusMeta.variant} className="text-[10px]">
                            {statusMeta.label}
                          </Badge>
                          {rec.retention_band && (
                            <Badge variant={bandMeta.variant} className="text-[10px]">
                              {bandMeta.badgeLabel}
                            </Badge>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-600">
                          Tema: <strong>{rec.knowledge_component_name}</strong> ·{" "}
                          {reasonMeta.label}
                          {rec.requires_quiz ? " · Incluye cuestionario" : " · Lectura"}
                        </p>
                      </div>

                      <div className="text-[11px] text-slate-500 flex flex-col sm:items-end gap-0.5">
                        <span>
                          {new Date(rec.created_at).toLocaleDateString("es-PE", {
                            day: "2-digit",
                            month: "short",
                          })}
                        </span>
                        {rec.completed_at && (
                          <span className="text-emerald-700 font-medium inline-flex items-center gap-1">
                            <Sparkles className="w-3 h-3" aria-hidden="true" />
                            Completado{" "}
                            {new Date(rec.completed_at).toLocaleDateString("es-PE", {
                              day: "2-digit",
                              month: "short",
                            })}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
