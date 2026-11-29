# R3_CONTRACTS.md — Contratos de Integración y Decisiones Funcionales (Fase R3.0)

- **Proyecto:** PlataformaMicro (`TF4ir/PlataformaMicro`)
- **Versión del contrato:** `3.0.0`
- **Estado:** Aprobado y alineado con el esquema físico tras completar verificaciones V01–V10 de R3.0. Base contractual vinculante para las fases R3.1–R3.5.
- **Base arquitectónica:** Next.js (Cloudflare Workers) · FastAPI (AWS Lambda) · Supabase PostgreSQL 15+ (RLS).
- **Propiedad única de contratos:** Backend Engineer es el único autorizado a modificar migraciones SQL, modelos Pydantic, rutas FastAPI, `openapi.json` y los tipos TypeScript generados. Frontend Engineer consume únicamente tipos generados y no inventa ni altera campos manualmente.

---

## 1. Máquina de Estados de Recomendaciones

### 1.1. Alineación con public.recommendation_status_enum

Se preserva el tipo ENUM existente en PostgreSQL y se agrega únicamente `'in_progress'`. No se eliminan valores existentes para mantener compatibilidad con registros históricos de R2.

| Valor en PostgreSQL | Rol en R3 | Descripción operativa |
|---|---|---|
| `pending` | Activo (no iniciado) | Recomendación emitida por el motor adaptativo, aún no iniciada por el estudiante. |
| `delivered` | Activo (compatibilidad R2) | Recomendación ya mostrada o notificada. En R3 se trata funcionalmente igual que `pending` como estado elegible para iniciar. |
| `in_progress` | Activo (en curso) | El estudiante seleccionó explícitamente la recomendación y el backend registró el inicio (`started_at`). |
| `completed` | Terminal | El estudiante completó la actividad requerida por la recomendación (`completed_at`). |
| `dismissed` | Terminal (compatibilidad R2) | Descartada o archivada explícitamente. No se reactiva. |
| `expired` | Terminal | Superó `expires_at` (7 días). Una recomendación pendiente también puede expirar si el contenido deja de estar publicado; una recomendación ya iniciada conserva su vínculo hasta su vencimiento. |

### 1.2. Reglas de Transición e Idempotencia

| Transición | Disparador autorizado | Precondiciones y validaciones en backend | Comportamiento idempotente |
|---|---|---|---|
| `pending` / `delivered` -> `in_progress` | `POST /api/v1/students/me/recommendations/{id}/start` | 1. Resolver el estudiante autenticado mediante el mapeo Auth–estudiante verificado y comprobar tenant.<br>2. `expires_at` no vencida.<br>3. `microcontents.status == 'published'` (si no, transicionar a `expired` y devolver 409 Conflict).<br>4. Resolver y persistir `requires_quiz`/`linked_activity_id` en la misma operación que inicia la recomendación. | Si ya está en `in_progress`, devolver primero el snapshot persistido y `started_at` original; no recalcular el vínculo ni invalidarlo por una despublicación posterior. |
| `in_progress` -> `completed` (con quiz requerido) | Automática dentro de `POST /api/v1/students/me/attempts/{attempt_id}/submit` | 1. El intento pertenece al alumno y referencia `recommendation_id`.<br>2. El intento se califica y persiste exitosamente (`quiz_attempts.status = 'completed'`).<br>3. No exige puntaje mínimo: completar el repaso equivale a realizar la actividad, no a aprobar. | Si el intento ya fue enviado o la recomendación ya está `completed`, responde 200 OK sin duplicar transición. |
| `in_progress` -> `completed` (sin quiz requerido) | `POST /api/v1/students/me/recommendations/{id}/complete` | 1. `requires_quiz == false`.<br>2. Estado actual es `in_progress` (debe haber sido iniciada previamente).<br>3. Si `requires_quiz == true`, el backend rechaza con 409 Conflict (`QUIZ_REQUIRED_TO_COMPLETE`). | Si ya está `completed`, retorna 200 OK con el `completed_at` original. |
| `pending` / `delivered` -> `expired` | Evaluación lazy en lectura/inicio o rutina de evaluación adaptativa | 1. `now() > expires_at`, o<br>2. El microcontenido no está publicado/disponible.<br>3. El cooldown nunca dispara expiración. | Transición idempotente; nunca reactiva estados terminales. |
| `in_progress` -> `expired` | Evaluación lazy o rutina adaptativa | Solo cuando `now() > expires_at`. La despublicación posterior al inicio no invalida el vínculo ya iniciado. | Si ya está `expired`, no reprocesar. Si existe un intento abierto vinculado (`quiz_attempts.status = 'in_progress'`), el intento transiciona automáticamente a `'abandoned'` con `completed_at = now()` para liberar el índice único `idx_quiz_attempts_active_unique`. |

### 1.3. Reglas de Abandono, Resolución de Quiz Obligatorio y Estados Terminales

