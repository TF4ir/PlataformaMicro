# R4.6D — Auditoría UX/UI y de Escalabilidad del Frontend

- **Fecha:** 2026-11-30
- **Alcance:** `apps/web/src/app/(student)/`, `apps/web/src/app/teacher/`, `apps/web/src/components/`, `apps/web/src/lib/`, `apps/web/src/app/globals.css`, `apps/web/tailwind.config.ts`
- **Fuera de alcance (intacto):** `services/ml-api/`, `supabase/migrations/`, `packages/contracts/`, `openapi.json`, `.agents/skills/controlled-release-deploy/`
- **Skills aplicadas:** `web-design-guidelines` (Vercel), `ux-heuristics` (Nielsen/Krug), `accessibility` (WCAG 2.2), `fixing-accessibility`, `tailwind-design-system`, `kpi-dashboard-design`, `optimized-nextjs-typescript`
- **Método:** lectura de código + conteo estático reproducible (grep/script) + cálculo de contraste WCAG. Sin auditoría Lighthouse en vivo (no hay navegador autenticado en este entorno).

> Este documento es un **plan**, no una implementación. No se modificó código de producción en esta fase.

---

## 1. Veredicto general

| Dimensión | Estado | Nota |
|---|---|---|
| Claridad de flujo estudiantil (R4.6A) | ✅ Bien | 1 CTA primario, 3 zonas, divulgación progresiva aplicada |
| Claridad operativa docente (R4.6B) | ✅ Bien | Pestañas, rigor muestral compacto, disclaimer colapsable |
| Accesibilidad semántica | ❌ Débil | 59 anidamientos interactivos, 51 labels sin asociar, tabs ARIA incompletos |
| Contraste | ⚠️ Parcial | `text-slate-400` sobre fondo claro = 2.56:1 (123 usos) |
| Sistema de diseño | ❌ Inexistente en la práctica | 382 hex hardcodeados / 50 distintos; tokens `--nexo-*` con 0 usos |
| Consistencia de componentes | ⚠️ Parcial | 299 `rounded-xl` + 177 `rounded-2xl` + 56 `rounded-3xl` inline; 101 alturas arbitrarias |
| Arquitectura Next.js | ❌ Mejorable | 19/20 páginas `"use client"`; 0 `loading.tsx`/`error.tsx`; 0 `next/dynamic` |
| Mantenibilidad | ⚠️ Riesgo | 21 archivos > 500 líneas; `learning.ts` 1722 líneas; 129 `any` |

**Conclusión:** la UX de producto ya está bien resuelta (R4.6A/B). Lo que falta es **fundación técnica de UI**: accesibilidad semántica, tokens de diseño y frontera Server/Client. Eso es lo que hoy impide escalar a más materias y a más pantallas sin degradar consistencia.

---

## 2. Hallazgos priorizados

### P0 — Correctitud y accesibilidad (bloqueantes de calidad)

#### P0-1. `Button` declara `asChild` pero no lo implementa → 59 elementos interactivos anidados

`apps/web/src/components/ui/button.tsx:41,45` acepta `asChild` y **nunca lo usa**: siempre renderiza `<button>`. El patrón dominante en el código es `<Link><Button/></Link>`, que produce `<a><button>` (HTML inválido, doble tab-stop, doble anuncio en lector de pantalla).

Evidencia: **59** ocurrencias de `<Link …><Button` en 18 archivos, con concentración en:
- `app/(student)/learn/[id]/page.tsx`: 10
- `components/student/learning-plan-section.tsx`: 8
- `app/(student)/courses/page.tsx`, `progress/page.tsx`, `recommendations/page.tsx`: 5 cada una

**Fix:** instalar `@radix-ui/react-slot` (hoy no está) e implementar el `asChild` canónico de shadcn, o un `Slot` local con `React.cloneElement`. Migrar a `<Button asChild><Link …/></Button>`.
**Regla de skill (Vercel WIG):** «`<button>` for actions, `<a>`/`<Link>` for navigation (not `<div onClick>`); nested interactive elements are invalid».

#### P0-2. 51 de 53 `<label>` no están asociados a su control

Conteo: 53 `<label>` vs **2** `htmlFor` en todo `app/` + `components/`. Ejemplo: `app/teacher/activities/page.tsx:613` (label hermano del input, sin `htmlFor`/`id`).

