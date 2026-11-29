-- ============================================================================
-- MIGRATION: 20261124010000_r3_0_contracts_traceability_recovery.sql
-- Fase R3.0: Contract & Schema Readiness
--
-- 1. ENUMs de origen de aprendizaje y estado de adaptación.
-- 2. Extensión de public.recommendations (started_at, snapshot de actividad, unicidad activa).
-- 3. Extensión de public.quiz_attempts (trazabilidad, origen, recuperación de adaptación).
-- 4. Extensión de public.content_exposure_events (trazabilidad, origen).
-- 5. Trigger de validación de pertenencia multi-tenant y estudiante (SECURITY DEFINER).
-- ============================================================================

-- 1. Crear ENUMs de origen de actividad y estado de procesamiento adaptativo
DO $$
BEGIN
  IF to_regtype('public.learning_origin_enum') IS NULL THEN
    CREATE TYPE public.learning_origin_enum AS ENUM (
      'recommendation',
      'catalog',
      'diagnostic',
      'direct',
      'legacy_unknown'
    );
  END IF;

  IF to_regtype('public.adaptation_status_enum') IS NULL THEN
    CREATE TYPE public.adaptation_status_enum AS ENUM (
      'not_applicable',
      'pending',
      'completed',
      'failed'
    );
  END IF;
END
$$;

-- 2. Extender public.recommendations
ALTER TABLE public.recommendations
  ADD COLUMN IF NOT EXISTS started_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS requires_quiz boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS linked_activity_id uuid NULL;

-- CHECK constraint para snapshot de actividad requerida
ALTER TABLE public.recommendations
  DROP CONSTRAINT IF EXISTS chk_recommendations_requires_quiz_activity;
ALTER TABLE public.recommendations
  ADD CONSTRAINT chk_recommendations_requires_quiz_activity
  CHECK (requires_quiz = false OR linked_activity_id IS NOT NULL);

-- FK a public.activities
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_recommendations_linked_activity'
  ) THEN
    ALTER TABLE public.recommendations
      ADD CONSTRAINT fk_recommendations_linked_activity
      FOREIGN KEY (linked_activity_id) REFERENCES public.activities(id)
      ON DELETE RESTRICT;
  END IF;
END
$$;

-- Pre-flight obligatorio antes de crear índice único parcial
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.recommendations
    WHERE tenant_id IS NULL OR student_id IS NULL OR knowledge_component_id IS NULL
  ) THEN
    RAISE EXCEPTION 'R3.0: active recommendation key columns must be NOT NULL before unique index';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.recommendations
    WHERE status IN ('pending', 'delivered', 'in_progress')
    GROUP BY tenant_id, student_id, knowledge_component_id
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'R3.0: duplicate active recommendations exist; resolve them before creating uq_recommendations_active_student_kc';
  END IF;
END
$$;

-- Unicidad de recomendación activa por alumno, tenant y KC
CREATE UNIQUE INDEX IF NOT EXISTS uq_recommendations_active_student_kc
  ON public.recommendations (tenant_id, student_id, knowledge_component_id)
  WHERE status IN ('pending', 'delivered', 'in_progress');

-- 3. Extender public.quiz_attempts para trazabilidad y recuperación
ALTER TABLE public.quiz_attempts
  ADD COLUMN IF NOT EXISTS origin public.learning_origin_enum NOT NULL DEFAULT 'legacy_unknown',
  ADD COLUMN IF NOT EXISTS recommendation_id uuid NULL,
  ADD COLUMN IF NOT EXISTS adaptation_status public.adaptation_status_enum NOT NULL DEFAULT 'not_applicable',
  ADD COLUMN IF NOT EXISTS adaptation_error_code text NULL,
  ADD COLUMN IF NOT EXISTS adaptation_updated_at timestamptz NULL;

