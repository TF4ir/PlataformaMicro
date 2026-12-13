# R3_AGENT_CONTEXT.md — Contexto persistente para agentes

- **Proyecto:** TF4ir/PlataformaMicro
- **Ámbito:** Ejecución R3.0–R3.5
- **Propósito:** Evitar auditorías repetidas, fijar el esquema físico real comprobado y preservar decisiones técnicas/funcionales entre tareas.
- **Referencia normativa:** Contratos detallados en `docs/engineering/contracts/R3_CONTRACTS.md` (versión 3.0.0) y evidencia de verificación en `docs/engineering/context/R3_VERIFICATION_REGISTER.md`. Prevalece el contrato aprobado y el esquema físico verificado; actualizar este contexto cuando cambie una decisión.

---

## 1. Arquitectura y límites conocidos

- **Monorepo:** `TF4ir/PlataformaMicro`.
- **Frontend:** `apps/web`, Next.js (App Router), React, TypeScript estricto, Tailwind CSS, shadcn/ui y Supabase SSR. Consume contratos mediante tipos generados desde OpenAPI (`packages/contracts/openapi/openapi.json`). Jamás define esquemas backend ni calcula predicciones en cliente.
- **Backend API:** `services/ml-api` (Python 3.12+, FastAPI, Pydantic v2, asyncpg, scikit-learn).
- **Persistencia e Identidad:** Supabase PostgreSQL 15+ con Row Level Security (RLS) estricto y Supabase Auth.
- **Propiedad de contratos:** Backend Engineer mantiene migraciones SQL, esquemas Pydantic, rutas, `openapi.json` y tipos TypeScript generados. Frontend Engineer consume únicamente tipos generados.

---

## 2. Decisiones y hechos físicos confirmados en R3.0 (CERRADOS)

1. **Tabla real de exposiciones (V01):** El nombre físico es `public.content_exposure_events` (creada en `20261103040000_content_exposure_events_m52.sql`). **No existe `public.microcontent_exposures`**. Es una tabla estrictamente append-only protegida por triggers contra `UPDATE`, `DELETE` y `TRUNCATE`. En R3.0 se añadieron las columnas `origin` (`learning_origin_enum`, default `'legacy_unknown'`) y `recommendation_id` (`uuid NULL REFERENCES public.recommendations(id) ON DELETE RESTRICT`).
2. **Relación de actividades y KC (V02):** `public.activities` se vincula con secciones mediante `public.activity_sections(activity_id, section_id)`, y con Knowledge Components indirectamente mediante `public.activity_questions(activity_id, question_id)` -> `public.questions.knowledge_component_id`. La resolución determinista de actividad canónica en `/start` persiste el snapshot en `recommendations.requires_quiz` y `recommendations.linked_activity_id` (FK `fk_recommendations_linked_activity` con `ON DELETE RESTRICT`).
3. **Mapeo Auth–Estudiante (V03):** `auth.users.id` y `public.profiles.id` comparten el mismo UUID (`profiles_id_fkey: FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE`). En todas las tablas educativas (`recommendations`, `quiz_attempts`, `content_exposure_events`, `enrollments`, `answer_events`), `student_id` referencia a `public.profiles(id)` donde `role = 'student'`. En endpoints FastAPI, la identidad se extrae del JWT criptográficamente verificado y resuelve el perfil autoritativo desde PostgreSQL (`services/ml-api/app/core/auth.py`). En investigación se anonimiza mediante `student_id_pseudo` (AGENTS.md regla 4.4).
4. **Valores de `recommendation_status_enum` (V04):** Contiene `pending` (1), `delivered` (2), `in_progress` (2.5), `completed` (3), `dismissed` (4), `expired` (5). El valor `delivered` ya existía. `in_progress` se incorporó en `supabase/migrations/20261124000000_r3_0_add_recommendation_in_progress.sql`.
5. **Unicidad de recomendaciones activas (V05):** Verificado pre-flight con 0 duplicados y 0 nulos. Índice único parcial creado: `uq_recommendations_active_student_kc` en `public.recommendations (tenant_id, student_id, knowledge_component_id) WHERE status IN ('pending', 'delivered', 'in_progress')`. Los estados terminales (`completed`, `dismissed`, `expired`) no están restringidos por este índice y permiten múltiples registros históricos.
6. **Trigger de pertenencia multi-tenant y estudiante (V06):** Función `public.validate_recommendation_ownership()` con `SECURITY DEFINER` y `SET search_path = public, pg_temp`. Compara con semántica nula segura (`IS DISTINCT FROM`) que `recommendation.student_id == NEW.student_id` y `recommendation.tenant_id == NEW.tenant_id`, rechazando cualquier intento de enlazar recomendaciones de otro alumno o tenant, con independencia de las vistas filtradas por RLS.
7. **Columnas y constraints nuevas (V07):** No existían columnas previas equivalentes. Creadas en `20261124010000_r3_0_contracts_traceability_recovery.sql` con valores por defecto compatibles (`legacy_unknown`, `not_applicable`, `requires_quiz = false`) y CHECK constraints de integridad bidireccional entre `origin` y `recommendation_id`.
8. **Runner de migraciones y regla de ENUMs (V08):** PostgreSQL 15 prohíbe usar un valor de ENUM recién agregado dentro de la misma transacción en índices o constraints (`ERROR 55P04`). Se separó de forma obligatoria en dos migraciones canónicas:
   - `20261124000000_r3_0_add_recommendation_in_progress.sql`
   - `20261124010000_r3_0_contracts_traceability_recovery.sql`
