# `ml/evaluation/` — Protocolo de Evaluación Offline Libre de Leakage

Este módulo implementa la auditoría y el benchmark comparativo reproducible de modelos de retención temporal para **PlataformaMicro** (`ml/`), alineado al protocolo de validación de la tesis y a las reglas de integridad científica (`ml/AGENTS.md`).

## Garantías Metodológicas y Control de Fugas

1. **Partición disjunta por estudiante (`split_students_disjoint`):** Los estudiantes se dividen en cohortes independientes de entrenamiento (`60%`), calibración (`15%`, reservada para *Platt scaling*) y evaluación (`25%`). Nunca se realiza partición aleatoria intra-estudiante.
2. **Evaluación *walk-forward* estrictamente cronológica:** Dentro de cada estudiante de prueba, los eventos se ordenan por `(timestamp, question_id, kc_id)` y solo la historia estrictamente previa (`event.timestamp < target_time`) es visible.
3. **Enmascaramiento por lote para empates simultáneos ($\Delta t = 0$) y multi-KC:** Todos los eventos que comparten timestamp idéntico se predicen contra la historia previa al lote antes de incorporar sus resultados al historial.
4. **Estratificación obligatoria:**
   - **Por horizonte:** `next_response` ($\Delta t < 12\text{h}$), `next_session` ($12\text{h} \le \Delta t < 7\text{d}$) y `delayed_retention` ($\Delta t \ge 7\text{d}$).
   - **Por régimen *cold-start*:** interacciones `1–5`, `6–20` y `>20` por par `(estudiante, KC)`.
5. **Honestidad de origen de datos:**
   - Cuando no se proporciona un dataset público externo, el CLI ejecuta un **synthetic probe longitudinal controlado** (`data_origin = "synthetic_probe"`), diseñado exclusivamente para verificar propiedades estructurales, calibración y latencia (jamás debe reportarse como evidencia empírica con estudiantes reales).
   - Cuando se dispone de un dataset público con timestamps reales (CSV o Parquet con columnas `student_id, question_id, kc_id, correct, timestamp`), el cargador aplica seudonimización determinista (`pseudo-<sha256>`) y ejecuta exactamente el mismo protocolo.

## Reproducción por CLI

Desde la raíz del repositorio usando el entorno virtual de `services/ml-api/.venv`:

```bash
# 1. Ejecutar benchmark reproducible con el synthetic probe longitudinal (3 semillas)
PYTHONPATH=. services/ml-api/.venv/bin/python -m ml.evaluation.run_benchmark \
  --seeds 42 101 2026 \
  --n-students 60 \
  --n-kcs 8 \
  --output-dir ml/evaluation/results

# 2. Ejecutar contra un dataset público externo (CSV o Parquet con timestamps reales)
PYTHONPATH=. services/ml-api/.venv/bin/python -m ml.evaluation.run_benchmark \
  --dataset-path ml/datasets/public_kt.csv \
  --seeds 42 101 2026 \
  --max-students 500 \
  --output-dir ml/evaluation/results_public
```

Salidas generadas:
- `benchmark_summary.json`: métricas crudas por semilla y agregadas (`mean ± std`), tamaño de parámetros (`bytes`) y tiempos de entrenamiento/inferencia (`ms`).
- `benchmark_summary.md`: tablas comparativas por horizonte, régimen *cold-start* y eficiencia.
