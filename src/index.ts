/**
 * The Coach Architect platform Worker.
 *
 *   /app, /console      the client dashboard and the agency console (pages)
 *   /api/...            the client dashboard API (a signed-in person's Supabase token; row-level security applies)
 *   /admin/...          the agency console API (ADMIN_TOKEN; service key)
 *   /keystone/...       Keystone automations writing into a workspace (signed with KEYSTONE_SHARED_SECRET)
 *   /telegram/webhook   the client Telegram bot
 */
import { TASKS, workRoute, who, canView, canWork } from "./work";
import { waitingPosts, postApproval } from "./calendar";
import { telegramHookSecret, bearer, jwtSub, looksLikeLiveJwt, safeEqual, verifyKeystone } from "./auth";
import { Approvals, type Decision } from "./approvals";
import { marketingRoute } from "./marketing";
import { publicRecording, removeRecordingFiles, supabaseVault, sweepRecordings, type Vault } from "./recordings";
import { connectionsCall } from "./connections";
import { publishDue, captureLeads, keystonePublish } from "./publish";
import { planContent, produceContent, claudeWriter } from "./generate";
import { browserDraw } from "./render";
import { ASSETS, pageHeaders } from "./assets";
import { acceptTerms, erasePerson, exportPerson, LEGAL, retention, termsStatus } from "./legal";
import { createDraft, getDesign, saveDesign, setStatus, simulate, toTemplate } from "./builder";
import { importContacts, parseCsv, rowsToContacts, IMPORT_BATCH } from "./importer";
import { Crm, NotFound, type Actor } from "./crm";
import { DbError, PostgrestDb, type Db, type Row } from "./db";
import { FunnelEngine, RECORD_TABLES, type WaitTimers } from "./funnels";
import { KeystoneSender, Outbox, type RetryScheduler, type Sender } from "./outbox";
import { DurableTimers, QueueRetries } from "./runtime";
import { ENTITIES, isUuid, validate, ValidationError, type Field } from "./schema";
import { BotApi, TelegramBot, type TelegramApi } from "./telegram";
import { checkDef, installFunnels, PACKS, type FunnelDef } from "./templates";
import { report, upsertMetrics } from "./reports";

export { FunnelTimer } from "./runtime";

export interface Env {
  /** Writes marketing content (secret) and draws its images (Browser Rendering binding). */
  ANTHROPIC_API_KEY?: string;
  BROWSER?: unknown;
  ENVIRONMENT: string;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_KEY: string;
  ADMIN_TOKEN: string;
  KEYSTONE_URL?: string;
  KEYSTONE_SHARED_SECRET?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_BOT_USERNAME?: string;
  /** "on" once Google sign-in is switched on in Supabase (Authentication → Providers → Google). */
  GOOGLE_SIGNIN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  APP_URL?: string;
  DISPATCH_QUEUE?: Queue;
  FUNNEL_TIMER?: DurableObjectNamespace;
  /** Postgres schema holding the platform's tables (default "tca", inside Keystone's project). */
  SUPABASE_SCHEMA?: string;
  RATE_LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

/** Lets tests swap the outside world. */
export interface Deps {
  userDb(env: Env, token: string): Db;
  serviceDb(env: Env): Db;
  sender(env: Env): Sender;
  retries(env: Env): RetryScheduler;
  timers(env: Env): WaitTimers;
  telegram(env: Env): TelegramApi;
  /** Asks Supabase who owns this token (verified), or null. */
  authUser(env: Env, token: string): Promise<{ id: string; email?: string } | null>;
  /** Invites a person by email (Supabase sends the email) and returns their user id. */
  inviteUser(env: Env, email: string): Promise<string>;
  /** The id of a person who already has an account, or null (service key). */
  findUser(env: Env, email: string): Promise<string | null>;
  /** A person's email, for the agency console (service key). */
  lookupUser(env: Env, id: string): Promise<{ email?: string } | null>;
  /** The private folder for clone recordings. */
  vault(env: Env): Vault;
  /** True when this key may make another request now. */
  allow(env: Env, key: string): Promise<boolean>;
}

const defaultDeps: Deps = {
  userDb: (env, token) => new PostgrestDb(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, token, undefined, env.SUPABASE_SCHEMA ?? "tca"),
  serviceDb: (env) => new PostgrestDb(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY, env.SUPABASE_SERVICE_KEY, undefined, env.SUPABASE_SCHEMA ?? "tca"),
  sender: (env) => new KeystoneSender(env.KEYSTONE_URL ?? "", env.KEYSTONE_SHARED_SECRET ?? ""),
  retries: (env) => new QueueRetries(env.DISPATCH_QUEUE),
  timers: (env) => new DurableTimers(env.FUNNEL_TIMER),
  telegram: (env) => new BotApi(env.TELEGRAM_BOT_TOKEN ?? ""),
  async authUser(env, token) {
    const res = await fetch(`${env.SUPABASE_URL.replace(/\/+$/, "")}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } });
    if (!res.ok) return null;
    const u = (await res.json()) as Row;
    return u?.id ? { id: u.id, email: u.email } : null;
  },
  async inviteUser(env, email) {
    // Supabase takes the return address as ?redirect_to= on the link (it must be in Auth → Redirect URLs).
    const back = env.APP_URL ? `?redirect_to=${encodeURIComponent(`${env.APP_URL.replace(/\/+$/, "")}/app`)}` : "";
    const res = await fetch(`${env.SUPABASE_URL.replace(/\/+$/, "")}/auth/v1/invite${back}`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ email, data: {} }),
    });
    const u = (await res.json().catch(() => ({}))) as Row;
    if (!res.ok || !u?.id) throw new ValidationError([`could not invite ${email}: ${u?.msg ?? u?.error_description ?? res.status}`]);
    return u.id;
  },
  async findUser(env, email) {
    const res = await fetch(`${env.SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/rpc/user_id_by_email`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, "Content-Type": "application/json", "Content-Profile": env.SUPABASE_SCHEMA ?? "tca", "Accept-Profile": env.SUPABASE_SCHEMA ?? "tca" },
      body: JSON.stringify({ p_email: email }),
    });
    if (!res.ok) throw new Error(`user lookup failed: ${res.status}`);
    const id = await res.json().catch(() => null);
    return typeof id === "string" && isUuid(id) ? id : null;
  },
  async lookupUser(env, id) {
    const res = await fetch(`${env.SUPABASE_URL.replace(/\/+$/, "")}/auth/v1/admin/users/${encodeURIComponent(id)}`, { headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}` } });
    if (!res.ok) return null;
    const u = (await res.json()) as Row;
    return { email: u?.email };
  },
  vault: (env) => supabaseVault(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY),
  async allow(env, key) {
    if (!env.RATE_LIMITER) return true;
    return (await env.RATE_LIMITER.limit({ key })).success;
  },
};

/** Writes one audit entry. Never blocks the request if it fails. */
export async function audit(db: Db, e: { workspace_id?: string | null; actor_kind: string; actor_id?: string | null; action: string; target?: string | null; detail?: Row }): Promise<void> {
  try {
    await db.insert("audit_log", { workspace_id: e.workspace_id ?? null, actor_kind: e.actor_kind, actor_id: e.actor_id ?? null, action: e.action, target: e.target ?? null, detail: e.detail ?? {}, at: new Date().toISOString() });
  } catch (err) {
    console.error("audit failed", err instanceof Error ? err.message : err);
  }
}

/** An existing person's id, or a new invite (Supabase sends the email). */
async function userFor(env: Env, deps: Deps, email: string): Promise<string> {
  return (await deps.findUser(env, email)) ?? (await deps.inviteUser(env, email));
}

/** Adds a person to a workspace, or changes their role if they are already in it. */
async function addMember(db: Db, wsId: string, userId: string, role: string): Promise<Row> {
  const [had] = await db.updateWhere("workspace_members", { workspace_id: wsId, user_id: userId }, { role });
  return had ?? (await db.insert("workspace_members", { workspace_id: wsId, user_id: userId, role }));
}

/** Agency people: agency admins (every client) and account managers or builders (their clients). */
const AGENCY_ROLES = ["builder", "account_manager"];
async function isAgencyAdmin(db: Db, userId: string | null): Promise<boolean> {
  if (!userId) return false;
  return (await db.select("agency_admins", { user_id: userId }, { limit: 1 })).length > 0;
}

