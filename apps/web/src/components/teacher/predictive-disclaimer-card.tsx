"use client";

import React from "react";
import { Brain, Info, Lock } from "lucide-react";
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
    <Card className="rounded-3xl border-indigo-200/80 bg-gradient-to-br from-indigo-50/50 via-white to-slate-50/70 p-6 shadow-xs space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="h-8 w-8 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center">
              <Brain className="h-4 w-4" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">{title}</h2>
            <Badge variant="outline" className="text-[10px] gap-1 bg-white border-indigo-200 text-indigo-800">
              <Lock className="h-3 w-3" />
              Solo lectura
            </Badge>
          </div>
          <p className="text-xs text-slate-600">
            Separado estrictamente de la precisión observada. No modificable manualmente.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
          {modelVersion ? (
            <Badge variant="secondary" className="text-[10px] font-mono">
              Modelo: {modelVersion}
            </Badge>
          ) : (
            <Badge variant="secondary" className="text-[10px]">
              Sin versión de modelo activa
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
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-2xl bg-white border border-indigo-100 p-4 space-y-1">
          <p className="text-[11px] font-semibold text-slate-500">
            Dominio estimado promedio
          </p>
          <p className="text-2xl font-extrabold text-indigo-950">{avgMastery}</p>
          <p className="text-[11px] text-slate-500">
            {studentsWithEstimates} alumno(s) · {kcsWithEstimates} KC(s)
          </p>
        </div>

        <div className="rounded-2xl bg-white border border-indigo-100 p-4 space-y-1">
          <p className="text-[11px] font-semibold text-slate-500">
            Retención proyectada promedio
          </p>
          <p className="text-2xl font-extrabold text-indigo-950">{avgRetention}</p>
          <p className="text-[11px] text-slate-500">
            Estimación de recuperación probabilística
          </p>
        </div>

        <div className="rounded-2xl bg-white border border-indigo-100 p-4 space-y-2">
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

      {/* Explicit non-directive disclaimer */}
      <div className="rounded-2xl bg-indigo-50/70 border border-indigo-200/70 px-4 py-3 flex items-start gap-2.5 text-xs text-indigo-950">
        <Info className="h-4 w-4 text-indigo-700 flex-shrink-0 mt-0.5" />
        <p className="text-[11px] leading-relaxed">{disclaimerText}</p>
      </div>
    </Card>
  );
}
