# Plan corregido de desarrollo: recursos educativos, cuestionarios asistidos por IA y repasos adaptativos

> **Proyecto:** Plataforma de Microaprendizaje Adaptativo  
> **Repositorio:** `https://github.com/TF4ir/PlataformaMicro`  
> **Rama revisada:** `main`  
> **Documento de entrada:** `plan_recursos_quizzes_microcontenido.md`  
> **Versión del plan:** 1.0 — noviembre de 2026  
> **Propósito:** guiar a Antigravity para desarrollar esta funcionalidad sobre la arquitectura existente, sin duplicar entidades ni romper la integridad de la investigación.

---

## 0. Decisión ejecutiva

La funcionalidad se desarrollará como una ampliación de la arquitectura actual. **No se creará un segundo banco de preguntas, un segundo motor de recomendaciones ni una API paralela.** Se reutilizarán las entidades y contratos ya documentados y se añadirán únicamente las piezas que faltan.

El alcance se divide en cuatro capacidades:

1. El docente carga material de clase PDF/PPTX y recibe borradores de preguntas generados con IA.
2. El docente revisa, edita, vincula cada pregunta con un Knowledge Component (KC) y aprueba su publicación.
3. El estudiante consume microcontenidos estructurados y responde cuestionarios; las respuestas se registran mediante el flujo existente de intentos y `answer_events`.
4. La plataforma presenta repasos recomendados y avisos dentro de la aplicación. Web Push será una mejora posterior, no un requisito inicial.

### Orden recomendado

**Primero asegurar el esquema y los contratos; después construir el flujo docente y el ciclo de cuestionarios; luego incorporar generación con IA; finalmente activar avisos dentro de la plataforma.** No empezar por Web Push ni por generación de videos.

---

## 1. Auditoría de la base existente

La revisión del repositorio público permite identificar los siguientes componentes ya definidos:

| Ubicación | Estado observado | Decisión para esta funcionalidad |
|---|---|---|
| `AGENTS.md` | Define Next.js, Supabase, FastAPI, ML separado y reglas de investigación. | Mantener como constitución. No duplicar reglas en otro documento. |
| `docs/architecture/database-schema.md` | DDL conceptual con `microcontents`, `questions`, `question_options`, `activities`, `activity_questions`, `quiz_attempts`, `answer_events`, `recommendations` y `review_assignments`. | Reutilizar estas entidades. Preparar una migración incremental para lo que falta. |
| `packages/contracts/openapi/openapi.json` | Ya define envío de respuestas, predicciones y recomendaciones. | Ampliar el contrato existente. No crear un contrato alternativo. |
| `docs/architecture/api-contracts.md` | Documenta JWT, idempotencia y respuestas de error. | Respetar sus convenciones y sincronizar el JSON OpenAPI. |
| `docs/SRS.md` | Incluye requisitos para microcontenidos, preguntas, actividades, respuestas, predicción, recomendaciones y cuarentena de evaluaciones. | Actualizar los requisitos que cambien; no contradecir FR-04 a FR-15. |
| `docs/research/evaluation-protocol.md` | Define evaluación inmediata y diferida a siete días. | Mantener la separación absoluta entre práctica adaptativa y evaluación de investigación. |
| `apps/web/AGENTS.md` | Mantiene una restricción de no construir UI durante la fase de scaffolding y exige consumo de API tipado. | Confirmar formalmente el cierre de esa fase antes de crear vistas. |
| `services/ml-api/app/main.py` | En la versión pública revisada solo contiene health checks y CORS permisivo. | Tratar el servicio como scaffolding, no como funcionalidad predictiva ya implementada. Corregir seguridad antes de conectar usuarios. |
| `supabase/config.toml` y `supabase/seed.sql` | Existe configuración local y datos semilla de demostración. | Confirmar migraciones aplicables y mantener datos/cuentas de ejemplo solo en desarrollo. |
| `docker-compose.yml`, `package.json`, `apps/web/package.json` | Hay configuración local, npm workspaces y dependencias Next.js/React. | Unificar los comandos y las versiones documentadas antes de ejecutar el pipeline. |

### 1.1 Entidades que se deben reutilizar

- `microcontents`: catálogo de recursos breves por KC.
- `questions` y `question_options`: banco canónico de preguntas y alternativas.
- `activities` y `activity_questions`: cuestionarios publicados y orden de sus preguntas.
- `quiz_attempts`: intentos del estudiante.
- `answer_events`: respuestas inmutables, con marca de tiempo e idempotencia.
- `predictions`, `recommendations` y `review_assignments`: predicción, decisión adaptativa y tarea de repaso.

### 1.2 Discrepancias que bloquean o condicionan el desarrollo

