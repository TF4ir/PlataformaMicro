# R4_AGENT_CONTEXT.md — Contexto Persistente para R4 (Calibración y Promoción ML)

- **Proyecto:** TF4ir/PlataformaMicro
- **Ámbito:** R4.1A (Auditoría ML y Benchmark Libre de Leakage) + R4.1B (Promoción `Calibrated-DAS3H`, Inferencia Stateless y Empaquetado AWS Lambda)
- **Referencia base:** Hereda contratos y esquema cerrado en [R3_AGENT_CONTEXT.md](file:///root/PlataformaMicro/docs/engineering/context/R3_AGENT_CONTEXT.md) y resultados completos de auditoría en [R4_1_ML_AUDIT_AND_BENCHMARK.md](file:///root/PlataformaMicro/docs/engineering/context/R4_1_ML_AUDIT_AND_BENCHMARK.md).

---

## 1. Estado Real Verificado del Subsistema Predictivo (al cierre de R4.1B)

1. **Artefacto activo promovido (`ml/artifacts/active_model/`):**
   - [`metadata.json`](file:///root/PlataformaMicro/ml/artifacts/active_model/metadata.json) + [`weights.json`](file:///root/PlataformaMicro/ml/artifacts/active_model/weights.json) (`528 bytes`, JSON determinista libre de `pickle`), generado por [export_active_artifact.py](file:///root/PlataformaMicro/ml/evaluation/export_active_artifact.py).
   - **Modelo y versión:** `Calibrated-DAS3H` (`architecture="calibrated_das3h"`, `model_version="2.0.0"`), calibración Platt (`platt_a=0.761107`, `platt_b=0.287744`) y soporte `course_decay_overrides` agnóstico al curso (mapa `{}` por defecto).
   - **Procedencia transparente:** `training_data_origin="synthetic_probe_prior"`, `is_empirically_validated=false`, `requires_empirical_recalibration=true`. En `ENVIRONMENT="production"`, [RetentionModelRegistry](file:///root/PlataformaMicro/services/ml-api/app/prediction/model_registry.py) valida el esquema estricto de `metadata.json` y `weights.json` y carga `CalibratedDAS3HModel` con estado `SYNTHETIC_TEST_MODE` (reservando `EMPIRICAL_MODEL_READY` para cuando se reentrene con datos reales de alumnos y degradando de forma segura a `INSUFFICIENT_EMPIRICAL_DATA` / `rule_based_fallback` si falta el artefacto o falla la validación).
   - **Métricas offline declaradas (probe longitudinal `seed=42`, split disjunto de estudiantes con batch-masking `dt=0`):** `overall` (`n=1312`: `ROC-AUC=0.6302`, `Brier=0.2409`, `ECE=0.0563`), `horizon_next_session` (`n=442`: `ROC-AUC=0.5952`, `Brier=0.2475`, `ECE=0.1127`), `horizon_delayed_retention_ge_7d` (`n=273`: `ROC-AUC=0.6539`, `Brier=0.2396`, `ECE=0.1918`).
2. **Inferencia online 100% stateless (`RetentionInferenceService`):**
   - Eliminado `model.fit(...)` dentro del bucle por KC; ninguna llamada concurrente o multi-KC muta estado compartido.
   - `p_now`, proyecciones multi-horizonte y `predict_forgetting_time` calculan el tiempo real transcurrido desde `prev_success_ts` hasta `cutoff_time` + `delta_seconds` y reciben el `kc_difficulty_logit` de [KCReferenceResolver](file:///root/PlataformaMicro/services/ml-api/app/prediction/kc_reference_resolver.py) y el identificador opcional de curso (`course_id`).
   - En `development` sin artefacto en disco, `HalfLifeRegressionModel` (`1.1.0-dev`) corrige `theta_failure=-0.35` (strict penalty), shrinkage continuo bayesiano para `N >= 1` y decaimiento real relativo a `reference_time`.
3. **Causalidad y gating de cold-start (`UnifiedHistoryBuilder` + `RetentionInferenceService`):**
   - Consultas SQL y filtro defensivo en memoria restringidos estrictamente a `event_timestamp < reference_time`.
   - Preservación del `ae.question_id` real en `StudentInteractionEvent`.
   - El umbral `COLD_START` exige `total_retrieval_attempts < 3`: las lecturas (`content_exposure_events`) ya no sacan prematuramente un KC de `COLD_START` sin evaluaciones previas.
4. **Empaquetado AWS Lambda verificado (`services/ml-api/Dockerfile.lambda`):**
   - `ENV MODEL_ARTIFACTS_DIR=/app/ml/artifacts` y `COPY ml /app/ml` copian `ml/artifacts/active_model/{metadata.json,weights.json}` sin cambios requeridos a `Dockerfile.lambda` ni `deploy/aws/template.yaml`.

---

## 2. Regresión Conductual y Próximo Paso (R4.2 / Recalibración Empírica)

- **Suite conductual ([test_r4_ml_behavioral_coherence.py](file:///root/PlataformaMicro/services/ml-api/tests/test_r4_ml_behavioral_coherence.py)):** Los 3 `xfail` de R4.1A quedaron resueltos (`30 passed, 0 xfailed`).
- **Pendiente para datos reales de piloto:** Ejecutar [export_active_artifact.py](file:///root/PlataformaMicro/ml/evaluation/export_active_artifact.py) o el pipeline de entrenamiento con cohorte empírica seudonimizando IDs, emitir `training_data_origin="empirical"` con `requires_empirical_recalibration=false`, y habilitar `EMPIRICAL_MODEL_READY` en producción tras validar discriminación (`AUC-ROC`) y calibración (`ECE` / `Brier`).

---

## 3. R4.2 — Gestión Docente de Microcontenidos y Video Corto Embebido (Sin migración SQL)

1. **Persistencia sin DDL adicional:** Se reutilizó `public.microcontents.content_body` (`JSONB NOT NULL`) para almacenar el bloque opcional `video_embed` (`url`, `provider`, `duration_seconds`), manteniendo compatibilidad regresiva total sin crear migraciones SQL nuevas ni almacenamiento binario de videos.
2. **Validación estricta de seguridad y pedagogía ([video_embed.py](file:///root/PlataformaMicro/services/ml-api/app/core/video_embed.py), [video-embed.ts](file:///root/PlataformaMicro/apps/web/src/lib/video-embed.ts)):**
   - Acepta exclusivamente URLs `https://` de proveedores explícitos (`youtube.com`, `youtu.be`, `youtube-nocookie.com`, `vimeo.com`, `player.vimeo.com`) normalizándolas a `https://www.youtube-nocookie.com/embed/{id}` o `https://player.vimeo.com/video/{id}` (con `1 <= duration_seconds <= 600` cuando se informa duración). Rechaza `javascript:`, `data:`, `http:` y dominios ajenos con `422`.
   - Exige título (`>= 3` caracteres), KC autorizado, duración estimada positiva (`30..1800` s) y texto pedagógico estructurado (`extract_structured_text_chars >= 8`) en creación, actualización y publicación (`POST /publish`), prohibiendo microcontenidos "solo video".
3. **Aislamiento multi-tenant y por secciones ([microcontents.py](file:///root/PlataformaMicro/services/ml-api/app/api/v1/microcontents.py), [microcontent_repository.py](file:///root/PlataformaMicro/services/ml-api/app/repositories/microcontent_repository.py)):**
   - `teacher` solo puede listar, leer, crear, editar y publicar microcontenidos de KCs cuyos cursos tengan secciones asignadas (`sections.teacher_id == user_id` en el mismo `tenant_id`; `403` en curso ajeno del tenant, `404` en otro tenant).
   - `student` en `GET /api/v1/microcontents` ve únicamente microcontenidos publicados de cursos en los que está matriculado (`403` en `POST`/`PATCH`/`POST /publish`).
   - Se incorporaron `is_published` como filtro en `GET /api/v1/microcontents`, `VideoEmbedMetadata` / `video_embed` en `MicrocontentDetailResponse`, `has_video` y `course_id` en `MicrocontentListItem`, y `published_microcontents_count` + `published_activities_count` en `TeacherKCDetailItem`.
4. **Portal docente y lector estudiantil:**
   - Nueva ruta [/teacher/microcontents](file:///root/PlataformaMicro/apps/web/src/app/teacher/microcontents/page.tsx) enlazada desde [sidebar.tsx](file:///root/PlataformaMicro/apps/web/src/components/layout/sidebar.tsx) y desde las alertas `no_content_available_kcs` de [adaptive-cycle-panel.tsx](file:///root/PlataformaMicro/apps/web/src/components/teacher/adaptive-cycle-panel.tsx) (`/teacher/microcontents?kcId={kc_id}`).
   - Incluye filtros (curso, KC, publicación, búsqueda), indicador de cuestionario asociado (`published_activities_count` / `requires_quiz`), editor estructurado (`react-hook-form` + `zod`) con secciones dinámicas, previsualización fiel al lector ([microcontent-preview-modal.tsx](file:///root/PlataformaMicro/apps/web/src/components/teacher/microcontent-preview-modal.tsx)) y reproductor seguro ([safe-video-embed.tsx](file:///root/PlataformaMicro/apps/web/src/components/microcontent/safe-video-embed.tsx)) integrado también en [/learn/[id]](file:///root/PlataformaMicro/apps/web/src/app/(student)/learn/[id]/page.tsx) preservando intacta la trazabilidad R3.4B (`origin`, `recommendation_id`, `requires_quiz`).
5. **Preparación para R4.3 (Ingesta PDF/PPTX para preguntas IA):** El patrón de validación por secciones del docente (`sections.teacher_id`), `TeacherKCDetailItem` y `content_body` JSONB extensible queda listo para vincular fuentes documentales y generación de reactivos en `/teacher/questions` sin alterar el motor `Calibrated-DAS3H`.

---

## 4. R4.3 — Ingesta Documental PDF/PPTX en Memoria y Autoría Manual Docente (Sin migración SQL)

1. **Extractor en memoria seguro para AWS Lambda ([document_extractor.py](file:///root/PlataformaMicro/services/ml-api/app/content_generation/document_extractor.py)):**
   - Acepta exclusivamente `.pdf` (texto digital vía `pypdf`) y `.pptx` (diapositivas, tablas y notas del presentador `[Notas]: ...` vía `python-pptx`).
   - Límites defensivos: `<= 10 MB` por carga (`413 FILE_TOO_LARGE`), firmas mágicas (`%PDF-`, `PK\x03\x04` + `ppt/slides/`), anti ZIP-bomb (`<= 25 MB` descomprimidos y ratio `<= 30x` -> `422 ZIP_BOMB_DETECTED`), tope de `30` páginas/diapositivas (`was_truncated=true`), `24,000` caracteres al prompt y rechazo explícito de PDFs escaneados o vacíos (`< 120` caracteres útiles -> `422 EMPTY_OR_SCANNED_DOCUMENT`). Ningún archivo binario se escribe en disco, S3 ni PostgreSQL.
2. **Endpoints serverless en línea y autoría manual ([content_generation.py](file:///root/PlataformaMicro/services/ml-api/app/api/v1/content_generation.py)):**
   - `POST /api/v1/content-generation/jobs/from-file` (`201 Created`): extrae en memoria, descarta bytes, invoca `QuestionGenerationService` con contexto de KC/dificultad/instrucciones opcionales y persiste transaccionalmente el trabajo en `status='review_required'` + borradores en cuarentena `status='draft'` pre-vinculados a `knowledge_component_id`.
   - `POST /api/v1/content-generation/jobs/from-text` (`201 Created`): generación directa desde texto curricular pegado por el docente (fallback recomendado para PDFs escaneados).
   - `POST /api/v1/content-generation/questions` (`201 Created`) y `PATCH /api/v1/content-generation/questions/{question_id}` (`200 OK`): autoría y edición directa de preguntas canónicas en `questions` + `question_options` (`source_draft_id = NULL`, validación vía `_validate_draft_content_for_approval`), con verificación multi-tenant y pertenencia por `sections.teacher_id`.
   - Se conserva intacto el comportamiento de `POST /api/v1/content-generation/jobs` devolviendo `503 CONTENT_GENERATION_UNAVAILABLE` cuando `CONTENT_GENERATION_WORKER_ENABLED=False`.
3. **Interfaz docente (`/teacher/questions`):**
   - [GenerateQuestionsModal.tsx](file:///root/PlataformaMicro/apps/web/src/app/teacher/questions/components/GenerateQuestionsModal.tsx) habilita las pestañas `"Subir PDF / PPTX"` y `"Pegar texto curricular"`, selector obligatorio de curso y KC, dificultad/indicaciones opcionales y mensajes accionables ante PDFs escaneados (`EMPTY_OR_SCANNED_DOCUMENT`) o archivos >10 MB (`413`).
   - [ManualQuestionModal.tsx](file:///root/PlataformaMicro/apps/web/src/app/teacher/questions/components/ManualQuestionModal.tsx) y [page.tsx](file:///root/PlataformaMicro/apps/web/src/app/teacher/questions/page.tsx) agregan creación (`Crear pregunta manual`), edición de preguntas del banco institucional y enlace directo a `/teacher/activities` para ensamblar cuestionarios.

---

## 5. R4.4 — Cierre Funcional de R4 (Anuncios Globales, Propósitos Experimentales y Preparación Lambda)

1. **Anuncios globales de repaso para estudiantes (`apps/web/`):**
   - [review-announcements.ts](file:///root/PlataformaMicro/apps/web/src/lib/review-announcements.ts) y [review-announcements-provider.tsx](file:///root/PlataformaMicro/apps/web/src/components/student/review-announcements-provider.tsx) consultan únicamente en lectura pura `GET /api/v1/students/me/recommendations` (`pending`, `delivered`, `in_progress` vigentes), alimentando el contador numérico en [sidebar.tsx](file:///root/PlataformaMicro/apps/web/src/components/layout/sidebar.tsx) y el banner contextual `StudentReviewAnnouncementBanner` en [app-shell.tsx](file:///root/PlataformaMicro/apps/web/src/components/layout/app-shell.tsx).
   - Visibilidad estricta: activo en rutas secundarias (`/courses`, `/progress`, `/recommendations`), visible en `/dashboard` solo si existe un repaso `in_progress` para evitar duplicar la tarjeta principal de pendientes, y nunca interrumpe `/learn/*`, `/quiz/*`, rutas auth ni usuarios docentes. El descarte por sesión usa `sessionStorage` sin mutar estado en backend.
   - Copia 100% empática derivada exclusivamente de `mapReasonCode` y `mapRetentionBand` en [pedagogical-empathy.ts](file:///root/PlataformaMicro/apps/web/src/lib/pedagogical-empathy.ts).
2. **Etiquetado experimental de actividades (`diagnostic`, `practice`, `immediate_assessment`, `delayed_assessment`):**
   - Reutiliza `public.activity_type_enum` existente en PostgreSQL sin migración SQL adicional.
   - [adaptation_engine.py](file:///root/PlataformaMicro/services/ml-api/app/adaptation/adaptation_engine.py) restringe la resolución V02 (`linked_activity_id`) únicamente a `('practice', 'remediation', 'retention_check')`, aislando instrumentos `diagnostic`, `immediate_assessment` y `delayed_assessment`.
   - [activities.py](file:///root/PlataformaMicro/services/ml-api/app/schemas/activities.py), [activity_repository.py](file:///root/PlataformaMicro/services/ml-api/app/repositories/activity_repository.py), [teacher_analytics.py](file:///root/PlataformaMicro/services/ml-api/app/schemas/teacher_analytics.py), [teacher_repository.py](file:///root/PlataformaMicro/services/ml-api/app/repositories/teacher_repository.py), [activity-types.ts](file:///root/PlataformaMicro/apps/web/src/lib/activity-types.ts), [teacher/activities/page.tsx](file:///root/PlataformaMicro/apps/web/src/app/teacher/activities/page.tsx) y [teacher/reports/page.tsx](file:///root/PlataformaMicro/apps/web/src/app/teacher/reports/page.tsx) exponen el propósito experimental en creación/edición de cuestionarios y analítica separada por categoría.
3. **Linaje predictivo en producción y seguridad LLM para AWS Lambda:**
   - [inference_service.py](file:///root/PlataformaMicro/services/ml-api/app/prediction/inference_service.py) y [adaptation_engine.py](file:///root/PlataformaMicro/services/ml-api/app/adaptation/adaptation_engine.py) aseguran que `Calibrated-DAS3H` (`calibrated-das3h-2.0.0`, estado `SYNTHETIC_TEST_MODE`) emita `selection_method = "predictive_model"`, `model_version = "calibrated-das3h-2.0.0"`, `predicted_forgetting_time_seconds` no nulo y linaje `predictions.model_version_id` -> `recommendations.prediction_id`.
   - [factory.py](file:///root/PlataformaMicro/services/ml-api/app/content_generation/providers/factory.py) y [template.yaml](file:///root/PlataformaMicro/deploy/aws/template.yaml) garantizan que en `ENVIRONMENT="production"` la ausencia de proveedor/API key LLM devuelva `503 CONTENT_GENERATION_UNAVAILABLE` en lugar de generar borradores ficticios de `mock_provider`.

---

## 6. R4.6A — Simplificación UX/UI y Claridad de Flujo (Portal Estudiantil)

1. **Reducción de densidad visual y regla de 1 CTA primario por pantalla:**
   - `/dashboard` reorganizado en 3 zonas limpias: tarjeta protagonista `"Tu siguiente paso"` (solo prioridad #1 destacada + máximo 2 filas secundarias y enlace `"Ver todo mi plan (N) →"`), tira horizontal compacta de 3 indicadores clave, y actividad reciente compacta con enlace directo a `/courses` (sin duplicar la grilla de cursos ni cuestionarios asignados).
   - `RecommendationCard` simplificado a 4 elementos escaneables (`retention_band` + estado, título, línea meta `Curso · Tema · duración · tipo` y `shortDescription <= 12 palabras` en [pedagogical-empathy.ts](file:///root/PlataformaMicro/apps/web/src/lib/pedagogical-empathy.ts)), moviendo fechas/métodos técnicos a divulgación progresiva `<details>`.
   - `StudentReviewAnnouncementBanner` suprimido en `/dashboard`, `/recommendations`, `/learn/[id]` y `/quiz/[id]` mediante [review-announcements.ts](file:///root/PlataformaMicro/apps/web/src/lib/review-announcements.ts); visible únicamente como franja de 1 línea en `/courses` y `/progress` conservando el badge global en [sidebar.tsx](file:///root/PlataformaMicro/apps/web/src/components/layout/sidebar.tsx).
2. **Flujo paso a paso visible (`StudentFlowStepper`):**
   - [student-flow.ts](file:///root/PlataformaMicro/apps/web/src/lib/student-flow.ts) (`buildStudentFlowSteps`) y [flow-stepper.tsx](file:///root/PlataformaMicro/apps/web/src/components/student/flow-stepper.tsx) muestran el recorrido `1. Repaso → 2. Cuestionario → 3. Resultado` (o `1. Repaso → 2. Completado` cuando `requires_quiz === false`) en `/learn/[id]`, `/quiz/[id]`, `/quiz/[id]/results` y `/recommendations/[id]`.
   - `/progress` muestra el disclaimer predictivo una sola vez bajo `<details>` (`¿Qué significa la estimación?`) preservando intacta la separación visual entre `Tu rendimiento observado` y `Estimación de consolidación (modelo predictivo)` por cada KC.
   - Sin cambios en backend (`services/ml-api/`), migraciones SQL ni contratos OpenAPI/TypeScript.

---

## 7. R4.6B — Simplificación UX/UI y Claridad Operativa (Portal Docente)

1. **Regla de 1 CTA primario, headers limpios y barra lateral orientada al flujo:**
   - [sidebar.tsx](file:///root/PlataformaMicro/apps/web/src/components/layout/sidebar.tsx) ordena `teacherNavItems` según el flujo natural de autoría a seguimiento: `Inicio` → `Cursos` → `Microcontenidos` → `Preguntas` → `Cuestionarios` → `Estudiantes` → `Reportes` → `Estados del sistema`.
   - Todas las vistas docentes (`/teacher/dashboard`, `/teacher/questions`, `/teacher/microcontents`, `/teacher/activities`, `/teacher/courses`, `/teacher/students`, `/teacher/reports`) conservan un único botón primario sólido (`#0A635F`), dejando acciones secundarias (`Crear pregunta manual`, `Exportar CSV`, filtros y `Actualizar`) como `outline` o `ghost`.
2. **Rigor muestral compacto y disclaimer predictivo colapsable (estricto solo lectura):**
   - `formatCompactSamplePill` en [teacher-analytics.ts](file:///root/PlataformaMicro/apps/web/src/lib/teacher-analytics.ts) y [sample-rigor-banner.tsx](file:///root/PlataformaMicro/apps/web/src/components/teacher/sample-rigor-banner.tsx) condensan la metadata de muestra en una franja de 1 línea (`n = X est. · Y resp. · periodo` + badge `Muestra pequeña`/`Sin muestra`) con detalle completo en `<details>` sin ocultar jamás `low_sample_warning`.
   - [predictive-disclaimer-card.tsx](file:///root/PlataformaMicro/apps/web/src/components/teacher/predictive-disclaimer-card.tsx) y `/teacher/students/[id]` presentan la nota metodológica (`mapTeacherPredictiveDisclaimer`) bajo divulgación progresiva `<details>` manteniendo intacta la separación estricta de solo lectura entre precisión observada y estimación del modelo.
3. **Vistas tabuladas para eliminar scroll vertical excesivo sin pérdida funcional:**
   - `/teacher/dashboard`: cabecera compacta + tira de 4 KPIs + pestañas `Resumen` | `Ciclo adaptativo` | `Estado predictivo` (`TEACHER_DASHBOARD_TABS`) + alerta directa de brechas `no_content_available_kcs` hacia `/teacher/microcontents?kcId=...`.
   - `/teacher/reports`: filtros compactos + `Exportar CSV` seudonimizado (`outline`) + pestañas `Rendimiento por tema` | `Preguntas y evolución` | `Ciclo adaptativo` (`TEACHER_REPORTS_TABS`) preservando `Comparativa por propósito evaluativo`, `topErrorQuestions`, trayectoria semanal y mapa de calor.
   - `/teacher/students/[id]` y `/teacher/questions`: pestañas limpias (`Progreso por tema` | `Historial y repasos` y `Borradores por revisar` | `Banco aprobado` | `Historial de trabajos`), manteniendo `ManualQuestionModal`, `"Crear pregunta manual"` y enlace directo a `/teacher/activities`.
   - Sin cambios en backend (`services/ml-api/`), migraciones SQL, contratos OpenAPI ni portal estudiantil (`apps/web/src/app/(student)/`).

---

## 8. R4.6C — Diagnóstico y Corrección de Generación IA con Gemini y Preparación Pre-Release

1. **Causa raíz exacta identificada en vivo (`400 INVALID_ARGUMENT` en `response_schema` + timeout Lambda):**
   - La clave `GEMINI_API_KEY` en entorno (`len=53`) y el modelo `gemini-3.5-flash-lite` son válidos frente a la API oficial de Google (`client.models.list()` devolvió 49 modelos `generateContent` incluido `models/gemini-3.5-flash-lite`).
   - El fallo ocurría porque [gemini_provider.py](file:///root/PlataformaMicro/services/ml-api/app/content_generation/providers/gemini_provider.py) enviaba `response_schema=GeminiQuestionsPayload` (Pydantic con `extra="forbid"`, que serializa `additionalProperties: false`) y Gemini rechaza `additional_properties` en `generation_config.response_schema` con `400 INVALID_ARGUMENT`.
   - Además, el stack Lambda tenía `Timeout=30` mientras el cliente usaba `LLM_TIMEOUT_SECONDS=30.0` y `LLM_MAX_RETRIES=3`.
2. **Correcciones implementadas en `services/ml-api/`, `deploy/aws/` y `apps/web/`:**
   - [gemini_provider.py](file:///root/PlataformaMicro/services/ml-api/app/content_generation/providers/gemini_provider.py) usa ahora `response_json_schema=GeminiQuestionsPayload.model_json_schema()` (validado en vivo contra `gemini-3.5-flash-lite` produciendo borradores válidos con citas textuales exactas), limpia cercas Markdown JSON opcionales y sanitiza claves/modelos (`strip_optional_quotes` en [config.py](file:///root/PlataformaMicro/services/ml-api/app/core/config.py)).
   - Mapeo explícito RFC 7807 sin exposición de secretos en [exceptions.py](file:///root/PlataformaMicro/services/ml-api/app/content_generation/exceptions.py), [gemini_provider.py](file:///root/PlataformaMicro/services/ml-api/app/content_generation/providers/gemini_provider.py) y [content_generation.py](file:///root/PlataformaMicro/services/ml-api/app/api/v1/content_generation.py): `LLM_AUTH_ERROR` (502), `LLM_MODEL_UNAVAILABLE` (502), `LLM_RATE_LIMITED` (429), `LLM_TIMEOUT` (504), `LLM_INVALID_RESPONSE` (502) y `GENERATION_PROVIDER_ERROR` (502), con traducción amigable en [document-upload.ts](file:///root/PlataformaMicro/apps/web/src/lib/document-upload.ts).
   - Coherencia serverless en [template.yaml](file:///root/PlataformaMicro/deploy/aws/template.yaml): `Timeout=60`, `LlmModelId=gemini-3.5-flash-lite`, `LLM_TIMEOUT_SECONDS=25`, `LLM_MAX_RETRIES=1`.
   - [SKILL.md](file:///root/PlataformaMicro/.agents/skills/controlled-release-deploy/SKILL.md) actualizado con las notas operativas de R4.5/R4.6C (`public.recommendations.knowledge_component_id`, `curl -sI` con `User-Agent` estándar frente a Cloudflare WAF, y verificación de `LlmModelId` + `Timeout >= 60`).

---

## 9. R4.6D — Fase 0: Endurecimiento de Accesibilidad y Semántica HTML (P0 Completado)

1. **Botones, enlaces y formularios semánticamente válidos:**
   - [button.tsx](file:///root/PlataformaMicro/apps/web/src/components/ui/button.tsx) implementa `asChild` real mediante `Slot`/`React.cloneElement` y `type={type ?? "button"}`; los 59 anidamientos `<Link><Button>` fueron migrados a `<Button asChild><Link>` (cero elementos interactivos anidados).
   - Asociados todos los `<label>` con `htmlFor`/`id` únicos (con `useId()` en modales reutilizables y `aria-invalid`/`aria-describedby` en `/login`), y añadidos `type="button"`/`type="submit"` explícitos en todos los `<button>` nativos.
2. **Navegación, skip-link, tabs WAI-ARIA, modales y contraste WCAG AA:**
   - [app-shell.tsx](file:///root/PlataformaMicro/apps/web/src/components/layout/app-shell.tsx) agrega skip-link `"Saltar al contenido principal"` hacia `<main id="main-content" tabIndex={-1}>`; [sidebar.tsx](file:///root/PlataformaMicro/apps/web/src/components/layout/sidebar.tsx) incluye `aria-current="page"`, cierre con `Escape` en móvil y texto activo blanco sobre `#0A635F` (7.09:1).
   - [a11y.ts](file:///root/PlataformaMicro/apps/web/src/lib/a11y.ts) y [modal.tsx](file:///root/PlataformaMicro/apps/web/src/components/ui/modal.tsx) proveen `AccessibleModal` (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`, `Escape`, focus trap y retorno de foco) aplicado a los 8 diálogos docentes y navegación completa por teclado (`ArrowLeft`/`ArrowRight`/`Home`/`End` + `role="tabpanel"` + `aria-controls`) en los 4 `role="tablist"`.
   - Eliminadas todas las instancias de `text-slate-400` sobre fondos claros en favor de `text-slate-600`/`placeholder:text-slate-500` y restaurado anillo de foco visible en controles `focus:outline-none`.
3. **Alcance y backlog diferido:**
   - **Fase 0 completada y verificada** ([r4_6d_accessibility_p0.test.mjs](file:///root/PlataformaMicro/apps/web/src/tests/r4_6d_accessibility_p0.test.mjs)).
   - **Fases 1, 2 y 3** de [R4_6D_FRONTEND_UX_AUDIT.md](file:///root/PlataformaMicro/docs/engineering/context/R4_6D_FRONTEND_UX_AUDIT.md) (tokens globales/hex, división de monolitos/RSC y pulido P3) permanecen explícitamente en el **backlog post-piloto**.

---

## 9. R4.6D — Auditoría UX/UI y de Escalabilidad del Frontend (solo diagnóstico)

1. **Informe completo y plan por fases:** [R4_6D_FRONTEND_UX_AUDIT.md](file:///root/PlataformaMicro/docs/engineering/context/R4_6D_FRONTEND_UX_AUDIT.md). No se modificó código de producción en esta fase.
2. **Base instalada para la auditoría:** skills `web-design-guidelines`, `ux-heuristics`, `accessibility`, `fixing-accessibility`, `tailwind-design-system`, `kpi-dashboard-design`, `optimized-nextjs-typescript` en `.agents/skills/`, registradas en `skills-lock.json`.
3. **Hallazgos P0 (accesibilidad semántica):** 59 `<Link><Button>` anidados porque `Button` declara `asChild` sin implementarlo; 51 de 53 `<label>` sin `htmlFor`; 4 `role="tablist"` sin `tabpanel`/`aria-controls`; 5 de 7 modales sin `role="dialog"`; `text-slate-400` sobre fondo claro = 2.56:1 (123 usos); 8 `focus:outline-none` sin anillo; sidebar sin `aria-current` y sin skip-link.
4. **Hallazgos P1 (sistema de diseño):** 382 hex hardcodeados / 50 distintos y tokens `--nexo-*` con 0 usos; tres teales de marca coexistiendo (`#0f766e`, `#0d9488`, `#0A635F`); 101 `min-h-[…]` arbitrarios; radios y sombras inflados; gradiente hero duplicado en línea.
5. **Hallazgos P2 (escalabilidad):** 19/20 páginas `"use client"`; 0 `loading.tsx`/`error.tsx`; patrón de carga duplicado en 14 archivos; 21 archivos > 500 líneas; `lib/api/learning.ts` 1722 líneas; 0 `next/dynamic`; 129 `any`.
6. **Secuencia recomendada:** Fase 0 (accesibilidad, 1–2 días) → Fase 1 (tokens y primitivas, 2–3 días) → Fase 2 (RSC, fronteras de ruta y partición, 5–7 días) → Fase 3 (pulido, 1–2 días). Sin cambios en backend, migraciones ni contratos.
