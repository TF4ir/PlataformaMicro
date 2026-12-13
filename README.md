# Nexo — Plataforma de Microaprendizaje Adaptativo

> Sistema web de microaprendizaje adaptativo para estudiantes de 5to año de secundaria (16–17 años). Modela la dinámica de retención y olvido mediante predicción probabilística por componentes de conocimiento (Knowledge Components — KC) para planificar repasos oportunos y optimizar la retención a largo plazo.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python: 3.11+](https://img.shields.io/badge/Python-3.11+-brightgreen.svg)](https://python.org)
[![Next.js: 14](https://img.shields.io/badge/Next.js-14-black.svg)](https://nextjs.org)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.110+-teal.svg)](https://fastapi.tiangolo.com)
[![Supabase: PostgreSQL 15+](https://img.shields.io/badge/Supabase-PostgreSQL%2015+-3ECF8E.svg)](https://supabase.com)

---

## 1. Arquitectura y Stack en Producción

La plataforma opera con una arquitectura desacoplada orientada a contratos OpenAPI y agnóstica a la asignatura:

- **Frontend (`apps/web/`)**: Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS, shadcn/ui, Zod, React Hook Form y Recharts, desplegado en **Cloudflare Workers** mediante `@opennextjs/cloudflare` (`wrangler.jsonc`). Incluye portales diferenciados para estudiante (microlecciones, cuestionarios, progreso y repasos adaptativos con lenguaje empático) y docente (cursos, microcontenidos con video seguro embebido, banco de preguntas con ingesta PDF/PPTX + LLM, actividades y analítica).
- **Backend Predictivo & Adaptativo (`services/ml-api/`)**: Microservicio FastAPI (Python 3.11+, Pydantic v2, `asyncpg`) desplegado en **AWS Lambda** (`services/ml-api/Dockerfile.lambda`, Amazon ECR + AWS SAM en `deploy/aws/`). Ejecuta inferencia probabilística *stateless* con filtro causal estricto, políticas de recomendación adaptativa (con *cooldown* anti-fatiga y respaldo basado en reglas) e ingesta curricular.
- **Persistencia, Identidad y Seguridad (`supabase/`)**: **Supabase** (PostgreSQL 15+, Supabase Auth con JWKS, Row Level Security al 100%) con almacén inmutable (*append-only*) de eventos de respuesta y exposición (`answer_events`, `content_exposure_events`) y linaje de predicciones y recomendaciones.
- **Espacio Científico (`ml/`)**: Pipeline de experimentación offline, evaluación temporal por estudiante (*Student Group-K-Fold*) y calibración probabilística. Modelo activo empaquetado en JSON sin `pickle`: **`Calibrated-DAS3H v2.0.0`** (`ml/artifacts/active_model/`), validado frente a baselines **`PFA`** y **`BKT`**.
- **Contratos Compartidos (`packages/contracts/`)**: Especificación OpenAPI 3.1 (`openapi/openapi.json`) y tipos sincronizados entre FastAPI y Next.js.

---

## 2. Estructura del Monorepo

```text
/
├── apps/
│   └── web/                # Frontend Next.js 14 App Router + adaptador Cloudflare Workers
├── services/
│   └── ml-api/             # Microservicio FastAPI (inferencia, adaptación, generación curricular)
├── ml/                     # Experimentación offline, evaluación y artefactos (Calibrated-DAS3H v2.0.0, PFA, BKT)
├── supabase/               # Migraciones SQL, RLS, seeds y configuración de persistencia
├── packages/
│   └── contracts/          # Contratos OpenAPI 3.1 y tipado compartido
├── deploy/
│   └── aws/                # Plantillas SAM (template.yaml, ecr.yaml) y scripts de despliegue Lambda
├── docs/                   # Arquitectura, SRS, investigación, releases vigentes y archivo histórico (docs/archive/)
├── scripts/                # Utilidades de build, sincronización OpenAPI y verificación de artefactos
├── AGENTS.md               # Constitución técnica y límites arquitectónicos/éticos
├── docker-compose.yml      # Entorno local (PostgreSQL 15 + ml-api)
└── wrangler.jsonc          # Configuración de despliegue en Cloudflare Workers
```

---

## 3. Requisitos Previos

- **Node.js**: v22 (`.node-version` / `.nvmrc`) con `npm`
- **Python**: 3.11+ (con `pip` o `poetry`)
- **Docker** y **Docker Compose V2** (para entorno local con PostgreSQL y `ml-api`)
- **AWS CLI / SAM CLI** y **Wrangler** (solo para flujos de despliegue en AWS Lambda y Cloudflare Workers)

---

## 4. Desarrollo Local

1. **Configurar variables de entorno e instalar dependencias JS:**
   ```bash
   cp .env.example .env
   npm ci
   ```
2. **Levantar servicios base locales (opcional con Docker):**
   ```bash
   docker compose up -d postgres ml-api
   ```
   - API FastAPI local: `http://localhost:8000/docs`
   - PostgreSQL local: `localhost:54322`
3. **Ejecutar el frontend Next.js en modo desarrollo:**
   ```bash
   npm run dev
   ```

---

## 5. Verificación y Pruebas Automatizadas

### Frontend y Contratos
```bash
npm run type-check
npm run lint
npm test
npm run openapi:check
```

### Backend (`services/ml-api`) y Módulo Científico (`ml`)
```bash
pytest services/ml-api/tests
PYTHONPATH=. pytest ml/tests
```

---

## 6. Gobernanza, Integridad Científica y Protección a Menores

- Las fronteras arquitectónicas y políticas permanentes están definidas en [`AGENTS.md`](AGENTS.md) y `.agents/rules/`.
- **Protección de menores (Ley N° 29733):** Prohibido registrar o exportar nombres reales, apellidos o correos en datasets o telemetría científica; se utilizan identificadores seudonimizados (`student_id_pseudo`).
- **Trazabilidad experimental:** Las evaluaciones inmediatas y diferidas a 7 días (`immediate_assessment`, `delayed_assessment`) están aisladas de la política de recomendación adaptativa, y toda recomendación persiste su auditoría algorítmica (`selection_method`, `recall_probability`, `threshold_used`).
