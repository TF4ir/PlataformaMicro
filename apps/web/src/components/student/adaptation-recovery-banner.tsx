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
            ? `Plan actualizado con ${count} nueva(s) sugerencia(s).`
            : "Plan de aprendizaje actualizado."
        );
        await onRecovered(response);
      } else {
        setErrorMsg(
          "No pudimos actualizar tu plan ahora; tus respuestas siguen guardadas."
        );
      }
    } catch (err: unknown) {
      setErrorMsg(
        extractErrorMessage(
          err,
          "No pudimos actualizar tu plan ahora. Vuelve a intentarlo."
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
      className="rounded-2xl border border-teal-200/90 bg-teal-50/75 px-4 py-3 shadow-2xs"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-white border border-teal-200 text-nexo-primary flex items-center justify-center flex-shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 truncate">
              Tus respuestas ya se guardaron · Falta sincronizar tu plan de repaso.
            </p>
            {statusNote && (
              <p className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1 pt-0.5">
                <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" />
                <span>{statusNote}</span>
              </p>
            )}
            {errorMsg && (
              <p className="text-[11px] font-medium text-amber-800 flex items-center gap-1 pt-0.5">
                <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 text-amber-600" />
                <span>{errorMsg}</span>
              </p>
            )}
          </div>
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={handleRecover}
          disabled={recovering}
          className="border-nexo-primary bg-white text-nexo-primary hover:bg-teal-50 rounded-xl text-xs font-semibold gap-1.5 min-h-[40px] px-3.5 flex-shrink-0 w-full sm:w-auto"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${recovering ? "animate-spin" : ""}`}
          />
          {recovering ? "Actualizando..." : "Actualizar mi plan ahora"}
        </Button>
      </div>
    </section>
  );
}