1. **Visualización en dashboard:** Consultar `GET /api/v1/students/me/dashboard` o `GET /api/v1/students/me/recommendations` nunca cambia una recomendación a `in_progress` ni a `completed`. Para recomendaciones aún no iniciadas, el backend puede calcular un preview de `requires_quiz`/`linked_activity_id` sin persistirlo; la decisión definitiva se persiste atómicamente en `/start`.
2. **Abandono:** Si el estudiante cierra la pestaña o abandona la lectura/quiz sin enviar, la recomendación permanece en `in_progress`, no se genera una recomendación duplicada para ese KC y el dashboard presenta la acción "Continuar repaso".
3. **Resolución determinista de requires_quiz y linked_activity_id (en backend):**
   - **Prioridad 1:** Si existe un registro activo en `public.review_assignments` vinculado a `recommendation_id` con `activity_id IS NOT NULL` y esa actividad está publicada para la sección del alumno -> `requires_quiz = true`, `linked_activity_id = review_assignments.activity_id`.
   - **Prioridad 2:** Si no hay `review_assignments`, buscar una actividad publicada de tipo práctica/repaso asociada al mismo `knowledge_component_id` (vía `public.activity_questions -> questions.knowledge_component_id`) y sección matriculada del alumno (vía `public.activity_sections`). Si existe una única actividad canónica publicada -> `requires_quiz = true`, `linked_activity_id = activity.id`.
   - **Prioridad 3:** Si no existe actividad publicada elegible -> `requires_quiz = false`, `linked_activity_id = null`. La recomendación se cierra mediante botón explícito llamando a `/complete`.
   - **Estabilidad de la decisión:** al ejecutar `/start`, el backend resuelve y persiste la decisión (`requires_quiz` y `linked_activity_id`) para esa recomendación. Mientras permanezca `in_progress`, no debe cambiar por una edición posterior de la asignación o del catálogo. Se agregan las columnas mínimas en `recommendations` (`started_at`, `requires_quiz`, `linked_activity_id`) y la FK `fk_recommendations_linked_activity` a `public.activities(id) ON DELETE RESTRICT` (verificado en V07).
4. **Identidad y pertenencia:** Se verificó (V03) que `auth.users.id` y `public.profiles.id` comparten el mismo UUID (FK 1:1), y `student_id` en todas las tablas de dominio referencia a `public.profiles(id)`. El backend resuelve y valida siempre la existencia del perfil con `role = 'student'` y su `tenant_id`, exponiendo `student_id_pseudo` para cumplimiento ético en investigación (AGENTS.md regla 4.4).
5. **Estados terminales:** `completed`, `dismissed` y `expired` son inmutables. Si un KC requiere otro repaso tras vencer el cooldown, el motor emite una fila nueva en `public.recommendations`.
6. **Despublicación después del inicio:** la despublicación impide iniciar recomendaciones pendientes. Una recomendación ya iniciada conserva su actividad vinculada y debe poder finalizarse de forma consistente hasta su vencimiento; los endpoints de lectura de ese microcontenido/actividad deben permitir acceso al alumno propietario mientras la recomendación siga `in_progress`. Política confirmada en V10: si la recomendación expira por `now() > expires_at` con un intento aún en `'in_progress'`, el backend cierra el intento a `'abandoned'` con `completed_at = now()` para evitar ranuras huérfanas en el índice parcial de intentos activos.

---

## 2. Migración SQL Mínima en Supabase (PostgreSQL 15+)

**Restricción:** `public.answer_events` es estrictamente append-only y no se modifica. La trazabilidad hacia respuestas se resuelve mediante `answer_events.attempt_id -> quiz_attempts.recommendation_id`.

**Verificación puntual previa a la migración:** completada y documentada en `docs/engineering/context/R3_VERIFICATION_REGISTER.md` (V01–V10). Se verificaron la tabla física real de exposiciones (`public.content_exposure_events`), la relación de actividades, la equivalencia de identificadores Auth/perfil, la ausencia de duplicados activos y el comportamiento del ENUM `recommendation_status_enum`.

```sql
-- MIGRACIÓN 1 (independiente): 20261124000000_r3_0_add_recommendation_in_progress.sql
-- Ejecutar y confirmar esta migración antes de la migración 2.
-- El valor nuevo de un ENUM no debe usarse en índices/constraints dentro
-- de la misma transacción que lo incorpora (restricción transaccional de PostgreSQL).
ALTER TYPE public.recommendation_status_enum
  ADD VALUE IF NOT EXISTS 'in_progress' AFTER 'delivered';
```

