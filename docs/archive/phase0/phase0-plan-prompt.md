# Plan de Ejecución y Estructuración para Agentes IA (Antigravity)
## Plataforma de Microaprendizaje Adaptativo — Fase 0: Infraestructura Documental y Gobernanza

**Rol:** Arquitecto de Software Senior & Diseñador de Sistemas Adaptativos  
**Destinatarios:** Agentes de IA en Antigravity / Desarrollador Líder  
**Objetivo:** Crear y poblar de manera determinista la infraestructura documental, contratos formales, directrices de gobernanza de agentes, esquemas de persistencia y análisis de riesgos antes de la codificación de funcionalidades.

---

## 1. Estructura Integral del Repositorio a Materializar

El agente orquestador o script de inicialización creará la siguiente estructura física de directorios y archivos:

```text
adaptive-microlearning-platform/
├── .agents/
│   ├── rules/
│   │   ├── architecture.md
│   │   ├── frontend.md
│   │   ├── backend.md
│   │   ├── database.md
│   │   ├── machine-learning.md
│   │   └── research-integrity.md
│   ├── skills/
│   │   ├── architecture-design/SKILL.md
│   │   ├── frontend-development/SKILL.md
│   │   ├── supabase-database/SKILL.md
│   │   ├── fastapi-development/SKILL.md
│   │   ├── predictive-modeling/SKILL.md
│   │   ├── adaptive-learning/SKILL.md
│   │   ├── ux-usability/SKILL.md
│   │   └── testing-security/SKILL.md
│   └── workflows/
│       ├── plan-feature.md
│       ├── implement-feature.md
│       ├── review-code.md
│       ├── database-migration.md
│       ├── integrate-model.md
│       └── release-mvp.md
├── apps/
│   └── web/
│       ├── AGENTS.md
│       ├── package.json
│       ├── tsconfig.json
│       ├── tailwind.config.ts
│       ├── src/
│       │   ├── app/
│       │   │   ├── (auth)/
│       │   │   ├── (student)/
│       │   │   ├── (teacher)/
│       │   │   └── api/
│       │   ├── components/
│       │   │   ├── ui/
│       │   │   └── common/
│       │   ├── features/
│       │   │   ├── courses/
│       │   │   ├── learning/
│       │   │   ├── microcontents/
│       │   │   ├── quizzes/
│       │   │   ├── recommendations/
│       │   │   └── analytics/
│       │   ├── lib/
│       │   │   ├── supabase/
│       │   │   └── api-client/
│       │   ├── hooks/
│       │   └── types/
│       └── public/
├── docs/
│   ├── SRS.md
│   ├── architecture/
│   │   ├── overview.md
│   │   ├── database-schema.md
│   │   ├── api-contracts.md
│   │   ├── model-contract.md
│   │   ├── security.md
│   │   └── adr/
│   │       ├── 0001-stack-selection.md
│   │       ├── 0002-service-separation-and-inference-hosting.md
│   │       └── 0003-probabilistic-adaptation-boundary.md
│   ├── research/
│   │   ├── model-selection.md
│   │   ├── evaluation-protocol.md
│   │   └── data-dictionary.md
│   └── ux/
│       ├── personas.md
│       ├── user-flows.md
│       └── usability-testing.md
├── ml/
│   ├── AGENTS.md
│   ├── configs/
│   ├── datasets/
│   │   └── README.md
│   ├── notebooks/
│   ├── src/
│   │   ├── preprocessing/
│   │   ├── features/
│   │   ├── baselines/
│   │   ├── das3h/
│   │   ├── evaluation/
│   │   └── training/
│   ├── tests/
│   └── artifacts/
│       └── README.md
├── packages/
│   └── contracts/
│       ├── openapi/
│       │   └── openapi.json
│       └── typescript/
│           └── package.json
├── services/
│   └── ml-api/
│       ├── AGENTS.md
│       ├── Dockerfile
│       ├── pyproject.toml
│       ├── README.md
│       ├── app/
│       │   ├── __init__.py
│       │   ├── main.py
│       │   ├── core/
│       │   ├── api/v1/
│       │   ├── schemas/
│       │   ├── services/
│       │   ├── repositories/
│       │   ├── prediction/
│       │   └── adaptation/
│       └── tests/
├── supabase/
│   ├── AGENTS.md
│   ├── config.toml
│   ├── migrations/
│   ├── seed.sql
│   └── tests/
├── .env.example
├── .gitignore
├── AGENTS.md
├── CONTRIBUTING.md
├── docker-compose.yml
└── README.md
```

---

