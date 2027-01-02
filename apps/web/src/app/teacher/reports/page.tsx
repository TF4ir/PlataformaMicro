"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BarChart3,
  Brain,
  ChevronDown,
  Download,
  Filter,
  HelpCircle,
  Info,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { AdaptiveCyclePanel } from "@/components/teacher/adaptive-cycle-panel";
import { PredictiveSummaryPanel } from "@/components/teacher/predictive-disclaimer-card";
import {
  getTeacherDashboard,
  getTeacherReports,
  type TeacherReportsResponse,
  type TeacherSectionSummary,
} from "@/lib/api/teacher";
import {
  downloadResearchExportCsv,
  fetchResearchExportJson,
  type ResearchExportKind,
} from "@/lib/api/research";
import { MASTERY_THRESHOLDS } from "@/lib/data-provenance";
import { mapActivityTypeMeta } from "@/lib/activity-types";
import {
  TEACHER_REPORTS_TABS,
  buildPseudonymousHeatmapCsv,
  extractTopErrorQuestions,
  formatObservedMetric,
  formatPredictiveProbability,
  formatTeacherErrorGuidance,
  mapTeacherPredictiveDisclaimer,
  mapTeacherRetentionBand,
} from "@/lib/teacher-analytics";
import {
  getTabElementIds,
  resolveTabKeyboardNavigation,
} from "@/lib/a11y";

type ReportsTab = (typeof TEACHER_REPORTS_TABS)[number]["id"];

