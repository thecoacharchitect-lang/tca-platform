/** The dashboard and console pages, with strict security headers. */
import { GENERATED } from "./assets.generated";

export const ASSETS = GENERATED;

export function pageHeaders(type: string, supabaseUrl: string): Record<string, string> {
  let supabase = "";
  try {
    supabase = new URL(supabaseUrl).origin;
  } catch {
    /* not configured */
  }
  return {
    "Content-Type": type,
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    // Browsers only honour this over HTTPS (ignored on localhost).
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' https://fonts.googleapis.com",
      "font-src https://fonts.gstatic.com",
      "img-src 'self' data:",
      // The image maker reads library photos; Pexels is the one outside photo host allowed.
      `connect-src 'self' https://images.pexels.com${supabase ? ` ${supabase}` : ""}`,
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'self'",
    ].join("; "),
  };
}
