import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(__dirname, "..");
const css = fs.readFileSync(path.join(srcRoot, "app/globals.css"), "utf8");

const THEMES = ["sinapsis", "editorial", "botanico", "prisma"];

function parseBlockVars(selectorRegex) {
  const vars = {};
  let match;
  const re = new RegExp(selectorRegex.source, "g");
  while ((match = re.exec(css)) !== null) {
    const body = match[1];
    const propRe = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
    let prop;
    while ((prop = propRe.exec(body)) !== null) {
      vars[prop[1]] = prop[2].trim();
    }
  }
  return vars;
}

function resolveColor(token, vars, depth = 0) {
  assert.ok(depth < 8, `Circular CSS variable reference for ${token}`);
  const raw = token.startsWith("--") ? vars[token] : token;
  assert.ok(raw, `Missing CSS variable/value: ${token}`);

  const varMatch = raw.match(/^var\((--[a-z0-9-]+)\)$/i);
  if (varMatch) {
    return resolveColor(varMatch[1], vars, depth + 1);
  }
  const hexMatch = raw.match(/^#([0-9a-f]{6})$/i);
  if (hexMatch) {
    const h = hexMatch[1];
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
  }
  const rgbTriplet = raw.match(/^(\d+)\s+(\d+)\s+(\d+)$/);
  if (rgbTriplet) {
    return [
      Number(rgbTriplet[1]),
      Number(rgbTriplet[2]),
      Number(rgbTriplet[3]),
    ];
  }
  throw new Error(`Unsupported CSS color format for ${token}: ${raw}`);
}

function composite(fg, bg, alpha) {
  return [
    Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
    Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
    Math.round(fg[2] * alpha + bg[2] * (1 - alpha)),
  ];
}

function relativeLuminance([r, g, b]) {
  const linear = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(c1, c2) {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function getThemeVars(themeId, mode) {
  const baseLight = parseBlockVars(/:root,\s*\[data-nexo-theme="sinapsis"\]\s*\{([^}]*)\}/);
  const lightTheme =
    themeId === "sinapsis"
      ? {}
      : parseBlockVars(
          new RegExp(`(?:^|\\n)\\s*\\[data-nexo-theme="${themeId}"\\]\\s*\\{([^}]*)\\}`),
        );
  if (mode === "light") {
    return { ...baseLight, ...lightTheme };
  }
  const baseDark = parseBlockVars(/html\.dark\s*\{([^}]*)\}/);
  const darkSinapsis = parseBlockVars(
    /html\.dark,\s*html\.dark\[data-nexo-theme="sinapsis"\]\s*\{([^}]*)\}/,
  );
  const darkTheme =
    themeId === "sinapsis"
      ? darkSinapsis
      : parseBlockVars(
          new RegExp(`html\\.dark\\[data-nexo-theme="${themeId}"\\]\\s*\\{([^}]*)\\}`),
        );
  return { ...baseLight, ...lightTheme, ...baseDark, ...darkSinapsis, ...darkTheme };
}

function walkTsxFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "tests" || entry.name === "node_modules") continue;
      out.push(...walkTsxFiles(full));
    } else if (/\.(?:ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const WHITE = [255, 255, 255];
const SLATE_950 = [15, 23, 42];

test("WCAG 2.1 AA core token contrast across all 4 themes × light & dark modes", () => {
  for (const theme of THEMES) {
    for (const mode of ["light", "dark"]) {
      const vars = getThemeVars(theme, mode);
      const label = `${theme}/${mode}`;

      const primary = resolveColor("--nexo-primary-rgb", vars);
      const primaryHover = resolveColor("--nexo-primary-hover-rgb", vars);
      const primaryText = resolveColor("--nexo-primary-text-rgb", vars);
      const sidebar = resolveColor("--nexo-sidebar-rgb", vars);
      const sidebarAccent = resolveColor("--nexo-sidebar-accent-rgb", vars);
      const spark = resolveColor("--nexo-spark-rgb", vars);
      const surface = resolveColor("--nexo-surface-rgb", vars);
      const card = resolveColor("--nexo-card-rgb", vars);
      const elevated = resolveColor("--nexo-elevated-rgb", vars);
      const brand50 = resolveColor("--nexo-brand-50", vars);
      const brand100 = resolveColor("--nexo-brand-100", vars);
      const aiStart = resolveColor("--nexo-ai-start", vars);
      const aiMid = resolveColor("--nexo-ai-mid", vars);
      const aiEnd = resolveColor("--nexo-ai-end", vars);

      const assertAA = (name, fg, bg, min = 4.5) => {
        const ratio = contrastRatio(fg, bg);
        assert.ok(
          ratio >= min,
          `[${label}] ${name} contrast ${ratio.toFixed(2)}:1 < ${min}:1`,
        );
      };

      assertAA("white on primary", WHITE, primary);
      assertAA("white on primary-hover", WHITE, primaryHover);
      assertAA("white on ai-start", WHITE, aiStart);
      assertAA("white on ai-mid", WHITE, aiMid);
      assertAA("white on ai-end", WHITE, aiEnd);
      assertAA("slate-950 on spark", SLATE_950, spark);
      assertAA("sidebar on sidebar-accent", sidebar, sidebarAccent);
      assertAA("sidebar-accent on sidebar", sidebarAccent, sidebar);

      assertAA("primary-text on surface", primaryText, surface);
      assertAA("primary-text on card", primaryText, card);
      assertAA("primary-text on elevated", primaryText, elevated);
      assertAA("primary-text on brand-50", primaryText, brand50);
      assertAA("primary-text on brand-100", primaryText, brand100);

      if (mode === "light") {
        assertAA(
          "brand-600 on card",
          resolveColor("--nexo-brand-600", vars),
          card,
        );
        assertAA(
          "brand-700 on brand-50",
          resolveColor("--nexo-brand-700", vars),
          brand50,
        );
        assertAA(
          "brand-800 on brand-100",
          resolveColor("--nexo-brand-800", vars),
          brand100,
        );
      } else {
        const muted = resolveColor("--nexo-dark-muted", vars);
        const hover = resolveColor("--nexo-dark-hover", vars);
        const ring = resolveColor("--nexo-ring-rgb", vars);
        const borderBase = resolveColor("--nexo-dark-border", vars);

        // SC 1.4.11 non-text UI contrast >= 3.0:1
        assertAA("ring on dark card", ring, card, 3.0);
        assertAA("ring on dark elevated", ring, elevated, 3.0);
        assertAA("progress indicator (ring) on muted track", ring, muted, 3.0);
        assertAA(
          "control border (0.62) on card",
          composite(borderBase, card, 0.62),
          card,
          3.0,
        );
        assertAA(
          "control border (0.62) on elevated",
          composite(borderBase, elevated, 0.62),
          elevated,
          3.0,
        );

        // Dark slate typography >= 4.5:1 on all elevation tiers
        const slateMap = [
          ["slate-900", "#f1f5f9", [surface, card, elevated, muted, hover]],
          ["slate-800", "#e2e8f0", [surface, card, elevated, muted, hover]],
          ["slate-700", "#cbd5e1", [surface, card, elevated, muted, hover]],
          ["slate-600", "#b6c3d6", [surface, card, elevated, muted, hover]],
          ["slate-500", "#a6b4c9", [surface, card, elevated, muted, hover]],
        ];
        for (const [textName, hex, bgs] of slateMap) {
          const fg = resolveColor(hex, vars);
          bgs.forEach((bg, idx) => {
            assertAA(`${textName} on dark tier ${idx}`, fg, bg, 4.5);
          });
        }

        // All 10 dark semantic hue pairs >= 4.5:1 on both 50 and 100 tint surfaces
        const semanticHues = {
          emerald: "#6ee7b7",
          amber: "#fcd34d",
          rose: "#fda4af",
          red: "#fda4af",
          sky: "#7dd3fc",
          blue: "#7dd3fc",
          indigo: "#c4b5fd",
          violet: "#c4b5fd",
          purple: "#c4b5fd",
          orange: "#fdba74",
        };
        for (const [hue, hex] of Object.entries(semanticHues)) {
          const fg = resolveColor(hex, vars);
          assertAA(
            `${hue} text on tint-${hue}-50`,
            fg,
            resolveColor(`--nexo-tint-${hue}-50`, vars),
          );
          assertAA(
            `${hue} text on tint-${hue}-100`,
            fg,
            resolveColor(`--nexo-tint-${hue}-100`, vars),
          );
        }
      }
    }
  }
});

test("Zero inverted brand/teal or hardcoded light-mode contrast anti-patterns in TSX", () => {
  const forbiddenPatterns = [
    { re: /\bfrom-brand-900\b/, label: "from-brand-900 (inverts to white in dark mode)" },
    { re: /\bfrom-teal-900\b/, label: "from-teal-900 (inverts to white in dark mode)" },
    { re: /\bbg-teal-600\b/, label: "bg-teal-600 (inverts to light pastel in dark mode)" },
    { re: /\btext-teal-(?:50|100|200)\b/, label: "text-teal-50/100/200 (inverts dark in dark mode)" },
    { re: /\bbg-\[#f0fdfa\]/, label: "hardcoded bg-[#f0fdfa]" },
    { re: /\bbg-\[#edf8f5\]/, label: "hardcoded bg-[#edf8f5]" },
    { re: /\bbg-\[#d1fae5\]/, label: "hardcoded bg-[#d1fae5]" },
    { re: /\btext-\[#134e4a\]/, label: "hardcoded text-[#134e4a]" },
    { re: /\bbg-\[#072422\]/, label: "hardcoded bg-[#072422]" },
    { re: /hover:bg-\[#52c7b8\]|hover:bg-\[#52c4b5\]/, label: "hardcoded legacy teal hover" },
    { re: /\bfocus:bg-white\b/, label: "focus:bg-white (turns dark input white on focus)" },
  ];

  const files = walkTsxFiles(srcRoot);
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    const rel = path.relative(srcRoot, file);
    for (const { re, label } of forbiddenPatterns) {
      assert.doesNotMatch(content, re, `Found ${label} in ${rel}`);
    }
  }
});
