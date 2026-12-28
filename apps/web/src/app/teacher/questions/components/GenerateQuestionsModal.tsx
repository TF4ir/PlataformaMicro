"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  FileText,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  UploadCloud,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { AccessibleModal } from "@/components/ui/modal";
import {
  contentGenerationApi,
  type CourseItem,
  type InlineGenerationJobResponse,
  type KnowledgeComponentItem,
} from "@/lib/api/content-generation";
import {
  composeTeacherGenerationInstructions,
  formatInlineGenerationError,
  MAX_EFFECTIVE_INSTRUCTIONS_CHARS,
  MAX_SOURCE_TEXT_CHARS,
  MIN_SOURCE_TEXT_USEFUL_CHARS,
  validateInlineDocumentFile,
  validateSourceTextInput,
  type BloomTargetOption,
  type PedagogicalFocusId,
  type QuestionFormatOption,
} from "@/lib/document-upload";

interface GenerateQuestionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  courses: CourseItem[];
  selectedCourseId: string;
  initialKnowledgeComponents?: KnowledgeComponentItem[];
  kcsByCourse?: Record<string, KnowledgeComponentItem[]>;
  initialKcId?: string;
  isLoadingCourses?: boolean;
  onRetryCourses?: () => void;
  onJobCreated: (
    jobId: string,
    result?: InlineGenerationJobResponse,
  ) => Promise<void> | void;
}

type InputMode = "file" | "text";

interface PipelineStage {
  title: string;
  detail: string;
}

const FILE_STAGES: PipelineStage[] = [
  {
    title: "Subiendo y validando documento",
    detail: "Verificando formato PDF/PPTX y límites en memoria",
  },
  {
    title: "Extrayendo contenido y citas",
    detail: "Leyendo páginas/diapositivas para vincular evidencias",
  },
  {
    title: "Redactando borradores con IA",
    detail: "Generando enunciados, alternativas y retroalimentación",
  },
];

const TEXT_STAGES: PipelineStage[] = [
  {
    title: "Validando texto curricular",
    detail: "Comprobando extensión útil y estructura",
  },
  {
    title: "Analizando conceptos clave",
    detail: "Identificando ideas evaluables para el tema",
  },
  {
    title: "Redactando borradores con IA",
    detail: "Generando enunciados, alternativas y retroalimentación",
  },
];

const QUESTION_COUNT_OPTIONS = [
  { value: 3, label: "3" },
  { value: 5, label: "5", tag: "Rec." },
  { value: 8, label: "8" },
  { value: 10, label: "10" },
] as const;

const DIFFICULTY_OPTIONS = [
  {
    value: "",
    label: "Automática",
    description: "Se ajusta al nivel del material adjunto.",
  },
  {
    value: "0.3",
    label: "Básica",
    description: "Familiaridad conceptual y recuerdo directo (0.30).",
  },
  {
    value: "0.5",
    label: "Intermedia",
    description: "Comprensión y aplicación guiada (0.50).",
  },
  {
    value: "0.8",
    label: "Avanzada",
    description: "Análisis profundo y resolución de problemas (0.80).",
  },
] as const;

const BLOOM_OPTIONS: Array<{ value: BloomTargetOption; label: string }> = [
  { value: "mixed", label: "Mixto" },
  { value: "remember", label: "Recordar" },
  { value: "understand", label: "Comprender" },
  { value: "apply", label: "Aplicar" },
  { value: "analyze", label: "Analizar" },
  { value: "evaluate", label: "Evaluar" },
];

const QUESTION_FORMAT_OPTIONS: Array<{
  value: QuestionFormatOption;
  label: string;
}> = [
  { value: "single_choice", label: "Opción múltiple" },
  { value: "true_false", label: "Verdadero / Falso" },
  { value: "mixed", label: "Mixto" },
];

const OPTION_COUNT_OPTIONS: Array<{ value: 3 | 4 | 5; label: string }> = [
  { value: 3, label: "3" },
  { value: 4, label: "4 (Est.)" },
  { value: 5, label: "5" },
];

