-- Phase 1 (Step 1.2): Experimental pilot schema (1-month / 4-week configurable protocol).
-- Idempotent migration: safe to re-run in CI and Supabase SQL Editor.

BEGIN;

-- 1. Sections: quasi-experimental arm assignment and configurable pilot/quarantine dates
ALTER TABLE public.sections
    ADD COLUMN IF NOT EXISTS study_condition public.study_condition_enum NOT NULL DEFAULT 'experimental',
    ADD COLUMN IF NOT EXISTS pilot_start_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS quarantine_start_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS quarantine_end_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_sections_quarantine_window'
          AND conrelid = 'public.sections'::regclass
    ) THEN
        ALTER TABLE public.sections
            ADD CONSTRAINT chk_sections_quarantine_window
            CHECK (
                quarantine_start_at IS NULL
                OR quarantine_end_at IS NULL
                OR quarantine_end_at > quarantine_start_at
            );
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_sections_study_condition
    ON public.sections (tenant_id, study_condition);

-- 2. Activities: mastery criterion for relearning (HE3) & availability window integrity
ALTER TABLE public.activities
    ADD COLUMN IF NOT EXISTS mastery_criterion_percent NUMERIC(5,2);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_activities_mastery_criterion'
          AND conrelid = 'public.activities'::regclass
    ) THEN
        ALTER TABLE public.activities
            ADD CONSTRAINT chk_activities_mastery_criterion
            CHECK (
                mastery_criterion_percent IS NULL
                OR (mastery_criterion_percent > 0 AND mastery_criterion_percent <= 100)
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_activities_availability_window'
          AND conrelid = 'public.activities'::regclass
    ) THEN
        ALTER TABLE public.activities
            ADD CONSTRAINT chk_activities_availability_window
            CHECK (
                available_until IS NULL
                OR available_from IS NULL
                OR available_until > available_from
            );
    END IF;
END $$;

-- 3. Quiz attempts: HE3 relearning criterion tracking (Nelson savings method)
ALTER TABLE public.quiz_attempts
    ADD COLUMN IF NOT EXISTS criterion_met BOOLEAN,
    ADD COLUMN IF NOT EXISTS cumulative_relearning_seconds INTEGER;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_quiz_attempts_cumulative_relearning'
          AND conrelid = 'public.quiz_attempts'::regclass
    ) THEN
        ALTER TABLE public.quiz_attempts
            ADD CONSTRAINT chk_quiz_attempts_cumulative_relearning
            CHECK (
                cumulative_relearning_seconds IS NULL
                OR cumulative_relearning_seconds >= 0
            );
    END IF;
END $$;

-- 4. Recommendations: auditable probabilistic snapshot at decision time
ALTER TABLE public.recommendations
    ADD COLUMN IF NOT EXISTS p_now NUMERIC(5,4),
    ADD COLUMN IF NOT EXISTS p_168h NUMERIC(5,4),
    ADD COLUMN IF NOT EXISTS threshold_used NUMERIC(4,3);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_recommendations_p_now'
          AND conrelid = 'public.recommendations'::regclass
    ) THEN
        ALTER TABLE public.recommendations
            ADD CONSTRAINT chk_recommendations_p_now
            CHECK (p_now IS NULL OR (p_now >= 0 AND p_now <= 1));
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_recommendations_p_168h'
          AND conrelid = 'public.recommendations'::regclass
    ) THEN
        ALTER TABLE public.recommendations
            ADD CONSTRAINT chk_recommendations_p_168h
            CHECK (p_168h IS NULL OR (p_168h >= 0 AND p_168h <= 1));
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_recommendations_threshold_used'
          AND conrelid = 'public.recommendations'::regclass
    ) THEN
        ALTER TABLE public.recommendations
            ADD CONSTRAINT chk_recommendations_threshold_used
            CHECK (threshold_used IS NULL OR (threshold_used >= 0 AND threshold_used <= 1));
    END IF;
END $$;