-- FK a public.recommendations
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_quiz_attempts_recommendation'
  ) THEN
    ALTER TABLE public.quiz_attempts
      ADD CONSTRAINT fk_quiz_attempts_recommendation
      FOREIGN KEY (recommendation_id) REFERENCES public.recommendations(id)
      ON DELETE RESTRICT;
  END IF;
END
$$;

-- Coherencia entre origin y recommendation_id en quiz_attempts
ALTER TABLE public.quiz_attempts
  DROP CONSTRAINT IF EXISTS chk_quiz_attempts_origin_recommendation;
ALTER TABLE public.quiz_attempts
  ADD CONSTRAINT chk_quiz_attempts_origin_recommendation CHECK (
    (origin = 'recommendation' AND recommendation_id IS NOT NULL)
    OR (origin <> 'recommendation' AND recommendation_id IS NULL)
  );

CREATE INDEX IF NOT EXISTS idx_quiz_attempts_recommendation_id
  ON public.quiz_attempts (recommendation_id)
  WHERE recommendation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_quiz_attempts_pending_adaptation
  ON public.quiz_attempts (student_id, adaptation_status)
  WHERE adaptation_status IN ('pending', 'failed');

-- 4. Extender public.content_exposure_events para trazabilidad
ALTER TABLE public.content_exposure_events
  ADD COLUMN IF NOT EXISTS origin public.learning_origin_enum NOT NULL DEFAULT 'legacy_unknown',
  ADD COLUMN IF NOT EXISTS recommendation_id uuid NULL;

-- FK a public.recommendations
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_content_exposure_events_recommendation'
  ) THEN
    ALTER TABLE public.content_exposure_events
      ADD CONSTRAINT fk_content_exposure_events_recommendation
      FOREIGN KEY (recommendation_id) REFERENCES public.recommendations(id)
      ON DELETE RESTRICT;
  END IF;
END
$$;

-- Coherencia entre origin y recommendation_id en content_exposure_events
ALTER TABLE public.content_exposure_events
  DROP CONSTRAINT IF EXISTS chk_content_exposure_events_origin_recommendation;
ALTER TABLE public.content_exposure_events
  ADD CONSTRAINT chk_content_exposure_events_origin_recommendation CHECK (
    (origin = 'recommendation' AND recommendation_id IS NOT NULL)
    OR (origin <> 'recommendation' AND recommendation_id IS NULL)
  );

CREATE INDEX IF NOT EXISTS idx_content_exposure_events_recommendation_id
  ON public.content_exposure_events (recommendation_id)
  WHERE recommendation_id IS NOT NULL;

-- 5. Validación de pertenencia multi-tenant / mismo estudiante para recommendation_id
CREATE OR REPLACE FUNCTION public.validate_recommendation_ownership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rec_student_id uuid;
  v_rec_tenant_id uuid;
BEGIN
  IF NEW.recommendation_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT student_id, tenant_id
    INTO v_rec_student_id, v_rec_tenant_id
    FROM public.recommendations
   WHERE id = NEW.recommendation_id
   FOR KEY SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'recommendation_id % does not exist', NEW.recommendation_id;
  END IF;

  IF v_rec_student_id IS DISTINCT FROM NEW.student_id OR v_rec_tenant_id IS DISTINCT FROM NEW.tenant_id THEN
    RAISE EXCEPTION 'recommendation_id % does not belong to student % in tenant %',
      NEW.recommendation_id, NEW.student_id, NEW.tenant_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_quiz_attempt_recommendation ON public.quiz_attempts;
CREATE TRIGGER trg_validate_quiz_attempt_recommendation
  BEFORE INSERT OR UPDATE OF recommendation_id, student_id, tenant_id ON public.quiz_attempts
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_recommendation_ownership();

DROP TRIGGER IF EXISTS trg_validate_exposure_recommendation ON public.content_exposure_events;
CREATE TRIGGER trg_validate_exposure_recommendation
  BEFORE INSERT OR UPDATE OF recommendation_id, student_id, tenant_id ON public.content_exposure_events
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_recommendation_ownership();
