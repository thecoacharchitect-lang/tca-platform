/**
 * Task modules ("My work"): who may open which task, the client's team, and the GST reconciliation runs
 * with their history. Access model (agreed with Pankaj, 22 Dec 2026):
 *   owner  up to 2 per client. Sees every task and its history. Only VIEWS what task users decide,
 *          unless the owner is also given the task.
 *   user   sees only the tasks they were given, with that task's history.
 *   Each task includes the owners plus 2 users; the agency can raise that per client.
 * The database enforces the same rules (migration 0014); this file repeats the limits so the
 * platform can answer with a clear message, and so tests can run without a database.
 */
import { DbError, type Db, type Row } from "./db";
import { ValidationError, validate } from "./schema";

export const TASKS: Record<string, string> = { gst_recon: "GST reconciliation", marketing: "Marketing" };
export const MAX_OWNERS = 2;
export const INCLUDED_USERS = 2;

const API_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: API_HEADERS });
const fail = (status: number, error: string) => json({ error }, status);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WorkCtx {
  /** The caller's own database access (row-level security applies). */
  db: Db;
  /** Service access, used only for team changes after the caller is checked, and for people's emails. */
  svc: Db;
  wsId: string;
  userId: string | null;
  method: string;
  body: () => Promise<unknown>;
  /** A signed-in agency person (agency admin, or account manager/builder here). */
  agency: boolean;
  lookupEmail: (userId: string) => Promise<string | null>;
  /** An existing person's id, or null. */
  findUser: (email: string) => Promise<string | null>;
  /** Invites a new person by email (Supabase sends the email) and returns their id. */
  inviteUser: (email: string) => Promise<string>;
}

export interface Who {
  role: string | null;
  owner: boolean;
  agency: boolean;
  /** Tasks this person was given. */
  mine: Set<string>;
  enabled: Row[];
}

export async function who(x: Pick<WorkCtx, "db" | "wsId" | "userId" | "agency">): Promise<Who> {
  const [me] = x.userId ? await x.db.select("workspace_members", { workspace_id: x.wsId, user_id: x.userId }, { limit: 1 }) : [];
  const enabled = await x.db.select("workspace_tasks", { workspace_id: x.wsId });
  const mine = new Set<string>(x.userId ? (await x.db.select("member_tasks", { workspace_id: x.wsId, user_id: x.userId })).map((r) => String(r.task_key)) : []);
  return { role: me?.role ?? null, owner: me?.role === "owner", agency: x.agency, mine, enabled };
}

const isEnabled = (w: Who, key: string) => w.enabled.some((t) => t.task_key === key);
export const canView = (w: Who, key: string) => isEnabled(w, key) && (w.agency || w.owner || w.mine.has(key));
export const canWork = (w: Who, key: string) => isEnabled(w, key) && (w.agency || w.mine.has(key));
const canManageTeam = (w: Who) => w.owner || w.agency;

function dbProblem(err: unknown): Response | null {
  if (err instanceof DbError) {
    if (err.code === "23514") return fail(409, err.message.replace(/^.*?:\s*/, ""));
    if (err.code === "42501" || err.status === 403) return fail(403, "You can't do that here.");
  }
  return null;
}

export async function workRoute(x: WorkCtx, rest: string[]): Promise<Response | null> {
  const [a, b, c, d] = rest;
  if (a !== "work" && a !== "team" && a !== "recon") return null;
  try {
    const w = await who(x);
    if (a === "work" && !b && x.method === "GET") {
      const tasks = w.enabled
        .filter((t) => TASKS[t.task_key] && canView(w, String(t.task_key)))
        .map((t) => ({ key: t.task_key, name: TASKS[t.task_key], can_work: canWork(w, String(t.task_key)) }));
      return json({ role: w.role, is_owner: w.owner, can_manage_team: canManageTeam(w), tasks });
    }
    if (a === "team") return await team(x, w, rest.slice(1));
    if (a === "recon") return await recon(x, w, rest.slice(1));
    return fail(404, "Not found");
  } catch (err) {
    const r = dbProblem(err);
    if (r) return r;
    throw err;
  }
}

// ── Team ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Seats used and available for a task: users who are not owners. */
function seats(members: Row[], links: Row[], task: Row) {
  const owners = new Set(members.filter((m) => m.role === "owner").map((m) => String(m.user_id)));
  const used = new Set(links.filter((l) => l.task_key === task.task_key && !owners.has(String(l.user_id))).map((l) => String(l.user_id))).size;
  return { used, cap: INCLUDED_USERS + Number(task.extra_users ?? 0) };
}

