/**
 * Microcontents and Content Exposure Telemetry API Client
 * Connects Next.js web application to FastAPI /api/v1/microcontents & /api/v1/students/me/microcontents endpoints.
 */

import { apiFetch } from "./client";
import type {
  LearningOriginEnum,
  MicrocontentCreateRequest,
  MicrocontentDetailResponse,
  MicrocontentListItem,
  MicrocontentUpdateRequest,
  RecordExposureRequest,
  RecordExposureResponse,
  VideoEmbedMetadata,
} from "./contracts";

export type {
  LearningOriginEnum,
  MicrocontentCreateRequest,
  MicrocontentDetailResponse,
  MicrocontentListItem,
  MicrocontentUpdateRequest,
  RecordExposureRequest,
  RecordExposureResponse,
  VideoEmbedMetadata,
};

export interface MicrocontentSectionItem {
  id: number;
  navTitle: string;
  heading: string;
  tag: string;
  lead: string;
  durationMinutes: number;
  body?: string;
  formula?: string;
  analogy?: { title: string; text?: string; body?: string };
  keyTakeaways?: Array<{ label?: string; number?: string; text: string }>;
}

export interface MicrocontentBody {
  summary?: string;
  sections?: MicrocontentSectionItem[];
  video_embed?: VideoEmbedMetadata | null;
  /**
   * Explicit metadata key used to select a specialised diagram renderer.
   * The UI never infers a subject from the title (BL-03).
   */
  diagram_key?: string;
  [key: string]: unknown;
}

export interface StudentCatalogMicrocontentItem {
  id: string;
  title: string;
  content_type: string;
  estimated_duration_seconds: number;
  knowledge_component_id: string;
  knowledge_component_name: string;
  unit_title: string | null;
  course_id: string;
  course_name: string;
}

export interface MicrocontentCreatePayload {
  knowledge_component_id: string;
  title: string;
  content_type?: "text_summary" | "infographic_card" | "concept_map";
  content_body: Record<string, unknown>;
  estimated_duration_seconds?: number;
  video_url?: string | null;
  video_duration_seconds?: number | null;
  is_published?: boolean;
}

export interface MicrocontentUpdatePayload {
  knowledge_component_id?: string;
  title?: string;
  content_type?: "text_summary" | "infographic_card" | "concept_map";
  content_body?: Record<string, unknown>;
  estimated_duration_seconds?: number;
  video_url?: string | null;
  video_duration_seconds?: number | null;
  is_published?: boolean;
}

export function parseMicrocontentBody(
  contentBody: MicrocontentDetailResponse["content_body"] | null | undefined
): MicrocontentBody {
  if (!contentBody || typeof contentBody !== "object") {
    return {};
  }
  return contentBody as MicrocontentBody;
}

export async function getMicrocontent(
  id: string,
  role: "student" | "teacher" = "student"
): Promise<MicrocontentDetailResponse> {
  return apiFetch<MicrocontentDetailResponse>(
    `/api/v1/microcontents/${id}`,
    { method: "GET", cache: "no-store" },
    role
  );
}

export async function recordExposure(
  microcontentId: string,
  payload: RecordExposureRequest
): Promise<RecordExposureResponse> {
  const trimmedRecId =
    typeof payload.recommendation_id === "string" &&
    payload.recommendation_id.trim().length > 0
      ? payload.recommendation_id.trim()
      : null;

  const normalizedOrigin: LearningOriginEnum =
    payload.origin === "recommendation" && !trimmedRecId
      ? "direct"
      : payload.origin && payload.origin !== "legacy_unknown"
      ? payload.origin
      : trimmedRecId
      ? "recommendation"
      : "direct";

  const normalizedPayload: RecordExposureRequest = {
    ...payload,
    origin: normalizedOrigin,
    recommendation_id:
      normalizedOrigin === "recommendation" ? trimmedRecId : null,
    exposure_type:
      payload.exposure_type ||
      (normalizedOrigin === "recommendation" ? "review_study" : "initial_study"),
  };

  return apiFetch<RecordExposureResponse>(
    `/api/v1/students/me/microcontents/${microcontentId}/exposures`,
    {
      method: "POST",
      body: JSON.stringify(normalizedPayload),
    },
    "student"
  );
}

/**
 * Read-only student catalog listing of published microcontents strictly scoped
 * to the authenticated student's enrolled courses via Supabase RLS.
 */
export async function listStudentCatalogMicrocontents(): Promise<
  StudentCatalogMicrocontentItem[]