-- 5. Knowledge Component relationships (Table 1 VI: relations between knowledge units)
CREATE TABLE IF NOT EXISTS public.kc_relationships (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    source_kc_id UUID NOT NULL REFERENCES public.knowledge_components(id) ON DELETE CASCADE,
    target_kc_id UUID NOT NULL REFERENCES public.knowledge_components(id) ON DELETE CASCADE,
    relationship_type public.kc_relationship_type_enum NOT NULL DEFAULT 'prerequisite',
    strength NUMERIC(4,3) NOT NULL DEFAULT 1.000 CHECK (strength >= 0.0 AND strength <= 1.0),
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_kc_relationships_distinct_nodes CHECK (source_kc_id <> target_kc_id),
    CONSTRAINT uq_kc_relationships_edge UNIQUE (tenant_id, source_kc_id, target_kc_id, relationship_type)
);

CREATE INDEX IF NOT EXISTS idx_kc_relationships_tenant_source
    ON public.kc_relationships (tenant_id, source_kc_id);

CREATE INDEX IF NOT EXISTS idx_kc_relationships_tenant_target
    ON public.kc_relationships (tenant_id, target_kc_id);

ALTER TABLE public.kc_relationships ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.kc_relationships FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.kc_relationships TO authenticated;

DROP POLICY IF EXISTS kc_relationships_select_tenant ON public.kc_relationships;
CREATE POLICY kc_relationships_select_tenant
    ON public.kc_relationships
    FOR SELECT
    TO authenticated
    USING (
        tenant_id = public.current_user_tenant_id()
        OR public.current_user_role() = 'super_admin'
    );

DROP POLICY IF EXISTS kc_relationships_write_staff ON public.kc_relationships;
CREATE POLICY kc_relationships_write_staff
    ON public.kc_relationships
    FOR ALL
    TO authenticated
    USING (
        public.current_user_role() IN ('teacher', 'admin', 'super_admin')
        AND (
            tenant_id = public.current_user_tenant_id()
            OR public.current_user_role() = 'super_admin'
        )
    )
    WITH CHECK (
        public.current_user_role() IN ('teacher', 'admin', 'super_admin')
        AND (
            tenant_id = public.current_user_tenant_id()
            OR public.current_user_role() = 'super_admin'
        )
    );

-- 6. Pseudonymized research interaction log view (ZERO PII — Ley N.° 29733)
CREATE OR REPLACE VIEW public.view_research_interaction_logs
WITH (security_invoker = true) AS
SELECT
    ae.id AS event_id,
    ae.tenant_id,
    e.student_id_pseudo,
    s.id AS section_id,
    s.study_condition,
    c.id AS course_id,
    act.id AS activity_id,
    act.activity_type,
    qa.id AS attempt_id,
    qa.origin AS attempt_origin,
    qa.recommendation_id,
    q.knowledge_component_id,
    q.id AS question_id,
    q.difficulty AS question_difficulty_prior,
    ae.is_correct,
    ae.response_time_seconds,
    ae.response_time_ms,
    ae.attempt_number,
    ae.question_sequence,
    qa.status AS attempt_status,
    qa.criterion_met,
    ae.event_timestamp,
    pred_lat.model_version,
    pred_lat.predicted_recall_probability,
    pred_lat.predicted_forgetting_risk
FROM public.answer_events ae
JOIN public.quiz_attempts qa ON qa.id = ae.attempt_id
JOIN public.enrollments e ON e.id = qa.enrollment_id
JOIN public.sections s ON s.id = e.section_id
JOIN public.activities act ON act.id = qa.activity_id
JOIN public.courses c ON c.id = act.course_id
JOIN public.questions q ON q.id = ae.question_id
LEFT JOIN LATERAL (
    SELECT
        mv.version AS model_version,
        p.predicted_recall_probability,
        p.estimated_risk AS predicted_forgetting_risk
    FROM public.predictions p
    LEFT JOIN public.model_versions mv ON mv.id = p.model_version_id
    WHERE p.student_id = ae.student_id
      AND p.knowledge_component_id = ae.knowledge_component_id
      AND p.input_event_cutoff <= ae.event_timestamp
    ORDER BY p.input_event_cutoff DESC, p.created_at DESC
    LIMIT 1
) pred_lat ON true;

REVOKE ALL ON public.view_research_interaction_logs FROM anon;
GRANT SELECT ON public.view_research_interaction_logs TO authenticated;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        GRANT SELECT ON public.view_research_interaction_logs TO service_role;
        GRANT ALL ON public.kc_relationships TO service_role;
    END IF;
END $$;

COMMIT;