const CSV_TYPES: Record<string, string> = { contacts: "contacts", companies: "companies", deals: "deals", orders: "orders", tickets: "tickets", quotes: "quotes", payments: "payments", activities: "activities" };

/** CSV with formula-injection protection (cells starting with = + - @ are quoted with a leading apostrophe). */
export function toCsv(rows: Row[]): string {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((c) => c !== "search_text");
  const cell = (v: unknown) => {
    let t = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n");
}

const API_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: API_HEADERS });
const fail = (status: number, error: string, extra: Row = {}) => json({ error, ...extra }, status);
const noContent = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

const MAX_BODY = 256 * 1024;

/** GST reconciliation uploads carry a month's parsed invoices and the final files, so they get a bigger limit. */
const MAX_BODY_RECON = 14 * 1024 * 1024;
const MAX_BODY_CREATIVE = 3 * 1024 * 1024;

/** Finished creatives go to the public "marketing" bucket: the social networks fetch them by link. */
async function uploadCreative(env: Env, path: string, image: Uint8Array, type = "image/jpeg"): Promise<string> {
  const base = env.SUPABASE_URL.replace(/\/+$/, "");
  const res = await fetch(`${base}/storage/v1/object/marketing/${path}`, {
    method: "POST",
    headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, "Content-Type": type },
    body: image,
  });
  if (!res.ok) throw new DbError("The image could not be stored", 502);
  return `${base}/storage/v1/object/public/marketing/${path}`;
}

async function readBody(req: Request, max = MAX_BODY): Promise<string> {
  const len = Number(req.headers.get("Content-Length") ?? "0");
  if (len > max) throw new ValidationError(["body is too large"]);
  const text = await req.text();
  if (text.length > max) throw new ValidationError(["body is too large"]);
  return text;
}

function parseJson(text: string): unknown {
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ValidationError(["body is not valid JSON"]);
  }
}

const field = (body: unknown, name: string): string => {
  const v = (body as Row | null)?.[name];
  if (typeof v !== "string" || !v.trim()) throw new ValidationError([`${name} is required`]);
  return v.trim();
};

const WORKSPACE_FIELDS: Record<string, Field> = {
  slug: { type: "string", required: true, max: 41 },
  name: { type: "string", required: true, max: 120 },
  kind: { type: "string", oneOf: ["client", "agency"] },
  plan: { type: "string", oneOf: ["starter", "growth", "scale", "internal"] },
  timezone: { type: "string", max: 60 },
  currency: { type: "currency" },
  language: { type: "string", max: 10 },
  brand: { type: "json" },
};

const ROLES = ["owner", "approver", "viewer", "builder", "account_manager", "user"] as const;

const MEMBER_FIELDS: Record<string, Field> = {
  user_id: { type: "uuid", required: true },
  role: { type: "string", required: true, oneOf: ROLES },
  telegram_chat_id: { type: "string", max: 40 },
};

/** Keystone calls a month included in each plan; above it, usage is billed (see the blueprint). */
export const FAIR_USE: Record<string, number | null> = { starter: 3000, growth: 10000, scale: 30000, internal: null };

interface Ctx {
  env: Env;
  deps: Deps;
  db: Db;
  wsId: string;
  actor: Actor;
  userId: string | null;
  url: URL;
  method: string;
  body: () => Promise<unknown>;
  outbox: Outbox;
  bot: TelegramBot;
  token?: string;
  headers?: Headers;
  /** A signed-in agency person (agency admin, or account manager/builder in this workspace). */
  agency?: boolean;
}

function makeOutbox(env: Env, deps: Deps) {
  return new Outbox(deps.serviceDb(env), deps.sender(env), deps.retries(env));
}

function makeBot(env: Env, deps: Deps, outbox: Outbox) {
  return new TelegramBot(deps.serviceDb(env), deps.telegram(env), outbox, env.APP_URL ?? "");
}

