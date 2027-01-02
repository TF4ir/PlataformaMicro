"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useFieldArray, useForm } from "react-hook-form";
import { z } from "zod";
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Edit3,
  Eye,
  FileQuestion,
  FileText,
  Loader2,
  PlayCircle,
  Plus,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { AccessibleModal } from "@/components/ui/modal";
import {
  buildTeacherFlowHref,
  readStoredTeacherCourseId,
  writeStoredTeacherCourseId,
} from "@/lib/teacher-flow";
import { TeacherFlowStepper } from "@/components/teacher/teacher-flow-stepper";
import { SafeVideoEmbed } from "@/components/microcontent/safe-video-embed";
import { MicrocontentPreviewModal } from "@/components/teacher/microcontent-preview-modal";
import { extractErrorMessage } from "@/lib/api/learning";
import {
  createMicrocontent,
  getMicrocontent,
  listMicrocontents,
  parseMicrocontentBody,
  publishMicrocontent,
  updateMicrocontent,
  type MicrocontentDetailResponse,
  type MicrocontentListItem,
} from "@/lib/api/microcontents";
import {
  getTeacherCourses,
  type TeacherCourseDetail,
  type TeacherKCDetailItem,
} from "@/lib/api/teacher";
import { normalizeMicrocontentSections } from "@/lib/student-flow";
import {
  buildStructuredContentBody,
  parseVideoEmbedUrl,
  resolveMicrocontentVideoEmbed,
  validateMicrocontentAuthoringDraft,
  type MicrocontentAuthoringDraft,
} from "@/lib/video-embed";

const sectionSchema = z.object({
  navTitle: z.string().min(1, "Etiqueta corta requerida"),
  heading: z.string().min(2, "Título de sección requerido"),
  tag: z.string().default("Microlección"),
  lead: z.string().default(""),
  body: z.string().default(""),
  formula: z.string().optional(),
  durationMinutes: z.coerce.number().int().min(1).max(15).default(2),
});

const authoringSchema = z
  .object({
    courseId: z.string().min(1, "Selecciona una asignatura"),
    knowledgeComponentId: z.string().min(1, "Selecciona un componente de conocimiento"),
    title: z.string().trim().min(3, "El título debe tener al menos 3 caracteres").max(255),
    contentType: z.enum(["text_summary", "infographic_card", "concept_map"]),
    estimatedDurationMinutes: z.coerce
      .number()
      .int()
      .min(1, "Mínimo 1 minuto")
      .max(30, "Máximo 30 minutos"),
    summary: z.string().default(""),
    sections: z.array(sectionSchema).min(1, "Incluye al menos una sección estructurada"),
    videoUrl: z.string().optional(),
    videoDurationSeconds: z
      .union([z.coerce.number().int().min(1).max(600), z.literal(""), z.nan(), z.null()])
      .optional(),
  })
  .superRefine((values, ctx) => {
    const durationNum =
      typeof values.videoDurationSeconds === "number" &&
      Number.isFinite(values.videoDurationSeconds)
        ? values.videoDurationSeconds
        : null;

    const draft: MicrocontentAuthoringDraft = {
      knowledgeComponentId: values.knowledgeComponentId,
      title: values.title,
      contentType: values.contentType,
      estimatedDurationMinutes: values.estimatedDurationMinutes,
      summary: values.summary,
      sections: values.sections.map((s) => ({
        navTitle: s.navTitle,
        heading: s.heading,
        tag: s.tag,
        lead: s.lead,
        body: s.body,
        formula: s.formula,
        durationMinutes: s.durationMinutes,
      })),
      videoUrl: values.videoUrl,
      videoDurationSeconds: durationNum,
    };

    const result = validateMicrocontentAuthoringDraft(draft);
    if (!result.ok) {
      const videoCheck = parseVideoEmbedUrl(values.videoUrl, durationNum);
      if (!videoCheck.ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: videoCheck.error,
          path: ["videoUrl"],
        });
      } else {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: result.error,
          path: ["summary"],
        });
      }
    }
  });

type AuthoringFormValues = z.infer<typeof authoringSchema>;

interface FlatKCEntry {
  kc: TeacherKCDetailItem;
  courseId: string;
  courseName: string;
  unitTitle: string;
}

const CONTENT_TYPE_LABELS: Record<string, string> = {
  text_summary: "Resumen estructurado",
  infographic_card: "Ficha visual",
  concept_map: "Mapa conceptual",
};

function defaultSections(titleSeed = ""): AuthoringFormValues["sections"] {
  return [
    {
      navTitle: "Concepto clave",
      heading: titleSeed || "Idea fundamental",
      tag: "Fundamentos",
      lead: "",
      body: "",
      formula: "",
      durationMinutes: 2,
    },
  ];
}

