/**
 * Marketing module, steps 2 to 5: the content calendar, client approval, leads and reports.
 * Nothing here is about one business: the plan is data that is pasted in from a sheet.
 *
 * Who may do what:
 *   plan, edit, send, delete   agency; a client person only when "Client can edit" is on and they hold the task
 *   approve / ask for changes  a client person who holds the task (never the agency)
 * Only approved posts are ever published, and changing an approved post sends it back to the start.
 * All writes go through the system connection after these checks; people can only read the tables.
 */
import type { Db, Row } from "./db";
import { ValidationError } from "./schema";
import { approveRaise, budget, monthOf } from "./budget";

export const VERTICALS = { social: "Instagram + Facebook", linkedin: "LinkedIn", video: "YouTube + video" } as const;
export const POST_FORMATS = {
  post: "Single image post", carousel: "Image carousel", motion_reel: "Motion graphics reel", animated_reel: "Animated character reel",
  faceless_reel: "Faceless footage reel", clone_reel: "Clone reel", animated_post: "Animated post", document: "Document post",
  text: "Text post", short: "Short", long_video: "Long video", story: "Story",
} as const;
export const POST_STATUS = { planned: "Planned", for_approval: "Waiting for approval", changes: "Changes asked", approved: "Approved", posting: "Posting", posted: "Posted", failed: "Failed" } as const;
export const LEAD_STATUS = { new: "New", contacted: "Contacted", qualified: "Qualified", won: "Won", lost: "Lost" } as const;

type Vertical = keyof typeof VERTICALS;
type Format = keyof typeof POST_FORMATS;
const PLATFORMS_OF: Record<Vertical, string[]> = { social: ["instagram", "facebook"], linkedin: ["linkedin"], video: ["youtube"] };

/** What can be published without a person, per platform. Everything else is posted by hand. */
const AUTO: Record<string, Format[]> = {
  facebook: ["post", "carousel", "text", "motion_reel", "animated_reel", "faceless_reel", "clone_reel", "animated_post"],
  instagram: ["post", "carousel", "motion_reel", "animated_reel", "faceless_reel", "clone_reel", "animated_post"],
  linkedin: ["post", "text"],
  youtube: ["short", "motion_reel", "animated_reel", "faceless_reel", "clone_reel"],
};
export const autoPlatforms = (format: string, platforms: string[]) => platforms.filter((p) => AUTO[p]?.includes(format as Format));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * "2027-01-04", "4 Jan", "Jan 4, 2027" or "04/01/2027". Returns "" when it is not a date.
 * Slash dates are day first; spreadsheets set to the US write month first, so the sheet's
 * Day column ("Mon") settles which one is meant.
 */
export function readDate(text: string, year?: number, weekday?: string): string {
  let t = text.trim();
  const us = /^([A-Za-z]{3,9})\.? (\d{1,2})(?:,? (\d{4}))?$/.exec(t);
  if (us) t = [us[2], us[1], us[3]].filter(Boolean).join(" ");
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (slash) {
    const [, a, b, y] = slash;
    const both = [readDate(`${y}-${b.padStart(2, "0")}-${a.padStart(2, "0")}`), readDate(`${y}-${a.padStart(2, "0")}-${b.padStart(2, "0")}`)];
    const day = weekday?.trim().slice(0, 3).toLowerCase();
    const named = day ? both.find((d) => d && new Date(`${d}T00:00:00Z`).toLocaleString("en-GB", { weekday: "short", timeZone: "UTC" }).toLowerCase() === day) : undefined;
    return named ?? (both[0] || both[1]);
  }
  let y: number | undefined, m: number, d: number, x: RegExpExecArray | null;
  if ((x = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t))) [y, m, d] = [+x[1], +x[2], +x[3]];
  else if ((x = /^(\d{1,2})[ -]([A-Za-z]{3,9})\.?(?:[ -,]+(\d{4}))?$/.exec(t))) [y, m, d] = [x[3] ? +x[3] : year, MONTHS.indexOf(x[2].slice(0, 3).toLowerCase()) + 1, +x[1]];
  else return "";
  if (!y || m < 1) return "";
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : "";
}

const HEADINGS: Record<string, string> = {
  date: "date", day: "day", location: "location", "media type": "format", hook: "title", title: "title", topic: "topic",
  "content type": "content_type", "season or event": "season", cta: "cta", "needed before posting": "needs", caption: "caption", "media link": "media",
};
const formatKey = (label: string): Format | undefined => {
  const l = label.trim().toLowerCase();
  if (l.startsWith("long video")) return "long_video";
  return (Object.keys(POST_FORMATS) as Format[]).find((k) => k === l || POST_FORMATS[k].toLowerCase() === l);
};

