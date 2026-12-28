"use client";

import React, { useEffect, useId, useState } from "react";
import {
  AlertCircle,
  Bookmark,
  CheckCircle2,
  Eye,
  PenLine,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AccessibleModal } from "@/components/ui/modal";
import {
  type CanonicalQuestionItem,
  type KnowledgeComponentItem,
  type ManualQuestionCreateRequest,
  type ManualQuestionUpdateRequest,
  type QuestionOptionDraft,
} from "@/lib/api/content-generation";

interface ManualQuestionModalProps {
  isOpen: boolean;
  onClose: () => void;
  canonicalQuestion?: CanonicalQuestionItem | null;
  knowledgeComponents: KnowledgeComponentItem[];
  onCreate: (payload: ManualQuestionCreateRequest) => Promise<void>;
  onUpdate: (questionId: string, payload: ManualQuestionUpdateRequest) => Promise<void>;
}

const DIFFICULTY_PRESETS = [
  { label: "Básica", display: "0.30", value: 0.3 },
  { label: "Intermedia", display: "0.50", value: 0.5 },
  { label: "Avanzada", display: "0.80", value: 0.8 },
];

function createDefaultOptions(): QuestionOptionDraft[] {
  return [
    { text: "", is_correct: true },
    { text: "", is_correct: false },
    { text: "", is_correct: false },
    { text: "", is_correct: false },
  ];
}

function validateManualQuestionForm(params: {
  knowledgeComponentId: string;
  questionText: string;
  explanation: string;
  options: QuestionOptionDraft[];
  difficulty: number;
}): string | null {
  if (!params.knowledgeComponentId) {
    return "Selecciona un Componente de Conocimiento (KC) para ubicar la pregunta en el banco.";
  }
  if (!params.questionText.trim()) {
    return "El enunciado de la pregunta no puede estar vacío.";
  }
  if (params.options.length < 2 || params.options.length > 6) {
    return "La pregunta debe tener entre 2 y 6 alternativas.";
  }
  const seen = new Set<string>();
  for (const opt of params.options) {
    const clean = opt.text.trim();
    if (!clean) {
      return "Ninguna alternativa puede quedar vacía.";
    }
    const normalized = clean.toLowerCase().replace(/\s+/g, " ");
    if (seen.has(normalized)) {
      return `Alternativa duplicada detectada: "${clean}".`;
    }
    seen.add(normalized);
  }
  const correctCount = params.options.filter((o) => o.is_correct).length;
  if (correctCount !== 1) {
    return `Debe marcar exactamente 1 alternativa como correcta (marcadas: ${correctCount}).`;
  }
  if (!params.explanation.trim()) {
    return "Ingresa la explicación o retroalimentación formativa para el estudiante.";
  }
  if (Number.isNaN(params.difficulty) || params.difficulty < 0 || params.difficulty > 1) {
    return "La dificultad debe estar entre 0.0 y 1.0.";
  }
  return null;
}