9. **Nuevos tipos ENUM (V09):** `public.learning_origin_enum` (`recommendation`, `catalog`, `diagnostic`, `direct`, `legacy_unknown`) y `public.adaptation_status_enum` (`not_applicable`, `pending`, `completed`, `failed`). Creados con manejo de idempotencia `IF to_regtype(...) IS NULL`.
10. **Ciclo de vida de intentos y regla de expiración (V10):** `attempt_status_enum` tiene 3 estados: `in_progress` (activo), `completed` (terminal) y `abandoned` (terminal). Existe índice único `idx_quiz_attempts_active_unique` que permite solo 1 intento `in_progress` por alumno/actividad. Si una recomendación expira teniendo un intento en `in_progress`, el backend debe forzar la transición del intento a `abandoned` con `completed_at = now()` para liberar la ranura del índice único.

---

## 3. Principios que no deben volver a auditarse ni alterarse

1. `public.answer_events` es **estrictamente append-only**: prohibido UPDATE, DELETE o reinserción de eventos históricos.
2. Trazabilidad: `answer_events.attempt_id` -> `quiz_attempts.recommendation_id` -> `recommendations`. No existe ni debe crearse una tabla `study_session`.
3. Cero colas externas en R3: no introducir Redis, Celery ni RabbitMQ. Flujo adaptativo síncrono con bloqueo transaccional por estudiante (`pg_advisory_xact_lock(hashtext('adaptation_' || student_id))`).
4. Evaluación observada inmutable: la nota y respuestas persisten en Fase A (commit inmediato). Si Fase B (inferencia/adaptación) falla, se registra `adaptation_status = 'failed'` y se recupera vía `/recover-adaptation` sin reinsertar respuestas ni crear otro intento.
5. Lenguaje pedagógico empático: proscritos mensajes alarmistas o culpabilizantes ("alto riesgo de olvido", "has olvidado"). Utilizar términos formativos: "Refuerzo sugerido", "Concepto por consolidar", "Momento ideal para repasar".

---

## 4. Dependencias y hoja de ruta para R3.1–R3.5

- **R3.1 (Máquina de estados en FastAPI):**
  - Implementar endpoints `POST /api/v1/students/me/recommendations/{id}/start` y `POST /api/v1/students/me/recommendations/{id}/complete`.
  - Persistir snapshot `requires_quiz` y `linked_activity_id` al iniciar.
  - Sincronizar transición a `completed` durante `submit_attempt` cuando el intento referencia la recomendación.
- **R3.2 (Procesamiento adaptativo y recuperación de fallos):**
  - Implementar endpoint `POST /api/v1/students/me/attempts/{attempt_id}/recover-adaptation`.
  - Transición atómica de `adaptation_status` (`pending` -> `completed` / `failed`).
- **R3.3 (Dashboard y Cold-Start):**
  - Extender `StudentDashboardResponse` con `plan_state`, `cold_start_context`, `next_review_available_at` y `pending_adaptation_attempt_id`.
  - Evaluar precedencia determinista de `plan_state` (1 a 7) en backend.
- **R3.4 (Experiencia del estudiante en Next.js):**
  - Consumir contratos generados desde OpenAPI (`packages/contracts/openapi/openapi.json`).
  - Implementar vistas de estudio, banners de sincronización no bloqueantes y CTAs adaptativos.
- **R3.5 (Consolidación docente y cierre de R3):**
  - Métricas de sección y retención agregada por Knowledge Component.
  - Gate de integración final.

---

## 5. Estado de Implementación R3.1 (Completado y Congelado para Frontend R3.4)

### A. Endpoints Implementados y Verificados
1. `POST /api/v1/students/me/recommendations/{recommendation_id}/start`:
   - Transiciona `pending` / `delivered` -> `in_progress` registrando `started_at`.
   - Persiste y devuelve el snapshot canónico `requires_quiz` y `linked_activity_id` conforme a jerarquía V02 (`review_assignments` -> actividad de tipo `practice`/`remediation`/`retention_check` publicada en sección con preguntas del KC -> fallback `requires_quiz = false`, `linked_activity_id = null`).
   - Idempotente: si ya está `in_progress`, retorna 200 OK con `already_started: true` y conserva `started_at` original.
   - Aplica Regla V10: si la recomendación ha expirado o el microcontenido/actividad vinculada dejó de estar disponible, fuerza la recomendación a `expired` y cualquier intento activo vinculado a `abandoned` dentro de la transacción permanente, respondiendo 409 Conflict (`RECOMMENDATION_EXPIRED` o `CONTENT_UNAVAILABLE`).
   - Rechaza estados terminales (`completed`, `dismissed`) con 409 Conflict (`RECOMMENDATION_TERMINAL_STATE`).
