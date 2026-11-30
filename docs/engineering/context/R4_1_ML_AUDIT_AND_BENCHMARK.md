# R4_1_ML_AUDIT_AND_BENCHMARK.md — Auditoría Predictiva, Coherencia Conductual y Benchmark Offline (R4.1A)

- **Proyecto:** PlataformaMicro (`TF4ir/PlataformaMicro`)
- **Hito:** R4.1A (Diagnóstico del modelo actual, suite de coherencia conductual y protocolo libre de leakage)
- **Fecha:** 2026-11-29
- **Alcance:** Auditoría estricta de `ml/` y `services/ml-api/` sin modificar código de producción ni contratos (`services/ml-api/app/`, `apps/web/`, `supabase/migrations/`, `openapi.json`, `schema.ts` intactos).

---

## 1. Inventario Técnico del Modelo Actual en Producción y Desarrollo

### 1.1. ¿Qué está corriendo realmente hoy en producción?
Inspeccionando `ml/artifacts/`, `services/ml-api/app/prediction/model_registry.py`, `inference_service.py` y `deploy/aws/template.yaml`:

1. **En producción (`ENVIRONMENT = "production"`, `MODEL_ARTIFACTS_DIR = "/app/ml/artifacts"`):**
   - El directorio `ml/artifacts/` contiene únicamente `README.md` (`0` bytes de pesos serializados; **no existe** `ml/artifacts/active_model/metadata.json` ni ningún `.pkl`/`.joblib`).
   - `RetentionModelRegistry.get_active_model()` devuelve `(None, None, ModelAvailabilityStatus.INSUFFICIENT_EMPIRICAL_DATA)`.
   - En consecuencia, `RetentionInferenceService.get_student_retention_profile()` ejecuta **para el 100% de los KCs** la heurística estática de respaldo (`rule_based_fallback` `v1.0.0`):
     $$P_{\text{current}} = \operatorname{clip}\bigl(1.0 - \text{kc\_difficulty\_prior},\; 0.20,\; 0.80\bigr)$$
     con `horizons = []`, `predicted_forgetting_time_seconds = None` y `recommended_review_time = None`.
   - **Implicación crítica:** Hoy en producción el motor **ignora completamente** la historia de respuestas (`answer_events`), exposiciones (`content_exposure_events`) y el tiempo transcurrido ($\Delta t$), devolviendo la misma probabilidad estática tanto para 10/10 aciertos como para 0/10 aciertos.
2. **En desarrollo/pruebas (`ENVIRONMENT != "production"`, `allow_synthetic_in_dev = True`):**
   - Al no existir `active_model/metadata.json`, `RetentionModelRegistry` instancia `HalfLifeRegressionModel(version="1.0.0-dev")` (`ml/src/baselines/hlr_model.py`), **no** `ExtendedDAS3HModel`.
   - Su formulación es $P(R=1 \mid \Delta t) = 2^{-\Delta t / h}$, con $\log_2(h_{\text{seg}}) = \log_2(1.5 \times 86400) + 0.55 S + 0.10 F + 0.20 \log_2(1 + S + F) - \beta_k$, acotada en $[600\text{ s}, 365\text{ d}]$ y pesos fijados heurísticamente (no entrenados sobre ningún dataset).
3. **Si existiera `active_model/metadata.json` en disco (`model_registry.py:188`):**
   - `RetentionModelRegistry` instancia `ExtendedDAS3HModel(version=meta.model_version)` **sin deserializar pesos `.pkl`/`.joblib` de disco**; usa los pesos heurísticos por defecto:
     $$\operatorname{logit}\bigl(P(R=1 \mid \delta)\bigr) = \theta_s - \beta_k + \sum_{w=1}^{5}\bigl(\alpha_w S_w(\delta) + \beta_w F_w(\delta)\bigr) - \gamma \ln\left(1 + \frac{\Delta t_{\text{last}}(\delta)}{86400}\right)$$
     con ventanas $W_1=[0,1\text{h}), W_2=[1\text{h},1\text{d}), W_3=[1\text{d},7\text{d}), W_4=[7\text{d},30\text{d}), W_5=[30\text{d},\infty)$, $\alpha = [0.55, 0.38, 0.24, 0.14, 0.06]$, $\beta = [0.15, 0.10, 0.06, 0.03, 0.01]$ y $\gamma = 0.15$.

