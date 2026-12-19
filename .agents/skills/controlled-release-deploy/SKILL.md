---
name: controlled-release-deploy
description: Controlled production release protocol for PlataformaMicro covering atomic PRs, read-only Supabase pre/post-flight with mandatory DDL pause, AWS Lambda ECR+SAM deploy (non-root IAM), main merge for Cloudflare Workers Builds, and zero-PII smoke checks.
---
# Controlled Release & Production Deploy Skill (PlataformaMicro)

## Bloque A — Cuándo activar y principios innegociables

- **Cuándo usarla:** Al liberar un hito, hotfix o release hacia `main` y producción en PlataformaMicro (con o sin migraciones SQL en `supabase/migrations/`).
- **Supabase estrictamente SOLO LECTURA para el agente:** El agente **jamás** ejecuta DDL ni DML (`ALTER`, `CREATE`, `DROP`, `INSERT`, `UPDATE`, `DELETE`) contra Supabase remoto. Si hay migraciones pendientes, el agente ejecuta un pre-flight de solo lectura (`SELECT`), entrega al usuario los bloques SQL exactos para ejecución manual en el SQL Editor y realiza un **HARD STOP obligatorio** hasta recibir confirmación humana.
- **Orden estricto Backend -> Merge/Frontend:** Desplegar AWS Lambda (`services/ml-api`) **antes** de hacer merge a `main`, porque el merge a `main` dispara automáticamente **Cloudflare Workers Builds** para producción (`apps/web`). Nunca publicar frontend nuevo en producción sin el esquema de Supabase y el backend Lambda ya actualizados y saludables.
- **Cero datos reales de estudiantes (Ley N° 29733 / `research-integrity.md`):** Los smoke checks post-despliegue se ejecutan únicamente sobre endpoints de salud/OpenAPI, validación `401` sin token, redirecciones de autenticación y cuentas QA sintéticas si están disponibles. Prohibido usar cuentas reales de menores o ejecutar seeds destructivos en producción.

---

## Bloque B — Pre-flight de código, CI e infraestructura

1. **Higiene Git y PR atómico:**
   - Verificar `git status` y crear una rama dedicada (`feat/*` o `release/*`) sincronizada con `origin/main`. **Nunca** commitear directamente en `main`.
   - Organizar commits limpios y atómicos (migraciones/contratos, backend, frontend, tests/docs, infraestructura) y abrir PR hacia `main` con `gh pr create` incluyendo explícitamente el orden de migraciones SQL si existen.