async function team(x: WorkCtx, w: Who, rest: string[]): Promise<Response> {
  if (!canManageTeam(w)) return fail(403, "Only an owner can manage the team.");
  const [a, b, c] = rest;
  const load = async () => {
    const [members, links, tasks] = await Promise.all([
      x.svc.select("workspace_members", { workspace_id: x.wsId }),
      x.svc.select("member_tasks", { workspace_id: x.wsId }),
      x.svc.select("workspace_tasks", { workspace_id: x.wsId }),
    ]);
    return { members, links, tasks };
  };
  const taskList = (v: unknown, tasks: Row[]): string[] => {
    if (!Array.isArray(v) || v.some((k) => typeof k !== "string")) throw new ValidationError(["tasks must be a list of task keys"]);
    const keys = [...new Set(v as string[])];
    for (const k of keys) if (!tasks.some((t) => t.task_key === k)) throw new ValidationError([`unknown task: ${k}`]);
    return keys;
  };

  if (!a && x.method === "GET") {
    const { members, links, tasks } = await load();
    const items = await Promise.all(members.filter((m) => ["owner", "user"].includes(String(m.role))).map(async (m) => ({
      user_id: m.user_id,
      role: m.role,
      email: await x.lookupEmail(String(m.user_id)).catch(() => null),
      tasks: links.filter((l) => l.user_id === m.user_id).map((l) => l.task_key),
    })));
    return json({
      items,
      owners: members.filter((m) => m.role === "owner").length,
      max_owners: MAX_OWNERS,
      tasks: tasks.filter((t) => TASKS[t.task_key]).map((t) => ({ key: t.task_key, name: TASKS[t.task_key], ...seats(members, links, t) })),
    });
  }

  // Add a task user (or give an existing member more tasks).
  if (a === "users" && !b && x.method === "POST") {
    const raw = (await x.body()) as Row;
    const data = validate({ email: { type: "email", required: true } }, { email: raw?.email });
    const { members, links, tasks } = await load();
    const keys = taskList(raw?.tasks ?? [], tasks);
    let userId = await x.findUser(String(data.email));
    // Check the limits before an invite email goes out to a brand-new person.
    if (!userId) await grant(x, members, links, tasks, "new", "user", keys);
    userId ??= await x.inviteUser(String(data.email));
    const had = members.find((m) => m.user_id === userId);
    if (had && !["user", "owner"].includes(String(had.role))) return fail(409, "That person already works with this client in another role.");
    await grant(x, members, links, tasks, userId, had ? String(had.role) : "user", keys);
    if (!had) await x.svc.insert("workspace_members", { workspace_id: x.wsId, user_id: userId, role: "user" });
    for (const k of keys) await addLink(x, userId, k);
    return json({ user_id: userId }, 201);
  }

  // Add the second owner.
  if (a === "owners" && !b && x.method === "POST") {
    const data = validate({ email: { type: "email", required: true } }, await x.body());
    const { members } = await load();
    if (members.filter((m) => m.role === "owner").length >= MAX_OWNERS) return fail(409, `A client can have at most ${MAX_OWNERS} owners.`);
    const userId = (await x.findUser(String(data.email))) ?? (await x.inviteUser(String(data.email)));
    const had = members.find((m) => m.user_id === userId);
    if (had?.role === "owner") return fail(409, "That person is already an owner.");
    if (had && !["user"].includes(String(had.role))) return fail(409, "That person already works with this client in another role.");
    if (members.filter((m) => m.role === "owner").length >= MAX_OWNERS) return fail(409, `A client can have at most ${MAX_OWNERS} owners.`);
    if (had) await x.svc.updateWhere("workspace_members", { workspace_id: x.wsId, user_id: userId }, { role: "owner" });
    else await x.svc.insert("workspace_members", { workspace_id: x.wsId, user_id: userId, role: "owner" });
    return json({ user_id: userId }, 201);
  }

  const target = b && UUID.test(b) ? b.toLowerCase() : null;
  if (a === "members" && target && c === "tasks" && x.method === "PUT") {
    const raw = (await x.body()) as Row;
    const { members, links, tasks } = await load();
    const m = members.find((r) => r.user_id === target);
    if (!m || !["user", "owner"].includes(String(m.role))) return fail(404, "That person isn't on this client's team.");
    const keys = taskList(raw?.tasks, tasks);
    await grant(x, members, links, tasks, target, String(m.role), keys);
    for (const l of links.filter((r) => r.user_id === target && !keys.includes(String(r.task_key)))) await x.svc.deleteWhere("member_tasks", { workspace_id: x.wsId, user_id: target, task_key: String(l.task_key) });
    for (const k of keys) if (!links.some((l) => l.user_id === target && l.task_key === k)) await addLink(x, target, k);
    return json({ tasks: keys });
  }
  if (a === "members" && target && !c && x.method === "DELETE") {
    const { members } = await load();
    const m = members.find((r) => r.user_id === target);
    if (!m || !["user", "owner"].includes(String(m.role))) return fail(404, "That person isn't on this client's team.");
    if (m.role === "owner" && members.filter((r) => r.role === "owner").length <= 1) return fail(409, "A client needs at least one owner.");
    await x.svc.deleteWhere("member_tasks", { workspace_id: x.wsId, user_id: target });
    await x.svc.deleteWhere("telegram_links", { workspace_id: x.wsId, user_id: target });
    await x.svc.deleteWhere("workspace_members", { workspace_id: x.wsId, user_id: target });
    return json({ removed: true });
  }
  return fail(404, "Not found");
}

