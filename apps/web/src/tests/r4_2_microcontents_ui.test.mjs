/**
 * R4.2 Frontend Unit & Contract Tests:
 * - Strict YouTube (youtube-nocookie) / Vimeo URL parsing & XSS rejection
 * - Authoring draft validation (mandatory structured text, optional short video)
 * - SafeVideoEmbed, Preview Modal, AdaptiveCyclePanel (?kcId=), and /learn/[id] preservation
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  buildStructuredContentBody,
  parseVideoEmbedUrl,
  resolveMicrocontentVideoEmbed,
  validateMicrocontentAuthoringDraft,
} from "../lib/video-embed.ts";
import {
  buildExposurePayload,
  resolveLearnFlowContext,
} from "../lib/student-flow.ts";

function source(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

describe("R4.2: Sanitización de Video Embebido y Validación Editorial", () => {
  test("1. Normaliza URLs válidas de YouTube y youtu.be hacia youtube-nocookie.com/embed/{id}", () => {
    const cases = [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30s",
      "https://youtu.be/dQw4w9WgXcQ?si=tracking123",
      "https://youtube.com/shorts/dQw4w9WgXcQ",
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
    ];
    for (const raw of cases) {
      const res = parseVideoEmbedUrl(raw, 180);
      assert.equal(res.ok, true, `Expected valid URL for ${raw}`);
      if (res.ok) {
        assert.deepEqual(res.embed, {
          url: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
          provider: "youtube",
          duration_seconds: 180,
        });
      }
    }
  });

  test("2. Normaliza URLs válidas de Vimeo hacia player.vimeo.com/video/{id}", () => {
    const cases = [
      "https://vimeo.com/76979871",
      "https://player.vimeo.com/video/76979871",
      "https://vimeo.com/channels/staffpicks/76979871",
    ];
    for (const raw of cases) {
      const res = parseVideoEmbedUrl(raw, 95);
      assert.equal(res.ok, true, `Expected valid Vimeo URL for ${raw}`);
      if (res.ok) {
        assert.deepEqual(res.embed, {
          url: "https://player.vimeo.com/video/76979871",
          provider: "vimeo",
          duration_seconds: 95,
        });
      }
    }
  });

  test("3. Rechaza URLs inseguras (javascript:, data:, http:, dominios ajenos y duración > 600s)", () => {
    const invalidUrls = [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://evil.com/watch?v=dQw4w9WgXcQ",
      "https://youtube.com.attacker.tld/watch?v=dQw4w9WgXcQ",
      "https://user:pass@youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtube.com:8443/watch?v=dQw4w9WgXcQ",
      "https://vimeo.com/not-a-number",
    ];
    for (const raw of invalidUrls) {
      const res = parseVideoEmbedUrl(raw);
      assert.equal(res.ok, false, `Expected rejection for ${raw}`);
    }

    const tooLong = parseVideoEmbedUrl("https://youtu.be/dQw4w9WgXcQ", 601);
    assert.equal(tooLong.ok, false);

    // Empty / omitted video is valid (optional)
    const emptyRes = parseVideoEmbedUrl("   ");
    assert.equal(emptyRes.ok, true);
    if (emptyRes.ok) {
      assert.equal(emptyRes.embed, null);
    }
  });

  test("4. Exige texto estructurado obligatorio incluso cuando existe video embebido", () => {
    const videoOnlyDraft = {
      knowledgeComponentId: "kc-1",
      title: "Lección solo video",
      contentType: "text_summary",
      estimatedDurationMinutes: 3,
      summary: "   ",
      sections: [
        {
          navTitle: "Paso 1",
          heading: "Intro",
          tag: "Tema",
          lead: "",
          body: "",
          durationMinutes: 2,
        },
      ],
      videoUrl: "https://youtu.be/dQw4w9WgXcQ",
      videoDurationSeconds: 120,
    };

    const invalidCheck = validateMicrocontentAuthoringDraft(videoOnlyDraft);
    assert.equal(invalidCheck.ok, false);

    const completeDraft = {
      ...videoOnlyDraft,
      summary: "Síntesis clara de los conceptos fundamentales de la unidad.",
      sections: [
        {
          navTitle: "Paso 1",
          heading: "Principio fundamental",
          tag: "Concepto",
          lead: "Relación entre variables.",
          body: "Explicación estructurada acompañada de un ejemplo resuelto.",
          durationMinutes: 3,
        },
      ],
    };

    const validCheck = validateMicrocontentAuthoringDraft(completeDraft);
    assert.equal(validCheck.ok, true);
    const body = buildStructuredContentBody(completeDraft);
    assert.equal(
      body.video_embed.url,
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"
    );
    assert.equal(body.sections.length, 1);

    // Re-verification helper ignores poisoned video_embed URLs
    const poisoned = resolveMicrocontentVideoEmbed({
      content_body: {
        video_embed: { url: "javascript:alert(1)", provider: "youtube" },
      },
    });
    assert.equal(poisoned, null);
  });
});

describe("R4.2: Integración Portal Docente, SafeVideoEmbed y Trazabilidad en /learn/[id]", () => {
  test("1. SafeVideoEmbed y /learn/[id] aplican atributos sandbox, allow y referrerPolicy estrictos", () => {
    const safeVideoSrc = source("../components/microcontent/safe-video-embed.tsx");
    const learnPageSrc = source("../app/(student)/learn/[id]/page.tsx");
    const adaptivePanelSrc = source("../components/teacher/adaptive-cycle-panel.tsx");
    const sidebarSrc = source("../components/layout/sidebar.tsx");
    const teacherMicroPageSrc = source("../app/teacher/microcontents/page.tsx");

    assert.match(safeVideoSrc, /sandbox="allow-scripts allow-same-origin allow-presentation"/);
    assert.match(safeVideoSrc, /referrerPolicy="strict-origin-when-cross-origin"/);
    assert.match(safeVideoSrc, /resolveMicrocontentVideoEmbed/);

    assert.match(learnPageSrc, /SafeVideoEmbed/);
    assert.match(learnPageSrc, /resolveLearnFlowContext/);
    assert.match(learnPageSrc, /buildExposurePayload/);

    assert.match(adaptivePanelSrc, /\/teacher\/microcontents\?kcId=/);
    assert.match(sidebarSrc, /\/teacher\/microcontents/);
    assert.match(teacherMicroPageSrc, /MicrocontentPreviewModal/);
    assert.match(teacherMicroPageSrc, /published_activities_count/);
  });

  test("2. Trazabilidad R3.4B (origin y recommendationId) permanece intacta en /learn/[id]", () => {
    const params = new URLSearchParams("origin=recommendation&recommendationId=rec-42");
    const flow = resolveLearnFlowContext({ searchParams: params });
    assert.equal(flow.origin, "recommendation");
    assert.equal(flow.recommendationId, "rec-42");
    assert.equal(flow.exposureType, "review_study");

    const exposure = buildExposurePayload({
      startedAt: new Date("2026-11-29T10:00:00Z"),
      completedAt: new Date("2026-11-29T10:03:00Z"),
      activeReadingSeconds: 170,
      origin: flow.origin,
      recommendationId: flow.recommendationId,
      sessionId: "sess-42",
      idempotencyKey: "idem-42",
    });
    assert.equal(exposure.origin, "recommendation");
    assert.equal(exposure.recommendation_id, "rec-42");
    assert.equal(exposure.exposure_type, "review_study");
  });
});
