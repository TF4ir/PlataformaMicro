"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  Plus,
  Search,
  ChevronDown,
  Sparkles,
  BookOpen,
  Layers,
  FileText,
  Clock,
  CheckCircle2,
  AlertCircle,
  Eye,
  Send,
  Settings2,
  GitBranch,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AccessibleModal } from "@/components/ui/modal";
import {
  getTeacherCourses,
  TeacherCourseDetail,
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
  listMicrocontents,
  createMicrocontent,
  publishMicrocontent,
  MicrocontentListItem,
} from "@/lib/api/microcontents";

export default function TeacherCoursesPage() {
  const [activeTab, setActiveTab] = useState<"courses" | "microcontents">("courses");
  const [courses, setCourses] = useState<TeacherCourseDetail[]>([]);
  const [microcontents, setMicrocontents] = useState<MicrocontentListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCourseId, setSelectedCourseId] = useState<string>("all");

  // Create Microcontent Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [selectedKCId, setSelectedKCId] = useState("");
  const [newSummary, setNewSummary] = useState("");
  const [newDurationMin, setNewDurationMin] = useState(3);
  const [modalFeedback, setModalFeedback] = useState<string | null>(null);

  // Pilot section config & KC relationships state
  const [sectionsByCourse, setSectionsByCourse] = useState<Record<string, CourseSectionItem[]>>({});
  const [kcRelsByCourse, setKcRelsByCourse] = useState<Record<string, KCRelationshipItem[]>>({});
  const [editingSection, setEditingSection] = useState<CourseSectionItem | null>(null);
  const [editStudyCondition, setEditStudyCondition] = useState<StudyConditionEnum>("experimental");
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

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      const [crs, mcs] = await Promise.all([
        getTeacherCourses(),
        listMicrocontents().catch(() => []),
      ]);
      setCourses(crs);
      setMicrocontents(mcs);
      const firstUnits = crs[0]?.units ?? [];
      const firstKcs = firstUnits[0]?.kcs ?? [];
      if (firstKcs.length > 0) {
        setSelectedKCId(firstKcs[0].id);
      }

      const secEntries = await Promise.all(
        crs.map(async (c) => {
          const secs = await learningApi.getCourseSections(c.course_id).catch(() => []);
          const rels = await learningApi.listKCRelationships(c.course_id).catch(() => []);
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
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleCreateMicrocontent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !selectedKCId) {
      setModalFeedback("Por favor ingresa un título y selecciona un componente de conocimiento.");
      return;
    }

    try {
      setCreating(true);
      setModalFeedback(null);
      const created = await createMicrocontent({
        knowledge_component_id: selectedKCId,
        title: newTitle.trim(),
        content_type: "text_summary",
        estimated_duration_seconds: newDurationMin * 60,
        content_body: {
          summary: newSummary.trim() || `Contenido de repaso para afianzar ${newTitle}`,
          sections: [
            {
              id: 1,
              navTitle: "Conceptos clave",
              heading: newTitle.trim(),
              tag: "Microlección",
              lead: newSummary.trim() || "Revisa las nociones fundamentales de este tema.",
              durationMinutes: newDurationMin,
              keyTakeaways: [
                { label: "Idea principal", text: "Concepto central a recordar para la evaluación." },
              ],
            },
          ],
        },
        is_published: true,
      });

      setIsModalOpen(false);
      setNewTitle("");
      setNewSummary("");
      await loadData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error al guardar microcontenido";
      setModalFeedback(msg);
    } finally {
      setCreating(false);
    }
  };

  const handlePublish = async (id: string) => {
    try {
      await publishMicrocontent(id);
      await loadData();
    } catch (err) {
      console.error("Error publishing microcontent:", err);
    }
  };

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
        err instanceof Error ? err.message : "No se pudo guardar la configuración del piloto."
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
      setRelFeedback("Selecciona dos conceptos distintos.");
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

  // Flatten all available KCs for dropdowns
  const allKCs = courses.flatMap((c) =>
    (c.units ?? []).flatMap((u) =>
      (u.kcs ?? []).map((kc) => ({
        id: kc.id,
        name: `${kc.name} (${c.name} - ${u.title})`,
      }))
    )
  );

  const filteredCourses = courses.filter((c) => {
    const matchesSearch =
      c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      c.code.toLowerCase().includes(searchTerm.toLowerCase());
    return matchesSearch;
  });

  const filteredMicrocontents = microcontents.filter((m) => {
    const matchesSearch =
      m.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      m.knowledge_component_name.toLowerCase().includes(searchTerm.toLowerCase());
    return matchesSearch;
  });

  return (
    <div className="space-y-8 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Cursos
          </h1>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
            Unidades, temas (KC) y microlecciones vinculadas a tus secciones.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            onClick={() => setIsModalOpen(true)}
            className="bg-[#0A635F] hover:bg-[#0B2D34] text-white font-semibold rounded-xl gap-2 shadow-xs min-h-[40px] px-4 text-xs transition-all"
          >
            <Plus className="w-4 h-4" />
            Nuevo microcontenido
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-800 flex items-center gap-3">
          <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center justify-between border-b border-slate-200 pb-2">
        <div className="flex items-center gap-6 text-sm font-semibold">
          <button
            type="button"
            onClick={() => setActiveTab("courses")}
            aria-pressed={activeTab === "courses"}
            className={`pb-2 transition-colors relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A635F] rounded ${
              activeTab === "courses" ? "text-teal-800 font-bold" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Cursos y estructura curricular ({courses.length})
            {activeTab === "courses" && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-teal-700" />}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("microcontents")}
            aria-pressed={activeTab === "microcontents"}
            className={`pb-2 transition-colors relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A635F] rounded ${
              activeTab === "microcontents" ? "text-teal-800 font-bold" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Microcontenidos de repaso ({microcontents.length})
            {activeTab === "microcontents" && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-teal-700" />}
          </button>
        </div>

        {/* Search */}
        <div className="relative w-64">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-600" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar..."
            className="w-full h-8 pl-8 pr-3 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/30"
          />
        </div>
      </div>

      {/* Tab 1: Courses & Curricular Tree */}
      {activeTab === "courses" && (
        <div className="space-y-6">
          {loading ? (
            <div className="space-y-4 animate-pulse">
              <div className="h-40 bg-slate-100 rounded-3xl" />
              <div className="h-40 bg-slate-100 rounded-3xl" />
            </div>
          ) : filteredCourses.length === 0 ? (
            <Card className="p-8 text-center rounded-2xl border-dashed">
              <p className="text-xs text-slate-600">No se encontraron cursos asignados.</p>
            </Card>
          ) : (
            filteredCourses.map((c) => (
              <Card key={c.course_id} className="rounded-3xl border-slate-200/80 p-6 md:p-8 bg-white shadow-xs space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Badge variant="success" className="text-[10px]">
                        {c.code}
                      </Badge>
                      <Badge variant="outline" className="text-[10px]">
                        {(c.sections ?? []).length} secciones asignadas
                      </Badge>
                    </div>
                    <h2 className="text-2xl font-bold text-slate-900">{c.name}</h2>
                    <p className="text-xs text-slate-500">{c.description || "Asignatura oficial de 5to de secundaria."}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => openKcRelModal(c)}
                      className="rounded-xl text-xs gap-1.5"
                    >
                      <GitBranch className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                      Relaciones KC ({(kcRelsByCourse[c.course_id] ?? []).length})
                    </Button>
                    <Button asChild variant="outline" size="sm" className="rounded-xl text-xs">
                      <Link href="/teacher/activities">
                        {c.published_activities_count} Actividades
                      </Link>
                    </Button>
                  </div>
                </div>

                {/* Sections Pilot Study Arm Config */}
                {(sectionsByCourse[c.course_id] ?? []).length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {(sectionsByCourse[c.course_id] ?? []).map((sec) => {
                      const isCtrl = isControlStudyCondition(sec.study_condition);
                      return (
                        <div
                          key={sec.id}
                          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
                        >
                          <span className="font-semibold text-slate-800">{sec.name}</span>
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
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-800 hover:text-teal-950 ml-1"
                          >
                            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Configurar piloto
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Units and KCs Tree */}
                <div className="space-y-4">
                  <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider">
                    Unidades Temáticas y Componentes de Conocimiento (KC)
                  </h3>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {(c.units ?? []).map((unit) => (
                      <div key={unit.id} className="p-5 rounded-2xl bg-slate-50 border border-slate-200/70 space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-sm font-bold text-slate-900">
                            Unidad {unit.order_index}: {unit.title}
                          </h4>
                          <span className="text-[11px] text-slate-600 font-medium">
                            {(unit.kcs ?? []).length} KCs
                          </span>
                        </div>

                        <div className="space-y-2 pt-1">
                          {(unit.kcs ?? []).map((kc) => (
                            <div
                              key={kc.id}
                              className="p-2.5 rounded-xl bg-white border border-slate-200/60 flex items-center justify-between text-xs"
                            >
                              <div>
                                <p className="font-semibold text-slate-800">{kc.name}</p>
                                <p className="text-[10px] text-slate-600">
                                  Dificultad prior: {kc.difficulty_prior} · {kc.questions_count} preguntas
                                </p>
                              </div>
                              <Badge variant="lavender" className="text-[10px]">
                                {kc.microcontents_count} microcontenidos
                              </Badge>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* Tab 2: Microcontents Catalog (Captura 22) */}
      {activeTab === "microcontents" && (
        <Card className="rounded-3xl border-slate-200/80 shadow-xs bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-slate-600 uppercase font-bold tracking-wider text-[10px] bg-slate-50/50">
                  <th className="py-4 pl-6 pr-4 font-semibold">TÍTULO DEL MICROCONTENIDO</th>
                  <th className="py-4 px-4 font-semibold">COMPONENTE DE CONOCIMIENTO (KC)</th>
                  <th className="py-4 px-4 font-semibold">FORMATO</th>
                  <th className="py-4 px-4 font-semibold">DURACIÓN ESTIMADA</th>
                  <th className="py-4 px-4 font-semibold">ESTADO</th>
                  <th className="py-4 pr-6 pl-4 text-right font-semibold">ACCIONES</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMicrocontents.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-600">
                      No hay microcontenidos registrados aún. Crea uno con el botón superior.
                    </td>
                  </tr>
                ) : (
                  filteredMicrocontents.map((mc) => (
                    <tr key={mc.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-4 pl-6 pr-4">
                        <div className="flex items-center gap-3">
                          <div className="h-8 w-8 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center flex-shrink-0">
                            <FileText className="w-4 h-4" />
                          </div>
                          <div>
                            <p className="font-bold text-slate-900">{mc.title}</p>
                            <p className="text-[10px] text-slate-600">
                              {mc.course_name ? `${mc.course_name} · ` : ""}{mc.unit_title || ""}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="py-4 px-4 font-semibold text-teal-800">
                        {mc.knowledge_component_name}
                      </td>

                      <td className="py-4 px-4 text-slate-600">
                        <Badge variant="outline" className="text-[10px]">
                          {mc.content_type}
                        </Badge>
                      </td>

                      <td className="py-4 px-4 text-slate-600 flex items-center gap-1.5 pt-5">
                        <Clock className="w-3.5 h-3.5 text-slate-600" />
                        {Math.ceil(mc.estimated_duration_seconds / 60)} min
                      </td>

                      <td className="py-4 px-4">
                        <Badge
                          variant={mc.is_published ? "success" : "secondary"}
                          className="text-[10px]"
                        >
                          {mc.is_published ? "Publicado" : "Borrador"}
                        </Badge>
                      </td>

                      <td className="py-4 pr-6 pl-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Button asChild variant="ghost" size="sm" className="h-8 text-xs text-teal-700 hover:text-teal-900 gap-1">
                            <Link href={`/learn/${mc.id}`} target="_blank">
                              <Eye className="w-3.5 h-3.5" />
                              Previsualizar
                            </Link>
                          </Button>

                          {!mc.is_published && (
                            <Button
                              size="sm"
                              onClick={() => handlePublish(mc.id)}
                              className="h-8 bg-[#0A635F] text-white text-xs rounded-lg gap-1"
                            >
                              <Send className="w-3 h-3" />
                              Publicar
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Modal: Nuevo Microcontenido */}
      <AccessibleModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        labelledBy="course-new-mc-title"
        closeDisabled={creating}
        backdropClassName="bg-slate-950/60"
        panelClassName="rounded-3xl max-w-lg w-full p-6 sm:p-8 space-y-6 relative"
      >
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h3 id="course-new-mc-title" className="text-xl font-bold text-slate-900">
                  Crear microcontenido
                </h3>
                <p className="text-xs text-slate-600">Diseñado para sesiones de 3 a 5 minutos</p>
              </div>
              <button
                type="button"
                aria-label="Cerrar modal de microcontenido"
                onClick={() => setIsModalOpen(false)}
                className="text-slate-600 hover:text-slate-800 p-1 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A635F]"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {modalFeedback && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700">
                {modalFeedback}
              </div>
            )}

            <form onSubmit={handleCreateMicrocontent} className="space-y-4 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1" htmlFor="lesson-title">Título de la lección</label>
                <input id="lesson-title"
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Ej. Concepto central de la unidad"
                  className="w-full h-10 px-3 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1" htmlFor="lesson-kc">Componente de Conocimiento (KC)</label>
                <select id="lesson-kc"
                  value={selectedKCId}
                  onChange={(e) => setSelectedKCId(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
                >
                  {allKCs.map((kc) => (
                    <option key={kc.id} value={kc.id}>
                      {kc.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1" htmlFor="lesson-duration">Duración estimada (minutos)</label>
                <input id="lesson-duration"
                  type="number"
                  min={1}
                  max={15}
                  value={newDurationMin}
                  onChange={(e) => setNewDurationMin(parseInt(e.target.value) || 3)}
                  className="w-full h-10 px-3 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1" htmlFor="lesson-summary">Resumen o concepto central</label>
                <textarea id="lesson-summary"
                  rows={3}
                  value={newSummary}
                  onChange={(e) => setNewSummary(e.target.value)}
                  placeholder="Explica sintéticamente los puntos que el estudiante debe recordar..."
                  className="w-full p-3 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
                />
              </div>

              <div className="pt-4 flex items-center justify-end gap-3 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsModalOpen(false)}
                  className="rounded-xl text-xs"
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  disabled={creating}
                  className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs font-semibold"
                >
                  {creating ? "Guardando..." : "Crear y publicar"}
                </Button>
              </div>
            </form>
      </AccessibleModal>

      {/* Modal: Configurar Piloto por Sección */}
      <AccessibleModal
        isOpen={Boolean(editingSection)}
        onClose={() => setEditingSection(null)}
        labelledBy="section-pilot-dialog-title"
        closeDisabled={savingSection}
        backdropClassName="bg-slate-950/50"
        panelClassName="rounded-3xl max-w-lg w-full p-6 space-y-5"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h2 id="section-pilot-dialog-title" className="text-lg font-bold text-slate-900">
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
            className="h-8 w-8 rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-600"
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
            <label htmlFor="section-study-condition" className="font-bold text-slate-700 block mb-1">
              Condición de estudio
            </label>
            <select
              id="section-study-condition"
              value={editStudyCondition}
              onChange={(e) => setEditStudyCondition(e.target.value as StudyConditionEnum)}
              className="w-full h-10 px-3 border border-slate-200 rounded-xl bg-white text-slate-800"
            >
              <option value="experimental">Grupo Experimental (adaptativo)</option>
              <option value="control_no_platform">Grupo Control (sin plataforma adaptativa)</option>
              <option value="control_static">Grupo Control (material estático)</option>
            </select>
          </div>

          <div>
            <label htmlFor="section-pilot-start" className="font-bold text-slate-700 block mb-1">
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
              <label htmlFor="section-quarantine-start" className="font-bold text-slate-700 block mb-1">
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
              <label htmlFor="section-quarantine-end" className="font-bold text-slate-700 block mb-1">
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
            <Button type="button" variant="outline" onClick={() => setEditingSection(null)} className="rounded-xl text-xs">
              Cancelar
            </Button>
            <Button type="submit" disabled={savingSection} className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs">
              {savingSection ? "Guardando..." : "Guardar configuración"}
            </Button>
          </div>
        </form>
      </AccessibleModal>

      {/* Modal: Relaciones entre Conceptos (KC — Tabla 1 VI) */}
      <AccessibleModal
        isOpen={Boolean(kcRelCourseId)}
        onClose={() => setKcRelCourseId(null)}
        labelledBy="kc-rel-dialog-title"
        backdropClassName="bg-slate-950/50"
        panelClassName="rounded-3xl max-w-xl w-full p-6 space-y-5"
      >
        {(() => {
          const course = courses.find((c) => c.course_id === kcRelCourseId);
          const courseKcs = (course?.units ?? []).flatMap((u) => u.kcs ?? []);
          const rels = kcRelCourseId ? kcRelsByCourse[kcRelCourseId] ?? [] : [];
          return (
            <>
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h2 id="kc-rel-dialog-title" className="text-lg font-bold text-slate-900">
                    Relaciones entre conceptos (KC)
                  </h2>
                  <p className="text-xs text-slate-500">
                    {course?.name} — Estructura del dominio (Tabla 1 VI).
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Cerrar relaciones KC"
                  onClick={() => setKcRelCourseId(null)}
                  className="h-8 w-8 rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-600"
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
                    <label htmlFor="kc-rel-source" className="font-semibold text-slate-700 block mb-1">Origen</label>
                    <select
                      id="kc-rel-source"
                      value={relSourceId}
                      onChange={(e) => setRelSourceId(e.target.value)}
                      className="w-full h-9 px-2 border border-slate-200 rounded-xl bg-white"
                    >
                      {courseKcs.map((k) => (
                        <option key={k.id} value={k.id}>{k.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="kc-rel-type" className="font-semibold text-slate-700 block mb-1">Tipo</label>
                    <select
                      id="kc-rel-type"
                      value={relType}
                      onChange={(e) => setRelType(e.target.value as KCRelationshipTypeEnum)}
                      className="w-full h-9 px-2 border border-slate-200 rounded-xl bg-white"
                    >
                      <option value="prerequisite">Prerrequisito</option>
                      <option value="related">Relacionado</option>
                      <option value="corequisite">Correquisito</option>
                      <option value="part_of">Parte de</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="kc-rel-target" className="font-semibold text-slate-700 block mb-1">Destino</label>
                    <select
                      id="kc-rel-target"
                      value={relTargetId}
                      onChange={(e) => setRelTargetId(e.target.value)}
                      className="w-full h-9 px-2 border border-slate-200 rounded-xl bg-white"
                    >
                      {courseKcs.map((k) => (
                        <option key={k.id} value={k.id}>{k.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <Button type="submit" disabled={savingRel || courseKcs.length < 2} className="bg-[#0A635F] hover:bg-[#0B2D34] text-white rounded-xl text-xs">
                  {savingRel ? "Agregando..." : "Agregar relación"}
                </Button>
              </form>

              <div className="space-y-2 max-h-56 overflow-y-auto pt-2 border-t border-slate-100">
                {rels.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-4">
                    Sin relaciones registradas aún para este curso.
                  </p>
                ) : (
                  rels.map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                      <span className="text-slate-800 truncate">
                        <strong>{r.source_kc_name}</strong>{" "}
                        <span className="text-teal-800 font-semibold">[{r.relationship_type}]</span>{" "}
                        <strong>{r.target_kc_name}</strong>
                      </span>
                      <button
                        type="button"
                        aria-label="Eliminar relación KC"
                        onClick={() => void handleDeleteKcRel(r.id)}
                        className="p-1.5 rounded-lg text-rose-700 hover:bg-rose-50"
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
