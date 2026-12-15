// Funnel builder: read a funnel's full design, save edits to it, test-run it on paper,
// and turn it into a reusable template. Agency only (service key).
import type { Db, Row } from "./db";
import { NotFound } from "./crm";
import { ValidationError } from "./schema";
import { checkDef, type FunnelDef } from "./templates";

export const APPS = ["CRM", "Email", "Telegram", "WhatsApp", "SMS", "Call", "AI", "Sheets", "Calendar", "Payments", "Ads", "Timer", "Funnel", "Other"] as const;
const KEY = /^[a-z][a-z0-9_]{1,40}$/;
const PATH = /^[a-z0-9][a-z0-9/_-]{1,80}$/;

export interface StepIn { event: "enter" | "wait" | "exit"; app?: string; label: string; path: string }
export interface StageIn { id?: string; key: string; name: string; wait_hours?: number | null; checklist?: { title: string; due_hours?: number | null }[]; steps: StepIn[] }
export interface DesignIn { name: string; kind?: string; stages: StageIn[]; links: { exit_event: string; to: string; to_stage?: string | null }[] }

async function funnelByKey(db: Db, ws: string, key: string): Promise<Row> {
  const [f] = await db.select("funnels", { workspace_id: ws, key }, { limit: 1 });
  if (!f) throw new NotFound("Funnel not found");
  return f;
}

/** Everything the builder screen shows for one funnel. */
export async function getDesign(db: Db, ws: string, key: string): Promise<Row> {
  const funnel = await funnelByKey(db, ws, key);
  const [stages, allFunnels, links, active] = await Promise.all([
    db.select("funnel_stages", { workspace_id: ws, funnel_id: funnel.id }, { order: { column: "position", ascending: true } }),
    db.select("funnels", { workspace_id: ws }, { order: { column: "position", ascending: true } }),
    db.select("funnel_links", { workspace_id: ws }),
    db.select("funnel_memberships", { workspace_id: ws, funnel_id: funnel.id, status: "active" }, { limit: 10000 }),
  ]);
  const autos = stages.length ? await db.selectIn("stage_automations", { workspace_id: ws }, "stage_id", stages.map((s) => s.id)) : [];
  const byId = new Map(allFunnels.map((f) => [f.id, f]));
  return {
    funnel: { key: funnel.key, name: funnel.name, record_type: funnel.record_type, kind: funnel.kind, status: funnel.status ?? "live" },
    stages: stages.map((s) => ({
      id: s.id, key: s.key, name: s.name, wait_hours: s.wait_hours === null || s.wait_hours === undefined ? null : Number(s.wait_hours),
      checklist: Array.isArray(s.checklist) ? s.checklist : [],
      in_it: active.filter((m) => m.stage_id === s.id).length,
      steps: autos.filter((a) => a.stage_id === s.id).sort((x, y) => (x.position ?? 0) - (y.position ?? 0))
        .map((a) => ({ event: a.event, app: a.app ?? null, label: a.label ?? "", path: a.keystone_path, active: a.active !== false })),
    })),
    entries: links.filter((l) => l.to_funnel_id === funnel.id).map((l) => ({ exit_event: l.exit_event, from: byId.get(l.from_funnel_id)?.key, from_name: byId.get(l.from_funnel_id)?.name, to_stage: l.to_stage_key })),
    links: links.filter((l) => l.from_funnel_id === funnel.id).map((l) => ({ exit_event: l.exit_event, to: byId.get(l.to_funnel_id)?.key, to_name: byId.get(l.to_funnel_id)?.name, to_stage: l.to_stage_key })),
    funnels: allFunnels.map((f) => ({ key: f.key, name: f.name, record_type: f.record_type, kind: f.kind, status: f.status ?? "live" })),
    apps: APPS,
  };
}