export default function TeacherReportsPage() {
  const [reports, setReports] = useState<TeacherReportsResponse | null>(null);
  const [availableSections, setAvailableSections] = useState<
    TeacherSectionSummary[]
  >([]);
  const [selectedSectionId, setSelectedSectionId] = useState<string>("");
  const [selectedCourseId, setSelectedCourseId] = useState<string>("");
  const [activeTab, setActiveTab] = useState<ReportsTab>("performance");
  const [loading, setLoading] = useState(true);
  const [errorInfo, setErrorInfo] = useState<ReturnType<
    typeof formatTeacherErrorGuidance
  > | null>(null);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [researchBusy, setResearchBusy] = useState<string | null>(null);
  const [researchNotice, setResearchNotice] = useState<string | null>(null);

  const handleResearchExport = async (
    kind: ResearchExportKind,
    format: "csv" | "json",
  ) => {
    const key = `${kind}:${format}`;
    setResearchBusy(key);
    setResearchNotice(null);
    try {
      const params = {
        course_id: selectedCourseId || undefined,
        section_id: selectedSectionId || undefined,
      };
      const stamp = new Date().toISOString().slice(0, 10);
      if (format === "csv") {
        const csvText = await downloadResearchExportCsv(kind, params);
        const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${kind}_${stamp}.csv`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      } else {
        const jsonPayload = await fetchResearchExportJson(kind, params);
        const blob = new Blob([JSON.stringify(jsonPayload, null, 2)], {
          type: "application/json;charset=utf-8;",
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${kind}_${stamp}.json`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      }
      setResearchNotice(`Exportación ${kind}.${format} descargada sin PII.`);
    } catch (err: unknown) {
      setResearchNotice(
        err instanceof Error
          ? err.message
          : "No se pudo completar la exportación de investigación.",
      );
    } finally {
      setResearchBusy(null);
    }
  };

  useEffect(() => {
    let active = true;
    getTeacherDashboard()
      .then((dash) => {
        if (active && Array.isArray(dash.sections)) {
          setAvailableSections(dash.sections);
        }
      })
      .catch(() => {
        // Non-blocking: sections_summary from reports will still populate fallback filters
      });
    return () => {
      active = false;
    };
  }, []);

  const loadReports = useCallback(async () => {
    try {
      setLoading(true);
      setErrorInfo(null);
      const data = await getTeacherReports(
        selectedSectionId || undefined,
        selectedCourseId || undefined
      );
      setReports(data);
    } catch (err: unknown) {
      setErrorInfo(
        formatTeacherErrorGuidance(err, "los reportes analíticos de la cohorte")
      );
      setReports(null);
    } finally {
      setLoading(false);
    }
  }, [selectedSectionId, selectedCourseId]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const handleExportCSV = () => {
    if (!reports) return;
    try {
      const sanitizedRows = (reports.mastery_heatmap?.rows || []).map((row) => {
        const mappedKcs: Record<string, { accuracy?: number; status?: string }> =
          {};
        for (const [kcId, cell] of Object.entries(row.kcs || {})) {
          mappedKcs[kcId] = {
            accuracy:
              typeof cell?.accuracy === "number" ? cell.accuracy : undefined,
            status:
              typeof cell?.status === "string" ? cell.status : undefined,
          };
        }
        return {
          student_code: row.student_code,
          section_name: row.section_name,
          kcs: mappedKcs,
        };
      });

      const csvContent = buildPseudonymousHeatmapCsv({
        kcs: reports.mastery_heatmap?.kcs || [],
        rows: sanitizedRows,
      });

      const blob = new Blob([csvContent], {
        type: "text/csv;charset=utf-8;",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.setAttribute("href", url);
      link.setAttribute(
        "download",
        `telemetria_observada_${new Date().toISOString().slice(0, 10)}.csv`
      );
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      setDownloadSuccess(true);
      setTimeout(() => setDownloadSuccess(false), 3500);
    } catch (err) {
      console.error("Export error:", err);
    }
  };

  const courseOptionsMap = new Map<string, string>();
  for (const sec of availableSections) {
    if (sec.course_id && sec.course_name) {
      courseOptionsMap.set(sec.course_id, sec.course_name);
    }
  }
  for (const sec of reports?.sections_summary || []) {
    if (sec.course_id && sec.course_name) {
      courseOptionsMap.set(sec.course_id, sec.course_name);
    }
  }
  const courseOptions = Array.from(courseOptionsMap.entries()).map(
    ([id, name]) => ({ id, name })
  );

  const sectionOptions = (
    availableSections.length > 0
      ? availableSections.map((s) => ({
          id: s.id,
          name: s.name,
          course_id: s.course_id,
          course_name: s.course_name,
        }))
      : (reports?.sections_summary || []).map((s) => ({
          id: s.section_id,
          name: s.section_name,
          course_id: s.course_id || "",
          course_name: s.course_name || "",
        }))
  ).filter((sec) => !selectedCourseId || sec.course_id === selectedCourseId);

  if (loading && !reports) {
    return (
      <div className="space-y-6 pb-10 animate-pulse">
        <div className="h-8 w-56 bg-slate-200 rounded" />
        <div className="h-12 bg-slate-100 rounded-xl" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="h-24 bg-slate-100 rounded-2xl" />
          <div className="h-24 bg-slate-100 rounded-2xl" />
          <div className="h-24 bg-slate-100 rounded-2xl" />
          <div className="h-24 bg-slate-100 rounded-2xl" />
        </div>
        <div className="h-64 bg-slate-100 rounded-2xl" />
      </div>
    );
  }

  const aiInsight = reports?.ai_insight;
  const sectionsSummary = reports?.sections_summary || [];
  const heatmap = reports?.mastery_heatmap;
  const kcOverview = reports?.kc_performance_overview || [];
  const trajectory = reports?.retention_growth_trajectory || [];
  const scoreDistribution = reports?.score_distribution || [];
  const topErrorQuestions = extractTopErrorQuestions(
    reports?.top_error_questions
  );
  const observedSummary = reports?.observed_summary;
  const activityTypeBreakdown = reports?.activity_type_breakdown || [];
  const dataUnavailable = Boolean(errorInfo) && !reports;
  const disclaimerText = mapTeacherPredictiveDisclaimer(
    reports?.predictive_summary?.disclaimer_code
  );

  return (
    <div className="space-y-6 pb-10">
      {/* Compact Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Reportes
          </h1>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
            Resumen de desempeño por tema, cuestionarios y repasos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {courseOptions.length > 0 && (
            <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 h-10 shadow-2xs focus-within:ring-2 focus-within:ring-nexo-primary">
              <Filter className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
              <select
                aria-label="Filtrar por asignatura"
                value={selectedCourseId}
                onChange={(e) => {
                  setSelectedCourseId(e.target.value);
                  setSelectedSectionId("");
                }}
                className="text-xs font-medium text-slate-700 bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded"
              >
                <option value="">Todas las asignaturas</option>
                {courseOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {sectionOptions.length > 0 && (
            <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 h-10 shadow-2xs focus-within:ring-2 focus-within:ring-nexo-primary">
              <select
                aria-label="Filtrar por sección"
                value={selectedSectionId}
                onChange={(e) => setSelectedSectionId(e.target.value)}
                className="text-xs font-medium text-slate-700 bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded"
              >
                <option value="">Todas las secciones</option>
                {sectionOptions.map((sec) => (
                  <option key={sec.id} value={sec.id}>
                    {sec.name}
                    {sec.course_name ? ` (${sec.course_name})` : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={loadReports}
            disabled={loading}
            className="h-10 rounded-xl text-xs text-slate-600 gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            Actualizar
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={handleExportCSV}
            disabled={!reports || (heatmap?.rows?.length ?? 0) === 0}
            variant="outline"
            className="h-10 rounded-xl text-xs gap-1.5 border-slate-200 hover:border-teal-400 bg-white shadow-2xs"
          >
            <Download className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
            {downloadSuccess ? "¡CSV listo!" : "Exportar CSV"}
          </Button>
        </div>
      </div>

      {errorInfo && (
        <div
          className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          role="alert"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-bold">{errorInfo.title}</p>
              <p className="mt-0.5">{errorInfo.message}</p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={loadReports}
            className="rounded-xl border-amber-300 bg-white text-amber-900 hover:bg-amber-100 text-xs gap-1.5 w-fit"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Reintentar
          </Button>
        </div>
      )}

      {/* Compact 4-KPI Summary Strip */}
      {observedSummary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <Card className="rounded-xl border-slate-200/90 nexo-observed-card p-4 bg-white space-y-0.5">
            <p className="text-[11px] font-semibold text-slate-500">
              Estudiantes activos
            </p>
            <p className="text-2xl font-extrabold text-slate-900 tabular-nums">
              {observedSummary.participating_students ?? 0}
            </p>
            <p className="text-[11px] text-slate-500">Con respuestas</p>
          </Card>

          <Card className="rounded-xl border-slate-200/90 nexo-observed-card p-4 bg-white space-y-0.5">
            <p className="text-[11px] font-semibold text-slate-500">
              Precisión promedio
            </p>
            <p className="text-2xl font-extrabold text-teal-800 tabular-nums">
              {formatObservedMetric(observedSummary.average_accuracy, {
                emptyText: "Sin respuestas aún",
              })}
            </p>
            <p className="text-[11px] text-slate-500 tabular-nums">
              {observedSummary.correct_answers ?? 0} /{" "}
              {observedSummary.total_answers ?? 0} resp.
            </p>
          </Card>

          <Card className="rounded-xl border-slate-200/90 nexo-observed-card p-4 bg-white space-y-0.5">
            <p className="text-[11px] font-semibold text-slate-500">
              Puntaje promedio
            </p>
            <p className="text-2xl font-extrabold text-slate-900 tabular-nums">
              {formatObservedMetric(observedSummary.average_score, {
                unit: "/100",
                decimals: 1,
                emptyText: "Sin respuestas aún",
              })}
            </p>
            <p className="text-[11px] text-slate-500 tabular-nums">
              {observedSummary.completed_attempts ?? 0} de{" "}
              {observedSummary.total_attempts ?? 0} intentos
            </p>
          </Card>

          <Card className="rounded-xl border-slate-200/90 nexo-observed-card p-4 bg-white space-y-0.5">
            <p className="text-[11px] font-semibold text-slate-500">
              Repasos cerrados
            </p>
            <p className="text-2xl font-extrabold text-slate-900 tabular-nums">
              {sectionsSummary.reduce(
                (acc, sec) => acc + (sec.reviews_completed ?? 0),
                0
              )}
            </p>
            <p className="text-[11px] text-slate-500">
              En secciones filtradas
            </p>
          </Card>
        </div>
      )}

      {/* Clean Tab Bar */}
      <div
        role="tablist"
        aria-label="Secciones de reportes analíticos"
        className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1 w-full sm:w-fit overflow-x-auto"
      >
        {TEACHER_REPORTS_TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          const { tabDomId, panelDomId } = getTabElementIds("teacher-reports", tab.id);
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
                  tabs: TEACHER_REPORTS_TABS,
                  currentTabId: activeTab,
                });
                if (shouldPreventDefault) e.preventDefault();
                if (nextTabId) {
                  setActiveTab(nextTabId);
                  document.getElementById(getTabElementIds("teacher-reports", nextTabId).tabDomId)?.focus();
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

      {/* Tab 1: Rendimiento por tema */}
      {activeTab === "performance" && (
        <div
          role="tabpanel"
          id={getTabElementIds("teacher-reports", "performance").panelDomId}
          aria-labelledby={getTabElementIds("teacher-reports", "performance").tabDomId}
          tabIndex={0}
          className="space-y-5 focus:outline-none"
        >
          {aiInsight ? (
            <div className="rounded-2xl p-5 bg-gradient-to-r from-nexo-sidebar-deep via-nexo-sidebar to-nexo-sidebar-hover border border-nexo-sidebar-border/60 text-white shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1.5 max-w-2xl">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-nexo-sidebar-accent">
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  Síntesis respaldada
                </span>
                <h2 className="text-base sm:text-lg font-bold tracking-tight text-white">
                  {aiInsight.title}
                </h2>
                <p className="text-white/90 text-xs leading-relaxed">
                  {aiInsight.message}
                </p>
              </div>
              {aiInsight.recommended_focus_kc && (
                <Button asChild className="bg-nexo-sidebar-accent hover:opacity-90 text-nexo-sidebar font-bold text-xs rounded-xl min-h-[40px]">
                  <Link href="/teacher/activities" className="flex-shrink-0">
                    Programar repaso ({aiInsight.recommended_focus_kc})
                  </Link>
                </Button>
              )}
            </div>
          ) : !loading && reports ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-3 flex items-center gap-2.5 text-xs text-slate-600">
              <Brain className="w-4 h-4 text-slate-600 flex-shrink-0" aria-hidden="true" />
              <span>
                Aún no hay suficientes respuestas para generar un resumen automático.
              </span>
            </div>
          ) : null}

          {sectionsSummary.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {sectionsSummary.map((sec) => (
                <Card
                  key={sec.section_id}
                  className="rounded-2xl border-slate-200/80 p-4 bg-white shadow-xs space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">
                        {sec.section_name}
                      </p>
                      {sec.course_name && (
                        <p className="text-[11px] text-slate-500 truncate">{sec.course_name}</p>
                      )}
                    </div>
                    <Badge variant="outline" className="text-[10px] flex-shrink-0">
                      {sec.students_count} est.
                    </Badge>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <p className="text-[10px] uppercase font-bold text-slate-600">
                        Puntaje prom.
                      </p>
                      <p className="text-lg font-extrabold text-slate-900">
                        {formatObservedMetric(sec.average_score, {
                          unit: "/100",
                          decimals: 1,
                        })}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase font-bold text-slate-600">
                        Precisión
                      </p>
                      <p className="text-lg font-extrabold text-teal-800 tabular-nums">
                        {formatObservedMetric(sec.average_accuracy, {
                          emptyText: "Sin datos",
                        })}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 text-[11px] text-slate-500 tabular-nums">
                    <span>{sec.sample_size_events ?? 0} resp.</span>
                    <span className="text-teal-700 font-semibold">
                      {sec.reviews_completed} repasos
                    </span>
                  </div>
                </Card>
              ))}
            </div>
          )}

          {/* Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Card className="rounded-2xl border-slate-200/80 p-5 bg-white shadow-xs space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Precisión por tema
                </h2>
                <p className="text-xs text-slate-500">
                  Porcentaje de aciertos en cuestionarios.
                </p>
              </div>

              <div className="h-64 w-full">
                {kcOverview.some(
                  (kc) =>
                    typeof kc.average_accuracy === "number" &&
                    Number.isFinite(kc.average_accuracy)
                ) ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={kcOverview}
                      margin={{ top: 10, right: 10, left: -20, bottom: 25 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="var(--nexo-chart-grid)"
                      />
                      <XAxis
                        dataKey="kc_name"
                        tick={{ fontSize: 11, fill: "var(--nexo-chart-tick)" }}
                        interval={0}
                        angle={-15}
                        textAnchor="end"
                      />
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
                        formatter={(val: unknown) => [
                          typeof val === "number" ? `${val.toFixed(1)}%` : "Sin respuestas aún",
                          "Precisión",
                        ]}
                      />
                      <Bar
                        dataKey="average_accuracy"
                        fill="rgb(var(--nexo-primary-text-rgb))"
                        radius={[6, 6, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-center gap-2 rounded-xl bg-slate-50 border border-dashed border-slate-200 px-6">
                    <BarChart3 className="w-7 h-7 text-slate-600" aria-hidden="true" />
                    <p className="text-xs font-semibold text-slate-700">
                      {dataUnavailable ? "Consulta no disponible" : "Sin respuestas aún"}
                    </p>
                  </div>
                )}
              </div>
            </Card>

            <Card className="rounded-2xl border-slate-200/80 p-5 bg-white shadow-xs space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Distribución de puntajes
                </h2>
                <p className="text-xs text-slate-500">
                  Intentos completados por rango (0–100).
                </p>
              </div>

              <div className="h-64 w-full">
                {scoreDistribution.some((b) => (b.attempts_count ?? 0) > 0) ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={scoreDistribution}
                      margin={{ top: 10, right: 10, left: -20, bottom: 10 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="var(--nexo-chart-grid)"
                      />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: "var(--nexo-chart-tick)" }}
                      />
                      <YAxis
                        allowDecimals={false}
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
                        formatter={(val: unknown) => [
                          `${val} intento(s)`,
                          "Frecuencia",
                        ]}
                      />
                      <Bar
                        dataKey="attempts_count"
                        fill="rgb(var(--nexo-primary-text-rgb))"
                        radius={[6, 6, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-center gap-2 rounded-xl bg-slate-50 border border-dashed border-slate-200 px-6">
                    <BarChart3 className="w-7 h-7 text-slate-600" aria-hidden="true" />
                    <p className="text-xs font-semibold text-slate-700">
                      Sin intentos completados en el filtro actual
                    </p>
                  </div>
                )}
              </div>
            </Card>
          </div>

          {/* Experimental Activity Purpose Breakdown */}
          {activityTypeBreakdown.length > 0 && (
            <Card className="rounded-2xl border-slate-200/80 p-5 bg-white shadow-xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Comparativa por tipo de evaluación
                  </h2>
                  <p className="text-xs text-slate-500">
                    Resultados separados por tipo de cuestionario.
                  </p>
                </div>
                <Badge variant="outline" className="text-[10px] w-fit">
                  {activityTypeBreakdown.length} categorías
                </Badge>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {activityTypeBreakdown.map((item) => {
                  const typeMeta = mapActivityTypeMeta(item.activity_type);
                  return (
                    <div
                      key={item.activity_type}
                      className="rounded-xl border border-slate-200 p-3.5 space-y-2 bg-slate-50/40"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Badge
                          variant="outline"
                          className={`text-[10px] font-semibold ${typeMeta.badgeClassName}`}
                        >
                          {typeMeta.shortLabel}
                        </Badge>
                        <span className="text-[11px] font-semibold text-slate-500">
                          {item.activities_count} act.
                        </span>
                      </div>
                      <p className="text-xs font-bold text-slate-900">
                        {typeMeta.label}
                      </p>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="bg-white rounded-lg p-2 border border-slate-100">
                          <p className="text-[10px] text-slate-600 font-semibold uppercase">
                            Puntaje
                          </p>
                          <p className="font-bold text-slate-900">
                            {formatObservedMetric(item.average_score, { unit: "%" })}
                          </p>
                        </div>
                        <div className="bg-white rounded-lg p-2 border border-slate-100">
                          <p className="text-[10px] text-slate-600 font-semibold uppercase">
                            Precisión
                          </p>
                          <p className="font-bold text-slate-900">
                            {formatObservedMetric(item.average_accuracy, { unit: "%" })}
                          </p>
                        </div>
                      </div>
                      <div className="pt-1 border-t border-slate-200/70 flex items-center justify-between text-[11px] text-slate-600 tabular-nums">
                        <span>{item.completed_attempts} intentos</span>
                        <span>{item.sample_size_events ?? 0} resp.</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {/* KC Observed vs Read-Only Predictive Table */}
          <Card className="rounded-2xl border-slate-200/80 p-5 bg-white shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">
                Desglose por tema
              </h2>
              <Badge variant="outline" className="text-[10px] w-fit">
                {kcOverview.length} temas
              </Badge>
            </div>

            <details className="rounded-xl border border-indigo-200/70 bg-indigo-50/40 px-3.5 py-2 text-xs text-indigo-950">
              <summary className="cursor-pointer list-none flex items-center justify-between gap-2 font-medium text-[11px] text-indigo-900">
                <span className="inline-flex items-center gap-1.5">
                  <Info className="h-3.5 w-3.5 text-indigo-700" aria-hidden="true" />
                  ¿Cómo interpretar la estimación de repaso?
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-indigo-700" aria-hidden="true" />
              </summary>
              <p className="mt-2 pt-2 border-t border-indigo-200/60 text-[11px] leading-relaxed">
                {disclaimerText}
              </p>
            </details>

            {kcOverview.length === 0 ? (
              <p className="text-xs text-slate-500 py-5 text-center">
                No hay temas con métricas en este filtro.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                      <th className="py-2.5 px-3">Tema</th>
                      <th className="py-2.5 px-3">Precisión</th>
                      <th className="py-2.5 px-3">Dominio est.</th>
                      <th className="py-2.5 px-3">Retención est.</th>
                      <th className="py-2.5 px-3">Estado sugerido</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {kcOverview.map((kc) => {
                      const band = mapTeacherRetentionBand(
                        kc.predictive_estimate?.retention_band
                      );
                      const observedAcc =
                        kc.observed_metrics?.observed_accuracy ??
                        kc.average_accuracy;
                      const totalAnswers = kc.observed_metrics?.total_answers ?? 0;
                      const correctAnswers =
                        kc.observed_metrics?.correct_answers ?? 0;

                      return (
                        <tr key={kc.kc_id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-3">
                            <p className="font-bold text-slate-900">{kc.kc_name}</p>
                            {(kc.course_name || kc.unit_title) && (
                              <p className="text-[11px] text-slate-500">
                                {[kc.course_name, kc.unit_title]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-3 tabular-nums">
                            <p className="font-bold text-teal-800">
                              {formatObservedMetric(observedAcc, {
                                emptyText: "Sin respuestas aún",
                              })}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {correctAnswers}/{totalAnswers} aciertos
                            </p>
                          </td>
                          <td className="py-3 px-3 font-semibold text-indigo-900">
                            {formatPredictiveProbability(
                              kc.predictive_estimate?.average_p_mastery
                            )}
                          </td>
                          <td className="py-3 px-3 font-semibold text-indigo-900">
                            {formatPredictiveProbability(
                              kc.predictive_estimate?.average_estimated_retention
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <Badge variant={band.variant} className="text-[10px]">
                              {band.badgeLabel}
                            </Badge>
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
      )}

      {/* Tab 2: Preguntas y evolución */}
      {activeTab === "questions" && (
        <div
          role="tabpanel"
          id={getTabElementIds("teacher-reports", "questions").panelDomId}
          aria-labelledby={getTabElementIds("teacher-reports", "questions").tabDomId}
          tabIndex={0}
          className="space-y-5 focus:outline-none"
        >
          <Card className="rounded-2xl border-slate-200/80 p-5 bg-white shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <HelpCircle className="h-4 w-4 text-amber-600" aria-hidden="true" />
                Preguntas con mayor tasa de error
              </h2>
              <Badge variant="outline" className="text-[10px] w-fit">
                {topErrorQuestions.length} preguntas
              </Badge>
            </div>

            {topErrorQuestions.length === 0 ? (
              <p className="text-xs text-slate-500 py-5 text-center">
                Aún no hay suficientes respuestas por reactivo para identificar patrones de error.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {topErrorQuestions.map((q) => (
                  <div
                    key={q.questionId}
                    className="rounded-xl border border-slate-200 p-3.5 space-y-2 bg-slate-50/40"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge variant="outline" className="text-[10px] bg-white">
                        {q.knowledgeComponentName}
                      </Badge>
                      <Badge variant="warning" className="text-[10px]">
                        {q.errorRateDisplay} de error
                      </Badge>
                    </div>

                    <p className="text-xs font-semibold text-slate-900 leading-relaxed">
                      {q.questionText}
                    </p>

                    {q.activityTitle && (
                      <p className="text-[11px] text-slate-500">
                        Cuestionario: {q.activityTitle}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 text-[11px] text-slate-600 tabular-nums">
                      <span>
                        {q.incorrectAnswers} errores de {q.totalAnswers} resp.
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="rounded-2xl border-slate-200/80 p-5 bg-white shadow-xs space-y-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Evolución semanal de precisión
              </h2>
              <p className="text-xs text-slate-500">
                Porcentaje promedio de aciertos semana a semana.
              </p>
            </div>

            {trajectory.every((point) => point.historical_observed === null) ? (
              <div className="h-52 flex flex-col items-center justify-center text-center gap-2 rounded-xl bg-slate-50 border border-dashed border-slate-200 px-6">
                <BarChart3 className="w-7 h-7 text-slate-600" aria-hidden="true" />
                <p className="text-xs font-semibold text-slate-700">
                  {dataUnavailable ? "No se pudo consultar la evolución" : "Aún no hay respuestas semanales"}
                </p>
              </div>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={trajectory}
                    margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke="var(--nexo-chart-grid)"
                    />
                    <XAxis
                      dataKey="period"
                      tick={{ fontSize: 11, fill: "var(--nexo-chart-tick)" }}
                    />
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
                      formatter={(value: unknown) => [
                        value === null || value === undefined
                          ? "Sin datos"
                          : `${value}%`,
                        "Precisión",
                      ]}
                    />
                    <Line
                      type="monotone"
                      dataKey="historical_observed"
                      name="Precisión"
                      stroke="rgb(var(--nexo-primary-text-rgb))"
                      strokeWidth={2.5}
                      dot={{ r: 4 }}
                      connectNulls={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>

          <Card className="rounded-2xl border-slate-200/80 p-5 bg-white shadow-xs space-y-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Mapa de calor por estudiante y tema
              </h2>
              <p className="text-xs text-slate-500">
                Haz clic en un estudiante para abrir su detalle autorizado.
              </p>
            </div>

            {heatmap && heatmap.rows.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-center border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 font-bold text-[10px] uppercase">
                      <th className="py-2.5 px-3 text-left font-semibold">
                        Estudiante
                      </th>
                      <th className="py-2.5 px-3 text-left font-semibold">Sección</th>
                      {heatmap.kcs.map((kc) => (
                        <th
                          key={kc.id}
                          className="py-2.5 px-3 font-semibold min-w-[100px]"
                        >
                          {kc.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {heatmap.rows.map((row) => (
                      <tr key={row.student_id} className="hover:bg-slate-50/60">
                        <td className="py-2.5 px-3 text-left font-semibold text-slate-900">
                          <Link
                            href={`/teacher/students/${row.student_id}`}
                            className="hover:text-teal-700 hover:underline"
                          >
                            {row.student_name}
                          </Link>{" "}
                          <span className="text-[10px] text-slate-600 font-mono">
                            ({row.student_code || "SIN-COD"})
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-left text-slate-500">
                          {row.section_name}
                        </td>
                        {heatmap.kcs.map((kc) => {
                          const cell = row.kcs[kc.id];
                          const acc =
                            cell && typeof cell.accuracy === "number"
                              ? cell.accuracy
                              : null;
                          if (acc === null) {
                            return (
                              <td key={kc.id} className="py-2.5 px-3 text-slate-500">
                                —
                              </td>
                            );
                          }
                          let bgClass =
                            "bg-emerald-50 text-emerald-800 border-emerald-200";
                          if (acc < MASTERY_THRESHOLDS.inProgress) {
                            bgClass = "bg-rose-50 text-rose-800 border-rose-200";
                          } else if (acc < MASTERY_THRESHOLDS.consolidated) {
                            bgClass =
                              "bg-amber-50 text-amber-800 border-amber-200";
                          }
                          return (
                            <td key={kc.id} className="py-2 px-2">
                              <span
                                className={`inline-block w-14 py-1 rounded-lg border font-bold text-xs ${bgClass}`}
                              >
                                {acc}%
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="py-6 text-center text-xs text-slate-600">
                {dataUnavailable
                  ? "No se pudo consultar el mapa de calor."
                  : "Aún no hay suficientes respuestas para generar el mapa de calor."}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Tab 3: Ciclo adaptativo y predictivo */}
      {activeTab === "adaptive" && (
        <div
          role="tabpanel"
          id={getTabElementIds("teacher-reports", "adaptive").panelDomId}
          aria-labelledby={getTabElementIds("teacher-reports", "adaptive").tabDomId}
          tabIndex={0}
          className="space-y-5 focus:outline-none"
        >
          <AdaptiveCyclePanel cycle={reports?.adaptive_cycle} />
          <PredictiveSummaryPanel predictive={reports?.predictive_summary} />
        </div>
      )}

      {/* Collapsed Advanced Pseudonymous Exports (Zero PII) */}
      <details className="group rounded-xl border border-slate-200/90 bg-white p-4 shadow-2xs">
        <summary className="cursor-pointer list-none flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded-lg">
          <span className="inline-flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-nexo-primary" aria-hidden="true" />
            <span>Descarga avanzada de registros (CSV / JSON)</span>
          </span>
          <ChevronDown
            className="w-4 h-4 text-slate-500 nexo-chevron group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>

        <div className="mt-4 pt-4 border-t border-slate-100 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">
              Archivos con códigos de estudiante sin nombres ni correos.
            </p>
            {researchNotice && (
              <Badge variant="outline" className="text-[11px] bg-teal-50 text-teal-900 border-teal-200">
                {researchNotice}
              </Badge>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              {
                kind: "interaction-logs" as ResearchExportKind,
                title: "Registro de respuestas",
                desc: "Historial por pregunta y tiempos de respuesta.",
              },
              {
                kind: "retention-summary" as ResearchExportKind,
                title: "Resumen de avance y retención",
                desc: "Consolidado de resultados por tema y periodo.",
              },
              {
                kind: "recommendations-audit" as ResearchExportKind,
                title: "Historial de recomendaciones",
                desc: "Detalle de sugerencias de repaso generadas.",
              },
            ].map((item) => (
              <div
                key={item.kind}
                className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1">
                  <p className="text-xs font-bold text-slate-900">{item.title}</p>
                  <p className="text-[11px] text-slate-600">{item.desc}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={researchBusy !== null}
                    onClick={() => void handleResearchExport(item.kind, "csv")}
                    className="flex-1 rounded-lg text-xs bg-white gap-1 min-h-[36px]"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    {researchBusy === `${item.kind}:csv` ? "..." : "CSV"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={researchBusy !== null}
                    onClick={() => void handleResearchExport(item.kind, "json")}
                    className="flex-1 rounded-lg text-xs bg-white gap-1 min-h-[36px]"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    {researchBusy === `${item.kind}:json` ? "..." : "JSON"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </details>
    </div>
  );
}
