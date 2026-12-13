# Archivo Histórico y Registro de Auditoría (`docs/archive`)

Este directorio preserva en control de versiones los planes fundacionales, reportes de hitos intermedios, evaluaciones de infraestructura descartadas y cierres históricos de release, manteniendo la trazabilidad cronológica sin clutter en la raíz ni duplicidad en `docs/architecture/` o `services/ml-api/`.

> Para la documentación activa y el estado vigente post-R4, consulte [`docs/releases/`](../releases/), [`docs/engineering/context/`](../engineering/context/) y [`docs/architecture/`](../architecture/).

---

## 1. Fase 0 y Planificación Fundacional (`phase0/`)

| Documento | Descripción |
| :--- | :--- |
| [phase0-plan-prompt.md](phase0/phase0-plan-prompt.md) | Plan maestro de infraestructura documental y gobernanza para Fase 0. |
| [PROJECT.md](phase0/PROJECT.md) | Definición inicial del proyecto en Fase 0 (arquitectura y límites de andamiaje). |
| [content-feature-baseline.md](phase0/content-feature-baseline.md) | Auditoría de línea base y diseño de módulos de contenido, quizzes y notificaciones (2026-11-02). |
| [plan_desarrollo_recursos_microcontenido_quizzes_notificaciones.md](phase0/plan_desarrollo_recursos_microcontenido_quizzes_notificaciones.md) | Plan v1.0 de desarrollo para recursos educativos, cuestionarios asistidos por IA y repasos adaptativos. |
| [MVP_PLAN.md](phase0/MVP_PLAN.md) | Plan inicial de MVP demostrable (2026-11-05). |

---

## 2. Hitos de Desarrollo M2–M5 (`milestones-m2-m5/`)

| Documento | Hito | Descripción |
| :--- | :---: | :--- |
| [m24_llm_comparative_evaluation_report.md](milestones-m2-m5/m24_llm_comparative_evaluation_report.md) ([metrics](milestones-m2-m5/m24_llm_comparative_metrics.json)) | M2.4 | Evaluación comparativa de proveedores LLM para generación curricular. |
| [m241_benchmark_report.md](milestones-m2-m5/m241_benchmark_report.md) ([metrics](milestones-m2-m5/m241_benchmark_metrics.json)) | M2.4.1 | Benchmark de rendimiento y calidad de generación de reactivos. |
| [m5_0_data_readiness_report.md](milestones-m2-m5/m5_0_data_readiness_report.md) | M5.0 | Preparación y auditoría de disponibilidad de datos para modelado temporal. |
| [m5_1_temporal_retention_report.md](milestones-m2-m5/m5_1_temporal_retention_report.md) | M5.1 | Modelado temporal de retención y olvido (DAS3H y baselines). |
| [m5_2_synthetic_benchmark_report.md](milestones-m2-m5/m5_2_synthetic_benchmark_report.md) | M5.2 | Benchmark sintético comparativo de modelos predictivos. |
| [m5_3_inference_adaptation_report.md](milestones-m2-m5/m5_3_inference_adaptation_report.md) | M5.3 | Motor de inferencia online y política de adaptación pedagógica. |
| [m5_4_frontend_integration_ux_report.md](milestones-m2-m5/m5_4_frontend_integration_ux_report.md) | M5.4 | Integración frontend y experiencia de usuario de repasos adaptativos. |

---

## 3. Evaluaciones Descartadas y Cierres Históricos R1–R3 (`releases/`)

| Documento | Etapa | Descripción |
| :--- | :---: | :--- |
| [CLOUD_RUN_DEPLOYMENT_READINESS.md](releases/CLOUD_RUN_DEPLOYMENT_READINESS.md) | Infra | Evaluación de despliegue en Google Cloud Run (**arquitectura descartada** en favor de AWS Lambda). |
| [AWS-LAMBDA-02.2-DEPLOYMENT-READINESS.md](releases/AWS-LAMBDA-02.2-DEPLOYMENT-READINESS.md) | MVP | Auditoría de preparación para despliegue inicial en AWS Lambda (`us-east-2`, 2026-11-12). |
| [R1.1_IMPLEMENTATION_REPORT.md](releases/R1.1_IMPLEMENTATION_REPORT.md) | R1.1 | Informe de implementación de Release Readiness R1.1 (2026-11-20). |
| [R2_IMPLEMENTATION_REPORT.md](releases/R2_IMPLEMENTATION_REPORT.md) | R2 | Cierre R1.2 e implementación del ciclo de aprendizaje e integridad R2.0–R2.4 (2026-11-20). |
| [R3_VERIFICATION_REGISTER.md](releases/R3_VERIFICATION_REGISTER.md) | R3.0 | Registro de verificaciones físicas del esquema y contratos R3. |
| [R3_AGENT_CONTEXT.md](releases/R3_AGENT_CONTEXT.md) | R3.0–R3.5 | Contexto persistente de ejecución para agentes durante el hito R3. |
| [R3_FINAL_REPORT.md](releases/R3_FINAL_REPORT.md) | R3 | Informe final de cierre técnico del Hito R3 (2026-11-28). |