function checkDesign(d: DesignIn): void {
  const p: string[] = [];
  if (!d || typeof d !== "object") throw new ValidationError(["design must be an object"]);
  if (!d.name || typeof d.name !== "string" || d.name.length > 120) p.push("name is required (up to 120 characters)");
  if (d.kind !== undefined && !["marketing", "main", "nurture", "operations", "support"].includes(d.kind)) p.push("kind is not valid");
  if (!Array.isArray(d.stages) || !d.stages.length || d.stages.length > 20) p.push("1 to 20 stages needed");
  const keys = new Set<string>();
  for (const [i, s] of (d.stages ?? []).entries()) {
    const at = `stage ${i + 1}`;
    if (!KEY.test(s?.key ?? "")) p.push(`${at}: key must be lower-case letters, numbers and _`);
    if (keys.has(s?.key)) p.push(`${at}: key ${s.key} is used twice`);
    keys.add(s?.key);
    if (!s?.name || String(s.name).length > 80) p.push(`${at}: name is required`);
    if (s?.wait_hours !== undefined && s.wait_hours !== null && !(typeof s.wait_hours === "number" && s.wait_hours > 0 && s.wait_hours <= 2160)) p.push(`${at}: wait must be between 0 and 2160 hours`);
    if (!Array.isArray(s?.steps) || s.steps.length > 30) p.push(`${at}: steps must be a list (up to 30)`);
    for (const st of s?.steps ?? []) {
      if (!["enter", "wait", "exit"].includes(st?.event)) p.push(`${at}: each step needs enter, wait or exit`);
      if (!st?.label || String(st.label).length > 200) p.push(`${at}: each step needs a description (up to 200 characters)`);
      if (!PATH.test(st?.path ?? "")) p.push(`${at}: step path "${st?.path ?? ""}" must be lower-case letters, numbers, / _ -`);
      if (st?.app !== undefined && st.app !== null && !(APPS as readonly string[]).includes(st.app)) p.push(`${at}: app ${st.app} is not in the list`);
      if (st?.event === "wait" && !s.wait_hours) p.push(`${at}: a "while waiting" step needs a wait time`);
    }
    if (s?.checklist !== undefined && (!Array.isArray(s.checklist) || s.checklist.length > 15)) p.push(`${at}: checklist up to 15 items`);
  }
  for (const l of d.links ?? []) if (!KEY.test(l?.exit_event ?? "") || !KEY.test(l?.to ?? "")) p.push("each exit needs an event name and a target funnel");
  if (p.length) throw new ValidationError(p);
}

/**
 * Saves the builder's edits: name, stages (added, renamed, reordered, removed), steps and exits.
 * A stage with records in it can't be removed — move them first.
 */
export async function saveDesign(db: Db, ws: string, key: string, d: DesignIn): Promise<Row> {
  checkDesign(d);
  const funnel = await funnelByKey(db, ws, key);
  const current = await db.select("funnel_stages", { workspace_id: ws, funnel_id: funnel.id });
  const keepIds = new Set(d.stages.map((s) => s.id).filter(Boolean));
  for (const s of d.stages) if (s.id && !current.some((c) => c.id === s.id)) throw new ValidationError([`stage ${s.name} doesn't belong to this funnel`]);
  const removed = current.filter((c) => !keepIds.has(c.id));
  for (const r of removed) {
    const inIt = await db.count("funnel_memberships", { workspace_id: ws, stage_id: r.id, status: "active" });
    if (inIt) throw new ValidationError([`stage ${r.name} still has ${inIt} record${inIt > 1 ? "s" : ""} in it; move them before removing the stage`]);
  }
  const targets = await db.select("funnels", { workspace_id: ws });
  for (const l of d.links) if (!targets.some((f) => f.key === l.to)) throw new ValidationError([`exit ${l.exit_event}: funnel ${l.to} doesn't exist`]);

  await db.updateWhere("funnels", { workspace_id: ws, id: funnel.id }, { name: d.name.trim(), ...(d.kind ? { kind: d.kind } : {}) });
  // Park every kept stage on a temporary key first, so renames that swap keys don't collide.
  for (const s of d.stages) if (s.id) await db.updateWhere("funnel_stages", { workspace_id: ws, id: s.id }, { key: `tmp_${s.id.slice(0, 8)}`, position: 1000 });
  for (const r of removed) await db.deleteWhere("funnel_stages", { workspace_id: ws, id: r.id });
  for (const [i, s] of d.stages.entries()) {
    const fields = { key: s.key, name: s.name.trim(), position: i, wait_hours: s.wait_hours ?? null, checklist: (s.checklist ?? []).map((t) => ({ title: String(t.title).trim(), due_hours: t.due_hours ?? null })) };
    let id = s.id;
    if (id) await db.updateWhere("funnel_stages", { workspace_id: ws, id }, fields);
    else id = (await db.insert("funnel_stages", { workspace_id: ws, funnel_id: funnel.id, ...fields })).id;
    await db.deleteWhere("stage_automations", { workspace_id: ws, stage_id: id! });
    for (const [j, st] of s.steps.entries()) {
      await db.insert("stage_automations", { workspace_id: ws, stage_id: id, event: st.event, keystone_path: st.path, label: st.label.trim(), app: st.app ?? null, position: j, active: true });
    }
  }
  await db.deleteWhere("funnel_links", { workspace_id: ws, from_funnel_id: funnel.id });
  for (const l of d.links) {
    const to = targets.find((f) => f.key === l.to)!;
    await db.insert("funnel_links", { workspace_id: ws, from_funnel_id: funnel.id, exit_event: l.exit_event, to_funnel_id: to.id, to_stage_key: l.to_stage ?? null });
  }
  return getDesign(db, ws, key);
}

