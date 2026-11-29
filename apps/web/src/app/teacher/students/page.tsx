"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  Search,
  Sparkles,
  ChevronDown,
  AlertCircle,
  ArrowUpRight,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  getTeacherDashboard,
  getTeacherStudents,
  type TeacherSectionSummary,
  type TeacherStudentRecord,
} from "@/lib/api/teacher";
import { MASTERY_THRESHOLDS } from "@/lib/data-provenance";
import {
  formatObservedMetric,
  formatTeacherErrorGuidance,
  mapTeacherRetentionBand,
  mapTeacherStudentStatusBadge,
} from "@/lib/teacher-analytics";
import { SampleRigorCompactBadge } from "@/components/teacher/sample-rigor-banner";

export default function TeacherStudentsPage() {
  const [students, setStudents] = useState<TeacherStudentRecord[]>([]);
  const [sectionsCatalog, setSectionsCatalog] = useState<TeacherSectionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorInfo, setErrorInfo] = useState<ReturnType<
    typeof formatTeacherErrorGuidance
  > | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedSection, setSelectedSection] = useState("all");

  const fetchStudents = useCallback(
    async (sectionId?: string, query?: string) => {
      try {
        setLoading(true);
        setErrorInfo(null);
        const [data, dash] = await Promise.all([
          getTeacherStudents(
            sectionId === "all" ? undefined : sectionId,
            query?.trim() || undefined
          ),
          sectionsCatalog.length === 0
            ? getTeacherDashboard().catch(() => null)
            : Promise.resolve(null),
        ]);
        setStudents(data);
        if (dash?.sections && dash.sections.length > 0) {
          setSectionsCatalog(dash.sections);
        }
      } catch (err: unknown) {
        setErrorInfo(
          formatTeacherErrorGuidance(err, "la nómina de estudiantes")
        );
      } finally {
        setLoading(false);
      }
    },
    [sectionsCatalog.length]
  );

  useEffect(() => {
    fetchStudents(selectedSection);
  }, [selectedSection, fetchStudents]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchStudents(selectedSection, searchTerm);
  };

  const uniqueSections: Array<[string, string]> =
    sectionsCatalog.length > 0
      ? sectionsCatalog.map((s) => [s.id, `${s.name} (${s.course_name})`])
      : Array.from(
          new Map(students.map((s) => [s.section_id, s.section_name])).entries()
        );

  const consolidatedCount = students.filter(
    (s) => s.status === "Consolidado"
  ).length;
  const inProgressCount = students.filter(
    (s) => s.status === "En proceso"
  ).length;
  const supportCount = students.filter(
    (s) => s.status === "Refuerzo sugerido"
  ).length;
  const insufficientCount = students.filter(
    (s) => s.status === "Sin evidencia suficiente"
  ).length;

  const countersUnavailable = Boolean(errorInfo);
  const countText = (value: number) =>
    countersUnavailable ? "—" : String(value);

  return (
    <div className="space-y-8 pb-12">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#0A635F]">
            SEGUIMIENTO DE ESTUDIANTES
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 mt-1">
            Nómina y seguimiento individual
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Supervisa la precisión observada, el tamaño de muestra y la consolidación estimada de tus secciones.
          </p>
        </div>
        <div className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-1.5 text-[11px] font-medium text-slate-600 w-fit">
          <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
          Solo nombre visible y código institucional (sin PII)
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
            onClick={() => fetchStudents(selectedSection, searchTerm)}
            className="rounded-xl text-xs gap-1.5 bg-white w-fit"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reintentar
          </Button>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <Card className="rounded-2xl border-slate-200/80 p-4 bg-white shadow-xs space-y-1">
          <p className="text-xs font-semibold text-slate-500">Total en sección</p>
          <p className="text-2xl font-extrabold text-slate-900">
            {countText(students.length)}
          </p>
          <p className="text-[11px] text-slate-400">Matrículas activas</p>
        </Card>

        <Card className="rounded-2xl border-slate-200/80 p-4 bg-white shadow-xs space-y-1">
          <p className="text-xs font-semibold text-slate-500">Consolidados</p>
          <p className="text-2xl font-extrabold text-emerald-700">
            {countText(consolidatedCount)}
          </p>
          <p className="text-[11px] text-emerald-600 font-medium">
            Precisión ≥ {MASTERY_THRESHOLDS.consolidated}%
          </p>
        </Card>

        <Card className="rounded-2xl border-slate-200/80 p-4 bg-white shadow-xs space-y-1">
          <p className="text-xs font-semibold text-slate-500">En proceso</p>
          <p className="text-2xl font-extrabold text-sky-700">
            {countText(inProgressCount)}
          </p>
          <p className="text-[11px] text-sky-700 font-medium">
            65% – {MASTERY_THRESHOLDS.consolidated - 1}%
          </p>
        </Card>

        <Card className="rounded-2xl border-slate-200/80 p-4 bg-white shadow-xs space-y-1">
          <p className="text-xs font-semibold text-slate-500">Refuerzo sugerido</p>
          <p className="text-2xl font-extrabold text-amber-600">
            {countText(supportCount)}
          </p>
          <p className="text-[11px] text-amber-700 font-medium">
            Precisión observada &lt; 65%
          </p>
        </Card>

        <Card className="rounded-2xl border-slate-200/80 p-4 bg-white shadow-xs space-y-1 col-span-2 sm:col-span-1">
          <p className="text-xs font-semibold text-slate-500">Sin evidencia aún</p>
          <p className="text-2xl font-extrabold text-slate-700">
            {countText(insufficientCount)}
          </p>
          <p className="text-[11px] text-slate-500">0 eventos registrados</p>
        </Card>
      </div>

      {/* Filter Row */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <form
          onSubmit={handleSearchSubmit}
          className="relative flex-1 w-full sm:max-w-sm flex gap-2"
        >
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por nombre o código..."
              className="w-full h-11 pl-10 pr-4 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600/30 text-slate-800 placeholder:text-slate-400"
            />
          </div>
          <Button type="submit" variant="outline" className="h-11 rounded-xl text-xs">
            Buscar
          </Button>
        </form>

        <div className="relative w-full sm:w-auto">
          <select
            aria-label="Filtrar nómina por sección"
            value={selectedSection}
            onChange={(e) => setSelectedSection(e.target.value)}
            className="w-full sm:w-auto h-11 appearance-none bg-white border border-slate-200 text-slate-700 text-xs font-semibold rounded-xl pl-4 pr-10 shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-600/30"
          >
            <option value="all">Todas las secciones</option>
            {uniqueSections.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>
      </div>

      {/* Students Roster */}
      <Card className="rounded-3xl border-slate-200/80 shadow-xs bg-white overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3 animate-pulse">
            <div className="h-12 bg-slate-100 rounded-xl" />
            <div className="h-12 bg-slate-100 rounded-xl" />
            <div className="h-12 bg-slate-100 rounded-xl" />
          </div>
        ) : students.length === 0 ? (
          <div className="py-12 px-4 text-center text-xs text-slate-500">
            {errorInfo
              ? "No se pudo consultar la nómina: la solicitud falló."
              : "No se encontraron estudiantes para los criterios seleccionados."}
          </div>
        ) : (
          <>
            {/* Mobile Card View */}
            <div className="md:hidden divide-y divide-slate-100">
              {students.map((student) => {
                const statusMeta = mapTeacherStudentStatusBadge(student.status);
                const bandMeta = mapTeacherRetentionBand(
                  student.predictive_summary?.retention_band
                );
                const detailHref = `/teacher/students/${encodeURIComponent(
                  student.student_id
                )}?sectionId=${encodeURIComponent(student.section_id)}`;
                return (
                  <div
                    key={`${student.student_id}-${student.section_id}`}
                    className="p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold text-sm text-slate-900">
                          {student.full_name}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {student.section_name} ·{" "}
                          <span className="font-mono">
                            {student.student_code || "EST"}
                          </span>
                        </p>
                      </div>
                      <Badge variant={statusMeta.variant} className="text-[10px]">
                        {statusMeta.label}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span>
                        Observado:{" "}
                        <strong className="text-slate-900">
                          {formatObservedMetric(student.observed_accuracy)}
                        </strong>
                      </span>
                      <Badge variant={bandMeta.variant} className="text-[10px]">
                        Modelo: {bandMeta.badgeLabel}
                      </Badge>
                    </div>

                    <SampleRigorCompactBadge
                      sample={{
                        sample_size_students: 1,
                        sample_size_events:
                          student.sample_size_events ?? student.total_answers,
                        low_sample_warning: student.low_sample_warning,
                      }}
                    />

                    <Link href={detailHref} className="block">
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-full min-h-[44px] rounded-xl text-xs gap-1.5"
                      >
                        Ver seguimiento individual
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </Button>
                    </Link>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-400 uppercase font-bold tracking-wider text-[10px] bg-slate-50/50">
                    <th className="py-4 pl-6 pr-4 font-semibold">ESTUDIANTE</th>
                    <th className="py-4 px-4 font-semibold">SECCIÓN</th>
                    <th className="py-4 px-4 font-semibold">PRECISIÓN OBSERVADA</th>
                    <th className="py-4 px-4 font-semibold">MUESTRA</th>
                    <th className="py-4 px-4 font-semibold">ESTADO OBSERVADO</th>
                    <th className="py-4 px-4 font-semibold">ESTIMACIÓN PREDICTIVA (SOLO LECTURA)</th>
                    <th className="py-4 px-4 font-semibold">REPASOS</th>
                    <th className="py-4 pr-6 pl-4 text-right font-semibold">SEGUIMIENTO</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {students.map((student) => {
                    const statusMeta = mapTeacherStudentStatusBadge(
                      student.status
                    );
                    const bandMeta = mapTeacherRetentionBand(
                      student.predictive_summary?.retention_band
                    );
                    const detailHref = `/teacher/students/${encodeURIComponent(
                      student.student_id
                    )}?sectionId=${encodeURIComponent(student.section_id)}`;

                    return (
                      <tr
                        key={`${student.student_id}-${student.section_id}`}
                        className="hover:bg-slate-50/60 transition-colors"
                      >
                        <td className="py-4 pl-6 pr-4">
                          <div className="flex items-center gap-3">
                            <div className="h-8 w-8 rounded-full bg-teal-100 text-teal-800 flex items-center justify-center font-bold text-xs flex-shrink-0">
                              {student.full_name.charAt(0)}
                            </div>
                            <div className="min-w-0">
                              <p className="font-bold text-slate-900 truncate">
                                {student.full_name}
                              </p>
                              <p className="text-[10px] text-slate-400 font-mono">
                                {student.student_code || "EST"}
                              </p>
                            </div>
                          </div>
                        </td>

                        <td className="py-4 px-4 font-medium text-slate-600">
                          <div>{student.section_name}</div>
                          {student.course_name && (
                            <div className="text-[10px] text-slate-400">
                              {student.course_name}
                            </div>
                          )}
                        </td>

                        <td className="py-4 px-4">
                          {student.observed_accuracy !== null &&
                          student.observed_accuracy !== undefined ? (
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-slate-800">
                                {formatObservedMetric(student.observed_accuracy)}
                              </span>
                              <div className="w-16">
                                <Progress
                                  value={student.observed_accuracy}
                                  className="h-1.5"
                                />
                              </div>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-500">
                              Sin evidencia aún
                            </span>
                          )}
                        </td>

                        <td className="py-4 px-4">
                          <SampleRigorCompactBadge
                            sample={{
                              sample_size_students: 1,
                              sample_size_events:
                                student.sample_size_events ??
                                student.total_answers,
                              low_sample_warning: student.low_sample_warning,
                            }}
                          />
                        </td>

                        <td className="py-4 px-4">
                          <Badge variant={statusMeta.variant} className="text-[10px]">
                            {statusMeta.label}
                          </Badge>
                        </td>

                        <td className="py-4 px-4">
                          <div className="flex flex-col gap-1">
                            <Badge
                              variant={bandMeta.variant}
                              className="text-[10px] w-fit"
                            >
                              {bandMeta.badgeLabel}
                            </Badge>
                            {student.predictive_summary?.latest_model_version && (
                              <span className="text-[10px] text-slate-400 font-mono">
                                {student.predictive_summary.latest_model_version}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-4 px-4">
                          {student.active_recommendations_count > 0 ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-md">
                              <Sparkles className="w-3 h-3 text-amber-600" />
                              {student.active_recommendations_count} activo(s)
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-500">
                              {student.completed_reviews_count ?? 0} completado(s)
                            </span>
                          )}
                        </td>

                        <td className="py-4 pr-6 pl-4 text-right">
                          <Link href={detailHref}>
                            <Button
                              variant="outline"
                              size="sm"
                              className="rounded-xl text-xs gap-1"
                            >
                              Ver detalle
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            </Button>
                          </Link>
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