**Impacto:** el lector de pantalla no anuncia el nombre del campo; clic en la etiqueta no enfoca. Afecta a **69 controles** (32 inputs + 27 selects + 10 textareas).
**Fix:** `htmlFor` + `id` (o envolver el control). Añadir `aria-invalid` y `aria-describedby` en errores (hoy: 0 usos de ambos).

#### P0-3. Pestañas con ARIA incompleto (peor que no usarlo)

4 `role="tablist"` (`teacher/reports:395`, `teacher/questions:481`, `teacher/dashboard:319`, `teacher/students/[id]:316`) con `role="tab"` + `aria-selected`, pero **0** `role="tabpanel"` y **0** `aria-controls`, sin navegación por flechas ni `tabIndex` roving.

**Fix (elegir una):**
- (a) Completar el patrón APG: `id`/`aria-controls`, `tabpanel` con `aria-labelledby`, flechas ←/→, Home/End, roving `tabIndex`.
- (b) Simplificar: quitar `role="tab*"` y usar `<button aria-pressed>` o `<Link>` con `aria-current`. **Recomendado** para estas vistas, que son navegación entre secciones, no tabs de contenido dinámico.

#### P0-4. Modales sin semántica ni gestión de foco

7 overlays `fixed inset-0 z-50`, solo **2** con `role="dialog"` + `aria-modal`. Ejemplo sin nada: `app/teacher/questions/components/ManualQuestionModal.tsx:216`, `GenerateQuestionsModal`, `QuestionEditorModal`, `RejectReasonDialog` (854/552/484 líneas). No hay focus trap, ni `Escape`, ni retorno de foco.

**Fix:** un único `Modal` primitivo (rol dialog, `aria-labelledby`, focus trap, `Escape`, bloqueo de scroll, retorno de foco). Reemplaza los 7 overlays.

#### P0-5. Contraste insuficiente en texto secundario

Cálculo WCAG real:

| Combinación | Ratio | Umbral AA | Veredicto |
|---|---:|---:|---|
| `#94a3b8` (`slate-400`) sobre `#ffffff` | **2.56:1** | 4.5:1 | ❌ |
| `#94a3b8` sobre `#f8fafc` | 2.45:1 | 4.5:1 | ❌ |
| `#64748b` (`slate-500`) sobre `#ffffff` | 4.76:1 | 4.5:1 | ✅ |
| `#69D7C9` sobre `#0A635F` (nav activo) | 4.11:1 | 4.5:1 | ⚠️ |
| `#0A635F` sobre `#ffffff` | 7.09:1 | 4.5:1 | ✅ |

`text-slate-400`: **123 usos**. Ejemplos: `app/(student)/learn/[id]/page.tsx:623` (metadato duración), `app/(student)/courses/page.tsx:344`.
**Fix:** `text-slate-400` → `text-slate-500` para texto; reservar `slate-400` para iconos decorativos con `aria-hidden`. Nav activo: texto blanco sobre `#0A635F` (7.09:1) o `#0B2D34` como fondo del ítem activo.

#### P0-6. Foco visible eliminado sin reemplazo

50 `focus:outline-none`; **8** sin `focus:ring` en la misma clase. Ejemplos: `app/teacher/reports/page.tsx:247,265` (`<select>` con `focus:outline-none` y sin ring).
**Fix:** token único `focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2` (ya existe en `button.tsx:6`); aplicarlo también a inputs/selects/`summary`. Nunca `outline-none` sin anillo.

#### P0-7. Navegación sin `aria-current`, sin skip-link, sin landmark identificable

- `components/layout/sidebar.tsx:152` pinta el ítem activo solo por color; **0** `aria-current="page"` en el sidebar (1 en todo el repo).
- No hay skip-link a contenido principal (`grep "skip"` = 0).
- `app-shell.tsx:71` `<main>` sin `id`, así que no hay destino de skip.
- 18 `<button>` sin `type` explícito (default `submit`; riesgo de envío accidental dentro de `<form>`).

**Fix:** `aria-current={isActive ? "page" : undefined}`; skip-link visible al foco hacia `#main-content`; `type="button"` por defecto en el primitivo.

