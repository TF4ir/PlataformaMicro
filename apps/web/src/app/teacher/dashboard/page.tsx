"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import {
  Users,
  BookOpen,
  Award,
  TrendingUp,
  AlertCircle,
  ChevronRight,
  ClipboardCheck,
  FileQuestion,
  ChevronDown,
  ArrowUpRight,
  RefreshCw,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  getTeacherDashboard,
  type TeacherDashboardResponse,
} from "@/lib/api/teacher";
import {
  INSUFFICIENT_TEXT,
  MASTERY_THRESHOLDS,
} from "@/lib/data-provenance";
import {
  TEACHER_DASHBOARD_TABS,
  formatObservedMetric,
  formatTeacherErrorGuidance,
} from "@/lib/teacher-analytics";
import {
  getTabElementIds,
  resolveTabKeyboardNavigation,
} from "@/lib/a11y";
import {
  SampleRigorBanner,
  SampleRigorCompactBadge,
} from "@/components/teacher/sample-rigor-banner";
import { PredictiveSummaryPanel } from "@/components/teacher/predictive-disclaimer-card";
import { AdaptiveCyclePanel } from "@/components/teacher/adaptive-cycle-panel";

type DashboardTab = (typeof TEACHER_DASHBOARD_TABS)[number]["id"];

