"use client";

import React from "react";
import { CheckCircle2, Clock, Ban, Layers } from "lucide-react";
import { cn } from "@/lib/utils";

export type QuestionMetricFilter = "bank" | "pending" | "jobs" | "rejected";

interface MetricsCardsProps {
  canonicalCount: number;
  pendingDraftsCount: number;
  activeJobsCount: number;
  rejectedCount: number;
  activeMetric?: QuestionMetricFilter | null;
  onSelectMetric?: (metric: QuestionMetricFilter) => void;
}

export function MetricsCards({
  canonicalCount,
  pendingDraftsCount,
  activeJobsCount,
  rejectedCount,
  activeMetric = null,
  onSelectMetric,
}: MetricsCardsProps) {
  const items: Array<{
    id: QuestionMetricFilter;
    label: string;
    value: number;
    icon: React.ComponentType<{ className?: string }>;
    baseClass: string;
    activeClass: string;
    labelClass: string;
    valueClass: string;
    iconClass: string;
  }> = [
    {
      id: "bank",
      label: "Banco aprobado",
      value: canonicalCount,
      icon: CheckCircle2,
      baseClass: "border-slate-200/80 bg-white hover:border-emerald-300",
      activeClass:
        "border-emerald-600 ring-2 ring-emerald-600/20 bg-emerald-50/40",
      labelClass: "text-slate-600",
      valueClass: "text-slate-900",
      iconClass: "text-emerald-700",
    },
    {
      id: "pending",
      label: "Por revisar",
      value: pendingDraftsCount,
      icon: Clock,
      baseClass: "border-amber-200/80 bg-amber-50/30 hover:border-amber-400",
      activeClass:
        "border-nexo-primary ring-2 ring-nexo-primary/20 bg-teal-50/40",
      labelClass: "text-amber-900",
      valueClass: "text-amber-950",
      iconClass: "text-amber-700",
    },
    {
      id: "jobs",
      label: "En proceso",
      value: activeJobsCount,
      icon: Layers,
      baseClass: "border-teal-200/80 bg-teal-50/25 hover:border-teal-400",
      activeClass:
        "border-nexo-primary ring-2 ring-nexo-primary/20 bg-teal-50/60",
      labelClass: "text-teal-900",
      valueClass: "text-teal-950",
      iconClass: "text-teal-700",
    },
    {
      id: "rejected",
      label: "Descartadas",
      value: rejectedCount,
      icon: Ban,
      baseClass: "border-slate-200/80 bg-white hover:border-rose-300",
      activeClass:
        "border-rose-500 ring-2 ring-rose-500/20 bg-rose-50/40",
      labelClass: "text-slate-600",
      valueClass: "text-slate-900",
      iconClass: "text-rose-600",
    },
  ];

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = activeMetric === item.id;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={isActive}
            onClick={() => onSelectMetric?.(item.id)}
            className={cn(
              "w-full text-left p-3.5 sm:p-4 rounded-2xl border shadow-2xs nexo-interactive-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary min-h-[76px]",
              isActive ? item.activeClass : item.baseClass
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className={cn("text-xs font-semibold truncate", item.labelClass)}>
                {item.label}
              </span>
              <Icon className={cn("w-4 h-4 flex-shrink-0", item.iconClass)} aria-hidden="true" />
            </div>
            <p
              className={cn(
                "mt-1.5 text-2xl font-extrabold tracking-tight tabular-nums leading-none",
                item.valueClass
              )}
            >
              {item.value}
            </p>
          </button>
        );
      })}
    </div>
  );
}