```sql
-- MIGRACIÓN 2: 20261124010000_r3_0_contracts_traceability_recovery.sql
-- Ejecutar únicamente después de confirmar la migración 1.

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

-- 2. Extender public.recommendations con marca temporal de inicio y snapshot de actividad requerida
ALTER TABLE public.recommendations
  ADD COLUMN IF NOT EXISTS started_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS requires_quiz boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS linked_activity_id uuid NULL;

-- CHECK estable para el snapshot de actividad.
ALTER TABLE public.recommendations
  DROP CONSTRAINT IF EXISTS chk_recommendations_requires_quiz_activity;
ALTER TABLE public.recommendations
  ADD CONSTRAINT chk_recommendations_requires_quiz_activity
  CHECK (requires_quiz = false OR linked_activity_id IS NOT NULL);

-- FK confirmada en V02/V07: vincula con public.activities(id) ON DELETE RESTRICT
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

-- PRE-FLIGHT OBLIGATORIO: confirmar que tenant_id, student_id y
-- knowledge_component_id son NOT NULL y verificar duplicados activos.
-- Comprobado en V05: 0 duplicados, 0 nulos.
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

-- Garantizar una sola recomendación activa por alumno/KC.
CREATE UNIQUE INDEX IF NOT EXISTS uq_recommendations_active_student_kc
  ON public.recommendations (tenant_id, student_id, knowledge_component_id)
  WHERE status IN ('pending', 'delivered', 'in_progress');

-- 3. Extender public.quiz_attempts para trazabilidad y recuperación de inferencia
ALTER TABLE public.quiz_attempts
  ADD COLUMN IF NOT EXISTS origin public.learning_origin_enum NOT NULL DEFAULT 'legacy_unknown',
  ADD COLUMN IF NOT EXISTS recommendation_id uuid NULL,
  ADD COLUMN IF NOT EXISTS adaptation_status public.adaptation_status_enum NOT NULL DEFAULT 'not_applicable',
  ADD COLUMN IF NOT EXISTS adaptation_error_code text NULL,
  ADD COLUMN IF NOT EXISTS adaptation_updated_at timestamptz NULL;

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

-- Coherencia entre origin y recommendation_id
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

-- 4. Extender tabla de exposiciones a microcontenidos (public.content_exposure_events verificado en V01)
ALTER TABLE public.content_exposure_events
  ADD COLUMN IF NOT EXISTS origin public.learning_origin_enum NOT NULL DEFAULT 'legacy_unknown',
  ADD COLUMN IF NOT EXISTS recommendation_id uuid NULL;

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

-- 5. Validación de pertenencia multi-tenant / mismo estudiante para recommendation_id.
-- Implementado como SECURITY DEFINER con search_path explícito para validar autoritativamente
-- sin verse afectado por políticas RLS del invocador y prevenir fugas de información.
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
```

### Notas de Seguridad RLS sobre la Migración
- No se crean nuevas tablas; las políticas RLS existentes sobre `recommendations`, `quiz_attempts` y `content_exposure_events` siguen aplicando a las nuevas columnas.
- La función `validate_recommendation_ownership()` utiliza `SECURITY DEFINER` y `SET search_path = public, pg_temp` para consultar `recommendations` independientemente del rol o vista filtrada de la sesión.
- El trigger valida cambios de `student_id` y `tenant_id` junto con `recommendation_id` utilizando comparación segura con NULL (`IS DISTINCT FROM`).
- `ON DELETE RESTRICT` conserva la trazabilidad histórica de recomendaciones en `quiz_attempts` y `content_exposure_events`; `SET NULL` es incompatible con el CHECK que exige ID cuando `origin = 'recommendation'`.
- `legacy_unknown` evita atribuir falsamente a `direct` o `catalog` los eventos históricos anteriores a R3. Las escrituras nuevas deben enviar un `origin` explícito desde el servicio backend.
- Migraciones validadas localmente con pruebas automáticas en `services/ml-api/tests/test_r3_schema_and_contracts.py`.

---

## 3. Reglas de Cold-Start y Cooldown

El backend calcula el campo discriminador `plan_state` dentro de `GET /api/v1/students/me/dashboard`. El frontend nunca infiere el estado contando arrays vacíos.

### 3.1. Precedencia Determinista de plan_state

| Prioridad | Valor de `plan_state` | Condición evaluada en backend | Acción principal en Dashboard (`primary_cta`) | Origen que debe enviar el frontend al iniciar |
|---|---|---|---|---|
| 1 | `active_in_progress` | Existe al menos una recomendación con `status = 'in_progress'`. | "Continuar repaso" hacia la recomendación en curso. | `recommendation` + `recommendation_id` |
| 2 | `active_recommendations` | Existen recomendaciones en `pending` o `delivered` (y ninguna `in_progress`). | "Comenzar repaso" en la recomendación de mayor prioridad. | `recommendation` + `recommendation_id` |
| 3 | `cooldown_all_active` | El alumno tiene historial (`total_interactions > 0`), no hay recomendaciones activas y al menos un KC fue descartado por `cooldown_active` (`anti_fatigue_hours = 24`). | Mostrar fecha/hora `next_review_available_at` y botón secundario "Explorar contenidos" (catálogo voluntario). | `catalog` (`recommendation_id: null`) |
| 4 | `cold_start_diagnostic` | Sin recomendaciones activas, sin historial suficiente y existe un cuestionario diagnóstico publicado y asignado a la sección del alumno sin intento completado. | "Iniciar diagnóstico inicial" hacia `/quiz/{activity_id}?origin=diagnostic`. | `diagnostic` (`recommendation_id: null`) |
| 5 | `cold_start_teacher_path` | Sin diagnóstico pendiente, pero existe una ruta/secuencia inicial publicada y asignada por el docente para la sección. | "Empezar primer tema" hacia `/learn/{microcontent_id}?origin=direct`. | `direct` (`recommendation_id: null`) |
| 6 | `cold_start_catalog` | Sin diagnóstico ni ruta inicial, pero existen microcontenidos publicados accesibles para los cursos del estudiante. | Mostrar catálogo organizado por curso y tema con etiqueta "Exploración inicial". | `catalog` (`recommendation_id: null`) |
| 7 | `no_content_available` | No existen actividades ni microcontenidos publicados accesibles para las secciones matriculadas del alumno. | Estado vacío informativo sin CTA falso: "Tu docente aún no ha publicado contenidos para tus cursos." | N/A |

### 3.2. Reglas Estrictas de Cooldown

