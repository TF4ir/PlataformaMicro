"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  FileQuestion,
  FileText,
  Layers,
  Plus,
  RotateCw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  contentGenerationApi,
  type CanonicalQuestionItem,
  type ContentGenerationJob,
  type CourseItem,
  type KnowledgeComponentItem,
  type ManualQuestionCreateRequest,
  type ManualQuestionUpdateRequest,
  type QuestionDraftItem,
  type UpdateDraftPayload,
} from "@/lib/api/content-generation";
import { getTeacherCourses } from "@/lib/api/teacher";
import {
  getTabElementIds,
  resolveTabKeyboardNavigation,
} from "@/lib/a11y";
import { TEACHER_QUESTIONS_TABS } from "@/lib/teacher-analytics";
import {
  buildTeacherFlowHref,
  formatCitationMeta,
  getDifficultyMeta,
  partitionDraftsForReview,
  readStoredTeacherCourseId,
  writeStoredTeacherCourseId,
} from "@/lib/teacher-flow";
import { TeacherFlowStepper } from "@/components/teacher/teacher-flow-stepper";
import { MetricsCards, type QuestionMetricFilter } from "./components/MetricsCards";
import { QuestionEditorModal } from "./components/QuestionEditorModal";
import { GenerateQuestionsModal } from "./components/GenerateQuestionsModal";
import { ManualQuestionModal } from "./components/ManualQuestionModal";
import { RejectReasonDialog } from "./components/RejectReasonDialog";

type DraftFilterId = "pending" | "draft" | "edited" | "rejected";

