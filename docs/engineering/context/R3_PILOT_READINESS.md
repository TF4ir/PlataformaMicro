# R3_PILOT_READINESS.md — Preparación Operativa y Ética para Piloto Controlado

- **Proyecto:** PlataformaMicro (`TF4ir/PlataformaMicro`)
- **Hito:** Cierre R3 (R3.6 — Pilot Readiness)
- **Audiencia objetivo del sistema:** Estudiantes de 5to año de secundaria (menores de 16–17 años) y sus docentes asignados.
- **Declaración explícita de estado:** **El cierre técnico de R3 NO inicia automáticamente ningún experimento real ni habilita la recolección de datos con estudiantes reales.** Cualquier piloto controlado requiere completar íntegramente el checklist previo descrito en este documento.

---

## 1. Población, Ética y Protección de Menores (16–17 años)

Antes de registrar cualquier cuenta o dato de un estudiante real en entornos productivos o piloto:

1. **Aprobación institucional y ética:**
   - Contar con autorización formal de la dirección de la institución educativa participante y validación del protocolo de tesis/estudio cuasiexperimental.
2. **Consentimiento y asentimiento informado:**
   - Obtener **consentimiento informado firmado** por padres, madres o apoderados legales de cada participante menor de edad.
   - Obtener **asentimiento informado explícito** de cada estudiante de 5to de secundaria, aclarando que la participación es formativa, voluntaria y sin penalización académica por puntaje bajo en los repasos adaptativos.
3. **Minimización estricta de PII y seudonimización (`AGENTS.md` 4.4 / `research-integrity.md`):**
   - Prohibido ingresar o exportar nombres reales, apellidos, DNI, correos personales, teléfonos, direcciones o fotografías en datasets analíticos o scripts de entrenamiento (`ml/`).
   - Toda exportación analítica e investigación longitudinal debe operar exclusivamente mediante `student_id_pseudo` (UUID en `public.enrollments`) y `student_code` alfanumérico interno (`buildPseudonymousHeatmapCsv` en `apps/web/src/lib/teacher-analytics.ts`).
   - Los endpoints docentes (`/api/v1/teacher/dashboard`, `/students`, `/students/{id}`, `/reports`) excluyen explícitamente `email`, `phone`, `address` y `avatar_url`.
4. **Control de acceso docente e investigador:**
   - Cada docente solo accede a los alumnos matriculados en sus secciones asignadas (`sections.teacher_id = auth.uid()`), garantizado con aislamiento `403`/`404` sin fugas entre secciones o tenants.
   - Prohibido compartir cuentas administrativas o `SUPABASE_SERVICE_ROLE_KEY` con clientes web o scripts locales no autorizados.

---

## 2. Separación Estricta de Entornos y Datos

| Entorno | Propósito | Datos permitidos | Prohibiciones |
|---|---|---|---|
| **Local / CI (`plataformamicro_test`, Jest/Node/Pytest)** | Pruebas automatizadas y desarrollo | Fixtures sintéticos y dominios `.invalid` (`EST-R36-*`, `@example.invalid`) | **Prohibido** volcar dumps con PII o datos reales del piloto |
| **Staging / Preview (`release/*`, Cloudflare Preview)** | Smoke checks técnicos pre-piloto | Cuentas de prueba sintéticas de QA sin vínculos escolares reales | **Prohibido** mezclar cohortes reales con pruebas automatizadas |
| **Producción / Piloto Controlado (`main`)** | Operación controlada del piloto | Únicamente cuentas autorizadas con consentimiento/asentimiento validado | **Prohibido** ejecutar `seed_demo.py` o pruebas destructivas |

Reglas operativas obligatorias:
- Las tablas `public.answer_events` y `public.content_exposure_events` son **append-only** por trigger PostgreSQL; en entorno de piloto jamás se desactivan dichos triggers ni se alteran timestamps o resultados históricos.
- La evaluación diagnóstica e instrumentos diferidos a 7 días del diseño cuasiexperimental no deben modificarse ni mezclarse con prácticas formativas adaptativas.

---

## 3. Rigor Metodológico de Medición y Evaluación

La plataforma distingue cuatro niveles conceptuales que **no deben confundirse** en reportes ni análisis de tesis:

1. **Rendimiento observado (`observed_metrics`, `observed_summary`):**
   - Métricas calculadas directamente sobre respuestas y calificaciones reales (`answer_events`, `quiz_attempts`).
   - Ante 0 respuestas o 0 intentos, la interfaz muestra `"Sin evidencia aún"` (`average_accuracy: null`) y nunca fabrica `0%`.
2. **Interacciones registradas (`sample_size_students`, `sample_size_events`, `period_start`–`period_end`):**
   - Todo agregado docente declara explícitamente cuántos estudiantes únicos y eventos reales respaldan el cálculo, emitiendo alerta estadística (`low_sample_warning = true`) cuando `sample_size_students < 5` o `sample_size_events < 15`.