- El periodo de `anti_fatigue_hours` (24 horas por defecto) permanece configurable exclusivamente por variables/configuración del backend R2.
- `cooldown_all_active` solo se devuelve después de que el motor confirme que no queda ningún candidato elegible para recomendar y que todos los candidatos que sí requieren repaso están temporalmente bloqueados por cooldown. No basta con que exista un único KC en cooldown.
- En ese estado, `next_review_available_at` es el mínimo `cooldown_until` de los KCs que bloquean la generación de recomendaciones.
- Si no existe ningún KC que requiera repaso y no hay recomendaciones pendientes, `plan_state` devuelve `all_up_to_date` (estado positivo: "Estás al día con tus repasos") con acceso voluntario al catálogo (`origin = 'catalog'`). Si hay KCs que requieren repaso pero no tienen contenido disponible, la condición debe resolverse como falta de contenido, no como `all_up_to_date`.

---

## 4. Flujo Síncrono de Evaluación, Latencia y Recuperación Ante Fallos

### 4.1. Presupuesto de Latencia en AWS Lambda

Se conserva el flujo síncrono de R2 sin introducir Redis ni colas externas:
1. **Fase A (Transacción crítica de evaluación):** Validar intento, calcular score y `correct_answers`, cerrar `quiz_attempts.status = 'completed'`, fijar `adaptation_status = 'pending'`, y (si aplica) transicionar `recommendations.status = 'completed'`. Commit inmediato en PostgreSQL.
2. **Fase B (Procesamiento predictivo y adaptativo):** adquirir el bloqueo por estudiante/tenant; volver a leer `adaptation_status` después de adquirirlo; si ya está `completed`, devolver sin reprocesar. En una única operación idempotente por `attempt_id`, actualizar `student_knowledge_states`, generar/guardar `predictions`, ejecutar `adaptation_engine.evaluate()` y persistir `adaptation_status = 'completed'` junto con `adaptation_updated_at`. Todas las escrituras persistentes de B deben confirmarse atómicamente o contar con claves de idempotencia equivalentes por intento.
3. **Uso del bloqueo:** el mismo identificador de bloqueo debe utilizarse en submit y recover. No mantener una transacción SQL abierta durante llamadas de red a otro servicio ML/LLM. Si la inferencia es remota, calcular fuera de la transacción y volver a validar/serializar la escritura con un mecanismo de versión o bloqueo antes de persistir.
4. **Margen de timeout:** el timeout interno debe configurarse respecto del timeout real de Lambda y del margen requerido para persistir el fallo/responder; 8.0 segundos es solo un ejemplo, no un valor fijo.

### 4.2. Comportamiento ante Fallo Parcial

Si la Fase A hizo commit pero la Fase B lanza excepción o supera el timeout interno:
- No se hace rollback de la nota ni de `answer_events`.
- El backend actualiza `quiz_attempts.adaptation_status = 'failed'`, registra `adaptation_error_code` (ej. `INFERENCE_TIMEOUT`, `ADAPTATION_ERROR`) y retorna 200 OK con:
  - `evaluation`: completo (puntaje, aciertos, tiempo).
  - `adaptation.status`: `"failed"` (o `"pending"`).
  - `adaptation.recoverable`: `true`.
- **UI en Frontend:** Muestra inmediatamente la calificación del estudiante y un banner no alarmista: "Tus respuestas ya se guardaron. Estamos terminando de actualizar tu plan de repaso." con botón "Actualizar mi plan ahora".
- **Recuperación idempotente:** El botón invoca `POST /api/v1/students/me/attempts/{attempt_id}/recover-adaptation`.
  - Nunca crea un nuevo `quiz_attempt` ni reinserta/modifica `answer_events`.
  - Adquiere el mismo bloqueo por tenant/estudiante y vuelve a leer el estado después de adquirirlo.
  - Si `adaptation_status == 'completed'`, responde 200 OK sin reprocesar.
  - Si `adaptation_status IN ('pending', 'failed')`, aplica la Fase B de forma atómica/idempotente. Si hubo escrituras parciales en un sistema externo, cada paso debe contar con una clave de deduplicación derivada de `attempt_id`.
  - Si falla nuevamente, conserva el intento y la evaluación; registra un código estable, no detalles internos sensibles.

---

## 5. Cadena de Trazabilidad y Versionado Experimental

### 5.1. Cadena Real en Base de Datos (sin tabla study_session redundante)

```text
public.recommendations (id, prediction_id, policy_name, policy_version, selection_method, decision_reason, created_at)
        │
        ├──> public.content_exposure_events (recommendation_id, origin, duration_seconds, created_at)
        │
        └──> public.quiz_attempts (recommendation_id, origin, score, adaptation_status, started_at, completed_at)
                    │
                    └──> public.answer_events [APPEND-ONLY] (attempt_id, question_id, is_correct, response_time_ms)
                                │
                                └──> public.student_knowledge_states (student_id, kc_id, p_mastery, total_interactions)
```

### 5.2. Reglas de Versionado

- `policy_name`, `policy_version`, `selection_method`, `decision_reason` y `created_at` se leen directamente desde `public.recommendations`.
- `model_version` se obtiene en backend mediante `LEFT JOIN public.predictions p ON p.id = r.prediction_id` (o desde el metadato de la última estimación del KC en `/progress`).
- **Regla de confianza cero al cliente:** Ningún endpoint POST/`PATCH` del estudiante acepta `model_version`, `policy_version`, `selection_method` ni `is_correct` en el request body.
- **Datos históricos:** Si un registro previo a R3 no posee `prediction_id` o `model_version`, la API devuelve `null` (nunca valores inventados).

