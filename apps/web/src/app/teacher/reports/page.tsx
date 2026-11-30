"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BarChart3,
  Brain,
  Download,
  Filter,
  HelpCircle,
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
  SampleRigorBanner,
  SampleRigorCompactBadge,
} from "@/components/teacher/sample-rigor-banner";
import {
  getTeacherDashboard,
  getTeacherReports,
  type TeacherReportsResponse,
  type TeacherSectionSummary,
} from "@/lib/api/teacher";
import { MASTERY_THRESHOLDS } from "@/lib/data-provenance";
import { mapActivityTypeMeta } from "@/lib/activity-types";
import {
  buildPseudonymousHeatmapCsv,
  extractTopErrorQuestions,
  formatObservedMetric,
  formatPredictiveProbability,
  formatTeacherErrorGuidance,
  mapTeacherPredictiveDisclaimer,
  mapTeacherRetentionBand,
} from "@/lib/teacher-analytics";

export default function TeacherReportsPage() {
  const [reports, setReports] = useState<TeacherReportsResponse | null>(null);
  const [availableSections, setAvailableSections] = useState<
    TeacherSectionSummary[]
  >([]);
  const [selectedSectionId, setSelectedSectionId] = useState<string>("");
  const [selectedCourseId, setSelectedCourseId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [errorInfo, setErrorInfo] = useState<ReturnType<
    typeof formatTeacherErrorGuidance
  > | null>(null);
  const [downloadSuccess, setDownloadSuccess] = useState(false);

  // Load authorized sections/courses once for filter selectors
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

  // Deduplicate courses from availableSections or reports.sections_summary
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
      <div className="space-y-8 pb-12 animate-pulse">
        <div className="h-8 w-64 bg-slate-200 rounded" />
        <div className="h-24 bg-slate-100 rounded-2xl" />
        <div className="h-32 bg-slate-100 rounded-3xl" />
        <div className="h-64 bg-slate-100 rounded-3xl" />
        <div className="h-64 bg-slate-100 rounded-3xl" />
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

  return (
    <div className="space-y-8 pb-12">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#0A635F]">
            SEGUIMIENTO PEDAGÓGICO Y RIGOR MUESTRAL
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 mt-1">
            Reportes analíticos y telemetría observada
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Precisión calculada sobre eventos reales inmutables, separada de
            estimaciones predictivas de solo lectura.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {courseOptions.length > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 shadow-2xs">
              <Filter className="h-3.5 w-3.5 text-slate-400" />
              <select
                aria-label="Filtrar por asignatura"
                value={selectedCourseId}
                onChange={(e) => {
                  setSelectedCourseId(e.target.value);
                  setSelectedSectionId("");
                }}
                className="text-xs font-medium text-slate-700 bg-transparent focus:outline-none"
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
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 shadow-2xs">
              <select
                aria-label="Filtrar por sección"
                value={selectedSectionId}
                onChange={(e) => setSelectedSectionId(e.target.value)}
                className="text-xs font-medium text-slate-700 bg-transparent focus:outline-none"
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
            size="lg"
            onClick={handleExportCSV}
            disabled={!reports || (heatmap?.rows?.length ?? 0) === 0}
            variant="outline"
            className="rounded-xl text-xs gap-2 border-slate-200 hover:border-teal-400 bg-white shadow-2xs"
          >
            <Download className="w-4 h-4 text-teal-700" />
            {downloadSuccess
              ? "¡CSV seudonimizado listo!"
              : "Exportar dataset seudonimizado"}
          </Button>
        </div>
      </div>

      {/* Explicit error / 403 / 404 state with Retry */}
      {errorInfo && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-5 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">{errorInfo.title}</p>
              <p>{errorInfo.message}</p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={loadReports}
            className="rounded-xl border-amber-300 bg-white text-amber-900 hover:bg-amber-100 text-xs gap-1.5 self-start sm:self-center"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reintentar
          </Button>
        </div>
      )}

      {/* Sample Size Rigor Banner */}
      {reports && (
        <SampleRigorBanner
          sample={reports}
          contextLabel="Alcance muestral del reporte"
        />
      )}

      {/* Observed KPI Summary Strip */}
      {observedSummary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="rounded-2xl border-slate-200/80 p-4 bg-white shadow-xs space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              ESTUDIANTES OBSERVADOS
            </p>
            <p className="text-2xl font-extrabold text-slate-900">
              {observedSummary.participating_students ?? 0}
            </p>
            <p className="text-[11px] text-slate-500">Con evidencia en secciones</p>
          </Card>

          <Card className="rounded-2xl border-slate-200/80 p-4 bg-white shadow-xs space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              PRECISIÓN OBSERVADA
            </p>
            <p className="text-2xl font-extrabold text-teal-800">
              {formatObservedMetric(observedSummary.average_accuracy)}
            </p>
            <p className="text-[11px] text-slate-500">
              {observedSummary.correct_answers ?? 0} /{" "}
              {observedSummary.total_answers ?? 0} respuestas
            </p>
          </Card>

          <Card className="rounded-2xl border-slate-200/80 p-4 bg-white shadow-xs space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              PUNTAJE PROMEDIO
            </p>
            <p className="text-2xl font-extrabold text-slate-900">
              {formatObservedMetric(observedSummary.average_score, {
                unit: "/100",
                decimals: 1,
              })}
            </p>
            <p className="text-[11px] text-slate-500">
              {observedSummary.completed_attempts ?? 0} de{" "}
              {observedSummary.total_attempts ?? 0} intentos cerrados
            </p>
          </Card>

          <Card className="rounded-2xl border-slate-200/80 p-4 bg-white shadow-xs space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              EXPORTACIÓN ÉTICA
            </p>
            <p className="text-sm font-bold text-slate-900 flex items-center gap-1.5 pt-1">
              <ShieldCheck className="h-4 w-4 text-teal-700" />
              Solo códigos seudonimizados
            </p>
            <p className="text-[11px] text-slate-500">
              Sin nombres ni correos en CSV
            </p>
          </Card>
        </div>
      )}

      {/* AI Insight Card (Only when empirically backed) */}
      {aiInsight && (
        <div className="rounded-3xl p-6 md:p-8 bg-gradient-to-r from-teal-900 via-[#0B2D34] to-[#123E45] text-white shadow-md relative overflow-hidden">
          <div className="max-w-2xl relative z-10 space-y-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 backdrop-blur-sm px-3.5 py-1 text-xs font-medium text-[#69D7C9] border border-[#65D7C9]/30">
              <Sparkles className="w-3.5 h-3.5 text-[#69D7C9]" />
              Síntesis pedagógica respaldada
            </span>

            <h2 className="text-xl md:text-2xl font-bold tracking-tight text-white">
              {aiInsight.title}
            </h2>

            <p className="text-teal-100/90 text-xs md:text-sm leading-relaxed">
              {aiInsight.message}
            </p>

            {aiInsight.recommended_focus_kc && (
              <div className="pt-2 flex items-center gap-3">
                <Link href="/teacher/activities">
                  <Button className="bg-[#69D7C9] hover:bg-[#52c4b5] text-[#0B2D34] font-bold text-xs rounded-xl shadow-xs">
                    Programar repaso de refuerzo ({aiInsight.recommended_focus_kc})
                  </Button>
                </Link>
              </div>
            )}
          </div>
        </div>
      )}

      {!loading && reports && !aiInsight && (
        <Card className="rounded-3xl border-dashed border-slate-200 bg-white p-5 flex items-start gap-3">
          <Brain className="w-5 h-5 text-slate-400 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-slate-800">
              Sin síntesis automatizada disponible por ahora
            </p>
            <p className="text-xs text-slate-500 mt-1">
              No se muestra síntesis predictiva adicional cuando no existe
              suficiente respaldo empírico. Todas las métricas siguientes
              distinguen claramente observación real vs. estimación.
            </p>
          </div>
        </Card>
      )}

      {/* Sections Telemetry Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {sectionsSummary.map((sec) => (
          <Card
            key={sec.section_id}
            className="rounded-2xl border-slate-200/80 p-5 bg-white shadow-xs space-y-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-bold text-slate-900">
                  {sec.section_name}
                </p>
                {sec.course_name && (
                  <p className="text-[11px] text-slate-500">{sec.course_name}</p>
                )}
              </div>
              <Badge variant="outline" className="text-[10px]">
                {sec.students_count} matriculados
              </Badge>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <p className="text-[10px] uppercase font-bold text-slate-400">
                  Puntaje prom.
                </p>
                <p className="text-xl font-extrabold text-slate-900">
                  {formatObservedMetric(sec.average_score, {
                    unit: "/100",
                    decimals: 1,
                  })}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase font-bold text-slate-400">
                  Precisión obs.
                </p>
                <p className="text-xl font-extrabold text-teal-800">
                  {formatObservedMetric(sec.average_accuracy)}
                </p>
              </div>
            </div>

            <SampleRigorCompactBadge sample={sec} />

            <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-100">
              <span>{sec.completed_attempts} evaluaciones cerradas</span>
              <span className="text-teal-700 font-semibold">
                {sec.reviews_completed} repasos
              </span>
            </div>
          </Card>
        ))}
        {reports && sectionsSummary.length === 0 && (
          <Card className="rounded-2xl border-dashed border-slate-200 p-5 text-xs text-slate-500 col-span-full text-center">
            No hay secciones asignadas para los filtros actuales.
          </Card>
        )}
      </div>

      {/* Block 1 & Block 2 Charts: KC Accuracy + Score Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Chart 1: Observed KC Accuracy */}
        <Card className="rounded-3xl border-slate-200/80 p-6 md:p-8 bg-white shadow-xs space-y-6">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Precisión observada por componente (KC)
            </h2>
            <p className="text-xs text-slate-500">
              Porcentaje directo de aciertos en answer_events para cada KC.
            </p>
          </div>

          <div className="h-72 w-full">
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
                    stroke="#f1f5f9"
                  />
                  <XAxis
                    dataKey="kc_name"
                    tick={{ fontSize: 11, fill: "#64748b" }}
                    interval={0}
                    angle={-15}
                    textAnchor="end"
                  />
                  <YAxis
                    domain={[0, 100]}
                    tick={{ fontSize: 11, fill: "#64748b" }}
                  />
                  <Tooltip
                    formatter={(val: unknown) => [
                      typeof val === "number" ? `${val.toFixed(1)}%` : "Sin evidencia aún",
                      "Precisión observada",
                    ]}
                  />
                  <Bar
                    dataKey="average_accuracy"
                    fill="#0A635F"
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center gap-2 rounded-2xl bg-slate-50 border border-dashed border-slate-200 px-6">
                <BarChart3 className="w-8 h-8 text-slate-400" />
                <p className="text-sm font-semibold text-slate-800">
                  {dataUnavailable
                    ? "Consulta no disponible"
                    : "Sin evidencia aún"}
                </p>
                <p className="text-xs text-slate-500 max-w-sm">
                  {dataUnavailable
                    ? "No se pudo consultar la precisión por componente."
                    : "Cuando los estudiantes respondan preguntas evaluadas, aparecerá su precisión observada."}
                </p>
              </div>
            )}
          </div>
        </Card>

        {/* Chart 2: Observed Score Distribution */}
        <Card className="rounded-3xl border-slate-200/80 p-6 md:p-8 bg-white shadow-xs space-y-6">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Distribución de puntajes observados
            </h2>
            <p className="text-xs text-slate-500">
              Conteo real de intentos completados por rango de calificación (0–100).
            </p>
          </div>

          <div className="h-72 w-full">
            {scoreDistribution.some((b) => (b.attempts_count ?? 0) > 0) ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={scoreDistribution}
                  margin={{ top: 10, right: 10, left: -20, bottom: 10 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="#f1f5f9"
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: "#64748b" }}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: "#64748b" }}
                  />
                  <Tooltip
                    formatter={(val: unknown) => [
                      `${val} intento(s)`,
                      "Frecuencia",
                    ]}
                  />
                  <Bar
                    dataKey="attempts_count"
                    fill="#0f766e"
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center gap-2 rounded-2xl bg-slate-50 border border-dashed border-slate-200 px-6">
                <BarChart3 className="w-8 h-8 text-slate-400" />
                <p className="text-sm font-semibold text-slate-800">
                  Sin intentos completados en el filtro actual
                </p>
                <p className="text-xs text-slate-500 max-w-sm">
                  La distribución aparecerá en cuanto existan cuestionarios
                  finalizados en estas secciones.
                </p>
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* KC Observed vs Read-Only Predictive Split Table */}
      <Card className="rounded-3xl border-slate-200/80 p-6 md:p-8 bg-white shadow-xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Desglose por componente: observación vs. estimación predictiva
            </h2>
            <p className="text-xs text-slate-500">
              {mapTeacherPredictiveDisclaimer(
                reports?.predictive_summary?.disclaimer_code
              )}
            </p>
          </div>
          <Badge variant="outline" className="text-[10px] w-fit">
            {kcOverview.length} KC(s) analizados
          </Badge>
        </div>

        {kcOverview.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">
            No hay componentes de conocimiento con métricas en este alcance.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-400 uppercase text-[10px] font-bold">
                  <th className="py-3 px-3">Componente (KC)</th>
                  <th className="py-3 px-3">Muestra real</th>
                  <th className="py-3 px-3">Precisión observada</th>
                  <th className="py-3 px-3">Dominio estimado (solo lectura)</th>
                  <th className="py-3 px-3">Retención estimada</th>
                  <th className="py-3 px-3">Banda de consolidación</th>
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
                      <td className="py-3.5 px-3">
                        <p className="font-bold text-slate-900">{kc.kc_name}</p>
                        {(kc.course_name || kc.unit_title) && (
                          <p className="text-[11px] text-slate-500">
                            {[kc.course_name, kc.unit_title]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-3">
                        <SampleRigorCompactBadge sample={kc} />
                      </td>
                      <td className="py-3.5 px-3">
                        <p className="font-bold text-teal-800">
                          {formatObservedMetric(observedAcc)}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {correctAnswers}/{totalAnswers} aciertos
                        </p>
                      </td>
                      <td className="py-3.5 px-3 font-semibold text-indigo-900">
                        {formatPredictiveProbability(
                          kc.predictive_estimate?.average_p_mastery
                        )}
                      </td>
                      <td className="py-3.5 px-3 font-semibold text-indigo-900">
                        {formatPredictiveProbability(
                          kc.predictive_estimate?.average_estimated_retention
                        )}
                      </td>
                      <td className="py-3.5 px-3">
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

      {/* Top Error Questions Section */}
      <Card className="rounded-3xl border-slate-200/80 p-6 md:p-8 bg-white shadow-xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <HelpCircle className="h-5 w-5 text-amber-600" />
              Reactivos con mayor tasa de error observada
            </h2>
            <p className="text-xs text-slate-500">
              Ordenados por tasa de error en eventos reales, acompañados siempre
              de su tamaño de muestra.
            </p>
          </div>
          <Badge variant="outline" className="text-[10px] w-fit">
            {topErrorQuestions.length} reactivos con respuestas
          </Badge>
        </div>

        {topErrorQuestions.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">
            Aún no hay suficientes respuestas por reactivo para identificar
            patrones de error.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {topErrorQuestions.map((q) => (
              <div
                key={q.questionId}
                className="rounded-2xl border border-slate-200 p-4 space-y-2.5 bg-slate-50/40"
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
                    Actividad: {q.activityTitle}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70 text-[11px] text-slate-600">
                  <span>
                    {q.incorrectAnswers} errores de {q.totalAnswers} respuestas
                  </span>
                  <SampleRigorCompactBadge
                    sample={{
                      sample_size_students: q.sampleSizeStudents,
                      sample_size_events: q.sampleSizeEvents,
                      low_sample_warning: q.lowSampleWarning,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Weekly Observed Trajectory */}
      <Card className="rounded-3xl border-slate-200/80 p-6 md:p-8 bg-white shadow-xs space-y-6">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Trayectoria semanal de precisión observada
          </h2>
          <p className="text-xs text-slate-500">
            Precisión semanal calculada directamente sobre answer_events reales
            con tamaño muestral por ventana.
          </p>
        </div>

        {trajectory.every((point) => point.historical_observed === null) ? (
          <div className="h-64 flex flex-col items-center justify-center text-center gap-2 rounded-2xl bg-slate-50 border border-dashed border-slate-200 px-6">
            <BarChart3 className="w-8 h-8 text-slate-400" />
            <p className="text-sm font-semibold text-slate-800">
              {dataUnavailable
                ? "No se pudo consultar la trayectoria"
                : "Aún no hay evidencia semanal"}
            </p>
            <p className="text-xs text-slate-500 max-w-sm">
              {dataUnavailable
                ? "La solicitud falló; no se asume un historial vacío."
                : "Cuando los estudiantes respondan actividades, aquí aparecerá la precisión observada por semana."}
            </p>
          </div>
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={trajectory}
                margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="#f1f5f9"
                />
                <XAxis
                  dataKey="period"
                  tick={{ fontSize: 11, fill: "#64748b" }}
                />
                <YAxis
                  domain={[0, 100]}
                  tick={{ fontSize: 11, fill: "#64748b" }}
                />
                <Tooltip
                  formatter={(value: unknown, _name, item) => {
                    const row = item?.payload as
                      | {
                          sample_size_events?: number;
                          sample_size_students?: number;
                          low_sample_warning?: boolean;
                        }
                      | undefined;
                    const suffix = row
                      ? ` (n=${row.sample_size_students ?? 0} est., m=${row.sample_size_events ?? 0} evts${row.low_sample_warning ? ", muestra pequeña" : ""})`
                      : "";
                    return [
                      value === null || value === undefined
                        ? "Sin datos"
                        : `${value}%${suffix}`,
                      "Precisión observada",
                    ];
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="historical_observed"
                  name="Precisión observada"
                  stroke="#0A635F"
                  strokeWidth={2.5}
                  dot={{ r: 4 }}
                  connectNulls={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      {/* Student Mastery Heat Map */}
      <Card className="rounded-3xl border-slate-200/80 p-6 md:p-8 bg-white shadow-xs space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Mapa de calor de precisión observada por estudiante
            </h2>
            <p className="text-xs text-slate-500">
              Vista matricial de precisión observada por componente evaluado (haz
              clic en un alumno para ver su seguimiento autorizado).
            </p>
          </div>
        </div>

        {heatmap && heatmap.rows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-center border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 font-bold text-[10px] uppercase">
                  <th className="py-3 px-4 text-left font-semibold">
                    Estudiante
                  </th>
                  <th className="py-3 px-3 text-left font-semibold">Sección</th>
                  {heatmap.kcs.map((kc) => (
                    <th
                      key={kc.id}
                      className="py-3 px-3 font-semibold min-w-[110px]"
                    >
                      {kc.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {heatmap.rows.map((row) => (
                  <tr key={row.student_id} className="hover:bg-slate-50/60">
                    <td className="py-3 px-4 text-left font-semibold text-slate-900">
                      <Link
                        href={`/teacher/students/${row.student_id}`}
                        className="hover:text-teal-700 hover:underline"
                      >
                        {row.student_name}
                      </Link>{" "}
                      <span className="text-[10px] text-slate-400 font-mono">
                        ({row.student_code || "SIN-COD"})
                      </span>
                    </td>
                    <td className="py-3 px-3 text-left text-slate-500">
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
                          <td key={kc.id} className="py-3 px-3 text-slate-300">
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
                            className={`inline-block w-16 py-1 rounded-lg border font-bold text-xs ${bgClass}`}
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
          <div className="py-8 text-center text-xs text-slate-400">
            {dataUnavailable
              ? "No se pudo consultar el mapa de calor: la solicitud falló."
              : "No hay suficientes respuestas registradas para generar el mapa de calor."}
          </div>
        )}
      </Card>

      {/* Experimental Activity Purpose Breakdown */}
      {activityTypeBreakdown.length > 0 && (
        <Card className="rounded-3xl border-slate-200/80 p-6 md:p-8 bg-white shadow-xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                Comparativa por propósito evaluativo
              </h2>
              <p className="text-xs text-slate-500">
                Desglose observado separado entre diagnóstico inicial, prácticas adaptativas y evaluaciones inmediatas o diferidas.
              </p>
            </div>
            <Badge variant="outline" className="text-[10px] w-fit">
              {activityTypeBreakdown.length} categorías activas
            </Badge>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {activityTypeBreakdown.map((item) => {
              const typeMeta = mapActivityTypeMeta(item.activity_type);
              return (
                <div
                  key={item.activity_type}
                  className="rounded-2xl border border-slate-200 p-4 space-y-2.5 bg-slate-50/40"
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
                  <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                    <div className="bg-white rounded-xl p-2 border border-slate-100">
                      <p className="text-[10px] text-slate-400 font-semibold uppercase">
                        Puntaje prom.
                      </p>
                      <p className="font-bold text-slate-900">
                        {formatObservedMetric(item.average_score, { unit: "%" })}
                      </p>
                    </div>
                    <div className="bg-white rounded-xl p-2 border border-slate-100">
                      <p className="text-[10px] text-slate-400 font-semibold uppercase">
                        Precisión
                      </p>
                      <p className="font-bold text-slate-900">
                        {formatObservedMetric(item.average_accuracy, { unit: "%" })}
                      </p>
                    </div>
                  </div>
                  <div className="pt-1 border-t border-slate-200/70 flex items-center justify-between text-[11px] text-slate-600">
                    <span>{item.completed_attempts} intentos</span>
                    <SampleRigorCompactBadge sample={item} />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Read-Only Cohort Predictive Summary */}
      <PredictiveSummaryPanel predictive={reports?.predictive_summary} />

      {/* Adaptive Cycle Tracking */}
      <AdaptiveCyclePanel cycle={reports?.adaptive_cycle} />
    </div>
  );
}