2. `POST /api/v1/students/me/recommendations/{recommendation_id}/complete`:
   - Si `requires_quiz == true`, rechaza con 409 Conflict (`QUIZ_REQUIRED_TO_COMPLETE` e incluye `linked_activity_id`).
   - Si el estado es `pending` o `delivered`, rechaza con 409 Conflict (`RECOMMENDATION_NOT_STARTED`).
   - Si `status == 'in_progress'` y `requires_quiz == false`, transiciona a `completed`, registra `completed_at` y responde 200 OK.
   - Idempotente si ya está `completed` (200 OK).
3. `POST /api/v1/students/me/microcontents/{microcontent_id}/exposures`:
   - Acepta y valida `origin` (`LearningOriginEnum`) y `recommendation_id`.
   - Valida pertenencia multi-tenant y estudiante con integridad referencial append-only en `content_exposure_events`.
   - Admite valores por defecto seguros para `started_at`, `session_id` e `idempotency_key`.
   - Rechaza combinaciones inválidas (`origin == 'recommendation'` sin `recommendation_id`, o `recommendation_id` presente con otro origen) con 422 Unprocessable Content.
4. `POST /api/v1/students/me/activities/{activity_id}/attempts`:
   - Acepta y valida `origin` y `recommendation_id`.
   - Retoma intentos activos `in_progress` existentes de forma idempotente sin sobrescribir el origen.
5. `POST /api/v1/students/me/attempts/{attempt_id}/submit`:
   - **Fase A (commit crítico e inmediato):** Califica el intento sobre `answer_events` inmutables, transiciona el intento a `status = 'completed'`, fija `adaptation_status = 'pending'` y transiciona la recomendación vinculada de `in_progress` a `completed` sin exigir puntaje mínimo.
   - **Fase B (procesamiento adaptativo bajo timeout):** Ejecuta la inferencia de retención y `adaptation_engine.evaluate_and_generate_recommendations` bajo bloqueo a nivel de transacción por estudiante (`pg_advisory_xact_lock(hashtext('adaptation_recovery_' || student_id))` dentro de `lock_conn.transaction()`), garantizando liberación automática de locks y compatibilidad total con PgBouncer en transaction pooling (puerto 6543). Si completa exitosamente, actualiza `quiz_attempts.adaptation_status = 'completed'`.
   - **Fallo parcial controlado:** Si la Fase B falla o excede el timeout interno seguro (5.0s), la Fase A permanece intacta en PostgreSQL. Se registra `adaptation_status = 'failed'` y `adaptation_error_code`, devolviendo 200 OK con el bloque `evaluation` calificado y `adaptation` marcado con `recoverable: true`.
6. `POST /api/v1/students/me/attempts/{attempt_id}/recover-adaptation`:
   - Permite al estudiante recuperar de forma idempotente el procesamiento adaptativo de un intento completado cuya Fase B quedó en `pending` o `failed`.
   - Aplica bloqueo consultivo por estudiante y re-lectura del estado (double-checked locking).
   - Si `adaptation_status == 'completed'`, responde 200 OK con `already_completed: true` sin reejecutar inferencia ni duplicar recomendaciones.
7. `GET /api/v1/students/me/dashboard` (y alias `/api/v1/learning/student/dashboard`):
   - Lectura estrictamente pura.
   - Expone `plan_state` con la precedencia exacta de 1 a 8 (`active_in_progress`, `active_recommendations`, `cooldown_all_active`, `all_up_to_date`, `cold_start_diagnostic`, `cold_start_teacher_path`, `cold_start_catalog`, `no_content_available`).
   - Expone `next_review_available_at`, `pending_adaptation_attempt_id` y `cold_start_context`.
   - Ítems de `learning_plan` enriquecidos con `reason_code`, `retention_band`, `requires_quiz`, `linked_activity_id`, `priority_rank`, `policy_version`, `model_version`, `started_at` y fechas clave.
8. `GET /api/v1/students/me/progress` (y alias):
   - Separación rigurosa de cada Knowledge Component en dos bloques explícitos: `observed_metrics` (mediciones empíricas exactas) y `predictive_estimate` (estimaciones probabilísticas, `retention_band`, `model_version`, `disclaimer_code`).
   - Optimizado con LATERAL JOIN sobre `predictions` y `model_versions` para latencia < 30ms.

### B. Contratos y Tipos Sincronizados
- `packages/contracts/openapi/openapi.json`: sincronizado mediante `scripts/sync_openapi.py` (45 rutas, 104 esquemas). Verificado con `scripts/sync_openapi.py --check`.
- `packages/contracts/typescript/src/schema.ts`: generado con `openapi-typescript@6.7.5`.
- Monorepo Typecheck: `npm run type-check` exitoso con 0 errores TypeScript en `apps/web`.
- Suite Completa de Tests Backend (`pytest`): 357 passed, 2 skipped, 0 failed (100% aprobado). Se corrigió la extracción de `new_recommendations_count` en Fase B, la preservación de `origin`/`recommendation_id` en reintentos con clave de idempotencia en `start_attempt` y `record_exposure`, y se alineó la suite M5.3 a la máquina de estados R3.1 (/start requerido antes de /complete).

