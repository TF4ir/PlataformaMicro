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
  const followUpCount = students.filter(
    (s) => s.status === "En proceso" || s.status === "Refuerzo sugerido"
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
    <div className="space-y-6 pb-10">
      {/* Compact Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Estudiantes
          </h1>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
            Rendimiento observado, rigor muestral y seguimiento individual por sección.
          </p>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-1.5 text-[11px] font-medium text-slate-600 w-fit">
          <ShieldCheck className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
          Solo nombre y código institucional (sin PII)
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
            onClick={() => fetchStudents(selectedSection, searchTerm)}
            className="rounded-xl text-xs gap-1.5 bg-white w-fit"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Reintentar
          </Button>
        </div>
      )}

      {/* Compact 4-KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Card className="rounded-2xl border-slate-200/80 p-4 bg-white shadow-xs space-y-0.5">
          <p className="text-xs font-semibold text-slate-500">Total en nómina</p>
          <p className="text-2xl font-extrabold text-slate-900">
            {countText(students.length)}
          </p>
          <p className="text-[11px] text-slate-600">Matrículas activas</p>
        </Card>

        <Card className="rounded-2xl border-slate-200/80 p-4 bg-white shadow-xs space-y-0.5">
          <p className="text-xs font-semibold text-slate-500">Consolidados</p>
          <p className="text-2xl font-extrabold text-emerald-700">
            {countText(consolidatedCount)}
          </p>
          <p className="text-[11px] text-emerald-700 font-medium">
            Precisión ≥ {MASTERY_THRESHOLDS.consolidated}%
          </p>
        </Card>

        <Card className="rounded-2xl border-slate-200/80 p-4 bg-white shadow-xs space-y-0.5">
          <p className="text-xs font-semibold text-slate-500">En proceso / Refuerzo</p>
          <p className="text-2xl font-extrabold text-amber-700">
            {countText(followUpCount)}
          </p>
          <p className="text-[11px] text-amber-700 font-medium">
            {countText(supportCount)} con refuerzo sugerido
          </p>
        </Card>

        <Card className="rounded-2xl border-slate-200/80 p-4 bg-white shadow-xs space-y-0.5">
          <p className="text-xs font-semibold text-slate-500">Sin evidencia aún</p>
          <p className="text-2xl font-extrabold text-slate-700">
            {countText(insufficientCount)}
          </p>
          <p className="text-[11px] text-slate-500">0 eventos registrados</p>
        </Card>
      </div>

      {/* Single-Row Filter Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <form
          onSubmit={handleSearchSubmit}
          className="relative flex-1 flex gap-2"
        >
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-600" aria-hidden="true" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por nombre o código..."
              className="w-full h-10 pl-10 pr-4 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600/30 text-slate-800 placeholder:text-slate-500"
            />
          </div>
          <Button
            type="submit"
            size="sm"
            className="h-10 px-4 rounded-xl text-xs bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold"
          >
            Buscar
          </Button>
        </form>

        <div className="relative w-full sm:w-auto">
          <select
            aria-label="Filtrar nómina por sección"
            value={selectedSection}
            onChange={(e) => setSelectedSection(e.target.value)}
            className="w-full sm:w-auto h-10 appearance-none bg-white border border-slate-200 text-slate-700 text-xs font-semibold rounded-xl pl-3.5 pr-9 shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-600/30"
          >
            <option value="all">Todas las secciones</option>
            {uniqueSections.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <ChevronDown className="w-4 h-4 text-slate-600 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => fetchStudents(selectedSection, searchTerm)}
          disabled={loading}
          className="h-10 rounded-xl text-xs text-slate-600 gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          Actualizar
        </Button>
      </div>

      {/* Students Roster */}
      <Card className="rounded-2xl border-slate-200/80 shadow-xs bg-white overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3 animate-pulse">
            <div className="h-11 bg-slate-100 rounded-xl" />
            <div className="h-11 bg-slate-100 rounded-xl" />
            <div className="h-11 bg-slate-100 rounded-xl" />
          </div>
        ) : students.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <p className="text-sm font-bold text-slate-800">
              No se encontraron estudiantes
            </p>
            <p className="text-xs text-slate-500">
              Prueba cambiando el filtro de sección o limpiando el buscador.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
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
                    className="p-4 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-sm text-slate-900 truncate">
                          {student.full_name}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {student.section_name} ·{" "}
                          <span className="font-mono">
                            {student.student_code || "EST"}
                          </span>
                        </p>
                      </div>
                      <Badge variant={statusMeta.variant} className="text-[10px] flex-shrink-0">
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

                    <Button asChild
                      variant="outline"
                      size="sm"
                      className="w-full min-h-[42px] rounded-xl text-xs gap-1.5"
                    >
                      <Link href={detailHref}>
                        Ver detalle
                        <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    </Button>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-500 uppercase font-bold tracking-wider text-[10px] bg-slate-50/70">
                    <th className="py-3.5 pl-5 pr-3 font-semibold">Estudiante</th>
                    <th className="py-3.5 px-3 font-semibold">Precisión observada</th>
                    <th className="py-3.5 px-3 font-semibold">Muestra</th>
                    <th className="py-3.5 px-3 font-semibold">Estado</th>
                    <th className="py-3.5 px-3 font-semibold">Modelo (solo lectura)</th>
                    <th className="py-3.5 pr-5 pl-3 text-right font-semibold">Seguimiento</th>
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
                        <td className="py-3.5 pl-5 pr-3">
                          <div className="flex items-center gap-2.5">
                            <div className="h-8 w-8 rounded-full bg-teal-100 text-teal-800 flex items-center justify-center font-bold text-xs flex-shrink-0">
                              {student.full_name.charAt(0)}
                            </div>
                            <div className="min-w-0">
                              <p className="font-bold text-slate-900 truncate">
                                {student.full_name}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">
                                <span className="font-mono text-slate-600">
                                  {student.student_code || "EST"}
                                </span>
                                {" · "}
                                {student.section_name}
                              </p>
                            </div>
                          </div>
                        </td>

                        <td className="py-3.5 px-3">
                          {student.observed_accuracy !== null &&
                          student.observed_accuracy !== undefined ? (
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-slate-800 w-12">
                                {formatObservedMetric(student.observed_accuracy)}
                              </span>
                              <div className="w-14">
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

                        <td className="py-3.5 px-3">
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

                        <td className="py-3.5 px-3">
                          <div className="flex flex-col gap-1">
                            <Badge variant={statusMeta.variant} className="text-[10px] w-fit">
                              {statusMeta.label}
                            </Badge>
                            {student.active_recommendations_count > 0 && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-800">
                                <Sparkles className="w-3 h-3 text-amber-600" aria-hidden="true" />
                                {student.active_recommendations_count} repaso(s)
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-3">
                          <div className="flex flex-col gap-0.5">
                            <Badge
                              variant={bandMeta.variant}
                              className="text-[10px] w-fit"
                            >
                              {bandMeta.badgeLabel}
                            </Badge>
                            {student.predictive_summary?.latest_model_version && (
                              <span className="text-[10px] text-slate-600 font-mono">
                                {student.predictive_summary.latest_model_version}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 pr-5 pl-3 text-right">
                          <Button asChild
                            variant="outline"
                            size="sm"
                            className="rounded-xl text-xs gap-1 min-h-[36px]"
                          >
                            <Link href={detailHref}>
                              Ver detalle
                              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                            </Link>
                          </Button>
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
