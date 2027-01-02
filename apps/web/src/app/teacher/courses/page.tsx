"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  FileQuestion,
  FileText,
  GitBranch,
  Plus,
  Search,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AccessibleModal } from "@/components/ui/modal";
import {
  getTeacherCourses,
  type TeacherCourseDetail,
} from "@/lib/api/teacher";
import {
  learningApi,
  type CourseSectionItem,
  type KCRelationshipItem,
  type KCRelationshipTypeEnum,
  type StudyConditionEnum,
} from "@/lib/api/learning";
import {
  isControlStudyCondition,
  isoToLocalDateTimeInput,
  localDateTimeToIso,
  mapStudyConditionShortLabel,
} from "@/lib/study-condition";
import {
  buildTeacherFlowHref,
  getDifficultyMeta,
  readStoredTeacherCourseId,
  writeStoredTeacherCourseId,
} from "@/lib/teacher-flow";
import { TeacherFlowStepper } from "@/components/teacher/teacher-flow-stepper";

function TeacherCoursesWorkspace() {
  const searchParams = useSearchParams();
  const paramCourseId = searchParams.get("courseId");

  const [courses, setCourses] = useState<TeacherCourseDetail[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");

  // Pilot section config & KC relationships state (collapsed inside advanced settings)
  const [sectionsByCourse, setSectionsByCourse] = useState<
    Record<string, CourseSectionItem[]>
  >({});
  const [kcRelsByCourse, setKcRelsByCourse] = useState<
    Record<string, KCRelationshipItem[]>
  >({});
  const [editingSection, setEditingSection] = useState<CourseSectionItem | null>(
    null
  );
  const [editStudyCondition, setEditStudyCondition] =
    useState<StudyConditionEnum>("experimental");
  const [editPilotStart, setEditPilotStart] = useState("");
  const [editQuarantineStart, setEditQuarantineStart] = useState("");
  const [editQuarantineEnd, setEditQuarantineEnd] = useState("");
  const [savingSection, setSavingSection] = useState(false);
  const [sectionFeedback, setSectionFeedback] = useState<string | null>(null);

  const [kcRelCourseId, setKcRelCourseId] = useState<string | null>(null);
  const [relSourceId, setRelSourceId] = useState("");
  const [relTargetId, setRelTargetId] = useState("");
  const [relType, setRelType] = useState<KCRelationshipTypeEnum>("prerequisite");
  const [relFeedback, setRelFeedback] = useState<string | null>(null);
  const [savingRel, setSavingRel] = useState(false);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const crs = await getTeacherCourses();
      setCourses(crs);

      if (crs.length > 0) {
        const stored = readStoredTeacherCourseId();
        const preferred =
          (paramCourseId && crs.some((c) => c.course_id === paramCourseId)
            ? paramCourseId
            : null) ||
          (stored && crs.some((c) => c.course_id === stored) ? stored : null) ||
          crs[0].course_id;
        setSelectedCourseId((prev) =>
          prev && crs.some((c) => c.course_id === prev) ? prev : preferred
        );
        writeStoredTeacherCourseId(preferred);
      }

      const secEntries = await Promise.all(
        crs.map(async (c) => {
          const [secs, rels] = await Promise.all([
            learningApi.getCourseSections(c.course_id).catch(() => []),
            learningApi.listKCRelationships(c.course_id).catch(() => []),
          ]);
          return { courseId: c.course_id, secs, rels };
        })
      );
      const nextSecs: Record<string, CourseSectionItem[]> = {};
      const nextRels: Record<string, KCRelationshipItem[]> = {};
      for (const entry of secEntries) {
        nextSecs[entry.courseId] = entry.secs;
        nextRels[entry.courseId] = entry.rels;
      }
      setSectionsByCourse(nextSecs);
      setKcRelsByCourse(nextRels);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error al cargar cursos";
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [paramCourseId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (selectedCourseId) {
      writeStoredTeacherCourseId(selectedCourseId);
    }
  }, [selectedCourseId]);

  const openSectionModal = (sec: CourseSectionItem) => {
    setEditingSection(sec);
    setEditStudyCondition(sec.study_condition || "experimental");
    setEditPilotStart(isoToLocalDateTimeInput(sec.pilot_start_at));
    setEditQuarantineStart(isoToLocalDateTimeInput(sec.quarantine_start_at));
    setEditQuarantineEnd(isoToLocalDateTimeInput(sec.quarantine_end_at));
    setSectionFeedback(null);
  };

  const handleSaveSectionConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSection) return;
    setSectionFeedback(null);
    const qStartIso = localDateTimeToIso(editQuarantineStart);
    const qEndIso = localDateTimeToIso(editQuarantineEnd);
    if (qStartIso && qEndIso && Date.parse(qEndIso) <= Date.parse(qStartIso)) {
      setSectionFeedback("El cierre de cuarentena debe ser posterior al inicio.");
      return;
    }
    try {
      setSavingSection(true);
      await learningApi.updateSectionStudyConfig(editingSection.id, {
        study_condition: editStudyCondition,
        pilot_start_at: localDateTimeToIso(editPilotStart),
        quarantine_start_at: qStartIso,
        quarantine_end_at: qEndIso,
      });
      setEditingSection(null);
      await loadData();
    } catch (err: unknown) {
      setSectionFeedback(
        err instanceof Error
          ? err.message
          : "No se pudo guardar la configuración del piloto."
      );
    } finally {
      setSavingSection(false);
    }
  };

  const openKcRelModal = (course: TeacherCourseDetail) => {
    setKcRelCourseId(course.course_id);
    const courseKcs = (course.units ?? []).flatMap((u) => u.kcs ?? []);
    setRelSourceId(courseKcs[0]?.id || "");
    setRelTargetId(courseKcs[1]?.id || courseKcs[0]?.id || "");
    setRelType("prerequisite");
    setRelFeedback(null);
  };

  const handleCreateKcRel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!relSourceId || !relTargetId || relSourceId === relTargetId) {
      setRelFeedback("Selecciona dos temas distintos.");
      return;
    }
    try {
      setSavingRel(true);
      setRelFeedback(null);
      await learningApi.createKCRelationship({
        source_kc_id: relSourceId,
        target_kc_id: relTargetId,
        relationship_type: relType,
        strength: 1.0,
      });
      await loadData();
    } catch (err: unknown) {
      setRelFeedback(
        err instanceof Error ? err.message : "No se pudo registrar la relación."
      );
    } finally {
      setSavingRel(false);
    }
  };

  const handleDeleteKcRel = async (relId: string) => {
    try {
      await learningApi.deleteKCRelationship(relId);
      await loadData();
    } catch (err) {
      console.error("Error deleting KC relationship:", err);
    }
  };

  const activeCourse = useMemo(
    () =>
      courses.find((c) => c.course_id === selectedCourseId) || courses[0] || null,
    [courses, selectedCourseId]
  );

  const readinessStats = useMemo(() => {
    const allKcs = (activeCourse?.units ?? []).flatMap((u) => u.kcs ?? []);
    const totalKcs = allKcs.length;
    const withMicro = allKcs.filter(
      (k) => (k.published_microcontents_count ?? k.microcontents_count ?? 0) > 0
    ).length;
    const totalQuestions = allKcs.reduce(
      (acc, k) => acc + (k.questions_count ?? 0),
      0
    );
    return {
      totalKcs,
      withMicro,
      totalQuestions,
      publishedActivities: activeCourse?.published_activities_count ?? 0,
    };
  }, [activeCourse]);

  const query = searchTerm.trim().toLowerCase();
  const visibleUnits = useMemo(() => {
    if (!activeCourse) return [];
    const units = activeCourse.units ?? [];
    if (!query) return units;
    return units
      .map((u) => ({
        ...u,
        kcs: (u.kcs ?? []).filter(
          (k) =>
            k.name.toLowerCase().includes(query) ||
            u.title.toLowerCase().includes(query)
        ),
      }))
      .filter((u) => u.kcs.length > 0 || u.title.toLowerCase().includes(query));
  }, [activeCourse, query]);

  const nextStepHref = buildTeacherFlowHref("/teacher/microcontents", {
    courseId: activeCourse?.course_id,
  });

  return (
    <div className="space-y-6 pb-12">
      {/* 4-Step Authoring Flow Stepper */}
      <TeacherFlowStepper
        activeStep="courses"
        courseId={activeCourse?.course_id}
        stepBadges={{
          courses: activeCourse ? `${readinessStats.totalKcs} temas` : undefined,
          microcontents: activeCourse
            ? `${readinessStats.withMicro}/${readinessStats.totalKcs} listos`
            : undefined,
          questions: activeCourse
            ? `${readinessStats.totalQuestions} en banco`
            : undefined,
          activities: activeCourse
            ? `${readinessStats.publishedActivities} publicados`
            : undefined,
        }}
      />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Cursos
          </h1>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
            Mapa curricular accionable: desde cada tema puedes crear microcontenidos, preguntas y cuestionarios.
          </p>
        </div>

        <Button
          asChild
          size="sm"
          className="bg-nexo-primary hover:bg-nexo-primary-hover text-white font-semibold rounded-xl gap-2 shadow-xs min-h-[42px] px-4 text-xs"
        >
          <Link href={nextStepHref}>
            <span>Siguiente paso: Microcontenidos</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </Button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex items-center gap-3"
        >
          <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Course Switcher + Search Bar */}
      {courses.length > 0 && (
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs">
          <div className="flex flex-wrap items-center gap-2">
            {courses.map((c) => {
              const isSelected = c.course_id === activeCourse?.course_id;
              return (
                <button
                  key={c.course_id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedCourseId(c.course_id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] touch-manipulation min-h-[40px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary ${
                    isSelected
                      ? "bg-nexo-primary text-white border-nexo-primary shadow-2xs"
                      : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  <span>{c.name}</span>
                  <span
                    className={`ml-2 font-mono text-[10px] ${
                      isSelected ? "text-white/85" : "text-slate-500"
                    }`}
                  >
                    {c.code}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full md:w-64">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-600"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              aria-label="Buscar unidad o tema"
              placeholder="Buscar unidad o tema…"
              className="w-full h-10 pl-9 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-nexo-card focus:outline-none focus-visible:ring-2 focus-visible:ring-nexo-ring text-slate-800"
            />
          </div>
        </div>
      )}

      {/* Active Course Hub */}
      {loading ? (
        <div className="space-y-4 animate-pulse">
          <div className="h-28 bg-slate-100 rounded-3xl" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="h-56 bg-slate-100 rounded-2xl" />
            <div className="h-56 bg-slate-100 rounded-2xl" />
          </div>
        </div>
      ) : !activeCourse ? (
        <Card className="p-8 text-center rounded-2xl border-dashed">
          <p className="text-xs text-slate-600">
            No se encontraron cursos asignados.
          </p>
        </Card>
      ) : (
        <Card className="rounded-3xl border-slate-200/80 p-5 sm:p-7 bg-white shadow-xs space-y-6">
          {/* Course Summary Header */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-slate-100">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="success" className="text-[10px] font-mono">
                  {activeCourse.code}
                </Badge>
                {(activeCourse.sections ?? []).map((sec) => (
                  <Badge
                    key={sec.id}
                    variant="outline"
                    className="text-[10px] bg-slate-50"
                  >
                    {sec.name}
                  </Badge>
                ))}
              </div>
              <h2 className="text-xl sm:text-2xl font-bold text-slate-900">
                {activeCourse.name}
              </h2>
              <p className="text-xs text-slate-500">
                {activeCourse.description ||
                  "Asignatura oficial de 5.° de secundaria."}
              </p>
            </div>

            {/* Course Readiness Snapshot */}
            <div className="grid grid-cols-3 gap-2 text-center shrink-0">
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2">
                <p className="text-lg font-extrabold text-slate-900 tabular-nums leading-none">
                  {readinessStats.withMicro}/{readinessStats.totalKcs}
                </p>
                <p className="text-[10px] font-semibold text-slate-500 mt-1">
                  Microcont.
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2">
                <p className="text-lg font-extrabold text-slate-900 tabular-nums leading-none">
                  {readinessStats.totalQuestions}
                </p>
                <p className="text-[10px] font-semibold text-slate-500 mt-1">
                  Preguntas
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2">
                <p className="text-lg font-extrabold text-slate-900 tabular-nums leading-none">
                  {readinessStats.publishedActivities}
                </p>
                <p className="text-[10px] font-semibold text-slate-500 mt-1">
                  Cuestionarios
                </p>
              </div>
            </div>
          </div>

          {/* Units & Actionable KC Cards */}
          <div className="space-y-5">
            <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              Unidades temáticas y preparación por tema (KC)
            </h3>

            {visibleUnits.length === 0 ? (
              <div className="p-8 text-center rounded-2xl border border-dashed border-slate-200 text-xs text-slate-500">
                No hay temas que coincidan con &ldquo;{searchTerm}&rdquo;.
              </div>
            ) : (
              <div className="space-y-5">
                {visibleUnits.map((unit) => (
                  <section
                    key={unit.id}
                    className="rounded-2xl bg-slate-50/70 border border-slate-200/70 p-4 sm:p-5 space-y-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-slate-900">
                        Unidad {unit.order_index}: {unit.title}
                      </h4>
                      <span className="text-[11px] text-slate-600 font-semibold tabular-nums">
                        {(unit.kcs ?? []).length} tema(s)
                      </span>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      {(unit.kcs ?? []).map((kc) => {
                        const publishedMicros =
                          kc.published_microcontents_count ?? kc.microcontents_count ?? 0;
                        const hasMicro = publishedMicros > 0;
                        const questionsCount = kc.questions_count ?? 0;
                        const quizzesCount = kc.published_activities_count ?? 0;
                        const diffMeta = getDifficultyMeta(kc.difficulty_prior);

                        return (
                          <div
                            key={kc.id}
                            className="rounded-2xl bg-white border border-slate-200/90 p-4 space-y-3 shadow-2xs hover:border-teal-300 transition-colors duration-150"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-slate-900 leading-snug">
                                  {kc.name}
                                </p>
                                <p className="text-[11px] text-slate-500 mt-0.5">
                                  Dificultad base: {diffMeta.label}
                                </p>
                              </div>
                            </div>

                            {/* Readiness Pills */}
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span
                                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-semibold ${
                                  hasMicro
                                    ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                                    : "bg-amber-50 border-amber-200 text-amber-900"
                                }`}
                              >
                                {hasMicro ? (
                                  <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                ) : (
                                  <AlertCircle className="w-3 h-3" aria-hidden="true" />
                                )}
                                {hasMicro
                                  ? `Microcont.: ${publishedMicros}`
                                  : "Microcont. pendiente"}
                              </span>

                              <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-semibold text-slate-700 tabular-nums">
                                <FileQuestion className="w-3 h-3 text-teal-700" aria-hidden="true" />
                                {questionsCount} preg.
                              </span>

                              <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-semibold text-slate-700 tabular-nums">
                                <ClipboardCheck className="w-3 h-3 text-indigo-700" aria-hidden="true" />
                                {quizzesCount} cuest.
                              </span>
                            </div>

                            {/* 1-Click Flow Action Buttons */}
                            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                              <Button
                                asChild
                                variant={hasMicro ? "outline" : "subtleTeal"}
                                size="sm"
                                className="rounded-xl text-xs min-h-[40px] sm:min-h-[34px] gap-1 flex-1 sm:flex-initial"
                              >
                                <Link
                                  href={buildTeacherFlowHref(
                                    "/teacher/microcontents",
                                    {
                                      courseId: activeCourse.course_id,
                                      kcId: kc.id,
                                      action: "new",
                                    }
                                  )}
                                >
                                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Microcontenido</span>
                                </Link>
                              </Button>

                              <Button
                                asChild
                                variant="outline"
                                size="sm"
                                className="rounded-xl text-xs min-h-[40px] sm:min-h-[34px] gap-1 flex-1 sm:flex-initial"
                              >
                                <Link
                                  href={buildTeacherFlowHref("/teacher/questions", {
                                    courseId: activeCourse.course_id,
                                    kcId: kc.id,
                                  })}
                                >
                                  <FileText className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                                  <span>Preguntas</span>
                                </Link>
                              </Button>

                              <Button
                                asChild
                                variant="ghost"
                                size="sm"
                                className="rounded-xl text-xs min-h-[40px] sm:min-h-[34px] gap-1 text-slate-700"
                              >
                                <Link
                                  href={buildTeacherFlowHref(
                                    "/teacher/activities",
                                    {
                                      courseId: activeCourse.course_id,
                                      action: "new",
                                    }
                                  )}
                                >
                                  <ClipboardCheck className="w-3.5 h-3.5 text-indigo-700" aria-hidden="true" />
                                  <span>Cuestionario</span>
                                </Link>
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </div>

          {/* Collapsible Advanced Config (Pilot & KC Relationships separated from daily workflow) */}
          <details className="group rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
            <summary className="cursor-pointer list-none flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded-lg">
              <span className="inline-flex items-center gap-2">
                <Settings2 className="w-4 h-4 text-teal-700" aria-hidden="true" />
                Configuración avanzada del curso y piloto
              </span>
              <ChevronDown
                className="w-4 h-4 text-slate-600 nexo-chevron group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>

            <div className="mt-4 pt-4 border-t border-slate-200/80 space-y-4">
              {/* Sections Study Condition Config */}
              {(sectionsByCourse[activeCourse.course_id] ?? []).length > 0 && (
                <div className="space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    Condición del piloto por sección
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {(sectionsByCourse[activeCourse.course_id] ?? []).map((sec) => {
                      const isCtrl = isControlStudyCondition(sec.study_condition);
                      return (
                        <div
                          key={sec.id}
                          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                        >
                          <span className="font-semibold text-slate-800">
                            {sec.name}
                          </span>
                          <Badge
                            variant="outline"
                            className={
                              isCtrl
                                ? "text-[10px] bg-amber-50 border-amber-200 text-amber-900"
                                : "text-[10px] bg-teal-50 border-teal-200 text-teal-900"
                            }
                          >
                            {mapStudyConditionShortLabel(sec.study_condition)}
                          </Badge>
                          <button
                            type="button"
                            onClick={() => openSectionModal(sec)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-800 hover:text-teal-950 ml-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary rounded"
                          >
                            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Configurar piloto
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* KC Relationships trigger */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/60">
                <p className="text-xs text-slate-600">
                  Define prerrequisitos o relaciones entre los temas de este curso.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => openKcRelModal(activeCourse)}
                  className="rounded-xl text-xs gap-1.5 bg-white"
                >
                  <GitBranch className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                  Relaciones entre temas (
                  {(kcRelsByCourse[activeCourse.course_id] ?? []).length})
                </Button>
              </div>
            </div>
          </details>
        </Card>
      )}

      {/* Modal: Configurar Piloto por Sección */}
      <AccessibleModal
        isOpen={Boolean(editingSection)}
        onClose={() => setEditingSection(null)}
        labelledBy="section-pilot-dialog-title"
        closeDisabled={savingSection}
        backdropClassName="bg-slate-950/50"
        panelClassName="rounded-3xl max-w-lg w-full max-h-[92vh] overflow-y-auto overscroll-contain p-6 space-y-5"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h2
              id="section-pilot-dialog-title"
              className="text-lg font-bold text-slate-900"
            >
              Configurar piloto — {editingSection?.name}
            </h2>
            <p className="text-xs text-slate-500">
              Asigna condición experimental y fechas de cuarentena parametrizables.
            </p>
          </div>
          <button
            type="button"
            aria-label="Cerrar configuración de piloto"
            onClick={() => setEditingSection(null)}
            className="h-9 w-9 rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSaveSectionConfig} className="space-y-4 text-xs">
          {sectionFeedback && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
              {sectionFeedback}
            </div>
          )}

          <div>
            <label
              htmlFor="section-study-condition"
              className="font-bold text-slate-700 block mb-1"
            >
              Condición de estudio
            </label>
            <select
              id="section-study-condition"
              value={editStudyCondition}
              onChange={(e) =>
                setEditStudyCondition(e.target.value as StudyConditionEnum)
              }
              className="w-full h-10 px-3 border border-slate-200 rounded-xl bg-white text-slate-800"
            >
              <option value="experimental">Grupo Experimental (adaptativo)</option>
              <option value="control_no_platform">
                Grupo Control (sin plataforma adaptativa)
              </option>
              <option value="control_static">
                Grupo Control (material estático)
              </option>
            </select>
          </div>

          <div>
            <label
              htmlFor="section-pilot-start"
              className="font-bold text-slate-700 block mb-1"
            >
              Inicio de intervención adaptativa (opcional)
            </label>
            <input
              id="section-pilot-start"
              type="datetime-local"
              value={editPilotStart}
              onChange={(e) => setEditPilotStart(e.target.value)}
              className="w-full h-10 px-3 border border-slate-200 rounded-xl bg-white text-slate-800"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="section-quarantine-start"
                className="font-bold text-slate-700 block mb-1"
              >
                Inicio cuarentena
              </label>
              <input
                id="section-quarantine-start"
                type="datetime-local"
                value={editQuarantineStart}
                onChange={(e) => setEditQuarantineStart(e.target.value)}
                className="w-full h-10 px-3 border border-slate-200 rounded-xl bg-white text-slate-800"
              />
            </div>
            <div>
              <label
                htmlFor="section-quarantine-end"
                className="font-bold text-slate-700 block mb-1"
              >
                Fin cuarentena
              </label>
              <input
                id="section-quarantine-end"
                type="datetime-local"
                value={editQuarantineEnd}
                onChange={(e) => setEditQuarantineEnd(e.target.value)}
                className="w-full h-10 px-3 border border-slate-200 rounded-xl bg-white text-slate-800"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <Button
              type="button"
              variant="outline"
              onClick={() => setEditingSection(null)}
              className="rounded-xl text-xs"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={savingSection}
              className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs"
            >
              {savingSection ? "Guardando…" : "Guardar configuración"}
            </Button>
          </div>
        </form>
      </AccessibleModal>

      {/* Modal: Relaciones entre Temas (KC) */}
      <AccessibleModal
        isOpen={Boolean(kcRelCourseId)}
        onClose={() => setKcRelCourseId(null)}
        labelledBy="kc-rel-dialog-title"
        backdropClassName="bg-slate-950/50"
        panelClassName="rounded-3xl max-w-xl w-full max-h-[92vh] overflow-y-auto overscroll-contain p-6 space-y-5"
      >
        {(() => {
          const course = courses.find((c) => c.course_id === kcRelCourseId);
          const courseKcs = (course?.units ?? []).flatMap((u) => u.kcs ?? []);
          const rels = kcRelCourseId ? kcRelsByCourse[kcRelCourseId] ?? [] : [];
          return (
            <>
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h2
                    id="kc-rel-dialog-title"
                    className="text-lg font-bold text-slate-900"
                  >
                    Relaciones entre temas (KC)
                  </h2>
                  <p className="text-xs text-slate-500">
                    {course?.name} — Prerrequisitos y conexiones entre conceptos del curso.
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Cerrar relaciones entre temas"
                  onClick={() => setKcRelCourseId(null)}
                  className="h-9 w-9 rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <form onSubmit={handleCreateKcRel} className="space-y-3 text-xs">
                {relFeedback && (
                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
                    {relFeedback}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label
                      htmlFor="kc-rel-source"
                      className="font-semibold text-slate-700 block mb-1"
                    >
                      Origen
                    </label>
                    <select
                      id="kc-rel-source"
                      value={relSourceId}
                      onChange={(e) => setRelSourceId(e.target.value)}
                      className="w-full h-9 px-2 border border-slate-200 rounded-xl bg-white"
                    >
                      {courseKcs.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="kc-rel-type"
                      className="font-semibold text-slate-700 block mb-1"
                    >
                      Tipo
                    </label>
                    <select
                      id="kc-rel-type"
                      value={relType}
                      onChange={(e) =>
                        setRelType(e.target.value as KCRelationshipTypeEnum)
                      }
                      className="w-full h-9 px-2 border border-slate-200 rounded-xl bg-white"
                    >
                      <option value="prerequisite">Prerrequisito</option>
                      <option value="related">Relacionado</option>
                      <option value="corequisite">Correquisito</option>
                      <option value="part_of">Parte de</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="kc-rel-target"
                      className="font-semibold text-slate-700 block mb-1"
                    >
                      Destino
                    </label>
                    <select
                      id="kc-rel-target"
                      value={relTargetId}
                      onChange={(e) => setRelTargetId(e.target.value)}
                      className="w-full h-9 px-2 border border-slate-200 rounded-xl bg-white"
                    >
                      {courseKcs.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <Button
                  type="submit"
                  disabled={savingRel || courseKcs.length < 2}
                  className="bg-nexo-primary hover:bg-nexo-primary-hover text-white rounded-xl text-xs"
                >
                  {savingRel ? "Agregando…" : "Agregar relación"}
                </Button>
              </form>

              <div className="space-y-2 max-h-56 overflow-y-auto pt-2 border-t border-slate-100">
                {rels.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-4">
                    Sin relaciones registradas aún para este curso.
                  </p>
                ) : (
                  rels.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                    >
                      <span className="text-slate-800 truncate">
                        <strong>{r.source_kc_name}</strong>{" "}
                        <span className="text-teal-800 font-semibold">
                          [{r.relationship_type}]
                        </span>{" "}
                        <strong>{r.target_kc_name}</strong>
                      </span>
                      <button
                        type="button"
                        aria-label="Eliminar relación entre temas"
                        onClick={() => void handleDeleteKcRel(r.id)}
                        className="p-1.5 rounded-lg text-rose-700 hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-primary"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </>
          );
        })()}
      </AccessibleModal>
    </div>
  );
}

export default function TeacherCoursesPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-6 pb-12 animate-pulse">
          <div className="h-14 bg-slate-100 rounded-2xl" />
          <div className="h-10 w-56 bg-slate-100 rounded-xl" />
          <div className="h-64 bg-slate-100 rounded-3xl" />
        </div>
      }
    >
      <TeacherCoursesWorkspace />
    </Suspense>
  );
}