### C. Delimitación de Fase Docente
- Las extensiones analíticas docentes (`/api/v1/teacher/dashboard`, `/reports`, `/students` con `sample_size_students`, `sample_size_events`, `low_sample_warning`) quedan formalmente diferidas para su consolidación en la Fase R3.5 conforme a la hoja de ruta oficial.

---

## 6. Componentes y Contratos Frontend Implementados en R3.4A (Para Reutilización en R3.4B)

### A. Contratos Tipados y Helpers Puros
1. `apps/web/src/lib/api/contracts.ts`: Reexporta los tipos generados en `packages/contracts/typescript/src/schema.ts` (`PlanStateEnum`, `RecommendationItemResponse`, `RecommendationStartRequest`, `RecommendationStartResponse`, `RecoverAdaptationResponse`, `ColdStartContext`, `StudentDashboardResponse`, `LearningOriginEnum`, etc.) como fuente única sin duplicar definiciones.
2. `apps/web/src/lib/pedagogical-empathy.ts`: Módulo puro (sin imports React/Next, testeable con `node --test`) con:
   - `mapReasonCode(reasonCode)`: catálogo exacto Sección 6.1 de `R3_CONTRACTS.md` + fallback seguro sin exponer `decision_reason`.
   - `mapRetentionBand(retentionBand)`: catálogo exacto Sección 6.2 (`consolidated` -> `success`, `ideal_review` -> `info`, `suggested_reinforcement` -> `warning`, `exploring` -> `secondary`) + fallback seguro.
   - `mapRecommendationStatus(status)` y `mapSelectionMethodLabel(method)`.
   - `FORBIDDEN_STUDENT_PHRASES` y `containsForbiddenPedagogicalLanguage(text)`.
3. `apps/web/src/lib/student-plan.ts`: Módulo puro para ordenamiento y resolución determinista de los 8 `plan_state` (`resolvePlanStateView`), `extractDashboardSummary`, `parseLastActivity`, `buildLearnNavigationUrl` (`/learn/{microcontent_id}?recommendationId={recommendation_id}&origin=recommendation`), `formatStartConflictMessage`, `mapAdaptationStatusBadge`, `formatDurationMinutes` y `formatStudentDateTime`.

### B. Clientes API Actualizados
1. `apps/web/src/lib/api/recommendations.ts`:
   - Consume tipos canónicos de `./contracts` (incluyendo `in_progress` en `RecommendationStatus`).
   - Agrega `startRecommendation(recommendationId, idempotencyKey)` -> `POST /api/v1/students/me/recommendations/{id}/start`.
   - Extiende `getStudentRecommendations(includeCompleted, { includeExpired, signal })` soportando `include_completed` e `include_expired`.
2. `apps/web/src/lib/api/learning.ts`:
   - Extiende `StudentDashboardResponse` con los campos R3 (`plan_state`, `next_review_available_at`, `pending_adaptation_attempt_id`, `cold_start_context`, `learning_plan`, `summary`, `last_activity`) y apunta `getDashboard()` al endpoint canónico `/api/v1/students/me/dashboard` preservando el fallback de transporte hacia Supabase.
   - Agrega `recoverAttemptAdaptation(attemptId)` -> `POST /api/v1/students/me/attempts/{attempt_id}/recover-adaptation` (sin fallback a Supabase).

### C. Componentes Compartidos y Hook Reutilizable
1. `apps/web/src/hooks/use-start-recommendation.ts`: Hook `useStartRecommendation` con bloqueo contra doble clic (`inFlightRef`), llamada idempotente a `/start`, navegación a `/learn/{microcontent_id}?recommendationId={recommendation_id}&origin=recommendation`, manejo de `409 Conflict` y recarga automática (`onConflictRefresh`).
2. `apps/web/src/components/student/recommendation-card.tsx`: Tarjeta empática compartida entre `/dashboard` y `/recommendations` (con modo `featured` para `active_in_progress`, badges de `retention_band`, motivo de `reason_code`, indicador `requires_quiz`, estado, fecha de vigencia y acción `/start`).
3. `apps/web/src/components/student/learning-plan-section.tsx`: Sección **"Mi plan de aprendizaje"** gobernada exclusivamente por `dashboard.plan_state` cubriendo explícitamente los 8 estados.
4. `apps/web/src/components/student/adaptation-recovery-banner.tsx`: Banner no bloqueante para `pending_adaptation_attempt_id` con botón **"Actualizar mi plan ahora"** -> `/recover-adaptation`.
5. `apps/web/src/components/ui/badge.tsx`: Agrega variante `info` (azul) para `ideal_review` y estado `in_progress`.