---

## 6. Mapeo de reason_code a Matriz de Lenguaje Pedagógico Empático

El backend sigue registrando `decision_reason` (texto técnico exacto de R2) en PostgreSQL para auditoría e investigación, pero expone además `reason_code` y `retention_band` estructurados. El frontend para estudiantes jamás muestra `decision_reason` crudo ni decimales de probabilidad en mensajes de alerta, sino que traduce `reason_code` y `retention_band` usando el catálogo determinista siguiente.

### 6.1. Catálogo de reason_code (Backend -> UI Estudiante)

| `reason_code` (API) | Condición en `adaptation_engine.py` | `selection_method` | Etiqueta corta en tarjeta | Mensaje empático en UI (Estudiante) |
|---|---|---|---|---|
| `COLD_START_INITIAL` | Arranque en frío ($N < 3$) | `rule_based_fallback` | En exploración | "Buen punto de partida para conocer este tema y personalizar tus repasos." |
| `SCHEDULED_CANONICAL` | Falta historial empírico suficiente | `rule_based_fallback` | Repaso programado | "Este tema forma parte de tu calendario inicial de repaso." |
| `BELOW_CONSOLIDATION_THRESHOLD` | Probabilidad actual $P \le \tau$ | `predictive_model` | Refuerzo sugerido | "Concepto por consolidar. Te sugerimos una breve lectura para fijar ideas clave." |
| `PROJECTED_DECAY_WINDOW` | Descenso proyectado al umbral en $\le 3$ días | `predictive_model` | Momento ideal | "Oportunidad recomendada para refrescar este concepto antes de que pierda fuerza." |
| `TEACHER_ASSIGNED` | Asignación explícita docente | `teacher_assigned` | Sugerido por tu docente | "Tu docente ha incluido este tema en tu plan de práctica." |

### 6.2. Matriz Visual de retention_band (Para /progress y Badges)

| `retention_band` (API) | Rango interno en backend | Insignia UI | Variante visual | Copy empático |
|---|---|---|---|---|
| `consolidated` | $P \ge 0.85$ y $N \ge 3$ | Consolidado | `success` (Verde) | "Concepto bien afianzado. Mantén tu buen ritmo." |
| `ideal_review` | $0.70 \le P < 0.85$ y $N \ge 3$ | Momento ideal para repasar | `info` (Azul) | "Oportunidad recomendada para refrescar este concepto antes de que decaiga." |
| `suggested_reinforcement` | $P < 0.70$ y $N \ge 3$ | Refuerzo sugerido | `warning` (Ámbar) | "Concepto por consolidar. Te sugerimos una breve lectura para fijar ideas clave." |
| `exploring` | Cold-start ($N < 3$) | En exploración | `secondary` (Gris) | "Concepto en proceso de diagnóstico inicial. Resuelve cuestionarios para personalizar tus repasos." |

**Regla de prohibición léxica:** Quedan prohibidas en toda la UI estudiantil frases como "Alto riesgo de olvido", "Has olvidado este tema", "Puntaje crítico" o "A punto de reprobar".

---

## 7. Contratos de Endpoints FastAPI (/api/v1)

Se reutilizan todos los endpoints de R2. Solo se agregan 2 endpoints nuevos (`/start` y `/recover-adaptation`) y se extienden de forma retrocompatible los payloads existentes.

### 7.1. GET /api/v1/students/me/dashboard (Extendido)

- **Roles permitidos:** `student` (solo datos propios vía `auth.uid()`).
- **Cambios en StudentDashboardResponse:** Se agregan `plan_state`, `next_review_available_at`, `cold_start_context` y `pending_adaptation_attempt_id`. Si pueden existir varios intentos con adaptación pendiente/fallida, el campo singular representa de forma determinista el más antiguo recuperable (orden por `completed_at`, luego `id`); el endpoint debe permitir recuperarlos sucesivamente. No ocultar otros pendientes sin una política explícita. Para recomendaciones `pending`/`delivered`, `requires_quiz` y `linked_activity_id` pueden ser un preview calculado; para `in_progress`, deben proceder del snapshot persistido.

