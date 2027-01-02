import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(srcRoot, "../../..");

test("DESIGN.md exists and codifies the Nexo Swiss Academic hybrid spec", () => {
  const designMdPath = path.join(repoRoot, "DESIGN.md");
  assert.ok(fs.existsSync(designMdPath), "DESIGN.md must exist at repo root");
  const content = fs.readFileSync(designMdPath, "utf8");
  assert.match(content, /^---\s*\nversion:\s*alpha/m);
  assert.match(content, /Fraunces/);
  assert.match(content, /Inter/);
  assert.match(content, /sinapsis-light/);
  assert.match(content, /editorial-dark/);
  assert.match(content, /botanico-dark/);
  assert.match(content, /prisma-dark/);
  assert.match(content, /Observado/);
  assert.match(content, /Estimado/);
  assert.match(content, /#FAF9F6/);
});

test("layout.tsx and tailwind.config.ts wire Fraunces and Inter via next/font/google", () => {
  const layout = fs.readFileSync(path.join(srcRoot, "app/layout.tsx"), "utf8");
  assert.match(layout, /import\s+\{\s*Fraunces,\s*Inter\s*\}\s+from\s+"next\/font\/google"/);
  assert.match(layout, /variable:\s*"--font-sans"/);
  assert.match(layout, /variable:\s*"--font-display"/);
  assert.match(layout, /\$\{inter\.variable\}\s+\$\{fraunces\.variable\}/);
  assert.match(layout, /colorScheme:\s*"light dark"/);

  const tailwindCfg = fs.readFileSync(
    path.join(srcRoot, "../tailwind.config.ts"),
    "utf8"
  );
  assert.match(tailwindCfg, /--font-sans/);
  assert.match(tailwindCfg, /--font-display/);
});

test("globals.css implements Swiss Academic paper surface, modern CSS typography, glass header, and Observed vs Estimated classes", () => {
  const css = fs.readFileSync(path.join(srcRoot, "app/globals.css"), "utf8");
  assert.match(css, /--nexo-surface-rgb:\s*250 249 246;/);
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

test("sidebar.tsx implements Swiss index numbers and left coral spark indicator without removing AA contract", () => {
  const sidebar = fs.readFileSync(
    path.join(srcRoot, "components/layout/sidebar.tsx"),
    "utf8"
  );
  assert.match(sidebar, /bg-nexo-spark/);
  assert.match(sidebar, /indexLabel:\s*"01"/);
  assert.match(sidebar, /indexLabel:\s*"02"/);
  assert.match(sidebar, /bg-nexo-primary text-white/);
  assert.match(sidebar, /font-display/);
});