### 1.2. Interfaz Inferencia $\leftrightarrow$ Adaptación
- **`RetentionInferenceService` (`inference_service.py`):**
  - Toma `effective_tau = tau or settings.DEFAULT_TAU_THRESHOLD` (`0.650` por defecto en `config.py`).
  - Calcula `total_interactions = summary.total_exposures + summary.total_retrieval_attempts`.
  - Si `total_interactions < 3`, fuerza `COLD_START` (`rule_based_fallback`, `map_reason_code -> "COLD_START_INITIAL"`, `map_retention_band -> "exploring"`).
  - Para `confidence` en `student_knowledge_states`: $\operatorname{round}(\min(1.0, \max(0.1, \text{total\_interactions}/10.0)), 3)$.
  - Para `p_mastery`: persiste `round(clip(p_now, 0, 1), 3)` (donde `p_now` se evalúa a `delta_seconds = 0.0` respecto a `cutoff_time`).
  - Proyecta horizontes `horizons_hours = [24, 72, 168]` y calcula $t_{\text{crit}}$ donde $P \le \tau$; programa `recommended_review_time = cutoff_time + 0.85 \cdot t_{\text{crit}}$.
- **`AdaptationEngine` (`adaptation_engine.py`) y bandas empáticas:**
  - `map_retention_band`: `<3` o `None` $\to$ `exploring`; $\ge 0.85$ $\to$ `consolidated`; $\ge 0.70$ $\to$ `ideal_review`; $< 0.70$ $\to$ `suggested_reinforcement`. *(Nota: `DEFAULT_TAU_THRESHOLD` es `0.650`, ligeramente por debajo del corte `0.70` de `ideal_review`.)*
  - En estado `INSUFFICIENT_EMPIRICAL_DATA` (producción actual), `AdaptationEngine` marca `needs_review = True` incondicionalmente para todo KC (`selection_method = 'rule_based_fallback'`, `reason_code = 'SCHEDULED_CANONICAL'`) sujeto únicamente al cooldown de `24 h`.

### 1.3. Fugas, sesgos y defectos detectados en el código actual

| # | Hallazgo | Ubicación exacta | Impacto técnico / pedagógico |
|---|---|---|---|
| **D1** | **`p_now` en `HalfLifeRegressionModel` siempre es `0.999` (`0.99`)** | `inference_service.py:172-179`, `hlr_model.py:130-138` | `inference_service` invoca `predict_retention(..., delta_seconds=0.0, reference_time=cutoff_time)`, pero `HLR` usa `delta = max(0.0, delta_seconds)` ignorando `cutoff_time - last_interaction_at`. Resultado: $2^0 = 1.0 \to 0.99$ sin importar errores ni días sin repaso (ECE `0.3405`, Especificidad `0.2117` global y `0.0000` en `next_response`). |
| **D2** | **Inversión de signo tras error en `HLR` ($N=3 \to 4$)** | `hlr_model.py:41-42, 74-80` | Con `N < 5`, `fit()` fija `kc_difficulties[kc] = 0.0`, y como `theta_failure = +0.10` y `theta_volume = +0.20`, fallar una pregunta aumenta `h` y eleva `P(24h)` de `0.8944` a `0.9052`. |
| **D3** | **Pesos de fallo positivos y penalización al espaciado en `ExtendedDAS3HModel`** | `das3h/model.py:65-70, 204` | `beta_weights = [0.15, 0.10, ...]` son positivos y los pesos decrecen por ventana (`W1=0.55 > W4=0.14`). Con 3 aciertos masivos en 36 s vs. 3 sesiones espaciadas en 10 días, `ExtendedDAS3H` predice **mayor** retención a 24h al estudio masivo (`0.9862` vs. `0.9847`). |
| **D4** | **`model.fit()` muta singleton compartido por KC** | `inference_service.py:169`, `das3h/model.py:86-111` | `fit(summary.interaction_events)` se ejecuta dentro del bucle `for kc_id` mutando `self._cached_model.student_abilities[student_id]` con datos de un solo KC y compartiendo diccionario entre peticiones concurrentes. |
| **D5** | **Contradicción `<=` vs `<` en `cutoff` y mezcla de exposiciones en `cold_start`** | `history_builder.py:151,177,246`, `temporal_retention_extractor.py:66` | `UnifiedHistoryBuilder` consulta `event_timestamp <= reference_time`, pero los modelos filtran `< reference_time`. Además, `total_interactions` suma `exposures + retrievals`, permitiendo que 2 lecturas + 1 respuesta (`total=3`) salgan de `COLD_START` cuando el modelo solo ve 1 respuesta; `question_id` se sobrescribe con `rec.id` (`history_builder.py:252`). |
| **D6** | **Referencia de dificultad descartada** | `inference_service.py:166` | Se calcula `KCReferenceResolver.resolve_reference_difficulty_logit(...)` y se descarta su valor de retorno sin pasarlo al modelo. |

---

## 2. Resultados de la Suite de Coherencia Conductual (`test_r4_ml_behavioral_coherence.py`)

Comando: `services/ml-api/.venv/bin/pytest services/ml-api/tests/test_r4_ml_behavioral_coherence.py -v -s -rx`  
Resultado exacto: **19 passed, 3 xfailed in 0.79s** (`ruff`: `All checks passed!`).

| Propiedad | Modo `production` (hoy) | Modo `dev_hlr` (`HalfLifeRegression`) | Modo `das3h_artifact` (`ExtendedDAS3H`) |
|---|---|---|---|
| **Monotonicidad acierto vs. error** | **XFAIL** (`rule_based_fallback` ignora historial) | **XFAIL** ($N=3\to 4$ sube $P(24\text{h})$ tras error; $P(0)=0.99$) | **PASSED** (cuando refita `theta_s`/`beta_k` por KC) |
| **Decaimiento no creciente ($1\text{d}\ge 7\text{d}\ge 14\text{d}\ge 30\text{d}$)** | N/A (`horizons=[]`) | **PASSED** | **PASSED** |
| **Espaciado vs. práctica masiva** | N/A | **PASSED** (ciego: `0.4579 == 0.4579`) | **XFAIL** (`massed 0.9862 > spaced 0.9847` a 24h) |
| **Invarianza ante KCs no relacionados** | **PASSED** (`Δmax = 0.0`) | **PASSED** (`Δmax = 0.0`) | **PASSED** vía `InferenceService` (`Δmax = 0.0`); diagnóstico global confirma fuga `> 0.05` vía `theta_s` |
| **Empates $\Delta t=0$, RT extremos, 0/100% aciertos** | **PASSED** | **PASSED** | **PASSED** |
| **Estabilidad *cold-start* ($N < 3$)** | **PASSED** | **PASSED** | **PASSED** *(documentado borde 2 exp + 1 ans)* |

### Perfil Cuantitativo de Cómputo (Presupuesto AWS Lambda — Timeout Fase B `5000 ms`, RAM `1024 MB`)

| Longitud historial ($L$) | Latencia media (ms) | Latencia p95 (ms) | Pico memoria `tracemalloc` (MB) | Margen vs. `5000 ms` |
|---:|---:|---:|---:|---:|
| $L = 10$ | `2.952 ms` | `3.002 ms` | `0.0198 MB` | `> 1600x` |
| $L = 50$ | `4.542 ms` | `4.930 ms` | `0.0745 MB` | `> 1000x` |
| $L = 200$ | `17.005 ms` | `18.666 ms` | `0.2919 MB` | `> 265x` |

Tamaño en disco de artefactos activos en `ml/artifacts/`: **`0 bytes`** (inexistentes actualmente).

---

## 3. Benchmark Offline Libre de Leakage (`ml/evaluation/`)

> **Declaración metodológica (`ml/AGENTS.md` / `R3_PILOT_READINESS.md`):** No existe ningún dataset público descargado en `ml/datasets/`. Los resultados siguientes corresponden al **synthetic probe longitudinal controlado** (`data_origin = "synthetic_probe"`, 60 estudiantes × 8 KCs, media `5071.3` eventos por semilla, semillas `42, 101, 2026`), bajo split disjunto por estudiante (`60% train / 15% cal / 25% test`), *walk-forward* estrictamente cronológico y enmascaramiento por lote para empates $\Delta t = 0$. **No constituyen evidencia empírica sobre estudiantes reales.**

### 3.1. Resultados Globales (Walk-Forward, `N = 1260` por semilla, media ± DE)

| Modelo | Decay | ROC-AUC | MCC | Acc | F1 | Spec (TNR) | ECE | Brier | LogLoss |
|---|---:|---|---|---|---|---|---|---|---|
| `Prod-Fallback-Current` | No | `0.5999 ± 0.0467` | `0.1444 ± 0.0928` | `0.5690 ± 0.0418` | `0.5255 ± 0.0622` | `0.6723 ± 0.0664` | `0.0532 ± 0.0076` | `0.2423 ± 0.0078` | `0.6777 ± 0.0159` |
| `Dev-HLR-Current` | Sí | `0.6464 ± 0.0095` | `0.1644 ± 0.0286` | `0.5677 ± 0.0187` | `0.6825 ± 0.0142` | `0.2117 ± 0.0268` | `0.3405 ± 0.0182` | `0.3609 ± 0.0142` | `1.6379 ± 0.0561` |
| `ExtendedDAS3H-Current` | Sí | `0.6495 ± 0.0282` | `0.2284 ± 0.0529` | `0.6142 ± 0.0270` | `0.6607 ± 0.0212` | `0.4892 ± 0.0561` | `0.1790 ± 0.0163` | `0.2739 ± 0.0120` | `0.8514 ± 0.0237` |
| `Baseline-BKT-Static` | No | `0.6149 ± 0.0333` | `0.1366 ± 0.0378` | `0.5693 ± 0.0212` | `0.6253 ± 0.0232` | `0.4299 ± 0.0272` | `0.1543 ± 0.0111` | `0.2723 ± 0.0125` | `0.7698 ± 0.0299` |
| `Baseline-PFA-Static` | No | `0.6324 ± 0.0554` | `0.2022 ± 0.0795` | `0.6013 ± 0.0398` | `0.5693 ± 0.1010` | `0.6633 ± 0.0659` | `0.0421 ± 0.0185` | `0.2368 ± 0.0131` | `0.6670 ± 0.0291` |
| **`Calibrated-DAS3H`** | **Sí** | **`0.7019 ± 0.0265`** | `0.2905 ± 0.0418` | **`0.6405 ± 0.0243`** | **`0.6572 ± 0.0099`** | `0.6091 ± 0.1283` | **`0.0478 ± 0.0097`** | **`0.2213 ± 0.0086`** | **`0.6333 ± 0.0185`** |
| `Calibrated-Exp-HLR` | Sí | `0.6968 ± 0.0247` | `0.2825 ± 0.0375` | `0.6342 ± 0.0243` | `0.6556 ± 0.0147` | `0.5862 ± 0.1548` | `0.0556 ± 0.0071` | `0.2242 ± 0.0082` | `0.6400 ± 0.0175` |
| `PowerLaw-Calibrated` | Sí | `0.6987 ± 0.0287` | `0.2796 ± 0.0396` | `0.6350 ± 0.0219` | `0.6498 ± 0.0087` | `0.6089 ± 0.1262` | `0.0486 ± 0.0078` | `0.2220 ± 0.0092` | `0.6346 ± 0.0199` |
| `HiTSKT-InverseCurve` | Sí | `0.7001 ± 0.0222` | **`0.2915 ± 0.0313`** | **`0.6405 ± 0.0149`** | `0.6441 ± 0.0151` | **`0.6461 ± 0.1144`** | `0.0539 ± 0.0086` | `0.2226 ± 0.0069` | `0.6360 ± 0.0154` |

### 3.2. Desglose por Horizonte (`next_response`, `next_session`, `delayed_retention >= 7d`)

| Horizonte | Modelo destacado / actual | ROC-AUC | MCC | Spec (TNR) | ECE | Brier |
|---|---|---:|---:|---:|---:|---:|
| **Next-Response** ($\Delta t < 12\text{h}$, $N=491$) | `Prod-Fallback-Current` | `0.6279` | `0.1530` | `0.6875` | `0.1418` | `0.2410` |
| | `Dev-HLR-Current` | `0.5847` | `0.0000` | `0.0000` | `0.3552` | `0.3559` |
| | `ExtendedDAS3H-Current` | `0.6319` | `0.2098` | `0.4150` | `0.1829` | `0.2584` |
| | `Calibrated-DAS3H` | **`0.6691`** | `0.2053` | `0.3035` | `0.0636` | `0.2124` |
| | `HiTSKT-InverseCurve` | `0.6682` | **`0.2095`** | `0.3028` | **`0.0600`** | **`0.2117`** |
| **Next-Session** ($12\text{h} \le \Delta t < 7\text{d}$, $N=430$) | `Prod-Fallback-Current` | `0.5888` | `0.1272` | `0.6680` | `0.0730` | `0.2436` |
| | `ExtendedDAS3H-Current` | `0.6409` | `0.2104` | `0.4628` | `0.2132` | `0.2873` |
| | `Calibrated-DAS3H` | **`0.6492`** | `0.2022` | `0.6372` | `0.0811` | **`0.2347`** |
| | `PowerLaw-Calibrated` | `0.6428` | `0.1884` | `0.6322` | **`0.0710`** | `0.2358` |
| | `HiTSKT-InverseCurve` | `0.6452` | **`0.2101`** | **`0.7233`** | `0.0780` | `0.2369` |
| **Delayed Retention** ($\Delta t \ge 7\text{d}$, $N=264$) | `Prod-Fallback-Current` | `0.5855` | `0.1436` | `0.6575` | `0.1602` | `0.2445` |
| | `Dev-HLR-Current` | `0.5686` | `0.0647` | `0.5538` | `0.2892` | `0.3254` |
| | `ExtendedDAS3H-Current` | `0.6443` | **`0.2161`** | `0.5518` | `0.2645` | `0.2912` |
| | `Calibrated-DAS3H` | `0.6448` | `0.1842` | `0.9283` | **`0.0673`** | `0.2120` |
| | `PowerLaw-Calibrated` | **`0.6467`** | `0.1640` | `0.9196` | `0.0795` | **`0.2115`** |
| | `HiTSKT-InverseCurve` | `0.6325` | `0.0922` | **`0.9785`** | `0.0755` | `0.2151` |

### 3.3. Desglose por Régimen *Cold-Start* y Eficiencia

| Estrato | `Prod-Fallback` (AUC / ECE / Brier) | `ExtendedDAS3H-Current` (AUC / ECE / Brier) | `Calibrated-DAS3H` (AUC / ECE / Brier) | `HiTSKT-InverseCurve` (AUC / ECE / Brier) | `PowerLaw-Calibrated` (AUC / ECE / Brier) |
|---|---|---|---|---|---|
| **Cold-Start (`1–5`, $N=375$)** | `0.6036 / 0.0532 / 0.2391` | `0.6173 / 0.1905 / 0.2872` | **`0.6860`** / `0.0619` / `0.2256` | `0.6793` / **`0.0577`** / `0.2269` | `0.6837 / 0.0615 /` **`0.2255`** |
| **Medio (`6–20`, $N=803$)** | `0.5931 / 0.0612 / 0.2448` | `0.6618 / 0.1784 / 0.2680` | `0.7034` / **`0.0536`** / **`0.2209`** | **`0.7050`** / `0.0615 / 0.2216` | `0.7014 / 0.0582 / 0.2215` |
| **Maduro (`>20`, $N=82$)** | `0.6585 / 0.1152 / 0.2327` | `0.6961 / 0.2471 / 0.2719` | **`0.7501`** / `0.1064` / **`0.2078`** | `0.7414 / 0.0975 / 0.2135` | `0.7391` / **`0.0912`** / `0.2119` |

- **Eficiencia de inferencia y footprint:** Todos los modelos calibrados ocupan **`427–549` bytes** serializados y ejecutan inferencia por consulta en **`0.010–0.100 ms`** (`12.3–126.5 ms` para ~1260 consultas totales), cumpliendo holgadamente la restricción de AWS Lambda.

---

## 4. Recomendación Técnica Fundamentada para TASK R4.1B

1. **Arquitectura candidata a promover:** Promover **`Calibrated-DAS3H`** (o un híbrido ligero `PowerLaw-Calibrated` + ventana temporal con *Platt scaling*) como modelo empaquetado versionado, superando ampliamente a `Baseline-PFA-Static` (+0.070 AUC, -0.015 Brier), `Baseline-BKT-Static` (+0.087 AUC, -0.106 ECE) y a las versiones actuales sin calibrar (`ExtendedDAS3H-Current` ECE `0.1790 -> 0.0478`; `Dev-HLR-Current` ECE `0.3405 -> 0.0478`).
2. **Correcciones obligatorias en `services/ml-api/app/` y `ml/src/` durante R4.1B:**
   - **Eliminar la mutación de estado en `RetentionInferenceService`:** no invocar `model.fit()` por KC sobre un singleton cacheado; usar inferencia *stateless* con parámetros globales congelados + adaptación bayesiana/logit local en memoria sin efectos laterales.
   - **Corregir `p_now` en `HLR` / modelo temporal:** evaluar `p_now` usando el $\Delta t$ real desde `last_retrieval_at` hasta `cutoff_time` (nunca `delta_seconds = 0.0` fijo tras un intervalo sin estudiar).
   - **Corregir signo/pesos de fallos y efecto espaciado:** imponer $\beta_w \le 0$ (o penalización neta tras fallo) y término explícito de sesiones espaciadas (`spaced_sessions`), además de calibración *Platt* post-hoc (`a, b`) para mantener $\text{ECE} \le 0.08$.
   - **Alinear `UnifiedHistoryBuilder`:** cambiar `<=` a `<` (o propagar el mismo criterio), conservar `ae.question_id`, usar `KCReferenceResolver.resolve_reference_difficulty_logit()` dentro del logit y decidir `COLD_START` usando `total_retrieval_attempts < 3` (no sumando exposiciones de lectura cuando aún hay `< 3` respuestas evaluables).
   - **Alineación de umbral `tau`:** parametrizar `DEFAULT_TAU_THRESHOLD` (`0.650` vs. `0.700` en `ideal_review`) y evitar que `INSUFFICIENT_EMPIRICAL_DATA` dispare recomendaciones masivas sin evidencia en KCs sin actividad.
3. **Configuración de decaimiento por curso:** Sí conviene exponer una configuración ligera por curso/asignatura (p. ej. multiplicador de tasa de decaimiento $\gamma_{\text{course}}$ y umbral `tau` parametrizable sin hardcoding de *Ciencias*), conservando los pesos base agnósticos hasta recolectar datos empíricos autorizados del piloto para reentrenar con Student Group-K-Fold.
4. **Honestidad de estado empírico:** Hasta contar con datos reales autorizados bajo consentimiento/asentimiento (`R3_PILOT_READINESS.md`), cualquier modelo calibrado sobre datasets públicos abiertos o *synthetic probe* debe declararse explícitamente en `metadata.json` (`data_origin: "public_pretrained"` / `"synthetic_calibrated"`), respetando el guardrail de producción o habilitando un flag explícito y auditable de política calibrada en R4.1B.