const FOCUS_AREA_OPTIONS: Array<{ id: PedagogicalFocusId; label: string }> = [
  { id: "practical_cases", label: "Casos prácticos" },
  { id: "common_misconceptions", label: "Errores frecuentes" },
  { id: "data_interpretation", label: "Interpretación de datos" },
  { id: "key_concepts", label: "Conceptos clave" },
  { id: "detailed_feedback", label: "Explicación detallada" },
];

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function GenerateQuestionsModal({
  isOpen,
  onClose,
  courses,
  selectedCourseId,
  initialKnowledgeComponents = [],
  kcsByCourse = {},
  initialKcId,
  isLoadingCourses = false,
  onRetryCourses,
  onJobCreated,
}: GenerateQuestionsModalProps) {
  const uid = useId();
  const [inputMode, setInputMode] = useState<InputMode>("file");
  const [targetCourseId, setTargetCourseId] = useState<string>(
    selectedCourseId || (courses.length > 0 ? courses[0].id : ""),
  );
  const [courseKcs, setCourseKcs] = useState<KnowledgeComponentItem[]>(
    initialKnowledgeComponents,
  );
  const [isLoadingKcs, setIsLoadingKcs] = useState(false);
  const [selectedKcId, setSelectedKcId] = useState<string>("");

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [sourceText, setSourceText] = useState<string>("");
  const [questionCount, setQuestionCount] = useState<number>(5);
  const [difficultyOption, setDifficultyOption] = useState<string>("");
  const [bloomLevel, setBloomLevel] = useState<BloomTargetOption>("mixed");
  const [questionFormat, setQuestionFormat] =
    useState<QuestionFormatOption>("single_choice");
  const [optionCount, setOptionCount] = useState<3 | 4 | 5>(4);
  const [focusAreas, setFocusAreas] = useState<PedagogicalFocusId[]>([]);
  const [scopeHint, setScopeHint] = useState<string>("");
  const [instructions, setInstructions] = useState<string>("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [progressComplete, setProgressComplete] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showTextFallbackCta, setShowTextFallbackCta] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  // Sync course and transient states whenever the modal opens
  useEffect(() => {
    if (!isOpen) return;
    const defaultCourse =
      selectedCourseId || (courses.length > 0 ? courses[0].id : "");
    setTargetCourseId(defaultCourse);
    setErrorMsg(null);
    setShowTextFallbackCta(false);
    setIsDragging(false);
    setElapsedMs(0);
    setProgressComplete(false);
    dragDepthRef.current = 0;
  }, [isOpen, selectedCourseId, courses]);

  // Populate course if the list loads while modal is already open
  useEffect(() => {
    if (!isOpen || targetCourseId || courses.length === 0) return;
    setTargetCourseId(selectedCourseId || courses[0].id);
  }, [isOpen, targetCourseId, courses, selectedCourseId]);

  // Load KCs with immediate fallback cache so dropdown never flashes empty
  useEffect(() => {
    if (!isOpen || !targetCourseId) {
      if (isOpen && !targetCourseId) {
        setCourseKcs([]);
        setSelectedKcId("");
      }
      return;
    }

    let active = true;
    const cachedKcs =
      kcsByCourse[targetCourseId]?.length
        ? kcsByCourse[targetCourseId]
        : targetCourseId === selectedCourseId
          ? initialKnowledgeComponents
          : [];

    if (cachedKcs.length > 0) {
      setCourseKcs(cachedKcs);
      setSelectedKcId((prev) => {
        if (initialKcId && cachedKcs.some((kc) => kc.id === initialKcId)) {
          return initialKcId;
        }
        return cachedKcs.some((kc) => kc.id === prev) ? prev : cachedKcs[0].id;
      });
    }

    const loadKcs = async () => {
      setIsLoadingKcs(cachedKcs.length === 0);
      try {
        const items =
          await contentGenerationApi.getCourseKnowledgeComponents(targetCourseId);
        if (!active) return;
        const resolved = items.length > 0 ? items : cachedKcs;
        setCourseKcs(resolved);
        setSelectedKcId((prev) => {
          if (initialKcId && resolved.some((kc) => kc.id === initialKcId)) {
            return initialKcId;
          }
          return resolved.some((kc) => kc.id === prev)
            ? prev
            : resolved[0]?.id || "";
        });
      } catch {
        if (!active) return;
        setCourseKcs(cachedKcs);
        setSelectedKcId((prev) => {
          if (initialKcId && cachedKcs.some((kc) => kc.id === initialKcId)) {
            return initialKcId;
          }
          return cachedKcs.some((kc) => kc.id === prev)
            ? prev
            : cachedKcs[0]?.id || "";
        });
      } finally {
        if (active) setIsLoadingKcs(false);
      }
    };

    void loadKcs();
    return () => {
      active = false;
    };
  }, [
    isOpen,
    targetCourseId,
    selectedCourseId,
    initialKcId,
    kcsByCourse,
    initialKnowledgeComponents,
  ]);

  // Animated stage timer while awaiting PDF/text generation
  useEffect(() => {
    if (!isSubmitting) return;
    const startedAt = Date.now();
    setElapsedMs(0);
    setProgressComplete(false);
    const timer = window.setInterval(() => {
      setElapsedMs(Date.now() - startedAt);
    }, 500);
    return () => window.clearInterval(timer);
  }, [isSubmitting]);

  if (!isOpen) return null;

  const applySelectedFile = (file: File) => {
    setErrorMsg(null);
    setShowTextFallbackCta(false);
    const check = validateInlineDocumentFile(file);
    if (!check.valid) {
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setErrorMsg(check.error || "Archivo no válido.");
      return;
    }
    setSelectedFile(file);
  };

  const clearSelectedFile = () => {
    setSelectedFile(null);
    setErrorMsg(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) applySelectedFile(file);
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (isSubmitting) return;
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isSubmitting && e.dataTransfer) {
      e.dataTransfer.dropEffect = "copy";
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (isSubmitting) return;
    const file = e.dataTransfer.files?.[0];
    if (file) applySelectedFile(file);
  };

  const usefulTextCount = sourceText.trim().replace(/\s+/g, "").length;
  const textValidation = validateSourceTextInput(sourceText);
  const parsedDifficulty = difficultyOption ? Number(difficultyOption) : undefined;
  const activeDifficultyMeta =
    DIFFICULTY_OPTIONS.find((opt) => opt.value === difficultyOption) ||
    DIFFICULTY_OPTIONS[0];
  const composedInstructions = composeTeacherGenerationInstructions({
    bloomLevel,
    questionFormat,
    optionCount,
    focusAreas,
    scopeHint,
    customInstructions: instructions,
  });
  const activeCustomizationCount =
    (bloomLevel !== "mixed" ? 1 : 0) +
    (questionFormat !== "single_choice" ? 1 : 0) +
    (questionFormat !== "true_false" && optionCount !== 4 ? 1 : 0) +
    focusAreas.length +
    (scopeHint.trim() ? 1 : 0) +
    (instructions.trim() ? 1 : 0);

  const toggleFocusArea = (id: PedagogicalFocusId) => {
    setFocusAreas((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const resetPedagogicalSettings = () => {
    setBloomLevel("mixed");
    setQuestionFormat("single_choice");
    setOptionCount(4);
    setFocusAreas([]);
    setScopeHint("");
    setInstructions("");
  };

  const fileExtBadge = selectedFile?.name.toLowerCase().endsWith(".pptx")
    ? "PPTX"
    : "PDF";

  const canSubmit =
    !isSubmitting &&
    Boolean(selectedKcId) &&
    (inputMode === "file" ? selectedFile !== null : textValidation.valid);

  const stages = inputMode === "file" ? FILE_STAGES : TEXT_STAGES;
  const activeStageIndex = progressComplete
    ? stages.length
    : inputMode === "file"
      ? elapsedMs < 1800
        ? 0
        : elapsedMs < 6000
          ? 1
          : 2
      : elapsedMs < 1200
        ? 0
        : elapsedMs < 4500
          ? 1
          : 2;

  const progressRatio = progressComplete
    ? 1
    : Math.min(0.92, 0.18 + 0.74 * (1 - Math.exp(-elapsedMs / 5500)));

  const statusHint = (() => {
    if (courses.length === 0) return "Falta cargar cursos";
    if (!selectedKcId) return "Falta elegir un tema (KC)";
    if (inputMode === "file" && !selectedFile) return "Adjunta un PDF o PPTX";
    if (inputMode === "text" && !textValidation.valid) {
      const missing = Math.max(0, MIN_SOURCE_TEXT_USEFUL_CHARS - usefulTextCount);
      return missing > 0
        ? `Faltan ${missing} caracteres útiles`
        : "Revisa la extensión del texto";
    }
    return `Listo: ${questionCount} preguntas · ${
      inputMode === "file" ? fileExtBadge : "Texto"
    }`;
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setShowTextFallbackCta(false);

    if (!selectedKcId) {
      setErrorMsg(
        "Selecciona un Componente de Conocimiento (KC) para vincular los borradores.",
      );
      return;
    }

    if (inputMode === "file") {
      if (!selectedFile) {
        setErrorMsg(
          "Selecciona un archivo PDF o PPTX (máx. 10 MB) antes de continuar.",
        );
        return;
      }
      const check = validateInlineDocumentFile(selectedFile);
      if (!check.valid) {
        setErrorMsg(check.error || "Archivo inválido.");
        return;
      }
    } else {
      const textCheck = validateSourceTextInput(sourceText);
      if (!textCheck.valid) {
        setErrorMsg(textCheck.error || "Texto curricular insuficiente.");
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const res =
        inputMode === "file" && selectedFile
          ? await contentGenerationApi.generateQuestionsFromFile({
              file: selectedFile,
              knowledgeComponentId: selectedKcId,
              courseId: targetCourseId || undefined,
              questionCount,
              difficulty: parsedDifficulty,
              instructions: composedInstructions,
            })
          : await contentGenerationApi.generateQuestionsFromText({
              knowledge_component_id: selectedKcId,
              course_id: targetCourseId || undefined,
              source_text: sourceText.trim(),
              question_count: questionCount,
              difficulty: parsedDifficulty,
              instructions: composedInstructions,
            });

      setProgressComplete(true);
      await onJobCreated(res.job.job_id, res);
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setSourceText("");
      resetPedagogicalSettings();
      onClose();
    } catch (err: unknown) {
      const code =
        typeof err === "object" && err !== null && "code" in err
          ? String((err as { code?: unknown }).code ?? "")
          : "";
      if (code === "EMPTY_OR_SCANNED_DOCUMENT" && inputMode === "file") {
        setShowTextFallbackCta(true);
      }
      setErrorMsg(formatInlineGenerationError(err));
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
      backdropClassName="p-3 sm:p-5 overflow-y-auto"
      panelClassName="rounded-3xl max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden my-auto"
    >
      {/* Modern Editorial Header */}
      <div className="shrink-0 px-5 sm:px-6 py-4 bg-gradient-to-r from-white via-teal-50/40 to-white border-b border-slate-200/80 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-nexo-sidebar to-nexo-primary flex items-center justify-center shadow-xs shrink-0">
            <Sparkles className="w-5 h-5 text-nexo-sidebar-accent" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2
              id={`${uid}-dialog-title`}
              className="text-base sm:text-lg font-bold tracking-tight text-slate-900 leading-tight"
            >
              Generar preguntas con IA
            </h2>
            <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5 truncate">
              Extracción segura en memoria · Revisión docente obligatoria
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={isSubmitting}
          className="inline-flex items-center justify-center min-h-[36px] min-w-[36px] text-slate-500 hover:text-slate-900 rounded-xl hover:bg-slate-100 transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary shrink-0"
          aria-label="Cerrar modal"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-5 sm:p-6 space-y-5">
          {/* Source Mode Segmented Switch (uses aria-pressed buttons) */}
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100/90 rounded-2xl border border-slate-200/70">
            <button
              type="button"
              aria-pressed={inputMode === "file"}
              disabled={isSubmitting}
              onClick={() => {
                setInputMode("file");
                setErrorMsg(null);
                setShowTextFallbackCta(false);
              }}
              className={`min-h-[40px] py-2 px-3 rounded-xl text-xs font-bold transition-[background-color,color,box-shadow,transform] duration-150 active:scale-[0.98] touch-manipulation flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                inputMode === "file"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <UploadCloud
                className={`w-3.5 h-3.5 ${
                  inputMode === "file" ? "text-nexo-primary" : "text-slate-500"
                }`}
                aria-hidden="true"
              />
              <span>Subir PDF / PPTX</span>
            </button>
            <button
              type="button"
              aria-pressed={inputMode === "text"}
              disabled={isSubmitting}
              onClick={() => {
                setInputMode("text");
                setErrorMsg(null);
                setShowTextFallbackCta(false);
              }}
              className={`min-h-[40px] py-2 px-3 rounded-xl text-xs font-bold transition-[background-color,color,box-shadow,transform] duration-150 active:scale-[0.98] touch-manipulation flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                inputMode === "text"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Type
                className={`w-3.5 h-3.5 ${
                  inputMode === "text" ? "text-nexo-primary" : "text-slate-500"
                }`}
                aria-hidden="true"
              />
              <span>Pegar texto curricular</span>
            </button>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-2xl space-y-2 nexo-backdrop-enter"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle
                  className="w-4 h-4 shrink-0 text-rose-600 mt-0.5"
                  aria-hidden="true"
                />
                <span className="leading-relaxed">{errorMsg}</span>
              </div>
              {showTextFallbackCta && (
                <div className="pl-6">
                  <button
                    type="button"
                    onClick={() => {
                      setInputMode("text");
                      setShowTextFallbackCta(false);
                    }}
                    className="text-[11px] font-bold text-teal-800 underline hover:text-teal-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded"
                  >
                    Cambiar a &ldquo;Pegar texto curricular&rdquo;
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Empty courses recovery state */}
          {courses.length === 0 && !isLoadingCourses && (
            <div className="p-3.5 bg-amber-50/80 border border-amber-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900">
              <div className="flex items-start gap-2">
                <AlertCircle
                  className="w-4 h-4 text-amber-700 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <p className="font-bold">No se encontraron cursos activos</p>
                  <p className="text-[11px] text-amber-800">
                    Verifica tu conexión o asigna temas desde{" "}
                    <Link
                      href="/teacher/courses"
                      onClick={onClose}
                      className="font-semibold underline hover:text-amber-950"
                    >
                      Cursos
                    </Link>
                    .
                  </p>
                </div>
              </div>
              {onRetryCourses && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onRetryCourses}
                  className="rounded-xl text-xs h-9 border-amber-300 bg-white text-amber-900 hover:bg-amber-100/70 gap-1.5 shrink-0 font-semibold"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  Reintentar carga
                </Button>
              )}
            </div>
          )}

          {/* Course + Knowledge Component Selectors */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label
                className="text-[11px] font-bold uppercase tracking-wider text-slate-700"
                htmlFor={`${uid}-course`}
              >
                Curso
              </label>
              <select
                id={`${uid}-course`}
                value={targetCourseId}
                disabled={isSubmitting || isLoadingCourses || courses.length === 0}
                onChange={(e) => setTargetCourseId(e.target.value)}
                className="w-full h-10 px-3 text-xs font-medium bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 disabled:bg-slate-50 disabled:text-slate-500"
              >
                {courses.length === 0 ? (
                  <option value="">
                    {isLoadingCourses
                      ? "Cargando cursos..."
                      : "Sin cursos disponibles"}
                  </option>
                ) : (
                  courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                className="text-[11px] font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1"
                htmlFor={`${uid}-kc`}
              >
                <BookOpen className="w-3 h-3 text-nexo-primary" aria-hidden="true" />
                <span>Componente (KC)</span>
              </label>
              <select
                id={`${uid}-kc`}
                value={selectedKcId}
                disabled={
                  isSubmitting || isLoadingKcs || courseKcs.length === 0
                }
                onChange={(e) => setSelectedKcId(e.target.value)}
                required
                className="w-full h-10 px-3 text-xs font-medium bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 disabled:bg-slate-50 disabled:text-slate-500"
              >
                <option value="">
                  {isLoadingKcs
                    ? "Cargando temas (KC)..."
                    : courseKcs.length === 0
                      ? courses.length === 0
                        ? "Primero carga un curso"
                        : "Sin KCs activos en el curso"
                      : "-- Seleccionar KC --"}
                </option>
                {courseKcs.map((kc) => (
                  <option key={kc.id} value={kc.id}>
                    {kc.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Input Source Area */}
          {inputMode === "file" ? (
            <div className="space-y-1.5">
              <label
                className="text-[11px] font-bold uppercase tracking-wider text-slate-700"
                htmlFor={`${uid}-file`}
              >
                Documento base (.pdf o .pptx, máx. 10 MB)
              </label>
              <input
                id={`${uid}-file`}
                ref={fileInputRef}
                type="file"
                accept=".pdf,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation"
                onChange={handleFileChange}
                disabled={isSubmitting}
                className="sr-only"
              />

              <div
                onDragEnter={handleDragEnter}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`nexo-dropzone rounded-2xl border-2 border-dashed p-5 sm:p-6 ${
                  isDragging
                    ? "nexo-dropzone-dragging border-nexo-primary bg-teal-50/70"
                    : selectedFile
                      ? "border-teal-500/80 bg-teal-50/30"
                      : "border-slate-200 bg-slate-50/50 hover:border-teal-400/80 hover:bg-teal-50/20"
                } ${isSubmitting ? "opacity-75 pointer-events-none" : ""}`}
              >
                {isDragging ? (
                  <div className="text-center py-2 space-y-2 pointer-events-none">
                    <div className="w-12 h-12 rounded-2xl bg-nexo-primary text-white flex items-center justify-center mx-auto shadow-sm nexo-dropzone-icon-float">
                      <UploadCloud className="w-6 h-6" aria-hidden="true" />
                    </div>
                    <p className="text-sm font-bold text-nexo-sidebar">
                      ¡Suelta tu documento aquí!
                    </p>
                    <p className="text-[11px] text-teal-800 font-medium">
                      Lo validaremos al instante sin almacenar el archivo
                    </p>
                  </div>
                ) : selectedFile ? (
                  <div className="nexo-file-chip-enter flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-nexo-sidebar to-nexo-primary text-white flex flex-col items-center justify-center shrink-0 shadow-2xs">
                        <FileText className="w-4 h-4 text-nexo-sidebar-accent" aria-hidden="true" />
                        <span className="text-[9px] font-extrabold tracking-wide leading-none mt-0.5">
                          {fileExtBadge}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <p
                          className="text-xs sm:text-sm font-bold text-slate-900 truncate"
                          title={selectedFile.name}
                        >
                          {selectedFile.name}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-slate-600">
                          <span className="tabular-nums font-medium">
                            {formatFileSize(selectedFile.size)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Listo para extraer
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isSubmitting}
                        onClick={() => fileInputRef.current?.click()}
                        className="rounded-xl text-xs h-9 border-slate-200 bg-white hover:bg-slate-50 font-semibold"
                      >
                        Cambiar
                      </Button>
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={clearSelectedFile}
                        aria-label="Quitar archivo seleccionado"
                        className="inline-flex items-center justify-center min-h-[36px] min-w-[36px] rounded-xl border border-slate-200 bg-white text-slate-600 hover:text-rose-700 hover:border-rose-200 hover:bg-rose-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
                        title="Quitar archivo"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="text-center space-y-3">
                    <div className="w-12 h-12 rounded-2xl bg-teal-50 border border-teal-100 text-nexo-primary flex items-center justify-center mx-auto">
                      <UploadCloud className="w-6 h-6" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-xs sm:text-sm font-bold text-slate-900">
                        Arrastra tu PDF o PPTX aquí
                      </p>
                      <p className="text-[11px] text-slate-600">
                        O selecciona un archivo desde tu equipo (no se almacena en el servidor)
                      </p>
                    </div>
                    <div>
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white border border-teal-300 px-4 min-h-[38px] text-xs font-bold text-nexo-primary hover:bg-teal-50 hover:border-nexo-primary active:scale-[0.98] transition-[background-color,border-color,transform] duration-150 touch-manipulation shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
                      >
                        <UploadCloud className="w-3.5 h-3.5" aria-hidden="true" />
                        Explorar archivos
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
                      {["PDF · PPTX", "Máx. 10 MB", "Hasta 30 págs."].map((chip) => (
                        <span
                          key={chip}
                          className="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-[10px] font-semibold text-slate-600"
                        >
                          {chip}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  className="text-[11px] font-bold uppercase tracking-wider text-slate-700"
                  htmlFor={`${uid}-source-text`}
                >
                  Texto curricular de referencia
                </label>
                <span
                  className={`text-[11px] font-semibold tabular-nums ${
                    usefulTextCount >= MIN_SOURCE_TEXT_USEFUL_CHARS
                      ? "text-teal-700"
                      : "text-slate-600"
                  }`}
                >
                  {usefulTextCount} / {MIN_SOURCE_TEXT_USEFUL_CHARS} mín. útiles (máx.{" "}
                  {MAX_SOURCE_TEXT_CHARS.toLocaleString("es-PE")})
                </span>
              </div>
              <textarea
                id={`${uid}-source-text`}
                value={sourceText}
                onChange={(e) => setSourceText(e.target.value)}
                disabled={isSubmitting}
                rows={5}
                maxLength={MAX_SOURCE_TEXT_CHARS}
                placeholder="Pega aquí la lectura, resumen teórico o apuntes de clase sobre el tema seleccionado..."
                className="w-full text-xs sm:text-sm p-3.5 border border-slate-200 rounded-2xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 resize-y"
              />
            </div>
          )}

          {/* Tactile Controls: Question Count (1-10) + Difficulty + Bloom */}
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p
                    id={`${uid}-count-label`}
                    className="text-[11px] font-bold uppercase tracking-wider text-slate-700"
                  >
                    Cantidad de reactivos
                  </p>
                  <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white overflow-hidden">
                    <button
                      type="button"
                      disabled={isSubmitting || questionCount <= 1}
                      onClick={() =>
                        setQuestionCount((prev) => Math.max(1, prev - 1))
                      }
                      aria-label="Disminuir cantidad de preguntas"
                      className="inline-flex h-7 w-7 items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
                    >
                      <Minus className="w-3 h-3" aria-hidden="true" />
                    </button>
                    <span className="min-w-[28px] text-center text-xs font-extrabold text-nexo-sidebar tabular-nums">
                      {questionCount}
                    </span>
                    <button
                      type="button"
                      disabled={isSubmitting || questionCount >= 10}
                      onClick={() =>
                        setQuestionCount((prev) => Math.min(10, prev + 1))
                      }
                      aria-label="Aumentar cantidad de preguntas"
                      className="inline-flex h-7 w-7 items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
                    >
                      <Plus className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <div
                  role="group"
                  aria-labelledby={`${uid}-count-label`}
                  className="grid grid-cols-4 gap-1.5"
                >
                  {QUESTION_COUNT_OPTIONS.map((opt) => {
                    const isActive = questionCount === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={isActive}
                        disabled={isSubmitting}
                        onClick={() => setQuestionCount(opt.value)}
                        className={`min-h-[40px] rounded-xl border px-2 py-1.5 text-xs font-bold tabular-nums transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] touch-manipulation flex flex-col items-center justify-center leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                          isActive
                            ? "bg-nexo-primary border-nexo-primary text-white shadow-xs"
                            : "bg-white border-slate-200 text-slate-700 hover:border-teal-300 hover:bg-teal-50/40"
                        }`}
                      >
                        <span>{opt.label}</span>
                        {"tag" in opt && (
                          <span
                            className={`text-[9px] font-semibold ${
                              isActive ? "text-teal-100" : "text-teal-700"
                            }`}
                          >
                            {opt.tag}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-slate-500">
                  Elige cualquier cantidad del 1 al 10 con los botones rápidos o el contador.
                </p>
              </div>

              <div className="space-y-2">
                <p
                  id={`${uid}-diff-label`}
                  className="text-[11px] font-bold uppercase tracking-wider text-slate-700"
                >
                  Dificultad sugerida
                </p>
                <div
                  role="group"
                  aria-labelledby={`${uid}-diff-label`}
                  className="grid grid-cols-2 gap-1.5"
                >
                  {DIFFICULTY_OPTIONS.map((opt) => {
                    const isActive = difficultyOption === opt.value;
                    return (
                      <button
                        key={opt.value || "auto"}
                        type="button"
                        aria-pressed={isActive}
                        disabled={isSubmitting}
                        onClick={() => setDifficultyOption(opt.value)}
                        className={`min-h-[38px] rounded-xl border px-2.5 text-[11px] font-bold transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                          isActive
                            ? "bg-nexo-sidebar border-nexo-sidebar text-white shadow-2xs"
                            : "bg-white border-slate-200 text-slate-700 hover:border-teal-300 hover:bg-teal-50/40"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-slate-500">
                  {activeDifficultyMeta.description}
                </p>
              </div>
            </div>

            {/* Cognitive level (Bloom Taxonomy) */}
            <div className="space-y-2">
              <p
                id={`${uid}-bloom-label`}
                className="text-[11px] font-bold uppercase tracking-wider text-slate-700"
              >
                Nivel cognitivo (Taxonomía de Bloom)
              </p>
              <div
                role="group"
                aria-labelledby={`${uid}-bloom-label`}
                className="flex flex-wrap gap-1.5"
              >
                {BLOOM_OPTIONS.map((opt) => {
                  const isActive = bloomLevel === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={isActive}
                      disabled={isSubmitting}
                      onClick={() => setBloomLevel(opt.value)}
                      className={`min-h-[34px] rounded-full border px-3 text-[11px] font-semibold transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                        isActive
                          ? "bg-teal-50 border-nexo-primary text-nexo-sidebar shadow-2xs"
                          : "bg-white border-slate-200 text-slate-600 hover:border-teal-300 hover:text-slate-900"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Collapsible Rich Pedagogical Customization */}
          <details className="group rounded-2xl border border-slate-200/90 bg-slate-50/70 px-4 py-3">
            <summary className="cursor-pointer list-none flex items-center justify-between gap-2 text-xs font-bold text-slate-800 select-none py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded">
              <span className="flex flex-wrap items-center gap-2 min-w-0">
                <SlidersHorizontal
                  className="w-3.5 h-3.5 text-nexo-primary shrink-0"
                  aria-hidden="true"
                />
                <span>Personalización pedagógica</span>
                {activeCustomizationCount > 0 ? (
                  <span className="inline-flex items-center rounded-full bg-teal-100 text-nexo-sidebar px-2 py-0.5 text-[10px] font-bold tabular-nums">
                    {activeCustomizationCount}{" "}
                    {activeCustomizationCount === 1
                      ? "ajuste activo"
                      : "ajustes activos"}
                  </span>
                ) : (
                  <span className="text-[11px] font-normal text-slate-500">
                    (formato, alternativas, enfoque y alcance)
                  </span>
                )}
              </span>
              <ChevronDown
                className="w-4 h-4 text-slate-500 nexo-chevron group-open:rotate-180 shrink-0"
                aria-hidden="true"
              />
            </summary>

            <div className="pt-3.5 mt-3 border-t border-slate-200/80 space-y-4">
              {activeCustomizationCount > 0 && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={resetPedagogicalSettings}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-800 hover:text-nexo-primary-hover hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    Restablecer
                  </button>
                </div>
              )}

              {/* Question Format + Option Count */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="space-y-1.5">
                  <p
                    id={`${uid}-format-label`}
                    className="text-[11px] font-bold uppercase tracking-wider text-slate-700"
                  >
                    Tipo de pregunta
                  </p>
                  <div
                    role="group"
                    aria-labelledby={`${uid}-format-label`}
                    className="grid grid-cols-3 gap-1.5"
                  >
                    {QUESTION_FORMAT_OPTIONS.map((opt) => {
                      const isActive = questionFormat === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={isActive}
                          disabled={isSubmitting}
                          onClick={() => setQuestionFormat(opt.value)}
                          className={`min-h-[36px] rounded-xl border px-1.5 text-[11px] font-semibold leading-tight transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                            isActive
                              ? "bg-nexo-primary border-nexo-primary text-white"
                              : "bg-white border-slate-200 text-slate-700 hover:border-teal-300"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {questionFormat !== "true_false" && (
                  <div className="space-y-1.5">
                    <p
                      id={`${uid}-options-label`}
                      className="text-[11px] font-bold uppercase tracking-wider text-slate-700"
                    >
                      Alternativas por pregunta
                    </p>
                    <div
                      role="group"
                      aria-labelledby={`${uid}-options-label`}
                      className="grid grid-cols-3 gap-1.5"
                    >
                      {OPTION_COUNT_OPTIONS.map((opt) => {
                        const isActive = optionCount === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={isActive}
                            disabled={isSubmitting}
                            onClick={() => setOptionCount(opt.value)}
                            className={`min-h-[36px] rounded-xl border px-2 text-[11px] font-semibold tabular-nums transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                              isActive
                                ? "bg-nexo-sidebar border-nexo-sidebar text-white"
                                : "bg-white border-slate-200 text-slate-700 hover:border-teal-300"
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Pedagogical Focus Chips */}
              <div className="space-y-1.5">
                <p
                  id={`${uid}-focus-label`}
                  className="text-[11px] font-bold uppercase tracking-wider text-slate-700"
                >
                  Enfoque pedagógico
                </p>
                <div
                  role="group"
                  aria-labelledby={`${uid}-focus-label`}
                  className="flex flex-wrap gap-1.5"
                >
                  {FOCUS_AREA_OPTIONS.map((opt) => {
                    const isActive = focusAreas.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={isActive}
                        disabled={isSubmitting}
                        onClick={() => toggleFocusArea(opt.id)}
                        className={`min-h-[34px] rounded-full border px-3 text-[11px] font-semibold inline-flex items-center gap-1 transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                          isActive
                            ? "bg-nexo-primary border-nexo-primary text-white"
                            : "bg-white border-slate-200 text-slate-700 hover:border-teal-300 hover:bg-teal-50/40"
                        }`}
                      >
                        {isActive && (
                          <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
                        )}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Scope Hint */}
              <div className="space-y-1">
                <label
                  className="text-[11px] font-bold uppercase tracking-wider text-slate-700"
                  htmlFor={`${uid}-scope`}
                >
                  Páginas o sección específica (opcional)
                </label>
                <input
                  id={`${uid}-scope`}
                  type="text"
                  value={scopeHint}
                  disabled={isSubmitting}
                  maxLength={120}
                  onChange={(e) => setScopeHint(e.target.value)}
                  placeholder="Ej.: Págs. 3–7 o sección de ejercicios aplicados"
                  className="w-full h-9 px-3 text-xs bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>

              {/* Custom Teacher Instructions */}
              <div className="space-y-1">
                <label
                  className="text-[11px] font-bold uppercase tracking-wider text-slate-700"
                  htmlFor={`${uid}-instructions`}
                >
                  Indicaciones adicionales del docente (opcional)
                </label>
                <textarea
                  id={`${uid}-instructions`}
                  value={instructions}
                  disabled={isSubmitting}
                  rows={2}
                  maxLength={MAX_EFFECTIVE_INSTRUCTIONS_CHARS}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="Ej.: Evita preguntas memorísticas y usa situaciones cercanas a 5.° de secundaria..."
                  className="w-full p-2.5 text-xs bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 resize-none"
                />
              </div>

              {/* Live preview of composed prompt directive */}
              {composedInstructions && (
                <div className="rounded-xl border border-teal-200/80 bg-white px-3 py-2 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-teal-800">
                    <span>Directiva enviada a la IA</span>
                    <span className="tabular-nums text-slate-600">
                      {composedInstructions.length} /{" "}
                      {MAX_EFFECTIVE_INSTRUCTIONS_CHARS}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    {composedInstructions}
                  </p>
                </div>
              )}
            </div>
          </details>

          {/* Animated Multi-Stage Progress Tracker (GPU-composited) */}
          {isSubmitting && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-2xl border border-teal-200 bg-gradient-to-br from-teal-50/90 to-white p-4 space-y-3 nexo-file-chip-enter"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <Loader2
                    className="w-4 h-4 animate-spin text-nexo-primary shrink-0"
                    aria-hidden="true"
                  />
                  <p className="text-xs font-bold text-nexo-sidebar truncate">
                    {stages[Math.min(activeStageIndex, stages.length - 1)].title}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-[11px] font-bold text-teal-800 tabular-nums shrink-0">
                  <span>{formatElapsed(elapsedMs)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{Math.round(progressRatio * 100)}%</span>
                </div>
              </div>

              {/* GPU scaleX progress bar + shimmer */}
              <div className="h-2 rounded-full bg-teal-100 overflow-hidden relative">
                <div
                  className="h-full w-full origin-left transition-transform duration-500 ease-nexo-out bg-gradient-to-r from-nexo-primary to-nexo-primary rounded-full"
                  style={{ transform: `scaleX(${progressRatio})` }}
                />
                <div
                  aria-hidden="true"
                  className="nexo-progress-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/45 to-transparent"
                />
              </div>

              <ol className="space-y-1.5 pt-0.5">
                {stages.map((stage, idx) => {
                  const isDone = idx < activeStageIndex;
                  const isCurrent = idx === activeStageIndex;
                  return (
                    <li
                      key={stage.title}
                      className="flex items-start gap-2.5 text-[11px]"
                    >
                      <span
                        className={`mt-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full shrink-0 ${
                          isDone
                            ? "bg-emerald-600 text-white"
                            : isCurrent
                              ? "bg-teal-100 text-nexo-primary"
                              : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {isDone ? (
                          <Check className="w-2.5 h-2.5 stroke-[3]" aria-hidden="true" />
                        ) : isCurrent ? (
                          <span className="h-1.5 w-1.5 rounded-full bg-nexo-primary" />
                        ) : (
                          <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p
                          className={
                            isDone
                              ? "font-semibold text-emerald-800"
                              : isCurrent
                                ? "font-bold text-slate-900"
                                : "font-medium text-slate-500"
                          }
                        >
                          {stage.title}
                        </p>
                        {isCurrent && (
                          <p className="text-[10px] text-teal-700 leading-snug">
                            {stage.detail}
                          </p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 px-5 sm:px-6 py-3.5 bg-slate-50/90 border-t border-slate-200/80 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5">
          <p className="text-[11px] font-medium text-slate-600 truncate">
            {isSubmitting
              ? "Los borradores quedarán listos para tu revisión antes de publicarse."
              : statusHint}
          </p>

          <div className="flex items-center justify-end gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              disabled={isSubmitting}
              className="rounded-xl text-xs min-h-[38px]"
            >
              Cancelar
            </Button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="group nexo-ai-btn inline-flex items-center justify-center gap-1.5 rounded-xl min-h-[38px] px-4 text-xs font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary focus-visible:ring-offset-2"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Generando...</span>
                </>
              ) : (
                <>
                  <Sparkles
                    className={`w-3.5 h-3.5 transition-transform duration-200 ease-nexo-out ${
                      canSubmit
                        ? "text-nexo-sidebar-accent group-hover:rotate-12 group-hover:scale-110"
                        : "text-slate-500"
                    }`}
                    aria-hidden="true"
                  />
                  <span>Generar borradores IA</span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </AccessibleModal>
  );
}