> {
  const { createClient } = await import("../supabase/client");
  const supabase = createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError) {
    throw new Error(
      `No se pudo verificar tu sesión para listar contenidos: ${userError.message}`
    );
  }
  if (!user) {
    return [];
  }

  const { data: enrollmentRows, error: enrollmentError } = await supabase
    .from("enrollments")
    .select("sections(course_id, courses(id, name, is_active))")
    .eq("student_id", user.id);

  if (enrollmentError) {
    throw new Error(
      `No se pudieron consultar tus matrículas para el catálogo: ${enrollmentError.message}`
    );
  }
  if (!enrollmentRows?.length) {
    return [];
  }

  const courseNameById = new Map<string, string>();
  for (const row of enrollmentRows as Array<{ sections?: any }>) {
    const section = Array.isArray(row.sections) ? row.sections[0] : row.sections;
    const course = section && (Array.isArray(section.courses) ? section.courses[0] : section.courses);
    if (course?.id && course.is_active !== false) {
      courseNameById.set(course.id, course.name || "Curso sin nombre");
    }
  }

  const enrolledCourseIds = Array.from(courseNameById.keys());
  if (enrolledCourseIds.length === 0) {
    return [];
  }

  const { data: unitRows, error: unitError } = await supabase
    .from("units")
    .select("id, course_id, title")
    .in("course_id", enrolledCourseIds);

  if (unitError) {
    throw new Error(
      `No se pudieron consultar las unidades del catálogo: ${unitError.message}`
    );
  }
  if (!unitRows?.length) {
    return [];
  }

  const unitById = new Map<string, { course_id: string; title: string | null }>();
  for (const u of unitRows as Array<{ id: string; course_id: string; title?: string | null }>) {
    unitById.set(u.id, { course_id: u.course_id, title: u.title ?? null });
  }

  const { data: kcRows, error: kcError } = await supabase
    .from("knowledge_components")
    .select("id, name, unit_id")
    .in("unit_id", Array.from(unitById.keys()))
    .eq("is_active", true);

  if (kcError) {
    throw new Error(
      `No se pudieron consultar los temas del catálogo: ${kcError.message}`
    );
  }
  if (!kcRows?.length) {
    return [];
  }

  const kcById = new Map<string, { name: string; unit_id: string }>();
  for (const kc of kcRows as Array<{ id: string; name: string; unit_id: string }>) {
    kcById.set(kc.id, { name: kc.name, unit_id: kc.unit_id });
  }

  const { data: microRows, error: microError } = await supabase
    .from("microcontents")
    .select("id, title, content_type, estimated_duration_seconds, knowledge_component_id")
    .in("knowledge_component_id", Array.from(kcById.keys()))
    .eq("is_published", true)
    .order("created_at", { ascending: true });

  if (microError) {
    throw new Error(
      `No se pudieron cargar las microlecciones publicadas: ${microError.message}`
    );
  }
  if (!microRows?.length) {
    return [];
  }

  return (microRows as Array<Record<string, any>>)
    .map((m) => {
      const kc = kcById.get(m.knowledge_component_id);
      const unit = kc ? unitById.get(kc.unit_id) : undefined;
      if (!kc || !unit) return null;
      return {
        id: m.id,
        title: m.title,
        content_type: m.content_type || "text_summary",
        estimated_duration_seconds:
          typeof m.estimated_duration_seconds === "number"
            ? m.estimated_duration_seconds
            : 180,
        knowledge_component_id: m.knowledge_component_id,
        knowledge_component_name: kc.name,
        unit_title: unit.title,
        course_id: unit.course_id,
        course_name: courseNameById.get(unit.course_id) || "Curso sin nombre",
      };
    })
    .filter((item): item is StudentCatalogMicrocontentItem => item !== null);
}

export async function listMicrocontents(
  options?: {
    courseId?: string;
    unitId?: string;
    kcId?: string;
    isPublished?: boolean;
  },
  role: "teacher" | "student" = "teacher"
): Promise<MicrocontentListItem[]> {
  const query = new URLSearchParams();
  if (options?.courseId) query.set("course_id", options.courseId);
  if (options?.unitId) query.set("unit_id", options.unitId);
  if (options?.kcId) query.set("kc_id", options.kcId);
  if (typeof options?.isPublished === "boolean") {
    query.set("is_published", String(options.isPublished));
  }

  const qs = query.toString();
  return apiFetch<MicrocontentListItem[]>(
    `/api/v1/microcontents${qs ? `?${qs}` : ""}`,
    { method: "GET", cache: "no-store" },
    role
  );
}

export async function createMicrocontent(
  payload: MicrocontentCreatePayload
): Promise<MicrocontentDetailResponse> {
  return apiFetch<MicrocontentDetailResponse>(
    `/api/v1/microcontents`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    "teacher"
  );
}

export async function updateMicrocontent(
  id: string,
  payload: MicrocontentUpdatePayload
): Promise<MicrocontentDetailResponse> {
  return apiFetch<MicrocontentDetailResponse>(
    `/api/v1/microcontents/${id}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
    "teacher"
  );
}

export async function publishMicrocontent(id: string): Promise<MicrocontentDetailResponse> {
  return apiFetch<MicrocontentDetailResponse>(
    `/api/v1/microcontents/${id}/publish`,
    { method: "POST" },
    "teacher"
  );
}
