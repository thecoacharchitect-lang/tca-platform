/**
 * The Coach Architect platform Worker.
 *
 *   /api/...       the client dashboard (a signed-in person's Supabase token; row-level security applies)
 *   /admin/...     the agency console (ADMIN_TOKEN; service key)
 *   /keystone/...  Keystone automations writing into a workspace (signed with KEYSTONE_SHARED_SECRET)
 */
import { bearer, looksLikeLiveJwt, safeEqual, verifyKeystone } from "./auth";
import { Crm, NotFound, type Actor } from "./crm";
import { DbError, PostgrestDb, type Db, type Row } from "./db";
import { isUuid, validate, ValidationError, type Field } from "./schema";

export interface Env {
  ENVIRONMENT: string;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_KEY: string;
  ADMIN_TOKEN: string;
  KEYSTONE_SHARED_SECRET?: string;
}

/** Lets tests swap the database. */
export interface Deps {
  userDb(env: Env, token: string): Db;
  serviceDb(env: Env): Db;
}

const defaultDeps: Deps = {
  userDb: (env, token) => new PostgrestDb(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, token),
  serviceDb: (env) => new PostgrestDb(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY, env.SUPABASE_SERVICE_KEY),
};

const SECURITY_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: SECURITY_HEADERS });
const fail = (status: number, error: string, extra: Row = {}) => json({ error, ...extra }, status);

const MAX_BODY = 256 * 1024;

