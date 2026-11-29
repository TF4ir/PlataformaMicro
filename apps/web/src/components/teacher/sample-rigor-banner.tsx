"use client";

import React from "react";
import { AlertTriangle, Calendar, CheckCircle2, Users, Activity } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  formatSampleMetadataSummary,
  type SampleMetadataInput,
} from "@/lib/teacher-analytics";

interface SampleRigorBannerProps {
  sample?: SampleMetadataInput | null;
  contextLabel?: string;
  compact?: boolean;
}

export function SampleRigorBanner({
  sample,
  contextLabel = "Cálculo observado",
  compact = false,
}: SampleRigorBannerProps) {
  const summary = formatSampleMetadataSummary(sample);

  return (
    <div
      className={
        summary.lowSampleWarning
          ? "rounded-2xl border border-amber-200/90 bg-amber-50/70 p-4 text-xs text-amber-950"
          : "rounded-2xl border border-teal-200/80 bg-teal-50/50 p-4 text-xs text-slate-800"
      }
      role="status"
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex items-start gap-2.5">
          {summary.lowSampleWarning ? (
            <AlertTriangle className="h-4 w-4 text-amber-600 flex-shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="h-4 w-4 text-teal-700 flex-shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold">{contextLabel}</span>
              <Badge
                variant={summary.lowSampleWarning ? "warning" : "success"}
                className="text-[10px]"
              >
                {summary.lowSampleWarning ? summary.warningTitle : "Muestra suficiente"}
              </Badge>
            </div>
            {!compact && summary.lowSampleWarning && (
              <p className="text-[11px] text-amber-900/90 leading-relaxed">
                {summary.warningDetail}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium">
          <span className="inline-flex items-center gap-1.5 rounded-xl bg-white/90 border border-slate-200/80 px-2.5 py-1 text-slate-700">
            <Users className="h-3.5 w-3.5 text-teal-700" />
            <span>
              <strong>{summary.studentsCount}</strong> estudiante(s)
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-xl bg-white/90 border border-slate-200/80 px-2.5 py-1 text-slate-700">
            <Activity className="h-3.5 w-3.5 text-teal-700" />
            <span>
              <strong>{summary.eventsCount}</strong> evento(s)
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-xl bg-white/90 border border-slate-200/80 px-2.5 py-1 text-slate-700">
            <Calendar className="h-3.5 w-3.5 text-slate-500" />
            <span>{summary.periodLabel}</span>
          </span>
        </div>
      </div>
    </div>
  );
}

export function SampleRigorCompactBadge({
  sample,
}: {
  sample?: SampleMetadataInput | null;
}) {
  const summary = formatSampleMetadataSummary(sample);

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5 text-[10px]">
      <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-slate-700">
        n={summary.studentsCount} est. · m={summary.eventsCount} evts
      </span>
      {summary.lowSampleWarning && (
        <Badge variant="warning" className="text-[10px]">
          Muestra pequeña
        </Badge>
      )}
    </div>
  );
}