## 2. Contenido Completo de Gobernanza y Configuración de Agentes

### 2.1 Archivo Raíz: `AGENTS.md`
Este archivo es la constitución técnica del repositorio. Todo agente que inicie sesión en Antigravity debe cargar este contexto obligatoriamente:

```markdown
# AGENTS.md — Plataforma de Microaprendizaje Adaptativo (5to Secundaria)

## 1. Identidad y Misión del Proyecto
Desarrollo de un sistema web de microaprendizaje adaptativo enfocado en estudiantes de 5to año de secundaria (16-17 años).
El objetivo es modelar la dinámica de retención y olvido mediante predicción probabilística por componentes de conocimiento (Knowledge Components - KC) para planificar repasos oportunos y optimizar la retención a largo plazo.
- Materia piloto inicial: Ciencias.
- Restricción de diseño: La arquitectura debe ser completamente agnóstica a la asignatura; no debe existir acoplamiento semántico ni hardcoding del curso Ciencias.

## 2. Pila Tecnológica Homologada
- **Frontend:** Next.js (App Router), React, TypeScript, Tailwind CSS, shadcn/ui, Zod, React Hook Form, Recharts.
- **Backend de Persistencia e Identidad:** Supabase (PostgreSQL 15+, Supabase Auth, Row Level Security, Supabase Storage).
- **Backend Predictivo & Adaptativo:** Python 3.11+, FastAPI, Pydantic v2, SQLAlchemy/asyncpg, NumPy, pandas, scikit-learn.
- **Modelo Predictivo Temporal:** DAS3H (candidato preferente) sujeto a validación experimental rigurosa frente a baselines (PFA/Logística, BKT modificado).
- **Entorno e Infraestructura:** Docker (linux/amd64), blitz.cloud (alojamiento del contenedor FastAPI), Vercel (frontend), GitHub (control de versiones).

## 3. Delimitación Estricta de Fronteras Arquitectónicas
1. **Frontend Desacoplado:** El frontend jamás ejecuta algoritmos predictivos, jamás accede a archivos `.pkl` o artefactos ML, y no toma decisiones de recomendación pedagógica. Consume la API de FastAPI o interactúa con Supabase mediante Server Actions/Client tipados.
2. **Servicio Python Especializado:** FastAPI es un motor de inferencia, construcción de secuencias temporales y política adaptativa. Supabase es la ÚNICA fuente de verdad. FastAPI no es dueño de la base de datos ni corre migraciones DDL.
3. **Persistencia Centralizada y Segura:** Todas las mutaciones de datos educativos pasan por validaciones de integridad o funciones en Supabase con RLS estricto. La service-role key JAMÁS se expone al cliente web.
4. **Separación Investigación vs Producción:** El código de experimentación y entrenamiento masivo reside en `ml/`. El servicio de servicio web en producción reside en `services/ml-api/`. La producción solo consume artefactos congelados con metadatos y versiones explícitas.

## 4. Integridad de Datos e Investigación Educativa
1. **Inmutabilidad de Eventos:** Los registros en `answer_events` son de solo inserción (Append-Only). Queda terminantemente prohibido sobrescribir o alterar marcas de tiempo (`event_timestamp`), resultados observados (`is_correct`) o parámetros de contexto.
2. **Prevención de Data Leakage:** Jamás se deben incorporar eventos futuros o contemporáneos al horizonte temporal $h$ dentro del vector de características de entrada.
3. **Diferenciación Conceptual:** Una probabilidad de recuperación estimada $P(R=1)$ NO es certeza de olvido. Las evaluaciones de investigación (inmediatas y diferidas a 7 días) deben distinguirse de las prácticas formativas adaptativas y NO pueden ser alteradas por la política de recomendación.
4. **Protección a Menores:** Prohibido registrar nombres reales, correos identificables o datos personales de estudiantes de secundaria en datasets de entrenamiento y fixtures locales. Utilizar identificadores seudónimos (`student_id_pseudo`).

## 5. Reglas de Interacción de Agentes
1. No inventar umbrales predictivos ni resultados de AUC/Brier score. Todo umbral de corte debe ser parametrizable vía configuración.
2. Respetar contratos de tipos (TypeScript y OpenAPI Pydantic). Si un cambio en backend afecta la API, actualizar `packages/contracts/openapi/openapi.json` antes de tocar el frontend.
3. El agente nunca debe dar por completada una tarea sin pruebas automatizadas y compilación exitosa.
```

---

### 2.2 Reglas Específicas de Desarrollo (`.agents/rules/`)

El agente generará los siguientes 6 archivos con la sintaxis de frontmatter trigger:

