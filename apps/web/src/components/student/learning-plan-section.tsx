"use client";

import React from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Compass,
  FolderOpen,
  Sparkles,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { StudentDashboardResponse } from "@/lib/api/learning";
import { resolvePlanStateView } from "@/lib/student-plan";
import { RecommendationCard } from "./recommendation-card";

interface LearningPlanSectionProps {
  dashboard: StudentDashboardResponse;
  onStartRecommendation: (recommendationId: string) => void;
  startingRecommendationId: string | null;
  startError: string | null;
  conflictNotice: string | null;
  onDismissNotice?: () => void;
}

export function LearningPlanSection({
  dashboard,
  onStartRecommendation,
  startingRecommendationId,
  startError,
  conflictNotice,
  onDismissNotice,
}: LearningPlanSectionProps) {
  const planView = resolvePlanStateView(dashboard);
  const noticeMessage = conflictNotice || startError;

  return (
    <section className="space-y-4" aria-labelledby="learning-plan-heading">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2
            id="learning-plan-heading"
            className="text-xl font-bold text-slate-900"
          >
            Mi plan de aprendizaje
          </h2>
          <p className="text-xs text-slate-500">
            Ruta adaptativa y pasos sugeridos según tu avance actual
          </p>
        </div>

        <Link
          href="/recommendations"
          className="text-xs font-semibold text-teal-700 hover:text-teal-800 inline-flex items-center gap-1 self-start sm:self-auto"
        >
          Ver bandeja de repasos
          <ChevronRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {noticeMessage && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <span className="leading-relaxed">{noticeMessage}</span>
          </div>
          {onDismissNotice && (
            <button
              type="button"
              onClick={onDismissNotice}
              aria-label="Cerrar aviso"
              className="text-amber-700 hover:text-amber-950 font-bold px-2 py-0.5"
            >
              ×
            </button>
          )}
        </div>
      )}

      {planView.state === "active_in_progress" && (
        <div className="space-y-5">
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
            <Card className="rounded-3xl border-slate-200/80 p-6 bg-white space-y-3">
              <Badge variant="info">En progreso</Badge>
              <h3 className="text-lg font-bold text-slate-900">
                {planView.title}
              </h3>
              <p className="text-xs text-slate-600">{planView.subtitle}</p>
              <Link href="/recommendations">
                <Button className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl min-h-[44px]">
                  Ir a mis repasos
                </Button>
              </Link>
            </Card>
          )}

          {planView.queuedRecommendations.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-800">
                Siguientes repasos en tu plan
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {planView.queuedRecommendations.map((rec) => (
                  <RecommendationCard
                    key={rec.id}
                    recommendation={rec}
                    onStart={onStartRecommendation}
                    isStarting={startingRecommendationId === rec.id}
                    disabled={Boolean(startingRecommendationId)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {planView.state === "active_recommendations" && (
        <div className="space-y-3">
          {planView.recommendations.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {planView.recommendations.map((rec) => (
                <RecommendationCard
                  key={rec.id}
                  recommendation={rec}
                  onStart={onStartRecommendation}
                  isStarting={startingRecommendationId === rec.id}
                  disabled={Boolean(startingRecommendationId)}
                />
              ))}
            </div>
          ) : (
            <Card className="rounded-3xl border-slate-200/80 p-6 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900">
                  {planView.title}
                </h3>
                <p className="text-xs text-slate-600">{planView.subtitle}</p>
              </div>
              <Link href="/recommendations">
                <Button className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl min-h-[44px]">
                  Ver recomendaciones
                </Button>
              </Link>
            </Card>
          )}
        </div>
      )}

      {planView.state === "cooldown_all_active" && (
        <Card className="rounded-3xl p-6 sm:p-8 bg-gradient-to-r from-sky-50/80 to-teal-50/70 border border-sky-200/80">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-2.5 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="info" className="text-xs px-3 py-1">
                  {planView.badgeLabel}
                </Badge>
                {planView.formattedNextReviewAt && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-900 bg-white/90 px-3 py-1 rounded-full border border-sky-200">
                    <CalendarClock className="w-3.5 h-3.5 text-sky-700" />
                    Próximo repaso disponible: {planView.formattedNextReviewAt}
                  </span>
                )}
              </div>
              <h3 className="text-xl sm:text-2xl font-bold text-slate-900">
                {planView.title}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {planView.description}
              </p>
              <p className="text-xs text-slate-500">
                {planView.voluntaryNotice}
              </p>
            </div>

            <div className="flex flex-col items-start lg:items-end gap-2 flex-shrink-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Exploración voluntaria
              </span>
              <Link href={planView.ctaHref}>
                <Button
                  variant="outline"
                  className="rounded-xl border-teal-300 bg-white text-teal-900 hover:bg-teal-50 font-semibold min-h-[44px] gap-2"
                >
                  <Compass className="w-4 h-4" />
                  {planView.ctaLabel}
                </Button>
              </Link>
            </div>
          </div>
        </Card>
      )}

      {planView.state === "all_up_to_date" && (
        <Card className="rounded-3xl p-6 sm:p-8 bg-gradient-to-r from-emerald-50/80 to-teal-50/70 border border-emerald-200/80">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-2.5 max-w-2xl">
              <Badge variant="success" className="text-xs px-3 py-1 gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {planView.badgeLabel}
              </Badge>
              <h3 className="text-xl sm:text-2xl font-bold text-slate-900">
                {planView.title}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {planView.description}
              </p>
              <p className="text-xs text-slate-500">
                {planView.voluntaryNotice}
              </p>
            </div>

            <div className="flex flex-col items-start lg:items-end gap-2 flex-shrink-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Catálogo voluntario
              </span>
              <Link href={planView.ctaHref}>
                <Button
                  variant="outline"
                  className="rounded-xl border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-50 font-semibold min-h-[44px] gap-2"
                >
                  <BookOpen className="w-4 h-4" />
                  {planView.ctaLabel}
                </Button>
              </Link>
            </div>
          </div>
        </Card>
      )}

      {planView.state === "cold_start_diagnostic" && (
        <div
          className="relative overflow-hidden rounded-3xl p-6 sm:p-8 text-white shadow-lg"
          style={{
            background:
              "radial-gradient(circle at 85% 45%, rgba(105, 215, 201, 0.22), transparent 45%), linear-gradient(145deg, #0B2D34 0%, #123E45 55%, #0A635F 100%)",
          }}
        >
          <div className="space-y-4 max-w-2xl">
            <Badge
              variant="secondary"
              className="bg-[#69D7C9]/20 text-[#69D7C9] border border-[#69D7C9]/40 text-xs px-3 py-1 gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {planView.badgeLabel}
            </Badge>
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#69D7C9]">
                {planView.title}
              </p>
              <h3 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
                {planView.diagnosticTitle}
              </h3>
            </div>
            <p className="text-sm text-teal-100/95 leading-relaxed">
              {planView.description}
            </p>
            <div className="pt-1">
              <Link href={planView.ctaHref}>
                <Button
                  size="lg"
                  className="bg-[#69D7C9] hover:bg-[#52c7b8] text-[#0B2D34] font-bold rounded-xl gap-2 min-h-[44px]"
                >
                  {planView.ctaLabel}
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </Link>
            </div>
          </div>
        </div>
      )}

      {planView.state === "cold_start_teacher_path" && (
        <Card className="rounded-3xl p-6 sm:p-8 bg-gradient-to-r from-teal-50 to-slate-50 border border-teal-200">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-2.5 max-w-2xl">
              <Badge variant="default" className="text-xs px-3 py-1 gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                {planView.badgeLabel}
              </Badge>
              <p className="text-xs font-semibold text-teal-800">
                {planView.title}
              </p>
              <h3 className="text-xl sm:text-2xl font-bold text-slate-900">
                {planView.initialMicrocontentTitle}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {planView.description}
              </p>
            </div>
            <Link href={planView.ctaHref} className="flex-shrink-0">
              <Button
                size="lg"
                className="bg-[#0A635F] hover:bg-[#0B2D34] text-white font-semibold rounded-xl gap-2 min-h-[44px] w-full sm:w-auto"
              >
                {planView.ctaLabel}
                <ChevronRight className="w-4 h-4" />
              </Button>
            </Link>
          </div>
        </Card>
      )}

      {planView.state === "cold_start_catalog" && (
        <Card className="rounded-3xl p-6 sm:p-8 bg-gradient-to-r from-slate-50 to-teal-50/70 border border-slate-200">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-2.5 max-w-2xl">
              <Badge variant="secondary" className="text-xs px-3 py-1 gap-1.5">
                <Compass className="w-3.5 h-3.5 text-teal-700" />
                {planView.badgeLabel}
              </Badge>
              <h3 className="text-xl sm:text-2xl font-bold text-slate-900">
                {planView.title}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {planView.description}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 flex-shrink-0">
              {planView.quickLearnHref && planView.initialMicrocontentTitle && (
                <Link href={planView.quickLearnHref}>
                  <Button
                    variant="outline"
                    className="rounded-xl border-teal-200 text-teal-900 hover:bg-teal-50 min-h-[44px] text-xs font-semibold"
                  >
                    Leer: {planView.initialMicrocontentTitle}
                  </Button>
                </Link>
              )}
              <Link href={planView.ctaHref}>
                <Button className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl font-semibold gap-2 min-h-[44px]">
                  {planView.ctaLabel}
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </Link>
            </div>
          </div>
        </Card>
      )}

      {planView.state === "no_content_available" && (
        <Card className="rounded-3xl p-8 border border-dashed border-slate-200 bg-white text-center space-y-3">
          <div className="mx-auto h-12 w-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center">
            <FolderOpen className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-lg mx-auto">
            <Badge variant="secondary" className="text-[11px]">
              {planView.badgeLabel}
            </Badge>
            <h3 className="text-lg font-bold text-slate-900 pt-1">
              {planView.title}
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {planView.description}
            </p>
          </div>
        </Card>
      )}
    </section>
  );
}
