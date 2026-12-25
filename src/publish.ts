/**
 * Publishes approved posts when their time comes, and reminds people who owe an approval.
 * Keystone does the publishing with the client's own connection; no credential is held here.
 * A post is claimed before it is sent, so it can never go out twice; an unclear result is left
 * for a person to check, never retried on its own.
 */
import type { Db, Row } from "./db";
import { connectionsCall, type KeystoneEnv } from "./connections";
import { autoPlatforms, keywords, matchKeyword } from "./calendar";

export type Publish = (workspaceId: string, request: Record<string, unknown>) => Promise<{ status: number; data: Record<string, unknown> }>;
export const keystonePublish = (env: KeystoneEnv): Publish => (ws, request) => connectionsCall(env, ws, request);

/** India time, "YYYY-MM-DDTHH:MM". */
export const istNow = (now: Date) => new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 16);
/** A post more than this late is not published on its own: the moment (or the offer) may have passed. */
const LATE_HOURS = 24;

export async function publishDue(db: Db, publish: Publish, now = new Date()): Promise<{ posted: number; failed: number }> {
  let posted = 0, failed = 0;
  for (const task of await db.select("workspace_tasks", { task_key: "marketing" })) {
    const ws = String(task.workspace_id);
    const [workspace] = await db.select("workspaces", { id: ws }, { limit: 1 });
    if (!workspace || workspace.status !== "active") continue;
    const [row] = await db.select("marketing_settings", { workspace_id: ws }, { limit: 1 });
    const s = row?.data ?? {};
    // Publishing happens only when the agency has set this step to automatic.
    if (s.steps?.posting !== "auto" || s.schedule?.paused) continue;
    const due = await db.select("marketing_posts", { workspace_id: ws, status: "approved" }, { order: { column: "post_date", ascending: true }, limit: 200 });
    for (const p of due) {
      const platforms = autoPlatforms(p.format, (p.platforms ?? []).filter((k: string) => s.platforms?.[k]?.on));
      if (!platforms.length || !p.decided_by) continue; // posted by hand
      const time = p.post_time || s.platforms[platforms[0]].time || "18:00";
      const at = `${p.post_date}T${time}`;
      if (at > istNow(now)) continue;
      const claim = await db.updateWhere("marketing_posts", { workspace_id: ws, id: p.id, status: "approved" }, { status: "posting" });
      if (!claim.length) continue;
      // "Try again" gives a fresh day from the retry, never an earlier one than the post's own time.
      const retried = p.retry_at ? istNow(new Date(p.retry_at)) : "";
      const lateSince = retried > at ? retried : at;
      if (lateSince < istNow(new Date(now.getTime() - LATE_HOURS * 36e5))) {
        await db.updateWhere("marketing_posts", { workspace_id: ws, id: p.id }, { status: "failed", error: "Missed its time. Check the date, then press Try again." });
        failed++;
        continue;
      }
      const results: Row = { ...(p.posted ?? {}) };
      const errors: string[] = [];
      for (const app of platforms) {
        if (results[app]) continue; // already out on this platform
        const r = await publish(ws, { action: "publish", app, post_id: p.id, format: p.format, caption: p.caption, media: p.media_urls ?? [] });
        if (r.status === 200 && r.data.id) results[app] = String(r.data.id);
        else errors.push(`${app}: ${r.data.error ?? "no answer"}${r.status === 502 ? " (check the page before trying again)" : ""}`);
      }
      await db.updateWhere("marketing_posts", { workspace_id: ws, id: p.id }, errors.length ? { status: "failed", posted: results, error: errors.join("; ").slice(0, 900) } : { status: "posted", posted: results, error: "" });
      if (errors.length) failed++;
      else posted++;
    }
  }
  return { posted, failed };
}

/** How long after publishing a post's comments are still read. */
const COMMENT_DAYS = 14;

/**
 * Turns keyword comments on published Facebook and Instagram posts into leads.
 * Only when the agency set "capture" to automatic. A new lead gets one reply under its comment,
 * only when "reply" is automatic and the agency has written the words. Nothing is made up here.
 */
export async function captureLeads(db: Db, ask: Publish, now = new Date()): Promise<number> {
  let added = 0;
  const since = istNow(new Date(now.getTime() - COMMENT_DAYS * 864e5)).slice(0, 10);
  for (const task of await db.select("workspace_tasks", { task_key: "marketing" })) {
    const ws = String(task.workspace_id);
    const [workspace] = await db.select("workspaces", { id: ws }, { limit: 1 });
    if (!workspace || workspace.status !== "active") continue;
    const [row] = await db.select("marketing_settings", { workspace_id: ws }, { limit: 1 });
    const s = row?.data ?? {};
    const words = keywords(String(s.keywords ?? ""));
    if (s.steps?.capture !== "auto" || !s.sources?.comments?.on || s.schedule?.paused || !words.length) continue;
    const reply = s.steps?.reply === "auto" ? String(s.reply_text ?? "").trim() : "";
    const posts = (await db.select("marketing_posts", { workspace_id: ws, status: "posted" }, { order: { column: "post_date" }, limit: 100 })).filter((p) => String(p.post_date) >= since);
    for (const app of ["facebook", "instagram"]) {
      const ids = posts.map((p) => p.posted?.[app]).filter(Boolean).slice(0, 40);
      if (!ids.length) continue;
      const r = await ask(ws, { action: "comments", app, ids });
      if (r.status !== 200) continue; // read again next time
      for (const c of (r.data.comments ?? []) as Row[]) {
        const hit = matchKeyword(String(c.message ?? ""), words);
        const external_id = `${app}:${c.id}`;
        if (!hit || !c.id || (await db.count("marketing_leads", { workspace_id: ws, external_id }))) continue;
        await db.insert("marketing_leads", { workspace_id: ws, external_id, platform: app, source: "comments", keyword: hit[0], location: hit[1], name: String(c.name || "Unknown").slice(0, 200), contact: "", message: String(c.message).slice(0, 1000), hot: false, status: "new" });
        added++;
        // The lead is saved first, so a comment is never answered twice. A failed reply is not retried.
        if (reply) {
          const sent = await ask(ws, { action: "reply", app, post_id: c.post_id, comment_id: c.id, caption: reply });
          if (sent.status !== 200) console.error("reply failed", ws, app, String(sent.data.error ?? sent.status));
        }
      }
    }
  }
  return added;
}