1. **CORS:** `services/ml-api/app/main.py` usa `allow_origins=["*"]` junto con `allow_credentials=True`. Sustituirlo por una lista explícita de orígenes de desarrollo y producción. No conectar sesiones reales mientras permanezca esa configuración.
2. **Migraciones:** el DDL está documentado en `docs/architecture/database-schema.md`, pero no se pudo confirmar desde la ruta pública revisada que exista una migración inicial equivalente ya aplicada. Antes de crear una migración de funcionalidades, verificar `supabase/migrations/`, ejecutar `supabase migration list` y comparar la base local con el DDL. No asumir que documentar una tabla significa que ya existe.
3. **Versiones y comandos:** el README recomienda pnpm, el `package.json` raíz declara npm workspaces y el paquete web declara Next.js 14, mientras otros documentos mencionan Next.js 15. Elegir un solo gestor, versión principal de Next.js y procedimiento de instalación; actualizar README, scripts y CI en consecuencia.
4. **Scripts de verificación:** confirmar que el script citado por `package.json` (`verify:ui`) exista y que las instrucciones del README y `PROJECT.md` apunten al verificador correcto. Ejecutar `python scripts/verify-phase0.py` y registrar el resultado real.
5. **Identidad:** algunos contratos actuales reciben `student_id` en URL o cuerpo. Para operaciones de estudiante, derivar la identidad desde el JWT validado (`auth.uid()`); no confiar en un `student_id` enviado por el navegador. Si un docente actúa sobre un estudiante, comprobar su asignación a la sección.
6. **Umbral predictivo:** `0.65` aparece en el OpenAPI, el SRS y los datos semilla. Mantenerlo, como máximo, como parámetro provisional de demostración. No presentarlo como umbral científicamente validado. La configuración debe distinguir la probabilidad de recuperación de la probabilidad de olvido.
7. **Datos semilla:** `supabase/seed.sql` contiene cuentas y una contraseña de ejemplo. No usar esas credenciales en producción ni cargar datos reales de menores en seeds, fixtures o repositorios.

---

## 2. Arquitectura objetivo de esta funcionalidad

```mermaid
flowchart TD
    A[Docente] --> B[Next.js: editor de recursos]
    B --> C[Supabase Storage privado]
    B --> D[API: crear trabajo de generación]
    D --> E[content_generation_jobs]
    E --> F[Extractor PDF/PPTX]
    F --> G[Proveedor LLM mediante adaptador]
    G --> H[Validación Pydantic]
    H --> I[question_drafts]
    I --> J[Revisión y aprobación docente]
    J --> K[questions + question_options]
    J --> L[microcontents]
    K --> M[activities + activity_questions]
    L --> N[MicrocontentViewer]
    M --> O[Quiz del estudiante]
    O --> P[quiz_attempts + answer_events]
    P --> Q[Servicio predictivo/adaptativo existente]
    Q --> R[recommendations + review_assignments]
    R --> S[Avisos dentro de la plataforma]
```

### Límites de responsabilidad

- **Next.js:** interfaces del docente y estudiante, formularios, estados de carga y consumo tipado de API. No genera preguntas directamente ni calcula la política adaptativa.
- **Supabase:** fuente de verdad, autenticación, PostgreSQL, Storage privado y RLS. Las migraciones se versionan dentro de `supabase/migrations/`.
- **Generación de contenido:** módulo aislado responsable de extraer material y producir borradores. No debe bloquear ni alterar la inferencia de retención.
- **FastAPI predictivo/adaptativo:** continúa siendo responsable de registrar respuestas por el flujo definido, inferencia y política de recomendación. La generación de recursos no debe mezclarse con los módulos `prediction/` o `adaptation/`.
- **`packages/contracts`:** contrato único para todas las operaciones HTTP. Cualquier cambio de API actualiza OpenAPI antes de integrar el frontend.

**Decisión de implementación para el MVP:** mantener la generación como un módulo claramente aislado y con trabajos persistidos en base de datos. No introducir Redis, Celery ni un servicio adicional solo por anticipación. Si el procesamiento empieza a afectar los tiempos o la disponibilidad de inferencia, separar el módulo en un servicio/worker independiente mediante un ADR.

---

## 3. Modelo de datos: cambios mínimos necesarios

No reemplazar el DDL completo. Crear una migración incremental después de verificar el estado real de `supabase/migrations/`.

### 3.1 `content_generation_jobs` — nuevo

Representa una solicitud de extracción/generación hecha por un docente.

Campos recomendados:

- `id`, `tenant_id`, `created_by`.
- `storage_bucket`, `storage_path`, `original_filename`, `mime_type`, `file_size_bytes`, `file_checksum`.
- `status`: `queued`, `processing`, `review_required`, `approved`, `rejected`, `failed`.
- `provider`, `model_id`, `prompt_version`.
- `error_code` y `error_message_safe` (sin volcar secretos ni documentos completos en logs).
- `created_at`, `started_at`, `completed_at`, `updated_at`.

No almacenar permanentemente una copia redundante del documento ni texto extraído completo sin una necesidad definida. Establecer política de retención y eliminación del archivo fuente.

### 3.2 `question_drafts` — nuevo

Tabla temporal para las preguntas producidas por IA. Los borradores **no** deben aparecer en actividades de estudiantes ni alimentar el modelo de retención.

Campos recomendados:

- `id`, `tenant_id`, `generation_job_id`.
- `knowledge_component_id` nullable mientras no se haya validado la correspondencia; `suggested_kc_name` para la sugerencia de IA.
- `question_text`, `explanation`, `options JSONB`.
- `suggested_bloom_level` y `suggested_difficulty_label` opcionales.
- `source_references JSONB`: página/diapositiva y fragmento de origen para que el docente pueda comprobar la pregunta.
- `status`: `draft`, `edited`, `approved`, `rejected`.
- `reviewed_by`, `reviewed_at`, `created_at`, `updated_at`.

