import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_NEXO_COLOR_MODE,
  DEFAULT_NEXO_THEME,
  NEXO_COLOR_MODE_STORAGE_KEY,
  NEXO_THEMES,
  NEXO_THEME_STORAGE_KEY,
  computeEffectiveColorMode,
  getNexoThemeById,
  resolveNexoColorMode,
  resolveNexoTheme,
} from "../lib/theme/nexo-themes.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(__dirname, "..");
const webRoot = path.resolve(srcRoot, "..");

function walkCodeFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "tests" || entry.name === "node_modules") continue;
      out.push(...walkCodeFiles(full));
    } else if (/\.(?:ts|tsx|css|js|mjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

test("NEXO_THEMES exposes 4 curated themes with sinapsis as default and darkSwatches", () => {
  assert.equal(DEFAULT_NEXO_THEME, "sinapsis");
  assert.equal(DEFAULT_NEXO_COLOR_MODE, "light");
  assert.equal(NEXO_THEME_STORAGE_KEY, "nexo_theme");
  assert.equal(NEXO_COLOR_MODE_STORAGE_KEY, "nexo_color_mode");
  assert.deepEqual(
    NEXO_THEMES.map((t) => t.id),
    ["sinapsis", "editorial", "botanico", "prisma"],
  );
  for (const theme of NEXO_THEMES) {
    assert.ok(theme.darkThemeColor.startsWith("#"));
    assert.ok(theme.darkSwatches.surface.startsWith("#"));
    assert.ok(theme.darkSwatches.primary.startsWith("#"));
  }
  const def = getNexoThemeById("sinapsis");
  assert.equal(def.isDefault, true);
  assert.equal(def.swatches.primary, "#4338CA");
});

test("resolveNexoTheme and resolveNexoColorMode fall back safely on untrusted values", () => {
  assert.equal(resolveNexoTheme("editorial"), "editorial");
  assert.equal(resolveNexoTheme("botanico"), "botanico");
  assert.equal(resolveNexoTheme("prisma"), "prisma");
  assert.equal(resolveNexoTheme(null), "sinapsis");
  assert.equal(resolveNexoTheme(""), "sinapsis");
  assert.equal(resolveNexoTheme("__proto__"), "sinapsis");
  assert.equal(resolveNexoTheme("<script>alert(1)</script>"), "sinapsis");

  assert.equal(resolveNexoColorMode("dark"), "dark");
  assert.equal(resolveNexoColorMode("light"), "light");
  assert.equal(resolveNexoColorMode("system"), "system");
  assert.equal(resolveNexoColorMode(null), "light");
  assert.equal(resolveNexoColorMode("evil"), "light");

  assert.equal(computeEffectiveColorMode("light", true), "light");
  assert.equal(computeEffectiveColorMode("dark", false), "dark");
  assert.equal(computeEffectiveColorMode("system", true), "dark");
  assert.equal(computeEffectiveColorMode("system", false), "light");
});

test("globals.css defines light & calibrated dark tokens for all 4 themes plus chart & contrast guards", () => {
  const css = fs.readFileSync(path.join(srcRoot, "app/globals.css"), "utf8");
  for (const id of ["sinapsis", "editorial", "botanico", "prisma"]) {
    assert.match(css, new RegExp(`\\[data-nexo-theme="${id}"\\]`));
    assert.match(css, new RegExp(`html\\.dark\\[data-nexo-theme="${id}"\\]`));
  }
  for (const token of [
    "--nexo-primary-rgb:",
    "--nexo-primary-text-rgb:",
    "--nexo-sidebar-rgb:",
    "--nexo-surface-rgb:",
    "--nexo-spark-rgb:",
    "--nexo-brand-50:",
    "--nexo-brand-900:",
    "--nexo-ai-start:",
    "--nexo-chart-grid:",
    "--nexo-chart-tick:",
    "--nexo-chart-tooltip-bg:",
    "--nexo-scrollbar-thumb:",
  ]) {
    assert.ok(css.includes(token), `Missing token ${token} in globals.css`);
  }
  // Contrast protection guards on bright solid pills/avatars
  assert.match(css, /html\.dark \.bg-nexo-spark/);
  assert.match(css, /html\.dark \.bg-nexo-sidebar-accent/);
});

test("static nexo-theme-init.js handles theme and color mode without eval/innerHTML", () => {
  const initScript = fs.readFileSync(
    path.join(webRoot, "public/nexo-theme-init.js"),
    "utf8",
  );
  for (const id of ["sinapsis", "editorial", "botanico", "prisma"]) {
    assert.ok(initScript.includes(id), `Missing ${id} in nexo-theme-init.js`);
  }
  assert.match(initScript, /nexo_color_mode/);
  assert.match(initScript, /prefers-color-scheme:\s*dark/);
  assert.match(initScript, /colorScheme/);
  assert.doesNotMatch(initScript, /\beval\s*\(|innerHTML|new\s+Function/);
});

test("NexoLogo nodal N mark replaces Sparkles in navigation and auth", () => {
  const logoSrc = fs.readFileSync(
    path.join(srcRoot, "components/brand/nexo-logo.tsx"),
    "utf8",
  );
  assert.match(logoSrc, /M14 34V14L34 34V14/);
  assert.match(logoSrc, /--nexo-spark-rgb/);

  for (const rel of [
    "components/layout/sidebar.tsx",
    "components/layout/header.tsx",
    "app/(auth)/login/page.tsx",
    "components/auth/solar-system-orbit.tsx",
    "app/(auth)/recovery/page.tsx",
  ]) {
    const code = fs.readFileSync(path.join(srcRoot, rel), "utf8");
    assert.match(code, /NexoLogo/, `Missing NexoLogo in ${rel}`);
  }
});

test("Theme customizer lives exclusively in Header with Claro/Oscuro/Sistema (removed from Dashboard)", () => {
  const headerSrc = fs.readFileSync(
    path.join(srcRoot, "components/layout/header.tsx"),
    "utf8",
  );
  assert.match(headerSrc, /ThemeSwitcherPopover/);

  const customizerSrc = fs.readFileSync(
    path.join(srcRoot, "components/theme/theme-customizer.tsx"),
    "utf8",
  );
  assert.match(customizerSrc, /Claro/);
  assert.match(customizerSrc, /Oscuro/);
  assert.match(customizerSrc, /Sistema/);
  assert.doesNotMatch(customizerSrc, /StudentThemeQuickBar/);

  const dashSrc = fs.readFileSync(
    path.join(srcRoot, "app/(student)/dashboard/page.tsx"),
    "utf8",
  );
  assert.doesNotMatch(dashSrc, /StudentThemeQuickBar/);
  assert.doesNotMatch(dashSrc, /Tu estilo/);
});

test("All Recharts pages use theme-aware CSS variables for grids, ticks, and tooltips", () => {
  for (const rel of [
    "app/(student)/progress/page.tsx",
    "app/teacher/students/[id]/page.tsx",
    "app/teacher/reports/page.tsx",
  ]) {
    const code = fs.readFileSync(path.join(srcRoot, rel), "utf8");
    assert.match(code, /var\(--nexo-chart-grid\)/, `Missing chart grid var in ${rel}`);
    assert.match(code, /var\(--nexo-chart-tooltip-bg\)/, `Missing chart tooltip var in ${rel}`);
    assert.doesNotMatch(code, /stroke="#f1f5f9"/, `Hardcoded light grid left in ${rel}`);
  }
});

test("Zero legacy hardcoded teal hexes and zero dangerouslySetInnerHTML remain in apps/web/src", () => {
  const legacyHexRe =
    /#0B2D34|#0A635F|#123E45|#072428|#69D7C9|#39BEAD|#65D7C9|#084F4C|#0f766e|#115e59|#0d9488/i;
  const files = walkCodeFiles(srcRoot);
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(
      content,
      /dangerouslySetInnerHTML/,
      `dangerouslySetInnerHTML found in ${file}`,
    );
    // globals.css holds the intentional prisma AI gradient end color (#0D9488)
    if (file.endsWith("globals.css")) continue;
    assert.doesNotMatch(
      content,
      legacyHexRe,
      `Legacy hardcoded teal hex found in ${file}`,
    );
  }
});