```json
{
  "summary": {
    "available_microcontents": 18,
    "pending_activities": 2,
    "completed_quizzes": 5,
    "pending_reviews": 1,
    "in_progress_reviews": 0
  },
  "plan_state": "active_recommendations",
  "next_review_available_at": null,
  "pending_adaptation_attempt_id": null,
  "cold_start_context": {
    "diagnostic_activity_id": null,
    "diagnostic_title": null,
    "initial_microcontent_id": null,
    "initial_microcontent_title": null
  },
  "learning_plan": [
    {
      "id": "e0e29202-3c87-434a-9b16-52c6f37cfc0a",
      "knowledge_component_id": "a4d46b7a-8ef0-48e0-a7d1-e9fbdfc236f0",
      "knowledge_component_name": "Leyes de Newton",
      "course_name": "Física",
      "microcontent": {
        "id": "f5b801a6-f28a-446f-b258-00dc1b4bc043",
        "title": "Segunda Ley de Newton: Fuerza y Aceleración",
        "content_type": "text_summary",
        "estimated_duration_seconds": 300
      },
      "status": "pending",
      "priority_rank": 1,
      "selection_method": "predictive_model",
      "reason_code": "BELOW_CONSOLIDATION_THRESHOLD",
      "retention_band": "suggested_reinforcement",
      "requires_quiz": true,
      "linked_activity_id": "9f10b4c1-1122-4a2b-8c3d-1234567890ab",
      "policy_version": "1.0.0",
      "model_version": "das3h-v1.2",
      "created_at": "2026-11-21T20:56:18.000Z",
      "started_at": null,
      "scheduled_for": "2026-11-21T20:56:18.000Z",
      "cooldown_until": "2026-11-22T20:56:18.000Z",
      "expires_at": "2026-11-28T20:56:18.000Z",
      "completed_at": null
    }
  ],
  "last_activity": {
    "last_microcontent": {
      "id": "f5b801a6-f28a-446f-b258-00dc1b4bc043",
      "title": "Primera Ley de Newton",
      "knowledge_component_name": "Leyes de Newton",
      "studied_at": "2026-11-20T18:10:00.000Z"
    },
    "last_quiz_attempt": {
      "attempt_id": "3c71a200-0011-4455-99aa-bbccddeeff00",
      "activity_id": "9f10b4c1-1122-4a2b-8c3d-1234567890ab",
      "activity_title": "Práctica: Dinámica",
      "score": 80.0,
      "completed_at": "2026-11-20T18:22:00.000Z",
      "adaptation_status": "completed"
    }
  }
}
```

### 7.2. GET /api/v1/students/me/recommendations (Extendido)

- Retorna `list[RecommendationItemResponse]` usando exactamente el mismo esquema de ítems que `learning_plan` en 7.1.
- Query params opcionales: `include_completed: bool = false`, `include_expired: bool = false`.
- **Nota:** `decision_reason` puede omitirse o marcarse como campo interno no mostrable en UI estudiante para evitar filtración de lenguaje técnico.

### 7.3. POST /api/v1/students/me/recommendations/{recommendation_id}/start (NUEVO)

- **Roles permitidos:** `student` (dueño de la recomendación).
- **Request Body:** Vacío (`{}`) o `{ "idempotency_key": "uuid" }` opcional.
- **Response (200 OK):**

```json
{
  "recommendation_id": "e0e29202-3c87-434a-9b16-52c6f37cfc0a",
  "status": "in_progress",
  "started_at": "2026-11-21T21:10:00.000Z",
  "microcontent_id": "f5b801a6-f28a-446f-b258-00dc1b4bc043",
  "requires_quiz": true,
  "linked_activity_id": "9f10b4c1-1122-4a2b-8c3d-1234567890ab",
  "already_started": false
}
```

- **Errores:**
  - 404 Not Found: no existe o pertenece a otro estudiante.
  - 409 Conflict: recomendación en estado completed, dismissed, expired o microcontenido despublicado (`CONTENT_UNAVAILABLE`).

### 7.4. POST /api/v1/students/me/recommendations/{recommendation_id}/complete (Modificado)

- **Roles permitidos:** `student`.
- **Regla R3:**
  - Si `requires_quiz == true`, retorna 409 Conflict con `{ "code": "QUIZ_REQUIRED_TO_COMPLETE", "linked_activity_id": "..." }`.
  - Si status es `pending` o `delivered`, retorna 409 Conflict con `{ "code": "RECOMMENDATION_NOT_STARTED" }`.
  - Si `status == 'in_progress'` y `requires_quiz == false`, marca completed, fija `completed_at` y responde 200 OK.
  - Si ya está `completed`, responde 200 OK de forma idempotente.

### 7.5. POST /api/v1/students/me/microcontents/{microcontent_id}/exposures (Modificado)

- **Request Body** (campos nuevos opcionales con defaults seguros):

```json
{
  "exposure_type": "review_study",
  "duration_seconds": 185,
  "origin": "recommendation",
  "recommendation_id": "e0e29202-3c87-434a-9b16-52c6f37cfc0a"
}
```

- **Validación:** Si `origin == "recommendation"`, `recommendation_id` es obligatorio y debe pertenecer al estudiante autenticado, estar `in_progress` y apuntar al mismo `microcontent_id`. Si `origin != "recommendation"`, `recommendation_id` debe ser `null`. El backend deriva/valida el origen; nunca confía en el valor enviado por el cliente como autorización.

### 7.6. POST /api/v1/students/me/activities/{activity_id}/attempts (Modificado)

- **Request Body:**

```json
{
  "idempotency_key": "550e8400-e29b-41d4-a716-446655440000",
  "origin": "recommendation",
  "recommendation_id": "e0e29202-3c87-434a-9b16-52c6f37cfc0a"
}
```

- **Validación:** Si `origin == "recommendation"`, valida propiedad, tenant, estado `in_progress` y coincidencia exacta con el `linked_activity_id` persistido en la recomendación. Evitar promover silenciosamente una recomendación si `/start` es el disparador oficial del inicio; si se conserva esa compatibilidad, debe ejecutar exactamente las mismas validaciones de `/start` de forma atómica. El backend valida/deriva `origin`; no confía en él como dato de autorización. Si ya existe un intento `in_progress` para esa actividad y alumno, lo retoma de forma idempotente sin perder `recommendation_id`.

### 7.7. POST /api/v1/students/me/attempts/{attempt_id}/submit (Modificado)