3. **Estimaciones predictivas (`predictive_estimate`, `predictive_summary`):**
   - `p_mastery`, `estimated_retention` y `retention_band` representan estimaciones probabilísticas de apoyo al repaso (actualmente regla determinista/fallback o modelo congelado según `model_version`), presentadas en modo **solo lectura** junto al aviso `ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE`.
   - **Una estimación predictiva NO es una medición directa del olvido ni reemplaza una prueba empírica.**
4. **Retención experimental medida:**
   - Solo se evalúa mediante instrumentos de evaluación inmediata y diferida (p. ej. a 7 días) definidos por el protocolo experimental, manteniendo la trazabilidad completa (`recommendations -> content_exposure_events / quiz_attempts -> answer_events`).
   - **Nota sobre causalidad:** La trazabilidad completa implementada en R3 permite reconstruir qué estímulo originó cada interacción (`origin`, `recommendation_id`, `policy_version`, `selection_method`, `decision_reason`), habilitando el análisis estadístico futuro, pero **no demuestra por sí sola causalidad experimental**.

---

## 4. Runbook Operativo y Checklist de Despliegue Controlado

> **Nota:** En R3.6 no se aplican migraciones ni despliegues a producción automáticamente. Este runbook rige cuando se apruebe el PR hacia `main`.

### 4.1. Orden obligatorio de migraciones SQL (Supabase PostgreSQL 15+)
Por restricción **V08** (`ERROR 55P04` de PostgreSQL al referenciar un valor `ENUM` nuevo dentro de la misma transacción en índices/constraints), ejecutar **en transacciones separadas y estricto orden**:
1. `supabase/migrations/20261124000000_r3_0_add_recommendation_in_progress.sql`
   - Añade `'in_progress'` a `public.recommendation_status_enum`.
2. `supabase/migrations/20261124010000_r3_0_contracts_traceability_recovery.sql`
   - Crea `learning_origin_enum`, `adaptation_status_enum`, columnas nuevas en `recommendations`/`quiz_attempts`/`content_exposure_events`, índice único parcial `uq_recommendations_active_student_kc`, FKs `ON DELETE RESTRICT`, CHECKs y trigger `public.validate_recommendation_ownership()`.

**Pre-flight DB obligatorio antes de migrar producción:**
```sql
SELECT tenant_id, student_id, knowledge_component_id, COUNT(*)
FROM public.recommendations
WHERE status IN ('pending', 'delivered', 'in_progress')
GROUP BY tenant_id, student_id, knowledge_component_id
HAVING COUNT(*) > 1;
-- Debe retornar 0 filas.
```

### 4.2. Sincronización Backend + Frontend
1. Verificar contrato sincronizado sin drift: `python3 scripts/sync_openapi.py --check`.
2. Desplegar primero las migraciones SQL anteriores en Supabase.
3. Construir y desplegar el contenedor Lambda de `services/ml-api` (`services/ml-api/Dockerfile.lambda`):
   - Confirmar variables críticas: `DATABASE_SECRET_ARN` / `DATABASE_URL` (puerto `6543` Transaction Pooling con `statement_cache_size=0`), `DB_POOL_MIN_SIZE=1`, `DB_POOL_MAX_SIZE >= 2` (por defecto `5`, indispensable para `pg_advisory_xact_lock` + Fase B en `/recover-adaptation`), `SUPABASE_URL`, `SUPABASE_JWT_SECRET`, `DEFAULT_TAU_THRESHOLD=0.650`, `ADAPTATION_COOLDOWN_HOURS=24`.
4. Desplegar `apps/web` en Cloudflare Workers (`apps/web/wrangler.jsonc`):
   - Verificar `NEXT_PUBLIC_ENABLE_DEMO_AUTH="false"`, `NEXT_PUBLIC_API_URL` apuntando a la Function URL de Lambda, y `NEXT_PUBLIC_SUPABASE_ANON_KEY` (jamás `SERVICE_ROLE_KEY`).

### 4.3. Verificación post-despliegue (sin datos reales de estudiantes)
1. Verificar `GET /api/v1/health` en Lambda (`200 OK`).
2. Verificar `/system-status` en el frontend web (`apps/web`).
3. Ejecutar smoke check de lectura con cuenta técnica QA sintética (nunca cuentas de menores reales):
   - Login -> `/dashboard` -> inicio de microlección de prueba -> verificación de estado `active_recommendations` / `cold_start_*` y panel docente en `/teacher/dashboard` con alerta `Muestra pequeña`.
4. Eliminar o archivar cuentas QA fuera de cohortes piloto antes de habilitar acceso a estudiantes participantes.

### 4.4. Validación de impacto en infraestructura y costos
- **Cero servicios nuevos:** La solución opera sobre los componentes ya existentes (**Cloudflare Workers** + **AWS Lambda Container / Function URL** + **Supabase PostgreSQL/Auth/Storage**).
- **Cero infraestructura adicional ni costos fijos nuevos:** No se introdujeron Redis, EC2, RDS, NAT Gateway, colas externas (SQS/RabbitMQ/Celery) ni servidores adicionales; toda sincronización y bloqueo se resuelve con PostgreSQL transaccional (`pg_advisory_xact_lock`) y Fase A/B síncrona acotada por `asyncio.timeout(5.0)`.
