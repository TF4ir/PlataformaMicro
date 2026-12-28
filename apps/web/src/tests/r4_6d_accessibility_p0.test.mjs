/**
 * R4.6D Phase 0 Accessibility & HTML Semantics Verification (P0 Only):
 * - Zero nested <Link><Button> or <Button><Link> without asChild
 * - Button primitive implements `asChild` and defaults `type="button"`
 * - Every `role="tablist"` pairs with `aria-controls` and `role="tabpanel"`
 * - Every <label> is explicitly associated via htmlFor or wraps a control
 * - Zero raw <button> without explicit `type=`; zero low-contrast `text-slate-400`
 * - Sidebar `aria-current` + AA white active text; AppShell skip-link `#main-content`
 * - Pure unit coverage for tab keyboard nav and modal focus trap / Escape helpers
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  getNextTrapFocusIndex,
  getTabElementIds,
  resolveTabKeyboardNavigation,
  shouldCloseDialogOnKeyDown,
} from "../lib/a11y.ts";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(TEST_DIR, "..");

function collectTsxFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectTsxFiles(full));
    } else if (entry.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

describe("R4.6D Fase 0: Verificación estática de contratos P0 en apps/web/src", () => {
  const tsxFiles = collectTsxFiles(SRC_ROOT);

  test("1. Cero anidamientos <Link><Button> o <Button><Link> sin asChild", () => {
    for (const file of tsxFiles) {
      const rel = path.relative(SRC_ROOT, file);
      const code = readFileSync(file, "utf8");
      assert.doesNotMatch(
        code,
        /<Link\b[^>]*>\s*<Button\b/,
        `HTML inválido <Link><Button> detectado en ${rel}`
      );
      for (const m of code.matchAll(/<Button([^>]*)>\s*<Link\b/g)) {
        assert.match(
          m[1],
          /\basChild\b/,
          `<Button><Link> sin asChild detectado en ${rel}`
        );
      }
    }
  });

  test("2. Button implementa asChild real mediante Slot y type='button' por defecto", () => {
    const btnSrc = readFileSync(path.join(SRC_ROOT, "components/ui/button.tsx"), "utf8");
    assert.match(btnSrc, /\basChild\s*=\s*false/);
    assert.match(btnSrc, /if\s*\(\s*asChild\s*\)/);
    assert.match(btnSrc, /React\.cloneElement/);
    assert.match(btnSrc, /type=\{type\s*\?\?\s*"button"\}/);
  });

  test("3. Todos los role='tablist' tienen aria-controls, tabIndex roving y role='tabpanel'", () => {
    const filesWithTablist = tsxFiles.filter((f) =>
      readFileSync(f, "utf8").includes('role="tablist"')
    );
    assert.equal(filesWithTablist.length, 4);

    for (const file of filesWithTablist) {
      const rel = path.relative(SRC_ROOT, file);
      const code = readFileSync(file, "utf8");
      assert.match(code, /role="tabpanel"/, `Falta role="tabpanel" en ${rel}`);
      assert.match(code, /aria-controls=/, `Falta aria-controls en ${rel}`);
      assert.match(code, /aria-labelledby=/, `Falta aria-labelledby en ${rel}`);
      assert.match(code, /resolveTabKeyboardNavigation/, `Falta teclado en ${rel}`);
    }
  });

  test("4. Todas las etiquetas <label> están asociadas, todos los <button> tienen type y no queda text-slate-400", () => {
    for (const file of tsxFiles) {
      const rel = path.relative(SRC_ROOT, file);
      const code = readFileSync(file, "utf8");

      assert.doesNotMatch(code, /text-slate-400/, `Contraste insuficiente text-slate-400 en ${rel}`);

      for (const m of code.matchAll(/<label\b([^>]*)>([\s\S]*?)<\/label>/g)) {
        const hasHtmlFor = /\bhtmlFor\s*=/.test(m[1]);
        const wrapsControl = /<(input|select|textarea)\b/.test(m[2]);
        assert.ok(hasHtmlFor || wrapsControl, `<label> sin asociar en ${rel}`);
      }

      const lines = code.split("\n");
      for (const m of code.matchAll(/<button\b([^>]*)>/g)) {
        const lineNum = code.slice(0, m.index).split("\n").length;
        // Skip prose comment examples inside button.tsx JSDoc
        if (rel === "components/ui/button.tsx" && lines[lineNum - 1].trim().startsWith("*")) {
          continue;
        }
        assert.match(m[1], /\btype\s*=/, `<button> sin atributo type en ${rel}:${lineNum}`);
      }
    }
  });

  test("5. Sidebar usa aria-current y texto blanco AA; AppShell expone skip-link a #main-content", () => {
    const sidebarSrc = readFileSync(path.join(SRC_ROOT, "components/layout/sidebar.tsx"), "utf8");
    assert.match(sidebarSrc, /aria-current=\{isActive \? "page" : undefined\}/);
    assert.match(sidebarSrc, /bg-nexo-primary text-white/);

    const shellSrc = readFileSync(path.join(SRC_ROOT, "components/layout/app-shell.tsx"), "utf8");
    assert.match(shellSrc, /href="#main-content"/);
    assert.match(shellSrc, /Saltar al contenido principal/);
    assert.match(shellSrc, /id="main-content"/);
    assert.match(shellSrc, /tabIndex=\{-1\}/);
  });

  test("6. Todos los diálogos usan AccessibleModal con role='dialog', aria-modal, aria-labelledby y Escape", () => {
    const modalSrc = readFileSync(path.join(SRC_ROOT, "components/ui/modal.tsx"), "utf8");
    assert.match(modalSrc, /role="dialog"/);
    assert.match(modalSrc, /aria-modal="true"/);
    assert.match(modalSrc, /aria-labelledby=\{labelledBy\}/);
    assert.match(modalSrc, /shouldCloseDialogOnKeyDown/);
    assert.match(modalSrc, /getNextTrapFocusIndex/);

    for (const rel of [
      "app/teacher/questions/components/GenerateQuestionsModal.tsx",
      "app/teacher/questions/components/ManualQuestionModal.tsx",
      "app/teacher/questions/components/QuestionEditorModal.tsx",
      "app/teacher/questions/components/RejectReasonDialog.tsx",
      "components/teacher/microcontent-preview-modal.tsx",
      "app/teacher/microcontents/page.tsx",
      "app/teacher/activities/page.tsx",
      "app/teacher/courses/page.tsx",
    ]) {
      const src = readFileSync(path.join(SRC_ROOT, rel), "utf8");
      assert.match(src, /AccessibleModal/, `Falta AccessibleModal en ${rel}`);
    }
  });
});

describe("R4.6D Fase 0: Helpers puros de navegación por teclado y focus trap", () => {
  const sampleTabs = [{ id: "a" }, { id: "b" }, { id: "c" }];

  test("7. resolveTabKeyboardNavigation navega con ArrowLeft, ArrowRight, Home y End", () => {
    assert.deepEqual(
      resolveTabKeyboardNavigation({ key: "ArrowRight", tabs: sampleTabs, currentTabId: "a" }),
      { nextTabId: "b", shouldPreventDefault: true }
    );
    assert.deepEqual(
      resolveTabKeyboardNavigation({ key: "ArrowRight", tabs: sampleTabs, currentTabId: "c" }),
      { nextTabId: "a", shouldPreventDefault: true }
    );
    assert.deepEqual(
      resolveTabKeyboardNavigation({ key: "ArrowLeft", tabs: sampleTabs, currentTabId: "a" }),
      { nextTabId: "c", shouldPreventDefault: true }
    );
    assert.deepEqual(
      resolveTabKeyboardNavigation({ key: "Home", tabs: sampleTabs, currentTabId: "c" }),
      { nextTabId: "a", shouldPreventDefault: true }
    );
    assert.deepEqual(
      resolveTabKeyboardNavigation({ key: "End", tabs: sampleTabs, currentTabId: "a" }),
      { nextTabId: "c", shouldPreventDefault: true }
    );
    assert.deepEqual(
      resolveTabKeyboardNavigation({ key: "Enter", tabs: sampleTabs, currentTabId: "a" }),
      { nextTabId: null, shouldPreventDefault: false }
    );
    assert.deepEqual(getTabElementIds("reports", "performance"), {
      tabDomId: "reports-tab-performance",
      panelDomId: "reports-panel-performance",
    });
  });

  test("8. getNextTrapFocusIndex envuelve Tab/Shift+Tab dentro del modal y Escape respeta bloqueo", () => {
    assert.equal(getNextTrapFocusIndex({ count: 4, activeIndex: 3, shiftKey: false }), 0);
    assert.equal(getNextTrapFocusIndex({ count: 4, activeIndex: 0, shiftKey: true }), 3);
    assert.equal(getNextTrapFocusIndex({ count: 4, activeIndex: 1, shiftKey: false }), null);
    assert.equal(getNextTrapFocusIndex({ count: 0, activeIndex: 0, shiftKey: false }), null);

    assert.equal(shouldCloseDialogOnKeyDown("Escape", false), true);
    assert.equal(shouldCloseDialogOnKeyDown("Escape", true), false);
    assert.equal(shouldCloseDialogOnKeyDown("Enter", false), false);
  });
});
