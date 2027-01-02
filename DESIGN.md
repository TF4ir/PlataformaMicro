---
version: alpha
name: "Nexo — Cuaderno Sináptico"
description: "Sistema de diseño reutilizable de Nexo basado en Opción 1 (Cuaderno Sináptico): lienzo blanco-azul cristalino #F8FAFF, tipografía geométrica Plus Jakarta Sans + Inter, separación estricta Observado vs Estimado y armonía cromática WCAG 2.1 AA en 4 temas × claro/oscuro."
---

# Nexo — Sistema de Diseño «Cuaderno Sináptico»

Dirección visual oficial de **Nexo**, plataforma web de microaprendizaje adaptativo para estudiantes de 5.° de secundaria (16–17 años) y sus docentes. Adopta **Opción 1 — Cuaderno Sináptico**: lienzo frío cristalino `#F8FAFF`, tarjetas blancas puras con filetes de `1px`, tipografía geométrica **`Plus Jakarta Sans` + `Inter`** alineada con el logotipo nodal `N`, y el contrato de evidencia **`Observado ≠ Estimado`** (borde sólido vs borde discontinuo `border-dashed`).

---

## 1. Teoría del Color y Reglas de Armonía Cromática

- **Regla 60-30-10:**
  - **60 %** superficies neutras limpias (lienzo + tarjetas opacas) con subtono idéntico al tema activo.
  - **30 %** cromo estructural (sidebar oscuro sereno, bordes de `1px`, tipografía secundaria).
  - **10 %** acento primario (`primary`) + micro-destello (`spark`) estrictamente aislado en el nodo del logo y contadores de notificación.
- **Coherencia de temperatura (cero choque de subtonos):** Nunca combinar un lienzo crema cálido (`~85°`) con cromo y neutros azul-índigo fríos (`~250°`). Cada uno de los 4 temas define sus propios `surface`, `elevated` y `muted` con subtono coherente.
- **Prevención de vibración cromática (chromostereopsis):** Prohibido pegar `spark` coral directamente sobre la píldora activa `primary` índigo. El estado activo en navegación se comunica mediante fondo sólido limpio `bg-nexo-primary text-white ring-1 ring-white/15`.
- **Cero gradientes bicolores semántico + marca:** Prohibido mezclar tonos semánticos (`emerald`, `sky`, `amber`, `rose`) con `teal-*` (alias del color de marca) en gradientes `from-*-50 to-teal-50`, ya que se vuelven incoherentes al cambiar de tema. Usar superficies opacas `bg-white` con un acento lateral sólido de `4px`.
- **Contraste figura-fondo en alertas y errores (WCAG 1.4.11):** Las tarjetas de estado/error usan fondo blanco opaco (`bg-white`), borde neutro de `1px` y acento superior `border-t-[3px] border-t-amber-500` con icono ámbar contenido, en lugar de grandes áreas amarillas lavadas.

---

## 2. Arquitectura de Marca y Matriz de 4 Temas × Claro/Oscuro

El tema predeterminado es **Sinapsis Viva (`sinapsis`)** en modo **Claro**. El selector `Tema` en la cabecera (`Header`) alterna entre 4 temas curados y 3 modos de luminosidad (`Claro`, `Oscuro`, `Sistema`).

```yaml
colors:
  sinapsis-light:
    surface: "#F8FAFF"
    card: "#FFFFFF"
    elevated: "#F3F6FC"
    muted: "#EEF2F9"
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
    elevated: "#F7F3EC"
    muted: "#F1EBE2"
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
    elevated: "#F0F8F4"
    muted: "#E6F3EC"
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
    elevated: "#F5F3FA"
    muted: "#EDEAF6"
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

| Tema | Subtono | Lienzo Claro | Superficie Oscura | Acento Primario | Destello (`spark`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Sinapsis Viva** *(predeterminado)* | Frío cristalino | `#F8FAFF` | `#0B0E1A` | `#4338CA` | `#FF7A59` |
| **Editorial Cálido** | Marfil cálido | `#FAF7F2` | `#131110` | `#B94A2C` | `#E07A2B` |
| **Pulso Botánico** | Salvia fresca | `#F4FAF7` | `#091310` | `#047857` | `#A3E635` |
| **Prisma Cinético** | Lavanda grafito | `#F9F8FC` | `#0E0B16` | `#7C3AED` | `#F59E0B` |

---

## 3. Tipografía Geométrica Estricta (2 Familias: `Plus Jakarta Sans` + `Inter`)

