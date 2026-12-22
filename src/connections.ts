/**
 * A client's connected accounts. Keystone does the connecting and keeps every credential;
 * the platform asks it (signed) and shows the answer. Nothing is stored here.
 */
import { signKeystone } from "./auth";

export interface KeystoneEnv {
  KEYSTONE_URL?: string;
  KEYSTONE_SHARED_SECRET?: string;
}

export async function connectionsCall(env: KeystoneEnv, workspaceId: string, request: Record<string, unknown>): Promise<{ status: number; data: Record<string, unknown> }> {
  const url = env.KEYSTONE_URL;
  const secret = env.KEYSTONE_SHARED_SECRET;
  if (!url || !secret) return { status: 503, data: { error: "Connections are not set up yet." } };
  const body = JSON.stringify({ ...request, workspace_id: workspaceId }); // the workspace is never the caller's to choose
  const ts = String(Math.floor(Date.now() / 1000));
  try {
    const res = await fetch(`${url.replace(/\/+$/, "")}/platform/connections`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Keystone-Timestamp": ts, "X-Keystone-Signature": await signKeystone(secret, ts, body) },
      body,
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (res.ok) return { status: 200, data };
    // A refused entry (wrong ID, already used by another client) is worth showing as it is.
    if (res.status === 400 || res.status === 404) return { status: res.status, data: { error: String(data.error) } };
  } catch {
    /* fall through */
  }
  return { status: 502, data: { error: "The connections service did not answer. Try again in a few minutes." } };
}
