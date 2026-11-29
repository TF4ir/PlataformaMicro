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
  formatObservedMetric,
  formatTeacherErrorGuidance,
} from "@/lib/teacher-analytics";
import { SampleRigorBanner, SampleRigorCompactBadge } from "@/components/teacher/sample-rigor-banner";
import { PredictiveSummaryPanel } from "@/components/teacher/predictive-disclaimer-card";
import { AdaptiveCyclePanel } from "@/components/teacher/adaptive-cycle-panel";

export default function TeacherDashboardPage() {
  const [data, setData] = useState<TeacherDashboardResponse | null>(null);
  const [selectedSectionId, setSelectedSectionId] = useState<string>("all");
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
      <div className="space-y-8 pb-12 animate-pulse">
        <div className="h-8 w-64 bg-slate-200 rounded" />
        <div className="h-16 bg-slate-100 rounded-2xl" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div className="h-32 bg-slate-100 rounded-2xl" />
          <div className="h-32 bg-slate-100 rounded-2xl" />
          <div className="h-32 bg-slate-100 rounded-2xl" />
          <div className="h-32 bg-slate-100 rounded-2xl" />
        </div>
        <div className="h-72 bg-slate-100 rounded-3xl" />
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

  const distText = (count: number) => (data ? String(count) : "—");
  const pctText = (pct: number) => (data ? `${pct}%` : "—");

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

  return (
    <div className="space-y-8 pb-12">
      {/* Header with Section Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#0A635F]">
            PANEL DOCENTE · SEGUIMIENTO PEDAGÓGICO
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 mt-1">
            Hola, {teacherName}
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Supervisa el rendimiento observado, la muestra real y el ciclo adaptativo de tus secciones.
          </p>
        </div>

        <div className="relative inline-block w-full sm:w-auto">
          <select
            aria-label="Filtrar por sección asignada"
            value={selectedSectionId}
            onChange={(e) => setSelectedSectionId(e.target.value)}
            className="w-full sm:w-auto appearance-none bg-white border border-slate-200 text-slate-700 text-xs font-semibold rounded-xl pl-4 pr-10 py-2.5 shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-600/30 min-h-[44px]"
          >
            <option value="all">Todas las secciones asignadas</option>
            {data?.sections.map((sec) => (
              <option key={sec.id} value={sec.id}>
                {sec.name} ({sec.course_name})
              </option>
            ))}
          </select>
          <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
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
            <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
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
            <RefreshCw className="w-3.5 h-3.5" />
            Reintentar
          </Button>
        </div>
      )}

      {/* Sample-Size Rigor Banner */}
      {data && (
        <SampleRigorBanner
          sample={{
            sample_size_students: data.sample_size_students,
            sample_size_events: data.sample_size_events,
            period_start: data.period_start,
            period_end: data.period_end,
            low_sample_warning: data.low_sample_warning,
          }}
          contextLabel="Rigor muestral del panel observado"
        />
      )}

      {/* Honest empty state when teacher has 0 assigned sections */}
      {data && data.sections.length === 0 && !errorInfo && (
        <Card className="rounded-3xl border-dashed border-slate-200 bg-white p-8 text-center space-y-3">
          <Users className="w-9 h-9 text-slate-300 mx-auto" />
          <h2 className="text-base font-bold text-slate-800">
            Aún no tienes secciones asignadas con actividad
          </h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Cuando te asignen secciones con estudiantes matriculados, verás aquí el progreso observado y el seguimiento del ciclo adaptativo.
          </p>
        </Card>
      )}

      {/* Observed Summary KPI Cards */}
      <section className="space-y-3" aria-label="Resumen observado">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            1. Resumen de rendimiento observado (datos empíricos)
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <Card className="rounded-2xl border-slate-200/80 p-5 shadow-xs bg-white space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-500">
                Estudiantes asociados
              </p>
              <div className="h-8 w-8 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center">
                <Users className="w-4 h-4" />
              </div>
            </div>
            <p className="text-3xl font-extrabold text-slate-900">
              {data ? data.total_students : "—"}
            </p>
            <p className="text-xs text-slate-500">
              {data
                ? `${data.total_sections} sección(es) · ${data.observed_summary?.participating_students ?? 0} con evidencia`
                : "No disponible"}
            </p>
          </Card>

          <Card className="rounded-2xl border-slate-200/80 p-5 shadow-xs bg-white space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-500">
                Cursos y cuestionarios
              </p>
              <div className="h-8 w-8 rounded-lg bg-purple-50 text-purple-700 flex items-center justify-center">
                <BookOpen className="w-4 h-4" />
              </div>
            </div>
            <p className="text-3xl font-extrabold text-slate-900">
              {data ? data.published_activities : "—"}
            </p>
            <p className="text-xs text-slate-500">
              {data
                ? `Publicados en ${data.total_courses} curso(s)`
                : "No disponible"}
            </p>
          </Card>

          <Card className="rounded-2xl border-slate-200/80 p-5 shadow-xs bg-white space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-500">
                Precisión observada
              </p>
              <div className="h-8 w-8 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
                <Award className="w-4 h-4" />
              </div>
            </div>
            <p className="text-2xl sm:text-3xl font-extrabold text-slate-900">
              {averageAccuracyText}
            </p>
            <p className="text-xs text-emerald-700 font-semibold">
              {data
                ? `${data.total_attempts} intentos · ${observedAnswersCount} respuestas`
                : "No disponible"}
            </p>
          </Card>

          <Card className="rounded-2xl border-slate-200/80 p-5 shadow-xs bg-white space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-500">
                Repasos adaptativos
              </p>
              <div className="h-8 w-8 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
                <TrendingUp className="w-4 h-4" />
              </div>
            </div>
            <p className="text-3xl font-extrabold text-slate-900">
              {data ? data.completed_reviews_count : "—"}
            </p>
            <p className="text-xs text-slate-500">
              {data
                ? `${data.active_recommendations_count} activo(s) o pendiente(s)`
                : "No disponible"}
            </p>
          </Card>
        </div>
      </section>

      {/* Proficiency Distribution Overview (Observed) */}
      <Card className="rounded-3xl border-slate-200/80 p-6 md:p-8 bg-white shadow-xs space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Distribución observada de consolidación
            </h2>
            <p className="text-xs text-slate-500">
              Clasificación basada únicamente en respuestas registradas. Estudiantes sin respuestas figuran en &quot;Sin evidencia suficiente&quot;.
            </p>
          </div>
          <Link href="/teacher/students">
            <Button variant="outline" size="sm" className="rounded-xl text-xs gap-1.5 min-h-[40px]">
              Ver directorio de alumnos
              <ChevronRight className="w-3.5 h-3.5" />
            </Button>
          </Link>
        </div>

        <div className="space-y-3">
          <div className="h-4 w-full bg-slate-100 rounded-full overflow-hidden flex">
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

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
            <div className="flex items-center gap-3 p-3 rounded-2xl bg-emerald-50/70 border border-emerald-100">
              <div className="w-3.5 h-3.5 rounded-full bg-emerald-500 flex-shrink-0" />
              <div>
                <p className="text-xs font-bold text-emerald-950">
                  Consolidados ({distText(dist.consolidated)})
                </p>
                <p className="text-[11px] text-emerald-800">
                  {pctText(pctConsolidated)} · Precisión ≥ {MASTERY_THRESHOLDS.consolidated}%
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 p-3 rounded-2xl bg-amber-50/70 border border-amber-100">
              <div className="w-3.5 h-3.5 rounded-full bg-amber-400 flex-shrink-0" />
              <div>
                <p className="text-xs font-bold text-amber-950">
                  En proceso ({distText(dist.in_progress)})
                </p>
                <p className="text-[11px] text-amber-800">
                  {pctText(pctInProgress)} · Precisión {MASTERY_THRESHOLDS.inProgress}% –{" "}
                  {MASTERY_THRESHOLDS.consolidated - 1}%
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 p-3 rounded-2xl bg-rose-50/70 border border-rose-100">
              <div className="w-3.5 h-3.5 rounded-full bg-rose-400 flex-shrink-0" />
              <div>
                <p className="text-xs font-bold text-rose-950">
                  Refuerzo sugerido ({distText(dist.requiring_reinforcement)})
                </p>
                <p className="text-[11px] text-rose-800">
                  {pctText(pctRequiring)} · Precisión &lt; {MASTERY_THRESHOLDS.inProgress}%
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-200">
              <div className="w-3.5 h-3.5 rounded-full bg-slate-300 flex-shrink-0" />
              <div>
                <p className="text-xs font-bold text-slate-800">
                  Sin evidencia suficiente ({distText(dist.insufficient_evidence)})
                </p>
                <p className="text-[11px] text-slate-600">
                  {pctText(pctInsufficient)} · {INSUFFICIENT_TEXT}
                </p>
              </div>
            </div>
          </div>
        </div>
      </Card>

      {/* Two Column Grid: Students Needing Reinforcement vs Students on Track */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="rounded-3xl border-slate-200/80 p-6 bg-white shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-2.5 h-2.5 rounded-full bg-rose-500" />
              <h3 className="text-lg font-bold text-slate-900">
                Estudiantes con refuerzo sugerido
              </h3>
            </div>
            <Badge variant="warning" className="text-xs">
              {data ? `${data.students_requiring_reinforcement.length} detectados` : "—"}
            </Badge>
          </div>

          {!data ? (
            <div className="py-8 text-center text-xs text-slate-400">
              No se pudo consultar la lista: la solicitud falló.
            </div>
          ) : data.students_requiring_reinforcement.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No hay estudiantes con refuerzo sugerido en este filtro.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.students_requiring_reinforcement.map((st) => (
                <div
                  key={st.id}
                  className="py-3.5 flex items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-xs text-slate-900 truncate">
                        {st.name}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono">
                        ({st.code || "EST"})
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {st.section_name}
                      {st.weak_kc_name ? ` · Concepto: ${st.weak_kc_name}` : ""}
                    </p>
                    <SampleRigorCompactBadge
                      sample={{
                        sample_size_students: 1,
                        sample_size_events: st.sample_size,
                        low_sample_warning: st.low_sample_warning,
                      }}
                    />
                  </div>

                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className="text-xs font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md">
                      {formatObservedMetric(st.accuracy)}
                    </span>
                    <Link
                      href={`/teacher/students/${encodeURIComponent(st.id)}`}
                      aria-label={`Ver seguimiento de ${st.name}`}
                    >
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-9 w-9 p-0 text-slate-500 hover:text-teal-700"
                      >
                        <ArrowUpRight className="w-4 h-4" />
                      </Button>
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="rounded-3xl border-slate-200/80 p-6 bg-white shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
              <h3 className="text-lg font-bold text-slate-900">
                Estudiantes con precisión consolidada
              </h3>
            </div>
            <Badge variant="success" className="text-xs">
              {data ? `${data.students_on_track.length} consolidados` : "—"}
            </Badge>
          </div>

          {!data ? (
            <div className="py-8 text-center text-xs text-slate-400">
              No se pudo consultar la lista: la solicitud falló.
            </div>
          ) : data.students_on_track.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Aún no hay estudiantes en categoría consolidada para este filtro.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.students_on_track.map((st) => (
                <div
                  key={st.id}
                  className="py-3.5 flex items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-xs text-slate-900 truncate">
                        {st.name}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono">
                        ({st.code || "EST"})
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {st.section_name} · Precisión consolidada
                    </p>
                    <SampleRigorCompactBadge
                      sample={{
                        sample_size_students: 1,
                        sample_size_events: st.sample_size,
                        low_sample_warning: st.low_sample_warning,
                      }}
                    />
                  </div>

                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md">
                      {formatObservedMetric(st.accuracy)}
                    </span>
                    <Link
                      href={`/teacher/students/${encodeURIComponent(st.id)}`}
                      aria-label={`Ver seguimiento de ${st.name}`}
                    >
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-9 w-9 p-0 text-slate-500 hover:text-teal-700"
                      >
                        <ArrowUpRight className="w-4 h-4" />
                      </Button>
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Separated Read-Only Predictive Block */}
      {data && (
        <section className="space-y-3" aria-label="Bloque predictivo solo lectura">
          <h2 className="text-xs font-bold uppercase tracking-wider text-indigo-700">
            2. Estimaciones predictivas del modelo (solo lectura)
          </h2>
          <PredictiveSummaryPanel predictive={data.predictive_summary} />
        </section>
      )}

      {/* Adaptive Cycle Tracking */}
      {data && (
        <section className="space-y-3" aria-label="Seguimiento del ciclo adaptativo">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            3. Ciclo adaptativo y cobertura de contenidos
          </h2>
          <AdaptiveCyclePanel cycle={data.adaptive_cycle} />
        </section>
      )}

      {/* Quick Navigation Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 pt-2">
        <Link href="/teacher/activities">
          <Card className="rounded-2xl border-slate-200/80 p-5 bg-white shadow-xs hover:border-teal-300 transition-all group">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center">
                  <ClipboardCheck className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 group-hover:text-teal-700 transition-colors">
                    Cuestionarios
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Crear y analizar resultados
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-teal-700" />
            </div>
          </Card>
        </Link>

        <Link href="/teacher/questions">
          <Card className="rounded-2xl border-slate-200/80 p-5 bg-white shadow-xs hover:border-teal-300 transition-all group">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-purple-50 text-purple-700 flex items-center justify-center">
                  <FileQuestion className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 group-hover:text-teal-700 transition-colors">
                    Banco de preguntas
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Revisión y aprobación institucional
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-teal-700" />
            </div>
          </Card>
        </Link>

        <Link href="/teacher/reports">
          <Card className="rounded-2xl border-slate-200/80 p-5 bg-white shadow-xs hover:border-teal-300 transition-all group">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
                  <TrendingUp className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 group-hover:text-teal-700 transition-colors">
                    Reportes por tema
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Mapa de calor, errores y muestra
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-teal-700" />
            </div>
          </Card>
        </Link>
      </div>
    </div>
  );
}
