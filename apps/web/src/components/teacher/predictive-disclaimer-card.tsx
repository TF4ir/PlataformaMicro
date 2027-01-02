"use client";

import React from "react";
import { Brain, ChevronDown, Info, Lock } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { TeacherPredictiveSummary } from "@/lib/api/contracts";
import {
  formatPredictiveProbability,
  mapTeacherPredictiveDisclaimer,
} from "@/lib/teacher-analytics";

interface PredictiveSummaryPanelProps {
  predictive?: TeacherPredictiveSummary | null;
  title?: string;
}

export function PredictiveSummaryPanel({
  predictive,
  title = "Estimación de consolidación (modelo predictivo)",
}: PredictiveSummaryPanelProps) {
  const dist = predictive?.retention_band_distribution;
  const studentsWithEstimates = predictive?.students_with_estimates ?? 0;
  const kcsWithEstimates = predictive?.kcs_with_estimates ?? 0;
  const avgMastery = formatPredictiveProbability(predictive?.average_p_mastery);
  const avgRetention = formatPredictiveProbability(
    predictive?.average_estimated_retention
  );
  const modelVersion = predictive?.latest_model_version || null;
  const lastEstimatedAt = predictive?.last_estimated_at
    ? new Intl.DateTimeFormat("es-PE", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(predictive.last_estimated_at))
    : null;
  const disclaimerText = mapTeacherPredictiveDisclaimer(
    predictive?.disclaimer_code
  );

  return (
    <Card className="rounded-xl nexo-estimated-card border-dashed border-indigo-300/90 p-5 shadow-none space-y-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="h-8 w-8 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center flex-shrink-0">
            <Brain className="h-4 w-4" aria-hidden="true" />
          </div>
          <h2 className="text-base font-bold text-slate-900">{title}</h2>
          <Badge variant="outline" className="text-[10px] gap-1 bg-indigo-100/80 border-indigo-300 text-indigo-900 font-semibold">
            Estimado
          </Badge>
          <Badge variant="outline" className="text-[10px] gap-1 bg-white border-indigo-200 text-indigo-800">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Solo lectura
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
          {modelVersion ? (
            <Badge variant="secondary" className="text-[10px] font-mono">
              Modelo: {modelVersion}
            </Badge>
          ) : (
            <Badge variant="secondary" className="text-[10px]">
              Sin modelo activo
            </Badge>
          )}
          {lastEstimatedAt && (
            <span className="text-[11px] text-slate-500">
              Actualizado: {lastEstimatedAt}
            </span>
          )}
        </div>
      </div>

      {/* Read-only predictive metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="rounded-lg bg-white border border-indigo-100 px-4 py-3 space-y-0.5">
          <p className="text-[11px] font-semibold text-slate-500">
            Dominio estimado promedio
          </p>
          <p className="text-2xl font-extrabold text-indigo-950 tabular-nums">{avgMastery}</p>
          <p className="text-[11px] text-slate-500 tabular-nums">
            {studentsWithEstimates} alumno(s) · {kcsWithEstimates} tema(s)
          </p>
        </div>

        <div className="rounded-lg bg-white border border-indigo-100 px-4 py-3 space-y-0.5">
          <p className="text-[11px] font-semibold text-slate-500">
            Retención proyectada promedio
          </p>
          <p className="text-2xl font-extrabold text-indigo-950 tabular-nums">{avgRetention}</p>
          <p className="text-[11px] text-slate-500">
            Estimación probabilística
          </p>
        </div>

        <div className="rounded-xl bg-white border border-indigo-100 px-4 py-3 space-y-1.5">
          <p className="text-[11px] font-semibold text-slate-500">
            Bandas de consolidación estimada
          </p>
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <span className="flex items-center justify-between rounded-lg bg-emerald-50 px-2 py-1 text-emerald-900">
              <span>Consolidado</span>
              <strong>{dist?.consolidated ?? 0}</strong>
            </span>
            <span className="flex items-center justify-between rounded-lg bg-sky-50 px-2 py-1 text-sky-900">
              <span>Momento ideal</span>
              <strong>{dist?.ideal_review ?? 0}</strong>
            </span>
            <span className="flex items-center justify-between rounded-lg bg-amber-50 px-2 py-1 text-amber-900">
              <span>Refuerzo sug.</span>
              <strong>{dist?.suggested_reinforcement ?? 0}</strong>
            </span>
            <span className="flex items-center justify-between rounded-lg bg-slate-100 px-2 py-1 text-slate-700">
              <span>En exploración</span>
              <strong>{dist?.exploring ?? 0}</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Collapsible non-directive methodology note */}
      <details className="rounded-xl border border-indigo-200/70 bg-indigo-50/50 px-3.5 py-2 text-xs text-indigo-950">
        <summary className="cursor-pointer list-none flex items-center justify-between gap-2 font-medium text-[11px] text-indigo-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded-md">
          <span className="inline-flex items-center gap-1.5">
            <Info className="h-3.5 w-3.5 text-indigo-700 flex-shrink-0" aria-hidden="true" />
            ¿Cómo interpretar estas estimaciones?
          </span>
          <ChevronDown className="h-3.5 w-3.5 text-indigo-700" aria-hidden="true" />
        </summary>
        <p className="mt-2 pt-2 border-t border-indigo-200/60 text-[11px] leading-relaxed text-indigo-950">
          {disclaimerText}
        </p>
      </details>
    </Card>
  );
}