async function readBody(req: Request): Promise<string> {
  const len = Number(req.headers.get("Content-Length") ?? "0");
  if (len > MAX_BODY) throw new ValidationError(["body is too large"]);
  const text = await req.text();
  if (text.length > MAX_BODY) throw new ValidationError(["body is too large"]);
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

const MEMBER_FIELDS: Record<string, Field> = {
  user_id: { type: "uuid", required: true },
  role: { type: "string", required: true, oneOf: ["owner", "approver", "viewer", "builder", "account_manager"] },
  telegram_chat_id: { type: "string", max: 40 },
};

/** Routes under a workspace: shared by /api, /keystone and /admin. */
async function workspaceRoute(crm: Crm, method: string, rest: string[], url: URL, body: () => Promise<unknown>, actor: Actor): Promise<Response> {
  const [entity, id, sub] = rest;
  if (!entity) {
    if (method === "GET") return json({ workspace: await crm.workspace() });
    return fail(405, "Method not allowed");
  }
  if (entity === "activities") {
    if (method === "POST" && !id) return json({ activity: await crm.addActivity(await body()) }, 201);
    return fail(405, "Method not allowed");
  }
  if (entity === "contacts" && id === "upsert" && !sub) {
    if (method !== "POST") return fail(405, "Method not allowed");
    const r = await crm.upsertContact(await body());
    return json(r, r.merged ? 200 : 201);
  }
  Crm.entity(entity); // unknown record type → 404
  if (!id) {
    if (method === "GET") {
      const filters: Record<string, string> = {};
      url.searchParams.forEach((v, k) => {
        if (k !== "limit" && k !== "offset") filters[k] = v;
      });
      const limit = Number(url.searchParams.get("limit") ?? "50");
      const offset = Number(url.searchParams.get("offset") ?? "0");
      return json({ items: await crm.list(entity, { limit: Number.isFinite(limit) ? limit : 50, offset: Number.isFinite(offset) ? offset : 0, filters }) });
    }
    if (method === "POST") return json({ item: await crm.create(entity, await body()) }, 201);
    return fail(405, "Method not allowed");
  }
  if (!isUuid(id)) return fail(404, "Record not found");
  if (sub === "timeline" && method === "GET") return json({ items: await crm.timeline(entity, id) });
  if (sub) return fail(404, "Not found");
  if (method === "GET") return json({ item: await crm.get(entity, id) });
  if (method === "PATCH") return json({ item: await crm.update(entity, id, await body()) });
  if (method === "DELETE") {
    if (actor === "automation") return fail(403, "Automations cannot delete records");
    await crm.remove(entity, id);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  return fail(405, "Method not allowed");
}

export async function handle(req: Request, env: Env, deps: Deps = defaultDeps): Promise<Response> {
  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean);
  const method = req.method.toUpperCase();
  try {
    if (parts[0] === "health" && parts.length === 1) return json({ ok: true, environment: env.ENVIRONMENT });

    // ── Client dashboard ──
    if (parts[0] === "api") {
      const token = bearer(req);
      if (!token || !looksLikeLiveJwt(token)) return fail(401, "Sign in again");
      const db = deps.userDb(env, token);
      if (parts[1] === "me" && parts[2] === "workspaces" && parts.length === 3 && method === "GET") {
        return json({ items: await db.select("workspaces", {}, { order: { column: "name", ascending: true } }) });
      }
      if (parts[1] === "w" && isUuid(parts[2])) {
        const crm = new Crm(db, parts[2].toLowerCase(), "user");
        await crm.workspace(); // 404 when not a member (row-level security hides it)
        return await workspaceRoute(crm, method, parts.slice(3), url, async () => parseJson(await readBody(req)), "user");
      }
      return fail(404, "Not found");
    }

    // ── Agency console ──
    if (parts[0] === "admin") {
      const token = bearer(req);
      if (!token || !env.ADMIN_TOKEN || !safeEqual(token, env.ADMIN_TOKEN)) return fail(401, "Not allowed");
      const db = deps.serviceDb(env);
      if (parts[1] === "workspaces" && parts.length === 2) {
        if (method === "GET") return json({ items: await db.select("workspaces", {}, { order: { column: "name", ascending: true } }) });
        if (method === "POST") {
          const data = validate(WORKSPACE_FIELDS, parseJson(await readBody(req)));
          if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(String(data.slug))) throw new ValidationError(["slug must be lower-case letters, numbers and dashes"]);
          return json({ workspace: await db.insert("workspaces", data) }, 201);
        }
        return fail(405, "Method not allowed");
      }
      if (parts[1] === "workspaces" && isUuid(parts[2])) {
        const wsId = parts[2].toLowerCase();
        if (parts[3] === "members" && parts.length === 4) {
          if (method === "GET") return json({ items: await db.select("workspace_members", { workspace_id: wsId }) });
          if (method === "POST") {
            const data = validate(MEMBER_FIELDS, parseJson(await readBody(req)));
            await new Crm(db, wsId, "system").workspace();
            return json({ member: await db.insert("workspace_members", { ...data, workspace_id: wsId }) }, 201);
          }
          return fail(405, "Method not allowed");
        }
        const crm = new Crm(db, wsId, "user");
        await crm.workspace();
        return await workspaceRoute(crm, method, parts.slice(3), url, async () => parseJson(await readBody(req)), "user");
      }
      return fail(404, "Not found");
    }

    // ── Keystone automations ──
    if (parts[0] === "keystone" && parts[1] === "w" && isUuid(parts[2])) {
      const text = await readBody(req);
      if (!(await verifyKeystone(req, text, env.KEYSTONE_SHARED_SECRET))) return fail(401, "Bad signature");
      const crm = new Crm(deps.serviceDb(env), parts[2].toLowerCase(), "automation");
      await crm.workspace();
      return await workspaceRoute(crm, method, parts.slice(3), url, async () => parseJson(text), "automation");
    }

    return fail(404, "Not found");
  } catch (err) {
    if (err instanceof ValidationError) return fail(400, "Please check the details", { problems: err.problems });
    if (err instanceof NotFound) return fail(404, err.message);
    if (err instanceof DbError) {
      if (err.status === 409) return fail(409, "This already exists");
      if (err.status === 403 || err.status === 401) return fail(403, "Not allowed");
      console.error("db error", err.status, err.code, err.message);
      return fail(502, "Database is not answering, try again");
    }
    console.error("unhandled", err instanceof Error ? err.stack : err);
    return fail(500, "Something went wrong");
  }
}

export default {
  fetch: (req: Request, env: Env) => handle(req, env),
};