Al aprobar, validar e insertar de forma transaccional en `questions` y `question_options`. El borrador conserva la trazabilidad del resultado generado.

### 3.3 `microcontents` — extensión controlada

El DDL actual contempla `text_summary`, `infographic_card` y `concept_map`. Para video, ampliar `content_type_enum` mediante migración con el tipo `youtube_video`.

Añadir, como mínimo:

- `content_schema_version`.
- `version_group_id` y `version_number` o un mecanismo equivalente de versionado.
- `source_metadata JSONB` (autor/canal, URL, licencia declarada si corresponde y atribución).

Regla de integridad: **un recurso publicado que ya haya sido recomendado o consumido no se sobrescribe**. Una corrección debe generar una nueva versión; las recomendaciones históricas deben seguir apuntando a la versión que vio el estudiante.

`content_body` debe ser JSON estructurado validado por tipo, nunca HTML arbitrario generado por IA.

### 3.4 `notifications` — nuevo, para avisos in-app

Crear esta tabla únicamente para administrar lectura/no lectura y mensajes persistentes; no duplicar el contenido de `review_assignments`.

Campos recomendados: `id`, `tenant_id`, `student_id`, `notification_type`, `title`, `body`, `target_path`, `review_assignment_id` nullable, `deduplication_key`, `created_at`, `read_at`.

Crear una restricción única o mecanismo transaccional de deduplicación para evitar avisos repetidos por estudiante, KC y ventana de repaso.

### 3.5 Elementos que no deben mezclarse

- `question_drafts` no reemplaza `questions`.
- `review_assignments` no reemplaza `notifications`; la primera representa una tarea educativa, la segunda un aviso de interfaz.
- `answer_events` permanece append-only. No permitir que la IA genere o modifique `is_correct` en eventos ya registrados.
- Las pruebas `immediate_assessment` y `delayed_assessment` no deben transformarse en quizzes adaptativos de práctica.

### 3.6 Reglas de publicación y calidad de preguntas

Antes de insertar en el banco canónico:

1. Asociar la pregunta a un KC existente o a uno que el docente haya creado y aprobado.
2. Exigir al menos dos opciones y exactamente una opción correcta. Para el formato inicial de opción múltiple, mantener las cuatro alternativas previstas por el SRS.
3. Validar que `explanation` no esté vacía y que la respuesta correcta se pueda justificar con el material fuente.
4. Rechazar preguntas ambiguas, duplicadas, fuera del contenido o que requieran información no presente en la fuente sin marcarla para edición.
5. No considerar `difficulty` como calibración psicométrica por el hecho de que la IA la estime. Si se asigna un valor numérico inicial, tratarlo como prior provisional revisable.
6. Una pregunta que ya haya sido utilizada en intentos no se edita destructivamente. Se desactiva y se crea otra versión/registro.

---

## 4. Flujo de ingesta y generación asistida por IA

### 4.1 Entrada inicial

Formatos del MVP:

- PDF con texto seleccionable.
- PPTX.

Dejar OCR para documentos escaneados como mejora posterior. No ejecutar archivos adjuntos, macros ni contenido activo. Validar extensión, MIME real, tamaño, checksum y pertenencia del archivo al tenant/curso/docente.

### 4.2 Flujo propuesto

1. El docente selecciona un curso/unidad y carga un PDF o PPTX.
2. Next.js solicita una URL firmada de carga o utiliza el flujo seguro de Supabase Storage. El bucket `teacher-materials` es privado.
3. El navegador solicita crear un trabajo enviando la referencia interna del objeto (`storage_path`), no una URL pública arbitraria (`file_url`). El backend deriva `tenant_id` y `created_by` del JWT validado.
4. El proceso extrae texto conservando la referencia a página o diapositiva. Si el documento no contiene texto utilizable, mostrar un estado claro y no fingir que fue procesado.
5. El extractor produce texto limpio y acotado. El material se trata como **dato no confiable**: cualquier instrucción contenida en el documento debe ignorarse como instrucción para el modelo.
6. El adaptador del proveedor LLM solicita una estructura JSON con KCs sugeridos y preguntas borrador.
7. Pydantic valida la estructura, cantidad de opciones, única respuesta correcta, campos obligatorios y referencias de origen.
8. Se guardan borradores en `question_drafts` y el trabajo pasa a `review_required`.
9. El docente puede editar, descartar, asociar a un KC existente, o aprobar cada pregunta.
10. Solo las preguntas aprobadas se insertan en `questions` y `question_options`. El docente decide cuándo incluirlas en una `activity`.

### 4.3 Contrato conceptual de salida

```json
{
  "suggested_knowledge_components": [
    {
      "name": "Fase luminosa de la fotosíntesis",
      "description": "Transformaciones dependientes de la luz",
      "source_references": [
        { "type": "slide", "index": 4 }
      ]
    }
  ],
  "draft_questions": [
    {
      "suggested_kc_name": "Fase luminosa de la fotosíntesis",
      "question_text": "¿Qué proceso ocurre en los tilacoides durante la fase luminosa?",
      "options": [
        { "text": "Fotólisis del agua y liberación de oxígeno", "is_correct": true },
        { "text": "Fijación del carbono en el ciclo de Calvin", "is_correct": false },
        { "text": "Síntesis de glucosa en el estroma", "is_correct": false },
        { "text": "Almacenamiento de almidón en la pared celular", "is_correct": false }
      ],
      "explanation": "Explicación respaldada por el material fuente.",
      "suggested_bloom_level": "understand",
      "source_references": [
        { "type": "slide", "index": 4 }
      ]
    }
  ]
}
```

