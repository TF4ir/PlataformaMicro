import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(srcRoot, "../../..");

function walkCodeFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "tests" || entry.name === "node_modules") continue;
      out.push(...walkCodeFiles(full));
    } else if (/\.(?:ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

test("DESIGN.md exists and codifies Nexo Cuaderno Sináptico (Option 1)", () => {
  const designMdPath = path.join(repoRoot, "DESIGN.md");
  assert.ok(fs.existsSync(designMdPath), "DESIGN.md must exist at repo root");
  const content = fs.readFileSync(designMdPath, "utf8");
  assert.match(content, /^---\s*\nversion:\s*alpha/m);
  assert.match(content, /Cuaderno Sináptico/);
  assert.match(content, /Plus Jakarta Sans/);
  assert.match(content, /Inter/);
  assert.match(content, /sinapsis-light/);
  assert.match(content, /editorial-dark/);
  assert.match(content, /botanico-dark/);
  assert.match(content, /prisma-dark/);
  assert.match(content, /Observado/);
  assert.match(content, /Estimado/);
  assert.match(content, /#F8FAFF/);
  assert.doesNotMatch(content, /Fraunces/);
});

test("layout.tsx and tailwind.config.ts wire Plus Jakarta Sans and Inter via next/font/google", () => {
  const layout = fs.readFileSync(path.join(srcRoot, "app/layout.tsx"), "utf8");
  assert.match(
    layout,
    /import\s+\{\s*Inter,\s*Plus_Jakarta_Sans\s*\}\s+from\s+"next\/font\/google"/
  );
  assert.match(layout, /variable:\s*"--font-sans"/);
  assert.match(layout, /variable:\s*"--font-display"/);
  assert.match(layout, /\$\{inter\.variable\}\s+\$\{plusJakartaSans\.variable\}/);
  assert.match(layout, /colorScheme:\s*"light dark"/);
  assert.doesNotMatch(layout, /Fraunces/);

  const tailwindCfg = fs.readFileSync(
    path.join(srcRoot, "../tailwind.config.ts"),
    "utf8"
  );
  assert.match(tailwindCfg, /--font-sans/);
  assert.match(tailwindCfg, /--font-display/);
});

test("globals.css implements crisp #F8FAFF canvas, harmonized theme undertones, modern typography, and Observed vs Estimated classes", () => {
  const css = fs.readFileSync(path.join(srcRoot, "app/globals.css"), "utf8");
  assert.match(css, /--nexo-surface-rgb:\s*248 250 255;/);
  assert.match(css, /--nexo-elevated-rgb:\s*243 246 252;/);
  assert.match(css, /--nexo-muted-rgb:\s*238 242 249;/);
  assert.match(css, /--nexo-elevated-rgb:\s*247 243 236;/);
  assert.match(css, /--nexo-elevated-rgb:\s*240 248 244;/);
  assert.match(css, /--nexo-elevated-rgb:\s*245 243 250;/);
  assert.match(css, /--radius:\s*0\.5rem;/);
  assert.match(css, /scroll-padding-top:\s*4\.5rem;/);
  assert.match(css, /scrollbar-gutter:\s*stable;/);
  assert.match(css, /text-wrap:\s*balance;/);
  assert.match(css, /text-wrap:\s*pretty;/);
  assert.match(css, /\.nexo-glass-header\s*\{/);
  assert.match(css, /\.nexo-specular-surface\s*\{/);
  assert.match(css, /\.nexo-observed-card\s*\{/);
  assert.match(css, /\.nexo-estimated-card\s*\{/);
  assert.match(css, /@supports not \(scrollbar-color:\s*auto\)/);
  assert.doesNotMatch(
    css,
    /font-family:\s*system-ui,\s*-apple-system,\s*BlinkMacSystemFont/
  );
});

test("sidebar.tsx preserves clean Option 1 chrome without chromatic clashes", () => {
  const sidebar = fs.readFileSync(
    path.join(srcRoot, "components/layout/sidebar.tsx"),
    "utf8"
  );
  assert.match(sidebar, /bg-nexo-primary text-white/);
  assert.match(sidebar, /font-display/);
  // Spark reserved for active review badge, NOT glued as a vertical bar on active nav item
  assert.doesNotMatch(sidebar, /w-\[3px\] rounded-r-full bg-nexo-spark/);
  assert.doesNotMatch(sidebar, /bg-amber-950/);
  assert.doesNotMatch(sidebar, /bg-rose-950/);
  // Sequential teacher steps remain numbered
  assert.match(sidebar, /indexLabel:\s*"01"/);
  assert.match(sidebar, /indexLabel:\s*"04"/);
});

test("Zero clashing semantic-plus-brand gradients remain in TSX", () => {
  const clashRe =
    /from-(?:emerald|sky|amber|rose)-50[^\n"]*to-teal-50|from-teal-50[^\n"]*to-(?:emerald|sky|amber|rose)-50/;
  for (const file of walkCodeFiles(srcRoot)) {
    const content = fs.readFileSync(file, "utf8");
    const rel = path.relative(srcRoot, file);
    assert.doesNotMatch(
      content,
      clashRe,
      `Found semantic+brand bicolor gradient clash in ${rel}`
    );
  }
});

test("Teacher and student primary screens exclude thesis/research jargon", () => {
  const forbiddenRe =
    /SampleRigorBanner|SampleRigorCompactBadge|Muestra observada|Muestra pequeña|Muestra del reporte|HE1,\s*HE2|O₀\s*\/\s*O₁\s*\/\s*O₂|Ley N\.°\s*29733|rigor muestral/;
  const views = [
    "app/(student)/dashboard/page.tsx",
    "app/(student)/progress/page.tsx",
    "app/(student)/courses/page.tsx",
    "app/(student)/recommendations/page.tsx",
    "app/teacher/dashboard/page.tsx",
    "app/teacher/students/page.tsx",
    "app/teacher/students/[id]/page.tsx",
    "app/teacher/reports/page.tsx",
    "app/teacher/activities/page.tsx",
    "app/teacher/courses/page.tsx",
  ];
  for (const rel of views) {
    const content = fs.readFileSync(path.join(srcRoot, rel), "utf8");
    assert.doesNotMatch(
      content,
      forbiddenRe,
      `Found thesis/research jargon in ${rel}`
    );
  }
});