### D. Notas de Enlace para TASK R3.4B (`/learn/[id]`, `/quiz/[id]`, `/progress`)
- **Parámetros de entrada en `/learn/[id]`:** R3.4A navega hacia `/learn/{microcontent_id}?recommendationId={recommendation_id}&origin=recommendation` (y `?origin=direct` / `?origin=catalog` en cold-start). Actualmente `apps/web/src/app/(student)/learn/[id]/page.tsx` lee `searchParams.get("recommendation_id")`; en R3.4B debe actualizarse para leer `recommendationId` (manteniendo compatibilidad opcional con `recommendation_id`), enviar `origin` en `/exposures`, invocar `/complete` cuando `requires_quiz === false` o enlazar hacia `/quiz/{linked_activity_id}?recommendationId={recommendation_id}&origin=recommendation` cuando `requires_quiz === true`.
- **Parámetros en `/quiz/[id]`:** R3.4A navega hacia `/quiz/{diagnostic_activity_id}?origin=diagnostic` en `cold_start_diagnostic`; R3.4B deberá propagar `origin` y `recommendationId` en `POST /activities/{id}/attempts`, mostrar resultados + estado de `adaptation` en `/quiz/[id]/results` y ofrecer recuperación si `adaptation.recoverable === true`.
- **Reutilización en `/progress`:** R3.4B debe reutilizar `mapRetentionBand()` de `apps/web/src/lib/pedagogical-empathy.ts` para las insignias empáticas del bloque `predictive_estimate`.

### E. Implementación y Hallazgos de R3.4B (Completado)
1. **Contratos y Clientes API Actualizados:**
   - `apps/web/src/lib/api/contracts.ts`: Reexporta los esquemas R3.4B generados (`MicrocontentDetailResponse`, `RecordExposureRequest/Response`, `StartAttemptRequest/Response`, `SubmitAnswerRequest/Response`, `SubmitAttemptResponse`, `AttemptResultsResponse`, `StudentProgressDetailResponse`, `StudentKCMasteryProgress`, `KCObservedMetrics`, `KCPredictiveEstimate`, etc.).
   - `apps/web/src/lib/api/microcontents.ts`: `recordExposure()` apunta a `POST /api/v1/students/me/microcontents/{microcontent_id}/exposures` garantizando coherencia entre `origin` y `recommendation_id` (`null` si `origin !== 'recommendation'`). Agrega `listStudentCatalogMicrocontents()` (lectura RLS-scoped de microcontenidos publicados para exploración en `/courses`).
   - `apps/web/src/lib/api/learning.ts`: Agrega `startAttemptWithContext(activityId, StartAttemptRequest)` preservando la firma previa `startAttempt(activityId, idempotencyKey)` por compatibilidad con pruebas existentes (`learning-fallback-hardening.test.mjs`). Actualiza `getProgress()` hacia `GET /api/v1/students/me/progress` y enriquece `getStudentProgressFromSupabase()` con `observed_metrics` y `predictive_estimate` sin inventar estimaciones.
2. **Módulo Puro `apps/web/src/lib/student-flow.ts`:**
   - Centraliza resolución de `origin`, `recommendationId`/`recommendation_id`, `attemptId`/`attempt_id`, construcción de payloads (`/exposures`, `/attempts`), bifurcación R3.0 en `/learn/[id]`, guía empática ante `409 Conflict`, resolución de estado de adaptación en `/results` y normalización de KCs en `/progress`.
3. **Vistas Completadas del Recorrido Estudiantil:**
   - `apps/web/src/app/(student)/learn/[id]/page.tsx`: Contexto empático (`mapReasonCode` / `mapRetentionBand`), lectura con soporte de `analogy.body`/`analogy.text` y `keyTakeaways.number`/`label`, deduplicación de exposiciones por `sessionStorage` + `idempotency_key` + `inFlightRef`, y cierre según `requires_quiz` (`Continuar al cuestionario de repaso` vs `Finalizar repaso` vía `/complete` con manejo de `409`).
   - `apps/web/src/app/(student)/quiz/[id]/page.tsx`: Inicio y reanudación idempotente de intentos (`active_attempt_id` reanuda vía `POST /attempts` preservando trazabilidad), claves de idempotencia persistentes ante reintentos de red en `/attempts` y `/answers`, bloqueo de respuestas/explicaciones antes de finalizar en backend, cierre en dos fases con estados ligados a la operación real y preservación de `SubmitAttemptResponse` en `sessionStorage` al navegar hacia `/quiz/[id]/results?attemptId=...`.
   - `apps/web/src/app/(student)/quiz/[id]/results/page.tsx`: Separación en 3 bloques (Evaluación observada, Retroalimentación aprobada por backend tras intento completado, Estado del plan y recuperación), confirmación explícita de `recommendation_transition`, y reutilización de `AdaptationRecoveryBanner` cuando `adaptation.status` es `failed` o `pending` (`recoverable: true`).
   - `apps/web/src/app/(student)/progress/page.tsx`: Separación visual en dos columnas por KC (**Tu rendimiento observado** vs **Estimación de consolidación (modelo predictivo)** con `mapRetentionBand`, `estimated_at`, `model_version` discreto y explicación derivada de `disclaimer_code`), historial con enlace a `/quiz/[activity_id]/results?attemptId=[attempt_id]`, skeletons, estado vacío y botón `Reintentar`.
   - `apps/web/src/app/(student)/courses/page.tsx`: Identificación visual como **Exploración voluntaria del catálogo** y propagación estricta de `?origin=catalog` (sin `recommendationId`) en enlaces hacia `/learn/[id]` y `/quiz/[id]`.