---

### P1 — Sistema de diseño y consistencia visual

#### P1-1. Los tokens existen pero no se usan

`app/globals.css:38-44` define `--nexo-teal`, `--nexo-sidebar`, etc. Uso real: **0**. En su lugar hay **382** hex hardcodeados y **50** colores distintos. Top: `#0a635f` (115), `#0b2d34` (91), `#69d7c9` (41), `#123e45` (17).

Además hay **tres azules-verdes de marca** conviviendo:
- `#0f766e` / `#0d9488` en `components/ui/button.tsx:11,13`
- `#0A635F` en los CTA estudiantiles/docentes
- `docs/ux/design-specs.md` documenta `#0f766e` / `#0d9488`

**Fix:** una sola escala semántica en `tailwind.config.ts` (`brand.900/700/500/100`), alias de `--nexo-*`, y codemod de reemplazo. `docs/ux/design-specs.md` se actualiza con los valores reales.

#### P1-2. Escala de alturas arbitraria

`min-h-[44px]` ×42, `min-h-[40px]` ×32, `min-h-[36px]` ×12, `min-h-[38px]` ×7, más 8 variantes sueltas (34/42/48/56/560 px) = **101** alturas ad-hoc.
**Fix:** utilidades `min-h-touch` (44), `min-h-control` (40), `min-h-compact` (36) en el theme. Elimina la arbitrariedad y garantiza el objetivo táctil de 44 px.

#### P1-3. Escala de radios y sombras inflada

- Radios: `rounded-xl` 299, `rounded-2xl` 177, `rounded-3xl` 56 (además `lg`, `md`, `full`).
- Sombras: `shadow-xs` 93, `shadow-2xs` 30, `shadow-sm` 25, `shadow-lg` 8, `shadow-md` 6.

**Fix:** 3 radios (`sm`=8, `md`=12, `lg`=16) y 3 sombras (`xs`, `sm`, `lg`). Mapear `rounded-xl→md`, `rounded-2xl→lg`, `rounded-3xl→lg` salvo heroes.

#### P1-4. Falta de primitivas compartidas

No existen `SurfaceCard`, `SectionHeader`, `EmptyState`, `MetricTile`, `StatusPill`, `Modal`. Cada página reimplementa la cáscara. Consecuencia: **28** mensajes de estado vacío escritos a mano, 4 barras de tabs y 7 overlays.

**Fix (orden sugerido):** `Modal` → `EmptyState` → `SectionHeader` → `MetricTile` → `StatusPill` → `SurfaceCard`.

#### P1-5. Gradiente hero duplicado en línea

Mismo `style` inline en `components/student/recommendation-card.tsx:83` y `components/student/learning-plan-section.tsx:340` (radial + linear 145deg). También hay 4 `linear/radial-gradient` en total.
**Fix:** `HeroSurface` único con variantes (`student`, `teacher`) y tokens.

---

### P2 — Arquitectura y escalabilidad (Next.js)

#### P2-1. 19 de 20 páginas son Client Components

`"use client"` en 19/20 `page.tsx`; todo el fetch ocurre en el cliente con `useEffect` + `useState`. Consecuencias: sin streaming, sin caché de servidor, bundle grande, cascadas de carga, y el patrón `loading/error/authError` duplicado.

**Fix por etapas (sin tocar contratos):** convertir primero las vistas de solo lectura (`/dashboard`, `/courses`, `/progress`, `/recommendations`) a Server Components que llaman a `lib/api/*` con la sesión de Supabase; dejar islas cliente para `useStartRecommendation`, tabs y filtros.

#### P2-2. Cero fronteras de ruta

**0** `loading.tsx`, **0** `error.tsx`, **0** `not-found.tsx`, **0** error boundaries. A cambio: 12 archivos con `animate-pulse` hechos a mano y múltiples UIs de error divergentes.

**Fix:** `app/(student)/loading.tsx` + `error.tsx`, `app/teacher/loading.tsx` + `error.tsx`, `app/error.tsx` global. Elimina duplicación y estandariza el mensaje empático de fallo.

#### P2-3. Patrón de carga duplicado en 14 archivos

`setLoading(true)` + `try/catch` + `extractErrorMessage` + `isAuthError` se repite en 14 archivos; solo existe un hook (`use-start-recommendation.ts`).

