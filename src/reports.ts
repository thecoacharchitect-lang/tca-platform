/**
 * Reports for the client dashboard and Keystone's daily ad metrics.
 * Numbers are computed from the workspace's own records for a period.
 */
import { waitingPosts } from "./calendar";
import type { Db, Row } from "./db";
import { validate, ValidationError, type Field } from "./schema";

const METRIC_FIELDS: Record<string, Field> = {
  day: { type: "date", required: true },
  source: { type: "string", required: true, max: 41 },
  spend: { type: "number", min: 0 },
  currency: { type: "currency" },
  impressions: { type: "int", min: 0 },
  clicks: { type: "int", min: 0 },
  leads: { type: "int", min: 0 },
};

/** Keystone writes one row per day and source; writing the same day again replaces it. */
export async function upsertMetrics(db: Db, workspaceId: string, input: unknown): Promise<Row[]> {
  const list = Array.isArray(input) ? input : [input];
  if (!list.length || list.length > 100) throw new ValidationError(["send 1 to 100 rows"]);
  const out: Row[] = [];
  for (const item of list) {
    const m = validate(METRIC_FIELDS, item);
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(String(m.source))) throw new ValidationError(["source must look like meta_ads"]);
    const [existing] = await db.select("metrics_daily", { workspace_id: workspaceId, day: String(m.day), source: String(m.source) }, { limit: 1 });
    const row = { ...m, updated_at: new Date().toISOString() };
    if (existing) {
      const [u] = await db.updateWhere("metrics_daily", { id: existing.id }, row);
      out.push(u ?? existing);
    } else {
      out.push(await db.insert("metrics_daily", { ...row, workspace_id: workspaceId }));
    }
  }
  return out;
}