- **Response (200 OK):** Separa explícitamente resultado observado y estado del procesamiento adaptativo. `recommendation_transition` será `null` cuando el intento no provenga de una recomendación. La repetición de `/submit` debe devolver el resultado persistido sin recalificar, duplicar `answer_events` ni volver a cerrar la recomendación.

```json
{
  "attempt_id": "3c71a200-0011-4455-99aa-bbccddeeff00",
  "status": "completed",
  "evaluation": {
    "score": 80.0,
    "correct_answers": 4,
    "total_questions": 5,
    "duration_seconds": 142,
    "completed_at": "2026-11-21T21:18:00.000Z"
  },
  "recommendation_transition": {
    "recommendation_id": "e0e29202-3c87-434a-9b16-52c6f37cfc0a",
    "previous_status": "in_progress",
    "current_status": "completed"
  },
  "adaptation": {
    "status": "completed",
    "recoverable": false,
    "error_code": null,
    "new_recommendations_count": 1,
    "updated_at": "2026-11-21T21:18:01.450Z"
  }
}
```

### 7.8. POST /api/v1/students/me/attempts/{attempt_id}/recover-adaptation (NUEVO)

- **Roles permitidos:** `student` (dueño del intento).
- **Comportamiento:**
  - Verifica que `quiz_attempts.status == 'completed'`.
  - Si `adaptation_status == 'completed'`, responde 200 OK sin reprocesar (`already_completed: true`).
  - Si `adaptation_status IN ('pending', 'failed')`, adquiere el bloqueo por tenant/estudiante, vuelve a leer el estado y ejecuta la Fase B idempotente. Las escrituras derivadas y el cambio a `completed` deben confirmarse atómicamente. Devuelve el bloque `adaptation`.

### 7.9. GET /api/v1/students/me/progress (Verificación de Separación Semántica)

Debe separar estrictamente en dos bloques explícitos por cada KC:

```json
{
  "knowledge_component_id": "a4d46b7a-8ef0-48e0-a7d1-e9fbdfc236f0",
  "knowledge_component_name": "Leyes de Newton",
  "course_name": "Física",
  "observed_metrics": {
    "attempts_count": 3,
    "total_answers": 15,
    "correct_answers": 12,
    "observed_accuracy": 0.80,
    "completed_reviews": 2,
    "last_activity_at": "2026-11-21T21:18:00.000Z"
  },
  "predictive_estimate": {
    "p_mastery": 0.782,
    "estimated_retention": 0.765,
    "confidence": 0.710,
    "retention_band": "ideal_review",
    "model_version": "das3h-v1.2",
    "estimated_at": "2026-11-21T21:18:01.450Z",
    "disclaimer_code": "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE"
  }
}
```

### 7.10. Endpoints Docentes (/api/v1/teacher/dashboard, /reports, /students) (Ajustes de Rigor)

- Todos los agregados por tema o sección deben incluir:
  - `sample_size_students`: número de estudiantes únicos con datos en el cálculo.
  - `sample_size_events`: número total de respuestas/intentos en el cálculo.
  - `period_start` / `period_end`: ventana temporal real del cálculo.
  - `low_sample_warning`: `true` cuando `sample_size_students < 5` o `sample_size_events < 15`.
- El resumen de recomendaciones docentes debe incluir conteos explícitos por `pending`, `in_progress`, `completed`, `expired` y `no_content_available_kcs`.
- **Autorización estricta:** Todo query docente filtra en backend y vía RLS por `sections.teacher_id = auth.uid()` (o rol admin del mismo `tenant_id`). Nunca exponer email u otros datos personales innecesarios; priorizar nombre visible y `student_code` (o `student_id_pseudo` en vistas de investigación).

---

## 8. Alineación de Navegación Frontend (apps/web/src/app/(student)/)

No se crean rutas duplicadas. La navegación del estudiante se mapea a las rutas existentes en Next.js App Router:

| Ítem de navegación | Ruta existente en Next.js | Uso principal en R3 |
|---|---|---|
| Inicio / Mi plan | `/dashboard` | Punto central: resumen real, Mi plan de aprendizaje y estados cold-start / cooldown. |
| Mis cursos y contenidos | `/courses` | Catálogo organizado por curso/tema (`origin=catalog`) y acceso a actividades asignadas. |
| Mis repasos | `/recommendations` | Bandeja completa de recomendaciones activas, en progreso e historial. |
| Mi progreso | `/progress` | Evolución observada separada visualmente de estimaciones predictivas (`retention_band`). |
| Lectura de repaso | `/learn/[id]?recommendationId=...&origin=...` | Lector de microcontenido con registro de exposición y CTA hacia quiz o finalización. |
| Cuestionario y resultados | `/quiz/[id]` y `/quiz/[id]/results` | Resolución segura sin filtrar respuestas, resultados + estado de adaptación + recuperación. |

*Nota sobre Perfil:* Se mantiene en el menú de usuario del encabezado (datos de sesión y cierre de sesión) sin crear una ruta `/profile` nueva salvo necesidad explícita.

---

## 9. Matriz de Permisos y Seguridad

