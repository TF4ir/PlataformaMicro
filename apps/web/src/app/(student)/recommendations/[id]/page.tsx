"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Loader2,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
            <Link href="/recommendations">
              <Button className="bg-[#0A635F] hover:bg-[#0B2D34] text-white font-semibold rounded-xl min-h-[44px]">
                Volver a mis repasos
              </Button>
            </Link>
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
    <div className="space-y-6 max-w-4xl mx-auto pb-12">
      {/* Back button */}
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

      {/* Header section */}
      <div className="text-center space-y-3 pt-2">
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Badge variant={bandInfo.variant} className="px-3 py-1 text-xs">
            {bandInfo.badgeLabel}
          </Badge>
          <Badge variant={statusInfo.variant} className="px-3 py-1 text-xs">
            {statusInfo.label}
          </Badge>
        </div>
        <h1 className="text-3xl md:text-4xl font-extrabold text-slate-900 tracking-tight">
          Refuerzo de {kcName}
        </h1>
        {courseName && (
          <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
            {courseName}
          </p>
        )}
        <p className="text-slate-500 text-sm max-w-xl mx-auto leading-relaxed">
          {bandInfo.copy}
        </p>
      </div>

      {/* Hero Card */}
      <Card className="rounded-3xl border-slate-200/80 overflow-hidden shadow-sm bg-white grid grid-cols-1 md:grid-cols-12 mt-4">
        {/* Left Side */}
        <div className="md:col-span-5 bg-[#edf8f5] p-8 flex flex-col items-center justify-center text-center gap-4 border-b md:border-b-0 md:border-r border-[#d1fae5]/60 min-h-[240px]">
          <div className="h-24 w-24 rounded-3xl bg-white/90 border border-[#d1fae5] flex items-center justify-center shadow-xs">
            <BookOpen className="h-11 w-11 text-teal-700" />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-bold text-teal-900">{methodLabel}</p>
            <p className="text-xs text-teal-800/80 inline-flex items-center gap-1 justify-center">
              <Clock className="w-3.5 h-3.5" />
              {durationLabel}
            </p>
          </div>
        </div>

        {/* Right Side */}
        <div className="md:col-span-7 p-6 md:p-8 flex flex-col justify-between space-y-6">
          <div className="space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-teal-700">
              Microaprendizaje adaptativo
            </p>
            <h2 className="text-2xl font-bold text-slate-900 tracking-tight">
              {title}
            </h2>
          </div>

          {/* Empathetic Reason Box */}
          <div className="rounded-2xl bg-teal-50/70 border border-teal-100 p-4 space-y-1">
            <p className="text-xs font-bold text-teal-900 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-teal-700" />
              {reasonInfo.label}
            </p>
            <p className="text-xs text-teal-900/90 leading-relaxed font-medium">
              {reasonInfo.description}
            </p>
          </div>

          {/* Steps Preview */}
          <div className="space-y-2">
            <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-100">
              <div className="flex items-center gap-3">
                <div className="h-6 w-6 rounded-full bg-teal-600 text-white flex items-center justify-center text-xs font-bold flex-shrink-0">
                  1
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-900">
                    Lectura activa de conceptos
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {durationLabel} estimados
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-100">
              <div className="flex items-center gap-3">
                <div className="h-6 w-6 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center text-xs font-bold flex-shrink-0">
                  2
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-900">
                    {recommendation.requires_quiz
                      ? "Cuestionario de verificación"
                      : "Cierre guiado de repaso"}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {recommendation.requires_quiz
                      ? "Práctica breve al completar la lectura"
                      : "Sin cuestionario obligatorio: marcas tu avance al terminar"}
                  </p>
                </div>
              </div>
              {recommendation.requires_quiz ? (
                <ClipboardCheck className="w-4 h-4 text-teal-700 flex-shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-slate-400 flex-shrink-0" />
              )}
            </div>
          </div>

          {/* Dates */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
            {startedAtText && (
              <span className="inline-flex items-center gap-1">
                <CalendarClock className="w-3.5 h-3.5" />
                Iniciado: {startedAtText}
              </span>
            )}
            {expiresAtText && !completedAtText && (
              <span className="inline-flex items-center gap-1">
                <CalendarClock className="w-3.5 h-3.5" />
                Disponible hasta: {expiresAtText}
              </span>
            )}
            {completedAtText && (
              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Completado: {completedAtText}
              </span>
            )}
          </div>

          {/* Action area respecting terminal states */}
          {statusInfo.isActive ? (
            <div className="pt-2">
              <Button
                type="button"
                size="lg"
                disabled={isStarting}
                onClick={() => void handleStartRecommendation(recommendation.id)}
                className="w-full bg-[#0A635F] hover:bg-[#0B2D34] text-white font-semibold rounded-xl gap-2 shadow-sm min-h-[48px] transition-all"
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
            </div>
          ) : (
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-3">
              <p className="text-xs text-slate-700 leading-relaxed font-medium">
                {recommendation.status === "completed"
                  ? "Este repaso ya fue completado y quedó registrado en tu historial de aprendizaje."
                  : recommendation.status === "expired"
                  ? "Esta recomendación cumplió su periodo de vigencia y ya no puede iniciarse. Consulta tus repasos activos en tu plan."
                  : "Esta recomendación se encuentra archivada y ya no requiere acción."}
              </p>
              <div className="flex flex-wrap gap-2.5">
                <Link href="/recommendations">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="rounded-xl text-xs min-h-[40px]"
                  >
                    Ver mis repasos
                  </Button>
                </Link>
                <Link href="/dashboard">
                  <Button
                    type="button"
                    size="sm"
                    className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs min-h-[40px]"
                  >
                    Ir a Mi plan
                  </Button>
                </Link>
              </div>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
