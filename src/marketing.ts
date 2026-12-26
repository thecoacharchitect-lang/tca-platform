/**
 * Marketing module, step 1: what each client switches on, and the offers, topics and media the
 * content is made from. Nothing here is about one business: the lists of platforms, formats, steps
 * and lead sources are defined once, and every difference between clients is stored data.
 *   settings  agency only
 *   library   agency; a client person only when "Client can edit" is on and they hold the task
 * The database enforces the same (migration 0015).
 */
import type { Db, Row } from "./db";
import { ValidationError, validate, type Field } from "./schema";
import { canView, canWork, who } from "./work";
import { calendarRoute } from "./calendar";
import { agencyRecordings, type Vault } from "./recordings";

export const TASK = "marketing";
export const PLATFORMS = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", youtube: "YouTube Shorts" } as const;
export const FORMATS = { post: "Post", carousel: "Carousel", faceless_reel: "Faceless reel", animated_reel: "Animated reel", clone_reel: "Clone reel", story: "Story", motion_reel: "Motion graphics reel", animated_post: "Animated post", document: "Document post", text: "Text post", short: "Short", long_video: "Long video" } as const;
export const STEPS = { plan: "Monthly plan", creation: "Creating content", approval: "Client approval", posting: "Posting", capture: "Lead capture", reply: "Reply and qualify", followup: "Follow-up", closing: "Closing", report: "Reports" } as const;
export const SOURCES = { comments: "Comments", messages: "Direct messages", whatsapp: "WhatsApp", website: "Website form", imported: "Imported list" } as const;
export const MODES = ["auto", "manual", "off"] as const;
export const HANDLERS = { client_team: "Client's team", ai_caller: "AI caller" } as const;
export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const ITEM_KINDS = { offer: "Offer", discount: "Discount", event: "Event", topic: "Topic", reference_reel: "Reference reel" } as const;
export const MEDIA_KINDS = { photo: "Photo", video: "Video", logo: "Logo" } as const;

type Keys<T> = keyof T & string;

export interface Settings {
  platforms: Record<Keys<typeof PLATFORMS>, { on: boolean; formats: Keys<typeof FORMATS>[]; days: string[]; time: string; caption_note: string }>;
  steps: Record<Keys<typeof STEPS>, (typeof MODES)[number]>;
  sources: Record<Keys<typeof SOURCES>, { on: boolean; funnel: string }>;
  hot_lead: Keys<typeof HANDLERS>;
  keywords: string;
  reply_text: string;
  brand: { tagline: string; colours: string; fonts: string; tone: string; languages: string; audience: string; avoid: string; claims: string };
  contacts: { approver: string; lead_whatsapp: string; closer: string };
  quantities: Record<Keys<typeof FORMATS>, number>;
  schedule: { start: string; end: string; paused: boolean; advance_days: number; approval_hours: number; revisions: number; reel_min: number; reel_max: number; repeat_days: number; followup_days: number[] };
  mix: { offers: number; education: number; trust: number; engagement: number };
}

const each = <T extends object, V>(o: T, make: (k: Keys<T>) => V) => Object.fromEntries(Object.keys(o).map((k) => [k, make(k as Keys<T>)])) as Record<Keys<T>, V>;

/** A new client starts with everything switched off; steps are ready for when something is switched on. */
export function defaults(): Settings {
  return {
    platforms: each(PLATFORMS, () => ({ on: false, formats: [] as Keys<typeof FORMATS>[], days: [...DAYS] as string[], time: "18:00", caption_note: "" })),
    steps: each(STEPS, (k) => (k === "closing" ? "manual" : "auto") as (typeof MODES)[number]),
    sources: each(SOURCES, () => ({ on: false, funnel: "" })),
    hot_lead: "client_team",
    keywords: "",
    reply_text: "",
    brand: { tagline: "", colours: "", fonts: "", tone: "", languages: "", audience: "", avoid: "", claims: "" },
    contacts: { approver: "", lead_whatsapp: "", closer: "" },
    quantities: each(FORMATS, () => 0),
    schedule: { start: "", end: "", paused: false, advance_days: 7, approval_hours: 24, revisions: 2, reel_min: 15, reel_max: 45, repeat_days: 30, followup_days: [1, 3, 7] },
    mix: { offers: 30, education: 40, trust: 20, engagement: 10 },
  };
}