- **`Plus Jakarta Sans` (`--font-display` / `font-display`)** aporta claridad contemporánea alineada al logotipo nodal `N`. Se aplica en:
  1. Títulos principales `<h1>` de página y wordmark `Nexo`.
  2. Títulos de la tarjeta adaptativa destacada (`Hero` de repaso o diagnóstico).
  3. Título de la microlección en `/learn/[id]`.
  4. Titular principal de la pantalla de inicio de sesión (`/login`).
- **`Inter` (`--font-sans` / `font-sans`)** gobierna el resto de la interfaz: párrafos, botones, pestañas, etiquetas, formularios, citas documentales (en cursiva con borde izquierdo de acento), tablas docentes y métricas (`tabular-nums`).
- **Composición moderna:** `text-wrap: balance` en `h1`, `h2`, `h3`; `text-wrap: pretty` en `p` y `blockquote`; ancho de lectura de microlecciones acotado a `<= 65ch`.

```yaml
typography:
  display-hero:
    fontFamily: "Plus Jakarta Sans, system-ui, sans-serif"
    fontSize: 32px
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: -0.025em
  display-page:
    fontFamily: "Plus Jakarta Sans, system-ui, sans-serif"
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
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: 0em
```

---

## 4. Geometría, Radios y Espaciado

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

| Naturaleza del dato | Borde | Superficie | Etiqueta obligatoria | Ejemplos |
| :--- | :--- | :--- | :--- | :--- |
| **Observado** (hecho empírico) | Sólido `1px` (`border-slate-200/90`) | Opaca neutra (`bg-white` / `bg-nexo-card`) | `Observado` + muestra `n` (`resp.` / `intentos`) | Precisión observada, cuestionarios completados, distribución de cohorte |
| **Estimado** (inferencia probabilística) | Discontinuo `1px dashed` (`border-dashed`) | Levemente tintada (`indigo-50/55` claro · `indigo` tenue oscuro) | `Estimado` + aviso de solo lectura | Probabilidad de recuperación, retención proyectada, bandas del modelo |

---

## 6. Movimiento GPU y Accesibilidad (WCAG 2.1 AA)

- Solo propiedades compuestas (`transform`, `opacity`, `box-shadow`/`border-color`), hover condicionado a `@media (hover: hover) and (pointer: fine)` y respeto total a `@media (prefers-reduced-motion: reduce)`.
- Contraste de texto `>= 4.5:1` y controles/bordes/foco `>= 3.0:1` (SC 1.4.11) en los 8 pares tema × modo.
- Objetivos táctiles `>= 44px` en navegación, acciones principales y controles flotantes.
- `scroll-padding-top: 4.5rem` en `html` (WCAG 2.4.11 Focus Not Obscured bajo cabecera fija `h-16`).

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

## 7. Especificación de Componentes Clave

```yaml
components:
  sidebar-index:
    backgroundColor: "{colors.sinapsis-light.sidebar}"
    textColor: "#FFFFFF"
    rounded: "{rounded.control}"
    typography: "{typography.body-sm}"
    width: "256px"
  header-glass:
    backgroundColor: "rgba(255, 255, 255, 0.90)"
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

## 8. Checklist Do / Don't

**Hacer (Do):**
- Mantener el lienzo `#F8FAFF` en Sinapsis Claro y los subtonos armonizados `surface` / `elevated` / `muted` en los 4 temas.
- Usar `Plus Jakarta Sans` (`font-display`) en encabezados `<h1>`, wordmark y héroes; `Inter` (`font-sans tabular-nums`) en UI, citas y tablas.
- Reemplazar gradientes bicolores y alertas amarillas lavadas por tarjetas blancas opacas con acento de borde sólido (`border-l-[4px]` o `border-t-[3px]`).
- Diferenciar datos **Observados** (sólidos) de **Estimados** (`border-dashed` + etiqueta `Estimado`).
- Reservar `bg-nexo-spark` únicamente para el nodo del logo y el contador aislado de repasos.

**Evitar (Don't):**
- Nunca pegar `spark` coral directamente sobre la píldora activa `primary`.
- Nunca usar `bg-amber-950` ni `bg-rose-950` como cromo permanente sobre un sidebar índigo frío.
- Nunca mezclar `from-emerald-50` / `from-sky-50` con `to-teal-50` en gradientes.
- Nunca usar `focus:bg-white`, `text-slate-400`, `from-brand-900`, `bg-teal-600` ni hexes heredados fuera de `globals.css`.
- Nunca presentar `P(R=1)` o una estimación del modelo como certeza de olvido.
