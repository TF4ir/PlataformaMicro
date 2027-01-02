"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Clock,
  Compass,
  Lock,
  RefreshCw,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { ApiClientError } from "@/lib/api/client";
import { extractErrorMessage } from "@/lib/api/learning";
import {
  getStudentRecommendations,
  RecommendationItemResponse,
} from "@/lib/api/recommendations";
import { useStartRecommendation } from "@/hooks/use-start-recommendation";
import { RecommendationCard } from "@/components/student/recommendation-card";
import {
  mapReasonCode,
  mapRecommendationStatus,
} from "@/lib/pedagogical-empathy";
import {
  formatDurationMinutes,
  formatStudentDateTime,
} from "@/lib/student-plan";
import {
  resolveContentTitle,
  resolveKnowledgeComponentName,
} from "@/lib/data-provenance";
import { partitionStudentRecommendations } from "@/lib/student-flow";

type RecommendationFilter = "pending" | "completed" | "expired";

function CompactRecommendationHistoryRow({
  recommendation,
}: {
  recommendation: RecommendationItemResponse;
}) {
  const [expanded, setExpanded] = useState(false);
  const statusInfo = mapRecommendationStatus(recommendation.status);
  const reasonInfo = mapReasonCode(recommendation.reason_code);
  const contentTitle = resolveContentTitle(recommendation.microcontent);
  const kcName = resolveKnowledgeComponentName(
    recommendation.knowledge_component_name
  );
  const durationLabel = formatDurationMinutes(
    recommendation.microcontent?.estimated_duration_seconds
  );
  const timestamp = formatStudentDateTime(
    recommendation.completed_at ||
      recommendation.expires_at ||
      recommendation.scheduled_for
  );

  return (
    <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 overflow-hidden">
      <div className="px-3.5 py-2.5 flex flex-wrap sm:flex-nowrap items-center gap-2.5 min-h-[54px]">
        <Badge
          variant={statusInfo.variant}
          className="text-[10px] font-bold shrink-0"
        >
          {statusInfo.label}
        </Badge>

        <div className="flex-1 min-w-[140px]">
          <p
            className="text-xs font-semibold text-slate-800 line-clamp-1"
            title={contentTitle}
          >
            {contentTitle}
          </p>
          <p className="text-[11px] text-slate-500 line-clamp-1">
            {[recommendation.course_name, kcName, durationLabel]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>

        {timestamp && (
          <span className="text-[11px] text-slate-500 whitespace-nowrap shrink-0 tabular-nums">
            {timestamp}
          </span>
        )}

        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-lg px-2.5 min-h-[36px] text-xs font-semibold text-slate-700 hover:bg-slate-200/60 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
        >
          <span>{expanded ? "Ocultar" : "Ver detalle"}</span>
          <ChevronDown
            className={cn(
              "w-3.5 h-3.5 nexo-chevron",
              expanded && "rotate-180"
            )}
            aria-hidden="true"
          />
        </button>
      </div>

      {expanded && (
        <div className="border-t border-slate-200/80 bg-white px-4 py-3 space-y-2 nexo-backdrop-enter">
          <p className="text-xs text-slate-600 leading-relaxed">
            {reasonInfo.shortDescription}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Clock className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              {recommendation.completed_at
                ? `Completado: ${formatStudentDateTime(recommendation.completed_at)}`
                : recommendation.expires_at
                  ? `Vigencia finalizada: ${formatStudentDateTime(recommendation.expires_at)}`
                  : "Registro histórico de solo lectura"}
            </span>
            <Link
              href={`/recommendations/${recommendation.id}`}
              className="font-semibold text-teal-700 hover:text-teal-900 hover:underline"
            >
              Abrir ficha completa →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

export default function StudentRecommendationsPage() {
  const [recommendations, setRecommendations] = useState<
    RecommendationItemResponse[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);

  const [activeFilter, setActiveFilter] =
    useState<RecommendationFilter>("pending");
  const [showHistorySection, setShowHistorySection] = useState(false);

  const loadRecommendations = useCallback(async (signal?: AbortSignal) => {
    try {
      setLoading(true);
      setError(null);
      setIsAuthError(false);

      const list = await getStudentRecommendations(true, {
        includeExpired: true,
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
  }, []);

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

  const {
    active: activeItems,
    completed: completedItems,
    expired: expiredItems,
  } = useMemo(
    () => partitionStudentRecommendations(recommendations),
    [recommendations]
  );

  const historyItems = useMemo(
    () => [...completedItems, ...expiredItems],
    [completedItems, expiredItems]
  );

  const noticeMessage = conflictNotice || startError;

  return (
    <div className="space-y-6 pb-12 max-w-5xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Mis repasos sugeridos
          </h1>
          <p className="text-slate-600 text-sm">
            Retoma repasos activos o revisa sesiones completadas.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            asChild
            variant="outline"
            size="sm"
            className="rounded-xl text-xs min-h-[40px]"
          >
            <Link href="/dashboard">Volver a Mi plan</Link>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void loadRecommendations()}
            disabled={loading}
            className="rounded-xl text-xs text-slate-500 gap-1.5 min-h-[40px]"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Actualizar
          </Button>
        </div>
      </div>

      {/* Clear Exclusive Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            {
              id: "pending",
              label: "Pendientes",
              count: activeItems.length,
              activeClass: "bg-nexo-primary text-white border-nexo-primary",
            },
            {
              id: "completed",
              label: "Completadas",
              count: completedItems.length,
              activeClass: "bg-emerald-700 text-white border-emerald-700",
            },
            {
              id: "expired",
              label: "Expiradas",
              count: expiredItems.length,
              activeClass: "bg-nexo-primary text-white border-nexo-primary",
            },
          ] as const
        ).map((tab) => {
          const isSelected = activeFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setActiveFilter(tab.id)}
              className={cn(
                "inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-full text-xs font-semibold border transition-[background-color,color,border-color,transform] duration-150 active:scale-[0.97] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary",
                isSelected
                  ? tab.activeClass
                  : "bg-white text-slate-700 border-slate-300/90 hover:bg-slate-50"
              )}
            >
              <span>{tab.label}</span>
              <span
                className={cn(
                  "text-[10px] font-bold px-1.5 py-0.5 rounded-full tabular-nums",
                  isSelected
                    ? "bg-white/20 text-white"
                    : "bg-slate-100 text-slate-700"
                )}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Conflict or start error notice */}
      {noticeMessage && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle
              className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5"
              aria-hidden="true"
            />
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
          className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-pulse"
          aria-busy="true"
        >
          <div className="h-52 bg-slate-100 rounded-3xl" />
          <div className="h-52 bg-slate-100 rounded-3xl" />
        </div>
      )}

      {/* Auth Error */}
      {!loading && error && isAuthError && (
        <Card className="p-8 rounded-2xl border border-slate-200/90 border-t-[3px] border-t-amber-500 bg-white shadow-xs text-center space-y-3">
          <div className="h-12 w-12 rounded-full bg-amber-50 border border-amber-200 text-amber-700 mx-auto flex items-center justify-center">
            <Lock className="w-6 h-6" aria-hidden="true" />
          </div>
          <h2 className="text-base font-bold text-slate-900">
            Sesión requerida para ver tus repasos
          </h2>
          <p className="text-xs text-slate-600 max-w-md mx-auto">
            Tu sesión no está activa o ha expirado. Inicia sesión nuevamente para consultar tus recomendaciones personalizadas.
          </p>
          <div className="pt-2 flex flex-wrap justify-center gap-3">
            <Button
              asChild
              className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs min-h-[44px]"
            >
              <Link href="/login?redirect=/recommendations">
                Iniciar sesión
              </Link>
            </Button>
          </div>
        </Card>
      )}

      {/* General Error */}
      {!loading && error && !isAuthError && (
        <Card className="p-8 rounded-2xl border border-slate-200/90 border-t-[3px] border-t-amber-500 bg-white shadow-xs text-center space-y-3">
          <div className="h-12 w-12 rounded-full bg-amber-50 border border-amber-200 text-amber-700 mx-auto flex items-center justify-center">
            <AlertCircle className="w-6 h-6" aria-hidden="true" />
          </div>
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
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Reintentar
            </Button>
          </div>
        </Card>
      )}

      {/* Active View */}
      {!loading && !error && activeFilter === "pending" && (
        <div className="space-y-6">
          {activeItems.length === 0 ? (
            <Card className="p-8 sm:p-10 text-center rounded-3xl border-dashed border-slate-200 space-y-4 bg-white">
              <CheckCircle2
                className="w-11 h-11 text-emerald-500 mx-auto"
                aria-hidden="true"
              />
              <div className="space-y-1.5 max-w-md mx-auto">
                <h2 className="text-lg font-bold text-slate-900">
                  No tienes repasos pendientes por ahora
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                  Estás al día con tu plan. Puedes explorar tus cursos o revisar tu progreso.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <Button
                  asChild
                  className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs min-h-[44px]"
                >
                  <Link href="/dashboard">Ir a Mi plan</Link>
                </Button>
                <Button
                  asChild
                  variant="outline"
                  className="rounded-xl text-xs gap-1.5 min-h-[44px]"
                >
                  <Link href="/courses">
                    <Compass className="w-4 h-4" aria-hidden="true" />
                    Explorar cursos
                  </Link>
                </Button>
                <Button
                  asChild
                  variant="ghost"
                  className="rounded-xl text-xs gap-1.5 min-h-[44px]"
                >
                  <Link href="/progress">
                    <BookOpen className="w-4 h-4" aria-hidden="true" />
                    Ver mi progreso
                  </Link>
                </Button>
              </div>
            </Card>
          ) : (
            <section
              className="space-y-3.5"
              aria-labelledby="active-recs-heading"
            >
              <h2
                id="active-recs-heading"
                className="text-base font-bold text-slate-900"
              >
                Repasos disponibles y en progreso (
                <span className="tabular-nums">{activeItems.length}</span>)
              </h2>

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

          {/* Collapsible compact history section */}
          {historyItems.length > 0 && (
            <section
              className="pt-2 border-t border-slate-200/80 space-y-2.5"
              aria-label="Historial completado y expirado"
            >
              <button
                type="button"
                aria-expanded={showHistorySection}
                onClick={() => setShowHistorySection((prev) => !prev)}
                className="w-full flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/90 hover:bg-slate-100/80 px-4 min-h-[44px] text-xs font-semibold text-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
              >
                <span className="flex items-center gap-2">
                  <CheckCircle2
                    className="w-4 h-4 text-emerald-600"
                    aria-hidden="true"
                  />
                  <span>
                    Historial completado y expirado (
                    <span className="tabular-nums">{historyItems.length}</span>)
                  </span>
                </span>
                <ChevronDown
                  className={cn(
                    "w-4 h-4 text-slate-600 nexo-chevron",
                    showHistorySection && "rotate-180"
                  )}
                  aria-hidden="true"
                />
              </button>

              {showHistorySection && (
                <div className="space-y-2 nexo-backdrop-enter">
                  {historyItems.map((rec) => (
                    <CompactRecommendationHistoryRow
                      key={rec.id}
                      recommendation={rec}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Completed View */}
      {!loading && !error && activeFilter === "completed" && (
        <section className="space-y-2.5" aria-label="Repasos completados">
          {completedItems.length === 0 ? (
            <Card className="p-8 text-center rounded-2xl border-slate-200 bg-white space-y-1.5">
              <h2 className="text-sm font-bold text-slate-900">
                Aún no tienes repasos completados
              </h2>
              <p className="text-xs text-slate-500">
                Cuando finalices tus repasos activos aparecerán aquí en formato compacto.
              </p>
            </Card>
          ) : (
            completedItems.map((rec) => (
              <CompactRecommendationHistoryRow
                key={rec.id}
                recommendation={rec}
              />
            ))
          )}
        </section>
      )}

      {/* Expired View */}
      {!loading && !error && activeFilter === "expired" && (
        <section className="space-y-2.5" aria-label="Repasos expirados">
          {expiredItems.length === 0 ? (
            <Card className="p-8 text-center rounded-2xl border-slate-200 bg-white space-y-1.5">
              <h2 className="text-sm font-bold text-slate-900">
                No tienes repasos expirados
              </h2>
              <p className="text-xs text-slate-500">
                Los repasos que hayan finalizado su vigencia se mostrarán aquí solo como referencia.
              </p>
            </Card>
          ) : (
            expiredItems.map((rec) => (
              <CompactRecommendationHistoryRow
                key={rec.id}
                recommendation={rec}
              />
            ))
          )}
        </section>
      )}
    </div>
  );
}