const isObject = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Lays a change over what is stored. Only known names are accepted and every value is checked,
 * so a typing mistake is reported instead of silently doing nothing.
 */
export function mergeSettings(base: Settings, patch: unknown, funnelKeys: string[]): Settings {
  const out = structuredClone(base);
  const problems: string[] = [];
  const walk = (into: Row, from: unknown, path: string) => {
    if (!isObject(from)) return void problems.push(`${path || "settings"} must be an object`);
    for (const [k, v] of Object.entries(from)) {
      const at = path ? `${path}.${k}` : k;
      if (!Object.hasOwn(into, k)) problems.push(`unknown setting: ${at}`);
      else if (isObject(into[k])) walk(into[k], v, at);
      else {
        const bad = check(at, v, funnelKeys);
        if (bad) problems.push(`${at} ${bad}`);
        else into[k] = typeof v === "string" ? v.trim() : Array.isArray(v) ? [...new Set(v)] : v;
      }
    }
  };
  walk(out as unknown as Row, patch, "");
  const s = out.schedule;
  if (!problems.length) {
    if (s.start && s.end && s.end < s.start) problems.push("the end date is before the start date");
    if (s.reel_min > s.reel_max) problems.push("the shortest reel is longer than the longest");
    const mix = out.mix.offers + out.mix.education + out.mix.trust + out.mix.engagement;
    if (mix !== 100) problems.push(`the content mix adds up to ${mix}%, not 100%`);
  }
  if (problems.length) throw new ValidationError(problems);
  return out;
}

const int = (v: unknown, min: number, max: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? null : `must be a whole number from ${min} to ${max}`);
const oneOf = (v: unknown, list: readonly string[]) => (typeof v === "string" && list.includes(v) ? null : `must be one of: ${list.join(", ")}`);
const listOf = (v: unknown, list: readonly string[]) => (Array.isArray(v) && v.every((x) => typeof x === "string" && list.includes(x)) ? null : `may only contain: ${list.join(", ")}`);
const text = (v: unknown, max: number) => (typeof v === "string" && v.length <= max ? null : `must be text up to ${max} characters`);
const date = (v: unknown) => (v === "" || (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))) ? null : "must be a date (YYYY-MM-DD) or empty");
const flag = (v: unknown) => (typeof v === "boolean" ? null : "must be on or off");

function check(path: string, v: unknown, funnelKeys: string[]): string | null {
  const [group, , leaf] = path.split(".");
  const name = path.split(".").pop()!;
  if (path === "hot_lead") return oneOf(v, Object.keys(HANDLERS));
  if (path === "keywords" || path === "reply_text") return text(v, 500);
  if (group === "steps") return oneOf(v, MODES);
  if (group === "quantities") return int(v, 0, 300);
  if (group === "mix") return int(v, 0, 100);
  if (group === "sources") return leaf === "on" ? flag(v) : v === "" || (typeof v === "string" && funnelKeys.includes(v)) ? null : "must be one of this client's funnels, or empty";
  if (group === "platforms") {
    if (leaf === "on") return flag(v);
    if (leaf === "formats") return listOf(v, Object.keys(FORMATS));
    if (leaf === "days") return listOf(v, DAYS);
    if (leaf === "time") return typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? null : "must be a time like 18:00";
    return text(v, 500);
  }
  if (group === "schedule") {
    if (name === "start" || name === "end") return date(v);
    if (name === "paused") return flag(v);
    if (name === "followup_days") return Array.isArray(v) && v.length <= 10 && v.every((x) => int(x, 0, 365) === null) ? null : "must be a list of up to 10 day numbers";
    const limits: Record<string, [number, number]> = { advance_days: [0, 60], approval_hours: [0, 336], revisions: [0, 10], reel_min: [3, 180], reel_max: [3, 180], repeat_days: [0, 365] };
    return int(v, ...limits[name]);
  }
  return text(v, 2000);
}

const ITEM_FIELDS: Record<string, Field> = {
  kind: { type: "string", required: true, oneOf: Object.keys(ITEM_KINDS) },
  title: { type: "string", required: true, max: 200 },
  details: { type: "text", max: 4000 },
  price_text: { type: "string", max: 120 },
  url: { type: "string", max: 1000 },
  starts_on: { type: "date" },
  ends_on: { type: "date" },
};
const MEDIA_FIELDS: Record<string, Field> = {
  kind: { type: "string", required: true, oneOf: Object.keys(MEDIA_KINDS) },
  title: { type: "string", required: true, max: 200 },
  url: { type: "string", required: true, max: 1000 },
};
const LIBRARY = { items: { table: "marketing_items", fields: ITEM_FIELDS, yesNo: "confirmed" }, media: { table: "marketing_media", fields: MEDIA_FIELDS, yesNo: "rights_ok" } } as const;