El ejemplo es ilustrativo, no una pregunta validada. La IA no debe inventar IDs de KC: devuelve el nombre sugerido y el docente lo relaciona con un registro existente. El backend valida que exista exactamente una respuesta correcta antes de aceptar el borrador y vuelve a validar al aprobarlo.

### 4.4 Proveedor LLM

No fijar `Gemini 1.5 Flash` en el código. Definir una interfaz como `QuestionGenerationProvider` con:

- `generate_questions(extracted_content, schema, context)`.
- `provider_name` y `model_id`.
- timeout, máximo de reintentos y límites de entrada/salida.
- validación JSON estricta y manejo de respuestas incompletas.

El modelo concreto se seleccionará con una prueba comparativa pequeña sobre materiales reales autorizados, midiendo: exactitud de contenido, calidad de distractores, trazabilidad de fuente, tasa de JSON válido, latencia y costo. La clave del proveedor permanece exclusivamente en el backend. No seleccionar automáticamente Gemini 1.5 Flash porque aparezca en el plan original: el identificador de modelo debe comprobarse contra el catálogo y calendario de retiro vigente al momento de implementar.

No enviar al proveedor nombres, correos, notas, códigos de matrícula ni respuestas identificables de estudiantes. Antes de usar materiales escolares con un proveedor externo, revisar sus condiciones de tratamiento, retención y uso de datos con la institución responsable.

---

## 5. Editor docente y flujo de publicación

Construir un flujo claro, no un botón que publique todo automáticamente.

### Pantalla A: materiales

- Lista de materiales cargados por curso/unidad.
- Estado del procesamiento: `queued`, `processing`, `review_required`, `failed`.
- Acción para reintentar o eliminar el material según permisos.

### Pantalla B: revisión del cuestionario

- Mostrar pregunta, cuatro opciones, respuesta correcta y explicación.
- Mostrar la página/diapositiva de origen.
- Mostrar KC sugerido y selector para asociar un KC existente.
- Permitir editar texto y alternativas, cambiar la correcta, descartar o aprobar.
- Mostrar una advertencia si la pregunta no tiene referencia a la fuente o el docente no ha asociado un KC.

### Pantalla C: banco y actividad

- Mostrar las preguntas ya aprobadas.
- Permitir seleccionar y ordenar preguntas para una actividad.
- Mantener separados los tipos `diagnostic`, `practice`, `immediate_assessment` y `delayed_assessment`.
- No hacer que la IA publique ni asigne automáticamente una evaluación diferida.

### Criterio de publicación

Una pregunta no se considera publicada hasta que el servidor haya verificado su integridad, guardado las opciones en una transacción y registrado quién la aprobó.

---

## 6. Microcontenidos: formato y visualizador

### 6.1 Formatos por orden de implementación

**MVP:**

1. `text_summary`: bloques de título, párrafo, lista, énfasis y resumen.
2. `infographic_card`: tarjetas y elementos visuales estructurados.
3. `concept_map`: nodos y relaciones almacenados como JSON seguro.

**Extensión posterior:**

4. `youtube_video`: video embebido mediante el reproductor oficial, identificado por `video_id`, `start_seconds` y `end_seconds`.

No implementar videos generados por avatares ni almacenamiento propio de video en esta fase. Tampoco aceptar HTML o URLs iframe arbitrarias generadas por el LLM.

### 6.2 Contrato del visualizador

Crear un `MicrocontentViewer` que reciba un objeto tipado con `content_type`, `content_schema_version`, `content_body` y metadatos de fuente. Debe validar el tipo y renderizar un componente específico por formato. Si el formato no se reconoce, mostrar un estado de contenido no disponible, no insertar HTML sin sanitizar.

### 6.3 YouTube: condición para habilitarlo

El reproductor embebible oficial puede utilizarse conforme a los términos de YouTube, pero eso **no significa que todo video público tenga permiso de inserción ni que la licencia estándar autorice reutilizar o descargar el video**. Comprobar que el embed esté permitido, conservar el enlace y la atribución, no modificar el reproductor ni descargar el material. Guardar la licencia solo cuando se haya verificado; no etiquetar automáticamente todos los videos como una licencia reutilizable.

---

## 7. Cuestionarios del estudiante y calidad de los eventos

Reutilizar `activities`, `activity_questions`, `quiz_attempts`, `answer_events` y los endpoints actuales para registrar respuestas.

### Flujo

1. El estudiante abre una actividad disponible.
2. El backend crea o recupera el intento correspondiente.
3. El frontend obtiene preguntas publicadas y sus alternativas, **sin recibir el indicador `is_correct` en la consulta del estudiante**.
4. El estudiante responde. El frontend envía `question_id`, `selected_option_id`, `response_time_seconds` y `X-Idempotency-Key`.
5. El backend verifica que la pregunta pertenezca a la actividad, calcula la corrección con la opción almacenada en la base de datos y registra el evento.
6. El servidor devuelve resultado y retroalimentación autorizada.
7. Al concluir, se actualiza el intento y se notifica al servicio adaptativo mediante el flujo existente.

