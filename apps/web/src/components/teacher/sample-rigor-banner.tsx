"use client";

import React from "react";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  formatCompactSamplePill,
  type SampleMetadataInput,
} from "@/lib/teacher-analytics";

interface SampleRigorBannerProps {
  sample?: SampleMetadataInput | null;
  contextLabel?: string;
  compact?: boolean;
}

export function SampleRigorBanner({
  sample,
  contextLabel = "Muestra observada",
  compact = false,
}: SampleRigorBannerProps) {
  const summary = formatCompactSamplePill(sample);

  return (
    <div
      className={
        summary.lowSampleWarning
          ? "inline-flex flex-wrap items-center gap-2 rounded-xl border border-amber-200/90 bg-amber-50/75 px-3 py-1.5 text-xs text-amber-950"
          : "inline-flex flex-wrap items-center gap-2 rounded-xl border border-teal-200/80 bg-teal-50/60 px-3 py-1.5 text-xs text-slate-800"
      }
      role="status"
    >
      {summary.lowSampleWarning ? (
        <AlertTriangle className="h-3.5 w-3.5 text-amber-600 flex-shrink-0" aria-hidden="true" />
      ) : (
        <CheckCircle2 className="h-3.5 w-3.5 text-teal-700 flex-shrink-0" aria-hidden="true" />
      )}

      {!compact && (
        <span className="font-semibold text-slate-800">{contextLabel}:</span>
      )}

      <span className="font-mono text-[11px] text-slate-700">
        {summary.compactLabel}
      </span>

      <Badge
        variant={summary.lowSampleWarning ? "warning" : "success"}
        className="text-[10px]"
      >
        {summary.statusBadgeLabel}
      </Badge>

      <details className="group relative inline-block">
        <summary className="list-none cursor-pointer inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-white/80 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary">
          <Info className="h-3 w-3" aria-hidden="true" />
          <span>Detalle</span>
        </summary>
        <div className="mt-2 rounded-xl border border-slate-200 bg-white p-3 text-[11px] leading-relaxed text-slate-700 shadow-sm sm:min-w-[280px] sm:max-w-md">
          <p className="font-semibold text-slate-900">{summary.warningTitle}</p>
          <p className="mt-1 text-slate-600">{summary.warningDetail}</p>
          <p className="mt-1 text-slate-500">Periodo: {summary.periodLabel}</p>
        </div>
      </details>
    </div>
  );
}

export function SampleRigorCompactBadge({
  sample,
}: {
  sample?: SampleMetadataInput | null;
}) {
  const summary = formatCompactSamplePill(sample);

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5 text-[10px]">
      <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-slate-700">
        n={summary.studentsCount} est. · m={summary.eventsCount} evts
      </span>
      {summary.lowSampleWarning && (
        <Badge variant="warning" className="text-[10px]">
          {summary.statusBadgeLabel}
        </Badge>
      )}
    </div>
  );
}