export interface MarketingCtx {
  /** The caller's own database access (row-level security applies). */
  db: Db;
  /** System access, for calendar and lead writes after the checks here. */
  svc: Db;
  upload: (path: string, image: Uint8Array, type?: string) => Promise<string>;
  /** The private folder for clone recordings. */
  vault: Vault;
  wsId: string;
  userId: string | null;
  method: string;
  body: () => Promise<unknown>;
  agency: boolean;
  clientCanEdit: boolean;
  /** Asks Keystone about this client's connected accounts. */
  connections: (request: Record<string, unknown>) => Promise<{ status: number; data: unknown }>;
}

const HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Strict-Transport-Security": "max-age=31536000; includeSubDomains" };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: HEADERS });
const fail = (status: number, error: string) => json({ error }, status);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function marketingRoute(x: MarketingCtx, rest: string[]): Promise<Response> {
  const w = await who({ db: x.db, wsId: x.wsId, userId: x.userId, agency: x.agency });
  if (!canView(w, TASK)) return fail(403, "Marketing isn't switched on for you.");
  const canEditLibrary = x.agency || (x.clientCanEdit && canWork(w, TASK));
  const [a, b, c] = rest;

  const funnels = async () => (await x.db.select("funnels", { workspace_id: x.wsId }, { order: { column: "position", ascending: true } })).map((f) => ({ key: String(f.key), name: String(f.name) }));
  const stored = async () => (await x.db.select("marketing_settings", { workspace_id: x.wsId }, { limit: 1 }))[0];
  /** Stored settings over today's defaults, so settings saved earlier gain any new switch as "off". */
  const current = (row: Row | undefined): Settings => {
    const fill = (d: any, s: any): any => (isObject(d) ? Object.fromEntries(Object.entries(d).map(([k, v]) => [k, fill(v, isObject(s) ? s[k] : undefined)])) : (s ?? d));
    return fill(defaults(), row?.data) as Settings;
  };

  if (!a && x.method === "GET") {
    const [row, list, items, media] = await Promise.all([
      stored(),
      funnels(),
      x.db.select("marketing_items", { workspace_id: x.wsId }, { order: { column: "created_at" }, limit: 500 }),
      x.db.select("marketing_media", { workspace_id: x.wsId }, { order: { column: "created_at" }, limit: 500 }),
    ]);
    return json({
      can_setup: x.agency,
      can_edit_library: canEditLibrary,
      catalog: { platforms: PLATFORMS, formats: FORMATS, steps: STEPS, sources: SOURCES, modes: MODES, handlers: HANDLERS, days: DAYS, item_kinds: ITEM_KINDS, media_kinds: MEDIA_KINDS },
      // The setup screen is the agency's; a client sees only the library.
      settings: x.agency ? current(row) : null,
      funnels: x.agency ? list : [],
      items,
      media,
    });
  }

  if (a === "posts" || a === "leads" || a === "report" || a === "budget") {
    const settings = current(await stored());
    const res = await calendarRoute({ db: x.db, svc: x.svc, wsId: x.wsId, userId: x.userId, method: x.method, body: x.body, agency: x.agency, canPlan: canEditLibrary, canDecide: !x.agency && !!x.userId && canWork(w, TASK), settings, json, upload: x.upload }, rest);
    if (res) return res;
  }

  // Faces and voices: the agency only.
  if (a === "recordings") {
    if (!x.agency) return fail(403, "Your agency looks after this.");
    return agencyRecordings({ db: x.svc, vault: x.vault, wsId: x.wsId, userId: x.userId, method: x.method, body: x.body, json }, rest.slice(1));
  }

  // Connected accounts: a client person presses Connect to sign in; everything else is the agency's.
  if (a === "connections" && !b) {
    if (x.method === "GET") {
      const r = await x.connections({ action: "list" });
      return json(r.data, r.status);
    }
    if (x.method !== "POST") return fail(405, "Method not allowed");
    const body = (await x.body()) as Row | null;
    const action = String(body?.action ?? "");
    if (action === "connect") {
      // Signing in is for the business owner of those accounts, never the agency on their behalf.
      if (x.agency || !canWork(w, TASK)) return fail(403, "The account owner presses Connect from their own dashboard.");
      const r = await x.connections({ action, app: String(body?.app ?? "") });
      return json(r.data, r.status);
    }
    if (!x.agency) return fail(403, "Your agency sets this up.");
    if (!["save", "check", "remove"].includes(action)) return fail(400, "Unknown action");
    const r = await x.connections({ action, app: String(body?.app ?? ""), asset: String(body?.asset ?? "").slice(0, 500) });
    return json(r.data, r.status);
  }

  if (a === "settings" && !b) {
    if (x.method !== "PUT") return fail(405, "Method not allowed");
    if (!x.agency) return fail(403, "Your agency sets this up.");
    const patch = await x.body();
    const [row, list] = await Promise.all([stored(), funnels()]);
    const data = mergeSettings(current(row), patch, list.map((f) => f.key));
    if (row) await x.db.updateWhere("marketing_settings", { workspace_id: x.wsId }, { data, updated_by: x.userId });
    else await x.db.insert("marketing_settings", { workspace_id: x.wsId, data, updated_by: x.userId });
    return json({ settings: data });
  }

  // A logo file is stored on the platform itself and listed in the library.
  if (a === "media" && b === "logo" && !c) {
    if (x.method !== "POST") return fail(405, "Method not allowed");
    if (!canEditLibrary) return fail(403, x.clientCanEdit ? "You can view this but not change it." : "Your agency takes care of this for you.");
    const body = (await x.body()) as Row | null;
    if (body?.rights_ok !== true) return fail(400, "Confirm that you have permission to use the logo");
    const image = String(body?.image ?? "");
    let bytes: Uint8Array | undefined;
    try { if (image.length <= 240_000) bytes = Uint8Array.from(atob(image), (ch) => ch.charCodeAt(0)); } catch { /* not base64 */ }
    // Only a real PNG goes into the public folder.
    if (!bytes || bytes.length < 8 || ![0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => bytes![i] === v)) return fail(400, "Send a PNG logo up to 170 KB");
    const url = await x.upload(`${x.wsId}/logo-${crypto.randomUUID()}.png`, bytes, "image/png");
    return json({ item: await x.db.insert("marketing_media", { kind: "logo", title: "Logo", url, rights_ok: true, workspace_id: x.wsId }) }, 201);
  }

  if ((a === "items" || a === "media") && !c) {
    const { table, fields, yesNo } = LIBRARY[a];
    if (!canEditLibrary) return fail(403, x.clientCanEdit ? "You can view this but not change it." : "Your agency takes care of this for you.");
    const clean = async (partial: boolean, before: Row = {}) => {
      const raw = await x.body();
      // The one yes/no box is checked here; everything else by the shared field rules.
      const { [yesNo]: tick, ...others } = isObject(raw) ? raw : ({} as Row);
      if (tick !== undefined && typeof tick !== "boolean") throw new ValidationError([`${yesNo} must be yes or no`]);
      const data = validate(fields, isObject(raw) ? others : raw, { partial });
      if (tick !== undefined) data[yesNo] = tick;
      else if (!partial) data[yesNo] = false;
      if (data.url && !/^https:\/\//.test(String(data.url))) throw new ValidationError(["the link must start with https://"]);
      const after = { ...before, ...data };
      if (after.starts_on && after.ends_on && String(after.ends_on) < String(after.starts_on)) throw new ValidationError(["the end date is before the start date"]);
      return data;
    };
    if (!b && x.method === "POST") return json({ item: await x.db.insert(table, { ...(await clean(false)), workspace_id: x.wsId }) }, 201);
    if (b && UUID.test(b)) {
      const [had] = await x.db.select(table, { workspace_id: x.wsId, id: b }, { limit: 1 });
      if (!had) return fail(404, "Not found");
      if (x.method === "PATCH") return json({ item: await x.db.update(table, x.wsId, b, await clean(true, had)) });
      if (x.method === "DELETE") {
        await x.db.deleteWhere(table, { workspace_id: x.wsId, id: b });
        return json({ removed: true });
      }
    }
    return fail(405, "Method not allowed");
  }
  return fail(404, "Not found");
}
