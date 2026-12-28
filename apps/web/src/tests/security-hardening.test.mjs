import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { buildSecurityHeaders } from "../lib/security/build-security-headers.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, "../..");

function headersMap(headers) {
  return Object.fromEntries(headers.map((entry) => [entry.key, entry.value]));
}

test("buildSecurityHeaders returns strict production CSP and anti-clickjacking headers", () => {
  const map = headersMap(
    buildSecurityHeaders({
      isDev: false,
      apiOrigin: "https://54wsiki2ruyk2r5l3xvasykqo40oxokx.lambda-url.us-east-2.on.aws",
      supabaseOrigin: "https://oqjahhbqcethwgpufgnm.supabase.co",
    }),
  );

  assert.equal(map["X-Content-Type-Options"], "nosniff");
  assert.equal(map["X-Frame-Options"], "DENY");
  assert.equal(map["Referrer-Policy"], "strict-origin-when-cross-origin");
  assert.match(map["Permissions-Policy"], /camera=\(\)/);
  assert.match(map["Strict-Transport-Security"], /max-age=31536000/);

  const csp = map["Content-Security-Policy"];
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-src https:\/\/www\.youtube-nocookie\.com https:\/\/player\.vimeo\.com/);
  assert.match(csp, /upgrade-insecure-requests/);
  assert.doesNotMatch(csp, /'unsafe-eval'/);
});

test("buildSecurityHeaders permits unsafe-eval and localhost only in dev", () => {
  const map = headersMap(buildSecurityHeaders({ isDev: true }));
  const csp = map["Content-Security-Policy"];
  assert.match(csp, /'unsafe-eval'/);
  assert.match(csp, /http:\/\/localhost:\*/);
  assert.doesNotMatch(csp, /upgrade-insecure-requests/);
});

test("next.config.mjs disables poweredByHeader and exports security headers()", () => {
  const source = fs.readFileSync(path.join(webRoot, "next.config.mjs"), "utf8");
  assert.match(source, /poweredByHeader:\s*false/);
  assert.match(source, /async headers\(\)/);
  assert.match(source, /buildSecurityHeaders/);
});

test("middleware.ts applies security headers on short-circuit responses without duplicating next.config headers", () => {
  const source = fs.readFileSync(path.join(webRoot, "src/middleware.ts"), "utf8");
  assert.doesNotMatch(source, /applySecurityHeaders\(response\)/);
  assert.match(source, /applySecurityHeaders\(redirectResponse\)/);
  assert.match(source, /applySecurityHeaders\(forbidden\)/);
});

test("authorization.ts hardens safeRedirectForRole against backslash and control chars", () => {
  const source = fs.readFileSync(path.join(webRoot, "src/lib/auth/authorization.ts"), "utf8");
  assert.match(source, /startsWith\("\/\\\\"\)/);
  assert.match(source, /\\x00-\\x1f\\x7f/);
});

test("document-upload.ts maps PROMPT_INJECTION_DETECTED and GENERATION_RATE_LIMITED", () => {
  const source = fs.readFileSync(path.join(webRoot, "src/lib/document-upload.ts"), "utf8");
  assert.match(source, /PROMPT_INJECTION_DETECTED/);
  assert.match(source, /GENERATION_RATE_LIMITED/);
});