/** Starts a new funnel as a draft with one stage. */
export async function createDraft(db: Db, ws: string, input: Row): Promise<Row> {
  const { key, name, record_type, kind = "main" } = input ?? {};
  const p: string[] = [];
  if (!KEY.test(key ?? "")) p.push("key must be lower-case letters, numbers and _");
  if (!name || typeof name !== "string") p.push("name is required");
  if (!["contact", "company", "deal", "order", "ticket"].includes(record_type)) p.push("record type must be contact, company, deal, order or ticket");
  if (!["marketing", "main", "nurture", "operations", "support"].includes(kind)) p.push("kind is not valid");
  if (p.length) throw new ValidationError(p);
  if ((await db.select("funnels", { workspace_id: ws, key }, { limit: 1 })).length) throw new ValidationError([`a funnel called ${key} already exists`]);
  const count = await db.count("funnels", { workspace_id: ws });
  const f = await db.insert("funnels", { workspace_id: ws, key, name: name.trim(), record_type, kind, position: count, status: "draft" });
  await db.insert("funnel_stages", { workspace_id: ws, funnel_id: f.id, key: "start", name: "Start", position: 0, wait_hours: null, checklist: [] });
  return getDesign(db, ws, key);
}

export async function setStatus(db: Db, ws: string, key: string, status: "draft" | "live"): Promise<Row> {
  const f = await funnelByKey(db, ws, key);
  if (status === "draft") {
    const inIt = await db.count("funnel_memberships", { workspace_id: ws, funnel_id: f.id, status: "active" });
    if (inIt) throw new ValidationError([`${f.name} has ${inIt} record${inIt > 1 ? "s" : ""} in it; it can't go back to draft`]);
  }
  await db.updateWhere("funnels", { workspace_id: ws, id: f.id }, { status });
  return getDesign(db, ws, key);
}

/** A walk-through of what would happen to one record, stage by stage, without sending anything. */
export function simulate(design: Row): Row[] {
  const steps: Row[] = [];
  let hours = 0;
  for (const e of design.entries ?? []) steps.push({ at: "entry", text: `Arrives when "${e.from_name}" ends with ${e.exit_event.replace(/_/g, " ")}` });
  for (const s of design.stages) {
    steps.push({ at: s.name, hour: hours, text: `Enters ${s.name}` });
    for (const st of s.steps.filter((x: Row) => x.event === "enter")) steps.push({ at: s.name, hour: hours, app: st.app, text: st.label, path: st.path });
    for (const t of s.checklist ?? []) steps.push({ at: s.name, hour: hours, app: "CRM", text: `Task: ${t.title}${t.due_hours ? ` (due in ${t.due_hours} h)` : ""}` });
    if (s.wait_hours) {
      const waits = s.steps.filter((x: Row) => x.event === "wait");
      steps.push({ at: s.name, hour: hours + s.wait_hours, text: `If still here after ${s.wait_hours} h:` + (waits.length ? "" : " nothing set") });
      for (const st of waits) steps.push({ at: s.name, hour: hours + s.wait_hours, app: st.app, text: st.label, path: st.path });
    }
    for (const st of s.steps.filter((x: Row) => x.event === "exit")) steps.push({ at: s.name, hour: hours, app: st.app, text: `On leaving: ${st.label}`, path: st.path });
  }
  for (const l of design.links ?? []) steps.push({ at: "exit", text: `Ends with ${l.exit_event.replace(/_/g, " ")} → starts "${l.to_name}"` });
  return steps;
}

/** Turns a workspace funnel into a template: paths become {ws}/..., links keep their target keys. */
export function toTemplate(design: Row, slug: string): FunnelDef {
  const rel = (p: string) => (p.startsWith(`${slug}/`) ? `{ws}/${p.slice(slug.length + 1)}` : p);
  const stages = design.stages.map((s: Row) => {
    const pick = (ev: string) => s.steps.filter((x: Row) => x.event === ev);
    const one = (ev: string) => (pick(ev)[0] ? rel(pick(ev)[0].path) : undefined);
    return {
      key: s.key, name: s.name,
      ...(s.wait_hours ? { wait_hours: s.wait_hours } : {}),
      ...(one("enter") ? { enter: one("enter") } : {}),
      ...(s.wait_hours && one("wait") ? { wait: one("wait") } : {}),
      ...(one("exit") ? { exit: one("exit") } : {}),
      ...(s.checklist?.length ? { checklist: s.checklist.map((t: Row) => ({ title: t.title, ...(t.due_hours ? { due_hours: t.due_hours } : {}) })) } : {}),
      steps: s.steps.map((x: Row) => ({ event: x.event, app: x.app, label: x.label, path: rel(x.path) })),
    };
  });
  return checkDef({ key: design.funnel.key, name: design.funnel.name, record_type: design.funnel.record_type, kind: design.funnel.kind, stages, links: design.links.map((l: Row) => ({ exit_event: l.exit_event, to: l.to, ...(l.to_stage ? { to_stage: l.to_stage } : {}) })) });
}