#### `.agents/rules/architecture.md`
```markdown
---
trigger: always_on
description: Reglas de límites arquitectónicos, modularidad y flujo de datos.
---
# Reglas de Arquitectura

1. **Separación de Responsabilidades:**
   - Presentación y experiencia de usuario: `apps/web/`.
   - Persistencia, autenticación y autorización declarativa: `supabase/`.
   - Modelado temporal, inferencia y lógica de adaptación: `services/ml-api/`.
   - Experimentación y evaluación científica: `ml/`.
2. **Cero Duplicación de Lógica:** Las reglas de negocio adaptativas no se replican en el cliente web; se exponen mediante endpoints versionados `/api/v1/recommendations/*`.
3. **Contratos Tipados:** La comunicación cliente-servidor se basa en contratos OpenAPI. Ningún payload JSON libre sin esquema Pydantic / Zod está permitido.
4. **Resiliencia de Despliegue:** FastAPI debe operar bajo la restricción de arranque en frío (cold start de 15 min en blitz.cloud free). El frontend debe implementar estados de carga no bloqueantes y fallback de políticas basadas en reglas locales o backend en caso de fallo o timeout.
```

#### `.agents/rules/frontend.md`
```markdown
---
trigger: always_on
description: Reglas para Next.js, React, Tailwind CSS y shadcn/ui.
---
# Reglas de Frontend

1. **Next.js App Router:** Emplear Server Components por defecto. Utilizar `'use client'` únicamente cuando se requiera reactividad de UI, hooks locales o interacción de eventos.
2. **Formularios y Validación:** Todos los formularios deben gestionarse mediante `react-hook-form` acoplado con esquemas `zod`.
3. **Estilizado Consistente:** Uso mandatorio de utilidades de Tailwind CSS y primitivas de `shadcn/ui`. Prohibido el uso de estilos en línea o CSS Modules sin justificación.
4. **Lenguaje Pedagógico Empático:** La UI orientada al estudiante jamás presentará términos negativos como "Estás a punto de fallar" o "Alto riesgo de olvido". Mostrar "Refuerzo sugerido", "Concepto por consolidar" o "Momento ideal para repasar".
5. **Seguridad en Navegador:** Únicamente utilizar `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Prohibido referenciar variables con privilegios administrativos (`SUPABASE_SERVICE_ROLE_KEY`).
```

#### `.agents/rules/backend.md`
```markdown
---
trigger: always_on
description: Reglas de desarrollo para el backend FastAPI y servicios Python.
---
# Reglas de Backend (FastAPI)

1. **Estructura Hexagonal / Modular:**
   - `core/`: Configuraciones, seguridad, middleware.
   - `api/v1/`: Rutas y serialización de controladores HTTP.
   - `schemas/`: Modelos Pydantic v2 de entrada y salida con validación estricta.
   - `services/`: Orquestación de casos de uso (Learning, Prediction, Adaptation).
   - `prediction/`: Cargadores de artefactos de inferencia y cálculo de características.
   - `adaptation/`: Motores de políticas de decisión pedagógica.
2. **Manejo de Errores y Estados de Fallback:** Todo endpoint predictivo debe contemplar la respuesta `insufficient_history` y delegar a la política de reglas de respaldo (`rule_based_fallback`).
3. **Idempotencia:** Toda operación de registro de respuestas (`/learning/attempts/{id}/answers`) debe requerir y validar un encabezado o clave de idempotencia (`idempotency_key`).
4. **Tipado Estricto:** Código 100% tipado con comprobaciones MyPy y validación Pydantic.
```

#### `.agents/rules/database.md`
```markdown
---
trigger: always_on
description: Reglas para PostgreSQL, Supabase, RLS y diseño relacional.
---
# Reglas de Base de Datos

1. **Claves Primarias y Tiempos:** Toda tabla debe contar con un UUID como clave primaria (`id uuid DEFAULT gen_random_uuid() PRIMARY KEY`) y campos `created_at timestamptz DEFAULT now() NOT NULL`.
2. **Row Level Security (RLS) Obligatorio:** Ninguna tabla se crea sin habilitar `ALTER TABLE x ENABLE ROW LEVEL SECURITY;`.
3. **Privilegio Mínimo:**
   - Los estudiantes solo pueden leer y crear registros vinculados a su propio `auth.uid()`.
   - Los docentes solo pueden visualizar las secciones y alumnos a los que están formalmente asignados en `enrollments` / `sections`.
4. **Integridad Referencial:** Todas las claves foráneas deben tener restricciones explícitas (`ON DELETE RESTRICT` o `CASCADE` según la criticidad del registro histórico).
5. **Inmutabilidad de `answer_events`:** Denegar explícitamente operaciones `UPDATE` y `DELETE` para el rol anónimo y autenticado sobre la tabla `answer_events`.
```

#### `.agents/rules/machine-learning.md`
```markdown
---
trigger: always_on
description: Reglas para la experimentación, modelado y artefactos predictivos.
---
# Reglas de Machine Learning

1. **Modelo DAS3H y Baselines:** Ningún modelo neuronal complejo se adoptará sin haber batido a una regresión logística temporal (PFA extendido) y un BKT modificado en métricas AUC-ROC y Brier Score.
2. **Calibración Probabilística:** No basta optimizar la capacidad de discriminación (AUC-ROC); la probabilidad de retención $P(R=1)$ debe estar rigurosamente calibrada (analizada vía Expected Calibration Error - ECE y curvas de calibración).
3. **Versionamiento de Artefactos:** Todo artefacto empaquetado debe incluir un `metadata.json` con:
   - Versión del modelo (SemVer).
   - Timestamp de entrenamiento.
   - Hiperparámetros.
   - Commit de Git de origen.
   - Versión exacta de `scikit-learn`, `numpy` y `pandas`.
4. **Aislamiento:** Los scripts de entrenamiento masivo jamás se ejecutan dentro del proceso web de FastAPI en producción.
```

#### `.agents/rules/research-integrity.md`
```markdown
---
trigger: always_on
description: Salvaguarda del rigor científico, validez interna y ética de datos.
---
# Reglas de Integridad Científica y Ética

1. **No Falsificación de Datos:** Queda estrictamente prohibido simular o hardcodear métricas de desempeño del modelo en documentos científicos o de evaluación.
2. **Trazabilidad de la Evaluación Diferida:** Las pruebas a 7 días son el instrumento de comprobación cuasiexperimental de la hipótesis de tesis. La política adaptativa tiene terminantemente prohibido alterar el calendario o los reactivos de dichas pruebas diferidas.
3. **Aislamiento de Identidad de Menores:** Los exports analíticos para la tesis solo contendrán UUIDs generados o códigos alfanuméricos seudonimizados. Prohibido exportar nombres, apellidos o correos.
4. **Registro de Decisiones (Audit Trail):** Toda recomendación adaptativa debe persistir el motivo algorítmico (`selection_method`, `recall_probability`, `threshold_used`), permitiendo reproducir exactamente por qué un estudiante recibió un contenido determinado.
```

---

### 2.3 Las Ocho Skills Iniciales de Antigravity (`.agents/skills/`)

Cada carpeta de skill contendrá un archivo `SKILL.md` que detalla capacidades, dependencias, restricciones y criterios de aceptación (Definition of Done).

1. `.agents/skills/architecture-design/SKILL.md`:
   - *Rol:* Garantizar coherencia del monorepo, contratos de interfaces y ADRs.
   - *Input:* Requerimientos del SRS y cambios estructurales.
   - *Output:* Actualización de diagramas C4, contratos y revisión de acoplamiento.
2. `.agents/skills/frontend-development/SKILL.md`:
   - *Rol:* Construcción de UI/UX en Next.js, shadcn/ui y componentes accesibles.
   - *Restricción:* Cero invocaciones a librerías de ML; consumo exclusivo de API tipada.
3. `.agents/skills/supabase-database/SKILL.md`:
   - *Rol:* Creación de migraciones SQL idempotentes, funciones PL/pgSQL, políticas RLS e índices de alto rendimiento para series temporales.
4. `.agents/skills/fastapi-development/SKILL.md`:
   - *Rol:* Endpoints asíncronos en FastAPI, inyección de dependencias, validación Pydantic v2 y autenticación JWT de Supabase.
5. `.agents/skills/predictive-modeling/SKILL.md`:
   - *Rol:* Preprocesamiento de secuencias temporales en `ml/`, entrenamiento de DAS3H y baselines, cálculo de métricas de discriminación y calibración.
6. `.agents/skills/adaptive-learning/SKILL.md`:
   - *Rol:* Implementación de políticas de decisión pedagógica, límites de frecuencia (antispam de conceptos), reglas de amortiguamiento y fallback determinista.
7. `.agents/skills/ux-usability/SKILL.md`:
   - *Rol:* Diseño de flujos centrados en estudiantes de 16-17 años, microaprendizaje de baja carga cognitiva y paneles docentes pedagógicamente accionables.
8. `.agents/skills/testing-security/SKILL.md`:
   - *Rol:* Auditoría de RLS, pentesting local de JWTs, suites de pruebas pytest/Playwright y verificación de fugas de memoria o fuga de datos en ML.

---

## 3. Especificación de los Documentos Arquitectónicos Centrales

Los agentes generarán los siguientes documentos en `docs/architecture/`:

### 3.1 `docs/architecture/overview.md`
- **Topología del Sistema:** Modelo distribuido desacoplado.
- **Flujo de Ejecución Adaptativo (End-to-End):**
  1. El estudiante envía un intento a través de `apps/web/`.
  2. `apps/web/` procesa la interacción llamando a Supabase / FastAPI.
  3. `services/ml-api/` valida la respuesta, calcula el tiempo inter-práctica y persiste el registro en `answer_events`.
  4. El motor `prediction/` reconstruye la historia temporal del estudiante para el KC impactado.
  5. El modelo DAS3H infiere el vector de probabilidades $P(R=1 \mid h)$ para los horizontes $h \in \{24, 72, 168\}$ horas.
  6. La `Adaptation Policy` evalúa si el riesgo supera el umbral configurado ($\tau$).
  7. Si requiere refuerzo, se programa una `recommendations` asociada a un microcontenido y cuestionario formativo.
  8. Si no hay suficiente historia o el servicio entra en timeout, se dispara la regla de contingencia basada en rendimiento reciente.

### 3.2 `docs/architecture/database-schema.md`
Contiene el DDL completo y documentado para Supabase PostgreSQL:

```sql
-- Extensiones requeridas
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Perfiles y Roles
CREATE TYPE user_role AS ENUM ('student', 'teacher', 'researcher');

CREATE TABLE profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL,
    role user_role NOT NULL DEFAULT 'student',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Estructura Pedagógica Agnóstica
CREATE TABLE courses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id UUID NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
    teacher_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
    name TEXT NOT NULL, -- ej. "5to A"
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE enrollments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    section_id UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    student_id_pseudo UUID NOT NULL DEFAULT gen_random_uuid(), -- Token para investigación
    enrolled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(section_id, student_id)
);

CREATE TABLE units (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    order_index INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE knowledge_components (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT,
    difficulty_prior NUMERIC(4,3) DEFAULT 0.500,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE microcontents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    knowledge_component_id UUID NOT NULL REFERENCES knowledge_components(id) ON DELETE RESTRICT,
    title TEXT NOT NULL,
    content_type TEXT NOT NULL CHECK (content_type IN ('text_summary', 'infographic_card', 'concept_map')),
    content_body JSONB NOT NULL,
    estimated_duration_seconds INTEGER NOT NULL DEFAULT 180,
    created_by UUID NOT NULL REFERENCES profiles(id),
    is_published BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Banco de Preguntas y Actividades
CREATE TYPE activity_type_enum AS ENUM ('diagnostic', 'practice', 'immediate_assessment', 'delayed_assessment');

CREATE TABLE questions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    knowledge_component_id UUID NOT NULL REFERENCES knowledge_components(id) ON DELETE RESTRICT,
    question_text TEXT NOT NULL,
    question_type TEXT NOT NULL DEFAULT 'multiple_choice',
    explanation TEXT NOT NULL,
    difficulty NUMERIC(4,3) DEFAULT 0.500,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_by UUID NOT NULL REFERENCES profiles(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE question_options (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    option_text TEXT NOT NULL,
    is_correct BOOLEAN NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE activities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    activity_type activity_type_enum NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE activity_questions (
    activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    order_index INTEGER NOT NULL,
    PRIMARY KEY (activity_id, question_id)
);

-- 4. Registro Inmutable de Interacciones
CREATE TABLE quiz_attempts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    enrollment_id UUID NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
    activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE RESTRICT,
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ,
    score NUMERIC(5,2)
);

CREATE TABLE answer_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    quiz_attempt_id UUID NOT NULL REFERENCES quiz_attempts(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
    question_id UUID NOT NULL REFERENCES questions(id) ON DELETE RESTRICT,
    knowledge_component_id UUID NOT NULL REFERENCES knowledge_components(id) ON DELETE RESTRICT,
    selected_option_id UUID NOT NULL REFERENCES question_options(id) ON DELETE RESTRICT,
    is_correct BOOLEAN NOT NULL,
    attempt_number INTEGER NOT NULL DEFAULT 1,
    response_time_seconds NUMERIC(6,2),
    idempotency_key TEXT UNIQUE NOT NULL,
    event_timestamp TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Registro de Modelos, Predicciones y Adaptación
CREATE TABLE model_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    model_name TEXT NOT NULL,
    version TEXT NOT NULL UNIQUE,
    artifact_uri TEXT NOT NULL,
    metrics JSONB NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE predictions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    knowledge_component_id UUID NOT NULL REFERENCES knowledge_components(id) ON DELETE RESTRICT,
    model_version_id UUID REFERENCES model_versions(id) ON DELETE SET NULL,
    prediction_horizon_hours INTEGER NOT NULL,
    predicted_recall_probability NUMERIC(4,3) NOT NULL,
    estimated_risk NUMERIC(4,3) NOT NULL,
    input_event_cutoff TIMESTAMPTZ NOT NULL,
    prediction_status TEXT NOT NULL CHECK (prediction_status IN ('valid', 'insufficient_history', 'degraded_fallback')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE recommendations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    prediction_id UUID REFERENCES predictions(id) ON DELETE SET NULL,
    student_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    knowledge_component_id UUID NOT NULL REFERENCES knowledge_components(id) ON DELETE RESTRICT,
    microcontent_id UUID NOT NULL REFERENCES microcontents(id) ON DELETE RESTRICT,
    selection_method TEXT NOT NULL CHECK (selection_method IN ('predictive_model', 'rule_based_fallback', 'teacher_assigned')),
    decision_reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'completed', 'dismissed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE review_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    recommendation_id UUID REFERENCES recommendations(id) ON DELETE SET NULL,
    activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    due_date TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'in_progress', 'completed', 'expired')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Índices estratégicos
CREATE INDEX idx_answer_events_student_kc ON answer_events(student_id, knowledge_component_id, event_timestamp ASC);
CREATE INDEX idx_predictions_student_kc ON predictions(student_id, knowledge_component_id, created_at DESC);
```

### 3.3 `docs/architecture/api-contracts.md`
Define las especificaciones de interfaz JSON / REST:

1. `POST /api/v1/learning/attempts/{attempt_id}/answers`
   - **Header:** `Authorization: Bearer <supabase_jwt>`, `X-Idempotency-Key: <uuid>`
   - **Request Body:**
     ```json
     {
       "question_id": "8f8b89d6-3e34-4b5c-a5b6-2c5e584f2101",
       "selected_option_id": "b1b6f0e4-54c7-43a9-9e22-83b5b6f79001",
       "response_time_seconds": 14.2
     }
     ```
   - **Response Body (201 Created):**
     ```json
     {
       "event_id": "b3e34199-4c59-4de9-b570-5bfa8dbd6012",
       "is_correct": true,
       "feedback": {
         "title": "¡Respuesta Correcta!",
         "explanation": "La mitocondria es el organelo encargado de la respiración celular y producción de ATP."
       },
       "next_question_index": 2,
       "attempt_completed": false
     }
     ```

2. `POST /api/v1/predictions/retention`
   - **Request Body:**
     ```json
     {
       "knowledge_component_id": "4d440d6c-67c2-47f2-a25e-38c3de776f82",
       "horizons_hours": [24, 72, 168]
     }
     ```
   - **Response Body (200 OK - Valida):**
     ```json
     {
       "prediction_status": "valid",
       "knowledge_component_id": "4d440d6c-67c2-47f2-a25e-38c3de776f82",
       "model": {
         "name": "DAS3H",
         "version": "1.0.0"
       },
       "predictions": [
         { "horizon_hours": 24, "recall_probability": 0.88, "estimated_risk": 0.12 },
         { "horizon_hours": 72, "recall_probability": 0.74, "estimated_risk": 0.26 },
         { "horizon_hours": 168, "recall_probability": 0.58, "estimated_risk": 0.42 }
       ]
     }
     ```
   - **Response Body (200 OK - Fallback por falta de datos):**
     ```json
     {
       "prediction_status": "insufficient_history",
       "reason": "OBSERVATIONS_BELOW_MINIMUM_THRESHOLD",
       "knowledge_component_id": "4d440d6c-67c2-47f2-a25e-38c3de776f82",
       "predictions": []
     }
     ```

3. `POST /api/v1/recommendations/generate`
   - Genera la decisión adaptativa basándose en umbrales configurables y el estado de predicción.

### 3.4 `docs/architecture/model-contract.md`
Establece la interfaz técnica obligatoria de los modelos predictivos en Python:

```python
from abc import ABC, abstractmethod
from typing import Dict, List, Any
from pydantic import BaseModel

class PredictionOutput(BaseModel):
    horizon_hours: int
    recall_probability: float
    estimated_risk: float

class ModelInferenceResult(BaseModel):
    status: str  # "valid" | "insufficient_history"
    predictions: List[PredictionOutput]
    metadata: Dict[str, Any]

class BaseRetentionModel(ABC):
    @abstractmethod
    def load_artifact(self, artifact_path: str) -> None:
        """Carga artefacto y valida versión de dependencias."""
        pass

    @abstractmethod
    def extract_features(self, history_events: List[Dict[str, Any]]) -> Any:
        """Construye ventanas temporales de interacciones previas."""
        pass

    @abstractmethod
    def predict_recall(
        self,
        features: Any,
        horizons_hours: List[int]
    ) -> ModelInferenceResult:
        """Ejecuta inferencia probabilística sobre el KC objetivo."""
        pass
```

### 3.5 `docs/architecture/security.md`
- Políticas de Row Level Security (RLS) detalladas.
- Flujo de Validación de Tokens JWT en FastAPI: Verificación criptográfica con la JWKS pública de Supabase, validación de audiencia (`aud = authenticated`) y tiempo de expiración.
- Procedimientos de Gobernanza Ética de Menores (Ley de Protección de Datos Personales N° 29733 - Perú).

---

## 4. Adaptación del SRS y Declaración de ADRs

### 4.1 SRS Adaptado (`docs/SRS.md`)
El documento original ha sido reestructurado como un SRS formal conforme a la norma IEEE 830 / ISO/IEC/IEEE 29148. Mantiene todos los requerimientos clave (RF-01 a RF-16) agregando trazabilidad de interfaces, criterios de aceptación precisos, especificación de eventos inmutables e instrumentación del diseño experimental cuasiexperimental a 7 días.

### 4.2 Documento de Decisiones de Arquitectura (`docs/architecture/adr/`)
Los agentes crearán los 3 primeros registros formales de decisiones:

- **ADR-0001: Selección del Stack Tecnológico (Next.js + Supabase + FastAPI + Docker).**
  - *Contexto:* Se requiere desarrollo ágil, tipado estricto, persistencia relacional con control de acceso y un ecosistema maduro de Data Science.
  - *Decisión:* Separar la UI/Web en Next.js (Vercel) y el motor analítico en FastAPI/Python (blitz.cloud con Docker), compartiendo Supabase como única fuente de persistencia.
  - *Consecuencias:* Evita duplicar lógica analítica en Node.js y mantiene una clara frontera de auditoría.
- **ADR-0002: Estrategia de Alojamiento y Mitigación de Arranque en Frío de blitz.cloud.**
  - *Contexto:* blitz.cloud en su plan gratuito suspende contenedores tras 15 minutos de inactividad, pudiendo generar latencias iniciales de 10 a 25 segundos.
  - *Decisión:* Diseñar el frontend con estados de carga progresivos ("Inicializando motor pedagógico...") y contar con una política de fallback en caso de timeout (> 5 segundos) para no degradar la experiencia en el aula.
- **ADR-0003: Aislamiento del Motor de Inferencia y la Política de Adaptación.**
  - *Contexto:* Un modelo predictivo únicamente calcula $P(R=1)$. La decisión educativa de qué y cuándo repasar es de naturaleza pedagógica.
  - *Decisión:* Implementar módulos separados: `PredictionEngine` (cálculo matemático) y `AdaptationPolicy` (toma de decisiones según umbrales y reglas antispam).

---

## 5. Matriz de Identificación de Problemas, Contradicciones y Decisiones Pendientes

Los agentes documentarán los siguientes puntos críticos en `docs/SRS.md` y `docs/research/evaluation-protocol.md`:

| # | Categoría | Hallazgo / Contradicción detectada | Impacto Técnico / Metodológico | Acción Inmediata Requerida |
|---|---|---|---|---|
| **1** | **Muestra vs. Complejidad ML** | El SRS menciona entrenar DAS3H con $N \approx 66$ estudiantes. DAS3H requiere cientos de interacciones distribuidas para estimar parámetros aditivos y pesos temporales sin sobreajuste severo. | Alto riesgo de sobreajuste o imposibilidad de convergencia del modelo. | Establecer una política de pre-entrenamiento con datasets educativos abiertos (ej. Duolingo/Assistments) o priorizar un baseline logístico parametrizado mientras se colectan datos locales. |
| **2** | **Contradicción Adaptación vs. Protocolo Experimental** | La política adaptativa busca presentar repasos según el riesgo estimado, pero el diseño experimental de la tesis requiere evaluar la retención diferida estrictamente a los 7 días de forma uniforme entre grupo control y experimental. | Si el sistema programa repasos adaptativos en los días 5 o 6 sobre los ítems de prueba, contamina la variable dependiente de la evaluación a 7 días. | Aislar formalmente el pool de preguntas de la evaluación diferida: ningún reactivo de la prueba a 7 días puede utilizarse como ejercicio de microrepaso adaptativo durante la semana de intervención. |
| **3** | **Cold Start de blitz.cloud vs. Sesión de Clase** | En el aula escolar, 30 alumnos ingresan al mismo tiempo después de días sin actividad. Si el contenedor blitz.cloud está dormido, todas las solicitudes colisionarán simultáneamente. | Tiempos de respuesta inaceptables y fallos de timeout en la primera actividad escolar. | Implementar un endpoint `POST /api/v1/health/warmup` o ejecutar un ping programado 10 minutos antes del inicio de la sesión de clases. |
| **4** | **Requisito Incompleto: Umbrales** | El SRS declara que se usará un "umbral configurable" para disparar repasos, pero no fija el rango de operación ni la estrategia de sensibilidad/especificidad. | Incertidumbre en la lógica de decisión de la Fase 4 y 5. | Dejar el umbral $\tau$ como variable de entorno/configuración en base de datos (`default = 0.65`) y definirlo empíricamente tras evaluar la curva ROC en la Fase 5. |
| **5** | **Privacidad y Marco Legal (Perú)** | El software será usado por estudiantes de 16-17 años (menores de edad). El SRS original no detallaba el procedimiento de consentimiento informado para colegios en el marco de la Ley N° 29733. | Riesgo de nulidad ética de la investigación o impedimento de uso del piloto. | Diseñar la base de datos disociando permanentemente `profiles.id` de `enrollments.student_id_pseudo` en las exportaciones analíticas. |

---

## 6. Prompt Maestro de Instrucción para los Agentes en Antigravity

El usuario deberá suministrar el siguiente bloque de directiva al agente para disparar la materialización:

```text
Actúa como Agente Orquestador Principal de Antigravity.
Ejecuta la Fase 0 (Preparación y Arquitectura) para la plataforma 'adaptive-microlearning-platform' siguiendo estrictamente las especificaciones del documento 'docs/orchestration/ai_agent_execution_plan.md'.

Tareas obligatorias de ejecución:
1. Genera la estructura de carpetas completa del monorepo mediante comandos de sistema de archivos.
2. Escribe el archivo AGENTS.md raíz con todas las directrices, límites arquitectónicos y restricciones éticas de menores.
3. Escribe los 6 archivos de reglas en .agents/rules/ (architecture, frontend, backend, database, machine-learning, research-integrity).
4. Escribe los 8 archivos SKILL.md en .agents/skills/ detallando responsabilidades y Definition of Done.
5. Crea los documentos de arquitectura en docs/architecture/:
   - overview.md
   - database-schema.md (con DDL PostgreSQL completo y RLS)
   - api-contracts.md (con contratos JSON de answers, predictions y recommendations)
   - model-contract.md (con las interfaces abstractas BaseRetentionModel en Python)
   - security.md (flujo JWT de Supabase, permisos por rol y disociación de identidad)
6. Adapta el SRS original a docs/SRS.md resolviendo las ambigüedades de los reactivos de prueba.
7. Registra los ADRs iniciales (ADR-0001, ADR-0002, ADR-0003) en docs/architecture/adr/.
8. Agrega el informe de problemas detectados y decisiones pendientes en docs/research/evaluation-protocol.md.

Restricciones no negociables:
- No implementes componentes visuales React ni endpoints de FastAPI de negocio todavía.
- No inventes resultados experimentales ni dejes fijos umbrales que requieren calibración.
- Asegúrate de que todos los tipos de datos y contratos coincidan entre OpenAPI y SQL.
```

---

## 7. Plan de Trabajo y Criterios de Transición para la Siguiente Fase

Una vez finalizada la ejecución de este plan por parte de los agentes, se aplicará el siguiente checklist de control:

1. **Revisión de Integridad de Contratos:** Comprobar que los campos de `answer_events` coincidan exactamente en el DDL de PostgreSQL, en los esquemas Pydantic y en la definición OpenAPI.
2. **Aprobación de Decisiones Críticas:**
   - Confirmar si se utilizará pre-entrenamiento externo para DAS3H o si se iniciará con una regresión logística temporal mientras se registran las interacciones del diagnóstico.
   - Ratificar con la institución educativa el procedimiento de consentimiento informado para menores de edad.
3. **Pase a Fase 1 (UX/UI y Prototipado):** Elaborar los user flows de estudiante y docente y estructurar los wireframes de navegación con shadcn/ui en `apps/web/`.