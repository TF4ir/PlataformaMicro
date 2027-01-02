"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Info,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StudentFlowStepper } from "@/components/student/flow-stepper";
import {
  getStudentRecommendations,
  RecommendationItemResponse,
} from "@/lib/api/recommendations";
import { extractErrorMessage } from "@/lib/api/learning";
import {
  resolveContentTitle,
  resolveKnowledgeComponentName,
} from "@/lib/data-provenance";
import {
  mapReasonCode,
  mapRecommendationStatus,
  mapRetentionBand,
  mapSelectionMethodLabel,
} from "@/lib/pedagogical-empathy";
import {
  formatDurationMinutes,
  formatStudentDateTime,
} from "@/lib/student-plan";
import { useStartRecommendation } from "@/hooks/use-start-recommendation";

interface Props {
  params: {
    id: string;
  };
}

export default function RecommendationPrelaunchPage({ params }: Props) {
  const [recommendation, setRecommendation] =
    useState<RecommendationItemResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadRecommendation = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const list = await getStudentRecommendations(true, {
        includeExpired: true,
      });
      const match = list.find(
        (item) => item.id === params.id || item.microcontent.id === params.id
      );

      if (!match) {
        setError(
          "Esta recomendación ya no está disponible o no pertenece a tu cuenta."
        );
        setRecommendation(null);
      } else {
        setRecommendation(match);
      }
    } catch (err: unknown) {
      setError(
        extractErrorMessage(err, "No se pudo cargar la recomendación.")
      );
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void loadRecommendation();
  }, [loadRecommendation]);

  const {
    startingRecommendationId,
    startError,
    conflictNotice,
    clearNotices,
    handleStartRecommendation,
  } = useStartRecommendation({
    onConflictRefresh: loadRecommendation,
  });

  if (loading && !recommendation) {
    return (
      <div className="max-w-4xl mx-auto pb-12">
        <Card className="rounded-3xl border-slate-200/80 p-8 shadow-xs bg-white space-y-4 animate-pulse">
          <div className="h-4 w-40 bg-slate-200 rounded" />
          <div className="h-8 w-80 max-w-full bg-slate-200 rounded" />
          <div className="h-64 bg-slate-100 rounded-3xl" />
        </Card>
      </div>
    );
  }

  if (error || !recommendation) {
    return (
      <div className="max-w-2xl mx-auto pb-12">
        <Card className="rounded-3xl border-slate-200/80 p-8 shadow-xs bg-white text-center space-y-4">
          <div className="mx-auto h-12 w-12 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">
            Recomendación no disponible
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            {error || "No pudimos cargar esta recomendación."}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void loadRecommendation()}
              className="rounded-xl gap-2 min-h-[44px]"
            >
              <RefreshCw className="w-4 h-4" />
              Reintentar
            </Button>
            <Button asChild className="bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold rounded-xl min-h-[44px]">
              <Link href="/recommendations">
                Volver a mis repasos
              </Link>
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const title = resolveContentTitle(recommendation.microcontent);
  const kcName = resolveKnowledgeComponentName(
    recommendation.knowledge_component_name
  );
  const courseName = recommendation.course_name?.trim() || null;
  const durationLabel = formatDurationMinutes(
    recommendation.microcontent.estimated_duration_seconds
  );

  const reasonInfo = mapReasonCode(recommendation.reason_code);
  const bandInfo = mapRetentionBand(recommendation.retention_band);
  const statusInfo = mapRecommendationStatus(recommendation.status);
  const methodLabel = mapSelectionMethodLabel(recommendation.selection_method);

  const startedAtText = formatStudentDateTime(recommendation.started_at);
  const expiresAtText = formatStudentDateTime(recommendation.expires_at);
  const completedAtText = formatStudentDateTime(recommendation.completed_at);

  const isStarting = startingRecommendationId === recommendation.id;
  const noticeMessage = conflictNotice || startError;

  return (
    <div className="space-y-6 max-w-2xl mx-auto pb-12">
      {/* Top nav */}
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/recommendations"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 transition-colors py-2"
        >
          <ChevronLeft className="w-4 h-4" />
          Volver a mis repasos
        </Link>
        <Link
          href="/dashboard"
          className="text-xs font-semibold text-teal-700 hover:text-teal-900"
        >
          Ir a Mi plan
        </Link>
      </div>

      {/* Conflict / Error Notice */}
      {noticeMessage && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <span>{noticeMessage}</span>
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

      {/* Focused Single-Column Prelaunch Card */}
      <Card className="rounded-3xl border-slate-200/80 p-6 sm:p-8 shadow-xs bg-white space-y-5">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={bandInfo.variant} className="text-xs">
              {bandInfo.badgeLabel}
            </Badge>
            <Badge variant={statusInfo.variant} className="text-xs">
              {statusInfo.label}
            </Badge>
          </div>

          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            {title}
          </h1>

          <p className="text-xs sm:text-sm font-medium text-teal-800">
            {[
              courseName,
              kcName,
              durationLabel,
              recommendation.requires_quiz ? "Con cuestionario" : "Solo lectura",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>

          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            {reasonInfo.shortDescription}
          </p>
        </div>

        <StudentFlowStepper
          currentStep="learn"
          requiresQuiz={recommendation.requires_quiz ?? true}
          className="justify-start"
        />

        <details className="text-xs text-slate-500">
          <summary className="cursor-pointer list-none inline-flex items-center gap-1 font-medium text-teal-800 hover:text-teal-950 select-none">
            <Info className="w-3.5 h-3.5" />
            Ver detalles y vigencia
          </summary>
          <div className="mt-2 space-y-1 text-slate-600">
            <p>{methodLabel}</p>
            {startedAtText && <p>Iniciado: {startedAtText}</p>}
            {expiresAtText && !completedAtText && (
              <p className="inline-flex items-center gap-1">
                <CalendarClock className="w-3.5 h-3.5" />
                Disponible hasta: {expiresAtText}
              </p>
            )}
            {completedAtText && (
              <p className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Completado: {completedAtText}
              </p>
            )}
          </div>
        </details>

        {statusInfo.isActive ? (
          <Button
            type="button"
            size="lg"
            disabled={isStarting}
            onClick={() => void handleStartRecommendation(recommendation.id)}
            className="w-full bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold rounded-xl gap-2 shadow-sm min-h-[48px]"
          >
            {isStarting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Abriendo repaso...
              </>
            ) : (
              <>
                {statusInfo.isInProgress
                  ? "Continuar repaso"
                  : "Comenzar repaso"}
                <ChevronRight className="w-4 h-4" />
              </>
            )}
          </Button>
        ) : (
          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-3">
            <p className="text-xs text-slate-700 font-medium">
              {recommendation.status === "completed"
                ? "Este repaso ya fue completado."
                : recommendation.status === "expired"
                ? "Esta recomendación cumplió su vigencia."
                : "Esta recomendación está archivada."}
            </p>
            <div className="flex flex-wrap gap-2.5">
              <Button asChild
                size="sm"
                className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs min-h-[40px]"
              >
                <Link href="/dashboard">
                  Ir a Mi plan
                </Link>
              </Button>
              <Button asChild
                variant="outline"
                size="sm"
                className="rounded-xl text-xs min-h-[40px]"
              >
                <Link href="/recommendations">
                  Ver mis repasos
                </Link>
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
