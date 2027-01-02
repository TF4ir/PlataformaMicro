---
version: alpha
name: "Nexo — Suizo Académico"
description: "Sistema de diseño reutilizable de Nexo: arquitectura editorial suiza de alta legibilidad, separación estricta Observado vs Estimado y vidrio atmosférico selectivo en modo oscuro, agnóstico a la asignatura y calibrado WCAG 2.1 AA en 4 temas × claro/oscuro."
---

# Nexo — Sistema de Diseño «Suizo Académico»

Dirección visual oficial de **Nexo**, plataforma web de microaprendizaje adaptativo para estudiantes de 5.° de secundaria (16–17 años) y sus docentes. Combina una base **Suizo Académico** (papel editorial `#FAF9F6`, tipografía dual `Fraunces` + `Inter`, líneas arquitectónicas de `1px`, radios contenidos e índice numérico tabular) con el contrato de evidencia de **Cuaderno Sináptico** (`Observado ≠ Estimado`) y el **vidrio atmosférico selectivo** de **Atelier Cristalino** en la cabecera fija y los bordes especulares de modo oscuro.

---

## 1. Filosofía Visual y Reglas Anti-Plantilla

- **Editorial antes que decorativo:** La jerarquía nace de la proporción tipográfica, el espacio negativo y los divisores de `1px`, no de sombras pesadas ni cajas anidadas dentro de cajas.
- **Agnóstico a la asignatura:** Ningún color, icono, ilustración ni texto debe acoplar el sistema a una materia específica (como Ciencias). Los tokens y componentes sirven para cualquier curso.
- **Tono empático para menores de edad:** Prohibida la gamificación infantil, las rachas agresivas o el lenguaje alarmista. Se priorizan mensajes calmos: *"Momento ideal para repasar"*, *"Refuerzo sugerido"*, *"Concepto por consolidar"*.
- **Superficies de lectura opacas:** El vidrio translúcido (`backdrop-blur`) se reserva exclusivamente para la barra superior fija (`header`) y el velo de fondo de los diálogos modales. Las tarjetas de estudio, preguntas, formularios y tablas docentes permanecen 100 % opacas para proteger el contraste WCAG 2.1 AA y el rendimiento en móviles.
- **Cero plantillas de IA:** Sin banners de marketing en dashboards (se abre directo en la tarea), sin héroes divididos `50/50` innecesarios, sin etiquetas decorativas sobre títulos y sin indicadores sintéticos tipo `"LIVE"`.

---

## 2. Arquitectura de Marca y Matriz de 4 Temas × Claro/Oscuro

El tema predeterminado es **Sinapsis Viva (`sinapsis`)** en modo **Claro**. El usuario puede alternar entre 4 temas curados y 3 modos de luminosidad (`Claro`, `Oscuro`, `Sistema`) desde el selector `Tema` ubicado exclusivamente en la cabecera (`Header`).