4. **Hallazgos menores detectados para R3.5 / E2E:**
   - **Escala en `/students/me/progress`:** En la respuesta FastAPI, `observed_metrics.observed_accuracy` viene en escala `0..1` (`0.80`) mientras el campo legado `observed_accuracy` en raíz viene en `0..100` (`80.0`), y `analytics` no incluye `metric_meta` (solo lo emite el fallback Supabase). `normalizeProgressKCItem()` y `/progress/page.tsx` manejan ambos formatos de forma explícita.
   - **Contexto de `adaptation` en `/results`:** `GET /api/v1/students/me/attempts/{attempt_id}/results` no incluye `adaptation` ni `recommendation_transition`; se conserva la respuesta de `/submit` en `sessionStorage` y, si falta (p. ej. recarga o acceso directo desde `/progress`), se consulta `GET /students/me/dashboard` de forma no bloqueante como respaldo para detectar `pending_adaptation_attempt_id`.
   - **Orden `/exposures` vs `/complete` cuando `status == 'pending'`:** En `MicrocontentRepository.record_exposure`, enviar `recommendation_id` sobre una recomendación aún en `pending` completa silenciosamente la fila antes de `/complete`. `/learn/[id]` solo envía `recommendation_id` en `/exposures` cuando `status === 'in_progress'` (flujo normal tras `/start`), dejando que `/complete` dispare `409 RECOMMENDATION_NOT_STARTED` si se accede sin `/start`.
   - **Catálogo de microcontenidos para estudiantes:** `GET /api/v1/microcontents` en FastAPI exige rol docente/admin (`403` para estudiante), por lo que `/courses` consulta microcontenidos publicados vía Supabase RLS (`listStudentCatalogMicrocontents()`); evaluar en R3.5 si conviene añadir un endpoint REST dedicado `GET /api/v1/students/me/microcontents`.
   - **Pruebas automatizadas R3.4B:** `apps/web/src/tests/r3_4b_student_review_quiz_progress.test.mjs` (20 casos en 6 suites) ejecutada dentro de `npm --prefix apps/web test` (173 passed, 8 skipped de auth live sin credenciales, 0 failed), junto con `type-check`, `lint`, `next build` y `sync_openapi.py --check`. Además, se endurecieron casos borde: inicio previo `/start` también para `status === 'pending'` al continuar a quiz, validación de coincidencia `microcontentId` vs `recommendationId`, normalización de `sections` (`normalizeMicrocontentSections`), acotación de `response_time_seconds` a `(0, 3600]`, persistencia de `pendingFinalize`/claves por intento, conciliación de `sessionStorage` en `/results` y propagación real de `RecoverAdaptationResponse` desde `AdaptationRecoveryBanner`.


---

## 7. Contratos Backend Docentes y Fix Cold-Start Implementados en R3.5A (Congelados para Frontend R3.5B)

### A. Endpoints Docentes Actualizados y Nuevo Endpoint de Seguimiento
1. **`GET /api/v1/teacher/dashboard`** (`TeacherDashboardResponse`, query opcional `section_id`):
   - Agrega metadatos de muestra y periodo en raíz (`sample_size_students`, `sample_size_events`, `period_start`, `period_end`, `low_sample_warning` con umbral `sample_size_students < 5 or sample_size_events < 15`).
   - `average_accuracy` devuelve `null` cuando no hay evidencia observada (`0` respuestas/intentos), evitando clasificar a estudiantes sin evidencia como `"Refuerzo sugerido"` (`proficiency_distribution.insufficient_evidence` contabiliza alumnos sin intentos/respuestas).
   - Separa explícitamente `observed_summary: TeacherObservedSummary` (`participating_students`, `total_attempts`, `completed_attempts`, `total_answers`, `correct_answers`, `average_accuracy`, `average_score`, `period_start`, `period_end`) de `predictive_summary: TeacherPredictiveSummary` (`students_with_estimates`, `kcs_with_estimates`, `average_p_mastery`, `average_estimated_retention`, `retention_band_distribution`, `latest_model_version`, `last_estimated_at`, `disclaimer_code = "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE"`).
   - Incorpora `adaptive_cycle: AdaptiveCycleSummary` con `recommendations_by_status` (`pending` = `pending + delivered`, `delivered`, `in_progress`, `completed`, `expired`, `dismissed`, `total`), `top_recommended_kcs` (`TopRecommendedKCItem[]`) y `no_content_available_kcs` (`NoContentAvailableKCItem[]` con `published_microcontents_count = 0` y `affected_students_count`).
2. **`GET /api/v1/teacher/students`** (`TeacherStudentRecord[]`, queries opcionales `section_id`, `search`):
   - Añade `student_id_pseudo`, `course_id`, `course_name`, `completed_reviews_count`, `sample_size_events`, `low_sample_warning` y `predictive_summary: TeacherStudentPredictiveSnapshot`.
   - `observed_accuracy` es `null` cuando no hay respuestas/intentos y `status` usa `"Sin evidencia suficiente"` en lugar de falsos alertas; respuestas e intentos están aislados por `enrollments` de las secciones del docente.