export default function TeacherDashboardPage() {
  const [data, setData] = useState<TeacherDashboardResponse | null>(null);
  const [selectedSectionId, setSelectedSectionId] = useState<string>("all");
  const [activeTab, setActiveTab] = useState<DashboardTab>("summary");
  const [loading, setLoading] = useState(true);
  const [errorInfo, setErrorInfo] = useState<ReturnType<
    typeof formatTeacherErrorGuidance
  > | null>(null);

  const loadDashboard = useCallback(async (sectionId?: string) => {
    try {
      setLoading(true);
      setErrorInfo(null);
      const res = await getTeacherDashboard(
        sectionId === "all" ? undefined : sectionId
      );
      setData(res);
    } catch (err: unknown) {
      setErrorInfo(
        formatTeacherErrorGuidance(err, "el panel de métricas docentes")
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard(selectedSectionId);
  }, [selectedSectionId, loadDashboard]);

  if (loading && !data) {
    return (
      <div className="space-y-6 pb-10 animate-pulse">
        <div className="h-8 w-56 bg-slate-200 rounded" />
        <div className="h-10 w-80 bg-slate-100 rounded-xl" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="h-24 bg-slate-100 rounded-2xl" />
          <div className="h-24 bg-slate-100 rounded-2xl" />
          <div className="h-24 bg-slate-100 rounded-2xl" />
          <div className="h-24 bg-slate-100 rounded-2xl" />
        </div>
        <div className="h-64 bg-slate-100 rounded-2xl" />
      </div>
    );
  }

  const teacherName = data?.teacher_name || "Docente";
  const dist = {
    requiring_reinforcement:
      data?.proficiency_distribution?.requiring_reinforcement ?? 0,
    in_progress: data?.proficiency_distribution?.in_progress ?? 0,
    consolidated: data?.proficiency_distribution?.consolidated ?? 0,
    insufficient_evidence:
      data?.proficiency_distribution?.insufficient_evidence ?? 0,
  };
  const totalStudentsInDist =
    dist.requiring_reinforcement +
    dist.in_progress +
    dist.consolidated +
    dist.insufficient_evidence;

  const percentageOf = (count: number) =>
    totalStudentsInDist > 0
      ? Math.round((count / totalStudentsInDist) * 100)
      : 0;

  const pctConsolidated = percentageOf(dist.consolidated);
  const pctInProgress = percentageOf(dist.in_progress);
  const pctRequiring = percentageOf(dist.requiring_reinforcement);
  const pctInsufficient = percentageOf(dist.insufficient_evidence);

  const observedAccuracyValue =
    data?.observed_summary?.average_accuracy ?? data?.average_accuracy ?? null;
  const averageAccuracyText = data
    ? formatObservedMetric(observedAccuracyValue, {
        unit: "%",
        decimals: 1,
        emptyText: "Sin evidencia aún",
      })
    : "No disponible";

  const observedAnswersCount =
    data?.observed_summary?.total_answers ?? data?.total_answers ?? 0;

  const missingMicrocontentKcs =
    data?.adaptive_cycle?.no_content_available_kcs ?? [];

  return (
    <div className="space-y-6 pb-10">
      {/* Compact Header with Section Filter & Primary Navigation Action */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Hola, {teacherName}
          </h1>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
            Rendimiento observado y ciclo adaptativo de tus secciones.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:flex-initial">
            <select
              aria-label="Filtrar por sección asignada"
              value={selectedSectionId}
              onChange={(e) => setSelectedSectionId(e.target.value)}
              className="w-full sm:w-auto appearance-none bg-white border border-slate-200 text-slate-700 text-xs font-semibold rounded-xl pl-3.5 pr-9 py-2 shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-600/30 min-h-[40px]"
            >
              <option value="all">Todas las secciones</option>
              {data?.sections.map((sec) => (
                <option key={sec.id} value={sec.id}>
                  {sec.name} ({sec.course_name})
                </option>
              ))}
            </select>
            <ChevronDown className="w-4 h-4 text-slate-600 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => loadDashboard(selectedSectionId)}
            disabled={loading}
            className="min-h-[40px] rounded-xl text-xs text-slate-600 gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            Actualizar
          </Button>

          <Button asChild
            size="sm"
            className="bg-nexo-primary hover:bg-nexo-primary-hover text-white min-h-[40px] rounded-xl text-xs font-semibold px-4 gap-1.5"
          >
            <Link href="/teacher/activities">
              <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
              Cuestionarios
            </Link>
          </Button>
        </div>
      </div>

      {errorInfo && (
        <div
          className={
            errorInfo.isAccessDenied
              ? "rounded-2xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              : "rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          }
          role="alert"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-bold">{errorInfo.title}</p>
              <p className="mt-0.5">{errorInfo.message}</p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadDashboard(selectedSectionId)}
            className="rounded-xl text-xs gap-1.5 bg-white w-fit"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Reintentar
          </Button>
        </div>
      )}

      {/* Compact Sample-Size Pill */}
      {data && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SampleRigorBanner
            sample={{
              sample_size_students: data.sample_size_students,
              sample_size_events: data.sample_size_events,
              period_start: data.period_start,
              period_end: data.period_end,
              low_sample_warning: data.low_sample_warning,
            }}
            contextLabel="Muestra observada"
          />

          {missingMicrocontentKcs.length > 0 && (
            <Link
              href={`/teacher/microcontents?kcId=${encodeURIComponent(
              missingMicrocontentKcs[0].knowledge_component_id
              )}`}
              className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50/90 px-3 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100 transition-colors"
            >
              <AlertCircle className="w-3.5 h-3.5 text-amber-600 flex-shrink-0" aria-hidden="true" />
              <span>
                {missingMicrocontentKcs.length} tema(s) sin microcontenido publicado
              </span>
              <span className="font-semibold underline">Publicar →</span>
            </Link>
          )}
        </div>
      )}

      {data && data.sections.length === 0 && !errorInfo && (
        <Card className="rounded-2xl border-dashed border-slate-200 bg-white p-6 text-center space-y-2">
          <Users className="w-8 h-8 text-slate-300 mx-auto" aria-hidden="true" />
          <h2 className="text-sm font-bold text-slate-800">
            Aún no tienes secciones asignadas con actividad
          </h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Cuando te asignen secciones con estudiantes matriculados, verás aquí su progreso observado.
          </p>
        </Card>
      )}

      {/* Compact 4-KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Card className="rounded-xl border-slate-200/90 nexo-observed-card p-4 bg-white space-y-1">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-slate-500">Estudiantes</p>
            <Users className="w-4 h-4 text-teal-700" aria-hidden="true" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 tabular-nums">
            {data ? data.total_students : "—"}
          </p>
          <p className="text-[11px] text-slate-500">
            {data
              ? `${data.total_sections} secc. · ${data.observed_summary?.participating_students ?? 0} con evidencia`
              : "No disponible"}
          </p>
        </Card>

        <Card className="rounded-xl border-slate-200/90 nexo-observed-card p-4 bg-white space-y-1">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-slate-500">Cuestionarios</p>
            <BookOpen className="w-4 h-4 text-purple-700" aria-hidden="true" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 tabular-nums">
            {data ? data.published_activities : "—"}
          </p>
          <p className="text-[11px] text-slate-500">
            {data ? `En ${data.total_courses} curso(s)` : "No disponible"}
          </p>
        </Card>

        <Card className="rounded-xl border-slate-200/90 nexo-observed-card p-4 bg-white space-y-1">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-slate-500">Precisión observada</p>
            <Award className="w-4 h-4 text-emerald-700" aria-hidden="true" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 tabular-nums">
            {averageAccuracyText}
          </p>
          <p className="text-[11px] text-emerald-700 font-medium tabular-nums">
            {data
              ? `${data.total_attempts} intentos · ${observedAnswersCount} resp.`
              : "No disponible"}
          </p>
        </Card>

        <Card className="rounded-xl border-slate-200/90 nexo-observed-card p-4 bg-white space-y-1">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-slate-500">Repasos cerrados</p>
            <TrendingUp className="w-4 h-4 text-amber-700" aria-hidden="true" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 tabular-nums">
            {data ? data.completed_reviews_count : "—"}
          </p>
          <p className="text-[11px] text-slate-500 tabular-nums">
            {data
              ? `${data.active_recommendations_count} activo(s)`
              : "No disponible"}
          </p>
        </Card>
      </div>

      {/* Clean Tab Bar */}
      <div
        role="tablist"
        aria-label="Vistas del panel docente"
        className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1 w-full sm:w-fit overflow-x-auto"
      >
        {TEACHER_DASHBOARD_TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          const { tabDomId, panelDomId } = getTabElementIds("teacher-dashboard", tab.id);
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
                  tabs: TEACHER_DASHBOARD_TABS,
                  currentTabId: activeTab,
                });
                if (shouldPreventDefault) e.preventDefault();
                if (nextTabId) {
                  setActiveTab(nextTabId);
                  document.getElementById(getTabElementIds("teacher-dashboard", nextTabId).tabDomId)?.focus();
                }
              }}
              className={`cursor-pointer whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors min-h-[38px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                isActive
                  ? "bg-white text-nexo-primary shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {tab.label}
              {tab.id === "adaptive" && missingMicrocontentKcs.length > 0 && (
                <span className="ml-1.5 inline-flex items-center justify-center rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                  {missingMicrocontentKcs.length}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Resumen (Default) */}
      {activeTab === "summary" && (
        <div
          role="tabpanel"
          id={getTabElementIds("teacher-dashboard", "summary").panelDomId}
          aria-labelledby={getTabElementIds("teacher-dashboard", "summary").tabDomId}
          tabIndex={0}
          className="space-y-5 focus:outline-none"
        >
          <Card className="rounded-2xl border-slate-200/80 p-5 bg-white shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Distribución observada de consolidación
                </h2>
                <p className="text-xs text-slate-500">
                  Basada únicamente en respuestas registradas ({MASTERY_THRESHOLDS.consolidated}%+ consolidado).
                </p>
              </div>
              <Button asChild variant="outline" size="sm" className="rounded-xl text-xs gap-1.5 min-h-[38px]">
                <Link href="/teacher/students">
                  Ver estudiantes
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </Button>
            </div>

            <div className="h-3 w-full bg-slate-100 rounded-full overflow-hidden flex">
              <div
                style={{ width: `${pctConsolidated}%` }}
                className="bg-emerald-500 h-full transition-all"
                title={`Consolidados: ${dist.consolidated} (${pctConsolidated}%)`}
              />
              <div
                style={{ width: `${pctInProgress}%` }}
                className="bg-amber-400 h-full transition-all"
                title={`En proceso: ${dist.in_progress} (${pctInProgress}%)`}
              />
              <div
                style={{ width: `${pctRequiring}%` }}
                className="bg-rose-400 h-full transition-all"
                title={`Refuerzo sugerido: ${dist.requiring_reinforcement} (${pctRequiring}%)`}
              />
              <div
                style={{ width: `${pctInsufficient}%` }}
                className="bg-slate-300 h-full transition-all"
                title={`Sin evidencia suficiente: ${dist.insufficient_evidence} (${pctInsufficient}%)`}
              />
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div className="flex items-center justify-between rounded-xl bg-emerald-50/70 border border-emerald-100 px-3 py-2">
                <span className="font-semibold text-emerald-950">Consolidados</span>
                <span className="font-bold text-emerald-800">
                  {data ? `${dist.consolidated} (${pctConsolidated}%)` : "—"}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-amber-50/70 border border-amber-100 px-3 py-2">
                <span className="font-semibold text-amber-950">En proceso</span>
                <span className="font-bold text-amber-800">
                  {data ? `${dist.in_progress} (${pctInProgress}%)` : "—"}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-rose-50/70 border border-rose-100 px-3 py-2">
                <span className="font-semibold text-rose-950">Refuerzo sug.</span>
                <span className="font-bold text-rose-800">
                  {data ? `${dist.requiring_reinforcement} (${pctRequiring}%)` : "—"}
                </span>
              </div>
              <div
                className="flex items-center justify-between rounded-xl bg-slate-50 border border-slate-200 px-3 py-2"
                title={INSUFFICIENT_TEXT}
              >
                <span className="font-semibold text-slate-800">Sin evidencia</span>
                <span className="font-bold text-slate-700">
                  {data ? `${dist.insufficient_evidence} (${pctInsufficient}%)` : "—"}
                </span>
              </div>
            </div>
          </Card>

          {/* Actionable Student Lists */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Card className="rounded-2xl border-slate-200/80 p-5 bg-white shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                  Refuerzo sugerido
                </h3>
                <Badge variant="warning" className="text-[11px]">
                  {data ? `${data.students_requiring_reinforcement.length}` : "—"}
                </Badge>
              </div>

              {!data ? (
                <p className="py-6 text-center text-xs text-slate-600">
                  No se pudo consultar la lista.
                </p>
              ) : data.students_requiring_reinforcement.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  No hay estudiantes con refuerzo sugerido en este filtro.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {data.students_requiring_reinforcement.map((st) => (
                    <div
                      key={st.id}
                      className="py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-xs text-slate-900 truncate">
                            {st.name}
                          </span>
                          <span className="text-[10px] text-slate-600 font-mono">
                            {st.code || "EST"}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">
                          {st.section_name}
                          {st.weak_kc_name ? ` · ${st.weak_kc_name}` : ""}
                        </p>
                        <SampleRigorCompactBadge
                          sample={{
                            sample_size_students: 1,
                            sample_size_events: st.sample_size,
                            low_sample_warning: st.low_sample_warning,
                          }}
                        />
                      </div>

                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <span className="text-xs font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md">
                          {formatObservedMetric(st.accuracy)}
                        </span>
                        <Button asChild
                          variant="ghost"
                          size="sm"
                          className="h-9 w-9 p-0 text-slate-500 hover:text-teal-700"
                        >
                          <Link
                            href={`/teacher/students/${encodeURIComponent(st.id)}`}
                            aria-label={`Ver detalle de ${st.name}`}
                          >
                            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                          </Link>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="rounded-2xl border-slate-200/80 p-5 bg-white shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                  Precisión consolidada
                </h3>
                <Badge variant="success" className="text-[11px]">
                  {data ? `${data.students_on_track.length}` : "—"}
                </Badge>
              </div>

              {!data ? (
                <p className="py-6 text-center text-xs text-slate-600">
                  No se pudo consultar la lista.
                </p>
              ) : data.students_on_track.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  Aún no hay estudiantes consolidados en este filtro.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {data.students_on_track.map((st) => (
                    <div
                      key={st.id}
                      className="py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-xs text-slate-900 truncate">
                            {st.name}
                          </span>
                          <span className="text-[10px] text-slate-600 font-mono">
                            {st.code || "EST"}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">
                          {st.section_name}
                        </p>
                        <SampleRigorCompactBadge
                          sample={{
                            sample_size_students: 1,
                            sample_size_events: st.sample_size,
                            low_sample_warning: st.low_sample_warning,
                          }}
                        />
                      </div>

                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md">
                          {formatObservedMetric(st.accuracy)}
                        </span>
                        <Button asChild
                          variant="ghost"
                          size="sm"
                          className="h-9 w-9 p-0 text-slate-500 hover:text-teal-700"
                        >
                          <Link
                            href={`/teacher/students/${encodeURIComponent(st.id)}`}
                            aria-label={`Ver detalle de ${st.name}`}
                          >
                            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                          </Link>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* Tab 2: Ciclo adaptativo */}
      {activeTab === "adaptive" && data && (
        <div
          role="tabpanel"
          id={getTabElementIds("teacher-dashboard", "adaptive").panelDomId}
          aria-labelledby={getTabElementIds("teacher-dashboard", "adaptive").tabDomId}
          tabIndex={0}
          className="focus:outline-none"
        >
          <AdaptiveCyclePanel cycle={data.adaptive_cycle} />
        </div>
      )}

      {/* Tab 3: Estado predictivo */}
      {activeTab === "predictive" && data && (
        <div
          role="tabpanel"
          id={getTabElementIds("teacher-dashboard", "predictive").panelDomId}
          aria-labelledby={getTabElementIds("teacher-dashboard", "predictive").tabDomId}
          tabIndex={0}
          className="focus:outline-none"
        >
          <PredictiveSummaryPanel predictive={data.predictive_summary} />
        </div>
      )}

      {/* Compact Quick Shortcuts Strip */}
      <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
        <span className="text-slate-600 font-medium mr-1">Accesos rápidos:</span>
        <Link
          href="/teacher/microcontents"
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 transition-colors"
        >
          <BookOpen className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
          Microcontenidos
        </Link>
        <Link
          href="/teacher/questions"
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 transition-colors"
        >
          <FileQuestion className="w-3.5 h-3.5 text-purple-700" aria-hidden="true" />
          Banco de preguntas
        </Link>
        <Link
          href="/teacher/reports"
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 transition-colors"
        >
          <TrendingUp className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />
          Reportes analíticos
        </Link>
      </div>
    </div>
  );
}