/** Refuses a change that would put a task over its user limit. Owners don't use a seat. */
async function grant(_x: WorkCtx, members: Row[], links: Row[], tasks: Row[], userId: string, role: string, keys: string[]): Promise<void> {
  if (role === "owner") return;
  for (const k of keys) {
    const t = tasks.find((r) => r.task_key === k)!;
    const { used, cap } = seats(members, links, t);
    const already = links.some((l) => l.user_id === userId && l.task_key === k);
    if (!already && used >= cap) throw new DbError(`This task includes ${cap} users. Ask your agency to add more.`, 409, "23514");
  }
}

async function addLink(x: WorkCtx, userId: string, task: string): Promise<void> {
  const [had] = await x.svc.select("member_tasks", { workspace_id: x.wsId, user_id: userId, task_key: task }, { limit: 1 });
  if (!had) await x.svc.insert("member_tasks", { workspace_id: x.wsId, user_id: userId, task_key: task });
}

// ── GST reconciliation runs and history ───────────────────────────────────────────────────────────────────────

const TASK = "gst_recon";
const ITEM_VALUE = /^[a-z_]{1,20}$/;
const b64ToBytes = (s: string): Uint8Array => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
const MAX_FILE_B64 = 8 * 1024 * 1024;

async function recon(x: WorkCtx, w: Who, rest: string[]): Promise<Response> {
  if (!canView(w, TASK)) return fail(403, "You don't have access to this task.");
  const [a, b, c] = rest;
  const needWork = () => (canWork(w, TASK) ? null : fail(403, w.owner ? "Owners can view this task. To work on it, ask to be given the task." : "You can view this task but not change it."));

  if (a === "runs" && !b) {
    if (x.method === "GET") {
      const runs = await x.db.select("recon_runs", { workspace_id: x.wsId, task_key: TASK }, { order: { column: "created_at" }, limit: 200 });
      const files = await x.db.select("recon_files", { workspace_id: x.wsId });
      const names = new Map<string, string | null>();
      for (const id of new Set(runs.flatMap((r) => [r.created_by, r.finished_by]).filter(Boolean).map(String))) names.set(id, await x.lookupEmail(id).catch(() => null));
      return json({ items: runs.map((r) => ({ ...r, created_by_email: names.get(String(r.created_by)) ?? null, finished_by_email: names.get(String(r.finished_by)) ?? null, files: files.filter((f) => f.run_id === r.id).map((f) => ({ id: f.id, kind: f.kind, filename: f.filename, bytes: f.bytes })) })), can_work: canWork(w, TASK) });
    }
    if (x.method === "POST") {
      const denied = needWork(); if (denied) return denied;
      const raw = (await x.body()) as Row;
      const data = validate({ title: { type: "string", required: true, max: 200 }, period_label: { type: "string", max: 40 } }, { title: raw?.title, period_label: raw?.period_label });
      if (!raw?.input || typeof raw.input !== "object") throw new ValidationError(["input is required"]);
      const run = await x.db.insert("recon_runs", { workspace_id: x.wsId, task_key: TASK, title: data.title, period_label: data.period_label ?? "", status: "draft", summary: typeof raw.summary === "object" && raw.summary ? raw.summary : {}, created_by: x.userId });
      await x.db.insert("recon_inputs", { run_id: run.id, workspace_id: x.wsId, data: raw.input });
      return json({ run }, 201);
    }
    return fail(405, "Method not allowed");
  }

  const rid = b && UUID.test(b) ? b.toLowerCase() : null;
  if (a === "runs" && rid && !c && x.method === "GET") {
    const [run] = await x.db.select("recon_runs", { id: rid, workspace_id: x.wsId }, { limit: 1 });
    if (!run) return fail(404, "Run not found");
    const [input] = await x.db.select("recon_inputs", { run_id: rid }, { limit: 1 });
    const items = await x.db.select("recon_items", { run_id: rid });
    const files = await x.db.select("recon_files", { run_id: rid });
    const names = new Map<string, string | null>();
    for (const id of new Set([run.created_by, run.finished_by, ...items.map((i) => i.changed_by)].filter(Boolean).map(String))) names.set(id, await x.lookupEmail(id).catch(() => null));
    return json({
      run: { ...run, created_by_email: names.get(String(run.created_by)) ?? null, finished_by_email: names.get(String(run.finished_by)) ?? null },
      input: input?.data ?? null,
      items: items.map((i) => ({ key: i.item_key, value: i.value, by: i.changed_by, by_email: names.get(String(i.changed_by)) ?? null, at: i.changed_at })),
      files: files.map((f) => ({ id: f.id, kind: f.kind, filename: f.filename, bytes: f.bytes })),
      can_work: canWork(w, TASK) && run.status === "draft",
    });
  }

  // Decisions and Done marks, saved as they happen, each with who and when.
  if (a === "runs" && rid && c === "items" && x.method === "PUT") {
    const denied = needWork(); if (denied) return denied;
    const [run] = await x.db.select("recon_runs", { id: rid, workspace_id: x.wsId }, { limit: 1 });
    if (!run) return fail(404, "Run not found");
    if (run.status !== "draft") return fail(409, "This run is finished and locked.");
    const raw = (await x.body()) as Row;
    const items = raw?.items && typeof raw.items === "object" && !Array.isArray(raw.items) ? (raw.items as Row) : null;
    if (!items) throw new ValidationError(["items must be an object of key: value"]);
    const keys = Object.keys(items);
    if (keys.length > 1000) throw new ValidationError(["too many items in one call"]);
    for (const k of keys) {
      if (k.length < 1 || k.length > 200) throw new ValidationError(["an item key is too long"]);
      if (typeof items[k] !== "string" || !ITEM_VALUE.test(items[k] as string)) throw new ValidationError([`bad value for ${k}`]);
    }
    const now = new Date().toISOString();
    for (const k of keys) {
      const patch = { value: items[k], changed_by: x.userId, changed_at: now };
      const [had] = await x.db.updateWhere("recon_items", { run_id: rid, item_key: k }, patch);
      if (!had) await x.db.insert("recon_items", { run_id: rid, workspace_id: x.wsId, item_key: k, ...patch });
    }
    if (raw.summary && typeof raw.summary === "object") await x.db.updateWhere("recon_runs", { id: rid, status: "draft" }, { summary: raw.summary });
    return json({ saved: keys.length, at: now });
  }

  // Finish: keep the final Excel and PDF in history and lock the run.
  if (a === "runs" && rid && c === "final" && x.method === "POST") {
    const denied = needWork(); if (denied) return denied;
    const [run] = await x.db.select("recon_runs", { id: rid, workspace_id: x.wsId }, { limit: 1 });
    if (!run) return fail(404, "Run not found");
    if (run.status !== "draft") return fail(409, "This run is already finished.");
    const raw = (await x.body()) as Row;
    const base = String(raw?.filename_base ?? run.title).replace(/[^\p{L}\p{N} ._-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "GST reconciliation";
    const blobs: [string, string][] = [["xlsx", String(raw?.xlsx ?? "")], ["pdf", String(raw?.pdf ?? "")]];
    for (const [kind, data] of blobs) {
      if (!data || data.length > MAX_FILE_B64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new ValidationError([`${kind} file is missing or too large`]);
    }
    for (const [kind, data] of blobs) {
      const file = await x.db.insert("recon_files", { run_id: rid, workspace_id: x.wsId, kind, filename: `${base} final.${kind}`, bytes: Math.floor((data.length * 3) / 4) });
      await x.db.insert("recon_blobs", { file_id: file.id, workspace_id: x.wsId, data });
    }
    const [done] = await x.db.updateWhere("recon_runs", { id: rid, status: "draft" }, { status: "final", finished_by: x.userId, finished_at: new Date().toISOString(), summary: raw?.summary && typeof raw.summary === "object" ? raw.summary : run.summary });
    return json({ run: done });
  }

  if (a === "files" && rid && !c && x.method === "GET") {
    const [file] = await x.db.select("recon_files", { id: rid, workspace_id: x.wsId }, { limit: 1 });
    const [blob] = file ? await x.db.select("recon_blobs", { file_id: rid }, { limit: 1 }) : [];
    if (!file || !blob) return fail(404, "File not found");
    const type = file.kind === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    return new Response(b64ToBytes(String(blob.data)), { headers: { ...API_HEADERS, "Content-Type": type, "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(String(file.filename))}` } });
  }
  return fail(404, "Not found");
}
