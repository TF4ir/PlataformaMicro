/**
 * Unit tests for Phase 1 frontend helpers (study-condition.ts).
 * Verifies GC detection, server-anchored countdown timer, empathetic HE3 copy,
 * and Zod validation for teacher activity configuration.
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const helperPath = path.resolve(__dirname, "../lib/study-condition.ts");
const source = fs.readFileSync(helperPath, "utf8");
const transpiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const tempPath = path.resolve(__dirname, ".tmp-study-condition.test-loader.mjs");
fs.writeFileSync(tempPath, transpiled, "utf8");
const mod = await import(`${tempPath}?t=${Date.now()}`);
fs.unlinkSync(tempPath);

const {
  isControlStudyCondition,
  mapFeedbackPolicyLabel,
  computeRemainingSeconds,
  formatCountdownTimer,
  buildRelearningFeedbackCopy,
  teacherActivityConfigSchema,
} = mod;

test("isControlStudyCondition detects control vs experimental arms", () => {
  assert.equal(isControlStudyCondition("experimental"), false);
  assert.equal(isControlStudyCondition("control_no_platform"), true);
  assert.equal(isControlStudyCondition("control_static"), true);
  assert.equal(isControlStudyCondition(null), false);
});

test("mapFeedbackPolicyLabel distinguishes all three policies", () => {
  assert.equal(mapFeedbackPolicyLabel("immediate_with_explanation"), "Inmediata");
  assert.equal(mapFeedbackPolicyLabel("upon_completion"), "Al completar intento");
  assert.equal(mapFeedbackPolicyLabel("after_deadline"), "Después de fecha límite");
});

test("computeRemainingSeconds and formatCountdownTimer anchor to server started_at", () => {
  const startIso = "2026-12-18T15:00:00.000Z";
  const nowFiveMin = Date.parse("2026-12-18T15:05:00.000Z");
  const rem = computeRemainingSeconds(startIso, 10, nowFiveMin);
  assert.equal(rem, 300);
  assert.equal(formatCountdownTimer(rem), "05:00");

  const expired = computeRemainingSeconds(startIso, 5, nowFiveMin + 30_000);
  assert.equal(expired, 0);
  assert.equal(formatCountdownTimer(expired), "00:00");
});

test("buildRelearningFeedbackCopy stays empathetic and handles retry states", () => {
  const retryCopy = buildRelearningFeedbackCopy({
    score: 50,
    criterion: 80,
    criterionMet: false,
    attemptsUsed: 1,
    maxAttempts: 5,
    cumulativeSeconds: 120,
  });
  assert.equal(retryCopy.canRetry, true);
  assert.ok(retryCopy.ctaLabel);
  assert.ok(!/fallar|reprobar|alto riesgo de olvido/i.test(`${retryCopy.headline} ${retryCopy.description}`));

  const metCopy = buildRelearningFeedbackCopy({
    score: 90,
    criterion: 80,
    criterionMet: true,
    attemptsUsed: 2,
    maxAttempts: 5,
    cumulativeSeconds: 210,
  });
  assert.equal(metCopy.canRetry, false);
  assert.equal(metCopy.ctaLabel, null);
});

test("teacherActivityConfigSchema validates after_deadline, windows, and relearning criterion", () => {
  const missingDeadline = teacherActivityConfigSchema.safeParse({
    title: "Post-test Diferido O2",
    activity_type: "delayed_assessment",
    feedback_policy: "after_deadline",
    max_attempts: 1,
    time_limit_minutes: 20,
    available_from: "2026-12-20T10:00:00.000Z",
    available_until: null,
  });
  assert.equal(missingDeadline.success, false);

  const reversedWindow = teacherActivityConfigSchema.safeParse({
    title: "Post-test Inválido",
    activity_type: "delayed_assessment",
    feedback_policy: "after_deadline",
    max_attempts: 1,
    available_from: "2026-12-22T10:00:00.000Z",
    available_until: "2026-12-20T10:00:00.000Z",
  });
  assert.equal(reversedWindow.success, false);

  const validRelearning = teacherActivityConfigSchema.safeParse({
    title: "Reaprendizaje HE3",
    activity_type: "relearning",
    feedback_policy: "upon_completion",
    max_attempts: 10,
    time_limit_minutes: 15,
    available_from: "2026-12-28T10:00:00.000Z",
    available_until: "2026-12-29T10:00:00.000Z",
    mastery_criterion_percent: 80,
  });
  assert.equal(validRelearning.success, true);
});
