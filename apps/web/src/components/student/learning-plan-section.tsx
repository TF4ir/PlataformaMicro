"use client";

import React from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock,
  Compass,
  FolderOpen,
  Info,
  Loader2,
  Sparkles,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { StudentDashboardResponse } from "@/lib/api/learning";
import type { RecommendationItemResponse } from "@/lib/api/recommendations";
import {
  formatDurationMinutes,
  formatStudentDateTime,
  resolvePlanStateView,
} from "@/lib/student-plan";
import {
  resolveContentTitle,
  resolveKnowledgeComponentName,
} from "@/lib/data-provenance";
import { RecommendationCard } from "./recommendation-card";

interface LearningPlanSectionProps {
  dashboard: StudentDashboardResponse;
  onStartRecommendation: (recommendationId: string) => void;
  startingRecommendationId: string | null;
  startError: string | null;
  conflictNotice: string | null;
  onDismissNotice?: () => void;
}

function SecondaryQueueList({
  items,
  totalActiveCount,
  onStartRecommendation,
  startingRecommendationId,
}: {
  items: RecommendationItemResponse[];
  totalActiveCount: number;
  onStartRecommendation: (recommendationId: string) => void;
  startingRecommendationId: string | null;
}) {
  if (items.length === 0) return null;

  const previewItems = items.slice(0, 2);

  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white divide-y divide-slate-100">
      <div className="px-4 py-2.5 flex items-center justify-between gap-2 bg-slate-50/70 rounded-t-2xl">
        <span className="text-xs font-semibold text-slate-700">
          Siguientes en tu plan
        </span>
        <Link
          href="/recommendations"
          className="text-xs font-semibold text-teal-700 hover:text-teal-900 inline-flex items-center gap-1 tabular-nums"
        >
          Ver todo mi plan ({totalActiveCount}) →
        </Link>
      </div>

      {previewItems.map((rec) => {
        const title = resolveContentTitle(rec.microcontent);
        const kc = resolveKnowledgeComponentName(rec.knowledge_component_name);
        const duration = formatDurationMinutes(
          rec.microcontent?.estimated_duration_seconds
        );
        const isStarting = startingRecommendationId === rec.id;

        return (
          <div
            key={rec.id}
            className="px-4 py-3 flex items-center justify-between gap-3 transition-colors duration-150 hover:bg-slate-50/70"
          >
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900 truncate">
                {title}
              </p>
              <p className="text-xs text-slate-500 truncate flex items-center gap-1.5">
                <span>{rec.course_name ? `${rec.course_name} · ${kc}` : kc}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {duration}
                </span>
              </p>
            </div>

            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={Boolean(startingRecommendationId)}
              onClick={() => onStartRecommendation(rec.id)}
              className="rounded-xl text-xs font-semibold border-slate-200 text-slate-700 hover:text-teal-800 hover:border-teal-300 min-h-[38px] active:scale-[0.98] touch-manipulation shrink-0"
            >
              {isStarting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                "Abrir"
              )}
            </Button>
          </div>
        );
      })}
    </div>
  );
}