/** Reads rows copied from a spreadsheet (tab separated, first line = headings). */
export function readPlan(text: string, vertical: Vertical, year?: number): { rows: Row[]; problems: string[] } {
  const lines = text.replace(/\r/g, "").split("\n").filter((l) => l.trim());
  const heads = (lines[0] ?? "").split("\t").map((h) => HEADINGS[h.trim().toLowerCase()] ?? "");
  const problems: string[] = [];
  for (const need of ["date", "format", "title"]) if (!heads.includes(need)) problems.push(`the first line needs a "${need === "format" ? "Media type" : need === "title" ? "Hook or Title" : "Date"}" heading`);
  if (problems.length) return { rows: [], problems };
  if (lines.length > 401) return { rows: [], problems: ["paste at most 400 rows at a time"] };
  const rows: Row[] = [];
  lines.slice(1).forEach((line, i) => {
    const cell: Record<string, string> = {};
    line.split("\t").forEach((v, k) => { if (heads[k]) cell[heads[k]] = v.trim(); });
    const at = `row ${i + 2}`;
    const post_date = readDate(cell.date ?? "", year, cell.day);
    const format = formatKey(cell.format ?? "");
    if (!post_date) problems.push(`${at}: "${cell.date ?? ""}" is not a date`);
    if (!format) problems.push(`${at}: unknown media type "${cell.format ?? ""}"`);
    if (!cell.title || cell.title.length > 300) problems.push(`${at}: the hook or title must be 1 to 300 characters`);
    const media = (cell.media ?? "").split(/[\s,]+/).filter(Boolean);
    if (media.some((u) => !/^https:\/\//.test(u))) problems.push(`${at}: media links must start with https://`);
    const cut = (v: string | undefined, max: number) => (v ?? "").slice(0, max);
    rows.push({
      vertical, platforms: PLATFORMS_OF[vertical], post_date, format, title: cell.title,
      caption: cut(cell.caption || [cell.title, cell.cta].filter(Boolean).join("\n\n"), 3000), slides: [],
      location: cut(cell.location, 80), topic: cut(cell.topic, 200), content_type: cut(cell.content_type, 80), season: cut(cell.season, 120), cta: cut(cell.cta, 300), needs: cut(cell.needs, 500), media_urls: media.slice(0, 10),
    });
  });
  return { rows, problems: problems.slice(0, 20) };
}

/** "ARMENIA=Armenia, UAE=UAE" → the words to look for in a comment, and the location each one means. */
export function keywords(setting: string): [string, string][] {
  return setting.split(/[,\n]/).map((p) => p.split("=").map((s) => s.trim())).filter((p) => p[0]).map(([k, v]) => [k.toUpperCase(), v || k]);
}
export function matchKeyword(message: string, list: [string, string][]): [string, string] | undefined {
  const words = new Set(message.toUpperCase().split(/[^\p{L}\p{M}\p{N}]+/u));
  return list.find(([k]) => words.has(k));
}

export interface CalendarCtx {
  db: Db;
  svc: Db;
  wsId: string;
  userId: string | null;
  method: string;
  body: () => Promise<unknown>;
  agency: boolean;
  canPlan: boolean;
  canDecide: boolean;
  settings: { quantities: Record<string, number>; schedule: { revisions: number; approval_hours: number }; keywords: string; hot_lead: string };
  json: (data: unknown, status?: number) => Response;
  /** Stores a finished image and returns its public link. */
  upload: (path: string, jpeg: Uint8Array) => Promise<string>;
  now?: Date;
}

const month = (d: string) => d.slice(0, 7);
const COUNTED = ["for_approval", "changes", "approved", "posting", "posted", "failed"];

/** The package: once any quantity is set, each format is limited to its number per month (0 = not included). */
export function overLimit(all: Row[], sending: Row[], quantities: Record<string, number>): string[] {
  if (!Object.values(quantities).some((n) => n > 0)) return [];
  const used = new Map<string, number>();
  const key = (p: Row) => `${month(String(p.post_date))}|${p.format}`;
  const ids = new Set(sending.map((p) => p.id));
  for (const p of all) if (COUNTED.includes(p.status) && !ids.has(p.id)) used.set(key(p), (used.get(key(p)) ?? 0) + 1);
  const problems = new Set<string>();
  for (const p of sending) {
    const n = (used.get(key(p)) ?? 0) + 1;
    used.set(key(p), n);
    const max = quantities[p.format] ?? 0;
    if (n > max) problems.add(`${POST_FORMATS[p.format as Format]}: the package allows ${max} in ${month(String(p.post_date))}`);
  }
  return [...problems];
}

/** Marketing posts waiting for the client, shown in the Approvals screen beside everything else. */
export async function waitingPosts(db: Db, workspaceId: string): Promise<Row[]> {
  return db.select("marketing_posts", { workspace_id: workspaceId, status: "for_approval" }, { order: { column: "post_date", ascending: true }, limit: 500 });
}

/** A waiting post in the shape of an approval. It is decided on the post itself, so there is one record of it. */
export function postApproval(p: Row, canDecide: boolean): Row {
  const media = (p.media_urls ?? []).filter((u: string) => /^https:\/\//.test(u));
  return {
    id: p.id, kind: "post", status: "pending",
    title: `${p.post_date} · ${POST_FORMATS[p.format as Format] ?? p.format}: ${p.title}`,
    body: p.caption ?? "", preview_url: media[0] ?? null,
    post: { media_urls: media, updated_at: p.updated_at ?? null, can_decide: canDecide },
  };
}

/** Why a post can't go to the client yet. Empty when it is ready. */
export function notReady(p: Row): string {
  if (String(p.needs ?? "").trim()) return `still needed: ${p.needs}`;
  if (p.format !== "text" && !(p.media_urls?.length)) return "add the finished creative's link";
  return "";
}

const TEXT_FIELDS: Record<string, number> = { title: 300, caption: 3000, location: 80, topic: 200, cta: 300, needs: 500, post_time: 5 };

export async function calendarRoute(x: CalendarCtx, rest: string[]): Promise<Response | null> {
  const [a, b, c] = rest;
  const fail = (status: number, error: string) => x.json({ error }, status);
  const all = () => x.db.select("marketing_posts", { workspace_id: x.wsId }, { order: { column: "post_date", ascending: true }, limit: 1000 });
  const one = async (id: string) => (UUID.test(id) ? (await x.db.select("marketing_posts", { workspace_id: x.wsId, id }, { limit: 1 }))[0] : undefined);
  const change = (id: string, patch: Row, from?: string) => x.svc.updateWhere("marketing_posts", { workspace_id: x.wsId, id, ...(from ? { status: from } : {}) }, patch);
  const obj = async () => { const v = await x.body(); return (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Row; };

  if (a === "posts") {
    if (!b && x.method === "GET") return x.json({ posts: await all(), can_plan: x.canPlan, can_decide: x.canDecide, verticals: VERTICALS, formats: POST_FORMATS, statuses: POST_STATUS });

    if (b && c === "decide" && x.method === "POST") {
      if (!x.canDecide) return fail(403, "Only the client can approve content.");
      const p = await one(b);
      if (!p) return fail(404, "Not found");
      const body = await obj();
      const note = String(body.note ?? "").trim().slice(0, 1000);
      if (body.decision !== "approve" && body.decision !== "changes") return fail(400, "Say approve or changes");
      if (p.status !== "for_approval") return fail(409, "This post is not waiting for approval.");
      // What was approved must be what the person saw.
      if (body.updated_at && body.updated_at !== p.updated_at) return fail(409, "This post changed. Look at it again.");
      let patch: Row;
      if (body.decision === "approve") patch = { status: "approved", decided_by: x.userId, decided_at: (x.now ?? new Date()).toISOString(), feedback: "" };
      else {
        if (!note) return fail(400, "Say what to change.");
        if (Number(p.revisions ?? 0) >= x.settings.schedule.revisions) return fail(409, `All ${x.settings.schedule.revisions} rounds of changes are used. Speak to your agency.`);
        patch = { status: "changes", error: "", feedback: note, revisions: Number(p.revisions ?? 0) + 1 };
      }
      const [done] = await change(p.id, patch, "for_approval");
      return done ? x.json({ post: done }) : fail(409, "This post was already decided.");
    }

    if (!x.canPlan) return fail(403, "Your agency takes care of this for you.");

    if (b === "import" && x.method === "POST") {
      const body = await obj();
      const vertical = String(body.vertical) as Vertical;
      if (!Object.hasOwn(VERTICALS, vertical)) return fail(400, "Choose which plan this is");
      const { rows, problems } = readPlan(String(body.text ?? ""), vertical, Number(body.year) || undefined);
      if (problems.length) throw new ValidationError(problems);
      const key = (p: Row) => `${p.vertical}|${p.post_date}|${p.title}`;
      const have = new Set((await all()).map(key));
      let added = 0;
      for (const r of rows) {
        if (have.has(key(r))) continue;
        have.add(key(r));
        await x.svc.insert("marketing_posts", { ...r, workspace_id: x.wsId, status: "planned", post_time: "", feedback: "", revisions: 0, posted: {}, error: "" });
        added++;
      }
      return x.json({ added, skipped: rows.length - added }, 201);
    }

    if (b === "send" && x.method === "POST") {
      const body = await obj();
      const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
      const list = await all();
      const chosen = list.filter((p) => ids.includes(p.id) && (p.status === "planned" || p.status === "changes"));
      const held = chosen.filter(notReady).map((p) => ({ id: p.id, title: p.title, why: notReady(p) }));
      const ready = chosen.filter((p) => !notReady(p));
      const limit = overLimit(list, ready, x.settings.quantities);
      if (limit.length) throw new ValidationError(limit);
      for (const p of ready) await change(p.id, { status: "for_approval" }, p.status);
      return x.json({ sent: ready.length, held });
    }

    if (b && UUID.test(b)) {
      const p = await one(b);
      if (!p) return fail(404, "Not found");
      if (p.status === "posting") return fail(409, "This post is being published.");
      if (!c && x.method === "DELETE") {
        if (p.status === "posted") return fail(409, "A published post stays on the record.");
        await x.svc.deleteWhere("marketing_posts", { workspace_id: x.wsId, id: b });
        return x.json({ removed: true });
      }
      if (!c && x.method === "PATCH") {
        if (p.status === "posted") return fail(409, "This post is already published.");
        const body = await obj();
        const patch: Row = {};
        const problems: string[] = [];
        for (const [k, v] of Object.entries(body)) {
          if (k === "post_date") { const d = readDate(String(v)); if (d) patch[k] = d; else problems.push("the date must be like 2027-01-04"); }
          else if (k === "format") { if (Object.hasOwn(POST_FORMATS, String(v))) patch[k] = v; else problems.push("unknown media type"); }
          else if (k === "media_urls") { if (Array.isArray(v) && v.length <= 10 && v.every((u) => typeof u === "string" && u.length <= 1000 && /^https:\/\//.test(u))) patch[k] = v; else problems.push("media links must start with https:// (up to 10)"); }
          else if (k === "slides") { if (Array.isArray(v) && v.length <= 8 && v.every((t) => typeof t === "string" && t.length <= 160)) patch[k] = v.map((t: string) => t.trim()).filter(Boolean); else problems.push("up to 8 slides of 160 characters"); }
          else if (Object.hasOwn(TEXT_FIELDS, k)) { if (typeof v === "string" && v.length <= TEXT_FIELDS[k]) patch[k] = v.trim(); else problems.push(`${k} is too long`); }
          else problems.push(`unknown field: ${k}`);
        }
        if (patch.title === "") problems.push("the hook or title can't be empty");
        if (patch.post_time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(patch.post_time)) problems.push("the time must be like 18:00");
        if (problems.length) throw new ValidationError(problems);
        // Anything the client saw that changes means they must see it again.
        const seen = ["title", "caption", "slides", "media_urls", "format", "post_date", "post_time", "cta"].some((k) => k in patch && JSON.stringify(patch[k]) !== JSON.stringify(p[k]));
        if (seen && p.status !== "changes") Object.assign(patch, { status: "planned", decided_by: null, decided_at: null, error: "" });
        const [done] = await change(b, patch);
        return x.json({ post: done });
      }
      if (c === "creative" && x.method === "POST") {
        if (p.status === "posted") return fail(409, "This post is already published.");
        const image = String((await obj()).image ?? "");
        let bytes: Uint8Array | undefined;
        try { if (image.length <= 2_800_000) bytes = Uint8Array.from(atob(image), (ch) => ch.charCodeAt(0)); } catch { /* not base64 */ }
        // Only a real JPEG is stored: Instagram takes nothing else, and nothing else belongs in a public folder.
        if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return fail(400, "Send a JPEG image up to 2 MB");
        return x.json({ url: await x.upload(`${x.wsId}/${crypto.randomUUID()}.jpg`, bytes) }, 201);
      }
      if (c === "posted" && x.method === "POST") {
        if (p.status !== "approved" && p.status !== "failed") return fail(409, "Only an approved post can be marked as posted.");
        if (!p.decided_by) return fail(409, "The client has not approved this post.");
        const [done] = await change(b, { status: "posted", error: "" }, p.status);
        return x.json({ post: done });
      }
      if (c === "retry" && x.method === "POST") {
        if (p.status !== "failed" || !p.decided_by) return fail(409, "Only a failed, approved post can be tried again.");
        const [done] = await change(b, { status: "approved", error: "", retry_at: (x.now ?? new Date()).toISOString() }, "failed");
        return x.json({ post: done });
      }
    }
    return fail(405, "Method not allowed");
  }

  if (a === "leads") {
    const list = () => x.db.select("marketing_leads", { workspace_id: x.wsId }, { order: { column: "created_at" }, limit: 1000 });
    if (!b && x.method === "GET") return x.json({ leads: await list(), statuses: LEAD_STATUS, hot_lead: x.settings.hot_lead, can_work: x.canPlan || x.canDecide });
    // Working leads is the client team's job as much as the agency's.
    if (!x.canPlan && !x.canDecide) return fail(403, "You can view leads but not change them.");
    const words = keywords(x.settings.keywords);
    if (b === "import" && x.method === "POST") {
      if (!words.length) return fail(400, "Add the comment keywords in Setup first.");
      const body = await obj();
      const platform = String(body.platform ?? "").slice(0, 20);
      const have = new Set((await list()).map((l) => `${l.platform}|${l.name}|${l.message}`));
      let added = 0, ignored = 0;
      for (const line of String(body.text ?? "").split("\n").slice(0, 500)) {
        const [name, ...more] = line.split("\t");
        const message = more.join(" ").trim().slice(0, 1000);
        const hit = matchKeyword(message, words);
        const k = `${platform}|${name.trim()}|${message}`;
        if (!name.trim() || !hit || have.has(k)) { if (line.trim()) ignored++; continue; }
        have.add(k);
        await x.svc.insert("marketing_leads", { workspace_id: x.wsId, platform, source: "comments", keyword: hit[0], location: hit[1], name: name.trim().slice(0, 200), contact: "", message, hot: false, status: "new" });
        added++;
      }
      return x.json({ added, ignored }, 201);
    }
    if (b && UUID.test(b) && x.method === "PATCH") {
      const body = await obj();
      const patch: Row = {};
      if (body.status !== undefined) { if (!Object.hasOwn(LEAD_STATUS, String(body.status))) return fail(400, "Unknown status"); patch.status = body.status; }
      if (body.hot !== undefined) patch.hot = body.hot === true;
      if (body.contact !== undefined) patch.contact = String(body.contact).slice(0, 200);
      const [done] = await x.svc.updateWhere("marketing_leads", { workspace_id: x.wsId, id: b }, patch);
      return done ? x.json({ lead: done }) : fail(404, "Not found");
    }
    return fail(405, "Method not allowed");
  }

  // The agency's approval for this month's higher writing budget.
  if (a === "budget" && !b && x.method === "POST") {
    if (!x.agency) return fail(403, "Only your agency can do that");
    const month = monthOf(x.now ?? new Date());
    await approveRaise(x.svc, x.wsId, month);
    return x.json({ budget: await budget(x.svc, x.wsId, month) });
  }

  if (a === "report" && x.method === "GET") {
    const [posts, leads] = await Promise.all([all(), x.db.select("marketing_leads", { workspace_id: x.wsId }, { limit: 1000 })]);
    const tally = (rows: Row[], f: (r: Row) => string) => rows.reduce((m, r) => ((m[f(r) || "-"] = (m[f(r) || "-"] ?? 0) + 1), m), {} as Record<string, number>);
    return x.json({
      ...(x.agency ? { budget: await budget(x.svc, x.wsId, monthOf(x.now ?? new Date())) } : {}),
      posts: { total: posts.length, by_status: tally(posts, (p) => POST_STATUS[p.status as keyof typeof POST_STATUS] ?? p.status), by_month: tally(posts.filter((p) => p.status === "posted"), (p) => month(String(p.post_date))), by_location: tally(posts.filter((p) => p.status === "posted"), (p) => p.location) },
      leads: { total: leads.length, by_status: tally(leads, (l) => LEAD_STATUS[l.status as keyof typeof LEAD_STATUS] ?? l.status), by_location: tally(leads, (l) => l.location), by_platform: tally(leads, (l) => l.platform), hot: leads.filter((l) => l.hot).length },
    });
  }
  return null;
}
