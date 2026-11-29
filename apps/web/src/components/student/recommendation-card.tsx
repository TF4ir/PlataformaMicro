"use client";

import React from "react";
import Link from "next/link";
import {
  BookOpen,
  CalendarClock,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Loader2,
  Sparkles,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { RecommendationItemResponse } from "@/lib/api/recommendations";
import {
  mapReasonCode,
  mapRecommendationStatus,
  mapRetentionBand,
  mapSelectionMethodLabel,
} from "@/lib/pedagogical-empathy";
import {
  formatDurationMinutes,
  formatStudentDate,
  formatStudentDateTime,
} from "@/lib/student-plan";
import {
  resolveContentTitle,
  resolveKnowledgeComponentName,
} from "@/lib/data-provenance";

interface RecommendationCardProps {
  recommendation: RecommendationItemResponse;
  onStart: (recommendationId: string) => void;
  isStarting?: boolean;
  disabled?: boolean;
  featured?: boolean;
  showDetailLink?: boolean;
}

export function RecommendationCard({
  recommendation,
  onStart,
  isStarting = false,
  disabled = false,
  featured = false,
  showDetailLink = true,
}: RecommendationCardProps) {
  const reasonInfo = mapReasonCode(recommendation.reason_code);
  const bandInfo = mapRetentionBand(recommendation.retention_band);
  const statusInfo = mapRecommendationStatus(recommendation.status);
  const methodLabel = mapSelectionMethodLabel(recommendation.selection_method);

  const kcName = resolveKnowledgeComponentName(
    recommendation.knowledge_component_name
  );
  const contentTitle = resolveContentTitle(recommendation.microcontent);
  const courseName = recommendation.course_name?.trim() || null;
  const durationLabel = formatDurationMinutes(
    recommendation.microcontent?.estimated_duration_seconds
  );

  const scheduledDate = formatStudentDate(recommendation.scheduled_for);
  const expiresDate = formatStudentDateTime(recommendation.expires_at);
  const completedDate = formatStudentDateTime(recommendation.completed_at);

  const actionLabel = statusInfo.isInProgress
    ? "Continuar repaso"
    : "Comenzar repaso";

  if (featured && statusInfo.isActive) {
    return (
      <div
        className="relative overflow-hidden rounded-3xl p-6 sm:p-8 text-white shadow-lg"
        style={{
          background:
            "radial-gradient(circle at 88% 45%, rgba(57, 190, 173, 0.24), transparent 46%), linear-gradient(145deg, #0B2D34 0%, #123E45 54%, #0A635F 100%)",
        }}
      >
        <div className="relative z-10 space-y-4 max-w-3xl">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="info"
              className="bg-[#69D7C9] text-[#0B2D34] border-transparent font-bold text-[11px]"
            >
              En progreso
            </Badge>
            <Badge
              variant={bandInfo.variant}
              className="text-[11px] font-semibold"
            >
              {bandInfo.badgeLabel}
            </Badge>
            <span className="inline-flex items-center gap-1 text-xs text-teal-100/90 font-medium ml-auto">
              <Clock className="w-3.5 h-3.5" />
              {durationLabel}
            </span>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#69D7C9]">
              {courseName ? `${courseName} · ${kcName}` : kcName}
            </p>
            <h3 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              {contentTitle}
            </h3>
          </div>

          <div className="rounded-2xl bg-[#072428]/60 border border-[#65D7C9]/25 p-4 space-y-1">
            <p className="text-xs font-bold text-[#69D7C9] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              {reasonInfo.label}
            </p>
            <p className="text-xs sm:text-sm text-teal-50/95 leading-relaxed">
              {reasonInfo.description}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-teal-100/90">
            <span className="inline-flex items-center gap-1.5">
              {recommendation.requires_quiz ? (
                <>
                  <ClipboardCheck className="w-4 h-4 text-[#69D7C9]" />
                  Incluye cuestionario breve al finalizar
                </>
              ) : (
                <>
                  <BookOpen className="w-4 h-4 text-[#69D7C9]" />
                  Lectura de repaso sin cuestionario
                </>
              )}
            </span>
            {expiresDate && (
              <span className="inline-flex items-center gap-1.5">
                <CalendarClock className="w-4 h-4 text-[#69D7C9]" />
                Disponible hasta {expiresDate}
              </span>
            )}
          </div>

          <div className="pt-2 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              size="lg"
              disabled={isStarting || disabled}
              onClick={() => onStart(recommendation.id)}
              className="bg-[#69D7C9] hover:bg-[#52c7b8] text-[#0B2D34] font-bold rounded-xl gap-2 min-h-[44px] shadow-md"
            >
              {isStarting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Abriendo repaso...
                </>
              ) : (
                <>
                  {actionLabel}
                  <ChevronRight className="w-4 h-4" />
                </>
              )}
            </Button>

            {showDetailLink && (
              <Link href={`/recommendations/${recommendation.id}`}>
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-xl border-[#65D7C9]/40 bg-transparent text-white hover:bg-[#123E45] hover:text-white min-h-[44px] text-xs"
                >
                  Ver detalle
                </Button>
              </Link>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <Card
      className={cn(
        "rounded-3xl border p-5 sm:p-6 shadow-xs flex flex-col justify-between transition-all",
        statusInfo.isActive
          ? "border-slate-200/90 bg-white hover:border-teal-300 hover:shadow-sm"
          : "border-slate-200/60 bg-slate-50/70"
      )}
    >
      <div className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant={bandInfo.variant}
              className="text-[11px] font-semibold"
            >
              {bandInfo.badgeLabel}
            </Badge>
            <Badge
              variant={statusInfo.variant}
              className="text-[11px] font-semibold"
            >
              {statusInfo.label}
            </Badge>
          </div>
          <span className="text-xs text-slate-500 font-medium inline-flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            {durationLabel}
          </span>
        </div>

        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-teal-800">
            {courseName && (
              <>
                <span>{courseName}</span>
                <span className="text-slate-300">·</span>
              </>
            )}
            <span>{kcName}</span>
          </div>
          <h3 className="text-lg font-bold text-slate-900 leading-snug">
            {contentTitle}
          </h3>
        </div>

        <div className="rounded-2xl bg-slate-50 border border-slate-200/70 p-3.5 space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wide text-teal-800 flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-teal-700" />
            {reasonInfo.label}
          </p>
          <p className="text-xs text-slate-600 leading-relaxed">
            {reasonInfo.description}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1 font-medium text-slate-700">
            {recommendation.requires_quiz ? (
              <>
                <ClipboardCheck className="w-3.5 h-3.5 text-teal-700" />
                Incluye cuestionario
              </>
            ) : (
              <>
                <BookOpen className="w-3.5 h-3.5 text-slate-500" />
                Solo lectura guiada
              </>
            )}
          </span>
          <span>{methodLabel}</span>
          {completedDate ? (
            <span>Completado: {completedDate}</span>
          ) : expiresDate ? (
            <span>Vigente hasta: {expiresDate}</span>
          ) : scheduledDate ? (
            <span>Programado: {scheduledDate}</span>
          ) : null}
        </div>
      </div>

      <div className="pt-4 mt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
        {showDetailLink && (
          <Link
            href={`/recommendations/${recommendation.id}`}
            className="text-xs font-semibold text-slate-600 hover:text-teal-800 inline-flex items-center gap-1 py-2"
          >
            Ver detalle
          </Link>
        )}

        {statusInfo.isActive && (
          <Button
            type="button"
            size="sm"
            disabled={isStarting || disabled}
            onClick={() => onStart(recommendation.id)}
            className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs font-semibold gap-1.5 min-h-[44px] px-4 ml-auto"
          >
            {isStarting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Abriendo...
              </>
            ) : (
              <>
                {actionLabel}
                <ChevronRight className="w-3.5 h-3.5" />
              </>
            )}
          </Button>
        )}
      </div>
    </Card>
  );
}