### Reglas obligatorias

- No confiar en `is_correct` enviado por el navegador.
- Mantener idempotencia en cada respuesta.
- No actualizar ni eliminar `answer_events`.
- Guardar timestamps originales.
- No introducir en el modelo respuestas futuras respecto del instante de predicción.
- No mezclar los intentos `delayed_assessment` con actividades de práctica ni con el conjunto de preguntas elegibles para recomendaciones.

---

## 8. Repasos y notificaciones

### 8.1 Corregir la definición del umbral

Usar una sola convención en código, OpenAPI y documentación:

- `p_recall`: probabilidad estimada de recuperar el KC.
- `p_forgetting = 1 - p_recall`: riesgo derivado de no recuperar el KC.

La política puede establecer un repaso cuando `p_recall(h) < tau_recall`, para un horizonte `h` seleccionado. No comparar a veces `p_recall < 0.65` y otras veces `risk > 0.65` usando el mismo valor como si fueran la misma variable.

`tau_recall` debe ser configurable y quedar registrado en la decisión. El valor `0.65` que aparece hoy en algunos documentos es provisional hasta tener evidencia de calibración y evaluación. No etiquetar ese umbral como óptimo ni como validado.

### 8.2 Primera versión: avisos dentro de la aplicación

- La tarjeta principal del estudiante muestra repasos sugeridos existentes en `review_assignments`.
- El aviso debe conducir directamente a la microactividad correspondiente.
- Mostrar lenguaje neutral: “Tienes un repaso sugerido para consolidar este concepto”.
- Evitar etiquetas dirigidas al estudiante como “alto riesgo de olvido”, “mal estudiante” o “estás fallando”.
- Aplicar deduplicación, límite de frecuencia y cooldown para no saturar al estudiante.
- Registrar método de decisión: `predictive_model`, `rule_based_fallback` o `teacher_assigned`.

No crear una tarea nueva cada vez que se consulta el dashboard. La programación de `review_assignments` debe ser idempotente.

### 8.3 Reglas del motor adaptativo

- Si el servicio predictivo devuelve `insufficient_history`, usar el fallback definido, sin inventar probabilidades.
- Si el servicio no responde, el dashboard debe seguir siendo utilizable y mostrar tareas ya persistidas.
- No crear un repaso si ya hay uno pendiente para el mismo KC dentro de la ventana configurada.
- Respetar el límite de frecuencia que establezca la política institucional; el máximo de tres repasos diarios del SRS puede mantenerse como límite inicial de configuración, pero debe validarse con el piloto.
- No generar avisos a partir de actividades de investigación en cuarentena.

### 8.4 Web Push: fase opcional

Solo después de validar la experiencia in-app:

- Solicitar permiso por una acción explícita del estudiante, sin bloquear el uso de la plataforma.
- Implementar Service Worker, VAPID y una tabla `push_subscriptions` con revocación y estado de suscripción.
- Permitir desactivar notificaciones y eliminar suscripciones inválidas.
- Usar mensajes discretos sin información académica sensible en la pantalla bloqueada.
- Mantener siempre el centro de notificaciones in-app como canal principal.

No implementar WhatsApp/SMS ni exigir cuentas personales o números telefónicos para el MVP.

---

## 9. Seguridad, privacidad y ética

1. Bucket `teacher-materials` privado; aplicar políticas de Storage y RLS para que el docente solo opere sobre materiales de sus cursos/secciones autorizados.
2. No aceptar una URL externa arbitraria para leer archivos desde el backend. Usar referencia interna del objeto y comprobar permisos antes de recuperarlo.
3. Limitar tipos de archivo, tamaño, frecuencia de generación y costo por usuario/tenant.
4. No registrar el contenido completo de los documentos ni respuestas sensibles en logs de aplicación.
5. No enviar datos identificables de menores al proveedor LLM.
6. Toda tabla nueva debe tener RLS, políticas por rol, índices y pruebas de aislamiento entre tenants.
7. Las rutas de estudiante deben resolver identidad desde el JWT; no aceptar identidad arbitraria en el cuerpo para consultar o mutar datos propios.
8. Mantener datasets de investigación seudonimizados. Los datos que relacionan `profiles` con `student_id_pseudo` permanecen restringidos.
9. El uso de datos de menores debe revisarse con la institución y el comité/unidad de ética correspondiente, conforme al marco peruano vigente. El D.S. N.° 016-2024-JUS aprobó el nuevo Reglamento de la Ley N.° 29733, vigente desde el 31 de marzo de 2025. No codificar una regla genérica de consentimiento sin revisar el supuesto de edad, el tipo de tratamiento y la base legal aplicable. En particular, no repetir como regla universal la frase del plan original que atribuye todo consentimiento a los padres: la solución debe seguir la distinción de edades y supuestos que establezca la norma aplicable, con revisión institucional/legal.
10. Los materiales docentes deben tener autorización para su procesamiento. El docente debe confirmar que puede cargar el documento y usar el servicio de generación contratado.

---

## 10. Fases de desarrollo y entregables

### Fase 0 — Auditoría y saneamiento del repositorio