| Acción / Recurso | student | teacher | Regla de verificación |
|---|---|---|---|
| Ver/iniciar/completar recomendación propia | Sí | No | Mapeo Auth–estudiante verificado + ownership en servicio + RLS |
| Iniciar recomendación de otro estudiante | No (404) | No (403) | Validación en servicio + trigger DB + RLS |
| Ver respuestas correctas antes de submit | No | Sí (sus actividades) | `GET /students/me/activities/{id}` omite `is_correct` y `explanation` |
| Modificar `p_mastery` o probabilidades | No | No | Solo escritura interna del motor ML en backend |
| Consultar progreso de estudiantes | Solo propio | Solo secciones del docente autenticado, resuelto mediante el mapeo de identidad verificado | Validación backend + RLS en `enrollments` / `sections` |

---

## 10. Criterios de Aceptación de la Fase R3.0 (Gate para Iniciar R3.1)

1. Las verificaciones puntuales del apartado 2 están registradas una sola vez en `docs/engineering/context/R3_VERIFICATION_REGISTER.md`, con rutas/objetos comprobados, evidencia y fecha.
2. Las decisiones que afectan el esquema están cerradas; la migración se divide para no consumir el nuevo ENUM antes del commit que lo incorpora.
3. Se ejecutó un preflight de duplicados, columnas, tipos, FK, RLS y políticas de borrado en el entorno local/preview. No se borraron ni transformaron registros históricos sin decisión documentada.
4. La migración de R3.0 se aplicó en local y se verificó rollback/recuperación según las capacidades del runner, sin pérdida de datos. Se probaron constraints de origen, pertenencia y unicidad activa.
5. El contrato OpenAPI queda definido/versionado y los tipos TypeScript se generan desde la fuente canónica, sin edición manual. Si los endpoints todavía no están implementados, se documentan como contrato futuro: su implementación pertenece a R3.1–R3.5.
6. PR `chore/r3-0-contracts-schema` revisado por Tech Lead y mergeado. Este gate no exige que todos los endpoints de R3 estén implementados; autoriza comenzar R3.1.

---

## 11. Secuencia de Ejecución R3.0–R3.5

La fase R3.0 cierra contratos, esquema y decisiones; no debe confundirse con la implementación completa de endpoints. La secuencia recomendada es:

| Fase | Alcance | Entregable / salida |
|---|---|---|
| **R3.0 — Base contractual y de datos** | Verificaciones puntuales del esquema; decisiones cerradas; migraciones seguras; contratos OpenAPI; registro de contexto. | PR `chore/r3-0-contracts-schema` aprobado. No se exige todavía completar todos los endpoints. |
| **R3.1 — Ciclo de vida de recomendaciones** | Estados, `/start`, `/complete`, expiración, unicidad activa y resolución estable de actividad vinculada. | Pruebas unitarias/de integración de transiciones, ownership e idempotencia. |
| **R3.2 — Origen y trazabilidad de actividad** | `origin` en exposiciones e intentos, relación con recomendación, creación/retoma de intentos y transición al enviar quiz. | Cadena recomendación → exposición → intento → `answer_events` validada sin modificar `answer_events`. |
| **R3.3 — Procesamiento adaptativo y recuperación** | Fases A/B, bloqueo por estudiante, persistencia atómica, manejo de timeout y `/recover-adaptation`. | Pruebas de repetición, concurrencia, fallo parcial y recuperación. |
| **R3.4 — Integración frontend estudiante** | Dashboard, Mi plan, Mis repasos, lector, quiz/resultados y progreso observado/predictivo. | UI consumiendo tipos generados; estados cold-start/cooldown/continuar repaso probados. |
| **R3.5 — Docente, integración y cierre** | Ajustes de reportes docentes, permisos/RLS, pruebas E2E y validación de release. | Un único gate de integración final y reporte R3.5. |

Se permite trabajo frontend en paralelo únicamente cuando el contrato OpenAPI correspondiente esté aprobado y los tipos se hayan generado. No se permite que frontend invente contratos provisionales ni altere tipos generados manualmente.

---

## 12. Política de Verificación y Uso del Contexto por Agentes

Para evitar auditorías repetitivas, todo agente que trabaje en R3 debe seguir este orden:
1. Leer `docs/engineering/context/R3_AGENT_CONTEXT.md`, `docs/engineering/context/R3_VERIFICATION_REGISTER.md` y este contrato.
2. Consultar el informe de cierre de la fase previa y ejecutar únicamente las pruebas relacionadas con los archivos/contratos que su tarea modifica.
3. No repetir auditorías generales de arquitectura, seguridad, despliegue o módulos M2/M3 ya cerrados, salvo que la tarea cambie esos componentes, exista evidencia de regresión o una prueba relevante falle.
4. Si una verificación del registro sigue vigente y los archivos/objetos referenciados no han cambiado, reutilizar la evidencia. Si cambió el objeto, verificar solo ese punto y actualizar el registro.
5. Al terminar una fase, entregar un reporte con cambios, pruebas ejecutadas, resultados, riesgos abiertos y referencias a los archivos. No repetir en el reporte una auditoría completa que ya está documentada.
6. Ejecutar una sola validación integral de R3 al cierre de R3.5. Antes de ello, usar gates de alcance acotado por fase, no auditorías completas repetidas.

**Regla para el agente:** no modificar el alcance, contratos, migraciones o decisiones cerradas de R3 por iniciativa propia. Si encuentra una incompatibilidad real, presentar evidencia concreta, proponer el cambio mínimo y actualizar este contrato/contexto antes de continuar.
