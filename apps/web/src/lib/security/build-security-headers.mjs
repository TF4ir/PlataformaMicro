function safeOrigin(url) {
  if (!url) return null;
  try {
    const parsed = new URL(String(url).trim());
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Build defensive HTTP security headers for Next.js responses (Cloudflare Workers & local dev).
 * Keeps Supabase Auth, AWS Lambda Function URL, and SafeVideoEmbed (YouTube nocookie / Vimeo) working.
 *
 * @param {{ isDev?: boolean; apiOrigin?: string; supabaseOrigin?: string }} [options]
 * @returns {Array<{ key: string; value: string }>}
 */
export function buildSecurityHeaders(options = {}) {
  const isDev = options.isDev ?? process.env.NODE_ENV !== "production";

  const connectSources = new Set([
    "'self'",
    "https://*.supabase.co",
    "wss://*.supabase.co",
    "https://*.lambda-url.us-east-2.on.aws",
  ]);

  const apiOrigin = safeOrigin(options.apiOrigin ?? process.env.NEXT_PUBLIC_API_URL);
  if (apiOrigin) connectSources.add(apiOrigin);

  const supabaseOrigin = safeOrigin(
    options.supabaseOrigin ?? process.env.NEXT_PUBLIC_SUPABASE_URL,
  );
  if (supabaseOrigin) {
    connectSources.add(supabaseOrigin);
    if (supabaseOrigin.startsWith("https://")) {
      connectSources.add(supabaseOrigin.replace("https://", "wss://"));
    }
  }

  if (isDev) {
    connectSources.add("http://localhost:*");
    connectSources.add("http://127.0.0.1:*");
    connectSources.add("ws://localhost:*");
    connectSources.add("ws://127.0.0.1:*");
  }

  const scriptSrc = isDev
    ? "'self' 'unsafe-inline' 'unsafe-eval'"
    : "'self' 'unsafe-inline'";

  const cspDirectives = [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://*.supabase.co https://i.ytimg.com https://i.vimeocdn.com",
    "font-src 'self' data:",
    `connect-src ${Array.from(connectSources).join(" ")}`,
    "frame-src https://www.youtube-nocookie.com https://player.vimeo.com",
  ];

  if (!isDev) {
    cspDirectives.push("upgrade-insecure-requests");
  }

  return [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    },
    {
      key: "Strict-Transport-Security",
      value: "max-age=31536000; includeSubDomains",
    },
    { key: "X-DNS-Prefetch-Control", value: "off" },
    { key: "Content-Security-Policy", value: cspDirectives.join("; ") },
  ];
}
