/**
 * R4.4 Frontend Unit & UI Contract Tests:
 * - Global Student Review Announcements state & banner visibility rules
 *   (active count on sidebar badge, secondary routes visibility, non-duplication
 *   on /dashboard when !hasInProgress, never interrupting /quiz/[id] or /learn/[id],
 *   sessionStorage dismiss without backend mutation, strict empathetic copy guard)
 * - Experimental Activity Types metadata & /teacher/activities + /teacher/reports UI
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  buildReviewAnnouncementCopy,
  countActiveRecommendations,
  dismissBannerForSession,
  readBannerDismissed,
  REVIEW_BANNER_DISMISS_STORAGE_KEY,
  selectFeaturedAnnouncementRecommendation,
  shouldShowReviewAnnouncementBanner,
} from "../lib/review-announcements.ts";
import {
  containsForbiddenPedagogicalLanguage,
  mapReasonCode,
  mapRetentionBand,
} from "../lib/pedagogical-empathy.ts";
import {
  EXPERIMENTAL_ACTIVITY_TYPE_OPTIONS,
  mapActivityTypeMeta,
} from "../lib/activity-types.ts";

function source(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe("R4.4: Anuncios globales de repaso para estudiantes", () => {
  const futureExpiry = new Date(Date.now() + 86_400_000).toISOString();
  const pastExpiry = new Date(Date.now() - 86_400_000).toISOString();

  test("1. Cuenta únicamente recomendaciones activas no expiradas (pending, delivered, in_progress)", () => {
    const items = [
      { status: "pending", expires_at: futureExpiry },
      { status: "delivered", expires_at: futureExpiry },
      { status: "in_progress", expires_at: null },
      { status: "completed", expires_at: futureExpiry },
      { status: "expired", expires_at: pastExpiry },
      { status: "pending", expires_at: pastExpiry },
    ];
    assert.equal(countActiveRecommendations(items), 3);
    assert.equal(countActiveRecommendations([{ status: "completed", expires_at: null }]), 0);
  });

  test("2. Prioriza recomendaciones en progreso sobre pendientes en el banner destacado", () => {
    const recs = [
      {
        id: "rec-pending",
        status: "pending",
        priority_rank: 1,
        expires_at: futureExpiry,
        knowledge_component_name: "Fotosíntesis",
      },
      {
        id: "rec-prog",
        status: "in_progress",
        priority_rank: 2,
        expires_at: futureExpiry,
        knowledge_component_name: "Mitosis",
      },
    ];
    const featured = selectFeaturedAnnouncementRecommendation(recs);
    assert.equal(featured?.id, "rec-prog");
  });

  test("3. Reglas estrictas de visibilidad por ruta, cooldown, rol y descarte de sesión", () => {
    // Visible in secondary student routes when activeCount > 0
    for (const path of ["/courses", "/progress", "/recommendations"]) {
      assert.equal(
        shouldShowReviewAnnouncementBanner({
          pathname: path,
          role: "student",
          activeCount: 2,
          hasInProgress: false,
          dismissedInSession: false,
        }),
        true,
        `Banner should be visible on ${path}`,
      );
    }

    // Never interrupts focused quiz or microlesson routes
    for (const focused of ["/quiz/abc-123", "/learn/xyz-456"]) {
      assert.equal(
        shouldShowReviewAnnouncementBanner({
          pathname: focused,
          role: "student",
          activeCount: 2,
          hasInProgress: true,
          dismissedInSession: false,
        }),
        false,
        `Banner must NOT interrupt ${focused}`,
      );
    }

    // Avoids duplicating /dashboard pending block when no in_progress review exists
    assert.equal(
      shouldShowReviewAnnouncementBanner({
        pathname: "/dashboard",
        role: "student",
        activeCount: 2,
        hasInProgress: false,
        dismissedInSession: false,
      }),
      false,
    );
    assert.equal(
      shouldShowReviewAnnouncementBanner({
        pathname: "/dashboard",
        role: "student",
        activeCount: 2,
        hasInProgress: true,
        dismissedInSession: false,
      }),
      true,
    );

    // Respects cooldown (activeCount === 0), teacher isolation, and session dismiss
    assert.equal(
      shouldShowReviewAnnouncementBanner({
        pathname: "/courses",
        role: "student",
        activeCount: 0,
        hasInProgress: false,
        dismissedInSession: false,
      }),
      false,
    );
    assert.equal(
      shouldShowReviewAnnouncementBanner({
        pathname: "/courses",
        role: "student",
        activeCount: 1,
        hasInProgress: false,
        dismissedInSession: true,
      }),
      false,
    );
    assert.equal(
      shouldShowReviewAnnouncementBanner({
        pathname: "/teacher/dashboard",
        role: "teacher",
        activeCount: 3,
        hasInProgress: true,
        dismissedInSession: false,
      }),
      false,
    );
  });

  test("4. Descarte por sesión usa sessionStorage sin mutar estado en backend", () => {
    const store = makeMemoryStorage();
    assert.equal(readBannerDismissed(store), false);
    dismissBannerForSession(store);
    assert.equal(store.getItem(REVIEW_BANNER_DISMISS_STORAGE_KEY), "1");
    assert.equal(readBannerDismissed(store), true);
  });

  test("5. Mensajes del banner 100% empáticos y libres de términos alarmistas o decision_reason crudo", () => {
    const empathy = {
      mapReasonCode,
      mapRetentionBand,
      containsForbiddenPedagogicalLanguage,
    };
    const pendingCopy = buildReviewAnnouncementCopy(
      {
        knowledge_component_name: "Ciclo de Calvin",
        course_name: "Biología",
        reason_code: "BELOW_CONSOLIDATION_THRESHOLD",
        retention_band: "suggested_reinforcement",
        status: "pending",
      },
      2,
      empathy,
    );
    assert.equal(pendingCopy.ctaLabel, "Comenzar repaso");
    assert.equal(containsForbiddenPedagogicalLanguage(pendingCopy.headline), false);
    assert.equal(containsForbiddenPedagogicalLanguage(pendingCopy.description), false);
    assert.doesNotMatch(pendingCopy.description, /probabilidad|0\.\d+/i);

    const progCopy = buildReviewAnnouncementCopy(
      {
        knowledge_component_name: "Replicación ADN",
        course_name: "Biología",
        reason_code: "PROJECTED_DECAY_WINDOW",
        retention_band: "ideal_review",
        status: "in_progress",
      },
      1,
      empathy,
    );
    assert.equal(progCopy.ctaLabel, "Continuar repaso");
    assert.equal(containsForbiddenPedagogicalLanguage(progCopy.headline), false);
  });

  test("6. Sidebar, AppShell y Provider integran badge global y lectura pura GET", () => {
    const providerSrc = source("../components/student/review-announcements-provider.tsx");
    const sidebarSrc = source("../components/layout/sidebar.tsx");
    const shellSrc = source("../components/layout/app-shell.tsx");

    assert.match(providerSrc, /getStudentRecommendations\(false\)/);
    assert.doesNotMatch(providerSrc, /evaluateRecommendations|completeRecommendation/);
    assert.match(sidebarSrc, /useStudentReviewAnnouncements/);
    assert.match(sidebarSrc, /activeCount > 0/);
    assert.match(shellSrc, /ReviewAnnouncementsProvider/);
    assert.match(shellSrc, /StudentReviewAnnouncementBanner/);
  });
});

describe("R4.4: Etiquetado experimental de evaluaciones y reportes", () => {
  test("7. Expone las 4 categorías experimentales separando práctica de instrumentos aislados", () => {
    const values = EXPERIMENTAL_ACTIVITY_TYPE_OPTIONS.map((o) => o.value);
    assert.deepEqual(values, [
      "practice",
      "diagnostic",
      "immediate_assessment",
      "delayed_assessment",
    ]);

    assert.equal(mapActivityTypeMeta("practice").isReviewEligible, true);
    assert.equal(mapActivityTypeMeta("diagnostic").isReviewEligible, false);
    assert.equal(mapActivityTypeMeta("immediate_assessment").isReviewEligible, false);
    assert.equal(mapActivityTypeMeta("delayed_assessment").isReviewEligible, false);
  });

  test("8. /teacher/activities y /teacher/reports consumen propósitos experimentales sin hardcode", () => {
    const actSrc = source("../app/teacher/activities/page.tsx");
    const repSrc = source("../app/teacher/reports/page.tsx");

    assert.match(actSrc, /EXPERIMENTAL_ACTIVITY_TYPE_OPTIONS/);
    assert.match(actSrc, /Propósito y tipo de evaluación/);
    assert.doesNotMatch(actSrc, /activity_type:\s*"formative"/);
    assert.match(repSrc, /activityTypeBreakdown/);
    assert.match(repSrc, /Comparativa por propósito evaluativo/);
  });
});