2. **Validación de CI y esquema de pruebas:**
   - Confirmar que todos los jobs de [.github/workflows/ci.yml](file:///root/PlataformaMicro/.github/workflows/ci.yml) pasen en verde:
     - `contracts`: `python3 scripts/sync_openapi.py --check` (cero drift entre FastAPI y `packages/contracts/openapi/openapi.json`). Cuando cambien contratos, regenerar tipos TypeScript de forma determinística con:
       `npx --yes openapi-typescript@6.7.5 packages/contracts/openapi/openapi.json -o packages/contracts/typescript/src/schema.ts`
     - `frontend`: `type-check`, `lint`, `test` (`npm --prefix apps/web run ...`).
     - `backend`: `ruff check services/ml-api ml scripts/sync_openapi.py`, `mypy`, `pytest services/ml-api/tests`, `pytest ml/tests`.
   - Si el release añade migraciones SQL nuevas, verificar que [.github/workflows/ci.yml](file:///root/PlataformaMicro/.github/workflows/ci.yml) las aplique en orden sobre `plataformamicro_test` después de `services/ml-api/tests/test_db_schema.sql` y exporte `DATABASE_URL` / `TEST_DATABASE_URL` en el paso de `pytest`.
3. **Validación de pool serverless (`DB_POOL_MAX_SIZE >= 2`):**
   - Inspeccionar `deploy/aws/template.yaml` y confirmar que `DB_POOL_MAX_SIZE` sea `>= 2` (valor homologado actual: `"5"`). **Nunca** usar `"1"`, ya que operaciones con `pg_advisory_xact_lock` + ejecución concurrente en pool (p. ej. Fase B de `/submit` y `/recover-adaptation`) entrarían en deadlock.
4. **Aislamiento obligatorio de credenciales AWS (nunca `root`):**
   - Jamás ejecutar comandos AWS usando el perfil `default` sin verificar identidad. Forzar siempre el usuario IAM dedicado:
     ```bash
     export AWS_PROFILE=platmicro-deployer
     export AWS_REGION=us-east-2
     aws sts get-caller-identity --profile platmicro-deployer
     # Esperado: arn:aws:iam::716174523077:user/nexo-deployer
     ```
   - **Restricción conocida de permisos:** `nexo-deployer` **NO** tiene permisos `lambda:GetFunction*` ni `logs:DescribeLog*` (devuelven `AccessDeniedException`). Toda inspección de estado/configuración se realiza vía CloudFormation (`aws cloudformation describe-stacks` / `get-template`) y smoke checks HTTP directos contra la Function URL.

---

## Bloque C — Protocolo Supabase Read-Only y Hard Stop (si hay migraciones)

1. **Identificación del proyecto remoto:**
   ```bash
   supabase projects list
   # Proyecto actual: PlatMicroTesis (ref: oqjahhbqcethwgpufgnm, region: us-east-2)
   ```
2. **Canal oficial de consulta de solo lectura:**
   - Usar **Supabase CLI v3.0.0+** en modo solo lectura como canal principal o fallback inmediato si el servidor MCP de Supabase devuelve `MCP error -32600: You do not have permission to perform this action`:
     ```bash
     supabase db query --remote=<project_ref> --read-only --output-format json "<SELECT_SQL>"
     ```
3. **Pre-flight SQL obligatorio (antes de entregar los scripts):**
   - Inspeccionar con `SELECT` únicamente:
     - Valores actuales de ENUMs afectados en `pg_enum` / `pg_type`.
     - Existencia de tipos/columnas previas en `pg_type` e `information_schema.columns` (nota operativa: en `public.recommendations`, la columna canónica de KC es `knowledge_component_id`, no `target_kc_id`).
     - Conteo de filas actuales en las tablas afectadas para validar compatibilidad de valores `DEFAULT`.
     - **Chequeo de unicidad obligatorio** (si se creará algún índice único parcial, verificar `0` duplicados activos antes de migrar).
4. **Regla PostgreSQL `ERROR 55P04` (transacciones separadas para ENUMs):**
   - Si una migración añade un valor a un `ENUM` (`ALTER TYPE ... ADD VALUE`) y otra migración lo referencia en índices parciales, `CHECK` constraints o defaults, entregar siempre **bloques SQL numerados e independientes** con advertencia explícita al usuario para que ejecute y confirme éxito del **Bloque 1** en el SQL Editor antes de ejecutar el **Bloque 2**.
5. **HARD STOP OBLIGATORIO:**
   - Entregar resumen del PR/CI, resultados reales del pre-flight y los bloques SQL exactos.
   - **Detenerse por completo** y pedir confirmación explícita del usuario de que las migraciones se ejecutaron con éxito. No hacer merge ni desplegar Lambda/Workers bajo ningún motivo antes de la confirmación.
6. **Post-flight SQL (inmediatamente tras la confirmación del usuario):**
   - Ejecutar consultas `SELECT` (`--read-only`) contra:
     - `pg_enum` / `pg_type` (todos los ENUMs y valores esperados, incluido `enumsortorder`).
     - `information_schema.columns` (columnas nuevas, tipos, nulabilidad y defaults).
     - `pg_indexes` (índices únicos parciales y de trazabilidad).
     - `pg_constraint` (`CHECK` y `FK` con `ON DELETE RESTRICT`).
     - `pg_trigger` (`tgenabled::text = 'O'`; nota: `pg_trigger.tgenabled` es de tipo `"char"` y requiere cast `::text` al concatenar en `SELECT`) verificando tanto los triggers nuevos como la integridad intacta de los triggers `append-only` en `answer_events` (`trg_prevent_answer_events_*`) y `content_exposure_events` (`trg_prevent_content_exposure_*`).
     - Vistas analíticas sin PII (`view_research_interaction_logs`) confirmando que no expongan columnas sensibles (`student_id`, `full_name`, `email`, `student_code`, `dni`) cuando cambien vistas o exportaciones.
   - **Regla de aborto:** Si falta cualquier objeto o hubo error parcial, **abortar el despliegue** y reportar exactamente qué falta.

---

## Bloque D — Despliegue Backend (AWS Lambda vía ECR + SAM)

Ejecutar **antes** del merge a `main`, usando exclusivamente el perfil `platmicro-deployer`:

1. **Consultar parámetros vigentes del stack (sin hardcodear secretos):**
   ```bash
   AWS_PROFILE=platmicro-deployer aws cloudformation describe-stacks \
     --stack-name nexo-mvp-ml-api \
     --region us-east-2 \
     --query 'Stacks[0].Parameters'
   ```
2. **Build y push de imagen `linux/amd64` (`services/ml-api/Dockerfile.lambda`):**
   ```bash
   AWS_PROFILE=platmicro-deployer AWS_REGION=us-east-2 deploy/aws/build_and_push.sh
   ```
   *(Genera y sube la imagen `716174523077.dkr.ecr.us-east-2.amazonaws.com/nexo-mvp-ml-api:mvp-<short_sha>`.)*
3. **Despliegue CloudFormation / SAM con rol de ejecución y repositorio explícitos:**
   ```bash
   AWS_PROFILE=platmicro-deployer sam deploy \
     --template-file deploy/aws/template.yaml \
     --stack-name nexo-mvp-ml-api \
     --region us-east-2 \
     --capabilities CAPABILITY_NAMED_IAM \
     --role-arn arn:aws:iam::716174523077:role/nexo-mvp-cloudformation-role \
     --image-repositories MlApiFunction=716174523077.dkr.ecr.us-east-2.amazonaws.com/nexo-mvp-ml-api \
     --no-confirm-changeset \
     --no-fail-on-empty-changeset \
     --parameter-overrides \
       ImageUri=716174523077.dkr.ecr.us-east-2.amazonaws.com/nexo-mvp-ml-api:mvp-<short_sha> \
       DatabaseSecretArn=<SECRET_ARN_FROM_DESCRIBE_STACKS> \
       SupabaseUrl=https://oqjahhbqcethwgpufgnm.supabase.co \
       CorsOrigins=https://plataformamicro.fabriziovalerio-c.workers.dev \
       MemorySize=1024 \
       Timeout=60 \
       Environment=production \
       LlmProvider=<LLM_PROVIDER> \
       LlmModelId=<VALIDATED_LLM_MODEL_ID> \
       AllowMockLlmInProduction=false
   ```
   *(Omitir `GeminiApiKey` y `OpenaiApiKey` —parámetros `NoEcho`— en `--parameter-overrides` para que SAM/CloudFormation conserve automáticamente sus valores previos vía `UsePreviousValue` y nunca sobrescriba secretos con cadenas vacías. Antes de desplegar cambios de `content_generation`, confirmar que `LlmModelId` coincida exactamente con un modelo vigente del proveedor y que `Timeout >= 60` sea superior al presupuesto de timeout interno + reintentos del cliente LLM.)*
4. **Verificación inmediata del backend desplegado:**
   - Confirmar `StackStatus == UPDATE_COMPLETE`, `DB_POOL_MAX_SIZE >= 2` y parámetros vigentes (`LlmProvider`, `LlmModelId`, `Timeout`) en CloudFormation (sin imprimir valores `NoEcho`):
     ```bash
     AWS_PROFILE=platmicro-deployer aws cloudformation describe-stacks \
       --stack-name nexo-mvp-ml-api --region us-east-2 \
       --query 'Stacks[0].{Status:StackStatus,Outputs:Outputs,Parameters:Parameters[?ParameterKey!=`GeminiApiKey` && ParameterKey!=`OpenaiApiKey`]}'
     ```
   - Probar salud (considerar arranque en frío de ~7–8s) y contrato OpenAPI publicado:
     ```bash
     curl -sS -w "\nHTTP:%{http_code} TIME:%{time_total}s\n" \
       https://54wsiki2ruyk2r5l3xvasykqo40oxokx.lambda-url.us-east-2.on.aws/api/v1/health
     curl -sS https://54wsiki2ruyk2r5l3xvasykqo40oxokx.lambda-url.us-east-2.on.aws/openapi.json \
       | python3 -c "import sys,json; d=json.load(sys.stdin); print('paths:', len(d.get('paths',{})), 'schemas:', len(d.get('components',{}).get('schemas',{})))"
     ```
   - Si el release modifica `content_generation` / proveedor LLM, verificar que `/api/v1/content-generation/jobs/from-text` esté publicado en `/openapi.json` y validar que la llamada al proveedor no falle silenciosamente (ej. prueba controlada con cuenta QA sintética o verificación de errores RFC 7807 sin secretos).

---

## Bloque E — Merge a `main` y Despliegue Frontend (Cloudflare Workers Builds)

1. **Merge tras confirmar Lambda saludable y checks del PR en verde:**
   ```bash
   gh pr merge <PR_NUM> --merge --delete-branch && git checkout main && git pull origin main
   ```
2. **Monitoreo de CI y Cloudflare Workers Builds:**
   - Monitorear los check-runs sobre el commit de merge en `main` (`gh api repos/TF4ir/PlataformaMicro/commits/<MAIN_SHA>/check-runs`):
     - Jobs de GitHub Actions (`Contracts & OpenAPI Drift Check`, `Frontend Quality & Security Verification`, `Backend Quality, Typing & Automated Tests`).
     - **Cloudflare Workers Builds (`Workers Builds: plataformamicro`)**: el merge a `main` dispara automáticamente el build remoto de OpenNext y publicación de `apps/web` (`wrangler.jsonc` en la raíz del monorepo). Este build remoto puede tardar **más de 8 minutos**; durante ese lapso el despliegue anterior sigue respondiendo sin caída.
3. **Nota sobre Wrangler CLI local:**
   - El entorno local puede no tener sesión activa en `wrangler` (`wrangler whoami` no autenticado). No ejecutar `wrangler deploy` manual salvo contingencia autorizada; confirmar el estado del build en el Dashboard de Cloudflare o mediante el check-run `Workers Builds: plataformamicro` en GitHub.

---

## Bloque F — Smoke Checks Seguros y Plantilla de Reporte Final

Ejecutar **sin datos reales de estudiantes**:

1. **Backend AWS Lambda:**
   - `GET /api/v1/health` -> `200 OK`
   - `GET /openapi.json` -> conteo esperado de `paths` y `schemas`, más presencia de endpoints nuevos del release.
   - Rechazo sin token (`401` obligatorio):
     ```bash
     for ep in \
       "/api/v1/students/me/dashboard" \
       "/api/v1/students/me/progress" \
       "/api/v1/teacher/dashboard" \
       "/api/v1/teacher/students" \
       "/api/v1/teacher/students/00000000-0000-0000-0000-000000000000" \
       "/api/v1/research/exports/interaction-logs" \
       "/api/v1/research/exports/retention-summary"; do
       code=$(curl -sS -o /dev/null -w "%{http_code}" "https://54wsiki2ruyk2r5l3xvasykqo40oxokx.lambda-url.us-east-2.on.aws${ep}")
       echo "GET $ep -> $code"
     done
     ```
2. **Frontend Cloudflare Workers (`https://plataformamicro.fabriziovalerio-c.workers.dev`):**
   - Usar siempre `curl -sI` con un `User-Agent` estándar (ej. `-A "Mozilla/5.0 PlataformaMicro-SmokeCheck/1.0"`). Evitar `urllib` en Python sin `User-Agent`, ya que el WAF de Cloudflare Workers devuelve `403` edge falso negativo:
   - `/` -> `307 /login`
   - `/login` -> `200`
   - `/system-status` -> `307 /login?redirect=%2Fsystem-status`
   - `/dashboard` -> `307 /login?redirect=%2Fdashboard`
   - `/teacher/dashboard` -> `307 /login?redirect=%2Fteacher%2Fdashboard`
3. **Validación autenticada (solo si hay credenciales QA sintéticas configuradas):**
   - Si existen `ENABLE_REAL_AUTH_TESTS=true`, `E2E_STUDENT_PASSWORD` y `E2E_TEACHER_PASSWORD` en un entorno seguro, ejecutar:
     ```bash
     node --test apps/web/src/tests/authenticated-server-integration.test.mjs
     ```
   - Si no están configuradas, documentar explícitamente el comando anterior como **validación manual pendiente** una vez que `Workers Builds` termine y usando únicamente cuentas QA sintéticas.
4. **Plantilla de reporte final obligatorio:**
   - **Tabla resumen por capa:**

     | Capa | Estado | Evidencia / Verificación |
     |---|---|---|
     | **Supabase** | `Verificado (solo lectura)` | Pre/post-flight `SELECT`, `0` duplicados, triggers `append-only` activos |
     | **GitHub PR & `main`** | `Merged (<sha>)` | PR `#<num>` + 3 jobs CI en `success` |
     | **AWS Lambda** | `Desplegado (<tag>)` | `UPDATE_COMPLETE` vía `platmicro-deployer`, `DB_POOL_MAX_SIZE >= 2`, `/health` `200`, `/openapi.json` OK |
     | **Cloudflare Workers** | `success` / `in_progress` | Check `Workers Builds: plataformamicro` / rutas HTTP verificadas |

   - **Lista de verificaciones ejecutadas** (con códigos HTTP, tiempos observados y pendientes manuales reales, sin extrapolar ni omitir nada).

## Cross-References
- `.agents/rules/architecture.md`
- `.agents/rules/database.md`
- `.agents/rules/research-integrity.md`
- `deploy/aws/README.md`
- `deploy/aws/template.yaml`
- `deploy/aws/build_and_push.sh`
- `scripts/release-cloudflare.mjs`
- `docs/engineering/context/R3_PILOT_READINESS.md`
