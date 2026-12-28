import type { NextResponse } from "next/server";
import { buildSecurityHeaders as buildHeadersImpl } from "./build-security-headers.mjs";

export interface SecurityHeaderEntry {
  key: string;
  value: string;
}

export interface SecurityHeadersOptions {
  isDev?: boolean;
  apiOrigin?: string;
  supabaseOrigin?: string;
}

export function buildSecurityHeaders(
  options?: SecurityHeadersOptions,
): SecurityHeaderEntry[] {
  return buildHeadersImpl(options);
}

export function applySecurityHeaders(
  response: NextResponse,
  options?: SecurityHeadersOptions,
): NextResponse {
  for (const { key, value } of buildSecurityHeaders(options)) {
    response.headers.set(key, value);
  }
  return response;
}
