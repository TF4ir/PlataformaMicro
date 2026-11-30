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
    <Card className="rounded-2xl border-slate-200/80 bg-white p-5 shadow-xs space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <RefreshCw className="h-4 w-4 text-teal-700" aria-hidden="true" />
          {title}
        </h2>
        <Badge variant="outline" className="text-[11px] w-fit">
          {overview.total} recomendaciones registradas
        </Badge>
      </div>

      {/* Compact single-row status strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="rounded-xl border border-amber-200/80 bg-amber-50/50 px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold text-amber-900">Pendientes</p>
            <p className="text-xl font-extrabold text-amber-950">{overview.pending}</p>
            <p className="text-[10px] text-amber-800/80">{overview.delivered} entregada(s)</p>
          </div>
          <Clock className="h-4 w-4 text-amber-600 flex-shrink-0" aria-hidden="true" />
        </div>

        <div className="rounded-xl border border-sky-200/80 bg-sky-50/50 px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold text-sky-900">En progreso</p>
            <p className="text-xl font-extrabold text-sky-950">{overview.inProgress}</p>
            <p className="text-[10px] text-sky-800/80">Iniciados</p>
          </div>
          <Sparkles className="h-4 w-4 text-sky-600 flex-shrink-0" aria-hidden="true" />
        </div>

        <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold text-emerald-900">Completados</p>
            <p className="text-xl font-extrabold text-emerald-950">{overview.completed}</p>
            <p className="text-[10px] text-emerald-800/80">Cerrados</p>
          </div>
          <CheckCircle2 className="h-4 w-4 text-emerald-600 flex-shrink-0" aria-hidden="true" />
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold text-slate-700">Expirados</p>
            <p className="text-xl font-extrabold text-slate-900">{overview.expired}</p>
            <p className="text-[10px] text-slate-500">Ventana 7 días</p>
          </div>
          <XCircle className="h-4 w-4 text-slate-500 flex-shrink-0" aria-hidden="true" />
        </div>
      </div>

      {/* Gaps alert only when gaps exist; otherwise compact 1-line confirmation */}
      {overview.noContentAvailableKcs.length === 0 ? (
        <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/40 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-emerald-900">
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 flex-shrink-0" aria-hidden="true" />
            Todos los temas activos cuentan con microcontenido publicado.
          </span>
          <Badge variant="success" className="text-[10px]">
            0 brechas
          </Badge>
        </div>
      ) : (
        <div className="rounded-xl border border-amber-300 bg-amber-50/60 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
              <AlertCircle className="h-4 w-4 text-amber-600 flex-shrink-0" aria-hidden="true" />
              Temas sin microcontenido publicado ({overview.noContentAvailableKcs.length})
            </h3>
            <span className="text-[11px] text-amber-900">
              Publica microcontenido para habilitar repasos automáticos
            </span>
          </div>

          <div className="divide-y divide-amber-200/70 bg-white/90 rounded-lg border border-amber-200/70 px-3">
            {overview.noContentAvailableKcs.map((gap) => (
              <div
                key={gap.knowledge_component_id}
                className="py-2 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 truncate">
                    {gap.knowledge_component_name}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {gap.course_name}
                    {gap.unit_title ? ` · ${gap.unit_title}` : ""} ·{" "}
                    {gap.affected_students_count ?? 0} alumno(s)
                  </p>
                </div>
                <Button asChild
                  variant="outline"
                  size="sm"
                  className="h-8 text-[11px] gap-1.5 border-amber-300 bg-white hover:bg-amber-50 flex-shrink-0"
                >
                  <Link
                    href={`/teacher/microcontents?kcId=${encodeURIComponent(
                    gap.knowledge_component_id
                    )}`}
                  >
                    <BookOpen className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                    Publicar
                  </Link>
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Top Recommended KCs */}
      <div className="rounded-xl border border-slate-200/80 p-4 space-y-2.5">
        <h3 className="text-xs font-bold text-slate-900">
          Temas con mayor frecuencia de recomendación
        </h3>

        {overview.topRecommendedKcs.length === 0 ? (
          <p className="text-xs text-slate-500 py-3 text-center">
            Aún no hay recomendaciones adaptativas registradas.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {overview.topRecommendedKcs.map((kc) => (
              <div
                key={kc.knowledge_component_id}
                className="py-2 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 truncate">
                    {kc.knowledge_component_name}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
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
    </Card>
  );
}