**Fix:** `useAsyncResource<T>(fetcher, { onAuthError })` o `useStudentResource`, con `AbortController`, reintento y timeout tolerante al cold-start (10–25 s) que exige `apps/web/AGENTS.md`.

#### P2-4. Páginas monolíticas

| Archivo | Líneas |
|---|---:|
| `app/teacher/microcontents/page.tsx` | 1425 |
| `app/teacher/questions/page.tsx` | 1101 |
| `app/teacher/activities/page.tsx` | 1099 |
| `app/(student)/learn/[id]/page.tsx` | 1083 |
| `app/teacher/reports/page.tsx` | 1032 |
| `app/(student)/quiz/[id]/page.tsx` | 810 |
| `app/(student)/progress/page.tsx` | 679 |

21 archivos superan 500 líneas. `lib/api/learning.ts` tiene 1722 y `lib/api/teacher.ts` 1357.

**Fix:** cortar por subdominio manteniendo los imports públicos (re-export en `index.ts`): `microcontents/{list,editor,preview}`, `questions/{drafts,bank,jobs}`, `learn/{reader,nav,completion}`, `api/learning/{dashboard,plan,quiz,progress}`.

#### P2-5. Sin code-splitting

**0** `next/dynamic`. `recharts` se importa en 3 páginas (`progress`, `teacher/reports`, `teacher/students/[id]`) y arrastra ~100 KB al bundle inicial de esa ruta.

**Fix:** `dynamic(() => import(...), { ssr: false })` para gráficos y para los 4 modales grandes (>480 líneas).

#### P2-6. Tipado débil en la frontera

129 `any`/`as any`. `tsconfig` sí es `strict`, pero las respuestas de API se castean.
**Fix:** consumir los tipos generados de `packages/contracts/typescript/src/schema.ts` (sin modificarlo) y eliminar casts en `lib/api/*`.

#### P2-7. `eslint.ignoreDuringBuilds: true`

`next.config.mjs` desactiva lint en build. Hoy hay job separado de lint, pero el build puede producir artefactos que lint rechazaría. **Fix:** dejar el job separado como gate obligatorio en CI (no revertir la config, documentar la dependencia).

---

### P3 — Pulido

1. `transition-all` ×53 → `transition-colors` / `transition-transform` (evita animar layout).
2. Animaciones orbitales en `globals.css` (`animate-orbit-*`, `pulse-glow`) sin `@media (prefers-reduced-motion: reduce)`.
3. `darkMode: ["class"]` declarado con **1** uso de `dark:` → config muerta; eliminar o implementar.
4. `Intl` usado solo 8 veces; hay formateos manuales en `lib/student-plan.ts`. Centralizar en `lib/format.ts` (`es-PE`).
5. 63 `<button>` sin `type` (ver P0-7) y 0 `sr-only`: faltan textos solo-lector en iconos.
6. `docs/ux/design-specs.md` describe una paleta distinta a la implementada.

---

## 3. Plan de refactorización por fases

### Fase 0 — Cimientos accesibles (1–2 días, riesgo bajo)

