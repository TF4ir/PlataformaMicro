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
  formatObservedMetric,
  formatPredictiveProbability,
  formatTeacherErrorGuidance,
  mapTeacherPredictiveDisclaimer,
  mapTeacherRetentionBand,
  mapTeacherStudentStatusBadge,
} from "@/lib/teacher-analytics";
import {
  SampleRigorBanner,
  SampleRigorCompactBadge,
} from "@/components/teacher/sample-rigor-banner";

export default function TeacherStudentDetailPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const studentId = params?.id ? decodeURIComponent(params.id) : "";
  const sectionId = searchParams.get("sectionId") || undefined;

  const [detail, setDetail] = useState<TeacherStudentDetailResponse | null>(null);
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
      <div className="space-y-6 pb-12 animate-pulse">
        <div className="h-8 w-48 bg-slate-200 rounded" />
        <div className="h-28 bg-slate-100 rounded-3xl" />
        <div className="h-64 bg-slate-100 rounded-3xl" />
      </div>
    );
  }

  if (errorInfo && !detail) {
    return (
      <div className="space-y-6 pb-12">
        <Link href="/teacher/students">
          <Button variant="outline" size="sm" className="rounded-xl text-xs gap-1.5">
            <ArrowLeft className="w-3.5 h-3.5" />
            Volver a estudiantes
          </Button>
        </Link>

        <Card
          className={
            errorInfo.isAccessDenied
              ? "rounded-3xl border-rose-200 bg-rose-50/70 p-8 space-y-4"
              : "rounded-3xl border-amber-200 bg-amber-50/70 p-8 space-y-4"
          }
          role="alert"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className={
                errorInfo.isAccessDenied
                  ? "w-6 h-6 text-rose-600 flex-shrink-0"
                  : "w-6 h-6 text-amber-600 flex-shrink-0"
              }
            />
            <div className="space-y-1">
              <h1 className="text-lg font-bold text-slate-900">
                {errorInfo.title}
              </h1>
              <p className="text-xs text-slate-700 leading-relaxed">
                {errorInfo.message}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <Link href="/teacher/students">
              <Button variant="outline" size="sm" className="rounded-xl text-xs bg-white">
                Ir a mi nómina autorizada
              </Button>
            </Link>
            {!errorInfo.isAccessDenied && (
              <Button
                size="sm"
                onClick={loadDetail}
                className="rounded-xl text-xs gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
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
    <div className="space-y-8 pb-12">
      {/* Navigation Back & Identity Header (strictly minimized PII) */}
      <div className="space-y-4">
        <Link href="/teacher/students">
          <Button variant="outline" size="sm" className="rounded-xl text-xs gap-1.5">
            <ArrowLeft className="w-3.5 h-3.5" />
            Volver a nómina de estudiantes
          </Button>
        </Link>

        <Card className="rounded-3xl border-slate-200/80 bg-white p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="h-12 w-12 rounded-2xl bg-teal-100 text-teal-800 font-bold text-lg flex items-center justify-center flex-shrink-0">
              {detail.full_name.charAt(0)}
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-bold text-slate-900">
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
                    ID seudónimo: {detail.student_id_pseudo.slice(0, 8)}…
                  </span>
                )}
                <span className="inline-flex items-center gap-1 text-teal-800">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Sin datos personales sensibles
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {(detail.sections || []).map((sec) => (
                  <Badge key={sec.id} variant="outline" className="text-[10px]">
                    {sec.name} · {sec.course_name}
                  </Badge>
                ))}
              </div>
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={loadDetail}
            className="rounded-xl text-xs gap-1.5 w-fit"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Actualizar
          </Button>
        </Card>
      </div>

      {/* Sample-Size Rigor Banner */}
      <SampleRigorBanner
        sample={{
          sample_size_students: detail.sample_size_students,
          sample_size_events: detail.sample_size_events,
          period_start: detail.period_start,
          period_end: detail.period_end,
          low_sample_warning: detail.low_sample_warning,
        }}
        contextLabel="Muestra observada del estudiante"
      />

      {/* Block 1: Observed Telemetry */}
      <section className="space-y-4">
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
          1. Rendimiento observado (medición empírica directa)
        </h2>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="rounded-2xl border-slate-200/80 bg-white p-4 space-y-1">
            <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5 text-teal-700" />
              Precisión observada
            </p>
            <p className="text-2xl font-extrabold text-slate-900">
              {formatObservedMetric(obs?.observed_accuracy)}
            </p>
            <p className="text-[11px] text-slate-500">
              {obs?.correct_answers ?? 0} / {obs?.total_answers ?? 0} respuestas correctas
            </p>
          </Card>

          <Card className="rounded-2xl border-slate-200/80 bg-white p-4 space-y-1">
            <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
              <ClipboardCheck className="w-3.5 h-3.5 text-teal-700" />
              Cuestionarios
            </p>
            <p className="text-2xl font-extrabold text-slate-900">
              {obs?.completed_activities ?? 0}
            </p>
            <p className="text-[11px] text-slate-500">
              {obs?.total_attempts ?? 0} intento(s) registrado(s)
            </p>
          </Card>

          <Card className="rounded-2xl border-slate-200/80 bg-white p-4 space-y-1">
            <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              Repasos completados
            </p>
            <p className="text-2xl font-extrabold text-slate-900">
              {obs?.completed_reviews_count ?? 0}
            </p>
            <p className="text-[11px] text-slate-500">
              {obs?.active_recommendations_count ?? 0} repaso(s) pendiente(s)
            </p>
          </Card>

          <Card className="rounded-2xl border-slate-200/80 bg-white p-4 space-y-1">
            <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-500" />
              Tiempo en lecturas
            </p>
            <p className="text-2xl font-extrabold text-slate-900">
              {obs?.total_study_minutes ?? 0} min
            </p>
            <p className="text-[11px] text-slate-500">
              Exposiciones en microcontenidos
            </p>
          </Card>
        </div>

        {/* Observed Score Evolution */}
        {evolution.length > 0 && (
          <Card className="rounded-3xl border-slate-200/80 bg-white p-6 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Evolución observada de puntajes
              </h3>
              <p className="text-xs text-slate-500">
                Puntajes obtenidos en evaluaciones completadas dentro de tus secciones.
              </p>
            </div>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={evolution} margin={{ top: 10, right: 12, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#64748b" }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: "#64748b" }} />
                  <Tooltip formatter={(val: unknown) => [`${val}%`, "Puntaje observado"]} />
                  <Line
                    type="monotone"
                    dataKey="accuracy"
                    stroke="#0A635F"
                    strokeWidth={2.5}
                    dot={{ r: 4 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Card>
        )}

        {/* Observed Activity History */}
        <Card className="rounded-3xl border-slate-200/80 bg-white p-6 space-y-4">
          <h3 className="text-base font-bold text-slate-900">
            Historial de actividades e intentos
          </h3>

          {history.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              El estudiante aún no registra intentos en las actividades de tus secciones.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-400 uppercase text-[10px] font-bold">
                    <th className="py-3 pr-4">Actividad</th>
                    <th className="py-3 px-3">Sección</th>
                    <th className="py-3 px-3">Origen</th>
                    <th className="py-3 px-3">Puntaje observado</th>
                    <th className="py-3 px-3">Estado</th>
                    <th className="py-3 pl-3 text-right">Fecha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {history.map((item) => (
                    <tr key={item.attempt_id}>
                      <td className="py-3 pr-4 font-semibold text-slate-900">
                        <div>{item.activity_title}</div>
                        <div className="text-[10px] text-slate-400">
                          {item.course_name} · Intento #{item.attempt_number}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-slate-600">{item.section_name}</td>
                      <td className="py-3 px-3">
                        <Badge variant="secondary" className="text-[10px]">
                          {item.origin}
                        </Badge>
                      </td>
                      <td className="py-3 px-3 font-bold text-slate-900">
                        {item.score !== null && item.score !== undefined
                          ? `${item.score.toFixed(1)}% (${item.correct_answers ?? 0}/${item.total_questions ?? 0})`
                          : "Sin cierre"}
                      </td>
                      <td className="py-3 px-3">
                        <Badge
                          variant={item.status === "completed" ? "success" : "info"}
                          className="text-[10px]"
                        >
                          {item.status === "completed" ? "Completado" : item.status}
                        </Badge>
                      </td>
                      <td className="py-3 pl-3 text-right text-slate-500 text-[11px]">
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
      </section>

      {/* Block 2: Read-Only Predictive Summary + Per-KC Split */}
      <section className="space-y-4">
        <h2 className="text-xs font-bold uppercase tracking-wider text-indigo-700">
          2. Estado por tema (KC): observado vs. estimación de conocimiento (solo lectura)
        </h2>

        <Card className="rounded-3xl border-indigo-200/80 bg-indigo-50/40 p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Brain className="w-4 h-4 text-indigo-700" />
              <span className="text-sm font-bold text-slate-900">
                Resumen predictivo del estudiante
              </span>
              <Badge variant={overallPredBand.variant} className="text-[10px]">
                {overallPredBand.badgeLabel}
              </Badge>
              <Badge variant="outline" className="text-[10px] gap-1 bg-white">
                <Lock className="w-3 h-3" />
                Solo lectura
              </Badge>
            </div>
            <div className="text-[11px] text-slate-600 flex flex-wrap gap-3">
              <span>
                p_mastery prom.:{" "}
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
          <p className="text-[11px] text-indigo-950/90 flex items-start gap-2 leading-relaxed">
            <Info className="w-3.5 h-3.5 text-indigo-700 flex-shrink-0 mt-0.5" />
            <span>{disclaimerText}</span>
          </p>
        </Card>

        {kcs.length === 0 ? (
          <Card className="rounded-3xl border-dashed border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
            No hay componentes de conocimiento activos registrados en las secciones de este estudiante.
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4">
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
                  className="rounded-2xl border-slate-200/80 bg-white p-5 space-y-4"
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

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Left: Observed */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-teal-800">
                        Rendimiento observado
                      </p>
                      <div className="flex items-baseline justify-between">
                        <span className="text-xl font-extrabold text-slate-900">
                          {formatObservedMetric(obsPct)}
                        </span>
                        <span className="text-[11px] text-slate-600">
                          {kc.observed_metrics.correct_answers ?? 0} / {totalAns} aciertos
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        {kc.observed_metrics.attempts_count ?? 0} intento(s) ·{" "}
                        {kc.observed_metrics.completed_reviews ?? 0} repaso(s) completado(s)
                      </p>
                    </div>

                    {/* Right: Predictive Read-Only */}
                    <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-800">
                          Estimación del modelo (solo lectura)
                        </p>
                        <Badge variant={kcBand.variant} className="text-[10px]">
                          {kcBand.badgeLabel}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap gap-4 text-xs text-slate-700">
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
      </section>

      {/* Block 3: Adaptive Reviews Trace (no raw decision_reason) */}
      <section className="space-y-4">
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
          3. Seguimiento de repasos adaptativos
        </h2>

        <Card className="rounded-3xl border-slate-200/80 bg-white p-6 space-y-4">
          {recommendations.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              Aún no se han emitido recomendaciones adaptativas para este estudiante en tus cursos.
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
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <BookOpen className="w-3.5 h-3.5 text-teal-700" />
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
                        {rec.requires_quiz ? " · Incluye cuestionario" : " · Lectura de repaso"}
                      </p>
                    </div>

                    <div className="text-[11px] text-slate-500 flex flex-col sm:items-end gap-0.5">
                      <span>
                        Creado:{" "}
                        {new Date(rec.created_at).toLocaleDateString("es-PE", {
                          day: "2-digit",
                          month: "short",
                        })}
                      </span>
                      {rec.completed_at && (
                        <span className="text-emerald-700 font-medium inline-flex items-center gap-1">
                          <Sparkles className="w-3 h-3" />
                          Completado el{" "}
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
      </section>
    </div>
  );
}