```yaml
colors:
  sinapsis-light:
    surface: "#FAF9F6"
    card: "#FFFFFF"
    elevated: "#F8FAFC"
    muted: "#F1F5F9"
    border: "#E2E8F0"
    ink-primary: "#0F172A"
    ink-secondary: "#475569"
    ink-muted: "#64748B"
    primary: "#4338CA"
    primary-hover: "#312E81"
    primary-text: "#4338CA"
    sidebar: "#13162B"
    sidebar-hover: "#202544"
    sidebar-border: "#282E54"
    sidebar-accent: "#A5B4FC"
    spark: "#FF7A59"
    ring: "#4338CA"
  sinapsis-dark:
    surface: "#0B0E1A"
    card: "#13182B"
    elevated: "#1B223C"
    muted: "#222B4A"
    hover: "#2A3559"
    ink-primary: "#F1F5F9"
    ink-secondary: "#CBD5E1"
    ink-muted: "#A6B4C9"
    primary: "#4F46E5"
    primary-hover: "#4338CA"
    primary-text: "#A5B4FC"
    sidebar: "#080B14"
    sidebar-hover: "#151B30"
    sidebar-border: "#222B4A"
    sidebar-accent: "#A5B4FC"
    spark: "#FF8A6B"
    ring: "#818CF8"
  editorial-light:
    surface: "#FAF7F2"
    card: "#FFFFFF"
    primary: "#B94A2C"
    primary-hover: "#92371E"
    primary-text: "#9A3A21"
    sidebar: "#1F2421"
    sidebar-accent: "#F6AD7B"
    spark: "#E07A2B"
  editorial-dark:
    surface: "#131110"
    card: "#1C1917"
    elevated: "#262220"
    muted: "#312B28"
    primary: "#B94A2C"
    primary-hover: "#9A3A21"
    primary-text: "#FDBA74"
    sidebar: "#0D0C0B"
    sidebar-accent: "#FDBA74"
    spark: "#F59E0B"
  botanico-light:
    surface: "#F4FAF7"
    card: "#FFFFFF"
    primary: "#047857"
    primary-hover: "#065F46"
    primary-text: "#047857"
    sidebar: "#0D2620"
    sidebar-accent: "#6EE7B7"
    spark: "#A3E635"
  botanico-dark:
    surface: "#091310"
    card: "#101F1A"
    elevated: "#172B24"
    muted: "#1F3830"
    primary: "#047857"
    primary-hover: "#065F46"
    primary-text: "#6EE7B7"
    sidebar: "#060D0B"
    sidebar-accent: "#6EE7B7"
    spark: "#A3E635"
  prisma-light:
    surface: "#F9F8FC"
    card: "#FFFFFF"
    primary: "#7C3AED"
    primary-hover: "#5B21B6"
    primary-text: "#7C3AED"
    sidebar: "#181326"
    sidebar-accent: "#C4B5FD"
    spark: "#F59E0B"
  prisma-dark:
    surface: "#0E0B16"
    card: "#171224"
    elevated: "#211A34"
    muted: "#2C2344"
    primary: "#7C3AED"
    primary-hover: "#6D28D9"
    primary-text: "#C4B5FD"
    sidebar: "#090710"
    sidebar-accent: "#C4B5FD"
    spark: "#FBBF24"
  semantic-light:
    emerald-bg: "#ECFDF5"
    emerald-ink: "#065F46"
    amber-bg: "#FFFBEB"
    amber-ink: "#92400E"
    rose-bg: "#FFF1F2"
    rose-ink: "#9F1239"
    sky-bg: "#F0F9FF"
    sky-ink: "#075985"
    indigo-bg: "#EEF2FF"
    indigo-ink: "#3730A3"
    violet-bg: "#F5F3FF"
    violet-ink: "#6D28D9"
  semantic-dark:
    emerald-bg: "#0F2A24"
    emerald-ink: "#6EE7B7"
    amber-bg: "#312410"
    amber-ink: "#FCD34D"
    rose-bg: "#341620"
    rose-ink: "#FDA4AF"
    sky-bg: "#112638"
    sky-ink: "#7DD3FC"
    indigo-bg: "#1C1E40"
    indigo-ink: "#C4B5FD"
    violet-bg: "#231A3E"
    violet-ink: "#C4B5FD"
```