| # | Tarea | Archivos |
|---|---|---|
| 0.1 | Implementar `asChild` en `Button` y migrar 59 `<Link><Button>` | `components/ui/button.tsx` + 18 archivos |
| 0.2 | Asociar 51 labels (`htmlFor`/`id`), `aria-invalid` + `aria-describedby` | teacher/*, auth/login |
| 0.3 | `type="button"` por defecto en el primitivo y en 18 botones sueltos | `components/ui/button.tsx`, varios |
| 0.4 | Foco visible unificado (8 casos sin ring) | reports, modals |
| 0.5 | Contraste: `text-slate-400`→`text-slate-500` en texto; nav activo a blanco | 123 usos |
| 0.6 | `aria-current="page"`, skip-link, `<main id="main-content">` | sidebar, app-shell, layout |
| 0.7 | Tabs: opción (b) simplificar a `aria-pressed`/`aria-current` | 4 tablists |

**Criterio de aceptación:** script de verificación sin hallazgos; navegación completa por teclado; un solo tab-stop por acción.

### Fase 1 — Sistema de diseño (2–3 días, riesgo medio)

| # | Tarea |
|---|---|
| 1.1 | Escala de color semántica en `tailwind.config.ts`; unificar los 3 teales |
| 1.2 | Utilidades `min-h-touch/control/compact`; reemplazar 101 alturas |
| 1.3 | Consolidar radios (3) y sombras (3) |
| 1.4 | Primitivas: `Modal`, `EmptyState`, `SectionHeader`, `MetricTile`, `StatusPill`, `SurfaceCard` |
| 1.5 | `HeroSurface` único para los gradientes duplicados |
| 1.6 | Actualizar `docs/ux/design-specs.md` con tokens reales |

**Criterio:** 0 hex fuera de `tailwind.config.ts`/`globals.css` (excepto arte); 0 `min-h-[` arbitrario.

### Fase 2 — Escalabilidad Next.js (5–7 días, riesgo medio-alto)

| # | Tarea |
|---|---|
| 2.1 | `loading.tsx` + `error.tsx` por route group + `global-error.tsx` |
| 2.2 | `useAsyncResource` y migración de los 14 fetch duplicados |
| 2.3 | Convertir `/dashboard`, `/courses`, `/progress`, `/recommendations` a RSC + islas cliente |
| 2.4 | Partir `learn/[id]`, `quiz/[id]`, `microcontents`, `questions`, `activities` |
| 2.5 | Partir `lib/api/learning.ts` y `teacher.ts` con re-export estable |
| 2.6 | `next/dynamic` para recharts y modales grandes |
| 2.7 | Eliminar 129 `any` usando contratos generados |

**Criterio:** `"use client"` ≤ 8 páginas; build sin crecimiento de bundle en rutas estudiantiles; tests verdes.

### Fase 3 — Pulido (1–2 días, riesgo bajo)

`transition-all`, `prefers-reduced-motion`, limpieza de `darkMode`, `lib/format.ts`, `sr-only`.

---

## 4. Guardarraíles (no negociables)

1. No tocar `services/ml-api/`, `supabase/migrations/`, `packages/contracts/`, `openapi.json`.
2. Preservar los 8 estados de `plan_state`, `/start` y `/complete` idempotentes, `origin`, `recommendationId`, `AdaptationRecoveryBanner`.
3. Preservar la separación observado vs predictivo y el lenguaje empático (`lib/pedagogical-empathy.ts`).
4. No romper las aserciones de copy de `src/tests/r4_6a_student_ux_clarity.test.mjs` (`"Tu siguiente paso"`, `"Explorar mis cursos"`, `"Ver todo mi plan"`, `"¿Qué significa la estimación?"`).
5. Cada fase termina con: `type-check`, `lint`, `test`, `build`, `sync_openapi.py --check`.

---

## 5. Métricas de seguimiento (baseline actual)

| Métrica | Hoy | Objetivo |
|---|---:|---:|
| Anidamientos `Link>Button` | 59 | 0 |
| `<label>` sin asociar | 51 | 0 |
| `role="tablist"` sin `tabpanel` | 4 | 0 |
| Overlays sin `role="dialog"` | 5 | 0 |
| `text-slate-400` en texto claro | 123 | 0 |
| `focus:outline-none` sin anillo | 8 | 0 |
| Hex hardcodeados | 382 (50 distintos) | 0 |
| `min-h-[…]` arbitrarios | 101 | 0 |
| Páginas `"use client"` | 19/20 | ≤ 8 |
| `loading/error/not-found` | 0 | ≥ 6 |
| `next/dynamic` | 0 | ≥ 4 |
| Archivos > 500 líneas | 21 | ≤ 10 |
| `any` / `as any` | 129 | 0 |

---

## 6. Recomendación de secuencia

Ejecutar **Fase 0 completa** antes de cualquier refactor visual: son correcciones puntuales, de bajo riesgo y alto impacto en accesibilidad, y no alteran el diseño aprobado en R4.6A/B. Después **Fase 1** (tokens), porque reduce el costo de todo lo demás. **Fase 2** al final, ya que toca la frontera Server/Client y requiere regresión funcional cuidadosa.

No se recomienda abordar P2 antes de P0/P1: refactorizar arquitectura sobre un sistema de diseño inexistente multiplica el retrabajo.