export function LearningPlanSection({
  dashboard,
  onStartRecommendation,
  startingRecommendationId,
  startError,
  conflictNotice,
  onDismissNotice,
}: LearningPlanSectionProps) {
  if (dashboard.quarantine_active || dashboard.plan_state === "quarantine_active") {
    const endsLabel = formatStudentDateTime(dashboard.quarantine_ends_at);
    return (
      <section className="space-y-3" aria-labelledby="learning-plan-heading">
        <h2
          id="learning-plan-heading"
          className="text-lg font-bold text-slate-900"
        >
          Periodo de consolidación
        </h2>
        <Card className="rounded-3xl border border-teal-200 bg-teal-50/60 p-6 space-y-2.5">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-5 h-5 text-nexo-primary" aria-hidden="true" />
            <h3 className="text-base font-bold text-slate-900">
              Pausa de práctica antes de tu próxima evaluación
            </h3>
          </div>
          <p className="text-xs sm:text-sm text-slate-700 leading-relaxed max-w-2xl">
            Tu sección se encuentra en una semana de descanso de práctica para
            preparar la próxima evaluación programada. Cuando concluya este
            periodo podrás continuar normalmente con tus actividades.
          </p>
          {endsLabel && (
            <p className="text-xs font-semibold text-teal-900">
              Próxima apertura estimada: {endsLabel}
            </p>
          )}
        </Card>
      </section>
    );
  }

  const planView = resolvePlanStateView(dashboard);
  const noticeMessage = conflictNotice || startError;

  return (
    <section className="space-y-3.5" aria-labelledby="learning-plan-heading">
      <div className="flex items-center justify-between gap-2">
        <h2
          id="learning-plan-heading"
          className="text-lg font-bold text-slate-900"
        >
          Tu siguiente paso
        </h2>

        <Link
          href="/recommendations"
          className="text-xs font-semibold text-teal-700 hover:text-teal-900 inline-flex items-center gap-1"
        >
          Mi bandeja de repasos
          <ChevronRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {noticeMessage && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-900 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0" />
            <span>{noticeMessage}</span>
          </div>
          {onDismissNotice && (
            <button
              type="button"
              onClick={onDismissNotice}
              aria-label="Cerrar aviso"
              className="text-amber-700 hover:text-amber-950 font-bold px-2"
            >
              ×
            </button>
          )}
        </div>
      )}

      {planView.state === "active_in_progress" && (
        <div className="space-y-3">
          {planView.primaryRecommendation ? (
            <RecommendationCard
              recommendation={planView.primaryRecommendation}
              onStart={onStartRecommendation}
              isStarting={
                startingRecommendationId === planView.primaryRecommendation.id
              }
              disabled={Boolean(startingRecommendationId)}
              featured
            />
          ) : (
            <Card className="rounded-3xl border-slate-200/80 p-6 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <Badge variant="info">En progreso</Badge>
                <h3 className="text-lg font-bold text-slate-900">
                  {planView.title}
                </h3>
                <p className="text-xs text-slate-600">
                  Retoma tu repaso pendiente cuando estés listo.
                </p>
              </div>
              <Button asChild className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl min-h-[44px]">
                <Link href="/recommendations">
                  Continuar en repasos
                </Link>
              </Button>
            </Card>
          )}

          <SecondaryQueueList
            items={planView.queuedRecommendations}
            totalActiveCount={planView.queuedRecommendations.length + 1}
            onStartRecommendation={onStartRecommendation}
            startingRecommendationId={startingRecommendationId}
          />
        </div>
      )}

      {planView.state === "active_recommendations" && (
        <div className="space-y-3">
          {planView.recommendations.length > 0 ? (
            <>
              <RecommendationCard
                recommendation={planView.recommendations[0]}
                onStart={onStartRecommendation}
                isStarting={
                  startingRecommendationId === planView.recommendations[0].id
                }
                disabled={Boolean(startingRecommendationId)}
                featured
              />
              <SecondaryQueueList
                items={planView.recommendations.slice(1)}
                totalActiveCount={planView.recommendations.length}
                onStartRecommendation={onStartRecommendation}
                startingRecommendationId={startingRecommendationId}
              />
            </>
          ) : (
            <Card className="rounded-3xl border-slate-200/80 p-6 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900">
                  {planView.title}
                </h3>
                <p className="text-xs text-slate-600">
                  Consulta tus repasos activos en tu bandeja.
                </p>
              </div>
              <Button asChild className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl min-h-[44px]">
                <Link href="/recommendations">
                  Ver recomendaciones
                </Link>
              </Button>
            </Card>
          )}
        </div>
      )}

      {planView.state === "cooldown_all_active" && (
        <Card className="rounded-2xl p-6 bg-white border border-slate-200/90 border-l-[4px] border-l-sky-600 shadow-xs">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-2 max-w-xl">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="info" className="text-xs px-2.5 py-0.5">
                  {planView.badgeLabel}
                </Badge>
                {planView.formattedNextReviewAt && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-sky-900">
                    <CalendarClock className="w-3.5 h-3.5 text-sky-700" />
                    Próximo repaso: {planView.formattedNextReviewAt}
                  </span>
                )}
              </div>
              <h3 className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-900">
                {planView.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600">
                Tus temas recientes descansan hasta la próxima ventana sugerida.
              </p>
              <details className="text-xs text-slate-500 pt-0.5">
                <summary className="cursor-pointer list-none inline-flex items-center gap-1 font-medium text-teal-800 hover:text-teal-950 select-none">
                  <Info className="w-3.5 h-3.5" />
                  ¿Cómo funciona este descanso?
                </summary>
                <p className="mt-1.5 text-slate-600 leading-relaxed">
                  {planView.description} {planView.voluntaryNotice}
                </p>
              </details>
            </div>

            <Button asChild
              variant="outline"
              className="rounded-xl border-teal-300 bg-white text-teal-900 hover:bg-teal-50 font-semibold min-h-[44px] gap-2"
            >
              <Link href={planView.ctaHref} className="shrink-0">
                <Compass className="w-4 h-4" />
                {planView.ctaLabel}
              </Link>
            </Button>
          </div>
        </Card>
      )}

      {planView.state === "all_up_to_date" && (
        <Card className="rounded-2xl p-6 bg-white border border-slate-200/90 border-l-[4px] border-l-emerald-600 shadow-xs">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-2 max-w-xl">
              <Badge variant="success" className="text-xs px-2.5 py-0.5 gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {planView.badgeLabel}
              </Badge>
              <h3 className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-900">
                {planView.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600">
                No tienes repasos pendientes por ahora.
              </p>
              <details className="text-xs text-slate-500 pt-0.5">
                <summary className="cursor-pointer list-none inline-flex items-center gap-1 font-medium text-emerald-800 hover:text-emerald-950 select-none">
                  <Info className="w-3.5 h-3.5" />
                  ¿Cómo funciona mi plan?
                </summary>
                <p className="mt-1.5 text-slate-600 leading-relaxed">
                  {planView.voluntaryNotice}
                </p>
              </details>
            </div>

            <Button asChild
              variant="outline"
              className="rounded-lg border-slate-300 bg-white text-slate-800 hover:bg-slate-50 font-semibold min-h-[44px] gap-2"
            >
              <Link href={planView.ctaHref} className="shrink-0">
                <BookOpen className="w-4 h-4 text-nexo-primary-text" />
                {planView.ctaLabel}
              </Link>
            </Button>
          </div>
        </Card>
      )}

      {planView.state === "cold_start_diagnostic" && (
        <div
          className="relative overflow-hidden rounded-2xl p-6 sm:p-7 text-white shadow-md nexo-specular-surface"
          style={{
            background:
              "radial-gradient(circle at 85% 45%, rgb(var(--nexo-sidebar-accent-rgb) / 0.24), transparent 45%), linear-gradient(145deg, rgb(var(--nexo-sidebar-rgb)) 0%, rgb(var(--nexo-sidebar-hover-rgb)) 55%, rgb(var(--nexo-primary-rgb)) 100%)",
          }}
        >
          <div className="space-y-3.5 max-w-2xl">
            <Badge
              variant="secondary"
              className="bg-nexo-sidebar-accent/20 text-nexo-sidebar-accent border border-nexo-sidebar-accent/40 text-xs px-2.5 py-0.5 gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {planView.badgeLabel}
            </Badge>
            <h3 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
              {planView.diagnosticTitle}
            </h3>
            <p className="text-xs sm:text-sm text-white/90">
              Diagnóstico breve para personalizar tu plan de repasos.
            </p>
            <div className="pt-1">
              <Button asChild
                size="lg"
                className="bg-nexo-sidebar-accent hover:opacity-90 text-nexo-sidebar font-bold rounded-xl gap-2 min-h-[44px]"
              >
                <Link href={planView.ctaHref}>
                  {planView.ctaLabel}
                  <ChevronRight className="w-4 h-4" />
                </Link>
              </Button>
            </div>
          </div>
        </div>
      )}

      {planView.state === "cold_start_teacher_path" && (
        <Card className="rounded-2xl p-6 bg-white border border-slate-200/90 border-l-[4px] border-l-nexo-primary shadow-xs">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5 max-w-xl">
              <Badge variant="default" className="text-xs px-2.5 py-0.5 gap-1">
                <Sparkles className="w-3.5 h-3.5" />
                {planView.badgeLabel}
              </Badge>
              <h3 className="font-display text-xl font-bold tracking-tight text-slate-900">
                {planView.initialMicrocontentTitle}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600">
                Actividad inicial sugerida para empezar tu recorrido.
              </p>
            </div>
            <Button asChild
              size="lg"
              className="bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold rounded-xl gap-2 min-h-[44px] w-full sm:w-auto"
            >
              <Link href={planView.ctaHref} className="shrink-0">
                {planView.ctaLabel}
                <ChevronRight className="w-4 h-4" />
              </Link>
            </Button>
          </div>
        </Card>
      )}

      {planView.state === "cold_start_catalog" && (
        <Card className="rounded-2xl p-6 bg-white border border-slate-200/90 border-l-[4px] border-l-nexo-primary shadow-xs">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5 max-w-xl">
              <Badge variant="secondary" className="text-xs px-2.5 py-0.5 gap-1">
                <Compass className="w-3.5 h-3.5 text-teal-700" />
                {planView.badgeLabel}
              </Badge>
              <h3 className="font-display text-xl font-bold tracking-tight text-slate-900">
                {planView.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600">
                Recorre tus cursos para generar tus primeros repasos sugeridos.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {planView.quickLearnHref && planView.initialMicrocontentTitle && (
                <Button asChild
                  variant="outline"
                  className="rounded-xl border-teal-200 text-teal-900 hover:bg-teal-50 min-h-[44px] text-xs font-semibold"
                >
                  <Link href={planView.quickLearnHref}>
                    Leer: {planView.initialMicrocontentTitle}
                  </Link>
                </Button>
              )}
              <Button asChild className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl font-semibold gap-2 min-h-[44px]">
                <Link href={planView.ctaHref}>
                  {planView.ctaLabel}
                  <ChevronRight className="w-4 h-4" />
                </Link>
              </Button>
            </div>
          </div>
        </Card>
      )}

      {planView.state === "no_content_available" && (
        <Card className="rounded-3xl p-6 border border-dashed border-slate-200 bg-white text-center space-y-2">
          <div className="mx-auto h-10 w-10 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center">
            <FolderOpen className="w-5 h-5" />
          </div>
          <h3 className="text-base font-bold text-slate-900">
            {planView.title}
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Tu docente aún no ha publicado contenidos para tu sección.
          </p>
        </Card>
      )}
    </section>
  );
}