export function ManualQuestionModal({
  isOpen,
  onClose,
  canonicalQuestion,
  knowledgeComponents,
  onCreate,
  onUpdate,
}: ManualQuestionModalProps) {
  const uid = useId();
  const isEditMode = Boolean(canonicalQuestion);

  const [knowledgeComponentId, setKnowledgeComponentId] = useState<string>("");
  const [questionText, setQuestionText] = useState<string>("");
  const [options, setOptions] = useState<QuestionOptionDraft[]>(createDefaultOptions);
  const [explanation, setExplanation] = useState<string>("");
  const [difficulty, setDifficulty] = useState<number>(0.5);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    if (canonicalQuestion) {
      setKnowledgeComponentId(canonicalQuestion.knowledge_component_id);
      setQuestionText(canonicalQuestion.question_text);
      setExplanation(canonicalQuestion.explanation);
      setDifficulty(canonicalQuestion.difficulty ?? 0.5);
      setOptions(
        canonicalQuestion.options.length >= 2
          ? canonicalQuestion.options.map((o) => ({
              text: o.option_text,
              is_correct: o.is_correct,
            }))
          : createDefaultOptions(),
      );
    } else {
      setKnowledgeComponentId(knowledgeComponents[0]?.id || "");
      setQuestionText("");
      setExplanation("");
      setDifficulty(0.5);
      setOptions(createDefaultOptions());
    }
  }, [isOpen, canonicalQuestion, knowledgeComponents]);

  if (!isOpen) return null;

  const selectedKcName =
    knowledgeComponents.find((k) => k.id === knowledgeComponentId)?.name ||
    canonicalQuestion?.knowledge_component_name ||
    "KC por asignar";

  const handleMarkCorrect = (idx: number) => {
    setOptions((prev) => prev.map((opt, i) => ({ ...opt, is_correct: i === idx })));
  };

  const handleOptionTextChange = (idx: number, val: string) => {
    setOptions((prev) =>
      prev.map((opt, i) => (i === idx ? { ...opt, text: val } : opt)),
    );
  };

  const handleAddOption = () => {
    if (options.length >= 6) return;
    setOptions((prev) => [...prev, { text: "", is_correct: false }]);
  };

  const handleRemoveOption = (idx: number) => {
    if (options.length <= 2) return;
    setOptions((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      if (!next.some((o) => o.is_correct) && next.length > 0) {
        next[0] = { ...next[0], is_correct: true };
      }
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanedOptions = options.map((opt) => ({
      text: opt.text.trim(),
      is_correct: opt.is_correct,
    }));

    const validationError = validateManualQuestionForm({
      knowledgeComponentId,
      questionText,
      explanation,
      options: cleanedOptions,
      difficulty,
    });
    if (validationError) {
      setErrorMsg(validationError);
      return;
    }

    setIsSaving(true);
    try {
      if (canonicalQuestion) {
        await onUpdate(canonicalQuestion.id, {
          knowledge_component_id: knowledgeComponentId,
          question_text: questionText.trim(),
          options: cleanedOptions,
          explanation: explanation.trim(),
          difficulty,
        });
      } else {
        await onCreate({
          knowledge_component_id: knowledgeComponentId,
          question_text: questionText.trim(),
          options: cleanedOptions,
          explanation: explanation.trim(),
          difficulty,
          question_type: "multiple_choice",
        });
      }
      onClose();
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "No se pudo guardar la pregunta en el banco.",
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      labelledBy={`${uid}-dialog-title`}
      closeDisabled={isSaving}
      backdropClassName="p-3 sm:p-5 overflow-y-auto"
      panelClassName="rounded-3xl max-w-5xl w-full flex flex-col max-h-[92vh] overflow-hidden my-auto"
    >
        {/* Modern Editorial Header */}
        <div className="px-5 sm:px-6 py-4 bg-gradient-to-r from-white via-teal-50/40 to-white border-b border-slate-200/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-nexo-sidebar to-nexo-primary flex items-center justify-center shadow-xs shrink-0">
              <PenLine className="w-4 h-4 text-nexo-sidebar-accent" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 id={`${uid}-dialog-title`} className="text-base sm:text-lg font-bold tracking-tight text-slate-900 leading-tight">
                {isEditMode
                  ? "Editar pregunta del banco institucional"
                  : "Crear pregunta manual"}
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5 truncate">
                {isEditMode
                  ? "Los cambios se reflejarán en el banco canónico del curso."
                  : "Se publicará directamente en el banco del curso lista para Cuestionarios."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="inline-flex items-center justify-center min-h-[36px] min-w-[36px] text-slate-500 hover:text-slate-900 rounded-xl hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary shrink-0"
            aria-label="Cerrar modal"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 overflow-y-auto overscroll-contain">
            {/* Left Form */}
            <div className="lg:col-span-7 p-6 space-y-4 border-b lg:border-b-0 lg:border-r border-slate-200">
              {errorMsg && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-xl flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* KC + Difficulty */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1" htmlFor={`${uid}-kc`}>
                    <Bookmark className="w-3.5 h-3.5 text-teal-600" />
                    <span>Concepto (KC) *</span>
                  </label>
                  <select id={`${uid}-kc`}
                    value={knowledgeComponentId}
                    disabled={isSaving}
                    onChange={(e) => setKnowledgeComponentId(e.target.value)}
                    required
                    className="w-full h-9 px-3 text-xs font-medium bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  >
                    <option value="">-- Seleccionar KC --</option>
                    {knowledgeComponents.map((kc) => (
                      <option key={kc.id} value={kc.id}>
                        {kc.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <p
                    id={`${uid}-difficulty-label`}
                    className="text-[11px] font-bold uppercase tracking-wider text-slate-700"
                  >
                    Dificultad ({difficulty.toFixed(2)})
                  </p>
                  <div
                    role="group"
                    aria-labelledby={`${uid}-difficulty-label`}
                    className="grid grid-cols-3 gap-1.5"
                  >
                    {DIFFICULTY_PRESETS.map((dp) => {
                      const isActive = Math.abs(difficulty - dp.value) < 0.001;
                      return (
                        <button
                          key={dp.value}
                          type="button"
                          aria-pressed={isActive}
                          disabled={isSaving}
                          onClick={() => setDifficulty(dp.value)}
                          className={`min-h-[38px] px-2 rounded-xl border text-[11px] font-bold transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                            isActive
                              ? "bg-nexo-sidebar border-nexo-sidebar text-white shadow-2xs"
                              : "bg-white border-slate-200 text-slate-700 hover:border-teal-300 hover:bg-teal-50/40"
                          }`}
                        >
                          {dp.label} · {dp.display}
                        </button>
                      );
                    })}
                  </div>
                  {!DIFFICULTY_PRESETS.some((p) => Math.abs(p.value - difficulty) < 0.001) && (
                    <p className="text-[10px] font-medium text-teal-800">
                      Valor personalizado actual: {difficulty.toFixed(2)}
                    </p>
                  )}
                </div>
              </div>

              {/* Question Stem */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700" htmlFor={`${uid}-stem`}>
                  Enunciado de la pregunta *
                </label>
                <textarea id={`${uid}-stem`}
                  value={questionText}
                  disabled={isSaving}
                  onChange={(e) => setQuestionText(e.target.value)}
                  rows={3}
                  placeholder="Escribe aquí el enunciado claro y preciso para el estudiante..."
                  className="w-full text-xs sm:text-sm p-3 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 resize-y"
                />
              </div>

              {/* Options */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Alternativas ({options.length} / 6) *
                  </p>
                  {options.length < 6 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isSaving}
                      onClick={handleAddOption}
                      className="h-7 text-[11px] rounded-lg gap-1 border-slate-200"
                    >
                      <Plus className="w-3 h-3" aria-hidden="true" />
                      Añadir alternativa
                    </Button>
                  )}
                </div>

                <div className="space-y-2">
                  {options.map((opt, idx) => (
                    <div
                      key={idx}
                      className={`flex items-center gap-2.5 p-2.5 rounded-xl border transition-all ${
                        opt.is_correct
                          ? "bg-teal-50/70 border-teal-400"
                          : "bg-white border-slate-200"
                      }`}
                    >
                      <input
                        type="radio"
                        name="manual_correct_option"
                        checked={opt.is_correct}
                        disabled={isSaving}
                        onChange={() => handleMarkCorrect(idx)}
                        className="w-4 h-4 accent-teal-600 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
                        aria-label={`Marcar alternativa ${String.fromCharCode(65 + idx)} como correcta`}
                        title="Marcar como respuesta correcta"
                      />
                      <span className="font-mono text-xs font-bold text-slate-600 w-5 shrink-0">
                        {String.fromCharCode(65 + idx)}.
                      </span>
                      <input
                        type="text"
                        value={opt.text}
                        disabled={isSaving}
                        onChange={(e) => handleOptionTextChange(idx, e.target.value)}
                        aria-label={`Texto de la alternativa ${String.fromCharCode(65 + idx)}`}
                        placeholder={`Texto de la alternativa ${String.fromCharCode(65 + idx)}...`}
                        className="flex-1 text-xs sm:text-sm bg-transparent border-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary text-slate-900"
                      />
                      {opt.is_correct && (
                        <Badge className="bg-teal-600 hover:bg-teal-600 text-[10px] text-white shrink-0">
                          Correcta
                        </Badge>
                      )}
                      {options.length > 2 && (
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => handleRemoveOption(idx)}
                          className="text-slate-600 hover:text-rose-600 p-1 rounded-md"
                          title="Eliminar alternativa"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Explanation */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700" htmlFor={`${uid}-explanation`}>
                  Explicación formativa de la respuesta *
                </label>
                <textarea id={`${uid}-explanation`}
                  value={explanation}
                  disabled={isSaving}
                  onChange={(e) => setExplanation(e.target.value)}
                  rows={2}
                  placeholder="Explica por qué la alternativa seleccionada es correcta para retroalimentar al estudiante..."
                  className="w-full text-xs p-3 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 resize-none"
                />
              </div>
            </div>

            {/* Right Student Preview */}
            <div className="lg:col-span-5 bg-slate-50/70 p-6 space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-semibold uppercase tracking-wider text-[10px] flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5 text-teal-600" />
                  Vista previa estudiante
                </span>
                <span className="text-[10px] bg-teal-50 text-teal-800 font-bold px-2 py-0.5 rounded-full border border-teal-200">
                  KC: {selectedKcName}
                </span>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-2xs">
                <p className="text-sm font-semibold text-slate-900 leading-snug">
                  {questionText.trim() || "Aquí aparecerá el enunciado de tu pregunta..."}
                </p>

                <div className="space-y-2">
                  {options.map((opt, idx) => (
                    <div
                      key={idx}
                      className={`text-xs px-3 py-2 rounded-xl border flex items-center gap-2 ${
                        opt.is_correct
                          ? "bg-teal-50 text-teal-900 border-teal-300 font-semibold"
                          : "bg-slate-50 text-slate-700 border-slate-200"
                      }`}
                    >
                      <span className="font-mono text-[10px] text-slate-600">
                        {String.fromCharCode(65 + idx)}.
                      </span>
                      <span className="flex-1">
                        {opt.text.trim() || `Alternativa ${String.fromCharCode(65 + idx)}`}
                      </span>
                      {opt.is_correct && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      )}
                    </div>
                  ))}
                </div>

                {explanation.trim() && (
                  <div className="text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                    <span className="font-bold text-slate-900">Retroalimentación: </span>
                    {explanation.trim()}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSaving}
              onClick={onClose}
              className="rounded-xl text-xs"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isSaving}
              className="bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold rounded-xl text-xs gap-1.5 shadow-xs"
            >
              <Save className="w-3.5 h-3.5" />
              {isSaving
                ? "Guardando..."
                : isEditMode
                  ? "Guardar cambios"
                  : "Guardar en banco del curso"}
            </Button>
          </div>
        </form>
    </AccessibleModal>
  );
}
