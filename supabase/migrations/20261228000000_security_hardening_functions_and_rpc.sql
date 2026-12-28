-- ============================================================================
-- Migración propuesta de hardening de seguridad (NO EJECUTADA EN REMOTO).
-- Fecha: 2026-12-28
-- Propósito:
--   1. Fijar `search_path = pg_catalog, public` en las 6 funciones trigger
--      reportadas por Supabase Security Advisor (lint 0011).
--   2. Revocar ejecución pública (`PUBLIC`, `anon`) en las 8 funciones
--      `SECURITY DEFINER` reportadas por Supabase Security Advisor (lint 0028),
--      y revocar `authenticated` en las 2 funciones exclusivamente de trigger.
--   3. Cerrar el oráculo de consulta cruzada en
--      `public.is_student_enrolled_in_activity(uuid, uuid)`.
--
-- Instrucciones: revisar y ejecutar manualmente en Supabase SQL Editor.
-- ============================================================================

-- 1. Fijar search_path en funciones trigger (lint 0011_function_search_path_mutable)
ALTER FUNCTION public.update_updated_at_column()
    SET search_path = pg_catalog, public;

ALTER FUNCTION public.enforce_content_generation_jobs_status_guard()
    SET search_path = pg_catalog, public;

ALTER FUNCTION public.enforce_question_drafts_status_guard()
    SET search_path = pg_catalog, public;

ALTER FUNCTION public.enforce_notifications_student_update_guard()
    SET search_path = pg_catalog, public;

ALTER FUNCTION public.prevent_answer_events_mutation()
    SET search_path = pg_catalog, public;

ALTER FUNCTION public.prevent_content_exposure_mutation()
    SET search_path = pg_catalog, public;

-- 2. Endurecer permisos RPC sobre funciones SECURITY DEFINER (lint 0028 / 0029)
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;

REVOKE ALL ON FUNCTION public.current_user_tenant_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_tenant_id() TO authenticated;

REVOKE ALL ON FUNCTION public.is_enrolled_in_section(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_enrolled_in_section(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.is_student_enrolled_in_activity(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_student_enrolled_in_activity(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.is_teacher_of_course(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_teacher_of_course(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.is_teacher_of_student(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_teacher_of_student(uuid) TO authenticated;

-- Funciones usadas únicamente por triggers: no deben invocarse vía /rest/v1/rpc/*
REVOKE ALL ON FUNCTION public.prevent_profile_privilege_escalation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_recommendation_ownership() FROM PUBLIC, anon, authenticated;

-- 3. Cerrar oráculo de matrícula cruzada en is_student_enrolled_in_activity
CREATE OR REPLACE FUNCTION public.is_student_enrolled_in_activity(
    p_student_id UUID,
    p_activity_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT (
        p_student_id = (SELECT auth.uid())
        OR public.current_user_role() IN ('admin', 'super_admin')
    )
    AND EXISTS (
        SELECT 1
        FROM public.activity_sections acts
        JOIN public.enrollments e ON e.section_id = acts.section_id
        WHERE acts.activity_id = p_activity_id
          AND e.student_id = p_student_id
    );
$$;
