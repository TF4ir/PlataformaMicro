"use client";

import React, { useState } from "react";
import { RefreshCw, CheckCircle2, AlertCircle, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  extractErrorMessage,
  learningApi,
  type RecoverAdaptationResponse,
} from "@/lib/api/learning";

interface AdaptationRecoveryBannerProps {
  attemptId: string;
  onRecovered: (response?: RecoverAdaptationResponse) => Promise<void> | void;
}

export function AdaptationRecoveryBanner({
  attemptId,
  onRecovered,
}: AdaptationRecoveryBannerProps) {
  const [recovering, setRecovering] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const handleRecover = async () => {
    if (recovering) return;
    setRecovering(true);
    setErrorMsg(null);
    setStatusNote(null);

    try {
      const response = await learningApi.recoverAttemptAdaptation(attemptId);
      const adaptationStatus = response.adaptation?.status;

      if (adaptationStatus === "completed" || response.already_completed) {
        const count = response.adaptation?.new_recommendations_count ?? 0;
        setStatusNote(
          count > 0
            ? `Tu plan ya está actualizado con ${count} nueva(s) sugerencia(s) de repaso.`
            : "Tu plan de aprendizaje ya quedó actualizado."
        );
        await onRecovered(response);
      } else {
        setErrorMsg(
          "No pudimos completar la actualización de tu plan en este intento, pero tus respuestas siguen guardadas. Puedes intentarlo nuevamente en unos segundos."
        );
      }
    } catch (err: unknown) {
      setErrorMsg(
        extractErrorMessage(
          err,
          "No pudimos actualizar tu plan en este momento. Tus respuestas siguen guardadas; vuelve a intentarlo."
        )
      );
    } finally {
      setRecovering(false);
    }
  };

  return (
    <section
      role="status"
      aria-live="polite"
      className="rounded-2xl border border-teal-200/90 bg-gradient-to-r from-teal-50/90 to-sky-50/60 p-4 sm:p-5 shadow-xs"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 rounded-xl bg-white border border-teal-200 text-[#0A635F] flex items-center justify-center flex-shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-slate-900">
              Tus respuestas ya se guardaron
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
              Registramos correctamente tu evaluación anterior y solo falta actualizar tu plan de repaso con ese progreso.
            </p>
            {statusNote && (
              <p className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5 pt-1">
                <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                <span>{statusNote}</span>
              </p>
            )}
            {errorMsg && (
              <p className="text-xs font-medium text-amber-800 flex items-center gap-1.5 pt-1">
                <AlertCircle className="w-4 h-4 flex-shrink-0 text-amber-600" />
                <span>{errorMsg}</span>
              </p>
            )}
          </div>
        </div>

        <Button
          type="button"
          onClick={handleRecover}
          disabled={recovering}
          className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs font-semibold gap-2 min-h-[44px] px-5 flex-shrink-0 w-full md:w-auto"
        >
          <RefreshCw
            className={`w-4 h-4 ${recovering ? "animate-spin" : ""}`}
          />
          {recovering ? "Actualizando plan..." : "Actualizar mi plan ahora"}
        </Button>
      </div>
    </section>
  );
}