**No construir todavía nuevas vistas ni modificar el esquema a ciegas.**

Tareas:

- Ejecutar `python scripts/verify-phase0.py` y registrar fallos reales.
- Revisar `supabase/migrations/`, comprobar que el DDL documentado se aplica desde cero y ejecutar pruebas RLS.
- Unificar npm/pnpm, lockfile, versión Next.js y comandos del README.
- Corregir CORS y confirmar que el backend valida JWT y permisos.
- Revisar el seed para asegurar que las cuentas/contraseñas sean solo de desarrollo.
- Comparar OpenAPI, Pydantic, SQL y SRS; abrir issues para diferencias.

**Entregable:** `docs/audits/content-feature-baseline.md` con archivos reales, comandos, resultados, bloqueos y decisión de fase. No afirmar que una prueba pasó si no se ejecutó.

### Fase 1 — Modelo de datos y contratos

Tareas:

- Diseñar migración incremental para `content_generation_jobs`, `question_drafts`, `notifications` y extensión multimedia/versionado.
- Añadir RLS, políticas de Storage, índices y pruebas SQL.
- Definir modelos Pydantic y esquemas de OpenAPI.
- Actualizar `docs/architecture/database-schema.md`, `docs/architecture/api-contracts.md` y los FR del SRS.
- Crear `docs/adr/ADR-0004-content-generation.md` explicando por qué la generación se mantiene aislada de la inferencia.

**Entregable:** migración reproducible, OpenAPI válido y pruebas de permisos pasando.

### Fase 2 — Flujo docente manual y ciclo de cuestionario

Antes de conectar IA:

- Implementar CRUD docente mínimo para microcontenidos, preguntas y alternativas.
- Implementar la selección de preguntas para crear una actividad.
- Implementar ejecución de quiz del estudiante con el endpoint de respuestas existente.
- Verificar que una respuesta persiste una sola vez y que la corrección la determina el servidor.

**Entregable:** docente puede preparar y publicar manualmente una actividad; estudiante la responde y se registra en `answer_events`.

### Fase 3 — Carga documental y generación de borradores

Tareas:

- Bucket privado y política de Storage.
- Subida PDF/PPTX y validación de archivos.
- Extractores de PDF con texto y PPTX.
- Adaptador LLM con esquema estructurado.
- Gestión de trabajos, errores, reintentos y borradores.
- Pruebas con documentos sintéticos y materiales autorizados.

**Entregable:** el docente carga un documento y recibe borradores revisables; ninguna pregunta se publica automáticamente.

### Fase 4 — Editor de revisión y publicación

Tareas:

- UI de revisión con referencia al slide/página original.
- Edición de enunciados, alternativas y explicación.
- Asociación del borrador a un KC existente.
- Aprobación/rechazo por pregunta.
- Inserción transaccional en el banco canónico.

**Entregable:** flujo completo human-in-the-loop, con auditoría de quién aprobó cada pregunta.

### Fase 5 — Visualizador de microcontenidos

Tareas:

- Crear `MicrocontentViewer` con componentes para `text_summary`, `infographic_card` y `concept_map`.
- Validar `content_schema_version` y `content_body`.
- Conservar historial de versiones publicadas.
- Añadir `youtube_video` solo después de implementar la validación y el reproductor oficial.

**Entregable:** recurso breve renderizado de manera segura en móvil y escritorio.

### Fase 6 — Repasos y notificaciones in-app

Tareas:

- Conectar dashboard a `review_assignments`.
- Añadir avisos persistentes solo si se requiere estado leído/no leído.
- Asegurar deduplicación y límites de frecuencia.
- Conectar el resultado de predicción o fallback sin calcular la política en React.
- Verificar que las pruebas diferidas sigan aisladas.

**Entregable:** el estudiante ve y completa repasos sugeridos sin depender de notificaciones del navegador.

### Fase 7 — Web Push opcional y piloto

Tareas:

- Service Worker, VAPID y almacenamiento de suscripciones.
- Permiso explícito, revocación y pruebas de compatibilidad.
- Prueba piloto de entregas, duplicados y mensajes.
- Medir utilidad/adopción antes de convertirlo en requisito.

**Entregable:** canal push complementario; la plataforma sigue funcionando si el usuario lo deniega.

---

## 11. Estructura de código sugerida

Adaptar al árbol real luego de la Fase 0; no crear carpetas duplicadas si ya existen equivalentes.

```text
apps/web/src/
  features/
    teacher-content/
      materials/
      generation-jobs/
      question-review/
      question-bank/
    microcontent/
      components/
      schemas/
    quizzes/
      components/
      hooks/
    notifications/
      components/

services/ml-api/app/
  api/v1/
    content_generation.py
  schemas/
    content_generation.py
  content_generation/
    extractors/
    providers/
    services/
    repositories/

supabase/
  migrations/
  tests/

packages/contracts/
  openapi/openapi.json

docs/
  architecture/
    content-generation.md
    microcontent-content-types.md
  adr/
    ADR-0004-content-generation.md
  audits/
    content-feature-baseline.md
```

La generación debe vivir en `content_generation/`, separada de `prediction/` y `adaptation/`. Si el procesamiento requiere escalar o aislar recursos, extraer posteriormente ese módulo a `services/content-ai/` mediante un ADR, sin cambiar los contratos públicos innecesariamente.

