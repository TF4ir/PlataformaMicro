"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Compass,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  extractErrorMessage,
  learningApi,
  type StartAttemptResponse,
  type StudentActivityDetail,
  type StudentQuestionItem,
} from "@/lib/api/learning";
import { EmpatheticCallout } from "@/components/student/empathetic-callout";
import {
  buildQuizResultsUrl,
  buildStartAttemptPayload,
  computeBoundedResponseTimeSeconds,
  resolveQuizFlowContext,
  saveQuizSubmitContext,
} from "@/lib/student-flow";

function getStartKeyStorageName(
  activityId: string,
  origin: string,
  recommendationId: string | null
): string {
  return `plataforma_micro:quiz_start_key:${activityId}:${
    recommendationId ? `rec:${recommendationId}` : `origin:${origin}`
  }`;
}

function getPendingFinalizeStorageName(attemptId: string): string {
  return `plataforma_micro:quiz_pending_finalize:${attemptId}`;
}

function getAnswerKeysStorageName(attemptId: string): string {
  return `plataforma_micro:quiz_answer_keys:${attemptId}`;
}

function readStoredJsonRecord(storageName: string): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.sessionStorage.getItem(storageName);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    // Ignore storage access errors
  }
  return {};
}

function writeStoredJsonRecord(
  storageName: string,
  record: Record<string, string>
): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(storageName, JSON.stringify(record));
  } catch {
    // Ignore storage write errors
  }
}

function getOrCreateStartIdempotencyKey(storageName: string): string {
  if (typeof window !== "undefined") {
    try {
      const existing = window.sessionStorage.getItem(storageName);
      if (existing && existing.trim()) {
        return existing.trim();
      }
    } catch {
      // Ignore storage access errors
    }
  }
  const generated =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(storageName, generated);
    } catch {
      // Ignore storage write errors
    }
  }
  return generated;
}

function clearStoredKey(storageName: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(storageName);
  } catch {
    // Ignore
  }
}

function readReferrerPathnameOnce(): string | null {
  if (typeof document === "undefined" || !document.referrer) return null;
  try {
    return new URL(document.referrer).pathname;
  } catch {
    return null;
  }
}

