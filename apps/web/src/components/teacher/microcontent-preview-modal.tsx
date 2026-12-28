"use client";

import React, { useId, useMemo, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { AccessibleModal } from "@/components/ui/modal";
import { SafeVideoEmbed } from "@/components/microcontent/safe-video-embed";
import { normalizeMicrocontentSections } from "@/lib/student-flow";
import type { VideoEmbedMetadata } from "@/lib/api/contracts";
import { cn } from "@/lib/utils";

interface MicrocontentPreviewModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  courseName?: string | null;
  kcName?: string | null;
  estimatedDurationSeconds: number;
  contentBody: Record<string, unknown>;
  videoEmbed?: VideoEmbedMetadata | null;
  isPublished?: boolean;
}

export function MicrocontentPreviewModal({
  open,
  onClose,
  title,
  courseName,
  kcName,
  estimatedDurationSeconds,
  contentBody,
  videoEmbed,
  isPublished,
}: MicrocontentPreviewModalProps) {
  const uid = useId();
  const [activeStep, setActiveStep] = useState(1);

  const sections = useMemo(
    () =>
      normalizeMicrocontentSections(
        contentBody,
        title,
        estimatedDurationSeconds
      ),
    [contentBody, title, estimatedDurationSeconds]
  );

  const safeStep = Math.min(Math.max(1, activeStep), sections.length);
  const currentSection = sections[safeStep - 1] ?? sections[0];
  const durationMin = Math.max(1, Math.ceil(estimatedDurationSeconds / 60));

  return (
    <AccessibleModal
      isOpen={open}
      onClose={onClose}
      labelledBy={`${uid}-preview-title`}
      backdropClassName="bg-slate-950/70"
      panelClassName="rounded-3xl w-full max-w-5xl max-h-[92vh] overflow-hidden flex flex-col"
    >
        {/* Preview Top Chrome */}
        <div className="px-6 py-4 bg-nexo-sidebar text-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <h2 id={`${uid}-preview-title`} className="sr-only">
              Vista previa de microcontenido: {title || "Microlección sin título"}
            </h2>
            <Badge className="bg-nexo-sidebar-accent text-nexo-sidebar text-[10px] font-bold">
              <Eye className="w-3 h-3 mr-1" aria-hidden="true" />
              Vista previa estudiante (/learn/[id])
            </Badge>
            <Badge
              variant={isPublished ? "success" : "secondary"}
              className="text-[10px]"
            >
              {isPublished ? "Publicado" : "Borrador"}
            </Badge>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-200 hover:text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            aria-label="Cerrar vista previa"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Simulated Reader Layout */}
        <div className="flex-1 overflow-y-auto overscroll-contain grid grid-cols-1 md:grid-cols-[260px_1fr]">
          {/* Left Step Sidebar */}
          <aside className="bg-[#f8fafc] border-b md:border-b-0 md:border-r border-slate-200/80 p-5 space-y-5">
            <div className="space-y-1.5">
              <h3 className="text-sm font-bold text-slate-900 leading-snug">
                {title || "Microlección sin título"}
              </h3>
              <p className="text-[11px] font-medium text-teal-700">
                {courseName ? `${courseName} · ${kcName || "KC"}` : kcName || "KC"}
              </p>
              <p className="text-[11px] text-slate-500 inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-teal-700" />
                Duración estimada: {durationMin} min
              </p>
            </div>

            <nav className="space-y-2" aria-label="Pasos de vista previa">
              {sections.map((step) => {
                const isPast = step.id < safeStep;
                const isCurrent = step.id === safeStep;
                return (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => setActiveStep(step.id)}
                    className={cn(
                      "w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold transition-all text-left",
                      isCurrent
                        ? "bg-white text-slate-900 shadow-xs border border-slate-200/80"
                        : "text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                    )}
                  >
                    <span
                      className={cn(
                        "h-6 w-6 rounded-full flex items-center justify-center text-[11px] font-bold flex-shrink-0",
                        isPast
                          ? "bg-emerald-100 text-emerald-700"
                          : isCurrent
                          ? "bg-nexo-primary text-white"
                          : "bg-slate-200 text-slate-600"
                      )}
                    >
                      {isPast ? <Check className="w-3.5 h-3.5" /> : step.id}
                    </span>
                    <span className="truncate">{step.navTitle}</span>
                  </button>
                );
              })}
            </nav>
          </aside>

          {/* Main Reader Pane */}
          <div className="p-6 sm:p-8 space-y-6">
            <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <span className="text-xs font-semibold text-slate-600">
                {safeStep} de {sections.length} · {currentSection.navTitle}
              </span>
              <div className="flex-1 max-w-xs">
                <Progress
                  value={(safeStep / sections.length) * 100}
                  className="h-2"
                  indicatorClassName="bg-nexo-primary"
                />
              </div>
            </div>

            {safeStep === 1 && (
              <SafeVideoEmbed
                videoEmbed={videoEmbed}
                contentBody={contentBody}
                title={title}
              />
            )}

            <div className="space-y-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-teal-700">
                {currentSection.tag || "Concepto clave"}
              </p>
              <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
                {currentSection.heading || title}
              </h2>
              {currentSection.lead && (
                <p className="text-sm text-slate-600 leading-relaxed">
                  {currentSection.lead}
                </p>
              )}
            </div>

            {currentSection.formula && (
              <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 text-center overflow-x-auto">
                <code className="text-sm font-bold text-slate-800 font-mono">
                  {currentSection.formula}
                </code>
              </div>
            )}

            {currentSection.body && (
              <div className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                {currentSection.body}
              </div>
            )}

            {currentSection.analogy && (
              <div className="rounded-2xl bg-brand-50 border-l-4 border-l-nexo-primary border border-brand-200 p-4 flex items-start gap-3">
                <Sparkles className="w-5 h-5 text-nexo-primary flex-shrink-0 mt-0.5" />
                <div className="space-y-1">
                  {currentSection.analogy.title && (
                    <h4 className="text-xs font-bold text-brand-900">
                      {currentSection.analogy.title}
                    </h4>
                  )}
                  {(currentSection.analogy.text || currentSection.analogy.body) && (
                    <p className="text-xs text-[#134e4a]/90">
                      {currentSection.analogy.text || currentSection.analogy.body}
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Preview Navigation Footer */}
            <div className="pt-4 border-t border-slate-100 flex items-center justify-between">
              <Button
                type="button"
                variant="outline"
                disabled={safeStep <= 1}
                onClick={() => setActiveStep((s) => Math.max(1, s - 1))}
                className="rounded-xl text-xs gap-1.5"
              >
                <ChevronLeft className="w-4 h-4" />
                Anterior
              </Button>
              {safeStep < sections.length ? (
                <Button
                  type="button"
                onClick={() =>
                    setActiveStep((s) => Math.min(sections.length, s + 1))
                  }
                  className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs gap-1.5"
                >
                  Siguiente sección
                  <ChevronRight className="w-4 h-4" />
                </Button>
              ) : (
                <Button
                  type="button"
                  onClick={onClose}
                  className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs"
                >
                  Cerrar vista previa
                </Button>
              )}
            </div>
          </div>
        </div>
    </AccessibleModal>
  );
}
