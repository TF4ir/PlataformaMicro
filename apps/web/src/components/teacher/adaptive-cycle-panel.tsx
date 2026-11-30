"use client";

import React from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock,
  RefreshCw,
  Sparkles,
  XCircle,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { AdaptiveCycleSummary } from "@/lib/api/contracts";
import { summarizeAdaptiveCycle } from "@/lib/teacher-analytics";

interface AdaptiveCyclePanelProps {
  cycle?: AdaptiveCycleSummary | null;
  title?: string;
}

export function AdaptiveCyclePanel({
  cycle,
  title = "Seguimiento del ciclo adaptativo",
}: AdaptiveCyclePanelProps) {
  const overview = summarizeAdaptiveCycle(cycle);

  return (
    <Card className="rounded-3xl border-slate-200/80 bg-white p-6 shadow-xs space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <RefreshCw className="h-4 w-4 text-teal-700" />
            {title}
          </h2>
          <p className="text-xs text-slate-500">
            Estado real de recomendaciones de repaso y disponibilidad de microcontenidos en tus secciones.
          </p>
        </div>
        <Badge variant="outline" className="text-xs w-fit">
          {overview.total} recomendaciones registradas
        </Badge>
      </div>

      {/* Status counters */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-amber-200/80 bg-amber-50/50 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-amber-900 font-semibold">
            <span>Pendientes</span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <p className="text-2xl font-extrabold text-amber-950">{overview.pending}</p>
          <p className="text-[11px] text-amber-800/80">
            Incluye {overview.delivered} entregada(s)
          </p>
        </div>

        <div className="rounded-2xl border border-sky-200/80 bg-sky-50/50 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-sky-900 font-semibold">
            <span>En progreso</span>
            <Sparkles className="h-4 w-4 text-sky-600" />
          </div>
          <p className="text-2xl font-extrabold text-sky-950">{overview.inProgress}</p>
          <p className="text-[11px] text-sky-800/80">Repasos iniciados</p>
        </div>

        <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/50 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-emerald-900 font-semibold">
            <span>Completados</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-extrabold text-emerald-950">{overview.completed}</p>
          <p className="text-[11px] text-emerald-800/80">Cerrados exitosamente</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-700 font-semibold">
            <span>Expirados</span>
            <XCircle className="h-4 w-4 text-slate-500" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900">{overview.expired}</p>
          <p className="text-[11px] text-slate-500">Ventana de 7 días vencida</p>
        </div>
      </div>

      {/* Two sub-columns: Top Recommended KCs + No-content Gaps */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-slate-200/80 p-4 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">
            Temas (KCs) con mayor frecuencia de recomendación
          </h3>

          {overview.topRecommendedKcs.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              Aún no se han generado recomendaciones adaptativas en estas secciones.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {overview.topRecommendedKcs.map((kc) => (
                <div
                  key={kc.knowledge_component_id}
                  className="py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 truncate">
                      {kc.knowledge_component_name}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {kc.course_name || "Curso asignado"} ·{" "}
                      {kc.sample_size_students ?? 0} alumno(s)
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <Badge variant="info" className="text-[10px]">
                      {kc.recommendations_count ?? 0} total
                    </Badge>
                    <span className="text-[11px] text-emerald-700 font-semibold">
                      {kc.completed_count ?? 0} compl.
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div
          className={
            overview.noContentAvailableKcs.length > 0
              ? "rounded-2xl border border-amber-300 bg-amber-50/50 p-4 space-y-3"
              : "rounded-2xl border border-emerald-200/70 bg-emerald-50/30 p-4 space-y-3"
          }
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <AlertCircle
                className={
                  overview.noContentAvailableKcs.length > 0
                    ? "h-4 w-4 text-amber-600"
                    : "h-4 w-4 text-emerald-600"
                }
              />
              Temas sin microcontenido publicado
            </h3>
            <Badge
              variant={overview.noContentAvailableKcs.length > 0 ? "warning" : "success"}
              className="text-[10px]"
            >
              {overview.noContentAvailableKcs.length} brecha(s)
            </Badge>
          </div>

          {overview.noContentAvailableKcs.length === 0 ? (
            <p className="text-xs text-emerald-900/90 leading-relaxed py-2">
              Todos los componentes activos de tus secciones cuentan con al menos un microcontenido publicado para el motor adaptativo.
            </p>
          ) : (
            <div className="space-y-3">
              <p className="text-[11px] text-amber-900 leading-relaxed">
                El motor adaptativo no puede emitir repasos en los siguientes KCs hasta que publiques un microcontenido asociado:
              </p>
              <div className="divide-y divide-amber-200/70 bg-white/80 rounded-xl border border-amber-200/70 px-3">
                {overview.noContentAvailableKcs.map((gap) => (
                  <div
                    key={gap.knowledge_component_id}
                    className="py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 truncate">
                        {gap.knowledge_component_name}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {gap.course_name}
                        {gap.unit_title ? ` · ${gap.unit_title}` : ""} ·{" "}
                        {gap.affected_students_count ?? 0} alumno(s)
                      </p>
                    </div>
                    <Link
                      href={`/teacher/microcontents?kcId=${encodeURIComponent(
                        gap.knowledge_component_id
                      )}`}
                    >
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 text-[11px] gap-1.5 border-amber-300 bg-white hover:bg-amber-50 flex-shrink-0"
                      >
                        <BookOpen className="h-3.5 w-3.5 text-amber-700" />
                        Publicar
                      </Button>
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
