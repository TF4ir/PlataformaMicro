# R4_FINAL_REPORT.md — Reporte de Cierre Técnico del Hito R4 (PlataformaMicro)

- **Proyecto:** TF4ir/PlataformaMicro (Nexo)
- **Estado:** Listo para liberación controlada siguiendo [SKILL.md](file:///root/PlataformaMicro/.agents/skills/controlled-release-deploy/SKILL.md)
- **Alcance cubierto:** R4.1A + R4.1B + R4.2 + R4.3 + R4.4

---

## 1. Subsistema Predictivo y Calibración (`R4.1A` + `R4.1B`)

1. **Modelo activo promovido (`calibrated-das3h-2.0.0`):**
   - Artefacto versionado en JSON sin `pickle`: [metadata.json](file:///root/PlataformaMicro/ml/artifacts/active_model/metadata.json) y [weights.json](file:///root/PlataformaMicro/ml/artifacts/active_model/weights.json), empaquetados en AWS Lambda vía [Dockerfile.lambda](file:///root/PlataformaMicro/services/ml-api/Dockerfile.lambda) (`MODEL_ARTIFACTS_DIR=/app/ml/artifacts`, `COPY ml /app/ml`).
   - Calibración Platt (`platt_a=0.761107`, `platt_b=0.287744`), agnóstico a la asignatura (`course_decay_overrides={}`), procedencia declarada (`training_data_origin="synthetic_probe_prior"`, `requires_empirical_recalibration=true`).
2. **Métricas offline verificadas (`seed=42`, split disjunto por estudiante con batch-masking `dt=0`):**
   - Global (`n=1312`): `ROC-AUC=0.6302`, `Brier=0.2409`, `ECE=0.0563`, `Accuracy=0.5777`.
   - Siguiente sesión (`n=442`): `ROC-AUC=0.5952`, `Brier=0.2475`, `ECE=0.1127`.
   - Retención diferida >= 7 días (`n=273`): `ROC-AUC=0.6539`, `Brier=0.2396`, `ECE=0.1918`.
3. **Coherencia conductual e inferencia online stateless:**
   - [RetentionInferenceService](file:///root/PlataformaMicro/services/ml-api/app/prediction/inference_service.py) elimina mutaciones/entrenamiento online, aplica filtro causal estricto `event_timestamp < reference_time`, mantiene compuerta cold-start (`total_retrieval_attempts < 3`), persiste `predicted_forgetting_time_seconds` y registra linaje `model_versions` (`calibrated-das3h-2.0.0`) -> `predictions` -> `recommendations.prediction_id`.
   - [AdaptationEngine](file:///root/PlataformaMicro/services/ml-api/app/adaptation/adaptation_engine.py) opera en `ENVIRONMENT="production"` con `SYNTHETIC_TEST_MODE` emitiendo recomendaciones reales `selection_method="predictive_model"`, respetando cooldown anti-fatiga de 24 h.

---

## 2. Autoría Docente de Microcontenidos y Video Corto Embebido (`R4.2`)

1. **Backend e integridad sin DDL nuevo:**
   - [microcontents.py](file:///root/PlataformaMicro/services/ml-api/app/api/v1/microcontents.py), [microcontent_repository.py](file:///root/PlataformaMicro/services/ml-api/app/repositories/microcontent_repository.py) y [video_embed.py](file:///root/PlataformaMicro/services/ml-api/app/core/video_embed.py) exponen CRUD y publicación (`POST /microcontents`, `PATCH /microcontents/{id}`, `POST /microcontents/{id}/publish`) restringidos por `sections.teacher_id` y `tenant_id`.
   - Validación estricta: texto pedagógico estructurado obligatorio (prohibidos microcontenidos solo-video) y normalización XSS-safe de video corto únicamente hacia `youtube-nocookie.com/embed/{id}` o `player.vimeo.com/video/{id}` (`<= 600` s) persistido en `public.microcontents.content_body`.
2. **Experiencia docente y estudiantil:**
   - Portal [/teacher/microcontents](file:///root/PlataformaMicro/apps/web/src/app/teacher/microcontents/page.tsx) enlazado desde las alertas `no_content_available_kcs` de [adaptive-cycle-panel.tsx](file:///root/PlataformaMicro/apps/web/src/components/teacher/adaptive-cycle-panel.tsx), vista previa fiel ([microcontent-preview-modal.tsx](file:///root/PlataformaMicro/apps/web/src/components/teacher/microcontent-preview-modal.tsx)) y reproductor seguro ([safe-video-embed.tsx](file:///root/PlataformaMicro/apps/web/src/components/microcontent/safe-video-embed.tsx)) en [/learn/[id]](file:///root/PlataformaMicro/apps/web/src/app/(student)/learn/[id]/page.tsx).

---

## 3. Ingesta Documental PDF/PPTX y Autoría Manual de Preguntas (`R4.3`)

1. **Extracción en memoria segura para AWS Lambda (cero S3/disco/colas):**
   - [document_extractor.py](file:///root/PlataformaMicro/services/ml-api/app/content_generation/document_extractor.py): acepta `.pdf` (`pypdf`) y `.pptx` (`python-pptx` con notas `[Notas]: ...`), tope `10 MB` (`413`), firmas mágicas, protección ZIP-bomb (`<= 25 MB` / `<= 30x`), corte a `30` páginas/diapositivas (`was_truncated`), `24,000` caracteres al prompt y rechazo explícito de escaneados (`422 EMPTY_OR_SCANNED_DOCUMENT`).
2. **Endpoints en línea y banco manual:**
   - `POST /api/v1/content-generation/jobs/from-file`, `POST /api/v1/content-generation/jobs/from-text`, `POST /api/v1/content-generation/questions` y `PATCH /api/v1/content-generation/questions/{question_id}` en [content_generation.py](file:///root/PlataformaMicro/services/ml-api/app/api/v1/content_generation.py).
   - Interfaz en [/teacher/questions](file:///root/PlataformaMicro/apps/web/src/app/teacher/questions/page.tsx) con [GenerateQuestionsModal.tsx](file:///root/PlataformaMicro/apps/web/src/app/teacher/questions/components/GenerateQuestionsModal.tsx) (`Subir PDF / PPTX` y `Pegar texto curricular`) y [ManualQuestionModal.tsx](file:///root/PlataformaMicro/apps/web/src/app/teacher/questions/components/ManualQuestionModal.tsx), enlazada directamente a `/teacher/activities`.

---

## 4. Anuncios Globales, Propósitos Experimentales y Readiness de Despliegue (`R4.4`)

1. **Anuncios globales de repaso estudiantil:**
   - Estado compartido de solo lectura (`GET /api/v1/students/me/recommendations`) en [review-announcements-provider.tsx](file:///root/PlataformaMicro/apps/web/src/components/student/review-announcements-provider.tsx), badge numérico global en [sidebar.tsx](file:///root/PlataformaMicro/apps/web/src/components/layout/sidebar.tsx) y banner superior contextual `StudentReviewAnnouncementBanner` en [app-shell.tsx](file:///root/PlataformaMicro/apps/web/src/components/layout/app-shell.tsx) con reglas puras en [review-announcements.ts](file:///root/PlataformaMicro/apps/web/src/lib/review-announcements.ts).
   - Copia empática validada contra frases prohibidas (`pedagogical-empathy.ts`), CTA hacia `useStartRecommendation` (`/start` -> `/learn/[id]`), descarte en `sessionStorage` sin mutar BD, visible en rutas secundarias o `/dashboard` con repaso `in_progress`, e invisibilizado durante `/quiz/[id]` y `/learn/[id]`.
2. **Etiquetado experimental de evaluaciones (`diagnostic`, `practice`, `immediate_assessment`, `delayed_assessment`):**
   - Selector y etiquetas en [teacher/activities/page.tsx](file:///root/PlataformaMicro/apps/web/src/app/teacher/activities/page.tsx), desglose separado en [teacher/reports/page.tsx](file:///root/PlataformaMicro/apps/web/src/app/teacher/reports/page.tsx) (`activity_type_breakdown`), campo `activity_type` en `/activities/{id}/results` y aislamiento estricto de `resolve_canonical_quiz_activity` (solo vincula prácticas al repaso adaptativo).
3. **Migraciones SQL pendientes y variables de entorno de AWS Lambda:**
   - **Migraciones SQL pendientes en R4 (R4.1–R4.4):** **Ninguna (0 nuevas migraciones SQL requeridas)**. El esquema ya contempla `activity_type_enum` (`diagnostic`, `practice`, `immediate_assessment`, `delayed_assessment`), `microcontents.content_body`, `predictions.model_version_id`, `recommendations.prediction_id`, `content_generation_jobs` y `questions`/`question_options`.
   - **Variables de entorno en AWS Lambda ([template.yaml](file:///root/PlataformaMicro/deploy/aws/template.yaml)):**
     - `ENVIRONMENT`: `production`
     - `MODEL_ARTIFACTS_DIR`: `/app/ml/artifacts`
     - `CONTENT_GENERATION_WORKER_ENABLED`: `"false"` (mantiene `503` en el endpoint asíncrono heredado `POST /jobs`)
     - `LLM_PROVIDER`: `"gemini"` o `"openai"` (en producción con `"mock"`, salvo `ALLOW_MOCK_LLM_IN_PRODUCTION="true"`, los endpoints `/jobs/from-file` y `/jobs/from-text` responden `503 CONTENT_GENERATION_UNAVAILABLE` de forma segura)
     - `LLM_MODEL_ID`: modelo explícito opcional (p. ej. `gemini-2.0-flash` o `gpt-4o-mini`)
     - `GEMINI_API_KEY` o `OPENAI_API_KEY`: credencial del proveedor activo (pasada con `NoEcho: true` en parámetro SAM o secret en tiempo de despliegue)
     - `ALLOW_MOCK_LLM_IN_PRODUCTION`: `"false"` en producción real

---

## 5. Checklist Pre-Release (`controlled-release-deploy`)

Antes de liberar con `.agents/skills/controlled-release-deploy/`:
1. Commit limpio en rama de release y PR hacia `main`.
2. Pre-flight de solo lectura en Supabase (confirmar 0 duplicados activos y esquema sin DDL pendiente).
3. Reconstruir y publicar imagen Docker en ECR (`services/ml-api/Dockerfile.lambda`) + `sam deploy` en AWS Lambda pasando parámetros LLM (`LlmProvider`, `GeminiApiKey` / `OpenaiApiKey`).
4. Merge a `main` para despliegue en Cloudflare Workers y smoke checks seguros sin PII real.