const dayOf = (iso: string) => iso.slice(0, 10);
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export async function report(db: Db, workspaceId: string, days = 30, now = new Date()): Promise<Row> {
  const span = Math.min(Math.max(Math.floor(days), 1), 365);
  const since = now.getTime() - span * 864e5;
  const inRange = (r: Row, col = "created_at") => r[col] && Date.parse(r[col]) >= since;
  const ws = { workspace_id: workspaceId };
  const [contacts, deals, quotes, payments, approvals, acts, memberships, funnels, metrics] = await Promise.all([
    db.select("contacts", ws, { order: { column: "created_at" }, limit: 20000 }),
    db.select("deals", ws, { limit: 20000 }),
    db.select("quotes", ws, { limit: 20000 }),
    db.select("payments", ws, { limit: 20000 }),
    db.select("approvals", ws, { limit: 5000 }),
    db.select("activities", ws, { order: { column: "occurred_at" }, limit: 20000 }),
    db.select("funnel_memberships", ws, { limit: 20000 }),
    db.select("funnels", ws),
    db.select("metrics_daily", ws, { limit: 5000 }),
  ]);
  const postsWaiting = (await waitingPosts(db, workspaceId)).length;

  const newContacts = contacts.filter((c) => inRange(c));
  const bySource: Record<string, number> = {};
  for (const c of newContacts) bySource[c.source || "unknown"] = (bySource[c.source || "unknown"] ?? 0) + 1;
  const byDay: Record<string, number> = {};
  for (let t = since; t <= now.getTime(); t += 864e5) byDay[dayOf(new Date(t).toISOString())] = 0;
  for (const c of newContacts) byDay[dayOf(c.created_at)] = (byDay[dayOf(c.created_at)] ?? 0) + 1;

  const funnelStats = funnels
    .sort((a, b) => a.position - b.position)
    .map((f) => {
      const ms = memberships.filter((m) => m.funnel_id === f.id && inRange(m, "entered_at"));
      const exits: Record<string, number> = {};
      for (const m of ms) if (m.status === "exited" && m.exit_event) exits[m.exit_event] = (exits[m.exit_event] ?? 0) + 1;
      return { key: f.key, name: f.name, entered: ms.length, active: ms.filter((m) => m.status === "active").length, exits };
    });

  const decided = approvals.filter((a) => a.decided_at && inRange(a, "decided_at"));
  const hours = decided.map((a) => (Date.parse(a.decided_at) - Date.parse(a.created_at)) / 36e5).filter((h) => h >= 0);

  const periodQuotes = quotes.filter((q) => inRange(q));
  const paid = payments.filter((p) => p.status === "paid" && inRange(p, "paid_at"));
  const sumBy = (rows: Row[], col: string) => {
    const out: Record<string, number> = {};
    for (const r of rows) out[r.currency ?? "?"] = round((out[r.currency ?? "?"] ?? 0) + Number(r[col] ?? 0));
    return out;
  };

  const adRows = metrics.filter((m) => Date.parse(m.day) >= since - 864e5);
  const ads: Record<string, Row> = {};
  for (const m of adRows) {
    const a = (ads[m.source] ??= { source: m.source, spend: 0, currency: m.currency ?? null, impressions: 0, clicks: 0, leads: 0 });
    a.spend = round(a.spend + Number(m.spend ?? 0));
    a.impressions += Number(m.impressions ?? 0);
    a.clicks += Number(m.clicks ?? 0);
    a.leads += Number(m.leads ?? 0);
  }
  for (const a of Object.values(ads)) a.cost_per_lead = a.leads ? round(a.spend / a.leads) : null;

  const calls = acts.filter((a) => a.kind === "call.completed" && inRange(a, "occurred_at"));
  const outcomes: Record<string, number> = {};
  for (const c of calls) {
    const o = String(c.payload?.outcome ?? "unknown");
    outcomes[o] = (outcomes[o] ?? 0) + 1;
  }

  return {
    period: { days: span, from: new Date(since).toISOString(), to: now.toISOString() },
    leads: { total: newContacts.length, by_source: bySource, by_day: Object.entries(byDay).map(([day, count]) => ({ day, count })) },
    deals: { won: deals.filter((d) => d.status === "won" && inRange(d, "updated_at")).length, lost: deals.filter((d) => d.status === "lost" && inRange(d, "updated_at")).length, open: deals.filter((d) => d.status === "open").length },
    funnels: funnelStats,
    quotes: {
      created: periodQuotes.length,
      sent: periodQuotes.filter((q) => q.status !== "draft").length,
      accepted: periodQuotes.filter((q) => q.status === "accepted").length,
      value_accepted: sumBy(periodQuotes.filter((q) => q.status === "accepted"), "total"),
    },
    payments: { paid: paid.length, paid_total: sumBy(paid, "amount"), pending: payments.filter((p) => p.status === "pending").length },
    approvals: { pending: approvals.filter((a) => a.status === "pending").length + postsWaiting, decided: decided.length, avg_hours_to_decide: hours.length ? round(hours.reduce((a, b) => a + b, 0) / hours.length, 1) : null },
    ads: Object.values(ads),
    calls: { total: calls.length, outcomes },
    receivables: await receivables(db, workspaceId, memberships, payments, now),
  };
}

/** Orders waiting at an "Invoiced" stage: how many, how much is still owed, and how many are past 30 days. */
export async function receivables(db: Db, workspaceId: string, memberships: Row[], payments: Row[], now = new Date(), termsDays = 30): Promise<Row> {
  const stages = await db.select("funnel_stages", { workspace_id: workspaceId, key: "invoiced" }, { limit: 50 });
  const ids = new Set(stages.map((s) => s.id));
  const waiting = memberships.filter((m) => m.status === "active" && ids.has(m.stage_id) && m.record_type === "order");
  if (!waiting.length) return { invoices: 0, owed: 0, overdue: 0, items: [] };
  const orders = await db.selectIn("orders", { workspace_id: workspaceId }, "id", waiting.map((m) => m.record_id));
  const items = waiting.map((m) => {
    const o = orders.find((x) => x.id === m.record_id) ?? {};
    const paidSoFar = payments.filter((p) => p.order_id === m.record_id && p.status === "paid").reduce((t, p) => t + Number(p.amount ?? 0), 0);
    const owed = Math.max(Number(o.amount ?? 0) - paidSoFar, 0);
    const daysWaiting = Math.floor((now.getTime() - Date.parse(m.stage_entered_at)) / 864e5);
    return { order_id: m.record_id, reference: o.reference ?? null, currency: o.currency ?? null, owed: round(owed, 2), days_waiting: daysWaiting, overdue: daysWaiting > termsDays };
  }).sort((a, b) => b.days_waiting - a.days_waiting);
  return { invoices: items.length, owed: round(items.reduce((t, i) => t + i.owed, 0), 2), overdue: items.filter((i) => i.overdue).length, items: items.slice(0, 20) };
}
