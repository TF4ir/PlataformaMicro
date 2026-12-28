"use client";

import React, { useId, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AccessibleModal } from "@/components/ui/modal";

interface RejectReasonDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
  questionStem: string;
}

const PRESET_REASONS = [
  "Fuera de alcance curricular para 5.° de secundaria",
  "Enunciado o alternativas ambiguas",
  "Error conceptual o alucinación del modelo",
  "Alternativas redundantes o no plausibles",
  "Nivel de dificultad inadecuado",
];

export function RejectReasonDialog({
  isOpen,
  onClose,
  onConfirm,
  questionStem,
}: RejectReasonDialogProps) {
  const uid = useId();
  const [reason, setReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (err) {
      console.error("Error al descartar:", err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      labelledBy={`${uid}-dialog-title`}
      closeDisabled={isSubmitting}
      backdropClassName="bg-slate-900/50"
      panelClassName="rounded-3xl max-w-lg w-full max-h-[92vh] overflow-y-auto overscroll-contain p-6 space-y-4"
    >
      <div className="flex items-center justify-between pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2.5 text-rose-600">
          <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          <h3 id={`${uid}-dialog-title`} className="font-bold text-slate-900 text-base">
            Descartar borrador de pregunta
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={isSubmitting}
          aria-label="Cerrar diálogo de descarte"
          className="text-slate-600 hover:text-slate-800 rounded-lg p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      <p className="text-xs text-slate-600 line-clamp-2 italic bg-slate-50 p-2.5 rounded-lg border border-slate-100">
        &quot;{questionStem}&quot;
      </p>

      <div className="space-y-2">
        <p className="text-xs font-semibold text-slate-700">
          Motivos frecuentes (haz clic para autocompletar):
        </p>
        <div className="flex flex-wrap gap-1.5">
          {PRESET_REASONS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setReason(p)}
              className="text-[11px] px-2.5 py-1 rounded-full bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-700 border border-slate-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-slate-700" htmlFor={`${uid}-reason`}>
            Motivo o justificación pedagógica (opcional pero recomendado):
          </label>
          <textarea
            id={`${uid}-reason`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            placeholder="Explica por qué este reactivo debe ser descartado..."
            className="w-full text-xs p-3 border border-slate-200 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40 focus:border-rose-500 resize-none"
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            disabled={isSubmitting}
            className="rounded-xl"
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={isSubmitting}
            className="bg-rose-600 hover:bg-rose-700 text-white font-semibold rounded-xl"
          >
            {isSubmitting ? "Descartando..." : "Confirmar descarte"}
          </Button>
        </div>
      </form>
    </AccessibleModal>
  );
}
