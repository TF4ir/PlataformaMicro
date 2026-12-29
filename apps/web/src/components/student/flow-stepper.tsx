"use client";

import React from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  buildStudentFlowSteps,
  type StudentFlowStepId,
} from "@/lib/student-flow";

interface StudentFlowStepperProps {
  currentStep: StudentFlowStepId;
  requiresQuiz: boolean;
  tone?: "light" | "subtle";
  className?: string;
}

/**
 * Compact horizontal step indicator making the 2- or 3-step adaptive study
 * flow immediately scannable across /learn/[id], /quiz/[id], and /quiz/[id]/results.
 */
export function StudentFlowStepper({
  currentStep,
  requiresQuiz,
  tone = "light",
  className,
}: StudentFlowStepperProps) {
  const steps = buildStudentFlowSteps({ currentStep, requiresQuiz });

  return (
    <nav
      aria-label="Pasos de tu sesión"
      className={cn(
        "flex items-center justify-center flex-wrap gap-1.5 sm:gap-2",
        className
      )}
    >
      <ol className="flex items-center flex-wrap gap-1.5 sm:gap-2 text-xs">
        {steps.map((step, index) => {
          const isCompleted = step.state === "completed";
          const isCurrent = step.state === "current";

          return (
            <React.Fragment key={step.id}>
              {index > 0 && (
                <li aria-hidden="true" className="text-slate-300 select-none px-0.5">
                  →
                </li>
              )}
              <li
                aria-current={isCurrent ? "step" : undefined}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium transition-colors",
                  isCurrent
                    ? "bg-nexo-primary text-white font-semibold shadow-2xs"
                    : isCompleted
                    ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                    : tone === "subtle"
                    ? "text-slate-600 bg-slate-100/80"
                    : "text-slate-600 bg-slate-100"
                )}
              >
                <span
                  className={cn(
                    "inline-flex items-center justify-center h-4 w-4 rounded-full text-[10px] font-bold flex-shrink-0",
                    isCurrent
                      ? "bg-black/25 text-white"
                      : isCompleted
                      ? "bg-emerald-700 text-white"
                      : "bg-slate-200 text-slate-600"
                  )}
                >
                  {isCompleted ? (
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  ) : (
                    step.number
                  )}
                </span>
                <span>
                  {step.number}. {step.label}
                </span>
              </li>
            </React.Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
