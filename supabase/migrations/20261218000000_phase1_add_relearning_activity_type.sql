-- Phase 1 (Step 1.1): Enum additions for quasi-experimental pilot readiness.
-- NOTE: Must execute and commit in its own transaction before referencing
-- 'relearning' or new enum types in constraints, defaults, or views.

ALTER TYPE public.activity_type_enum ADD VALUE IF NOT EXISTS 'relearning';

DO $$
BEGIN
    CREATE TYPE public.study_condition_enum AS ENUM (
        'experimental',
        'control_no_platform',
        'control_static'
    );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    CREATE TYPE public.kc_relationship_type_enum AS ENUM (
        'prerequisite',
        'related',
        'corequisite',
        'part_of'
    );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