function TeacherMicrocontentsWorkspace() {
  const searchParams = useSearchParams();
  const requestedCourseId = searchParams.get("courseId");
  const requestedKcId = searchParams.get("kcId");
  const requestedAction = searchParams.get("action");

  const [courses, setCourses] = useState<TeacherCourseDetail[]>([]);
  const [microcontents, setMicrocontents] = useState<MicrocontentListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    type: "success" | "error";
    text: string;
    nextStepHref?: string;
    nextStepLabel?: string;
  } | null>(null);

  // Filters
  const [courseFilter, setCourseFilter] = useState<string>(
    requestedCourseId || "all"
  );
  const [kcFilter, setKcFilter] = useState<string>("all");
  const [publishFilter, setPublishFilter] = useState<"all" | "published" | "draft">("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [handledInitialParams, setHandledInitialParams] = useState(false);

  // Editor modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MicrocontentDetailResponse | null>(null);
  const [loadingEditId, setLoadingEditId] = useState<string | null>(null);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [saveMode, setSaveMode] = useState<"draft" | "publish" | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);

  // Preview modal state
  const [previewState, setPreviewState] = useState<{
    open: boolean;
    title: string;
    courseName?: string | null;
    kcName?: string | null;
    estimatedDurationSeconds: number;
    contentBody: Record<string, unknown>;
    isPublished?: boolean;
  } | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);

  const flatKcs = useMemo<FlatKCEntry[]>(
    () =>
      courses.flatMap((c) =>
        (c.units ?? []).flatMap((u) =>
          (u.kcs ?? []).map((kc) => ({
            kc,
            courseId: c.course_id,
            courseName: c.name,
            unitTitle: u.title,
          }))
        )
      ),
    [courses]
  );

  const kcById = useMemo(
    () => new Map(flatKcs.map((entry) => [entry.kc.id, entry])),
    [flatKcs]
  );

  const missingContentKcs = useMemo(
    () =>
      flatKcs.filter((entry) => {
        const pubCount =
          typeof entry.kc.published_microcontents_count === "number"
            ? entry.kc.published_microcontents_count
            : microcontents.filter(
                (m) => m.knowledge_component_id === entry.kc.id && m.is_published
              ).length;
        return pubCount === 0;
      }),
    [flatKcs, microcontents]
  );

  const form = useForm<AuthoringFormValues>({
    resolver: zodResolver(authoringSchema),
    defaultValues: {
      courseId: "",
      knowledgeComponentId: "",
      title: "",
      contentType: "text_summary",
      estimatedDurationMinutes: 3,
      summary: "",
      sections: defaultSections(),
      videoUrl: "",
      videoDurationSeconds: "",
    },
  });

  const { fields, append, remove, move } = useFieldArray({
    control: form.control,
    name: "sections",
  });

  const watchCourseId = form.watch("courseId");
  const watchKcId = form.watch("knowledgeComponentId");
  const watchVideoUrl = form.watch("videoUrl");
  const watchVideoDuration = form.watch("videoDurationSeconds");
  const watchAll = form.watch();

  const kcsForSelectedCourse = useMemo(() => {
    if (!watchCourseId) return flatKcs;
    return flatKcs.filter((e) => e.courseId === watchCourseId);
  }, [flatKcs, watchCourseId]);

  const selectedKcEntry = watchKcId ? kcById.get(watchKcId) : undefined;

  const liveVideoPreview = useMemo(() => {
    const dur =
      typeof watchVideoDuration === "number" && Number.isFinite(watchVideoDuration)
        ? watchVideoDuration
        : null;
    return parseVideoEmbedUrl(watchVideoUrl, dur);
  }, [watchVideoUrl, watchVideoDuration]);

  const loadWorkspaceData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const isPublishedParam =
        publishFilter === "all" ? undefined : publishFilter === "published";
      const [crs, mcs] = await Promise.all([
        getTeacherCourses(),
        listMicrocontents({
          courseId: courseFilter !== "all" ? courseFilter : undefined,
          kcId: kcFilter !== "all" ? kcFilter : undefined,
          isPublished: isPublishedParam,
        }),
      ]);
      setCourses(crs);
      setMicrocontents(mcs);
    } catch (err: unknown) {
      setError(
        extractErrorMessage(err, "No se pudieron cargar tus cursos y microcontenidos.")
      );
    } finally {
      setLoading(false);
    }
  }, [courseFilter, kcFilter, publishFilter]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  const openCreateForKc = useCallback(
    (targetKcId?: string) => {
      const target =
        (targetKcId ? kcById.get(targetKcId) : undefined) ??
        (kcFilter !== "all" ? kcById.get(kcFilter) : undefined) ??
        (courseFilter !== "all"
          ? flatKcs.find((e) => e.courseId === courseFilter)
          : undefined) ??
        flatKcs[0];

      setEditingItem(null);
      setEditorError(null);
      form.reset({
        courseId: target?.courseId ?? "",
        knowledgeComponentId: target?.kc.id ?? "",
        title: target ? `Repaso: ${target.kc.name}` : "",
        contentType: "text_summary",
        estimatedDurationMinutes: 3,
        summary: "",
        sections: defaultSections(target?.kc.name ?? ""),
        videoUrl: "",
        videoDurationSeconds: "",
      });
      setEditorOpen(true);
    },
    [courseFilter, flatKcs, form, kcById, kcFilter]
  );

  // Preselect requested `?courseId=...`, `?kcId=...`, or `?action=new`
  useEffect(() => {
    if (handledInitialParams || courses.length === 0) return;

    if (requestedKcId && flatKcs.length > 0) {
      const match = kcById.get(requestedKcId);
      setHandledInitialParams(true);
      if (match) {
        setCourseFilter(match.courseId);
        writeStoredTeacherCourseId(match.courseId);
        setKcFilter(match.kc.id);
        openCreateForKc(match.kc.id);
      }
      return;
    }

    if (requestedCourseId && courses.some((c) => c.course_id === requestedCourseId)) {
      setCourseFilter(requestedCourseId);
      writeStoredTeacherCourseId(requestedCourseId);
      setHandledInitialParams(true);
      if (requestedAction === "new") {
        const firstInCourse = flatKcs.find((e) => e.courseId === requestedCourseId);
        openCreateForKc(firstInCourse?.kc.id);
      }
      return;
    }

    const storedId = readStoredTeacherCourseId();
    if (storedId && courses.some((c) => c.course_id === storedId)) {
      setCourseFilter(storedId);
    }
    setHandledInitialParams(true);
    if (requestedAction === "new") {
      openCreateForKc();
    }
  }, [
    courses,
    flatKcs,
    handledInitialParams,
    kcById,
    openCreateForKc,
    requestedAction,
    requestedCourseId,
    requestedKcId,
  ]);

  const openEditModal = async (id: string) => {
    try {
      setLoadingEditId(id);
      setEditorError(null);
      const detail = await getMicrocontent(id, "teacher");
      const parsedBody = parseMicrocontentBody(detail.content_body);
      const normalizedSections = normalizeMicrocontentSections(
        detail.content_body,
        detail.title,
        detail.estimated_duration_seconds
      );
      const embed = resolveMicrocontentVideoEmbed(detail);

      setEditingItem(detail);
      form.reset({
        courseId: detail.course_id ?? kcById.get(detail.knowledge_component_id)?.courseId ?? "",
        knowledgeComponentId: detail.knowledge_component_id,
        title: detail.title,
        contentType:
          detail.content_type === "infographic_card" ||
          detail.content_type === "concept_map"
            ? detail.content_type
            : "text_summary",
        estimatedDurationMinutes: Math.max(
          1,
          Math.ceil(detail.estimated_duration_seconds / 60)
        ),
        summary: typeof parsedBody.summary === "string" ? parsedBody.summary : "",
        sections: normalizedSections.map((sec) => ({
          navTitle: sec.navTitle,
          heading: sec.heading,
          tag: sec.tag || "Microlección",
          lead: sec.lead || "",
          body: sec.body || "",
          formula: sec.formula || "",
          durationMinutes: sec.durationMinutes > 0 ? sec.durationMinutes : 2,
        })),
        videoUrl: embed?.url ?? "",
        videoDurationSeconds:
          typeof embed?.duration_seconds === "number" ? embed.duration_seconds : "",
      });
      setEditorOpen(true);
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: extractErrorMessage(err, "No se pudo cargar el detalle del microcontenido."),
      });
    } finally {
      setLoadingEditId(null);
    }
  };

  const openSavedPreview = async (id: string) => {
    try {
      setLoadingPreviewId(id);
      const detail = await getMicrocontent(id, "teacher");
      setPreviewState({
        open: true,
        title: detail.title,
        courseName: detail.course_name,
        kcName: detail.knowledge_component_name,
        estimatedDurationSeconds: detail.estimated_duration_seconds,
        contentBody: detail.content_body,
        isPublished: detail.is_published,
      });
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: extractErrorMessage(err, "No se pudo abrir la vista previa."),
      });
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const openEditorPreview = () => {
    const values = form.getValues();
    const durationNum =
      typeof values.videoDurationSeconds === "number" &&
      Number.isFinite(values.videoDurationSeconds)
        ? values.videoDurationSeconds
        : null;
    const contentBody = buildStructuredContentBody({
      knowledgeComponentId: values.knowledgeComponentId,
      title: values.title,
      contentType: values.contentType,
      estimatedDurationMinutes: Number(values.estimatedDurationMinutes) || 3,
      summary: values.summary,
      sections: values.sections.map((s) => ({
        navTitle: s.navTitle,
        heading: s.heading,
        tag: s.tag,
        lead: s.lead,
        body: s.body,
        formula: s.formula,
        durationMinutes: Number(s.durationMinutes) || 2,
      })),
      videoUrl: values.videoUrl,
      videoDurationSeconds: durationNum,
    });
    setPreviewState({
      open: true,
      title: values.title || "Vista previa",
      courseName: selectedKcEntry?.courseName ?? null,
      kcName: selectedKcEntry?.kc.name ?? null,
      estimatedDurationSeconds: (Number(values.estimatedDurationMinutes) || 3) * 60,
      contentBody,
      isPublished: editingItem?.is_published ?? false,
    });
  };

  const submitForm = async (publishNow: boolean) => {
    const isValid = await form.trigger();
    if (!isValid) return;

    const values = form.getValues();
    const durationNum =
      typeof values.videoDurationSeconds === "number" &&
      Number.isFinite(values.videoDurationSeconds)
        ? values.videoDurationSeconds
        : null;
    const trimmedVideo = (values.videoUrl ?? "").trim();

    const contentBody = buildStructuredContentBody({
      knowledgeComponentId: values.knowledgeComponentId,
      title: values.title,
      contentType: values.contentType,
      estimatedDurationMinutes: values.estimatedDurationMinutes,
      summary: values.summary,
      sections: values.sections.map((s) => ({
        navTitle: s.navTitle,
        heading: s.heading,
        tag: s.tag,
        lead: s.lead,
        body: s.body,
        formula: s.formula,
        durationMinutes: s.durationMinutes,
      })),
      videoUrl: trimmedVideo,
      videoDurationSeconds: durationNum,
    });

    try {
      setSaveMode(publishNow ? "publish" : "draft");
      setEditorError(null);

      const targetCourseId =
        values.courseId ||
        kcById.get(values.knowledgeComponentId)?.courseId ||
        undefined;
      const questionsNextHref = buildTeacherFlowHref("/teacher/questions", {
        courseId: targetCourseId,
        kcId: values.knowledgeComponentId,
      });

      if (editingItem) {
        await updateMicrocontent(editingItem.id, {
          knowledge_component_id: values.knowledgeComponentId,
          title: values.title.trim(),
          content_type: values.contentType,
          content_body: contentBody,
          estimated_duration_seconds: values.estimatedDurationMinutes * 60,
          video_url: trimmedVideo,
          video_duration_seconds: trimmedVideo ? durationNum : null,
          is_published: publishNow ? true : editingItem.is_published,
        });
        setBanner({
          type: "success",
          text: publishNow
            ? "Microcontenido actualizado y publicado para tus estudiantes."
            : "Cambios guardados correctamente.",
          nextStepHref: publishNow ? questionsNextHref : undefined,
          nextStepLabel: publishNow
            ? "Siguiente paso: Crear preguntas para este tema"
            : undefined,
        });
      } else {
        await createMicrocontent({
          knowledge_component_id: values.knowledgeComponentId,
          title: values.title.trim(),
          content_type: values.contentType,
          content_body: contentBody,
          estimated_duration_seconds: values.estimatedDurationMinutes * 60,
          video_url: trimmedVideo || null,
          video_duration_seconds: trimmedVideo ? durationNum : null,
          is_published: publishNow,
        });
        setBanner({
          type: "success",
          text: publishNow
            ? "Microcontenido creado y publicado. Ya está activo para recomendaciones adaptativas."
            : "Borrador creado correctamente.",
          nextStepHref: publishNow ? questionsNextHref : undefined,
          nextStepLabel: publishNow
            ? "Siguiente paso: Crear preguntas para este tema"
            : undefined,
        });
      }

      setEditorOpen(false);
      await loadWorkspaceData();
    } catch (err: unknown) {
      setEditorError(
        extractErrorMessage(
          err,
          "No se pudo guardar el microcontenido. Verifica tus permisos y los campos ingresados."
        )
      );
    } finally {
      setSaveMode(null);
    }
  };

  const handlePublishExisting = async (id: string) => {
    try {
      setPublishingId(id);
      setBanner(null);
      const publishedItem = microcontents.find((m) => m.id === id);
      await publishMicrocontent(id);
      const nextHref = publishedItem
        ? buildTeacherFlowHref("/teacher/questions", {
            courseId:
              publishedItem.course_id ||
              kcById.get(publishedItem.knowledge_component_id)?.courseId ||
              (courseFilter !== "all" ? courseFilter : undefined),
            kcId: publishedItem.knowledge_component_id,
          })
        : undefined;
      setBanner({
        type: "success",
        text: "Microcontenido publicado correctamente. Ahora el motor adaptativo puede recomendarlo.",
        nextStepHref: nextHref,
        nextStepLabel: nextHref
          ? "Siguiente paso: Crear preguntas para este tema"
          : undefined,
      });
      await loadWorkspaceData();
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: extractErrorMessage(err, "No se pudo publicar este microcontenido."),
      });
    } finally {
      setPublishingId(null);
    }
  };

  const filteredMicrocontents = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return microcontents.filter((m) => {
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.knowledge_component_name.toLowerCase().includes(q) ||
        (m.course_name ?? "").toLowerCase().includes(q)
      );
    });
  }, [microcontents, searchTerm]);

  const filterKcs = useMemo(() => {
    if (courseFilter === "all") return flatKcs;
    return flatKcs.filter((e) => e.courseId === courseFilter);
  }, [courseFilter, flatKcs]);

  const activeFlowCourseId =
    courseFilter !== "all" ? courseFilter : courses[0]?.course_id;
  const scopedKcs =
    courseFilter !== "all"
      ? flatKcs.filter((e) => e.courseId === courseFilter)
      : flatKcs;
  const coveredKcsCount = scopedKcs.filter((entry) => {
    const pubCount =
      typeof entry.kc.published_microcontents_count === "number"
        ? entry.kc.published_microcontents_count
        : microcontents.filter(
            (m) => m.knowledge_component_id === entry.kc.id && m.is_published
          ).length;
    return pubCount > 0;
  }).length;

  return (
    <div className="space-y-6 pb-12">
      {/* 4-Step Authoring Flow Stepper */}
      <TeacherFlowStepper
        activeStep="microcontents"
        courseId={activeFlowCourseId}
        stepBadges={{
          courses: `${scopedKcs.length} temas`,
          microcontents: `${coveredKcsCount}/${scopedKcs.length} listos`,
        }}
      />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Microcontenidos
          </h1>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
            Crea, previsualiza y publica microlecciones con texto estructurado y video corto opcional.
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          onClick={() => openCreateForKc()}
          disabled={flatKcs.length === 0}
          className="bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold rounded-xl gap-2 shadow-xs min-h-[42px] px-4 text-xs"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          Nuevo microcontenido
        </Button>
      </div>

      {/* Feedback Banner with Guided Next-Step CTA */}
      {banner && (
        <div
          role={banner.type === "error" ? "alert" : "status"}
          aria-live="polite"
          className={
            banner.type === "error"
              ? "rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex flex-wrap items-center justify-between gap-3 nexo-toast-enter"
              : "rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-3 nexo-toast-enter"
          }
        >
          <div className="flex items-center gap-2.5 flex-1 min-w-[200px]">
            {banner.type === "error" ? (
              <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" aria-hidden="true" />
            )}
            <span>{banner.text}</span>
          </div>
          <div className="flex items-center gap-2">
            {banner.nextStepHref && banner.nextStepLabel && (
              <Button
                asChild
                size="sm"
                className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs gap-1.5 min-h-[36px]"
              >
                <Link href={banner.nextStepHref}>
                  <span>{banner.nextStepLabel}</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </Button>
            )}
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="p-1.5 rounded-md hover:bg-black/5 dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-ring"
              aria-label="Cerrar notificación"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex items-center gap-3"
        >
          <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Missing Published Microcontents Alert Strip */}
      <Card
        className={
          missingContentKcs.length > 0
            ? "rounded-3xl border-amber-300 bg-amber-50/50 p-5 space-y-3"
            : "rounded-3xl border-emerald-200 bg-emerald-50/40 p-5"
        }
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {missingContentKcs.length > 0 ? (
              <AlertCircle className="w-4 h-4 text-amber-700" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-700" />
            )}
            <h2 className="text-sm font-bold text-slate-900">
              {missingContentKcs.length > 0
                ? "KCs pendientes de microcontenido publicado"
                : "Cobertura completa de microcontenidos publicados"}
            </h2>
          </div>
          <Badge variant={missingContentKcs.length > 0 ? "warning" : "success"} className="text-[11px] w-fit">
            {missingContentKcs.length} KC(s) sin publicar
          </Badge>
        </div>

        {missingContentKcs.length > 0 ? (
          <div className="flex flex-wrap gap-2 pt-1">
            {missingContentKcs.map((entry) => (
              <button
                key={entry.kc.id}
                type="button"
                onClick={() => openCreateForKc(entry.kc.id)}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-amber-300 hover:bg-amber-100/70 text-xs font-medium text-slate-800 transition-colors"
              >
                <Plus className="w-3.5 h-3.5 text-amber-700" />
                <span>{entry.kc.name}</span>
                <span className="text-[10px] text-slate-500">({entry.courseName})</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="text-xs text-emerald-900/90">
            Todos los componentes de conocimiento de tus cursos cuentan con al menos una microlección publicada para el motor adaptativo.
          </p>
        )}
      </Card>

      {/* Filters Toolbar */}
      <Card className="rounded-3xl border-slate-200/80 bg-white p-4 sm:p-5 shadow-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-600 mb-1" htmlFor="mc-filter-course">Asignatura</label>
            <select id="mc-filter-course"
              value={courseFilter}
              onChange={(e) => {
                const next = e.target.value;
                setCourseFilter(next);
                setKcFilter("all");
                writeStoredTeacherCourseId(next === "all" ? null : next);
              }}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
            >
              <option value="all">Todas mis asignaturas</option>
              {courses.map((c) => (
                <option key={c.course_id} value={c.course_id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-600 mb-1" htmlFor="mc-filter-kc">Componente (KC)</label>
            <select id="mc-filter-kc"
              value={kcFilter}
              onChange={(e) => setKcFilter(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
            >
              <option value="all">Todos los KCs</option>
              {filterKcs.map((entry) => (
                <option key={entry.kc.id} value={entry.kc.id}>
                  {entry.kc.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-600 mb-1" htmlFor="mc-filter-status">Estado</label>
            <select id="mc-filter-status"
              value={publishFilter}
              onChange={(e) =>
                setPublishFilter(e.target.value as "all" | "published" | "draft")
              }
              className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
            >
              <option value="all">Todos</option>
              <option value="published">Publicados</option>
              <option value="draft">Borradores</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-600 mb-1" htmlFor="mc-filter-search">Buscar</label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-600 absolute left-3 top-1/2 -translate-y-1/2" />
              <input id="mc-filter-search"
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Título o tema..."
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
              />
            </div>
          </div>
        </div>
      </Card>

      {/* Catalog Table */}
      <Card className="rounded-3xl border-slate-200/80 shadow-xs bg-white overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3 animate-pulse">
            <div className="h-12 bg-slate-100 rounded-xl" />
            <div className="h-12 bg-slate-100 rounded-xl" />
            <div className="h-12 bg-slate-100 rounded-xl" />
          </div>
        ) : filteredMicrocontents.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <FileText className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-700">
              No hay microcontenidos que coincidan con los filtros seleccionados.
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={() => openCreateForKc()}
              disabled={flatKcs.length === 0}
              className="rounded-xl text-xs gap-2"
            >
              <Plus className="w-4 h-4" />
              Crear microcontenido
            </Button>
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredMicrocontents.map((mc) => {
                const kcMeta = kcById.get(mc.knowledge_component_id)?.kc;
                return (
                  <div key={mc.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-bold text-sm text-slate-900 leading-snug">
                          {mc.title}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {mc.course_name || "Curso"}
                          {mc.unit_title ? ` · ${mc.unit_title}` : ""}
                        </p>
                      </div>
                      <Badge
                        variant={mc.is_published ? "success" : "secondary"}
                        className="text-[10px] flex-shrink-0"
                      >
                        {mc.is_published ? "Publicado" : "Borrador"}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <Badge variant="lavender" className="text-[10px] normal-case tracking-normal font-semibold">
                        {mc.knowledge_component_name}
                      </Badge>
                      <Badge variant="outline" className="text-[10px]">
                        {CONTENT_TYPE_LABELS[mc.content_type] ?? mc.content_type}
                      </Badge>
                      {mc.has_video && (
                        <Badge variant="info" className="text-[10px] gap-1">
                          <PlayCircle className="w-3 h-3" aria-hidden="true" />
                          Video
                        </Badge>
                      )}
                      <span className="inline-flex items-center gap-1 text-slate-600 ml-auto tabular-nums">
                        <Clock className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                        {Math.ceil(mc.estimated_duration_seconds / 60)} min
                      </span>
                    </div>

                    {kcMeta && (
                      <p className="text-[11px] text-slate-500">
                        {(kcMeta.published_activities_count ?? 0) > 0
                          ? "Con cuestionario activo"
                          : "Cierre directo (sin cuestionario)"}
                      </p>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={loadingPreviewId === mc.id}
                        onClick={() => void openSavedPreview(mc.id)}
                        className="flex-1 min-h-[44px] text-xs text-teal-700 bg-teal-50/60 hover:bg-teal-100 rounded-xl gap-1"
                      >
                        {loadingPreviewId === mc.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        Ver
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={loadingEditId === mc.id}
                        onClick={() => void openEditModal(mc.id)}
                        className="flex-1 min-h-[44px] text-xs rounded-xl gap-1"
                      >
                        {loadingEditId === mc.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        Editar
                      </Button>

                      {!mc.is_published && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={publishingId === mc.id}
                          onClick={() => void handlePublishExisting(mc.id)}
                          className="flex-1 min-h-[44px] bg-nexo-primary hover:bg-nexo-primary-hover text-white text-xs rounded-xl gap-1"
                        >
                          {publishingId === mc.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                          ) : (
                            <Send className="w-3 h-3" aria-hidden="true" />
                          )}
                          Publicar
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-slate-600 uppercase font-bold tracking-wider text-[10px] bg-slate-50/70">
                  <th className="py-4 pl-6 pr-4">Microlección</th>
                  <th className="py-4 px-4">KC asociado</th>
                  <th className="py-4 px-4">Formato</th>
                  <th className="py-4 px-4">Duración</th>
                  <th className="py-4 px-4">Estado</th>
                  <th className="py-4 pr-6 pl-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMicrocontents.map((mc) => {
                  const kcMeta = kcById.get(mc.knowledge_component_id)?.kc;
                  return (
                    <tr key={mc.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-4 pl-6 pr-4">
                        <div className="flex items-start gap-3">
                          <div className="h-9 w-9 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center flex-shrink-0 mt-0.5">
                            <FileText className="w-4 h-4" />
                          </div>
                          <div>
                            <p className="font-bold text-slate-900">{mc.title}</p>
                            <p className="text-[11px] text-slate-500">
                              {mc.course_name || "Curso"}
                              {mc.unit_title ? ` · ${mc.unit_title}` : ""}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="py-4 px-4">
                        <p className="font-semibold text-teal-800">
                          {mc.knowledge_component_name}
                        </p>
                        {kcMeta && (
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            {(kcMeta.published_activities_count ?? 0) > 0
                              ? "Con cuestionario activo"
                              : "Cierre directo (sin quiz)"}
                          </p>
                        )}
                      </td>

                      <td className="py-4 px-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="outline" className="text-[10px]">
                            {CONTENT_TYPE_LABELS[mc.content_type] ?? mc.content_type}
                          </Badge>
                          {mc.has_video && (
                            <Badge variant="info" className="text-[10px] gap-1">
                              <PlayCircle className="w-3 h-3" />
                              Video
                            </Badge>
                          )}
                        </div>
                      </td>

                      <td className="py-4 px-4 text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-slate-600" />
                          {Math.ceil(mc.estimated_duration_seconds / 60)} min
                        </span>
                      </td>

                      <td className="py-4 px-4">
                        <Badge
                          variant={mc.is_published ? "success" : "secondary"}
                          className="text-[10px]"
                        >
                          {mc.is_published ? "Publicado" : "Borrador"}
                        </Badge>
                      </td>

                      <td className="py-4 pr-6 pl-4">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={loadingPreviewId === mc.id}
                            onClick={() => void openSavedPreview(mc.id)}
                            className="h-8 text-xs text-teal-700 hover:text-teal-900 gap-1"
                          >
                            {loadingPreviewId === mc.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                            Previsualizar
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={loadingEditId === mc.id}
                            onClick={() => void openEditModal(mc.id)}
                            className="h-8 text-xs rounded-lg gap-1"
                          >
                            {loadingEditId === mc.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Edit3 className="w-3.5 h-3.5" />
                            )}
                            Editar
                          </Button>

                          {!mc.is_published && (
                            <Button
                              type="button"
                              size="sm"
                              disabled={publishingId === mc.id}
                              onClick={() => void handlePublishExisting(mc.id)}
                              className="h-8 bg-nexo-primary hover:bg-nexo-primary-hover text-white text-xs rounded-lg gap-1"
                            >
                              {publishingId === mc.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Send className="w-3 h-3" />
                              )}
                              Publicar
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </Card>

      {/* Authoring / Edit Modal */}
      <AccessibleModal
        isOpen={editorOpen}
        onClose={() => setEditorOpen(false)}
        labelledBy="mc-editor-dialog-title"
        closeDisabled={saveMode !== null}
        backdropClassName="bg-slate-950/60"
        panelClassName="rounded-3xl w-full max-w-3xl max-h-[92vh] overflow-hidden flex flex-col"
      >
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-4">
              <div>
                <h2 id="mc-editor-dialog-title" className="text-lg font-bold text-slate-900">
                  {editingItem ? "Editar microcontenido" : "Crear microcontenido"}
                </h2>
                <p className="text-xs text-slate-600">
                  Texto estructurado obligatorio (3–5 min) con video corto embebido opcional.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="p-2 rounded-lg text-slate-600 hover:text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
                aria-label="Cerrar editor"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitForm(false);
              }}
              className="flex-1 overflow-y-auto overscroll-contain p-6 space-y-5 text-xs"
            >
              {editorError && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" />
                  <span>{editorError}</span>
                </div>
              )}

              {/* Course & KC selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="font-bold text-slate-700 block mb-1" htmlFor="mc-form-course">Asignatura</label>
                  <select id="mc-form-course"
                    {...form.register("courseId", {
                      onChange: (e) => {
                        const nextCourse = e.target.value;
                        const nextKcs = flatKcs.filter((k) => k.courseId === nextCourse);
                        if (nextKcs.length > 0) {
                          form.setValue("knowledgeComponentId", nextKcs[0].kc.id);
                        }
                      },
                    })}
                    className="w-full h-10 px-3 border border-slate-200 rounded-xl text-slate-800"
                  >
                    {courses.map((c) => (
                      <option key={c.course_id} value={c.course_id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1" htmlFor="mc-form-kc">
                    Componente de Conocimiento (KC)
                  </label>
                  <select id="mc-form-kc"
                    {...form.register("knowledgeComponentId")}
                    className="w-full h-10 px-3 border border-slate-200 rounded-xl text-slate-800"
                  >
                    {kcsForSelectedCourse.map((entry) => (
                      <option key={entry.kc.id} value={entry.kc.id}>
                        {entry.kc.name} ({entry.unitTitle})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Quiz Association Indicator */}
              {selectedKcEntry && (
                <div
                  className={
                    (selectedKcEntry.kc.published_activities_count ?? 0) > 0
                      ? "rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      : "rounded-2xl border border-slate-200 bg-slate-50 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  }
                >
                  <div className="space-y-0.5">
                    <p className="font-bold text-slate-800 flex items-center gap-1.5">
                      <ClipboardCheck className="w-4 h-4 text-teal-700" />
                      {(selectedKcEntry.kc.published_activities_count ?? 0) > 0
                        ? `Este KC ya tiene ${selectedKcEntry.kc.published_activities_count} actividad(es) publicada(s)`
                        : "Este KC aún no tiene cuestionario publicado asociado"}
                    </p>
                    <p className="text-[11px] text-slate-600">
                      {(selectedKcEntry.kc.published_activities_count ?? 0) > 0
                        ? "Al recomendar este repaso, el estudiante responderá un cuestionario breve (requires_quiz = true)."
                        : `Tiene ${selectedKcEntry.kc.questions_count} pregunta(s) activas. El repaso cerrará con lectura directa (requires_quiz = false) hasta que publiques una actividad.`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <Button asChild variant="outline" size="sm" className="h-8 text-[11px] gap-1">
                      <Link href="/teacher/questions">
                        <FileQuestion className="w-3.5 h-3.5" />
                        Preguntas
                      </Link>
                    </Button>
                    <Button asChild variant="outline" size="sm" className="h-8 text-[11px] gap-1">
                      <Link href="/teacher/activities">
                        <ClipboardCheck className="w-3.5 h-3.5" />
                        Cuestionarios
                      </Link>
                    </Button>
                  </div>
                </div>
              )}

              {/* Title, Content Type, Duration */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="font-bold text-slate-700 block mb-1" htmlFor="mc-form-title">
                    Título de la microlección
                  </label>
                  <input id="mc-form-title"
                    type="text"
                    {...form.register("title")}
                    placeholder="Ej. Síntesis esencial del tema"
                    className="w-full h-10 px-3 border border-slate-200 rounded-xl text-slate-800"
                  />
                  {form.formState.errors.title && (
                    <p className="text-[11px] text-rose-600 mt-1">
                      {form.formState.errors.title.message}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1" htmlFor="mc-form-format">Formato</label>
                    <select id="mc-form-format"
                      {...form.register("contentType")}
                      className="w-full h-10 px-2.5 border border-slate-200 rounded-xl text-slate-800"
                    >
                      <option value="text_summary">Resumen</option>
                      <option value="infographic_card">Ficha visual</option>
                      <option value="concept_map">Mapa conceptual</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1" htmlFor="mc-form-minutes">Minutos</label>
                    <input id="mc-form-minutes"
                      type="number"
                      min={1}
                      max={30}
                      {...form.register("estimatedDurationMinutes")}
                      className="w-full h-10 px-2.5 border border-slate-200 rounded-xl text-slate-800"
                    />
                  </div>
                </div>
              </div>

              {/* General Summary */}
              <div>
                <label className="font-bold text-slate-700 block mb-1" htmlFor="mc-form-summary">
                  Resumen introductorio (texto pedagógico)
                </label>
                <textarea id="mc-form-summary"
                  rows={2}
                  {...form.register("summary")}
                  placeholder="Resume en 2 o 3 líneas qué idea central reforzará el estudiante..."
                  className="w-full p-3 border border-slate-200 rounded-xl text-slate-800"
                />
                {form.formState.errors.summary && (
                  <p className="text-[11px] text-rose-600 mt-1">
                    {form.formState.errors.summary.message}
                  </p>
                )}
              </div>

              {/* Structured Sections */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Secciones de lectura estructurada ({fields.length})
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Cada sección aparece como paso guiado en el lector estudiantil.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                  onClick={() =>
                      append({
                        navTitle: `Paso ${fields.length + 1}`,
                        heading: "",
                        tag: "Profundización",
                        lead: "",
                        body: "",
                        formula: "",
                        durationMinutes: 2,
                      })
                    }
                    className="rounded-xl text-xs gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Agregar sección
                  </Button>
                </div>

                <div className="space-y-3">
                  {fields.map((fieldItem, idx) => (
                    <div
                      key={fieldItem.id}
                      className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-800">
                          Sección #{idx + 1}
                        </span>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={idx === 0}
                            onClick={() => move(idx, idx - 1)}
                            className="h-7 px-2"
                            aria-label="Subir sección"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={idx === fields.length - 1}
                            onClick={() => move(idx, idx + 1)}
                            className="h-7 px-2"
                            aria-label="Bajar sección"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </Button>
                          {fields.length > 1 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => remove(idx)}
                              className="h-7 px-2 text-rose-600 hover:text-rose-700"
                              aria-label="Eliminar sección"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="font-semibold text-slate-600 block mb-1" htmlFor={`section-${idx}-navTitle`}>
                            Etiqueta lateral
                          </label>
                          <input id={`section-${idx}-navTitle`}
                            type="text"
                            {...form.register(`sections.${idx}.navTitle`)}
                            className="w-full h-9 px-3 bg-white border border-slate-200 rounded-xl"
                          />
                        </div>
                        <div>
                          <label className="font-semibold text-slate-600 block mb-1" htmlFor={`section-${idx}-heading`}>
                            Encabezado
                          </label>
                          <input id={`section-${idx}-heading`}
                            type="text"
                            {...form.register(`sections.${idx}.heading`)}
                            className="w-full h-9 px-3 bg-white border border-slate-200 rounded-xl"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="font-semibold text-slate-600 block mb-1" htmlFor={`section-${idx}-tag`}>
                              Etiqueta
                            </label>
                            <input
                              id={`section-${idx}-tag`}
                              type="text"
                              {...form.register(`sections.${idx}.tag`)}
                              className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl"
                            />
                          </div>
                          <div>
                            <label className="font-semibold text-slate-600 block mb-1" htmlFor={`section-${idx}-duration`}>
                              Min
                            </label>
                            <input
                              id={`section-${idx}-duration`}
                              type="number"
                              min={1}
                              max={15}
                              {...form.register(`sections.${idx}.durationMinutes`)}
                              className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl"
                            />
                          </div>
                        </div>
                      </div>

                      <div>
                        <label className="font-semibold text-slate-600 block mb-1" htmlFor={`section-${idx}-lead`}>
                          Idea principal
                        </label>
                        <input id={`section-${idx}-lead`}
                          type="text"
                          {...form.register(`sections.${idx}.lead`)}
                          placeholder="Frase guía que introduce el concepto..."
                          className="w-full h-9 px-3 bg-white border border-slate-200 rounded-xl"
                        />
                      </div>

                      <div>
                        <label className="font-semibold text-slate-600 block mb-1" htmlFor={`section-${idx}-body`}>
                          Desarrollo / explicación clara
                        </label>
                        <textarea id={`section-${idx}-body`}
                          rows={3}
                          {...form.register(`sections.${idx}.body`)}
                          placeholder="Explicación breve, ejemplo aplicado o pasos concretos..."
                          className="w-full p-3 bg-white border border-slate-200 rounded-xl"
                        />
                      </div>

                      <div>
                        <label className="font-semibold text-slate-600 block mb-1" htmlFor={`section-${idx}-formula`}>
                          Fórmula o regla clave (opcional)
                        </label>
                        <input id={`section-${idx}-formula`}
                          type="text"
                          {...form.register(`sections.${idx}.formula`)}
                          placeholder="Ej. E = m · c²"
                          className="w-full h-9 px-3 bg-white border border-slate-200 rounded-xl font-mono"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Optional Short Video Embed */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      <PlayCircle className="w-4 h-4 text-nexo-primary" />
                      Video corto de apoyo (URL de YouTube o Vimeo)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Opcional. Solo URLs https:// de YouTube/youtu.be/Vimeo; se incrusta en modo sin cookies (`youtube-nocookie.com`).
                    </p>
                  </div>
                  {(watchVideoUrl ?? "").trim() !== "" && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                      form.setValue("videoUrl", "");
                      form.setValue("videoDurationSeconds", "");
                      }}
                      className="text-xs text-slate-600"
                    >
                      Quitar video
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <input
                      type="url"
                      {...form.register("videoUrl")}
                      placeholder="https://www.youtube.com/watch?v=... o https://vimeo.com/..."
                      className="w-full h-10 px-3 bg-white border border-slate-200 rounded-xl text-slate-800"
                    />
                  </div>
                  <div>
                    <input
                      type="number"
                      min={1}
                      max={600}
                      {...form.register("videoDurationSeconds")}
                      placeholder="Duración (seg, máx 600)"
                      className="w-full h-10 px-3 bg-white border border-slate-200 rounded-xl text-slate-800"
                    />
                  </div>
                </div>

                {form.formState.errors.videoUrl && (
                  <p className="text-[11px] text-rose-600">
                    {form.formState.errors.videoUrl.message}
                  </p>
                )}

                {!liveVideoPreview.ok && (watchVideoUrl ?? "").trim() !== "" && (
                  <p className="text-[11px] text-rose-600">{liveVideoPreview.error}</p>
                )}

                {liveVideoPreview.ok && liveVideoPreview.embed && (
                  <SafeVideoEmbed
                    videoEmbed={liveVideoPreview.embed}
                    title={watchAll.title || "Vista previa de video"}
                  />
                )}
              </div>

              {/* Footer Actions */}
              <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={openEditorPreview}
                  className="rounded-xl text-xs gap-1.5"
                >
                  <Eye className="w-4 h-4" />
                  Previsualizar lectura
                </Button>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setEditorOpen(false)}
                    className="rounded-xl text-xs"
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={saveMode !== null}
                    onClick={() => void submitForm(false)}
                    className="rounded-xl text-xs font-semibold"
                  >
                    {saveMode === "draft" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                    ) : null}
                    {editingItem ? "Guardar cambios" : "Guardar borrador"}
                  </Button>
                  {(!editingItem || !editingItem.is_published) && (
                    <Button
                      type="button"
                      disabled={saveMode !== null}
                      onClick={() => void submitForm(true)}
                      className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs font-semibold gap-1.5"
                    >
                      {saveMode === "publish" ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      {editingItem ? "Guardar y publicar" : "Crear y publicar"}
                    </Button>
                  )}
                </div>
              </div>
            </form>
      </AccessibleModal>

      {/* Student-Faithful Preview Modal */}
      {previewState && (
        <MicrocontentPreviewModal
          open={previewState.open}
          onClose={() => setPreviewState(null)}
          title={previewState.title}
          courseName={previewState.courseName}
          kcName={previewState.kcName}
          estimatedDurationSeconds={previewState.estimatedDurationSeconds}
          contentBody={previewState.contentBody}
          isPublished={previewState.isPublished}
        />
      )}
    </div>
  );
}

export default function TeacherMicrocontentsPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 space-y-4 animate-pulse">
          <div className="h-10 w-64 bg-slate-100 rounded-xl" />
          <div className="h-40 bg-slate-100 rounded-3xl" />
        </div>
      }
    >
      <TeacherMicrocontentsWorkspace />
    </Suspense>
  );
}