export default function QuizActivePage() {
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const activityId = Array.isArray(params?.id)
    ? params.id[0]
    : (params?.id as string);

  const [referrerPathname, setReferrerPathname] = useState<string | null>(null);
  const [referrerReady, setReferrerReady] = useState<boolean>(false);
  useEffect(() => {
    setReferrerPathname(readReferrerPathnameOnce());
    setReferrerReady(true);
  }, []);

  const flowContext = useMemo(
    () =>
      resolveQuizFlowContext({
        searchParams,
        referrerPathname,
      }),
    [searchParams, referrerPathname]
  );

  const { origin, recommendationId } = flowContext;

  // Loading & Error States
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Activity & Attempt State
  const [activity, setActivity] = useState<StudentActivityDetail | null>(null);
  const [attempt, setAttempt] = useState<StartAttemptResponse | null>(null);
  const [hasStarted, setHasStarted] = useState<boolean>(false);

  // Quiz Interaction State
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [isSubmittingAnswer, setIsSubmittingAnswer] = useState<boolean>(false);
  const [isFinalizing, setIsFinalizing] = useState<boolean>(false);
  const [pendingFinalize, setPendingFinalize] = useState<boolean>(false);

  // Persistent Idempotency & Timing Refs
  const startInFlightRef = useRef<boolean>(false);
  const answerInFlightRef = useRef<boolean>(false);
  const submitInFlightRef = useRef<boolean>(false);
  const answerKeysRef = useRef<Record<string, string>>({});
  const questionStartTimeRef = useRef<number>(Date.now());

  const startKeyStorageName = useMemo(
    () => getStartKeyStorageName(activityId || "unknown", origin, recommendationId),
    [activityId, origin, recommendationId]
  );

  const loadQuizAndResumeIfActive = useCallback(async () => {
    if (!activityId) return;
    try {
      setLoading(true);
      setError(null);

      const act = await learningApi.getStudentActivity(activityId);
      setActivity(act);

      // Cleanly resume existing in_progress attempt without duplicating or fabricating state
      if (act.active_attempt_id) {
        const resumeKey = getOrCreateStartIdempotencyKey(startKeyStorageName);
        const startPayload = buildStartAttemptPayload({
          idempotencyKey: resumeKey,
          origin,
          recommendationId,
        });
        const resumedAttempt = await learningApi.startAttemptWithContext(
          act.activity_id,
          startPayload
        );
        setAttempt(resumedAttempt);
        setHasStarted(true);
        answerKeysRef.current = readStoredJsonRecord(
          getAnswerKeysStorageName(resumedAttempt.attempt_id)
        );

        // Restore non-sensitive question index and pendingFinalize flag if refreshed mid-attempt
        let restoredIndex = 0;
        let restoredPendingFinalize = false;
        if (typeof window !== "undefined") {
          try {
            const rawIdx = window.sessionStorage.getItem(
              `plataforma_micro:quiz_index:${resumedAttempt.attempt_id}`
            );
            const parsedIdx = rawIdx !== null ? Number.parseInt(rawIdx, 10) : 0;
            const totalQ = resumedAttempt.questions?.length ?? act.questions.length;
            if (
              Number.isFinite(parsedIdx) &&
              parsedIdx >= 0 &&
              totalQ > 0 &&
              parsedIdx < totalQ
            ) {
              restoredIndex = parsedIdx;
            }
            restoredPendingFinalize =
              window.sessionStorage.getItem(
                getPendingFinalizeStorageName(resumedAttempt.attempt_id)
              ) === "true";
          } catch {
            // Ignore storage errors
          }
        }
        setCurrentIndex(restoredIndex);
        setPendingFinalize(restoredPendingFinalize);
        questionStartTimeRef.current = Date.now();
      }
    } catch (err: unknown) {
      setError(
        extractErrorMessage(
          err,
          "No se pudo cargar la actividad de aprendizaje."
        )
      );
    } finally {
      setLoading(false);
    }
  }, [activityId, origin, recommendationId, startKeyStorageName]);

  useEffect(() => {
    if (referrerReady) {
      void loadQuizAndResumeIfActive();
    }
  }, [referrerReady, loadQuizAndResumeIfActive]);

  // Keep current question index synced in sessionStorage during active attempt
  useEffect(() => {
    if (!attempt?.attempt_id || typeof window === "undefined") return;
    try {
      window.sessionStorage.setItem(
        `plataforma_micro:quiz_index:${attempt.attempt_id}`,
        String(currentIndex)
      );
    } catch {
      // Ignore
    }
  }, [attempt?.attempt_id, currentIndex]);

  const handleStartAttempt = async () => {
    if (!activity || startInFlightRef.current) return;
    startInFlightRef.current = true;
    setIsSubmittingAnswer(true);
    setError(null);

    try {
      const idempotencyKey = getOrCreateStartIdempotencyKey(startKeyStorageName);
      const startPayload = buildStartAttemptPayload({
        idempotencyKey,
        origin,
        recommendationId,
      });

      const started = await learningApi.startAttemptWithContext(
        activity.activity_id,
        startPayload
      );
      setAttempt(started);
      setHasStarted(true);
      answerKeysRef.current = readStoredJsonRecord(
        getAnswerKeysStorageName(started.attempt_id)
      );
      setCurrentIndex(0);
      setSelectedOptionId(null);
      setPendingFinalize(false);
      clearStoredKey(getPendingFinalizeStorageName(started.attempt_id));
      questionStartTimeRef.current = Date.now();
    } catch (err: unknown) {
      setError(
        extractErrorMessage(err, "No pudimos iniciar el cuestionario. Intenta nuevamente.")
      );
    } finally {
      setIsSubmittingAnswer(false);
      startInFlightRef.current = false;
    }
  };

  const questions: StudentQuestionItem[] =
    attempt?.questions || activity?.questions || [];
  const currentQuestion = questions[currentIndex];
  const totalQuestions = questions.length;
  const isLastQuestion = totalQuestions > 0 && currentIndex >= totalQuestions - 1;

  const handleSelectOption = (optionId: string) => {
    if (isSubmittingAnswer || isFinalizing || pendingFinalize) return;
    setSelectedOptionId(optionId);
  };

  const finalizeAttempt = async (attemptToSubmit: StartAttemptResponse) => {
    if (submitInFlightRef.current) return;
    submitInFlightRef.current = true;
    setIsFinalizing(true);
    setError(null);

    try {
      const submitRes = await learningApi.submitAttempt(
        attemptToSubmit.attempt_id
      );

      // Preserve evaluation, adaptation, and recommendation_transition for /results
      saveQuizSubmitContext(submitRes);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("nexo:recommendations-changed"));
      }
      clearStoredKey(startKeyStorageName);
      clearStoredKey(
        `plataforma_micro:quiz_index:${attemptToSubmit.attempt_id}`
      );
      clearStoredKey(
        getPendingFinalizeStorageName(attemptToSubmit.attempt_id)
      );
      clearStoredKey(getAnswerKeysStorageName(attemptToSubmit.attempt_id));

      router.push(
        buildQuizResultsUrl(activityId, attemptToSubmit.attempt_id)
      );
    } catch (err: unknown) {
      if (typeof window !== "undefined") {
        try {
          window.sessionStorage.setItem(
            getPendingFinalizeStorageName(attemptToSubmit.attempt_id),
            "true"
          );
        } catch {
          // Ignore storage write errors
        }
      }
      setPendingFinalize(true);
      setError(
        extractErrorMessage(
          err,
          "Ocurrió un problema de conexión al enviar tu evaluación. Tus respuestas están guardadas; presiona Reintentar para finalizar sin duplicar tu intento."
        )
      );
      setIsFinalizing(false);
      submitInFlightRef.current = false;
    }
  };

  const handleSubmitAnswer = async () => {
    if (!attempt || !currentQuestion) return;

    // If the final answer was already persisted and only /submit failed, retry /submit directly
    if (pendingFinalize) {
      await finalizeAttempt(attempt);
      return;
    }

    if (
      !selectedOptionId ||
      answerInFlightRef.current ||
      submitInFlightRef.current
    ) {
      return;
    }

    answerInFlightRef.current = true;
    setIsSubmittingAnswer(true);
    setError(null);

    const responseTimeSec = computeBoundedResponseTimeSeconds(
      questionStartTimeRef.current
    );
    const answerCacheKey = `${attempt.attempt_id}:${currentQuestion.id}:${selectedOptionId}`;
    if (!answerKeysRef.current[answerCacheKey]) {
      answerKeysRef.current[answerCacheKey] =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      writeStoredJsonRecord(
        getAnswerKeysStorageName(attempt.attempt_id),
        answerKeysRef.current
      );
    }
    const idempotencyKey = answerKeysRef.current[answerCacheKey];

    try {
      await learningApi.submitAnswer(
        attempt.attempt_id,
        {
          question_id: currentQuestion.id,
          selected_option_id: selectedOptionId,
          response_time_seconds: responseTimeSec,
          idempotency_key: idempotencyKey,
        },
        idempotencyKey
      );

      if (isLastQuestion) {
        if (typeof window !== "undefined") {
          try {
            window.sessionStorage.setItem(
              getPendingFinalizeStorageName(attempt.attempt_id),
              "true"
            );
          } catch {
            // Ignore
          }
        }
        setPendingFinalize(true);
        setIsSubmittingAnswer(false);
        answerInFlightRef.current = false;
        await finalizeAttempt(attempt);
      } else {
        setSelectedOptionId(null);
        setCurrentIndex((prev) => prev + 1);
        questionStartTimeRef.current = Date.now();
        setIsSubmittingAnswer(false);
        answerInFlightRef.current = false;
      }
    } catch (err: unknown) {
      setError(
        extractErrorMessage(
          err,
          "No pudimos registrar tu respuesta por un error de conexión. Intenta nuevamente."
        )
      );
      setIsSubmittingAnswer(false);
      answerInFlightRef.current = false;
    }
  };

  const effectiveOrigin =
    attempt?.origin && attempt.origin !== "legacy_unknown"
      ? attempt.origin
      : origin;
  const exitHref = effectiveOrigin === "catalog" ? "/courses" : "/dashboard";
  const exitLabel =
    effectiveOrigin === "catalog" ? "Volver a cursos" : "Volver a Mi plan";

  const originBadgeLabel =
    effectiveOrigin === "recommendation"
      ? "REPASO ADAPTATIVO"
      : effectiveOrigin === "diagnostic"
      ? "DIAGNÓSTICO INICIAL"
      : effectiveOrigin === "catalog"
      ? "EXPLORACIÓN DE CATÁLOGO"
      : "ACTIVIDAD FORMATIVA";

  // 1. Loading State
  if (loading) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center space-y-4 px-6">
        <Loader2 className="w-10 h-10 text-[#0A635F] animate-spin" />
        <p className="text-sm font-medium text-slate-600">
          Cargando actividad de aprendizaje...
        </p>
      </div>
    );
  }

  // 2. Error State (Not Found / Unassigned / Limit Exceeded)
  if (error && !hasStarted && !activity) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6">
        <Card className="max-w-md w-full p-8 text-center space-y-5 rounded-3xl border-slate-200 shadow-sm bg-white">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            <h2 className="text-xl font-bold text-slate-900">
              Actividad no disponible
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {error}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-3 pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={() => void loadQuizAndResumeIfActive()}
              className="flex-1 rounded-xl gap-2 min-h-[44px]"
            >
              <RefreshCw className="w-4 h-4" />
              Reintentar
            </Button>
            <Link href={exitHref} className="flex-1">
              <Button className="w-full bg-[#0A635F] hover:bg-[#0B2D34] text-white font-semibold rounded-xl min-h-[44px]">
                {exitLabel}
              </Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  // 3. Pre-Quiz Instructions Landing View
  if (!hasStarted && activity) {
    return (
      <div className="min-h-screen bg-slate-50/50 flex flex-col justify-between py-12 px-6">
        <header className="max-w-2xl mx-auto w-full flex items-center justify-between pb-6">
          <Link
            href={exitHref}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 transition-colors py-2"
          >
            <X className="w-4 h-4" />
            {exitLabel}
          </Link>
          <Badge
            variant="outline"
            className="text-xs text-teal-800 border-teal-200 bg-teal-50"
          >
            {activity.course_name}
          </Badge>
        </header>

        <main className="max-w-2xl mx-auto w-full my-auto">
          <Card className="p-8 md:p-10 rounded-3xl border-slate-200/80 shadow-xs space-y-6 bg-white">
            <div className="space-y-2">
              <Badge
                variant={effectiveOrigin === "recommendation" ? "info" : "secondary"}
                className="text-[10px] font-bold uppercase tracking-wider px-3 py-1"
              >
                {originBadgeLabel}
              </Badge>
              <h1 className="text-2xl md:text-3xl font-extrabold text-slate-900 tracking-tight">
                {activity.title}
              </h1>
              {activity.description && (
                <p className="text-sm text-slate-600 leading-relaxed pt-1">
                  {activity.description}
                </p>
              )}
            </div>

            {effectiveOrigin === "catalog" && (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600 flex items-center gap-2.5">
                <Compass className="w-4 h-4 text-teal-700 flex-shrink-0" />
                <span>
                  Práctica voluntaria desde el catálogo de cursos.
                </span>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 text-center space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Preguntas
                </p>
                <p className="text-xl font-extrabold text-slate-900">
                  {totalQuestions}
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 text-center space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Intentos permitidos
                </p>
                <p className="text-xl font-extrabold text-slate-900">
                  {activity.max_attempts}
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 text-center space-y-1 col-span-2 sm:col-span-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Retroalimentación
                </p>
                <p className="text-xs font-bold text-teal-800 pt-1">
                  {activity.feedback_policy === "after_deadline"
                    ? "Al cierre del plazo"
                    : "Al finalizar el intento"}
                </p>
              </div>
            </div>

            <EmpatheticCallout title="Aprende a tu propio ritmo">
              Esta sesión te ayuda a identificar fortalezas y consolidar conceptos clave. Al enviar tus respuestas actualizaremos tu plan de repaso.
            </EmpatheticCallout>

            {error && (
              <div
                role="alert"
                className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-800 font-medium flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="pt-2">
              <Button
                type="button"
                onClick={() => void handleStartAttempt()}
                disabled={
                  isSubmittingAnswer ||
                  !activity.questions ||
                  activity.questions.length === 0
                }
                size="lg"
                className="w-full h-12 bg-[#0A635F] hover:bg-[#0B2D34] text-white font-bold rounded-xl shadow-sm text-sm flex items-center justify-center gap-2 min-h-[48px]"
              >
                {isSubmittingAnswer ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Iniciando intento...
                  </>
                ) : (
                  <>
                    Comenzar cuestionario
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </Button>
            </div>
          </Card>
        </main>

        <footer className="max-w-2xl mx-auto w-full text-center text-xs text-slate-400 pt-6">
          Plataforma de Microaprendizaje Adaptativo · 5to Secundaria
        </footer>
      </div>
    );
  }

  // 4. Active Quiz Interface
  const progressPercent =
    totalQuestions > 0
      ? Math.round(((currentIndex + 1) / totalQuestions) * 100)
      : 0;

  return (
    <div className="min-h-screen bg-white flex flex-col justify-between">
      {/* Top Progress Bar */}
      <div className="w-full bg-slate-100 h-1.5">
        <div
          className="bg-[#0A635F] h-1.5 transition-all duration-500 ease-out"
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      {/* Top Header */}
      <header className="px-4 sm:px-8 py-4 sm:py-5 flex items-center justify-between border-b border-slate-100 max-w-5xl mx-auto w-full gap-3">
        <Link
          href={exitHref}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 transition-colors py-2"
        >
          <X className="w-4 h-4" />
          Salir
        </Link>

        <div className="text-center min-w-0">
          <h2 className="text-xs font-bold text-slate-900 truncate">
            {activity?.title || "Cuestionario de aprendizaje"}
          </h2>
          <p className="text-[11px] text-slate-500 font-medium truncate">
            {activity?.course_name || "Curso"} · Intento #{attempt?.attempt_number ?? 1}
          </p>
        </div>

        <div className="text-xs font-bold text-slate-600 bg-slate-100 px-3 py-1 rounded-full flex-shrink-0">
          Pregunta {currentIndex + 1} de {totalQuestions}
        </div>
      </header>

      {/* Main Question Area */}
      <main className="flex-1 max-w-3xl mx-auto w-full px-4 sm:px-6 py-8 sm:py-10 flex flex-col justify-center">
        {isFinalizing ? (
          <Card
            role="status"
            aria-live="polite"
            className="p-8 sm:p-10 rounded-3xl border-teal-200 bg-gradient-to-br from-teal-50/80 to-sky-50/50 text-center space-y-5 shadow-xs"
          >
            <div className="mx-auto h-14 w-14 rounded-2xl bg-white border border-teal-200 text-[#0A635F] flex items-center justify-center shadow-xs">
              <Loader2 className="w-7 h-7 animate-spin" />
            </div>
            <div className="space-y-2 max-w-md mx-auto">
              <h2 className="text-xl font-bold text-slate-900">
                Enviando y evaluando tus respuestas...
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Estamos calificando tu intento y actualizando tu plan de aprendizaje. Esto tomará solo unos instantes.
              </p>
            </div>
          </Card>
        ) : currentQuestion ? (
          <div className="space-y-6">
            {/* Badge & Origin */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge
                variant="secondary"
                className="text-[10px] font-bold uppercase tracking-wider px-3 py-1"
              >
                {currentQuestion.question_type === "multiple_choice"
                  ? "SELECCIÓN MÚLTIPLE"
                  : "SELECCIÓN ÚNICA"}
              </Badge>
              <span className="text-xs font-medium text-slate-500 inline-flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-teal-700" />
                {originBadgeLabel}
              </span>
            </div>

            {/* Question Text */}
            <div className="space-y-2">
              <h1 className="text-xl md:text-2xl font-bold text-slate-900 tracking-tight leading-snug">
                {currentQuestion.question_text}
              </h1>
              <p className="text-xs text-slate-500 font-medium">
                Selecciona la alternativa que consideres correcta. Verás la retroalimentación completa al finalizar el intento.
              </p>
            </div>

            {/* Sanitized options list provided by backend without correctness flags or solutions */}
            <div className="space-y-3 pt-2">
              {currentQuestion.options.map((opt, optIdx) => {
                const isSelected = selectedOptionId === opt.id;
                const letter = String.fromCharCode(65 + optIdx);

                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isSubmittingAnswer || isFinalizing || pendingFinalize}
                    onClick={() => handleSelectOption(opt.id)}
                    className={cn(
                      "w-full flex items-center justify-between p-4 md:p-5 rounded-2xl border text-left transition-all min-h-[56px]",
                      isSelected
                        ? "border-[#0A635F] bg-[#f0fdfa] shadow-xs ring-1 ring-[#0A635F]"
                        : "border-slate-200/90 bg-white hover:border-slate-300 hover:bg-slate-50/50"
                    )}
                  >
                    <div className="flex items-center gap-4">
                      <div
                        className={cn(
                          "h-8 w-8 rounded-xl font-bold text-xs flex items-center justify-center flex-shrink-0 transition-colors",
                          isSelected
                            ? "bg-[#0A635F] text-white"
                            : "bg-slate-100 text-slate-700"
                        )}
                      >
                        {letter}
                      </div>
                      <span className="text-xs md:text-sm font-medium text-slate-800 leading-relaxed">
                        {opt.option_text}
                      </span>
                    </div>

                    <div
                      className={cn(
                        "h-5 w-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-colors",
                        isSelected
                          ? "border-[#0A635F] bg-[#0A635F]"
                          : "border-slate-300"
                      )}
                    >
                      {isSelected && (
                        <div className="h-2 w-2 rounded-full bg-white" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Network / Submit error banner with safe retry */}
            {error && (
              <div
                role="alert"
                className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="text-center py-12 text-slate-500 text-sm">
            No hay preguntas disponibles en esta actividad.
          </div>
        )}
      </main>

      {/* Bottom Action Footer */}
      {!isFinalizing && (
        <footer className="border-t border-slate-100 px-4 sm:px-8 py-5 bg-white">
          <div className="max-w-3xl mx-auto w-full flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              {pendingFinalize
                ? "Tus respuestas ya están registradas. Presiona el botón para finalizar y calificar."
                : selectedOptionId
                ? "Opción seleccionada. Puedes confirmar tu respuesta."
                : "Selecciona una opción para continuar"}
            </p>

            <Button
              type="button"
              size="lg"
              disabled={
                (!selectedOptionId && !pendingFinalize) ||
                isSubmittingAnswer ||
                isFinalizing
              }
              onClick={() => void handleSubmitAnswer()}
              className={cn(
                "font-semibold rounded-xl px-6 min-h-[44px] transition-all gap-2 w-full sm:w-auto",
                (selectedOptionId || pendingFinalize) &&
                  !isSubmittingAnswer &&
                  !isFinalizing
                  ? "bg-[#0A635F] hover:bg-[#0B2D34] text-white shadow-sm"
                  : "bg-slate-200 text-slate-400 cursor-not-allowed"
              )}
            >
              {isSubmittingAnswer ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Guardando respuesta...
                </>
              ) : pendingFinalize ? (
                <>
                  <RefreshCw className="w-4 h-4" />
                  Reintentar finalizar y ver resultados
                </>
              ) : isLastQuestion ? (
                <>
                  Enviar y finalizar intento
                  <ArrowRight className="w-4 h-4" />
                </>
              ) : (
                <>
                  Confirmar respuesta
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </Button>
          </div>
        </footer>
      )}
    </div>
  );
}