3. **`GET /api/v1/teacher/students/{student_id}` (NUEVO)** (`TeacherStudentDetailResponse`, query opcional `section_id`):
   - Protegido estrictamente por relación docente–sección en `sections` + `enrollments` (`404` sin fuga de existencia si no pertenece al docente/tenant, `403` para rol `student`).
   - Retorna identidad sin PII (`student_id`, `student_code`, `student_id_pseudo`, `full_name`), `sections`, metadatos `SampleMetadata`, `observed_summary: TeacherStudentObservedSummary`, `predictive_summary: TeacherStudentPredictiveSnapshot`, `kc_breakdown: TeacherStudentKCDetail[]` (reutilizando `KCObservedMetrics` y `KCPredictiveEstimate`), `activity_history: TeacherStudentActivityHistoryItem[]`, `score_evolution: ScoreEvolutionItem[]` y `recommendations: TeacherStudentRecommendationItem[]` (sin exponer `decision_reason` crudo).
4. **`GET /api/v1/teacher/reports`** (`TeacherReportsResponse`, queries opcionales `section_id`, `course_id`):
   - Incluye metadatos `SampleMetadata` en raíz, en `sections_summary: SectionReportsMetric[]`, en `kc_performance_overview: KCPerformanceItem[]`, en `retention_growth_trajectory: GrowthTrajectoryItem[]` y en `top_error_questions: TeacherQuestionErrorMetric[]`.
   - Incorpora `score_distribution: ScoreDistributionBucket[]` (5 rangos `0-59%`, `60-69%`, `70-79%`, `80-89%`, `90-100%`), `observed_summary`, `predictive_summary` y `adaptive_cycle`.
   - Separa por cada KC `observed_metrics: TeacherKCObservedMetrics` y `predictive_estimate: TeacherKCPredictiveSummary`; con 0 respuestas, `ai_insight` es `null` sin divisiones por cero.
5. **`GET /api/v1/activities/{activity_id}/results`** (`ActivityResultsResponse`):
   - Incorpora `SampleMetadata` en raíz y en `sections_breakdown: SectionResultMetric[]`, `questions_breakdown: QuestionResultMetric[]` (añade `error_rate`), `kc_breakdown: KCResultMetric[]`.
   - Endurece aislamiento en `ActivityRepository`: en `teacher`, filtra métricas/intentos por secciones del docente (`s.teacher_id = auth.uid()`), bloqueando lectura de actividades asignadas solo a secciones de otro docente en el mismo curso/tenant; también corrige `GET /api/v1/courses/{course_id}/sections` (eliminado bypass `OR NOT EXISTS`) y `GET /api/v1/students/me/attempts/{attempt_id}/results` para verificar `s.teacher_id` cuando consulta un docente.

### B. Minimización de PII y Aislamiento Multi-Tenant / Sección
- Ningún payload docente selecciona ni expone `email`, teléfono, dirección ni `avatar_url`; solo `student_id`, `full_name`, `student_code` y `student_id_pseudo`.
- Filtros explícitos `section_id` o `course_id` no autorizados o de otro tenant rechazan con `403`/`404` sin fallback silencioso a todas las secciones; `get_teacher_courses` y `list_teacher_activities` filtran estrictamente por secciones asignadas al docente.

### C. Ajuste `COLD_START_TEACHER_PATH` (`services/ml-api/app/repositories/learning_repository.py`)
- Cuando `GET /api/v1/students/me/dashboard` resuelve `plan_state = "cold_start_teacher_path"`, consulta el primer microcontenido publicado (`is_published = true`) de las secciones matriculadas priorizando los KCs de la actividad asignada por el docente (`activity_questions` -> `order_index`), luego la unidad/curso de esa actividad y finalmente otros cursos matriculados, poblando `cold_start_context.initial_microcontent_id` y `cold_start_context.initial_microcontent_title` (o `null` si no existe ninguno publicado seleccionable).

### D. Contratos Sincronizados (OpenAPI & TypeScript para R3.5B)
- `packages/contracts/openapi/openapi.json`: actualizado con `scripts/sync_openapi.py` (46 rutas, 121 esquemas) y verificado sin diff (`--check`).
- `packages/contracts/typescript/src/schema.ts`: regenerado con `openapi-typescript@6.7.5` (`TeacherDashboardResponse`, `TeacherReportsResponse`, `TeacherStudentRecord`, `TeacherStudentDetailResponse`, `AdaptiveCycleSummary`, `NoContentAvailableKCItem`, `TopRecommendedKCItem`, `TeacherQuestionErrorMetric`, `ScoreDistributionBucket`, `ActivityResultsResponse`, etc.).
- Para **R3.5B (Frontend Docente)**: reexportar los nuevos tipos docentes desde `apps/web/src/lib/api/contracts.ts`, reemplazar definiciones manuales en `apps/web/src/lib/api/teacher.ts` y consumir `GET /api/v1/teacher/students/{student_id}`, `low_sample_warning` / `period_start` / `period_end`, `adaptive_cycle`, `top_error_questions` y `predictive_summary` con el disclaimer empático correspondiente.


