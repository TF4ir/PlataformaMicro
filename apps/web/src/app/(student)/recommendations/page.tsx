"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Compass,
  Lock,
  RefreshCw,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ApiClientError } from "@/lib/api/client";
import { extractErrorMessage } from "@/lib/api/learning";
import {
  getStudentRecommendations,
  RecommendationItemResponse,
} from "@/lib/api/recommendations";
import { useStartRecommendation } from "@/hooks/use-start-recommendation";
import { RecommendationCard } from "@/components/student/recommendation-card";
import { mapRecommendationStatus } from "@/lib/pedagogical-empathy";
import { sortLearningPlan } from "@/lib/student-plan";

export default function StudentRecommendationsPage() {
  const [recommendations, setRecommendations] = useState<
    RecommendationItemResponse[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);

  const [includeCompleted, setIncludeCompleted] = useState(false);
  const [includeExpired, setIncludeExpired] = useState(false);

  const loadRecommendations = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setLoading(true);
        setError(null);
        setIsAuthError(false);

        const list = await getStudentRecommendations(includeCompleted, {
          includeExpired,
          signal,
        });
        setRecommendations(list);
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        const authErr =
          (err instanceof ApiClientError && err.status === 401) ||
          (err instanceof Error &&
            /401|no está autenticada|sesión expirada|unauthorized/i.test(
              err.message
            ));
        setIsAuthError(authErr);
        setError(
          extractErrorMessage(
            err,
            "No fue posible consultar tus repasos recomendados."
          )
        );
      } finally {
        setLoading(false);
      }
    },
    [includeCompleted, includeExpired]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadRecommendations(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadRecommendations]);

  const {
    startingRecommendationId,
    startError,
    conflictNotice,
    clearNotices,
    handleStartRecommendation,
  } = useStartRecommendation({
    onConflictRefresh: () => loadRecommendations(),
  });

  const activeItems = sortLearningPlan(
    recommendations.filter(
      (rec) => mapRecommendationStatus(rec.status).isActive
    )
  );
  const terminalItems = recommendations.filter((rec) =>
    mapRecommendationStatus(rec.status).isTerminal
  );

  const noticeMessage = conflictNotice || startError;

  return (
    <div className="space-y-6 pb-12 max-w-5xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Mis repasos sugeridos
          </h1>
          <p className="text-slate-500 text-sm">
            Retoma repasos activos o revisa sesiones completadas.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button asChild
            variant="outline"
            size="sm"
            className="rounded-xl text-xs min-h-[40px]"
          >
            <Link href="/dashboard">
              Volver a Mi plan
            </Link>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void loadRecommendations()}
            disabled={loading}
            className="rounded-xl text-xs text-slate-500 gap-1.5 min-h-[40px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Actualizar
          </Button>
        </div>
      </div>

      {/* Compact Filter Chips */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setIncludeCompleted(false);
              setIncludeExpired(false);
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors min-h-[38px] ${
              !includeCompleted && !includeExpired
                ? "bg-[#0A635F] text-white"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            Activos ({activeItems.length})
          </button>

          <button
            type="button"
            onClick={() => setIncludeCompleted((prev) => !prev)}
            aria-pressed={includeCompleted}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors border min-h-[38px] ${
              includeCompleted
                ? "bg-emerald-50 text-emerald-900 border-emerald-300"
                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
            }`}
          >
            {includeCompleted ? "✓ " : "+ "}Completadas
          </button>

          <button
            type="button"
            onClick={() => setIncludeExpired((prev) => !prev)}
            aria-pressed={includeExpired}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors border min-h-[38px] ${
              includeExpired
                ? "bg-slate-100 text-slate-900 border-slate-400"
                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
            }`}
          >
            {includeExpired ? "✓ " : "+ "}Expiradas
          </button>
        </div>

        <p className="text-xs text-slate-500">
          {recommendations.length}{" "}
          {recommendations.length === 1 ? "repaso" : "repasos"}
        </p>
      </div>

      {/* Conflict or start error notice */}
      {noticeMessage && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <span className="leading-relaxed">{noticeMessage}</span>
          </div>
          <button
            type="button"
            onClick={clearNotices}
            aria-label="Cerrar aviso"
            className="text-amber-700 hover:text-amber-950 font-bold px-2"
          >
            ×
          </button>
        </div>
      )}

      {/* Loading skeletons */}
      {loading && (
        <div
          className="grid grid-cols-1 md:grid-cols-2 gap-5 animate-pulse"
          aria-busy="true"
        >
          <div className="h-56 bg-slate-100 rounded-3xl" />
          <div className="h-56 bg-slate-100 rounded-3xl" />
          <div className="h-56 bg-slate-100 rounded-3xl" />
        </div>
      )}

      {/* Auth Error */}
      {!loading && error && isAuthError && (
        <Card className="p-8 rounded-3xl border border-amber-200 bg-amber-50/50 text-center space-y-3">
          <Lock className="w-10 h-10 text-amber-600 mx-auto" />
          <h2 className="text-base font-bold text-slate-900">
            Sesión requerida para ver tus repasos
          </h2>
          <p className="text-xs text-slate-600 max-w-md mx-auto">
            Tu sesión no está activa o ha expirado. Inicia sesión nuevamente para consultar tus recomendaciones personalizadas.
          </p>
          <div className="pt-2 flex flex-wrap justify-center gap-3">
            <Button asChild className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs min-h-[44px]">
              <Link href="/login?redirect=/recommendations">
                Iniciar sesión
              </Link>
            </Button>
          </div>
        </Card>
      )}

      {/* General Error */}
      {!loading && error && !isAuthError && (
        <Card className="p-8 rounded-3xl border border-amber-200 bg-amber-50/40 text-center space-y-3">
          <AlertCircle className="w-10 h-10 text-amber-600 mx-auto" />
          <h2 className="text-base font-bold text-slate-900">
            No pudimos cargar tu bandeja de repasos
          </h2>
          <p className="text-xs text-slate-600 max-w-md mx-auto">
            {error}. Espera unos segundos y vuelve a intentarlo.
          </p>
          <div className="pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void loadRecommendations()}
              className="rounded-xl text-xs gap-2 min-h-[44px]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reintentar
            </Button>
          </div>
        </Card>
      )}

      {/* Empty State */}
      {!loading && !error && recommendations.length === 0 && (
        <Card className="p-8 sm:p-12 text-center rounded-3xl border-dashed border-slate-200 space-y-4 bg-white">
          <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto" />
          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className="text-lg font-bold text-slate-900">
              No tienes repasos activos en este filtro
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
              {includeCompleted || includeExpired
                ? "Aún no hay recomendaciones registradas con los filtros seleccionados."
                : "Por ahora estás al día. Puedes revisar tu panel principal para ver si estás en periodo de consolidación o explorar tus cursos."}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <Button asChild className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs min-h-[44px]">
              <Link href="/dashboard">
                Ir a Mi plan
              </Link>
            </Button>
            <Button asChild
              variant="outline"
              className="rounded-xl text-xs gap-1.5 min-h-[44px]"
            >
              <Link href="/courses">
                <Compass className="w-4 h-4" />
                Explorar cursos (voluntario)
              </Link>
            </Button>
            <Button asChild
              variant="ghost"
              className="rounded-xl text-xs gap-1.5 min-h-[44px]"
            >
              <Link href="/progress">
                <BookOpen className="w-4 h-4" />
                Ver mi progreso
              </Link>
            </Button>
          </div>
        </Card>
      )}

      {/* Active Recommendations */}
      {!loading && !error && activeItems.length > 0 && (
        <section className="space-y-4" aria-labelledby="active-recs-heading">
          <div className="flex items-center justify-between">
            <h2
              id="active-recs-heading"
              className="text-lg font-bold text-slate-900"
            >
              Repasos disponibles y en progreso ({activeItems.length})
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activeItems.map((rec, index) => (
              <RecommendationCard
                key={rec.id}
                recommendation={rec}
                onStart={handleStartRecommendation}
                isStarting={startingRecommendationId === rec.id}
                disabled={Boolean(startingRecommendationId)}
                primaryCta={index === 0}
              />
            ))}
          </div>
        </section>
      )}

      {/* Terminal History Items (Completed / Expired / Dismissed) */}
      {!loading && !error && terminalItems.length > 0 && (
        <section
          className="space-y-4 pt-4 border-t border-slate-200"
          aria-labelledby="history-recs-heading"
        >
          <div>
            <h2
              id="history-recs-heading"
              className="text-lg font-bold text-slate-900"
            >
              Historial de repasos ({terminalItems.length})
            </h2>
            <p className="text-xs text-slate-500">
              Registros ya completados o vencidos (solo lectura)
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {terminalItems.map((rec) => (
              <RecommendationCard
                key={rec.id}
                recommendation={rec}
                onStart={handleStartRecommendation}
                isStarting={false}
                disabled
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