| Tema | Carácter | Lienzo Claro | Superficie Oscura | Acento Primario | Destello (`spark`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Sinapsis Viva** *(predeterminado)* | Foco editorial moderno | `#FAF9F6` | `#0B0E1A` | `#4338CA` | `#FF7A59` |
| **Editorial Cálido** | Lectura serena, baja fatiga | `#FAF7F2` | `#131110` | `#B94A2C` | `#E07A2B` |
| **Pulso Botánico** | Energía natural equilibrada | `#F4FAF7` | `#091310` | `#047857` | `#A3E635` |
| **Prisma Cinético** | Contraste técnico contemporáneo | `#F9F8FC` | `#0E0B16` | `#7C3AED` | `#F59E0B` |

---

## 3. Tipografía Estricta (2 Familias: `Fraunces` + `Inter`)

- **`Fraunces` (`--font-display` / `font-display`)** se reserva **exclusivamente** para:
  1. Títulos principales `<h1>` de página (saludo de estudiante/docente, encabezados de módulo).
  2. Títulos de la tarjeta adaptativa destacada (`Hero` de repaso o diagnóstico).
  3. Título de la microlección en `/learn/[id]`.
  4. Titular principal de la pantalla de inicio de sesión (`/login`) y el wordmark `Nexo`.
  5. Citas literales de evidencia documental (`EditorialCitationCard`).
- **`Inter` (`--font-sans` / `font-sans`)** gobierna el 100 % de la interfaz operativa: párrafos, botones, pestañas, etiquetas, formularios, tablas docentes y métricas (`tabular-nums`).
- **Prohibiciones:** Nunca aplicar `Fraunces` en botones, tablas, inputs, badges ni microetiquetas. No introducir una tercera familia tipográfica decorativa.
- **Composición moderna:** `text-wrap: balance` en `h1`, `h2`, `h3`; `text-wrap: pretty` en `p` y `blockquote`; ancho de lectura de microlecciones acotado a `<= 65ch`.

```yaml
typography:
  display-hero:
    fontFamily: "Fraunces, Georgia, serif"
    fontSize: 32px
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: -0.025em
  display-page:
    fontFamily: "Fraunces, Georgia, serif"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: -0.02em
  heading-section:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: -0.01em
  body-base:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: 0em
  body-sm:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: 0em
  caption-ui:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: 0.01em
  metric-kpi:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: -0.02em
    fontFeature: '"tnum" 1, "cv02" 1'
  quote-editorial:
    fontFamily: "Fraunces, Georgia, serif"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: 0em
```

---

## 4. Geometría Suiza, Radios y Espaciado

Los radios se mantienen contenidos para transmitir rigor editorial y facilitar el encaje limpio de tablas, controles y tarjetas. La escala espacial sigue múltiplos de `4px`.

```yaml
rounded:
  sm: 4px
  md: 6px
  control: 8px
  card: 12px
  hero: 16px
  pill: 9999px
```

```yaml
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 32px
  3xl: 48px
```

---

## 5. Contrato Visual `Observado ≠ Estimado`

La integridad científica de Nexo exige que ninguna estimación probabilística pueda confundirse con una medición empírica registrada en `answer_events`.

| Naturaleza del dato | Borde | Superficie | Etiqueta obligatoria | Ejemplos |
| :--- | :--- | :--- | :--- | :--- |
| **Observado** (hecho empírico) | Sólido `1px` (`border-slate-200/90`) | Opaca neutra (`bg-white` / `bg-nexo-card`) | `Observado` + muestra `n` (`resp.` / `intentos`) | Precisión observada, cuestionarios completados, distribución de cohorte |
| **Estimado** (inferencia probabilística) | Discontinuo `1px dashed` (`border-dashed`) | Levemente tintada (`indigo-50/45` claro · `indigo` tenue oscuro) | `Estimado` + aviso de solo lectura | Probabilidad de recuperación, retención proyectada, bandas del modelo |

---

## 6. Densidad Diferenciada por Rol

- **Estudiante (5.° de secundaria, 16–17 años):** Foco único por pantalla, máximo una acción primaria destacada en la vista de inicio (`Comenzar repaso` / `Continuar repaso`), microlecciones enfocadas con lectura `<= 65ch` y progresión por pasos con barras GPU (`scaleX`).
- **Docente:** Mayor densidad escaneable con filtros claros, índice secuencial de diseño de clase (`01` Cursos → `02` Microcontenidos → `03` Preguntas → `04` Cuestionarios), KPIs observados alineados con `tabular-nums`, filas compactas para borradores descartados y tablas con fallback de tarjetas en móvil (`< md`).

---

## 7. Vidrio Atmosférico Selectivo en Modo Oscuro

- **Barra superior (`Header` sticky `.nexo-glass-header`):** Fondo semitranslúcido (`bg-white/85` en claro, `rgb(var(--nexo-dark-card) / 0.80)` en oscuro) con `backdrop-filter: blur(12px)` y borde inferior de `1px`.
- **Superficies elevadas (`.nexo-specular-surface`):** En modo oscuro, los diálogos modales, popovers y el héroe adaptativo añaden un reflejo superior interno sutil (`inset 0 1px 0 rgb(255 255 255 / 0.08)`).
- **Lectura y datos:** Cero desenfoque ni transparencia en tarjetas de lectura, cuestionarios, formularios o tablas analíticas.

---

## 8. Movimiento GPU y Accesibilidad (WCAG 2.1 AA)

- **Solo propiedades compuestas:** `transform`, `opacity` y `box-shadow`/`border-color` sutiles. Prohibido `transition: all` en nuevos componentes interactivos.
- **Hover condicionado:** Las elevaciones al pasar el cursor viven dentro de `@media (hover: hover) and (pointer: fine)` para evitar estados pegajosos en pantallas táctiles.
- **Reducción de movimiento:** Todo efecto animado respeta `@media (prefers-reduced-motion: reduce)`.
- **Estándares de accesibilidad verificados:**
  - Contraste de texto `>= 4.5:1` y controles/anillos de foco `>= 3.0:1` (SC 1.4.11) en los 8 pares tema × modo.
  - Objetivos táctiles `>= 44px` en navegación, acciones principales y controles flotantes.
  - `scroll-padding-top: 4.5rem` en `html` (WCAG 2.4.11 Focus Not Obscured bajo la cabecera fija `h-16`).
  - Navegación por teclado completa (`role="dialog"`, focus trap, Escape, roving `tabIndex` en `role="tablist"`).

```yaml
motion:
  press:
    duration: 150ms
    delay: 0ms
    timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)"
  ui:
    duration: 200ms
    delay: 0ms
    timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)"
  modal:
    duration: 220ms
    delay: 0ms
    timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)"
  drawer:
    duration: 300ms
    delay: 0ms
    timingFunction: "cubic-bezier(0.32, 0.72, 0, 1)"
```

---

## 9. Especificación de Componentes Clave

```yaml
components:
  sidebar-index:
    backgroundColor: "{colors.sinapsis-light.sidebar}"
    textColor: "#FFFFFF"
    rounded: "{rounded.control}"
    typography: "{typography.body-sm}"
    width: "256px"
  header-glass:
    backgroundColor: "rgba(255, 255, 255, 0.85)"
    textColor: "{colors.sinapsis-light.ink-primary}"
    height: "64px"
    padding: "{spacing.xl}"
  card-observed:
    backgroundColor: "{colors.sinapsis-light.card}"
    textColor: "{colors.sinapsis-light.ink-primary}"
    rounded: "{rounded.card}"
    padding: "{spacing.lg}"
    typography: "{typography.metric-kpi}"
  card-estimated:
    backgroundColor: "{colors.semantic-light.indigo-bg}"
    textColor: "{colors.semantic-light.indigo-ink}"
    rounded: "{rounded.card}"
    padding: "{spacing.lg}"
    typography: "{typography.metric-kpi}"
  hero-adaptive:
    backgroundColor: "{colors.sinapsis-light.sidebar}"
    textColor: "#FFFFFF"
    typography: "{typography.display-hero}"
    rounded: "{rounded.hero}"
    padding: "{spacing.xl}"
  button-primary:
    backgroundColor: "{colors.sinapsis-light.primary}"
    textColor: "#FFFFFF"
    rounded: "{rounded.control}"
    height: "40px"
    typography: "{typography.body-sm}"
  button-outline:
    backgroundColor: "{colors.sinapsis-light.card}"
    textColor: "{colors.sinapsis-light.ink-secondary}"
    rounded: "{rounded.control}"
    height: "40px"
    typography: "{typography.body-sm}"
  button-ai:
    backgroundColor: "{colors.sinapsis-light.primary}"
    textColor: "#FFFFFF"
    rounded: "{rounded.control}"
    height: "40px"
    typography: "{typography.body-sm}"
  modal-dialog:
    backgroundColor: "{colors.sinapsis-light.card}"
    textColor: "{colors.sinapsis-light.ink-primary}"
    rounded: "{rounded.hero}"
    padding: "{spacing.xl}"
  citation-editorial:
    backgroundColor: "{colors.sinapsis-light.elevated}"
    textColor: "{colors.sinapsis-light.ink-secondary}"
    typography: "{typography.quote-editorial}"
    rounded: "{rounded.card}"
    padding: "{spacing.md}"
```

---

## 10. Checklist Do / Don't para Futuros PRs

**Hacer (Do):**
- Usar `font-display` (`Fraunces`) únicamente en `<h1>`, títulos Hero, microlección, login y citas de evidencia.
- Mantener `tabular-nums` en todo conteo, porcentaje, puntaje, índice de navegación y tabla.
- Marcar visualmente los bloques predictivos con `.nexo-estimated-card` (`border-dashed`) y etiqueta explícita `Estimado`.
- Usar tokens CSS adaptativos (`bg-nexo-*`, `text-slate-*`, `bg-*-50/100`) y validar `theme-contrast-wcag.test.mjs`.
- Diseñar y verificar vistas nuevas tanto en escritorio (`1440×900`) como en móvil (`390×844`).

**Evitar (Don't):**
- Nunca usar `Fraunces` en botones, pestañas, inputs, etiquetas de estado o celdas de tabla.
- Nunca aplicar `focus:bg-white`, `text-slate-400`, `from-brand-900`, `bg-teal-600` ni hexes heredados fuera de `globals.css`.
- Nunca aplicar `backdrop-blur` sobre contenedores largos de lectura ni sobre tablas de datos.
- Nunca presentar `P(R=1)` o una estimación del modelo como certeza de olvido.
- Nunca hardcodear copy ni iconos de una sola asignatura en componentes compartidos.