---

## 12. Endpoints propuestos

Los siguientes son endpoints nuevos o rutas recomendadas; antes de implementarlos, comparar contra las rutas que ya existan y evitar duplicarlas.

| Método | Ruta | Propósito |
|---|---|---|
| `POST` | `/api/v1/content-generation/jobs` | Crear trabajo usando `storage_path` privado. |
| `GET` | `/api/v1/content-generation/jobs/{job_id}` | Consultar estado y errores seguros. |
| `GET` | `/api/v1/content-generation/jobs/{job_id}/drafts` | Consultar borradores generados. |
| `PATCH` | `/api/v1/content-generation/drafts/{draft_id}` | Editar un borrador antes de aprobarlo. |
| `POST` | `/api/v1/content-generation/jobs/{job_id}/approve` | Aprobar una lista explícita de borradores y publicarlos transaccionalmente. |
| `POST` | `/api/v1/content-generation/drafts/{draft_id}/reject` | Rechazar un borrador con motivo opcional. |
| `GET` | `/api/v1/students/me/recommendations` | Consultar los repasos del estudiante autenticado. |
| `GET` | `/api/v1/students/me/notifications` | Consultar avisos in-app del estudiante autenticado. |
| `PATCH` | `/api/v1/students/me/notifications/{id}/read` | Marcar un aviso propio como leído. |

Toda operación de escritura debe comprobar el rol, tenant y relación docente/sección. Las operaciones que puedan repetirse deben ser idempotentes. Revisar las rutas actuales de recomendaciones que reciben `student_id` y preferir el contexto del usuario autenticado para las operaciones del estudiante.

---

## 13. Criterios de aceptación globales

La funcionalidad no se considera lista hasta cumplir estos puntos:

- [ ] Un docente autorizado puede subir PDF/PPTX a un bucket privado.
- [ ] El servidor valida tipo, tamaño, propiedad y acceso al archivo.
- [ ] Un trabajo de generación mantiene estado consultable y registra errores sin filtrar información sensible.
- [ ] El extractor conserva referencias a página/diapositiva.
- [ ] La salida del LLM pasa validación Pydantic y no se inserta directamente en el banco publicado.
- [ ] El docente puede editar, asociar KC, aprobar y rechazar individualmente.
- [ ] Cada pregunta aprobada tiene exactamente una opción correcta y explicación.
- [ ] Las preguntas publicadas se conservan históricamente; cambios posteriores no alteran eventos antiguos.
- [ ] El estudiante puede consumir cada tipo de microcontenido habilitado y responder un quiz.
- [ ] El backend calcula `is_correct` y persiste respuestas idempotentemente en `answer_events`.
- [ ] Las recomendaciones y los avisos no se duplican por refrescar el dashboard.
- [ ] El servicio predictivo indisponible no bloquea el acceso al contenido ni a tareas previamente programadas.
- [ ] La UI no expone al estudiante etiquetas estigmatizantes ni presenta una predicción como hecho observado.
- [ ] Las evaluaciones inmediatas/diferidas permanecen fuera de la práctica adaptativa según el protocolo.
- [ ] RLS y Storage impiden que un docente acceda a materiales o alumnos de otro tenant/sección.
- [ ] Pruebas automatizadas, type-check y build pasan; se adjuntan resultados reales.

---

## 14. Reglas para coordinar a los agentes de Antigravity

1. El agente coordinador lee `AGENTS.md`, `PROJECT.md`, los `AGENTS.md` de cada subsistema y este plan antes de editar.
2. La Fase 0 es de auditoría y corrección de contradicciones. No permitir que agentes paralelos creen tablas, endpoints o interfaces sin un contrato aprobado.
3. El agente de base de datos es responsable de migraciones, RLS y pruebas SQL. Ningún otro agente modifica el DDL en paralelo.
4. El agente backend implementa Pydantic, servicios y endpoints conforme a OpenAPI; no crea una segunda fuente de verdad para las respuestas.
5. El agente frontend consume los contratos existentes/actualizados. No implementa generación de IA ni reglas de adaptación en el cliente.
6. El agente QA revisa los criterios de aceptación, seguridad multi-tenant, idempotencia, versiones y aislamiento de evaluaciones.
7. Cada fase termina con resumen de archivos cambiados, comandos ejecutados, resultados, pruebas fallidas y deuda técnica.
8. No afirmar que el sistema cumple una política legal, una métrica científica o una validación pedagógica solo porque el código la implemente.

---

## 15. Prompt inicial para Antigravity

Pega este prompt en Antigravity desde la raíz del repositorio. Su primer objetivo es establecer una base verificable y preparar la primera migración, sin desarrollar toda la funcionalidad de golpe.