/** Routes under one workspace, shared by /api, /admin and /keystone. */
async function workspaceRoute(c: Ctx, rest: string[]): Promise<Response> {
  const { method } = c;
  const crm = new Crm(c.db, c.wsId, c.actor);
  const wsRow = await crm.workspace(); // 404 when the caller can't see this workspace
  const isAgency = !c.token && c.actor !== "automation";
  if (wsRow.status === "closing" && method !== "GET" && !isAgency) return fail(403, `This workspace is closing; data will be deleted after ${wsRow.delete_after}. Export it from the dashboard.`);
  const engine = () => new FunnelEngine(c.db, c.outbox, c.deps.timers(c.env), c.wsId, c.actor);
  const approvals = () => new Approvals(c.actor === "automation" || !c.token ? c.deps.serviceDb(c.env) : c.db, c.wsId, c.outbox, c.bot, c.deps.serviceDb(c.env));
  const [a, b, d] = rest;
  // Task modules, the client's team and GST reconciliation history. Open to clients even when "client can edit" is off,
  // because who may do what inside them is decided by the task rules (see work.ts and migration 0014).
  if (c.actor !== "automation" && (a === "work" || a === "team" || a === "recon")) {
    const res = await workRoute(
      {
        db: c.db, svc: c.deps.serviceDb(c.env), wsId: c.wsId, userId: c.userId, method, body: c.body,
        agency: !!c.agency || (!c.token && c.actor === "agency"),
        lookupEmail: async (id) => (await c.deps.lookupUser(c.env, id))?.email ?? null,
        findUser: (email) => c.deps.findUser(c.env, email),
        inviteUser: (email) => c.deps.inviteUser(c.env, email),
      },
      rest,
    );
    if (res) return res;
  }
  // Approvals are the client's decision: agency people see them but don't decide them.
  if (((c.token && c.agency) || (!c.token && c.actor === "agency")) && a === "approvals" && method !== "GET") return fail(403, "Approvals are your client's decision. They approve from their dashboard or Telegram.");
  // Done-for-you: unless the agency switched "Client can edit" on, client people only see, approve and ask.
  if (c.token && method !== "GET" && wsRow.client_can_edit !== true) {
    const allowed = a === "approvals" || a === "terms" || a === "telegram" || (a === "requests" && method === "POST") || (a === "contacts" && d === "erase") || (a === "tasks" && !!b && !d && method === "PATCH") ||
      // Approving marketing content is the client's decision, like any approval.
      (a === "marketing" && b === "posts" && rest.length === 4 && rest[3] === "decide" && method === "POST") ||
      // Connecting their own accounts: marketing.ts allows a client person only "connect".
      (a === "marketing" && b === "connections" && rest.length === 2 && method === "POST");
    if (!allowed && !c.agency) return fail(403, "Your agency takes care of this for you. Raise a change request if something should change.");
    if (a === "tasks" && !c.agency) {
      const patch = ((await c.body()) ?? {}) as Row;
      if (Object.keys(patch).some((k) => k !== "status")) return fail(403, "You can tick tasks off; your agency changes the rest.");
      return json({ item: await crm.update("tasks", b, { status: field(patch, "status") }) });
    }
  }

  if (!a) return method === "GET" ? json({ workspace: await crm.workspace() }) : fail(405, "Method not allowed");

  // Marketing module. Comes after the done-for-you check above, so that rule applies to it too.
  if (a === "marketing" && c.actor !== "automation") {
    return marketingRoute({ db: c.db, svc: c.deps.serviceDb(c.env), vault: c.deps.vault(c.env), upload: (path, image, type) => uploadCreative(c.env, path, image, type), wsId: c.wsId, userId: c.userId, method, body: c.body, agency: !!c.agency || (!c.token && c.actor === "agency"), clientCanEdit: wsRow.client_can_edit === true, connections: (req2) => connectionsCall(c.env, c.wsId, req2.action === "connect" ? { ...req2, business: wsRow.name, back: `${(c.env.APP_URL || c.url.origin).replace(/\/+$/, "")}/app?open=connections&ws=${c.wsId}` } : req2) }, rest.slice(1));
  }

  // ── Funnels ──
  if (a === "funnels") {
    if (!b && method === "GET") return json({ items: await engine().overview() });
    if (b && !d && method === "GET") return json(await engine().board(b));
    if (b && d === "enter" && method === "POST") {
      const body = await c.body();
      const stage = (body as Row)?.stage;
      return json({ membership: await engine().enter(b, field(body, "record_id"), typeof stage === "string" ? stage : undefined) }, 201);
    }
    return fail(405, "Method not allowed");
  }
  if (a === "memberships" && b && isUuid(b) && method === "POST") {
    const body = await c.body();
    if (d === "move") return json({ membership: await engine().move(b, field(body, "stage")) });
    if (d === "exit") return json({ started: await engine().exit(b, field(body, "event")) });
    return fail(404, "Not found");
  }

  // ── Approvals ──
  if (a === "approvals") {
    if (!b && method === "GET") {
      const status = c.url.searchParams.get("status") ?? "pending";
      const items = await approvals().list(status);
      // People also see what modules hold for their decision. Automations get approval records only.
      if (status !== "pending" || c.actor === "automation") return json({ items });
      const w = await who({ db: c.db, wsId: c.wsId, userId: c.userId, agency: !!c.agency || (!c.token && c.actor === "agency") });
      if (!canView(w, "marketing")) return json({ items });
      const canDecide = !w.agency && !!c.userId && canWork(w, "marketing");
      return json({ items: [...items, ...(await waitingPosts(c.db, c.wsId)).map((p) => postApproval(p, canDecide))] });
    }
    if (!b && method === "POST") {
      if (c.actor !== "automation" && c.token) return fail(403, "Approvals are created by automations");
      return json({ approval: await approvals().create(await c.body()) }, 201);
    }
    if (b && isUuid(b) && d === "decide" && method === "POST") {
      if (c.actor === "automation") return fail(403, "Automations cannot decide approvals");
      const body = (await c.body()) as Row;
      const decided = await approvals().decide(b, field(body, "decision") as Decision, { note: body?.note, userId: c.userId, via: "dashboard" });
      await audit(c.deps.serviceDb(c.env), { workspace_id: c.wsId, actor_kind: c.token ? "user" : "agency", actor_id: c.userId, action: `approval.${decided.status}`, target: decided.id });
      return json({ approval: decided });
    }
    return fail(405, "Method not allowed");
  }

  // ── Change requests ──
  if (a === "requests" && !b) {
    if (method === "GET") return json({ items: await c.db.select("change_requests", { workspace_id: c.wsId }, { order: { column: "created_at" }, limit: 200 }) });
    if (method === "POST") {
      if (c.actor === "automation") return fail(403, "Not for automations");
      const data = validate({ title: { type: "string", required: true, max: 200 }, details: { type: "text", max: 4000 } }, await c.body());
      return json({ request: await c.db.insert("change_requests", { ...data, workspace_id: c.wsId, created_by: c.userId, size: "unsized", status: "open" }) }, 201);
    }
    return fail(405, "Method not allowed");
  }

  // ── Telegram ──
  if (a === "telegram" && b === "link" && method === "POST") {
    if (!c.token) return fail(403, "Only people can link Telegram");
    const user = await c.deps.authUser(c.env, c.token);
    if (!user) return fail(401, "Sign in again");
    const svc = c.deps.serviceDb(c.env);
    const [member] = await svc.select("workspace_members", { workspace_id: c.wsId, user_id: user.id }, { limit: 1 });
    if (!member) return fail(403, "You are not a member of this workspace");
    const code = [...crypto.getRandomValues(new Uint8Array(12))].map((x) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[x % 32]).join("");
    await svc.insert("telegram_links", { code, workspace_id: c.wsId, user_id: user.id, expires_at: new Date(Date.now() + 15 * 60e3).toISOString() });
    const bot = c.env.TELEGRAM_BOT_USERNAME;
    return json({ code, url: bot ? `https://t.me/${bot}?start=${code}` : null, expires_in_minutes: 15 }, 201);
  }
  if (a === "notify" && !b && method === "POST") {
    if (c.actor !== "automation") return fail(403, "Only automations send alerts");
    const body = (await c.body()) as Row;
    const link = body?.link && typeof body.link === "object" ? { text: String(body.link.text ?? "Open"), url: String(body.link.url ?? "") } : undefined;
    return json({ sent_to: await c.bot.notify(c.wsId, field(body, "text"), link) });
  }

  // ── Lead intake (Keystone): add or merge the contact and put it into a funnel, in one call ──
  if (a === "leads" && !b && method === "POST") {
    if (c.actor !== "automation") return fail(403, "Only automations send leads");
    const body = ((await c.body()) ?? {}) as Row;
    const { funnel = "lead", stage, ...fields } = body;
    if (typeof funnel !== "string" || (stage !== undefined && typeof stage !== "string")) throw new ValidationError(["funnel and stage must be text"]);
    const r = await crm.upsertContact(fields);
    let membership: Row | null = null;
    let note: string | null = null;
    try {
      membership = await engine().enter(funnel, r.contact.id, stage);
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err;
      note = err.problems.join("; ");
    }
    return json({ contact: r.contact, merged: r.merged, membership, note }, r.merged ? 200 : 201);
  }

  // ── B2B prospects (Keystone or agency): a company and its people, into a company funnel ──
  if (a === "prospects" && !b && method === "POST") {
    if (c.token) return fail(403, "Prospects come from automations or the agency");
    const body = ((await c.body()) ?? {}) as Row;
    const { company: companyIn, people = [], funnel = "lead", stage } = body;
    if (!companyIn || typeof companyIn !== "object") throw new ValidationError(["company is required"]);
    if (!Array.isArray(people) || people.length > 20) throw new ValidationError(["people must be a list of up to 20"]);
    if (typeof funnel !== "string" || (stage !== undefined && typeof stage !== "string")) throw new ValidationError(["funnel and stage must be text"]);
    const { company, merged } = await crm.upsertCompany(companyIn);
    const contacts: Row[] = [];
    const problems: string[] = [];
    for (const [i, p] of people.entries()) {
      try {
        const { role: rawRole, ...person } = (p ?? {}) as Row;
        const role = typeof rawRole === "string" ? rawRole.slice(0, 80) : undefined;
        const r = await crm.upsertContact({ ...person, company_id: company.id, ...(role ? { custom: { ...(person.custom ?? {}), role } } : {}) });
        if (!r.contact.company_id) await crm.update("contacts", r.contact.id, { company_id: company.id });
        contacts.push(r.contact);
      } catch (err) {
        if (!(err instanceof ValidationError)) throw err;
        problems.push(`person ${i + 1}: ${err.problems.join("; ")}`);
      }
    }
    let membership: Row | null = null;
    try {
      membership = funnel ? await engine().enter(funnel, company.id, stage) : null;
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err;
      problems.push(err.problems.join("; "));
    }
    return json({ company, merged, contacts, membership, problems }, merged ? 200 : 201);
  }

  // ── Company people ──
  if (a === "companies" && b && d === "contacts" && method === "GET") {
    await crm.get("companies", b);
    return json({ items: await c.db.select("contacts", { workspace_id: c.wsId, company_id: b }, { order: { column: "created_at", ascending: true }, limit: 200 }) });
  }

  // ── Ad metrics (Keystone) and reports ──
  if (a === "metrics" && !b && method === "POST") {
    if (c.actor !== "automation" && c.token) return fail(403, "Metrics come from automations");
    return json({ items: await upsertMetrics(c.deps.serviceDb(c.env), c.wsId, await c.body()) });
  }
  if (a === "reports" && !b && method === "GET") {
    return json(await report(c.db, c.wsId, Number(c.url.searchParams.get("days") ?? "30") || 30));
  }

  // ── Payments: recorded once per provider reference, by Keystone or the agency ──
  if (a === "payments" && !b && method === "POST") {
    if (c.token) return fail(403, "Payments are recorded from the payment provider");
    const r = await crm.recordPayment(await c.body());
    let moved: Row | null = null;
    if (!r.duplicate && r.payment.status === "paid" && r.payment.order_id) moved = await markOrderPaid(c, engine(), r.payment.order_id);
    return json({ item: r.payment, duplicate: r.duplicate, moved }, r.duplicate ? 200 : 201);
  }
  const ent = ENTITIES[a];
  if (ent && c.token && ent.clientReadOnly && method !== "GET") return fail(403, "This is read-only here");
  if (ent && ent.noDelete && method === "DELETE") return fail(403, "These records can't be deleted");

  // ── Export (owners and the agency): CSV of one record type ──
  if (a === "export" && b && !d && method === "GET") {
    const table = CSV_TYPES[b];
    if (!table) return fail(404, "Unknown export");
    if (c.actor === "automation") return fail(403, "Not for automations");
    if (c.token) {
      const [me] = await c.db.select("workspace_members", { workspace_id: c.wsId, user_id: c.userId ?? "" }, { limit: 1 });
      if (me?.role !== "owner") return fail(403, "Only the workspace owner can export");
    }
    const rows = await c.db.select(table, { workspace_id: c.wsId }, { order: { column: table === "activities" ? "occurred_at" : "created_at" }, limit: 50000 });
    await audit(c.deps.serviceDb(c.env), { workspace_id: c.wsId, actor_kind: c.token ? "user" : "agency", actor_id: c.userId, action: "export", target: b, detail: { rows: rows.length } });
    return new Response(toCsv(rows), { headers: { ...API_HEADERS, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${wsRow.slug}-${b}-${new Date().toISOString().slice(0, 10)}.csv"` } });
  }

  // ── What runs for this business, in plain words (client read-only; no Keystone paths) ──
  if (a === "automations" && !b && method === "GET") {
    const funnels = (await c.db.select("funnels", { workspace_id: c.wsId }, { order: { column: "position", ascending: true } })).filter((f) => f.status !== "draft");
    const stages = funnels.length ? await c.db.selectIn("funnel_stages", { workspace_id: c.wsId }, "funnel_id", funnels.map((f) => f.id)) : [];
    const autos = stages.length ? await c.db.selectIn("stage_automations", { workspace_id: c.wsId, active: true }, "stage_id", stages.map((s) => s.id)) : [];
    return json({
      items: funnels.map((f) => ({
        key: f.key, name: f.name, kind: f.kind, record_type: f.record_type,
        stages: stages.filter((s) => s.funnel_id === f.id).sort((x, y) => x.position - y.position).map((s) => ({
          name: s.name, wait_hours: s.wait_hours === null || s.wait_hours === undefined ? null : Number(s.wait_hours),
          tasks: (Array.isArray(s.checklist) ? s.checklist : []).map((t: Row) => t.title),
          steps: autos.filter((x) => x.stage_id === s.id).sort((x, y) => (x.position ?? 0) - (y.position ?? 0)).map((x) => ({ event: x.event, app: x.app ?? null, label: x.label ?? "" })),
        })),
      })),
    });
  }

  // ── Contact import (owners and the agency), 250 rows per call ──
  if (a === "import" && b === "contacts" && !d && method === "POST") {
    if (c.actor === "automation") return fail(403, "Automations send leads one by one");
    if (c.token) {
      const [me] = await c.db.select("workspace_members", { workspace_id: c.wsId, user_id: c.userId ?? "" }, { limit: 1 });
      if (me?.role !== "owner") return fail(403, "Only the workspace owner can import");
    }
    const body = ((await c.body()) ?? {}) as Row;
    const offset = Number(body.offset ?? 0);
    if (!Number.isInteger(offset) || offset < 0) throw new ValidationError(["offset must be a whole number"]);
    for (const k of ["tag", "source", "funnel"]) if (body[k] !== undefined && (typeof body[k] !== "string" || body[k].length > 60)) throw new ValidationError([`${k} must be short text`]);
    let all: Row[];
    if (typeof body.csv === "string") all = rowsToContacts(parseCsv(body.csv));
    else if (Array.isArray(body.rows)) all = body.rows;
    else throw new ValidationError(["send csv (text) or rows (a list)"]);
    if (!all.length) throw new ValidationError(["no rows found under the header line"]);
    const batch = all.slice(offset, offset + IMPORT_BATCH);
    const result = await importContacts(crm, body.funnel ? engine() : null, batch, { tag: body.tag, source: body.source, funnel: body.funnel, rowOffset: offset });
    const next = offset + IMPORT_BATCH < all.length ? offset + IMPORT_BATCH : null;
    await audit(c.deps.serviceDb(c.env), { workspace_id: c.wsId, actor_kind: c.token ? "user" : "agency", actor_id: c.userId, action: "import", target: "contacts", detail: { offset, created: result.created, merged: result.merged, failed: result.failed.length } });
    return json({ ...result, total: all.length, next_offset: next });
  }

  // ── Legal: terms each person must accept ──
  if (a === "terms" && c.token && c.userId) {
    const [me] = await c.db.select("workspace_members", { workspace_id: c.wsId, user_id: c.userId }, { limit: 1 });
    const service = c.deps.serviceDb(c.env);
    if (!b && method === "GET") return json({ items: await termsStatus(service, c.wsId, c.userId, me?.role) });
    if (b === "accept" && !d && method === "POST") {
      const docs = (((await c.body()) ?? {}) as Row).documents;
      if (!Array.isArray(docs) || !docs.every((x) => typeof x === "string" && x in LEGAL)) throw new ValidationError(["documents must list terms to accept"]);
      const items = await acceptTerms(service, c.wsId, c.userId, me?.role, docs, { ip: c.headers?.get("CF-Connecting-IP"), userAgent: c.headers?.get("User-Agent") });
      await audit(service, { workspace_id: c.wsId, actor_kind: "user", actor_id: c.userId, action: "terms.accepted", detail: { documents: docs } });
      return json({ items });
    }
  }

  // ── Data requests from a person in the CRM (owners and the agency) ──
  if (a === "contacts" && b && (d === "data" || d === "erase")) {
    if (c.actor === "automation") return fail(403, "Not for automations");
    if (c.token) {
      const [me] = await c.db.select("workspace_members", { workspace_id: c.wsId, user_id: c.userId ?? "" }, { limit: 1 });
      if (me?.role !== "owner") return fail(403, "Only the workspace owner can handle data requests");
    }
    const service = c.deps.serviceDb(c.env);
    await crm.get("contacts", b); // the caller must be able to see this person
    const raw = method === "POST" ? (((await c.body()) ?? {}) as Row) : {};
    const note = typeof raw.note === "string" ? raw.note.slice(0, 500) : null;
    if (d === "data" && method === "GET") {
      const bundle = await exportPerson(service, c.wsId, b);
      await service.insert("data_requests", { workspace_id: c.wsId, kind: "access", contact_ref: b, requested_by: c.userId, note: null, done_at: new Date().toISOString() });
      await audit(service, { workspace_id: c.wsId, actor_kind: c.token ? "user" : "agency", actor_id: c.userId, action: "data_request.access", target: `contacts/${b}` });
      return new Response(JSON.stringify(bundle, null, 2), { headers: { ...API_HEADERS, "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="person-${b.slice(0, 8)}.json"` } });
    }
    if (d === "erase" && method === "POST") {
      const removed = await erasePerson(service, c.wsId, b);
      if (!removed.already) {
        await service.insert("data_requests", { workspace_id: c.wsId, kind: "erasure", contact_ref: b, requested_by: c.userId, note, done_at: new Date().toISOString() });
        await audit(service, { workspace_id: c.wsId, actor_kind: c.token ? "user" : "agency", actor_id: c.userId, action: "data_request.erasure", target: `contacts/${b}`, detail: removed });
      }
      return json({ erased: true, removed });
    }
    return fail(405, "Method not allowed");
  }
  if (a === "data-requests" && !b && method === "GET") {
    if (c.token) {
      const [me] = await c.db.select("workspace_members", { workspace_id: c.wsId, user_id: c.userId ?? "" }, { limit: 1 });
      if (me?.role !== "owner") return fail(403, "Owners only");
    }
    return json({ items: await c.deps.serviceDb(c.env).select("data_requests", { workspace_id: c.wsId }, { order: { column: "done_at" }, limit: 200 }) });
  }

  // ── Contact search on the server ──
  if (a === "contacts" && !b && method === "GET" && c.url.searchParams.get("q")) {
    return json({ items: await c.db.searchContacts(c.wsId, c.url.searchParams.get("q") ?? "", Number(c.url.searchParams.get("limit") ?? "50") || 50) });
  }

  // ── CRM records ──
  if (a === "activities") {
    if (!b && method === "POST") return json({ activity: await crm.addActivity(await c.body()) }, 201);
    return fail(405, "Method not allowed");
  }
  if (a === "contacts" && b === "upsert" && !d) {
    if (method !== "POST") return fail(405, "Method not allowed");
    const r = await crm.upsertContact(await c.body());
    return json(r, r.merged ? 200 : 201);
  }
  Crm.entity(a); // unknown record type → 404
  if (!b) {
    if (method === "GET") {
      const filters: Record<string, string> = {};
      c.url.searchParams.forEach((v, k) => {
        if (k !== "limit" && k !== "offset") filters[k] = v;
      });
      const limit = Number(c.url.searchParams.get("limit") ?? "50");
      const offset = Number(c.url.searchParams.get("offset") ?? "0");
      return json({ items: await crm.list(a, { limit: Number.isFinite(limit) ? limit : 50, offset: Number.isFinite(offset) ? offset : 0, filters }) });
    }
    if (method === "POST") return json({ item: await crm.create(a, await c.body()) }, 201);
    return fail(405, "Method not allowed");
  }
  if (!isUuid(b)) return fail(404, "Record not found");
  if (d === "timeline" && method === "GET") return json({ items: await crm.timeline(a, b) });
  if (d === "funnels" && method === "GET") {
    await crm.get(a, b);
    const ms = await c.db.select("funnel_memberships", { workspace_id: c.wsId, record_id: b }, { order: { column: "entered_at" }, limit: 50 });
    const funnels = await c.db.select("funnels", { workspace_id: c.wsId });
    const stages = ms.length ? await c.db.selectIn("funnel_stages", { workspace_id: c.wsId }, "id", [...new Set(ms.map((m) => m.stage_id))]) : [];
    return json({
      items: ms.map((m) => ({
        membership_id: m.id,
        funnel: funnels.find((f) => f.id === m.funnel_id)?.key,
        funnel_name: funnels.find((f) => f.id === m.funnel_id)?.name,
        stage: stages.find((s) => s.id === m.stage_id)?.key,
        stage_name: stages.find((s) => s.id === m.stage_id)?.name,
        status: m.status,
        exit_event: m.exit_event,
        since: m.stage_entered_at,
      })),
    });
  }
  if (d) return fail(404, "Not found");
  if (method === "GET") return json({ item: await crm.get(a, b) });
  if (method === "PATCH") return json({ item: await crm.update(a, b, await c.body()) });
  if (method === "DELETE") {
    if (c.actor === "automation") return fail(403, "Automations cannot delete records");
    await crm.remove(a, b);
    await audit(c.deps.serviceDb(c.env), { workspace_id: c.wsId, actor_kind: c.token ? "user" : "agency", actor_id: c.userId, action: "delete", target: `${a}/${b}` });
    return noContent();
  }
  return fail(405, "Method not allowed");
}

/** The agency console's own routes (everything under /admin that is not inside one workspace). */
async function adminRoute(env: Env, deps: Deps, req: Request, parts: string[], url: URL): Promise<Response> {
  const method = req.method.toUpperCase();
  const db = deps.serviceDb(env);
  const outbox = makeOutbox(env, deps);
  const body = async () => parseJson(await readBody(req, parts[3] === "marketing" && parts[6] === "creative" ? MAX_BODY_CREATIVE : MAX_BODY));

  if (parts[1] === "overview" && parts.length === 2 && method === "GET") return json({ items: await overview(db) });
  // ── Template library: built-in industry funnels + the agency's saved ones ──
  if (parts[1] === "templates" && parts.length === 2 && method === "GET") {
    const builtIn = Object.entries(PACKS).flatMap(([pk, p]) => p.funnels.map((f) => ({ key: `pack:${pk}:${f.key}`, name: f.name, industry: p.name.replace(/ pack.*$/i, ""), record_type: f.record_type, stages: f.stages.map((x) => x.name), built_in: true })));
    const saved = (await deps.serviceDb(env).select("funnel_templates", {}, { order: { column: "created_at" }, limit: 500 })).map((t) => ({ key: t.key, name: t.name, industry: t.industry ?? "Saved", record_type: t.record_type, stages: (t.def?.stages ?? []).map((x: Row) => x.name), built_in: false, created_at: t.created_at }));
    return json({ items: [...saved, ...builtIn] });
  }
  if (parts[1] === "templates" && parts[2] && parts.length === 3 && method === "DELETE") {
    if (parts[2].startsWith("pack:")) return fail(400, "Built-in templates can't be deleted");
    const n = await deps.serviceDb(env).deleteWhere("funnel_templates", { key: parts[2] });
    return n ? noContent() : fail(404, "Template not found");
  }
  if (parts[1] === "packs" && parts.length === 2 && method === "GET") {
    return json({ items: Object.entries(PACKS).map(([key, p]) => ({ key, name: p.name, funnels: p.funnels.map((f) => f.name) })) });
  }
  if (parts[1] === "dispatches" && parts.length === 2 && method === "GET") {
    const status = url.searchParams.get("status") ?? "failed";
    return json({ items: await db.select("dispatches", status === "all" ? {} : { status }, { order: { column: "created_at" }, limit: 200 }) });
  }
  if (parts[1] === "dispatches" && isUuid(parts[2]) && parts[3] === "retry" && method === "POST") {
    return json({ dispatch: await outbox.retry(parts[2], true) });
  }
  if (parts[1] === "requests" && parts.length === 2 && method === "GET") {
    return json({ items: await db.select("change_requests", {}, { order: { column: "created_at" }, limit: 300 }) });
  }
  if (parts[1] === "requests" && isUuid(parts[2]) && parts.length === 3 && method === "PATCH") {
    const data = validate({ size: { type: "string", oneOf: ["unsized", "small", "medium", "new_flow"] }, status: { type: "string", oneOf: ["open", "in_progress", "done", "declined"] } }, await body(), { partial: true });
    const [row] = await db.updateWhere("change_requests", { id: parts[2] }, data);
    if (!row) throw new NotFound("Request not found");
    return json({ request: row });
  }
  if (parts[1] === "onboard" && parts.length === 2 && method === "POST") {
    const spec = (await body()) as Row;
    const data = validate(WORKSPACE_FIELDS, spec?.workspace);
    if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(String(data.slug))) throw new ValidationError(["slug must be lower-case letters, numbers and dashes"]);
    const packKey = spec?.pack as string | undefined;
    if (packKey !== undefined && !PACKS[packKey]) throw new ValidationError(["unknown pack"]);
    const extra = Array.isArray(spec?.funnels) ? spec.funnels.map(checkDef) : [];
    const invites = Array.isArray(spec?.invites) ? spec.invites.map((i: unknown) => validate({ email: { type: "email", required: true }, role: { type: "string", required: true, oneOf: ROLES } }, i)) : [];
    // Check every funnel link before creating anything, then roll back if installing still fails.
    const defs = [...(packKey ? PACKS[packKey].funnels : []), ...extra];
    const keys = new Set(defs.map((d) => d.key));
    const missing = defs.flatMap((d) => (d.links ?? []).filter((l) => !keys.has(l.to)).map((l) => `${d.key}: linked funnel ${l.to} does not exist`));
    if (missing.length) throw new ValidationError(missing);
    const ws = await db.insert("workspaces", data);
    let funnels;
    try {
      funnels = await installFunnels(db, ws, defs);
    } catch (err) {
      await db.deleteWhere("workspaces", { id: ws.id }); // everything under it goes with it
      throw err;
    }
    const members: Row[] = [];
    const problems: string[] = [];
    for (const inv of invites) {
      try {
        const userId = await userFor(env, deps, String(inv.email));
        members.push(await addMember(db, ws.id, userId, String(inv.role)));
      } catch (err) {
        problems.push(err instanceof Error ? err.message : String(err));
      }
    }
    return json({ workspace: ws, funnels, members, problems }, 201);
  }
  // ── Agency team: agency admins work in every client workspace ──
  if (parts[1] === "team") {
    if (parts.length === 2 && method === "GET") {
      const rows = await db.select("agency_admins", {});
      return json({ items: await Promise.all(rows.map(async (r) => ({ ...r, email: (await deps.lookupUser(env, r.user_id).catch(() => null))?.email ?? null }))) });
    }
    if (parts.length === 2 && method === "POST") {
      const data = validate({ email: { type: "email", required: true } }, await body());
      const userId = await userFor(env, deps, String(data.email));
      const [had] = await db.select("agency_admins", { user_id: userId }, { limit: 1 });
      return json({ member: had ?? (await db.insert("agency_admins", { user_id: userId })) }, had ? 200 : 201);
    }
    if (parts.length === 3 && isUuid(parts[2]) && method === "DELETE") {
      const gone = await db.deleteWhere("agency_admins", { user_id: parts[2].toLowerCase() });
      return gone ? json({ removed: true }) : fail(404, "Not on the agency team");
    }
    return fail(405, "Method not allowed");
  }
  if (parts[1] === "workspaces" && parts.length === 2) {
    if (method === "GET") return json({ items: await db.select("workspaces", {}, { order: { column: "name", ascending: true } }) });
    if (method === "POST") {
      const data = validate(WORKSPACE_FIELDS, await body());
      if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(String(data.slug))) throw new ValidationError(["slug must be lower-case letters, numbers and dashes"]);
      return json({ workspace: await db.insert("workspaces", data) }, 201);
    }
    return fail(405, "Method not allowed");
  }
  if (parts[1] === "workspaces" && isUuid(parts[2])) {
    const wsId = parts[2].toLowerCase();
    const crm = new Crm(db, wsId, "system");
    const ws = await crm.workspace();
    const sub = parts.slice(3);
    if (sub.length === 0 && method === "PATCH") {
      const raw = ((await body()) ?? {}) as Row;
      // Details the agency can change from the console: name, address (slug), plan, currency, time zone,
      // and the "Client can edit" switch. Closing/reopening is separate (status) because it schedules deletion.
      if (raw.status === undefined) {
        const details = validate({
          name: { type: "string", max: 120 },
          slug: { type: "string", max: 41 },
          plan: { type: "string", oneOf: ["starter", "growth", "scale", "internal"] },
          currency: { type: "currency" },
          timezone: { type: "string", max: 60 },
        }, Object.fromEntries(Object.entries(raw).filter(([k]) => k !== "client_can_edit")));
        if (details.name !== undefined && !String(details.name).trim()) throw new ValidationError(["name can't be empty"]);
        if (details.slug !== undefined && !/^[a-z0-9][a-z0-9-]{1,40}$/.test(String(details.slug))) throw new ValidationError(["address: lower-case letters, numbers and - only"]);
        if (details.timezone !== undefined) { try { new Intl.DateTimeFormat("en", { timeZone: String(details.timezone) }); } catch { throw new ValidationError(["unknown time zone"]); } }
        const patch: Row = { ...details };
        if (raw.client_can_edit !== undefined) {
          if (typeof raw.client_can_edit !== "boolean") throw new ValidationError(["client_can_edit must be true or false"]);
          patch.client_can_edit = raw.client_can_edit;
        }
        if (!Object.keys(patch).length) throw new ValidationError(["nothing to change"]);
        if (patch.slug && patch.slug !== ws.slug && (await db.select("workspaces", { slug: patch.slug }, { limit: 1 })).length) return fail(409, "That address is already used by another client");
        const [row] = await db.updateWhere("workspaces", { id: wsId }, patch);
        return json({ workspace: row });
      }
      const data = validate({ status: { type: "string", required: true, oneOf: ["active", "closing"] } }, raw);
      const patch = data.status === "closing" ? { status: "closing", delete_after: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10) } : { status: "active", delete_after: null };
      const [row] = await db.updateWhere("workspaces", { id: wsId }, patch);
      return json({ workspace: row });
    }
    if (sub[0] === "audit" && sub.length === 1 && method === "GET") {
      return json({ items: await db.select("audit_log", { workspace_id: wsId }, { order: { column: "at" }, limit: 300 }) });
    }
    if (sub[0] === "members" && sub.length === 1) {
      if (method === "GET") {
        const members = await db.select("workspace_members", { workspace_id: wsId });
        const withEmail = await Promise.all(members.map(async (m) => ({ ...m, email: (await deps.lookupUser(env, m.user_id).catch(() => null))?.email ?? null })));
        return json({ items: withEmail });
      }
      if (method === "POST") {
        const data = validate(MEMBER_FIELDS, await body());
        const [had] = await db.updateWhere("workspace_members", { workspace_id: wsId, user_id: String(data.user_id) }, data);
        return json({ member: had ?? (await db.insert("workspace_members", { ...data, workspace_id: wsId })) }, 201);
      }
      return fail(405, "Method not allowed");
    }
    // Remove a person from this workspace: their access ends at once and their Telegram alerts for it stop.
    // Their sign-in account stays (they may belong to other workspaces). Logged in the audit log.
    if (sub[0] === "members" && sub.length === 2 && isUuid(sub[1]) && method === "DELETE") {
      const userId = sub[1].toLowerCase();
      const removed = await db.deleteWhere("workspace_members", { workspace_id: wsId, user_id: userId });
      if (!removed) return fail(404, "That person isn't in this workspace");
      await db.deleteWhere("telegram_links", { workspace_id: wsId, user_id: userId });
      return json({ removed: true });
    }
    // Which task modules a client has (not the CRM "tasks" above), and extra user seats per task (agency only).
    if (sub[0] === "modules" && sub.length === 1) {
      if (method === "GET") return json({ items: await db.select("workspace_tasks", { workspace_id: wsId }) });
      if (method === "PUT") {
        const raw = (await body()) as Row;
        const list = Array.isArray(raw?.tasks) ? raw.tasks : null;
        if (!list) throw new ValidationError(["tasks must be a list"]);
        for (const t of list as Row[]) {
          const key = typeof t?.key === "string" ? t.key : "";
          if (!TASKS[key]) throw new ValidationError([`unknown task: ${key}`]);
          if (t.enabled === false) { await db.deleteWhere("workspace_tasks", { workspace_id: wsId, task_key: key }); continue; }
          const extra = Number.isInteger(t.extra_users) && t.extra_users >= 0 && t.extra_users <= 50 ? (t.extra_users as number) : 0;
          const [had] = await db.updateWhere("workspace_tasks", { workspace_id: wsId, task_key: key }, { extra_users: extra });
          if (!had) await db.insert("workspace_tasks", { workspace_id: wsId, task_key: key, extra_users: extra });
        }
        return json({ items: await db.select("workspace_tasks", { workspace_id: wsId }) });
      }
      return fail(405, "Method not allowed");
    }
    if (sub[0] === "invite" && sub.length === 1 && method === "POST") {
      const data = validate({ email: { type: "email", required: true }, role: { type: "string", required: true, oneOf: ROLES } }, await body());
      const userId = await userFor(env, deps, String(data.email));
      return json({ member: await addMember(db, wsId, userId, String(data.role)) }, 201);
    }
    // ── Funnel builder ──
    if (sub[0] === "funnel-list" && sub.length === 1 && method === "GET") {
      return json({ items: (await db.select("funnels", { workspace_id: wsId }, { order: { column: "position", ascending: true } })).map((f) => ({ key: f.key, name: f.name, kind: f.kind, record_type: f.record_type, status: f.status ?? "live" })) });
    }
    if (sub[0] === "funnels" && sub[1] === "drafts" && sub.length === 2 && method === "POST") return json(await createDraft(db, wsId, (await body()) as Row), 201);
    if (sub[0] === "funnels" && sub[1] === "from-template" && sub.length === 2 && method === "POST") {
      const key = field(await body(), "template");
      const def = await findTemplate(db, key);
      if (!def) throw new ValidationError(["unknown template"]);
      return json(await installFunnels(db, ws, [checkDef(def)], { status: "draft" }), 201);
    }
    if (sub[0] === "funnels" && sub[1] && sub.length === 3) {
      const key = sub[1];
      if (sub[2] === "design" && method === "GET") return json(await getDesign(db, wsId, key));
      if (sub[2] === "design" && method === "PUT") return json(await saveDesign(db, wsId, key, (await body()) as never));
      if (sub[2] === "status" && method === "POST") {
        const st = field(await body(), "status");
        if (st !== "draft" && st !== "live") throw new ValidationError(["status must be draft or live"]);
        return json(await setStatus(db, wsId, key, st));
      }
      if (sub[2] === "simulate" && method === "GET") return json({ steps: simulate(await getDesign(db, wsId, key)) });
      if (sub[2] === "send-for-approval" && method === "POST") {
        const d = await getDesign(db, wsId, key);
        if (d.funnel.status !== "draft") throw new ValidationError(["only a draft can be sent for approval"]);
        const lines = d.stages.map((s: Row, i: number) => `${i + 1}. ${s.name}${s.steps.length ? `: ${s.steps.map((x: Row) => x.label).join("; ")}` : ""}${s.wait_hours ? ` (follow-up after ${s.wait_hours} h)` : ""}`);
        const approval = await new Approvals(db, wsId, outbox, makeBot(env, deps, outbox), db).create({ kind: "funnel", title: `New process: ${d.funnel.name}`, body: lines.join("\n").slice(0, 4000), payload: { funnel_key: key } });
        return json({ approval }, 201);
      }
      if (sub[2] === "save-template" && method === "POST") {
        const b = ((await body()) ?? {}) as Row;
        const def = toTemplate(await getDesign(db, wsId, key), ws.slug);
        const tkey = typeof b.key === "string" && b.key ? b.key : `${def.key}_${Date.now().toString(36)}`;
        if (!/^[a-z][a-z0-9_]{1,60}$/.test(tkey)) throw new ValidationError(["template key must be lower-case letters, numbers and _"]);
        if ((await db.select("funnel_templates", { key: tkey }, { limit: 1 })).length) return fail(409, `A template called ${tkey} already exists`);
        const row = await db.insert("funnel_templates", { key: tkey, name: typeof b.name === "string" && b.name ? b.name.slice(0, 120) : def.name, industry: typeof b.industry === "string" ? b.industry.slice(0, 60) : null, record_type: def.record_type, def, created_at: new Date().toISOString() });
        return json({ template: row }, 201);
      }
    }
    if (sub[0] === "funnels" && sub[1] === "install" && sub.length === 2 && method === "POST") {
      const pack = PACKS[field(await body(), "pack")];
      if (!pack) throw new ValidationError(["unknown pack"]);
      return json(await installFunnels(db, ws, pack.funnels), 201);
    }
    if (sub[0] === "funnels" && sub.length === 1 && method === "POST") {
      const raw = await body();
      const defs = Array.isArray(raw) ? raw.map(checkDef) : [checkDef(raw)];
      return json(await installFunnels(db, ws, defs), 201);
    }
    return workspaceRoute({ env, deps, db, wsId, actor: "agency", userId: null, url, method, body, outbox, bot: makeBot(env, deps, outbox) }, sub);
  }
  return fail(404, "Not found");
}

/** A template by key: "pack:<pack>:<funnel>" for built-in ones, or a saved template's key. */
async function findTemplate(db: Db, key: string): Promise<FunnelDef | null> {
  if (typeof key !== "string" || !key) return null;
  if (key.startsWith("pack:")) {
    const [, pk, fk] = key.split(":");
    return PACKS[pk]?.funnels.find((f) => f.key === fk) ?? null;
  }
  const [saved] = await db.select("funnel_templates", { key }, { limit: 1 });
  return (saved?.def as FunnelDef) ?? null;
}

/** One row per workspace for the agency console. */
export async function overview(db: Db, now = new Date()): Promise<Row[]> {
  const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const out: Row[] = [];
  for (const ws of await db.select("workspaces", {}, { order: { column: "name", ascending: true } })) {
    const f = { workspace_id: ws.id };
    const [contacts, inFunnels, approvals, requests, failed, recent] = await Promise.all([
      db.count("contacts", f),
      db.count("funnel_memberships", { ...f, status: "active" }),
      db.count("approvals", { ...f, status: "pending" }),
      db.count("change_requests", { ...f, status: "open" }),
      db.count("dispatches", { ...f, status: "failed" }),
      db.select("dispatches", f, { order: { column: "created_at" }, limit: 50000 }),
    ]);
    const month = recent.filter((d) => Date.parse(d.created_at) >= monthStart);
    const limit = FAIR_USE[ws.plan] ?? null;
    out.push({
      id: ws.id,
      slug: ws.slug,
      name: ws.name,
      plan: ws.plan,
      kind: ws.kind,
      status: ws.status ?? "active",
      client_can_edit: ws.client_can_edit === true,
      currency: ws.currency,
      timezone: ws.timezone,
      delete_after: ws.delete_after ?? null,
      contacts,
      in_funnels: inFunnels,
      pending_approvals: approvals,
      open_requests: requests,
      failed_dispatches: failed,
      runs_this_month: month.length,
      fair_use: limit,
      usage_pct: limit ? Math.round((month.length / limit) * 100) : null,
      health: failed > 3 ? "attention" : failed > 0 || (limit && month.length > limit * 0.85) ? "watch" : "healthy",
    });
  }
  return out;
}

/**
 * When an order is fully paid (all paid payments ≥ its amount, or any payment when it has no amount),
 * its fulfilment funnel moves to the "paid" stage, so the receipt automation runs by itself.
 */
async function markOrderPaid(c: Ctx, engine: FunnelEngine, orderId: string): Promise<Row | null> {
  const [order] = await c.db.select("orders", { workspace_id: c.wsId, id: orderId }, { limit: 1 });
  if (!order) return null;
  const paid = (await c.db.select("payments", { workspace_id: c.wsId, order_id: orderId, status: "paid" }, { limit: 500 })).reduce((t, p) => t + Number(p.amount ?? 0), 0);
  if (order.amount !== null && order.amount !== undefined && paid + 0.005 < Number(order.amount)) return null;
  const active = await c.db.select("funnel_memberships", { workspace_id: c.wsId, record_id: orderId, status: "active" }, { limit: 20 });
  for (const m of active) {
    const [stage] = await c.db.select("funnel_stages", { funnel_id: m.funnel_id, key: "paid" }, { limit: 1 });
    if (stage && stage.id !== m.stage_id) {
      try { return await engine.move(m.id, "paid"); } catch (err) { if (!(err instanceof ValidationError)) throw err; }
    }
  }
  return null;
}

/** Deletes every workspace that is closing and past its deletion date (all its data goes with it). */
export async function purgeClosed(db: Db, now = new Date(), vault?: Vault): Promise<string[]> {
  const today = now.toISOString().slice(0, 10);
  const gone: string[] = [];
  for (const ws of await db.select("workspaces", { status: "closing" })) {
    if (ws.delete_after && ws.delete_after < today) {
      // Files are not removed by the database, so they go first.
      if (vault) await removeRecordingFiles(db, vault, ws.id);
      await db.deleteWhere("workspaces", { id: ws.id });
      await audit(db, { workspace_id: null, actor_kind: "system", action: "workspace.deleted", target: ws.slug, detail: { id: ws.id, delete_after: ws.delete_after } });
      gone.push(ws.slug);
    }
  }
  return gone;
}

export async function handle(req: Request, env: Env, deps: Deps = defaultDeps): Promise<Response> {
  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean);
  const method = req.method.toUpperCase();
  try {
    if (parts[0] === "health" && parts.length === 1) return json({ ok: true, environment: env.ENVIRONMENT });

    // ── Pages ──
    if (method === "GET" && (parts[0] === "app" || parts[0] === "console")) {
      if (parts[0] === "app" && parts[1] === "config.json") {
        return json({ supabaseUrl: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY, telegramBot: env.TELEGRAM_BOT_USERNAME ?? null, googleSignIn: env.GOOGLE_SIGNIN === "on" });
      }
      const name = parts.length === 1 ? `${parts[0]}.html` : parts.slice(1).join("/");
      const asset = ASSETS[name];
      if (!asset) return fail(404, "Not found");
      return new Response(asset.body, { headers: pageHeaders(asset.type, env.SUPABASE_URL) });
    }

    if (method === "GET" && parts[0] === "legal" && parts.length === 2) {
      const asset = ASSETS[`legal/${parts[1]}`];
      if (!asset) return fail(404, "Not found");
      return new Response(asset.body, { headers: pageHeaders(asset.type, env.SUPABASE_URL) });
    }

    // ── Clone recording page: no login, the secret link is the key ──
    if (method === "GET" && parts[0] === "record") {
      const name = parts.length === 1 ? "record.html" : parts.length === 2 && /^record(-quality)?\.js$|^record\.css$/.test(parts[1]) ? parts[1] : "";
      const asset = name ? ASSETS[name] : undefined;
      if (!asset) return fail(404, "Not found");
      return new Response(asset.body, { headers: pageHeaders(asset.type, env.SUPABASE_URL, { camera: true }) });
    }
    if (parts[0] === "record-api" && parts.length === 2) {
      const ip = req.headers.get("CF-Connecting-IP") ?? "local";
      if (!(await deps.allow(env, `record:${ip}`))) return fail(429, "Too many requests, wait a minute");
      const db = deps.serviceDb(env);
      return await publicRecording({
        db, vault: deps.vault(env), token: req.headers.get("X-Record-Token") ?? "", method, anonKey: env.SUPABASE_ANON_KEY, json,
        body: async () => parseJson(await readBody(req, 4096)),
        active: async (id) => {
          const [w] = await db.select("workspaces", { id }, { limit: 1 });
          const on = await db.select("workspace_tasks", { workspace_id: id, task_key: "marketing" }, { limit: 1 });
          return w && w.status !== "closing" && on.length ? { name: String(w.name) } : null;
        },
      }, parts[1]);
    }

    // ── Client dashboard API ──
    if (parts[0] === "api") {
      const token = bearer(req);
      if (!token || !looksLikeLiveJwt(token)) return fail(401, "Sign in again");
      if (!(await deps.allow(env, `user:${jwtSub(token) ?? "?"}`))) return fail(429, "Too many requests, slow down a little");
      const db = deps.userDb(env, token);
      if (parts[1] === "me" && parts[2] === "workspaces" && parts.length === 3 && method === "GET") {
        const me = jwtSub(token);
        const [list, mine, admin] = await Promise.all([
          db.select("workspaces", {}, { order: { column: "name", ascending: true } }),
          db.select("workspace_members", { user_id: me ?? "" }),
          isAgencyAdmin(db, me),
        ]);
        return json({ items: list.map((w) => {
          const role = mine.find((m) => m.workspace_id === w.id)?.role ?? null;
          // Your own client role in a workspace wins (e.g. owner of the agency's own workspace).
          const access = role && !AGENCY_ROLES.includes(role) ? "client" : role || admin ? "agency" : "client";
          return { ...w, my_role: role, access };
        }) });
      }
      if (parts[1] === "w" && isUuid(parts[2])) {
        const outbox = makeOutbox(env, deps);
        const wsId = parts[2].toLowerCase();
        const userId = jwtSub(token);
        const [me] = await db.select("workspace_members", { workspace_id: wsId, user_id: userId ?? "" }, { limit: 1 });
        const agency = me ? AGENCY_ROLES.includes(me.role) : await isAgencyAdmin(db, userId);
        const res = await workspaceRoute(
          { env, deps, db, wsId, actor: agency ? "agency" : "user", userId, url, method, body: async () => parseJson(await readBody(req, parts[3] === "recon" ? MAX_BODY_RECON : parts[3] === "marketing" && parts[6] === "creative" ? MAX_BODY_CREATIVE : MAX_BODY)), outbox, bot: makeBot(env, deps, outbox), token, headers: req.headers, agency },
          parts.slice(3),
        );
        // Every change made from the dashboard is logged with who made it, so agency work on a client's behalf is visible.
        if (method !== "GET" && res.status < 400) {
          await audit(deps.serviceDb(env), { workspace_id: wsId, actor_kind: agency ? "agency" : "user", actor_id: userId, action: `${method} /${parts.slice(3).join("/")}`, detail: { status: res.status } });
        }
        return res;
      }
      return fail(404, "Not found");
    }

    // ── Agency console API ──
    if (parts[0] === "admin") {
      const ip = req.headers.get("CF-Connecting-IP") ?? "local";
      if (!(await deps.allow(env, `admin:${ip}`))) return fail(429, "Too many attempts, wait a minute");
      const token = bearer(req);
      if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 32) {
        console.error("ADMIN_TOKEN missing or shorter than 32 characters: console locked");
        return fail(401, "Not allowed");
      }
      if (!token || !safeEqual(token, env.ADMIN_TOKEN)) return fail(401, "Not allowed");
      const res = await adminRoute(env, deps, req, parts, url);
      if (method !== "GET" && res.status < 400) {
        await audit(deps.serviceDb(env), { workspace_id: isUuid(parts[2]) ? parts[2].toLowerCase() : null, actor_kind: "agency", action: `${method} ${url.pathname}`, detail: { status: res.status } });
      }
      return res;
    }

    // ── Keystone automations ──
    if (parts[0] === "keystone" && parts[1] === "w" && isUuid(parts[2])) {
      if (!(await deps.allow(env, `keystone:${parts[2]}`))) return fail(429, "Too many requests");
      const text = await readBody(req);
      if (!(await verifyKeystone(req, text, env.KEYSTONE_SHARED_SECRET))) return fail(401, "Bad signature");
      const outbox = makeOutbox(env, deps);
      return await workspaceRoute(
        { env, deps, db: deps.serviceDb(env), wsId: parts[2].toLowerCase(), actor: "automation", userId: null, url, method, body: async () => parseJson(text), outbox, bot: makeBot(env, deps, outbox) },
        parts.slice(3),
      );
    }

    // ── Telegram bot ──
    if (parts[0] === "telegram" && parts[1] === "webhook" && parts.length === 2 && method === "POST") {
      if (!(await deps.allow(env, "telegram"))) return fail(429, "Too many requests");
      const secret = req.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
      const expected = env.TELEGRAM_WEBHOOK_SECRET || (env.TELEGRAM_BOT_TOKEN ? await telegramHookSecret(env.TELEGRAM_BOT_TOKEN) : "");
      if (!expected || !safeEqual(secret, expected)) return fail(401, "Not allowed");
      const update = parseJson(await readBody(req)) as Row;
      const outbox = makeOutbox(env, deps);
      await makeBot(env, deps, outbox).handle(update);
      return json({ ok: true });
    }

    return fail(404, "Not found");
  } catch (err) {
    if (err instanceof ValidationError) return fail(400, "Please check the details", { problems: err.problems });
    if (err instanceof NotFound) return fail(404, err.message);
    if (err instanceof DbError) {
      if (err.status === 409) return fail(409, "This already exists");
      if (err.status === 400) return fail(400, "Please check the details", { problems: [err.message] });
      if (err.status === 403 || err.status === 401) return fail(403, "Not allowed");
      console.error("db error", err.status, err.code, err.message);
      return fail(502, "Database is not answering, try again");
    }
    console.error("unhandled", err instanceof Error ? err.stack : err);
    return fail(500, "Something went wrong");
  }
}

const PUBLISH_CRON = "*/15 * * * *";

/** The content engine's tools. Without the key or the browser, that part simply does not run. */
const engine = (env: Env) => ({
  db: defaultDeps.serviceDb(env),
  write: env.ANTHROPIC_API_KEY ? claudeWriter(env.ANTHROPIC_API_KEY) : undefined,
  draw: env.BROWSER ? browserDraw(env.BROWSER) : undefined,
  upload: (path: string, image: Uint8Array, type?: string) => uploadCreative(env, path, image, type),
});

export default {
  fetch: (req: Request, env: Env) => handle(req, env),
  /** Retries of Keystone calls (1, 5 and 30 minutes after a failure). */
  async queue(batch: MessageBatch<{ dispatch_id: string }>, env: Env) {
    const outbox = makeOutbox(env, defaultDeps);
    for (const msg of batch.messages) {
      if (isUuid(msg.body?.dispatch_id)) await outbox.retry(msg.body.dispatch_id);
      msg.ack();
    }
  },
  /**
   * Every 15 minutes: publish approved posts whose time has come, then read keyword comments.
   * Once a day at 19:00 IST: approval reminders, the Telegram daily summary, then deleting workspaces whose 30 days after closing are over.
   */
  async scheduled(event: ScheduledController, env: Env) {
    if (event.cron === PUBLISH_CRON) {
      await publishDue(defaultDeps.serviceDb(env), keystonePublish(env));
      await captureLeads(defaultDeps.serviceDb(env), keystonePublish(env));
      return void (await produceContent(engine(env)));
    }
    const outbox = makeOutbox(env, defaultDeps);
    await planContent(engine(env));
    await makeBot(env, defaultDeps, outbox).approvalReminders();
    await makeBot(env, defaultDeps, outbox).followUpReminders();
    await makeBot(env, defaultDeps, outbox).dailySummary();
    await purgeClosed(defaultDeps.serviceDb(env), new Date(), defaultDeps.vault(env));
    // Never let a storage hiccup (or a table not yet created) stop the rest of the daily work.
    await sweepRecordings(defaultDeps.serviceDb(env), defaultDeps.vault(env)).catch((err) => console.error("recording sweep failed", err instanceof Error ? err.message : err));
    await retention(defaultDeps.serviceDb(env));
  },
};

export { RECORD_TABLES };