function EditorialCitationCard({
  draft,
  jobFilename,
  onOpenContext,
}: {
  draft: QuestionDraftItem;
  jobFilename?: string | null;
  onOpenContext: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const citation = formatCitationMeta(draft.source_references, jobFilename);
  if (!citation) return null;

  return (
    <div className="rounded-xl border border-slate-200/80 border-l-[3px] border-l-nexo-primary bg-slate-50/90 px-3.5 py-2.5 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2 min-w-0">
          <FileText
            className="w-3.5 h-3.5 text-nexo-primary flex-shrink-0"
            aria-hidden="true"
          />
          <span
            className="font-semibold text-slate-700 truncate max-w-[180px] sm:max-w-[260px]"
            title={citation.filename}
          >
            {citation.filename}
          </span>
          <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700 whitespace-nowrap">
            {citation.locationLabel}
          </span>
          {citation.totalRefs > 1 && (
            <span className="text-[10px] font-medium text-slate-500 whitespace-nowrap">
              +{citation.totalRefs - 1} cita(s)
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenContext}
          className="text-[11px] font-semibold text-nexo-primary hover:text-nexo-primary-hover hover:underline whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded"
        >
          Ver contexto →
        </button>
      </div>

      <blockquote
        className={`font-display italic text-xs text-slate-700 leading-relaxed ${
          expanded ? "" : "line-clamp-2"
        }`}
      >
        &ldquo;{citation.snippet}&rdquo;
      </blockquote>

      {citation.isLong && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="text-[11px] font-semibold text-teal-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded"
        >
          {expanded ? "Ver menos" : "Leer más"}
        </button>
      )}
    </div>
  );
}

function CompactDiscardedRow({
  draft,
  jobFilename,
  onOpenEditor,
}: {
  draft: QuestionDraftItem;
  jobFilename?: string | null;
  onOpenEditor: (tab?: "preview" | "source") => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const shortReason = draft.rejection_reason?.trim() || "Sin motivo registrado";

  return (
    <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 overflow-hidden transition-colors duration-150">
      <div className="px-3.5 py-2.5 flex flex-wrap sm:flex-nowrap items-center gap-2.5 min-h-[52px]">
        <Badge
          variant="outline"
          className="bg-rose-50 text-rose-700 border-rose-200 text-[10px] font-bold uppercase shrink-0"
        >
          Descartada
        </Badge>

        <p
          className="text-xs font-medium text-slate-600 line-clamp-1 flex-1 min-w-[140px]"
          title={draft.question_text}
        >
          {draft.question_text}
        </p>

        <span
          className="text-[11px] text-rose-700 bg-white border border-rose-200/80 px-2.5 py-0.5 rounded-full max-w-[220px] truncate shrink-0"
          title={shortReason}
        >
          {shortReason}
        </span>

        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-lg px-2.5 min-h-[36px] text-xs font-semibold text-slate-700 hover:bg-slate-200/60 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
        >
          <span>{expanded ? "Ocultar" : "Ver detalle"}</span>
          <ChevronDown
            className={`w-3.5 h-3.5 nexo-chevron ${expanded ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </button>
      </div>

      {expanded && (
        <div className="border-t border-slate-200/80 bg-white px-4 py-3.5 space-y-3 nexo-backdrop-enter">
          <p className="text-xs font-semibold text-slate-800 leading-snug">
            {draft.question_text}
          </p>

          {draft.options && draft.options.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {draft.options.map((opt, idx) => (
                <div
                  key={idx}
                  className={`text-[11px] px-2.5 py-1.5 rounded-lg border flex items-center gap-2 ${
                    opt.is_correct
                      ? "bg-teal-50/60 border-teal-200 text-teal-900 font-medium"
                      : "bg-slate-50 border-slate-100 text-slate-600"
                  }`}
                >
                  <span className="font-mono text-[10px] font-bold text-slate-600">
                    {String.fromCharCode(65 + idx)}.
                  </span>
                  <span className="truncate flex-1">{opt.text}</span>
                </div>
              ))}
            </div>
          )}

          <EditorialCitationCard
            draft={draft}
            jobFilename={jobFilename}
            onOpenContext={() => onOpenEditor("source")}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
            <p className="text-rose-700">
              <strong>Motivo completo:</strong> {shortReason}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenEditor("preview")}
              className="rounded-xl text-xs h-8 font-semibold"
            >
              Ver en editor
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function TeacherQuestionsWorkspace() {
  const searchParams = useSearchParams();
  const paramCourseId = searchParams.get("courseId");
  const paramKcId = searchParams.get("kcId");

  // Navigation tabs: 'drafts' (cuarentena), 'bank' (canónico), 'jobs' (historial)
  const [activeTab, setActiveTab] = useState<"drafts" | "bank" | "jobs">("drafts");

  // Courses and KCs
  const [courses, setCourses] = useState<CourseItem[]>([]);
  const [isLoadingCourses, setIsLoadingCourses] = useState<boolean>(true);
  const [selectedCourseId, setSelectedCourseId] = useState<string>("");
  const [knowledgeComponents, setKnowledgeComponents] = useState<KnowledgeComponentItem[]>([]);
  const [kcsByCourse, setKcsByCourse] = useState<Record<string, KnowledgeComponentItem[]>>({});
  const kcsByCourseRef = useRef<Record<string, KnowledgeComponentItem[]>>({});
  const [selectedKcFilter, setSelectedKcFilter] = useState<string>(paramKcId || "all");

  // Search & Status filters (default strictly to "pending"!)
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [draftStatusFilter, setDraftStatusFilter] = useState<DraftFilterId>("pending");
  const [showDiscardedSection, setShowDiscardedSection] = useState<boolean>(false);

  // Data states
  const [jobs, setJobs] = useState<ContentGenerationJob[]>([]);
  const [drafts, setDrafts] = useState<QuestionDraftItem[]>([]);
  const [canonicalQuestions, setCanonicalQuestions] = useState<CanonicalQuestionItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [notification, setNotification] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  // Modals state
  const [isGenerateModalOpen, setIsGenerateModalOpen] = useState<boolean>(false);
  const [isManualModalOpen, setIsManualModalOpen] = useState<boolean>(false);
  const [editingCanonicalQuestion, setEditingCanonicalQuestion] =
    useState<CanonicalQuestionItem | null>(null);
  const [editingDraft, setEditingDraft] = useState<QuestionDraftItem | null>(null);
  const [editorInitialRightTab, setEditorInitialRightTab] = useState<
    "preview" | "source"
  >("preview");
  const [rejectingDraftId, setRejectingDraftId] = useState<string | null>(null);

  // Batch selection in drafts
  const [selectedDraftIds, setSelectedDraftIds] = useState<Set<string>>(new Set());

  const showToast = (type: "success" | "error", message: string) => {
    setNotification({ type, message });
    setTimeout(() => setNotification(null), 4000);
  };

  // 1. Initial Load: Courses (honoring ?courseId= then sessionStorage, with resilient fallback)
  const loadCourses = useCallback(async () => {
    setIsLoadingCourses(true);
    try {
      let courseList = await contentGenerationApi.getCourses();
      const fallbackKcsMap: Record<string, KnowledgeComponentItem[]> = {};

      if (courseList.length === 0) {
        try {
          const teacherCourses = await getTeacherCourses();
          courseList = teacherCourses.map((c) => ({
            id: c.course_id,
            code: c.code,
            name: c.name,
            description: c.description ?? null,
            is_active: c.is_active,
          }));
          for (const c of teacherCourses) {
            fallbackKcsMap[c.course_id] = (c.units || []).flatMap((u) =>
              (u.kcs || []).map((kc) => ({
                id: kc.id,
                name: kc.name,
                description: null,
                unit_id: u.id,
                unit_title: u.title,
                difficulty_prior: kc.difficulty_prior,
              }))
            );
          }
          if (Object.keys(fallbackKcsMap).length > 0) {
            kcsByCourseRef.current = {
              ...kcsByCourseRef.current,
              ...fallbackKcsMap,
            };
            setKcsByCourse(kcsByCourseRef.current);
          }
        } catch (fallbackErr) {
          console.error("Fallback loading teacher courses failed:", fallbackErr);
        }
      }

      setCourses(courseList);
      if (courseList.length > 0) {
        const storedId = readStoredTeacherCourseId();
        const preferred =
          (paramCourseId && courseList.some((c) => c.id === paramCourseId)
            ? paramCourseId
            : null) ||
          (storedId && courseList.some((c) => c.id === storedId)
            ? storedId
            : null) ||
          courseList[0].id;
        setSelectedCourseId(preferred);
        writeStoredTeacherCourseId(preferred);
      }
    } catch (err) {
      console.error("Error loading courses:", err);
    } finally {
      setIsLoadingCourses(false);
    }
  }, [paramCourseId]);

  useEffect(() => {
    void loadCourses();
  }, [loadCourses]);

  // Keep KC filter synced with ?kcId=
  useEffect(() => {
    if (paramKcId) {
      setSelectedKcFilter(paramKcId);
    }
  }, [paramKcId]);

  // 2. Load Knowledge Components when course changes (with fallback to cached/Supabase KCs)
  useEffect(() => {
    if (!selectedCourseId) return;
    writeStoredTeacherCourseId(selectedCourseId);
    let active = true;

    async function loadKcs() {
      try {
        let kcs = await contentGenerationApi.getCourseKnowledgeComponents(selectedCourseId);
        if (!active) return;

        if (kcs.length > 0) {
          kcsByCourseRef.current = {
            ...kcsByCourseRef.current,
            [selectedCourseId]: kcs,
          };
          setKcsByCourse(kcsByCourseRef.current);
        } else {
          const cached = kcsByCourseRef.current[selectedCourseId];
          if (cached && cached.length > 0) {
            kcs = cached;
          } else {
            try {
              const teacherCourses = await getTeacherCourses();
              if (!active) return;
              const nextMap: Record<string, KnowledgeComponentItem[]> = {
                ...kcsByCourseRef.current,
              };
              for (const c of teacherCourses) {
                nextMap[c.course_id] = (c.units || []).flatMap((u) =>
                  (u.kcs || []).map((kc) => ({
                    id: kc.id,
                    name: kc.name,
                    description: null,
                    unit_id: u.id,
                    unit_title: u.title,
                    difficulty_prior: kc.difficulty_prior,
                  }))
                );
              }
              kcsByCourseRef.current = nextMap;
              setKcsByCourse(nextMap);
              kcs = nextMap[selectedCourseId] || [];
            } catch (fallbackErr) {
              console.error("Fallback loading course KCs failed:", fallbackErr);
            }
          }
        }

        if (!active) return;
        setKnowledgeComponents(kcs);
        setSelectedKcFilter((prev) =>
          prev !== "all" && kcs.some((k) => k.id === prev) ? prev : "all"
        );
      } catch (err) {
        console.error("Error loading course KCs:", err);
      }
    }
    void loadKcs();
    return () => {
      active = false;
    };
  }, [selectedCourseId]);

  // 3. Load Main Data: Jobs, Drafts, and Canonical Questions
  const loadData = useCallback(async (isSilent = false) => {
    if (!isSilent) setIsLoading(true);
    else setIsRefreshing(true);

    try {
      const jobList = await contentGenerationApi.getJobs(selectedCourseId || undefined);
      setJobs(jobList);

      let allDrafts: QuestionDraftItem[] = [];
      for (const j of jobList) {
        try {
          const jobDrafts = await contentGenerationApi.getDraftsByJob(j.job_id);
          allDrafts = allDrafts.concat(jobDrafts);
        } catch (e) {
          console.debug(`Could not load drafts for job ${j.job_id}:`, e);
        }
      }
      setDrafts(allDrafts);

      const canon = await contentGenerationApi.getCanonicalQuestions(
        selectedCourseId || undefined
      );
      setCanonicalQuestions(canon);
    } catch (err) {
      console.error("Error loading question bank data:", err);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [selectedCourseId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // 4. Polling for in-flight jobs
  useEffect(() => {
    const hasActiveJobs = jobs.some(
      (j) => j.status === "queued" || j.status === "processing"
    );
    if (!hasActiveJobs) return;

    const interval = setInterval(() => {
      void loadData(true);
    }, 4000);

    return () => clearInterval(interval);
  }, [jobs, loadData]);

  const jobFilenameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const j of jobs) {
      if (j.job_id && j.original_filename) {
        map.set(j.job_id, j.original_filename);
      }
    }
    return map;
  }, [jobs]);

  // Handlers for Draft Operations
  const handleSaveDraft = async (draftId: string, payload: UpdateDraftPayload) => {
    const updated = await contentGenerationApi.updateDraft(draftId, payload);
    setDrafts((prev) => prev.map((d) => (d.id === draftId ? updated : d)));
    setEditingDraft(updated);
    showToast("success", "Borrador actualizado con éxito.");
  };

  const handleCreateManualQuestion = async (payload: ManualQuestionCreateRequest) => {
    await contentGenerationApi.createManualQuestion(payload);
    showToast("success", "Pregunta manual guardada en el banco institucional.");
    setActiveTab("bank");
    await loadData(true);
  };

  const handleUpdateCanonicalQuestion = async (
    questionId: string,
    payload: ManualQuestionUpdateRequest
  ) => {
    await contentGenerationApi.updateCanonicalQuestion(questionId, payload);
    showToast("success", "Pregunta del banco actualizada con éxito.");
    await loadData(true);
  };

  const handleApproveDraft = async (draftId: string, kcId?: string) => {
    try {
      await contentGenerationApi.approveDraft(draftId, {
        knowledge_component_id: kcId,
      });
      showToast("success", "Pregunta aprobada e incorporada al banco institucional.");
      await loadData(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error al aprobar la pregunta.";
      showToast("error", msg);
      throw err;
    }
  };

  const handleBatchApprove = async () => {
    if (selectedDraftIds.size === 0) return;
    const ids = Array.from(selectedDraftIds);

    const draftsByJob: Record<string, string[]> = {};
    for (const did of ids) {
      const d = drafts.find((item) => item.id === did);
      if (d) {
        if (!draftsByJob[d.generation_job_id]) draftsByJob[d.generation_job_id] = [];
        draftsByJob[d.generation_job_id].push(did);
      }
    }

    try {
      let approvedTotal = 0;
      for (const [jobId, jobDraftIds] of Object.entries(draftsByJob)) {
        const res = await contentGenerationApi.batchApproveDrafts(jobId, jobDraftIds);
        approvedTotal += res.approved_count;
      }
      setSelectedDraftIds(new Set());
      showToast("success", `Se aprobaron y publicaron ${approvedTotal} preguntas.`);
      await loadData(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error en aprobación por lote.";
      showToast("error", msg);
    }
  };

  const handleRejectConfirm = async (reason: string) => {
    if (!rejectingDraftId) return;
    try {
      const updated = await contentGenerationApi.rejectDraft(rejectingDraftId, reason);
      setDrafts((prev) => prev.map((d) => (d.id === rejectingDraftId ? updated : d)));
      setSelectedDraftIds((prev) => {
        const next = new Set(prev);
        next.delete(rejectingDraftId);
        return next;
      });
      showToast("success", "Borrador de pregunta descartado.");
      await loadData(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error al descartar la pregunta.";
      showToast("error", msg);
    } finally {
      setRejectingDraftId(null);
    }
  };

  // Filtered and partitioned drafts
  const selectedKcName =
    selectedKcFilter !== "all"
      ? knowledgeComponents.find((k) => k.id === selectedKcFilter)?.name || ""
      : "";

  const partitioned = useMemo(
    () =>
      partitionDraftsForReview(drafts, {
        searchTerm,
        kcId: selectedKcFilter,
        kcName: selectedKcName,
      }),
    [drafts, searchTerm, selectedKcFilter, selectedKcName]
  );

  const visibleDrafts =
    draftStatusFilter === "draft"
      ? partitioned.draftOnly
      : draftStatusFilter === "edited"
        ? partitioned.editedOnly
        : draftStatusFilter === "rejected"
          ? partitioned.rejected
          : partitioned.pending;

  // Canonical bank filtering
  const filteredCanonical = useMemo(
    () =>
      canonicalQuestions.filter((q) => {
        const query = searchTerm.trim().toLowerCase();
        const matchesSearch =
          !query ||
          q.question_text.toLowerCase().includes(query) ||
          q.knowledge_component_name.toLowerCase().includes(query);
        const matchesKc =
          selectedKcFilter === "all" || q.knowledge_component_id === selectedKcFilter;
        return matchesSearch && matchesKc;
      }),
    [canonicalQuestions, searchTerm, selectedKcFilter]
  );

  // Totals for MetricsCards (course-scoped)
  const canonicalCount = canonicalQuestions.length;
  const pendingDraftsCount = drafts.filter(
    (d) => d.status === "draft" || d.status === "edited"
  ).length;
  const activeJobsCount = jobs.filter(
    (j) => j.status === "queued" || j.status === "processing"
  ).length;
  const rejectedCount = drafts.filter((d) => d.status === "rejected").length;

  const activeMetric: QuestionMetricFilter =
    activeTab === "bank"
      ? "bank"
      : activeTab === "jobs"
        ? "jobs"
        : draftStatusFilter === "rejected"
          ? "rejected"
          : "pending";

  const handleSelectMetric = (metric: QuestionMetricFilter) => {
    if (metric === "bank") {
      setActiveTab("bank");
    } else if (metric === "jobs") {
      setActiveTab("jobs");
    } else if (metric === "rejected") {
      setActiveTab("drafts");
      setDraftStatusFilter("rejected");
    } else {
      setActiveTab("drafts");
      setDraftStatusFilter("pending");
    }
  };

  const openEditorForDraft = (
    draft: QuestionDraftItem,
    initialTab: "preview" | "source" = "preview"
  ) => {
    setEditorInitialRightTab(initialTab);
    setEditingDraft(draft);
  };

  const activitiesHref = buildTeacherFlowHref("/teacher/activities", {
    courseId: selectedCourseId,
  });

  return (
    <div className="space-y-6 pb-16">
      {/* Toast Notification */}
      {notification && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-xl text-xs font-semibold nexo-toast-enter ${
            notification.type === "success"
              ? "bg-emerald-800 text-white"
              : "bg-rose-800 text-white"
          }`}
        >
          {notification.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-300" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-300" aria-hidden="true" />
          )}
          <span>{notification.message}</span>
        </div>
      )}

      {/* 4-Step Authoring Flow Stepper */}
      <TeacherFlowStepper
        activeStep="questions"
        courseId={selectedCourseId}
        stepBadges={{
          questions:
            pendingDraftsCount > 0
              ? `${canonicalCount} aprob. · ${pendingDraftsCount} por revisar`
              : `${canonicalCount} aprobadas`,
        }}
      />

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Preguntas
          </h1>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5 flex flex-wrap items-center gap-1.5">
            <span>Revisa borradores, apruébalos y ármalos en</span>
            <Link
              href={activitiesHref}
              className="font-semibold text-nexo-primary hover:underline"
            >
              Cuestionarios →
            </Link>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void loadData(true)}
            disabled={isRefreshing}
            className="rounded-xl h-10 px-3 text-xs text-slate-600 hover:bg-slate-100"
            title="Recargar datos"
          >
            <RotateCw
              className={`w-3.5 h-3.5 mr-1.5 ${isRefreshing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Actualizar
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setEditingCanonicalQuestion(null);
              setIsManualModalOpen(true);
            }}
            className="rounded-xl h-10 px-3.5 text-xs border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Crear pregunta manual
          </Button>

          <button
            type="button"
            onClick={() => setIsGenerateModalOpen(true)}
            className="group nexo-ai-btn inline-flex items-center justify-center gap-2 rounded-xl h-10 px-4 text-xs font-bold text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary focus-visible:ring-offset-2"
          >
            <Sparkles
              className="w-4 h-4 text-nexo-sidebar-accent transition-transform duration-200 ease-nexo-out group-hover:rotate-12 group-hover:scale-110"
              aria-hidden="true"
            />
            <span>Generar con IA</span>
            <span className="hidden sm:inline-flex items-center rounded-md bg-white/15 border border-white/20 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-white/95">
              PDF · PPTX
            </span>
          </button>
        </div>
      </div>

      {/* Interactive Metrics Cards (single source of quick status filtering) */}
      <MetricsCards
        canonicalCount={canonicalCount}
        pendingDraftsCount={pendingDraftsCount}
        activeJobsCount={activeJobsCount}
        rejectedCount={rejectedCount}
        activeMetric={activeMetric}
        onSelectMetric={handleSelectMetric}
      />

      {/* Single Clean Filter Row (no duplicate subject folder grid) */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs">
        <div className="relative flex-1 w-full">
          <Search
            className="w-4 h-4 text-slate-600 absolute left-3.5 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            aria-label="Buscar preguntas por enunciado, tema o justificación"
            placeholder="Buscar por enunciado, tema o justificación…"
            className="w-full h-10 pl-10 pr-4 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-nexo-card focus:outline-none focus-visible:ring-2 focus-visible:ring-nexo-ring focus:border-nexo-primary transition-[background-color,border-color,box-shadow] duration-150 text-slate-800"
          />
        </div>

        <select
          aria-label="Seleccionar curso"
          value={selectedCourseId}
          disabled={isLoadingCourses}
          onChange={(e) => setSelectedCourseId(e.target.value)}
          className="h-10 px-3 text-xs font-semibold bg-white border border-slate-200 rounded-xl text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-600/30 w-full sm:w-auto min-w-[170px] disabled:opacity-60"
        >
          {courses.length === 0 ? (
            <option value="">
              {isLoadingCourses ? "Cargando cursos..." : "Sin cursos asignados"}
            </option>
          ) : (
            courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.code})
              </option>
            ))
          )}
        </select>

        <select
          aria-label="Filtrar por tema"
          value={selectedKcFilter}
          onChange={(e) => setSelectedKcFilter(e.target.value)}
          className="h-10 px-3 text-xs font-semibold bg-white border border-slate-200 rounded-xl text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-600/30 w-full sm:w-auto min-w-[180px]"
        >
          <option value="all">Todos los temas (KC)</option>
          {knowledgeComponents.map((kc) => (
            <option key={kc.id} value={kc.id}>
              {kc.name}
            </option>
          ))}
        </select>
      </div>

      {/* Navigation Tabs Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
        <div
          role="tablist"
          aria-label="Flujo de gestión de preguntas"
          className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1 overflow-x-auto max-w-full"
        >
          <button
            id={getTabElementIds("teacher-questions", "drafts").tabDomId}
            type="button"
            role="tab"
            aria-selected={activeTab === "drafts"}
            aria-controls={getTabElementIds("teacher-questions", "drafts").panelDomId}
            tabIndex={activeTab === "drafts" ? 0 : -1}
            onClick={() => setActiveTab("drafts")}
            onKeyDown={(e) => {
              const { nextTabId, shouldPreventDefault } = resolveTabKeyboardNavigation({
                key: e.key,
                tabs: TEACHER_QUESTIONS_TABS,
                currentTabId: activeTab,
              });
              if (shouldPreventDefault) e.preventDefault();
              if (nextTabId) {
                setActiveTab(nextTabId);
                document
                  .getElementById(getTabElementIds("teacher-questions", nextTabId).tabDomId)
                  ?.focus();
              }
            }}
            className={`cursor-pointer whitespace-nowrap px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-[background-color,color,box-shadow] duration-150 flex items-center gap-2 min-h-[38px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
              activeTab === "drafts"
                ? "bg-white text-nexo-primary shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Borradores por revisar</span>
            {pendingDraftsCount > 0 && (
              <span className="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full font-bold tabular-nums">
                {pendingDraftsCount}
              </span>
            )}
          </button>

          <button
            id={getTabElementIds("teacher-questions", "bank").tabDomId}
            type="button"
            role="tab"
            aria-selected={activeTab === "bank"}
            aria-controls={getTabElementIds("teacher-questions", "bank").panelDomId}
            tabIndex={activeTab === "bank" ? 0 : -1}
            onClick={() => setActiveTab("bank")}
            onKeyDown={(e) => {
              const { nextTabId, shouldPreventDefault } = resolveTabKeyboardNavigation({
                key: e.key,
                tabs: TEACHER_QUESTIONS_TABS,
                currentTabId: activeTab,
              });
              if (shouldPreventDefault) e.preventDefault();
              if (nextTabId) {
                setActiveTab(nextTabId);
                document
                  .getElementById(getTabElementIds("teacher-questions", nextTabId).tabDomId)
                  ?.focus();
              }
            }}
            className={`cursor-pointer whitespace-nowrap px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-[background-color,color,box-shadow] duration-150 flex items-center gap-2 min-h-[38px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
              activeTab === "bank"
                ? "bg-white text-nexo-primary shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Banco aprobado</span>
            <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded-full font-bold tabular-nums">
              {canonicalCount}
            </span>
          </button>

          <button
            id={getTabElementIds("teacher-questions", "jobs").tabDomId}
            type="button"
            role="tab"
            aria-selected={activeTab === "jobs"}
            aria-controls={getTabElementIds("teacher-questions", "jobs").panelDomId}
            tabIndex={activeTab === "jobs" ? 0 : -1}
            onClick={() => setActiveTab("jobs")}
            onKeyDown={(e) => {
              const { nextTabId, shouldPreventDefault } = resolveTabKeyboardNavigation({
                key: e.key,
                tabs: TEACHER_QUESTIONS_TABS,
                currentTabId: activeTab,
              });
              if (shouldPreventDefault) e.preventDefault();
              if (nextTabId) {
                setActiveTab(nextTabId);
                document
                  .getElementById(getTabElementIds("teacher-questions", nextTabId).tabDomId)
                  ?.focus();
              }
            }}
            className={`cursor-pointer whitespace-nowrap px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-[background-color,color,box-shadow] duration-150 flex items-center gap-2 min-h-[38px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
              activeTab === "jobs"
                ? "bg-white text-nexo-primary shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Historial de trabajos</span>
            {activeJobsCount > 0 && (
              <span className="text-[10px] bg-teal-100 text-teal-800 px-1.5 py-0.5 rounded-full font-bold animate-pulse tabular-nums">
                {activeJobsCount} activos
              </span>
            )}
          </button>
        </div>

        {/* Batch approve action */}
        {activeTab === "drafts" && selectedDraftIds.size > 0 && (
          <Button
            type="button"
            size="sm"
            onClick={handleBatchApprove}
            className="bg-nexo-primary hover:bg-nexo-primary-hover text-white text-xs font-semibold rounded-xl gap-1.5 shadow-xs mb-1 min-h-[38px]"
          >
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
            Aprobar seleccionadas ({selectedDraftIds.size})
          </Button>
        )}
      </div>

      {/* =========================================================================
          TAB 1: BORRADORES POR REVISAR (Default: only pending; discarded compact)
         ========================================================================= */}
      {activeTab === "drafts" && (
        <div
          role="tabpanel"
          id={getTabElementIds("teacher-questions", "drafts").panelDomId}
          aria-labelledby={getTabElementIds("teacher-questions", "drafts").tabDomId}
          tabIndex={0}
          className="space-y-4 focus:outline-none"
        >
          {/* Wrapping status filter pills with live counts */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-600 font-semibold text-[11px] uppercase mr-1">
              Estado:
            </span>
            {(
              [
                { id: "pending", label: "Por revisar", count: partitioned.pending.length },
                { id: "draft", label: "Borrador IA", count: partitioned.draftOnly.length },
                { id: "edited", label: "Editadas", count: partitioned.editedOnly.length },
                { id: "rejected", label: "Descartadas", count: partitioned.rejected.length },
              ] as const
            ).map((st) => {
              const isSelected = draftStatusFilter === st.id;
              return (
                <button
                  type="button"
                  key={st.id}
                  aria-pressed={isSelected}
                  onClick={() => setDraftStatusFilter(st.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-[background-color,color,border-color,transform] duration-150 active:scale-[0.97] touch-manipulation border min-h-[36px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                    isSelected
                      ? "bg-nexo-primary text-white border-nexo-primary"
                      : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <span>{st.label}</span>
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.2 rounded-full tabular-nums ${
                      isSelected ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {st.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Drafts List */}
          {isLoading ? (
            <div className="p-12 text-center text-slate-600 text-xs font-medium space-y-2">
              <RotateCw className="w-6 h-6 animate-spin mx-auto text-teal-600" aria-hidden="true" />
              <p>Cargando borradores generados…</p>
            </div>
          ) : draftStatusFilter === "rejected" ? (
            partitioned.rejected.length === 0 ? (
              <div className="p-10 text-center bg-white border border-slate-200 rounded-2xl space-y-2">
                <Ban className="w-7 h-7 text-slate-500 mx-auto" aria-hidden="true" />
                <h3 className="text-sm font-bold text-slate-900">
                  No hay preguntas descartadas para este filtro
                </h3>
                <p className="text-xs text-slate-600 max-w-sm mx-auto">
                  Las preguntas que descartes aparecerán aquí en formato compacto para consulta o auditoría.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-slate-500 font-medium">
                  Vista compacta de {partitioned.rejected.length} pregunta(s) descartada(s). Haz clic en &ldquo;Ver detalle&rdquo; para inspeccionar alternativas o citas.
                </p>
                {partitioned.rejected.map((d) => (
                  <CompactDiscardedRow
                    key={d.id}
                    draft={d}
                    jobFilename={jobFilenameById.get(d.generation_job_id)}
                    onOpenEditor={(tab) => openEditorForDraft(d, tab ?? "preview")}
                  />
                ))}
              </div>
            )
          ) : visibleDrafts.length === 0 ? (
            <div className="p-12 text-center bg-white border border-slate-200 rounded-2xl space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-teal-50 text-teal-600 flex items-center justify-center mx-auto">
                <FileQuestion className="w-6 h-6" aria-hidden="true" />
              </div>
              <h3 className="text-sm font-bold text-slate-900">
                No hay borradores pendientes para el filtro actual
              </h3>
              <p className="text-xs text-slate-600 max-w-sm mx-auto">
                Sube una guía de clase o presentación PPTX con el botón &ldquo;Generar con IA (PDF/PPTX)&rdquo; o crea una pregunta manual.
              </p>
              <button
                type="button"
                onClick={() => setIsGenerateModalOpen(true)}
                className="group nexo-ai-btn inline-flex items-center justify-center gap-2 rounded-xl h-10 px-4 text-xs font-bold text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary focus-visible:ring-offset-2"
              >
                <Sparkles
                  className="w-3.5 h-3.5 text-nexo-sidebar-accent transition-transform duration-200 ease-nexo-out group-hover:rotate-12 group-hover:scale-110"
                  aria-hidden="true"
                />
                <span>Generar nuevo lote con IA</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {visibleDrafts.map((d) => {
                const isSelected = selectedDraftIds.has(d.id);
                const diffValue = d.difficulty || d.suggested_difficulty || 0.5;
                const diffMeta = getDifficultyMeta(diffValue);
                const jobFilename = jobFilenameById.get(d.generation_job_id);

                return (
                  <Card
                    key={d.id}
                    className={`rounded-2xl border p-4 sm:p-5 bg-white shadow-2xs hover:shadow-xs transition-[border-color,box-shadow,background-color] duration-150 ${
                      isSelected
                        ? "border-teal-500 ring-1 ring-teal-500/30 bg-teal-50/15"
                        : "border-slate-200/80 hover:border-teal-300"
                    }`}
                  >
                    <div className="flex flex-col md:flex-row md:items-start gap-3 md:gap-4">
                      {/* Header row on mobile combines checkbox + tags */}
                      <div className="flex-1 space-y-2.5 min-w-0">
                        <div className="flex items-start gap-2.5">
                          <label className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] -ml-2.5 -mt-2.5 -mb-2.5 cursor-pointer shrink-0">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              aria-label={`Seleccionar pregunta: ${d.question_text}`}
                              onChange={(e) => {
                                const newSet = new Set(selectedDraftIds);
                                if (e.target.checked) newSet.add(d.id);
                                else newSet.delete(d.id);
                                setSelectedDraftIds(newSet);
                              }}
                              className="w-4 h-4 rounded accent-nexo-primary focus:ring-teal-500 cursor-pointer"
                            />
                          </label>

                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 min-w-0">
                            <Badge
                              variant="outline"
                              className={`text-[10px] font-bold uppercase ${
                                d.status === "edited"
                                  ? "bg-sky-50 text-sky-800 border-sky-200"
                                  : "bg-amber-50 text-amber-800 border-amber-200"
                              }`}
                            >
                              {d.status === "edited" ? "Editada" : "Borrador IA"}
                            </Badge>

                            <Badge variant="lavender" className="text-[10px] normal-case tracking-normal font-semibold">
                              Tema: {d.suggested_kc_name}
                            </Badge>

                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${diffMeta.badgeClassName}`}
                            >
                              {diffMeta.label} · {diffValue.toFixed(2)}
                            </span>
                          </div>
                        </div>

                        {/* Question Stem */}
                        <h3 className="text-sm font-semibold text-slate-900 leading-snug">
                          {d.question_text}
                        </h3>

                        {/* Options preview: 1 col mobile, 2 cols tablet+ */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                          {d.options &&
                            d.options.map((opt, oIdx) => (
                              <div
                                key={oIdx}
                                className={`text-xs px-2.5 py-2 rounded-lg flex items-center gap-2 border ${
                                  opt.is_correct
                                    ? "bg-teal-50 text-teal-900 border-teal-200 font-medium"
                                    : "bg-slate-50 text-slate-600 border-slate-100"
                                }`}
                              >
                                <span className="font-mono text-[10px] font-bold text-slate-600 shrink-0">
                                  {String.fromCharCode(65 + oIdx)}.
                                </span>
                                <span className="truncate flex-1">{opt.text}</span>
                                {opt.is_correct && (
                                  <Check
                                    className="w-3.5 h-3.5 text-teal-700 shrink-0"
                                    aria-hidden="true"
                                  />
                                )}
                              </div>
                            ))}
                        </div>

                        {/* Refined Editorial Citation Card */}
                        <EditorialCitationCard
                          draft={d}
                          jobFilename={jobFilename}
                          onOpenContext={() => openEditorForDraft(d, "source")}
                        />
                      </div>

                      {/* Mobile-friendly bottom action bar / desktop right rail */}
                      <div className="grid grid-cols-[1fr_1fr_auto] gap-2 pt-3 border-t border-slate-100 md:border-t-0 md:pt-0 md:flex md:flex-col lg:flex-row md:items-center md:shrink-0">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => openEditorForDraft(d, "preview")}
                          className="rounded-xl text-xs min-h-[44px] md:min-h-[38px] border-slate-200 hover:bg-slate-50 font-semibold"
                        >
                          Revisar / Editar
                        </Button>

                        <Button
                          type="button"
                          size="sm"
                          onClick={() =>
                            void handleApproveDraft(
                              d.id,
                              d.knowledge_component_id || undefined
                            )
                          }
                          className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs min-h-[44px] md:min-h-[38px] font-semibold gap-1.5"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          Aprobar
                        </Button>

                        <button
                          type="button"
                          aria-label="Descartar borrador"
                          onClick={() => setRejectingDraftId(d.id)}
                          className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] md:min-h-[38px] md:min-w-[38px] text-slate-600 hover:text-rose-700 hover:bg-rose-50 transition-colors rounded-xl border border-slate-200 md:border-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary active:scale-[0.96] touch-manipulation"
                          title="Descartar borrador"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}

          {/* Collapsible compact Discarded section at bottom when viewing pending */}
          {draftStatusFilter !== "rejected" && partitioned.rejected.length > 0 && (
            <div className="pt-3 border-t border-slate-200/80 space-y-2.5">
              <button
                type="button"
                aria-expanded={showDiscardedSection}
                onClick={() => setShowDiscardedSection((prev) => !prev)}
                className="w-full flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/90 hover:bg-slate-100/80 px-4 min-h-[44px] text-xs font-semibold text-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
              >
                <span className="flex items-center gap-2">
                  <Ban className="w-4 h-4 text-rose-600" aria-hidden="true" />
                  <span>Descartadas ({partitioned.rejected.length})</span>
                  <span className="hidden sm:inline text-[11px] font-normal text-slate-500">
                    — Vista compacta para mantener limpia la revisión
                  </span>
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-600 nexo-chevron ${
                    showDiscardedSection ? "rotate-180" : ""
                  }`}
                  aria-hidden="true"
                />
              </button>

              {showDiscardedSection && (
                <div className="space-y-2 nexo-backdrop-enter">
                  {partitioned.rejected.map((d) => (
                    <CompactDiscardedRow
                      key={d.id}
                      draft={d}
                      jobFilename={jobFilenameById.get(d.generation_job_id)}
                      onOpenEditor={(tab) => openEditorForDraft(d, tab ?? "preview")}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* =========================================================================
          TAB 2: BANCO PUBLICADO (Canonical questions)
         ========================================================================= */}
      {activeTab === "bank" && (
        <div
          role="tabpanel"
          id={getTabElementIds("teacher-questions", "bank").panelDomId}
          aria-labelledby={getTabElementIds("teacher-questions", "bank").tabDomId}
          tabIndex={0}
          className="space-y-4 focus:outline-none"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">
              Preguntas aprobadas listas para armar cuestionarios en{" "}
              <Link
                href={activitiesHref}
                className="font-semibold text-teal-700 underline hover:text-teal-900"
              >
                Cuestionarios
              </Link>
              .
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditingCanonicalQuestion(null);
                  setIsManualModalOpen(true);
                }}
                className="rounded-xl text-xs h-9 font-semibold border-teal-200 text-teal-800 hover:bg-teal-50"
              >
                Crear pregunta manual
              </Button>
              <span className="text-xs font-bold text-slate-700 tabular-nums">
                {filteredCanonical.length} preguntas en el banco
              </span>
            </div>
          </div>

          {isLoading ? (
            <div className="p-12 text-center text-slate-600 text-xs">
              <RotateCw className="w-6 h-6 animate-spin mx-auto text-teal-600 mb-2" aria-hidden="true" />
              Cargando banco aprobado…
            </div>
          ) : filteredCanonical.length === 0 ? (
            <div className="p-12 text-center bg-white border border-slate-200 rounded-2xl space-y-2">
              <CheckCircle2 className="w-8 h-8 text-slate-500 mx-auto" aria-hidden="true" />
              <h4 className="text-sm font-bold text-slate-800">
                Aún no hay preguntas aprobadas en este curso
              </h4>
              <p className="text-xs text-slate-600 max-w-sm mx-auto">
                Revisa los borradores en la pestaña &ldquo;Borradores por revisar&rdquo; y apruébalos para incorporarlos aquí.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredCanonical.map((q) => {
                const diffMeta = getDifficultyMeta(q.difficulty);
                return (
                  <Card
                    key={q.id}
                    className="rounded-2xl border border-slate-200/80 p-4 sm:p-5 bg-white shadow-2xs hover:shadow-xs transition-[border-color,box-shadow] duration-150 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="lavender" className="text-[10px] normal-case tracking-normal font-semibold">
                          Tema: {q.knowledge_component_name}
                        </Badge>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${diffMeta.badgeClassName}`}
                        >
                          {diffMeta.label} · {q.difficulty.toFixed(2)}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {new Intl.DateTimeFormat("es-PE", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          }).format(new Date(q.created_at))}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        {q.source_draft_id ? (
                          <span className="text-[10px] font-medium text-slate-600 bg-slate-50 px-2 py-0.5 rounded-full border border-slate-200">
                            Origen: borrador IA
                          </span>
                        ) : (
                          <span className="text-[10px] font-medium text-teal-800 bg-teal-50 px-2 py-0.5 rounded-full border border-teal-200">
                            Autoría docente
                          </span>
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setEditingCanonicalQuestion(q);
                            setIsManualModalOpen(true);
                          }}
                          className="h-8 px-3 rounded-lg text-xs font-semibold border-slate-200 hover:bg-slate-50"
                        >
                          Editar
                        </Button>
                      </div>
                    </div>

                    <h3 className="text-sm font-bold text-slate-900 leading-snug">
                      {q.question_text}
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {q.options &&
                        q.options.map((opt, i) => (
                          <div
                            key={opt.id}
                            className={`text-xs px-3 py-2 rounded-lg flex items-center justify-between border ${
                              opt.is_correct
                                ? "bg-teal-50 text-teal-900 border-teal-200 font-semibold"
                                : "bg-slate-50 text-slate-600 border-slate-100"
                            }`}
                          >
                            <div className="flex items-center gap-2 truncate">
                              <span className="font-mono text-[10px] text-slate-600">
                                {String.fromCharCode(65 + i)}.
                              </span>
                              <span className="truncate">{opt.option_text}</span>
                            </div>
                            {opt.is_correct && (
                              <Check className="w-3.5 h-3.5 text-teal-600 shrink-0 ml-1" aria-hidden="true" />
                            )}
                          </div>
                        ))}
                    </div>

                    {q.explanation && (
                      <p className="text-[11px] text-slate-600 bg-slate-50/80 p-2.5 rounded-lg border border-slate-100">
                        <strong>Fundamento formativo:</strong> {q.explanation}
                      </p>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =========================================================================
          TAB 3: HISTORIAL DE TRABAJOS (Jobs Telemetry)
         ========================================================================= */}
      {activeTab === "jobs" && (
        <div
          role="tabpanel"
          id={getTabElementIds("teacher-questions", "jobs").panelDomId}
          aria-labelledby={getTabElementIds("teacher-questions", "jobs").tabDomId}
          tabIndex={0}
          className="space-y-4 focus:outline-none"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500">
              Registro histórico de materiales procesados para generar borradores.
            </p>
            <span className="text-xs font-bold text-slate-700 tabular-nums">
              {jobs.length} trabajos registrados
            </span>
          </div>

          {jobs.length === 0 ? (
            <div className="p-12 text-center bg-white border border-slate-200 rounded-2xl space-y-2">
              <Layers className="w-8 h-8 text-slate-500 mx-auto" aria-hidden="true" />
              <h4 className="text-sm font-bold text-slate-800">
                Aún no has generado trabajos de preguntas
              </h4>
              <p className="text-xs text-slate-600 max-w-sm mx-auto">
                Haz clic en &ldquo;Generar con IA (PDF/PPTX)&rdquo; para procesar tu primer material de clase.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {jobs.map((j) => (
                <Card
                  key={j.job_id}
                  className="rounded-2xl border border-slate-200/80 p-4 sm:p-5 bg-white shadow-2xs hover:shadow-xs transition-[border-color,box-shadow] duration-150"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant="outline"
                          className={`text-[10px] font-bold uppercase ${
                            j.status === "review_required"
                              ? "bg-amber-50 text-amber-800 border-amber-200"
                              : j.status === "processing"
                                ? "bg-sky-50 text-sky-800 border-sky-200 animate-pulse"
                                : j.status === "queued"
                                  ? "bg-slate-100 text-slate-700 border-slate-200"
                                  : j.status === "failed"
                                    ? "bg-rose-50 text-rose-700 border-rose-200"
                                    : "bg-emerald-50 text-emerald-700 border-emerald-200"
                          }`}
                        >
                          {j.status === "review_required"
                            ? "Revisión requerida"
                            : j.status === "processing"
                              ? "Procesando…"
                              : j.status === "queued"
                                ? "En cola"
                                : j.status === "failed"
                                  ? "Fallido"
                                  : j.status}
                        </Badge>

                        <span className="font-mono text-[11px] font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded truncate max-w-[260px]">
                          {j.original_filename}
                        </span>

                        <span className="text-[11px] text-slate-500 tabular-nums">
                          {(j.file_size_bytes / 1024 / 1024).toFixed(2)}&nbsp;MB
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                        <span>
                          Modelo:{" "}
                          <strong className="text-slate-700">
                            {j.provider} ({j.model_id})
                          </strong>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {new Intl.DateTimeFormat("es-PE", {
                            dateStyle: "medium",
                            timeStyle: "short",
                          }).format(new Date(j.created_at))}
                        </span>
                      </div>

                      {j.error_message && (
                        <p className="text-xs text-rose-700 bg-rose-50 p-2.5 rounded-lg border border-rose-200">
                          {j.error_message}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <div className="text-left sm:text-right">
                        <p className="text-xs font-bold text-slate-900 tabular-nums">
                          {j.drafts_count} borradores
                        </p>
                        <p className="text-[11px] text-slate-500">producidos</p>
                      </div>

                      {j.status === "review_required" && (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            setActiveTab("drafts");
                            setDraftStatusFilter("pending");
                          }}
                          className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs min-h-[38px] font-semibold gap-1.5"
                        >
                          Ver borradores
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Question Editor Modal (AI Drafts) */}
      <QuestionEditorModal
        isOpen={Boolean(editingDraft)}
        onClose={() => setEditingDraft(null)}
        draft={editingDraft}
        initialRightTab={editorInitialRightTab}
        sourceFilename={
          editingDraft ? jobFilenameById.get(editingDraft.generation_job_id) || null : null
        }
        currentIndex={
          editingDraft
            ? visibleDrafts.findIndex((d) => d.id === editingDraft.id)
            : undefined
        }
        totalDrafts={visibleDrafts.length}
        onNavigate={(direction) => {
          if (!editingDraft) return;
          const idx = visibleDrafts.findIndex((d) => d.id === editingDraft.id);
          if (idx === -1) return;
          const nextIdx =
            direction === "next"
              ? Math.min(visibleDrafts.length - 1, idx + 1)
              : Math.max(0, idx - 1);
          setEditingDraft(visibleDrafts[nextIdx]);
        }}
        knowledgeComponents={knowledgeComponents}
        onSave={handleSaveDraft}
        onApprove={handleApproveDraft}
        onReject={(draftId) => {
          setEditingDraft(null);
          setRejectingDraftId(draftId);
        }}
      />

      {/* Manual Question Create / Canonical Edit Modal */}
      <ManualQuestionModal
        isOpen={isManualModalOpen}
        onClose={() => {
          setIsManualModalOpen(false);
          setEditingCanonicalQuestion(null);
        }}
        canonicalQuestion={editingCanonicalQuestion}
        knowledgeComponents={knowledgeComponents}
        onCreate={handleCreateManualQuestion}
        onUpdate={handleUpdateCanonicalQuestion}
      />

      {/* Generate Questions Modal */}
      <GenerateQuestionsModal
        isOpen={isGenerateModalOpen}
        onClose={() => setIsGenerateModalOpen(false)}
        courses={courses}
        selectedCourseId={selectedCourseId}
        initialKnowledgeComponents={knowledgeComponents}
        kcsByCourse={kcsByCourse}
        initialKcId={selectedKcFilter !== "all" ? selectedKcFilter : undefined}
        isLoadingCourses={isLoadingCourses}
        onRetryCourses={() => void loadCourses()}
        onJobCreated={async (_newJobId, result) => {
          setActiveTab("drafts");
          setDraftStatusFilter("pending");
          showToast(
            "success",
            result?.message ||
              "Borradores generados y listos en la pestaña 'Borradores por revisar'."
          );
          await loadData(true);
        }}
      />

      {/* Reject Reason Dialog */}
      <RejectReasonDialog
        isOpen={Boolean(rejectingDraftId)}
        onClose={() => setRejectingDraftId(null)}
        onConfirm={handleRejectConfirm}
        questionStem={
          drafts.find((d) => d.id === rejectingDraftId)?.question_text || ""
        }
      />
    </div>
  );
}

export default function TeacherQuestionsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-6 pb-16 animate-pulse">
          <div className="h-14 bg-slate-100 rounded-2xl" />
          <div className="h-10 w-64 bg-slate-100 rounded-xl" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="h-20 bg-slate-100 rounded-2xl" />
            <div className="h-20 bg-slate-100 rounded-2xl" />
            <div className="h-20 bg-slate-100 rounded-2xl" />
            <div className="h-20 bg-slate-100 rounded-2xl" />
          </div>
          <div className="h-44 bg-slate-100 rounded-2xl" />
        </div>
      }
    >
      <TeacherQuestionsWorkspace />
    </Suspense>
  );
}
