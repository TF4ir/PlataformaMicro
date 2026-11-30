"use client";

import React from "react";
import { CheckCircle2, Clock, Ban, Layers } from "lucide-react";
import { Card } from "@/components/ui/card";

interface MetricsCardsProps {
  canonicalCount: number;
  pendingDraftsCount: number;
  activeJobsCount: number;
  rejectedCount: number;
}

export function MetricsCards({
  canonicalCount,
  pendingDraftsCount,
  activeJobsCount,
  rejectedCount,
}: MetricsCardsProps) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Card className="p-3.5 sm:p-4 rounded-2xl border-slate-200/80 bg-white shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-500">
            Banco aprobado
          </span>
          <CheckCircle2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />
        </div>
        <p className="mt-1.5 text-2xl font-extrabold text-slate-900 tracking-tight">
          {canonicalCount}
        </p>
      </Card>

      <Card className="p-3.5 sm:p-4 rounded-2xl border-amber-200/80 bg-amber-50/30 shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-amber-800">
            Por revisar
          </span>
          <Clock className="w-4 h-4 text-amber-700" aria-hidden="true" />
        </div>
        <p className="mt-1.5 text-2xl font-extrabold text-amber-900 tracking-tight">
          {pendingDraftsCount}
        </p>
      </Card>

      <Card className="p-3.5 sm:p-4 rounded-2xl border-teal-200/80 bg-teal-50/30 shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-teal-800">
            En proceso
          </span>
          <Layers className="w-4 h-4 text-teal-700" aria-hidden="true" />
        </div>
        <p className="mt-1.5 text-2xl font-extrabold text-teal-900 tracking-tight">
          {activeJobsCount}
        </p>
      </Card>

      <Card className="p-3.5 sm:p-4 rounded-2xl border-slate-200/80 bg-white shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-500">
            Descartadas
          </span>
          <Ban className="w-4 h-4 text-rose-600" aria-hidden="true" />
        </div>
        <p className="mt-1.5 text-2xl font-extrabold text-slate-900 tracking-tight">
          {rejectedCount}
        </p>
      </Card>
    </div>
  );
}
