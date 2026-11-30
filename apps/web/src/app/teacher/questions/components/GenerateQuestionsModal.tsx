"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  FileText,
  Loader2,
  Sparkles,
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
  formatInlineGenerationError,
  MAX_SOURCE_TEXT_CHARS,
  MIN_SOURCE_TEXT_USEFUL_CHARS,
  validateInlineDocumentFile,
  validateSourceTextInput,
} from "@/lib/document-upload";

interface GenerateQuestionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  courses: CourseItem[];
  selectedCourseId: string;
  initialKnowledgeComponents?: KnowledgeComponentItem[];
  onJobCreated: (
    jobId: string,
    result?: InlineGenerationJobResponse,
  ) => Promise<void> | void;
}

type InputMode = "file" | "text";

export function GenerateQuestionsModal({
  isOpen,
  onClose,
  courses,
  selectedCourseId,
  initialKnowledgeComponents = [],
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
  const [sourceText, setSourceText] = useState<string>("");
  const [questionCount, setQuestionCount] = useState<number>(5);
  const [difficultyOption, setDifficultyOption] = useState<string>("");
  const [instructions, setInstructions] = useState<string>("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showTextFallbackCta, setShowTextFallbackCta] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const defaultCourse = selectedCourseId || (courses.length > 0 ? courses[0].id : "");
    setTargetCourseId((prev) => prev || defaultCourse);
    setErrorMsg(null);
    setShowTextFallbackCta(false);
  }, [isOpen, selectedCourseId, courses]);

  useEffect(() => {
    if (!isOpen || !targetCourseId) return;

    let active = true;
    const loadKcs = async () => {
      setIsLoadingKcs(true);
      try {
        const items = await contentGenerationApi.getCourseKnowledgeComponents(targetCourseId);
        if (!active) return;
        setCourseKcs(items);
        setSelectedKcId((prev) =>
          items.some((kc) => kc.id === prev) ? prev : items[0]?.id || "",
        );
      } catch {
        if (!active) return;
        setCourseKcs([]);
        setSelectedKcId("");
      } finally {
        if (active) setIsLoadingKcs(false);
      }
    };

    void loadKcs();
    return () => {
      active = false;
    };
  }, [isOpen, targetCourseId]);

  if (!isOpen) return null;

  const applySelectedFile = (file: File) => {
    setErrorMsg(null);
    setShowTextFallbackCta(false);
    const check = validateInlineDocumentFile(file);
    if (!check.valid) {
      setSelectedFile(null);
      setErrorMsg(check.error || "Archivo no válido.");
      return;
    }
    setSelectedFile(file);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) applySelectedFile(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) applySelectedFile(file);
  };

  const usefulTextCount = sourceText.trim().replace(/\s+/g, "").length;
  const parsedDifficulty = difficultyOption ? Number(difficultyOption) : undefined;

  const canSubmit =
    !isSubmitting &&
    Boolean(selectedKcId) &&
    (inputMode === "file"
      ? selectedFile !== null
      : validateSourceTextInput(sourceText).valid);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setShowTextFallbackCta(false);

    if (!selectedKcId) {
      setErrorMsg("Selecciona un Componente de Conocimiento (KC) para vincular los borradores.");
      return;
    }

    if (inputMode === "file") {
      if (!selectedFile) {
        setErrorMsg("Selecciona un archivo PDF o PPTX (máx. 10 MB) antes de continuar.");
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
              instructions: instructions.trim() || undefined,
            })
          : await contentGenerationApi.generateQuestionsFromText({
              knowledge_component_id: selectedKcId,
              course_id: targetCourseId || undefined,
              source_text: sourceText.trim(),
              question_count: questionCount,
              difficulty: parsedDifficulty,
              instructions: instructions.trim() || undefined,
            });

      setSelectedFile(null);
      setSourceText("");
      setInstructions("");
      await onJobCreated(res.job.job_id, res);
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
      backdropClassName="overflow-y-auto"
      panelClassName="max-w-xl w-full overflow-hidden my-auto"
    >
      {/* Modal Header */}
      <div className="px-6 py-4 bg-gradient-to-r from-[#0B2D34] to-[#0A635F] text-white flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center">
            <Sparkles className="w-4 h-4 text-teal-300" aria-hidden="true" />
          </div>
          <div>
            <h2 id={`${uid}-dialog-title`} className="text-base font-bold leading-tight">
              Generar preguntas con IA
            </h2>
            <p className="text-[11px] text-teal-100">
              Extracción segura en memoria • Revisión docente obligatoria
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={isSubmitting}
          className="text-teal-100 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          aria-label="Cerrar modal"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Source Mode Tabs */}
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => {
                setInputMode("file");
                setErrorMsg(null);
                setShowTextFallbackCta(false);
              }}
              className={`py-2 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                inputMode === "file"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <UploadCloud className="w-3.5 h-3.5 text-teal-700" />
              <span>Subir PDF / PPTX</span>
            </button>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => {
                setInputMode("text");
                setErrorMsg(null);
                setShowTextFallbackCta(false);
              }}
              className={`py-2 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                inputMode === "text"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Type className="w-3.5 h-3.5 text-teal-700" />
              <span>Pegar texto curricular</span>
            </button>
          </div>

          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-xl space-y-2">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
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
                    className="text-[11px] font-bold text-teal-800 underline hover:text-teal-950"
                  >
                    Cambiar a &ldquo;Pegar texto curricular&rdquo;
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Course + Knowledge Component Selectors */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-700" htmlFor={`${uid}-course`}>
                Curso
              </label>
              <select id={`${uid}-course`}
                value={targetCourseId}
                disabled={isSubmitting}
                onChange={(e) => setTargetCourseId(e.target.value)}
                className="w-full h-9 px-3 text-xs font-medium bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1" htmlFor={`${uid}-kc`}>
                <BookOpen className="w-3 h-3 text-teal-700" />
                <span>Componente (KC)</span>
              </label>
              <select id={`${uid}-kc`}
                value={selectedKcId}
                disabled={isSubmitting || isLoadingKcs}
                onChange={(e) => setSelectedKcId(e.target.value)}
                required
                className="w-full h-9 px-3 text-xs font-medium bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              >
                <option value="">
                  {isLoadingKcs
                    ? "Cargando KCs..."
                    : courseKcs.length === 0
                      ? "Sin KCs activos en el curso"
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
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-700" htmlFor={`${uid}-file`}>
                Documento base (.pdf o .pptx, máx. 10 MB)
              </label>
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleDrop}
                onClick={() => !isSubmitting && fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-2xl p-5 text-center transition-all ${
                  isSubmitting
                    ? "border-slate-200 bg-slate-50 cursor-wait opacity-70"
                    : selectedFile
                      ? "border-teal-500 bg-teal-50/30 cursor-pointer"
                      : "border-slate-200 hover:border-teal-400 hover:bg-slate-50/50 cursor-pointer"
                }`}
              >
                <input id={`${uid}-file`}
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation"
                  onChange={handleFileChange}
                  disabled={isSubmitting}
                  className="hidden"
                />

                {selectedFile ? (
                  <div className="flex items-center justify-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-teal-100 text-teal-700 flex items-center justify-center font-bold">
                      <FileText className="w-5 h-5" />
                    </div>
                    <div className="text-left">
                      <p className="text-xs sm:text-sm font-bold text-slate-900 truncate max-w-xs">
                        {selectedFile.name}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {(selectedFile.size / 1024 / 1024).toFixed(2)} MB • Listo para extraer (clic para cambiar)
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="w-11 h-11 rounded-2xl bg-teal-50 text-teal-600 flex items-center justify-center mx-auto">
                      <UploadCloud className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-xs sm:text-sm font-semibold text-slate-800">
                        Arrastra y suelta tu PDF o PPTX, o{" "}
                        <span className="text-teal-700 underline font-bold">
                          explora tus archivos
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        Hasta 30 páginas/diapositivas • El archivo binario no se almacena en el servidor
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-700" htmlFor={`${uid}-source-text`}>
                  Texto curricular de referencia
                </label>
                <span
                  className={`text-[11px] font-medium ${
                    usefulTextCount >= MIN_SOURCE_TEXT_USEFUL_CHARS
                      ? "text-teal-700"
                      : "text-slate-600"
                  }`}
                >
                  {usefulTextCount} / {MIN_SOURCE_TEXT_USEFUL_CHARS} mín. útiles (máx.{" "}
                  {MAX_SOURCE_TEXT_CHARS.toLocaleString("es-PE")})
                </span>
              </div>
              <textarea id={`${uid}-source-text`}
                value={sourceText}
                onChange={(e) => setSourceText(e.target.value)}
                disabled={isSubmitting}
                rows={5}
                maxLength={MAX_SOURCE_TEXT_CHARS}
                placeholder="Pega aquí la lectura, resumen teórico o apuntes de clase sobre el tema seleccionado..."
                className="w-full text-xs p-3 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 resize-y"
              />
            </div>
          )}

          {/* Question Count + Optional Difficulty */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-700" htmlFor={`${uid}-count`}>
                  Cantidad de reactivos
                </label>
                <span className="font-bold text-teal-700 text-xs">{questionCount}</span>
              </div>
              <input id={`${uid}-count`}
                type="range"
                min={1}
                max={10}
                value={questionCount}
                disabled={isSubmitting}
                onChange={(e) => setQuestionCount(parseInt(e.target.value, 10))}
                className="w-full accent-teal-600 cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-slate-600">
                <span>1</span>
                <span>5 (recomendado)</span>
                <span>10</span>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-700" htmlFor={`${uid}-difficulty`}>
                Dificultad sugerida (opcional)
              </label>
              <select id={`${uid}-difficulty`}
                value={difficultyOption}
                disabled={isSubmitting}
                onChange={(e) => setDifficultyOption(e.target.value)}
                className="w-full h-9 px-3 text-xs font-medium bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              >
                <option value="">Automática según material</option>
                <option value="0.3">Básica / Inicial (0.30)</option>
                <option value="0.5">Intermedia / Estándar (0.50)</option>
                <option value="0.8">Desafiante / Avanzada (0.80)</option>
              </select>
            </div>
          </div>

          {/* Optional Teacher Instructions */}
          <div className="space-y-1">
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-700" htmlFor={`${uid}-instructions`}>
              Indicaciones pedagógicas (opcional)
            </label>
            <input id={`${uid}-instructions`}
              type="text"
              value={instructions}
              disabled={isSubmitting}
              maxLength={1000}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Ej.: Prioriza interpretación de resultados y errores conceptuales frecuentes..."
              className="w-full h-9 px-3 text-xs bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>

          {/* Generation status banner */}
          {isSubmitting && (
            <div className="p-3 bg-teal-50 border border-teal-200 rounded-xl flex items-center gap-2.5 text-xs text-teal-900">
              <Loader2 className="w-4 h-4 animate-spin text-teal-700 shrink-0" />
              <div>
                <p className="font-bold">
                  {inputMode === "file"
                    ? "Extrayendo texto y redactando borradores IA..."
                    : "Redactando borradores IA desde tu texto..."}
                </p>
                <p className="text-[11px] text-teal-700">
                  Los borradores quedarán en cuarentena para que los revises antes de publicarlos.
                </p>
              </div>
            </div>
          )}

          {/* Action buttons */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              disabled={isSubmitting}
              className="rounded-xl text-xs"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!canSubmit}
              className="bg-[#0A635F] hover:bg-[#0B2D34] disabled:bg-slate-300 disabled:text-slate-500 text-white font-semibold rounded-xl text-xs gap-1.5 shadow-xs"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Generando...
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  Generar borradores IA
                </>
              )}
            </Button>
          </div>
        </form>
    </AccessibleModal>
  );
}