```text
Actúa como Tech Lead y arquitecto de software del repositorio PlataformaMicro.

Lee obligatoriamente:
- AGENTS.md y PROJECT.md
- apps/web/AGENTS.md
- services/ml-api/AGENTS.md
- supabase/AGENTS.md
- docs/architecture/database-schema.md
- docs/architecture/api-contracts.md
- docs/architecture/security.md
- docs/SRS.md
- docs/research/evaluation-protocol.md
- packages/contracts/openapi/openapi.json
- plan_desarrollo_recursos_microcontenido_quizzes_notificaciones.md

OBJETIVO
Preparar el desarrollo del módulo de recursos educativos, generación asistida de preguntas desde PDF/PPTX, revisión docente, visualización de microcontenidos y avisos in-app, respetando el diseño actual.

REGLAS NO NEGOCIABLES
1. No reemplaces tablas ni contratos existentes por otros equivalentes.
2. No publiques automáticamente preguntas generadas por IA. Todo resultado empieza como borrador y requiere aprobación docente.
3. No uses Gemini 1.5 Flash ni fijes un proveedor/modelo en el código. Diseña un adaptador configurable.
4. No introduzcas Web Push, Redis, Celery o un nuevo microservicio en esta primera tarea.
5. No implementes la generación en el frontend.
6. No confíes en student_id enviado por el navegador para operaciones del propio estudiante.
7. No modifiques ni elimines answer_events; es append-only.
8. No permitas que actividades delayed_assessment participen en recomendaciones o práctica.
9. No hardcodees 0.65 como umbral validado. Mantén la política configurable y distingue p_recall de p_forgetting.
10. No insertes HTML arbitrario generado por el LLM.
11. No uses información identificable de estudiantes en seeds, fixtures, logs o peticiones a proveedores externos.
12. Respeta todos los AGENTS.md existentes. No los sustituyas sin justificar el cambio.

PASO A — AUDITORÍA DE SOLO LECTURA
- Inspecciona el árbol real del repositorio y contrasta documentación, migraciones, código, contratos y scripts.
- Ejecuta los verificadores disponibles y registra exactamente qué pasó y qué falló.
- Confirma si el DDL documentado está realmente aplicado mediante migraciones.
- Detecta las contradicciones entre README, npm/pnpm, Next.js, scripts, CORS, OpenAPI, Pydantic y SQL.
- Verifica la seguridad de Supabase Storage y el estado de RLS.
- No infieras que una funcionalidad existe por aparecer en el SRS.

PASO B — DISEÑO DE CAMBIOS
Crea docs/audits/content-feature-baseline.md con:
- estado real y archivos encontrados;
- comandos ejecutados y resultados;
- brechas y riesgos priorizados;
- migraciones que realmente se necesitan;
- endpoints que ya existen y los que faltan;
- decisiones que necesitan ADR.

Después propone, sin implementarla todavía, una migración incremental para:
- content_generation_jobs;
- question_drafts;
- extensión de microcontents para tipos/versionado/atribución;
- notifications in-app.
Incluye RLS, índices, restricciones, políticas Storage y pruebas.

PASO C — PREPARAR LA PRIMERA ITERACIÓN
Actualiza únicamente la documentación y contratos necesarios para que el diseño sea coherente. No construyas aún pantallas, extracción de archivos ni integración LLM. No inventes valores que no estén respaldados.

ENTREGA
- Lista de hallazgos críticos y no críticos.
- Árbol de archivos relevante, confirmado desde el repositorio.
- Propuesta de migración incremental.
- Diferencias propuestas en OpenAPI/Pydantic/SQL/SRS.
- Pruebas ejecutadas y resultados exactos.
- Riesgos y dependencias pendientes.
- Lista concreta de tareas para implementar la Fase 1.

No declares finalizada una fase si solo existe documentación sin migración, pruebas o ejecución correspondiente.
```

---

## 16. Referencias de verificación

### Repositorio

- `AGENTS.md`: https://github.com/TF4ir/PlataformaMicro/blob/main/AGENTS.md
- `PROJECT.md`: https://github.com/TF4ir/PlataformaMicro/blob/main/PROJECT.md
- `docs/architecture/database-schema.md`: https://github.com/TF4ir/PlataformaMicro/blob/main/docs/architecture/database-schema.md
- `docs/architecture/api-contracts.md`: https://github.com/TF4ir/PlataformaMicro/blob/main/docs/architecture/api-contracts.md
- `docs/architecture/security.md`: https://github.com/TF4ir/PlataformaMicro/blob/main/docs/architecture/security.md
- `docs/SRS.md`: https://github.com/TF4ir/PlataformaMicro/blob/main/docs/SRS.md
- `docs/research/evaluation-protocol.md`: https://github.com/TF4ir/PlataformaMicro/blob/main/docs/research/evaluation-protocol.md

### Fuentes externas consultadas para corregir el plan

- Términos de YouTube, uso del reproductor embebible y restricciones sobre el contenido: https://www.youtube.com/t/terms
- Autoridad Nacional de Protección de Datos Personales, D.S. N.° 016-2024-JUS: https://www.gob.pe/institucion/anpd/normas-legales/6554453-16-2024-jus
- Google AI for Developers, catálogo y ciclo de vida de modelos: https://ai.google.dev/gemini-api/docs/models y https://ai.google.dev/gemini-api/docs/deprecations

---

## Recomendación final

Empieza con la **Fase 0 y la Fase 1**, no con notificaciones push ni con la generación automática completa. La primera demostración funcional debe ser: el docente carga un material, el sistema genera preguntas en borrador, el docente las aprueba, crea una actividad y el estudiante la responde; todo queda registrado de manera correcta en las entidades que ya definiste. Después incorpora el visualizador multimedia y el motor de avisos in-app.
