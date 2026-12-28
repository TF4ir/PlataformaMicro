"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, ChevronRight } from "lucide-react";
import {
  TEACHER_WORKFLOW_STEPS,
  buildTeacherFlowHref,
  type TeacherFlowStepId,
} from "@/lib/teacher-flow";
import { cn } from "@/lib/utils";

interface TeacherFlowStepperProps {
  activeStep: TeacherFlowStepId;
  courseId?: string | null;
  stepBadges?: Partial<Record<TeacherFlowStepId, string>>;
  className?: string;
}

export function TeacherFlowStepper({
  activeStep,
  courseId,
  stepBadges,
  className,
}: TeacherFlowStepperProps) {
  const activeIdx = Math.max(
    0,
    TEACHER_WORKFLOW_STEPS.findIndex((s) => s.id === activeStep)
  );
  const currentStep = TEACHER_WORKFLOW_STEPS[activeIdx];
  const nextStep =
    activeIdx + 1 < TEACHER_WORKFLOW_STEPS.length
      ? TEACHER_WORKFLOW_STEPS[activeIdx + 1]
      : null;
  const prevStep = activeIdx > 0 ? TEACHER_WORKFLOW_STEPS[activeIdx - 1] : null;

  return (
    <nav
      aria-label="Flujo de diseño de clase"
      className={cn("w-full", className)}
    >
      {/* Desktop horizontal 4-step pipeline */}
      <ol className="hidden md:flex items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white p-2 shadow-2xs">
        {TEACHER_WORKFLOW_STEPS.map((step, idx) => {
          const isActive = step.id === activeStep;
          const isCompleted = idx < activeIdx;
          const badge = stepBadges?.[step.id];
          const href = buildTeacherFlowHref(step.href, { courseId });

          return (
            <React.Fragment key={step.id}>
              <li className="flex-1 min-w-0">
                <Link
                  href={href}
                  aria-current={isActive ? "step" : undefined}
                  className={cn(
                    "flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs border transition-[background-color,border-color,color,transform] duration-150 ease-nexo-out active:scale-[0.98] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary min-h-[42px]",
                    isActive
                      ? "bg-teal-50/90 border-teal-200 text-nexo-primary font-bold shadow-2xs"
                      : isCompleted
                        ? "bg-slate-50/60 border-transparent text-slate-700 hover:bg-slate-100/80 font-medium"
                        : "bg-transparent border-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-medium"
                  )}
                >
                  <span
                    className={cn(
                      "inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-[11px] font-bold",
                      isActive
                        ? "bg-nexo-primary text-white"
                        : isCompleted
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-slate-100 text-slate-600"
                    )}
                  >
                    {isCompleted ? (
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      step.stepNumber
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <span className="block truncate leading-tight">
                      {step.label}
                    </span>
                    {badge && (
                      <span
                        className={cn(
                          "block truncate text-[10px] font-medium leading-tight mt-0.5 tabular-nums",
                          isActive ? "text-teal-800/90" : "text-slate-500"
                        )}
                      >
                        {badge}
                      </span>
                    )}
                  </div>
                </Link>
              </li>
              {idx < TEACHER_WORKFLOW_STEPS.length - 1 && (
                <ChevronRight
                  className="h-4 w-4 flex-shrink-0 text-slate-500/70"
                  aria-hidden="true"
                />
              )}
            </React.Fragment>
          );
        })}
      </ol>

      {/* Mobile compact single-row step bar */}
      <div className="flex md:hidden items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white px-3 py-2 shadow-2xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-nexo-primary text-white text-[11px] font-bold tabular-nums">
            {currentStep.stepNumber}
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-slate-500 leading-none">
              Paso {currentStep.stepNumber} de 4
            </p>
            <p className="text-xs font-bold text-slate-900 truncate mt-0.5">
              {currentStep.shortLabel}
            </p>
          </div>
        </div>

        {nextStep ? (
          <Link
            href={buildTeacherFlowHref(nextStep.href, { courseId })}
            className="inline-flex items-center gap-1 rounded-xl bg-teal-50 border border-teal-200 px-3 min-h-[40px] text-xs font-semibold text-nexo-primary hover:bg-teal-100 transition-colors active:scale-[0.97] touch-manipulation flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
          >
            <span>{nextStep.shortLabel}</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        ) : prevStep ? (
          <Link
            href={buildTeacherFlowHref(prevStep.href, { courseId })}
            className="inline-flex items-center gap-1 rounded-xl bg-slate-50 border border-slate-200 px-3 min-h-[40px] text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors active:scale-[0.97] touch-manipulation flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{prevStep.shortLabel}</span>
          </Link>
        ) : null}
      </div>
    </nav>
  );
}
