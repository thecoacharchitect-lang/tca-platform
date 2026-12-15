/** Who is calling, and checks for the agency token and Keystone's signed calls. */

const enc = new TextEncoder();

/** Compares two strings in constant time (no early exit that leaks how much matched). */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export function bearer(req: Request): string | null {
  const h = req.headers.get("Authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  return m ? m[1] : null;
}

/** A Supabase access token has three base64url parts and an `exp` in the future. */
export function looksLikeLiveJwt(token: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  try {
    const json = atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"));
    const claims = JSON.parse(json);
    return typeof claims.exp === "number" && claims.exp > nowSec && claims.role === "authenticated";
  } catch {
    return false;
  }
}

/**
 * The user id inside a Supabase token. Only used together with a database
 * call made with that same token, which Supabase verifies; on its own it
 * proves nothing.
 */
export function jwtSub(token: string): string | null {
  try {
    const claims = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof claims.sub === "string" ? claims.sub : null;
  } catch {
    return null;
  }
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Signature Keystone sends: hex HMAC-SHA256 of `<timestamp>.<body>` with the shared secret. */
/** The Telegram webhook secret, derived from the bot token so there's one less secret to manage. */
export const telegramHookSecret = (botToken: string) => hmacHex(botToken, "telegram-webhook");

export const signKeystone = (secret: string, timestamp: string, body: string) => hmacHex(secret, `${timestamp}.${body}`);

/** Checks X-Keystone-Timestamp (within 5 minutes) and X-Keystone-Signature. */
export async function verifyKeystone(req: Request, body: string, secret: string | undefined, nowMs = Date.now()): Promise<boolean> {
  if (!secret) return false;
  const ts = req.headers.get("X-Keystone-Timestamp") ?? "";
  const sig = req.headers.get("X-Keystone-Signature") ?? "";
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(nowMs / 1000 - t) > 300) return false;
  return safeEqual(await signKeystone(secret, ts, body), sig.toLowerCase());
}
