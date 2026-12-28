import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_NEXO_THEME,
  NEXO_THEMES,
  NEXO_THEME_STORAGE_KEY,
  getNexoThemeById,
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

test("NEXO_THEMES exposes 4 curated themes with sinapsis as default", () => {
  assert.equal(DEFAULT_NEXO_THEME, "sinapsis");
  assert.equal(NEXO_THEME_STORAGE_KEY, "nexo_theme");
  assert.deepEqual(
    NEXO_THEMES.map((t) => t.id),
    ["sinapsis", "editorial", "botanico", "prisma"],
  );
  const def = getNexoThemeById("sinapsis");
  assert.equal(def.isDefault, true);
  assert.equal(def.swatches.primary, "#4338CA");
});

test("resolveNexoTheme falls back safely on unknown or untrusted values", () => {
  assert.equal(resolveNexoTheme("editorial"), "editorial");
  assert.equal(resolveNexoTheme("botanico"), "botanico");
  assert.equal(resolveNexoTheme("prisma"), "prisma");
  assert.equal(resolveNexoTheme(null), "sinapsis");
  assert.equal(resolveNexoTheme(""), "sinapsis");
  assert.equal(resolveNexoTheme("__proto__"), "sinapsis");
  assert.equal(resolveNexoTheme("<script>alert(1)</script>"), "sinapsis");
});

test("globals.css defines all 4 theme CSS variable blocks", () => {
  const css = fs.readFileSync(path.join(srcRoot, "app/globals.css"), "utf8");
  for (const id of ["sinapsis", "editorial", "botanico", "prisma"]) {
    assert.match(css, new RegExp(`\\[data-nexo-theme="${id}"\\]`));
  }
  for (const token of [
    "--nexo-primary-rgb:",
    "--nexo-sidebar-rgb:",
    "--nexo-surface-rgb:",
    "--nexo-spark-rgb:",
    "--nexo-brand-50:",
    "--nexo-brand-900:",
    "--nexo-ai-start:",
  ]) {
    assert.ok(css.includes(token), `Missing token ${token} in globals.css`);
  }
});

test("static nexo-theme-init.js allow-lists only 4 themes and has zero eval/innerHTML", () => {
  const initScript = fs.readFileSync(
    path.join(webRoot, "public/nexo-theme-init.js"),
    "utf8",
  );
  for (const id of ["sinapsis", "editorial", "botanico", "prisma"]) {
    assert.ok(initScript.includes(id), `Missing ${id} in nexo-theme-init.js`);
  }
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

test("Theme customizer is wired into Header and Student Dashboard only (not learn/quiz)", () => {
  const headerSrc = fs.readFileSync(
    path.join(srcRoot, "components/layout/header.tsx"),
    "utf8",
  );
  assert.match(headerSrc, /ThemeSwitcherPopover/);

  const dashSrc = fs.readFileSync(
    path.join(srcRoot, "app/(student)/dashboard/page.tsx"),
    "utf8",
  );
  assert.match(dashSrc, /StudentThemeQuickBar/);

  const learnSrc = fs.readFileSync(
    path.join(srcRoot, "app/(student)/learn/[id]/page.tsx"),
    "utf8",
  );
  const quizSrc = fs.readFileSync(
    path.join(srcRoot, "app/(student)/quiz/[id]/page.tsx"),
    "utf8",
  );
  assert.doesNotMatch(learnSrc, /StudentThemeQuickBar|ThemeSwitcherPopover/);
  assert.doesNotMatch(quizSrc, /StudentThemeQuickBar|ThemeSwitcherPopover/);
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
