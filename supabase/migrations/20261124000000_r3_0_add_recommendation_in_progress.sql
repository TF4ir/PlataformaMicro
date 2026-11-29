-- ============================================================================
-- MIGRATION: 20261124000000_r3_0_add_recommendation_in_progress.sql
-- Fase R3.0: Contract & Schema Readiness
--
-- Incorpora el estado 'in_progress' al ENUM recommendation_status_enum.
-- Esta migración debe ejecutarse y confirmarse de manera independiente
-- antes de cualquier migración que use el nuevo valor en índices o constraints.
-- ============================================================================

ALTER TYPE public.recommendation_status_enum
  ADD VALUE IF NOT EXISTS 'in_progress' AFTER 'delivered';
