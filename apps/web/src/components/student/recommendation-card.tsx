"use client";

import React from "react";
import Link from "next/link";
import { ChevronRight, Info, Loader2 } from "lucide-react";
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
  formatStudentDayMonth,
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
  primaryCta?: boolean;
  showDetailLink?: boolean;
}

export function RecommendationCard({
  recommendation,
  onStart,
  isStarting = false,
  disabled = false,
  featured = false,
  primaryCta = false,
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

  const shortExpiry = formatStudentDayMonth(recommendation.expires_at);
  const scheduledDate = formatStudentDate(recommendation.scheduled_for);
  const expiresDate = formatStudentDateTime(recommendation.expires_at);
  const completedDate = formatStudentDateTime(recommendation.completed_at);

  const actionLabel = statusInfo.isInProgress
    ? "Continuar repaso"
    : "Comenzar repaso";

  const metaSegments = [
    courseName,
    kcName,
    durationLabel,
    recommendation.requires_quiz ? "Con cuestionario" : "Solo lectura",
  ].filter(Boolean);

  if (featured && statusInfo.isActive) {
    return (
      <div
        className="relative overflow-hidden rounded-2xl p-6 sm:p-7 text-white shadow-md nexo-specular-surface"
        style={{
          background:
            "radial-gradient(circle at 88% 45%, rgb(var(--nexo-primary-rgb) / 0.34), transparent 46%), linear-gradient(145deg, rgb(var(--nexo-sidebar-rgb)) 0%, rgb(var(--nexo-sidebar-hover-rgb)) 55%, rgb(var(--nexo-primary-rgb)) 100%)",
        }}
      >
        <div className="relative z-10 space-y-3.5 max-w-3xl">
          {/* 1. Empathetic band + optional in_progress status */}
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant={bandInfo.variant}
              className="text-[11px] font-semibold"
            >
              {bandInfo.badgeLabel}
            </Badge>
            {statusInfo.isInProgress && (
              <Badge
                variant="info"
                className="bg-nexo-sidebar-accent text-nexo-sidebar border-transparent font-bold text-[11px]"
              >
                En progreso
              </Badge>
            )}
            {shortExpiry && (
              <span className="text-[11px] text-white/80 ml-auto">
                Disponible hasta {shortExpiry}
              </span>
            )}
          </div>

          {/* 2. Title */}
          <h3 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white leading-snug">
            {contentTitle}
          </h3>

          {/* 3. Compact dot-separated meta line */}
          <p className="text-xs text-white/90 font-medium">
            {metaSegments.join(" · ")}
          </p>

          {/* 4. Short empathetic sentence + single primary CTA */}
          <p className="text-xs sm:text-sm text-white/90 leading-relaxed">
            {reasonInfo.shortDescription}
          </p>

          <div className="pt-1 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              size="lg"
              disabled={isStarting || disabled}
              onClick={() => onStart(recommendation.id)}
              className="bg-nexo-sidebar-accent hover:opacity-90 text-nexo-sidebar font-bold rounded-xl gap-2 min-h-[44px] shadow-sm"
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
              <Button asChild
                variant="ghost"
                className="rounded-xl text-white/90 hover:bg-white/10 hover:text-white min-h-[44px] text-xs"
              >
                <Link href={`/recommendations/${recommendation.id}`}>
                  Ver detalles
                </Link>
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <Card
      className={cn(
        "rounded-2xl border p-5 shadow-2xs flex flex-col justify-between gap-4",
        statusInfo.isActive
          ? "nexo-interactive-card border-slate-200/90 bg-white hover:border-teal-300 hover:shadow-xs"
          : "border-slate-200/70 bg-slate-50/70 transition-colors duration-150"
      )}
    >
      <div className="space-y-2.5">
        {/* 1. Empathetic badge + status */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant={bandInfo.variant}
              className="text-[11px] font-semibold"
            >
              {bandInfo.badgeLabel}
            </Badge>
            {(statusInfo.isInProgress || !statusInfo.isActive) && (
              <Badge
                variant={statusInfo.variant}
                className="text-[11px] font-semibold"
              >
                {statusInfo.label}
              </Badge>
            )}
          </div>

          {completedDate ? (
            <span className="text-[11px] text-slate-600">{completedDate}</span>
          ) : shortExpiry ? (
            <span className="text-[11px] text-slate-600">
              Disponible hasta {shortExpiry}
            </span>
          ) : null}
        </div>

        {/* 2. Title */}
        <h3 className="text-base sm:text-lg font-bold text-slate-900 leading-snug">
          {contentTitle}
        </h3>

        {/* 3. Compact meta line */}
        <p className="text-xs font-medium text-teal-800/90">
          {metaSegments.join(" · ")}
        </p>

        {/* 4. Short empathetic copy (<= 12 words) */}
        <p className="text-xs text-slate-600 leading-relaxed">
          {reasonInfo.shortDescription}
        </p>
      </div>

      <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
        <details className="group text-[11px] text-slate-500">
          <summary className="cursor-pointer list-none inline-flex items-center gap-1 hover:text-slate-800 py-1 select-none">
            <Info className="w-3.5 h-3.5 text-slate-600" />
            <span>Detalles</span>
          </summary>
          <div className="mt-2 space-y-1 text-[11px] text-slate-500">
            <p>{methodLabel}</p>
            {scheduledDate && <p>Programado: {scheduledDate}</p>}
            {expiresDate && !completedDate && <p>Vigente hasta: {expiresDate}</p>}
            {showDetailLink && (
              <Link
                href={`/recommendations/${recommendation.id}`}
                className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:text-teal-900 pt-0.5"
              >
                Abrir ficha completa →
              </Link>
            )}
          </div>
        </details>

        {statusInfo.isActive && (
          <Button
            type="button"
            size="sm"
            variant={primaryCta ? "default" : "outline"}
            disabled={isStarting || disabled}
            onClick={() => onStart(recommendation.id)}
            className={cn(
            "rounded-xl text-xs font-semibold gap-1.5 min-h-[40px] px-4 shrink-0",
            primaryCta
            ? "bg-nexo-primary hover:bg-nexo-primary-hover text-white"
            : "border-teal-300 text-teal-900 hover:bg-teal-50 bg-white"
            )}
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