### E. Portal Docente Implementado en R3.5B (Completado)
- **Contratos Canónicos y Helpers Puros:**
  - `apps/web/src/lib/api/contracts.ts`: reexporta todos los contratos docentes y de resultados de actividad generados en R3.5A (`TeacherDashboardResponse`, `TeacherReportsResponse`, `TeacherStudentRecord`, `TeacherStudentDetailResponse`, `AdaptiveCycleSummary`, `TeacherObservedSummary`, `TeacherPredictiveSummary`, `NoContentAvailableKCItem`, `TopRecommendedKCItem`, `TeacherQuestionErrorMetric`, `ScoreDistributionBucket`, `ActivityResultsResponse`, `KCResultMetric`, `QuestionResultMetric`, `SectionResultMetric`, `StudentAttemptSummary`).
  - `apps/web/src/lib/api/teacher.ts` y `apps/web/src/lib/api/learning.ts`: eliminan interfaces manuales duplicadas y agregan `getTeacherStudentDetail(studentId, sectionId?)` apuntando al endpoint autoritativo `GET /api/v1/teacher/students/{student_id}` sin bypass hacia Supabase.
  - `apps/web/src/lib/teacher-analytics.ts`: módulo puro (`node --test` compatible) con `formatObservedMetric` (`"Sin evidencia aún"` ante `null`/`NaN`), `formatPredictiveProbability`, `formatSampleMetadataSummary`, `mapTeacherPredictiveDisclaimer`, `mapTeacherRetentionBand` (alineado a `pedagogical-empathy.ts`), `summarizeAdaptiveCycle`, `extractTopErrorQuestions`, `containsForbiddenTeacherPII` y `buildPseudonymousHeatmapCsv`.
- **Componentes y Pantallas Docentes (`apps/web/src/components/teacher/`, `apps/web/src/app/teacher/`):**
  - `sample-rigor-banner.tsx` (`SampleRigorBanner`, `SampleRigorCompactBadge`), `predictive-disclaimer-card.tsx` (`PredictiveSummaryPanel` estrictamente solo lectura), y `adaptive-cycle-panel.tsx` (`AdaptiveCyclePanel` con contadores de ciclo y alerta accionable para `no_content_available_kcs`).
  - `apps/web/src/app/teacher/dashboard/page.tsx`, `students/page.tsx`, `students/[id]/page.tsx` (seguimiento individual autorizado con separación observación vs. estimación predictiva y manejo `403`/`404`), `reports/page.tsx` (filtros por asignatura/sección, distribución de puntajes, desglose por KC, `top_error_questions`, trayectoria semanal con `sample_size_events`, mapa de calor y CSV seudonimizado) y `activities/page.tsx` (`ActivityResultsModal` con rigor muestral y `error_rate`).
- **Verificación:** `tsc --noEmit`, `next lint`, `node --test src/tests/*.test.mjs` (incluyendo `r3_5b_teacher_analytics.test.mjs`, 15 tests), `next build` y `python3 scripts/sync_openapi.py --check` verificados sin errores.


---

## 8. Cierre y Validación E2E R3.6 (HITO R3 CERRADO)

- **Estado final R3:** **Completado y validado en entorno integrado local** (sin aplicación automática a producción ni inicio automático de piloto real).
- **Suites ejecutadas y resultados finales tras el último cambio de código:**
  - `mypy --config-file services/ml-api/pyproject.toml services/ml-api/app`: **0 errores** en 73 archivos fuente (corregido `from typing import Any` en `adaptation_engine.py:500` y tipado de `LearningOriginEnum` en `learning_repository.py:492` / `microcontent_repository.py:126`).
  - `pytest services/ml-api/tests/`: **365 passed, 2 skipped, 0 failed** (incluye la nueva suite E2E y auditoría SQL `services/ml-api/tests/test_r3_6_e2e_pilot_readiness.py`).
  - `apps/web`: `tsc --noEmit` (0 errores), `next lint` (0 errores/warnings), `node --test src/tests/*.test.mjs` (**190 passed, 0 failed, 8 skipped** de GoTrue en vivo; incluye `r3_6_e2e_contract_handoff.test.mjs`), `next build` exitoso (17/17 estáticas + dinámicas incluyendo `/teacher/students/[id]`) y `python3 scripts/sync_openapi.py --check` (`OK`, 46 rutas, 121 esquemas).
- **Higiene técnica verificada:** `DB_POOL_MAX_SIZE = 5` (`>= 2`, seguro para `pg_advisory_xact_lock` + Fase B en serverless/Lambda); benchmark `test_07_performance_benchmark_decoupled_vs_legacy` mantiene umbrales intactos (`13` vs `4` consultas, `94.24 ms` promedio local vs `< 100.0 ms`).
- **Documentos de cierre entregados:**
  - `docs/engineering/context/R3_PILOT_READINESS.md`
  - `docs/engineering/context/R3_FINAL_REPORT.md`
