/**
 * Clone recording: a person opens a private link, agrees, takes three face photos and records
 * themselves reading a script. The files go straight from their browser into a private folder.
 *
 *   agency   /marketing/recordings…   make links, see and play what came in, delete
 *   person   /record-api/…            no login; the secret link is the key (only its hash is stored)
 *
 * Nothing here makes a clone. It only collects the material and the consent for it.
 */
import type { Db, Row } from "./db";
import { ValidationError } from "./schema";

export const BUCKET = "marketing-private";
export const CONSENT_VERSION = "2026-12-v1";
export const SLOTS = {
  front: { label: "Face, straight", types: ["image/jpeg"], max: 5 * 1024 * 1024 },
  left: { label: "Face, turned left", types: ["image/jpeg"], max: 5 * 1024 * 1024 },
  right: { label: "Face, turned right", types: ["image/jpeg"], max: 5 * 1024 * 1024 },
  video: { label: "Video with voice", types: ["video/webm", "video/mp4"], max: 50 * 1024 * 1024 },
} as const;
type Slot = keyof typeof SLOTS;
const EXT: Record<string, string> = { "image/jpeg": "jpg", "video/webm": "webm", "video/mp4": "mp4" };

/** Quality problems the person was told about and sent anyway, in the agency's words. */
export const NOTES: Record<string, string> = { dark: "too dark", bright: "too bright", backlit: "light behind", dim: "dim", glare: "glare", blurry: "blurred", soft: "slightly soft", lowres: "low quality camera", noisy: "noisy room", loud: "voice too loud", quiet: "voice too quiet" };

export const SCRIPTS = {
  "English": `Hello! I am recording this in my own voice, in a relaxed and natural way.
Every good piece of work starts with one simple question: what do you need?
Some people want to begin quickly. Others like to take their time and compare.
Some ask about the price first. Some ask how long it will take.
All of these are fair questions, and each one deserves a clear answer.
Our job is to make things easy for you, from the first call to the last step.
We listen carefully, we explain the choices, and we stay reachable when plans change.
Are you thinking of something new this season? Tell us what you have in mind.
We will share a clear plan, with no confusion and no hidden surprises.
Numbers I can say clearly: one, two, three, ten, fifty, a hundred, a thousand.
Thank you for listening. Send us a message today, and let us begin together.`,
  "Hinglish": `Namaste! Main yeh video apni natural awaaz mein, aaram se record kar rahi ya raha hoon.
Har achha kaam ek simple sawaal se shuru hota hai: aapko kya chahiye?
Kisi ko jaldi shuru karna hota hai. Kisi ko aaram se compare karna pasand hai.
Koi pehle price poochta hai. Koi poochta hai ki kitna time lagega.
Yeh sab sahi sawaal hain, aur har ek ka saaf jawab milna chahiye.
Hamara kaam hai pehli call se aakhri step tak sab kuch aasaan banana.
Hum dhyaan se sunte hain, options samjhate hain, aur plan badalne par saath rehte hain.
Is season kuch naya soch rahe hain? Hamein bataiye aapke mann mein kya hai.
Hum aapko ek clear plan bhejenge, bina kisi confusion ke.
Ek, do, teen, das, pachaas, sau, hazaar.
Sunne ke liye dhanyavaad. Aaj hi message kijiye, saath mein shuru karte hain.`,
} as const;

/** What the person agrees to, stored with their name and the time. */
export const consentText = (name: string, business: string) =>
  `I, ${name || "(your name)"}, agree that ${business} and its marketing agency may use the photos, video and voice I record here to create AI-generated videos and voice-overs of me for ${business}'s marketing. ` +
  `I confirm that I am 18 or older and that this is my own face and voice. I can withdraw this at any time by telling ${business}; my recordings will then be deleted and no new videos will be made.`;

/** The private file store. Tests swap it. */
export interface Vault {
  /** A one-time address the browser can PUT one file to. */
  signUpload(path: string): Promise<string>;
  /** A short-lived address to view a file. */
  signDownload(path: string, seconds: number): Promise<string>;
  /** Files in a folder, by full path, with their size. */
  list(folder: string): Promise<{ path: string; size: number }[]>;
  remove(paths: string[]): Promise<void>;
}

export function supabaseVault(url: string, serviceKey: string, fetcher: typeof fetch = (...a) => fetch(...a)): Vault {
  const base = `${url.replace(/\/+$/, "")}/storage/v1`;
  const call = async (method: string, path: string, body: unknown): Promise<any> => {
    const res = await fetcher(`${base}${path}`, { method, headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`storage ${method} ${path.split("/")[2]} failed: ${res.status}`);
    return res.json();
  };
  return {
    signUpload: async (path) => `${base}${(await call("POST", `/object/upload/sign/${BUCKET}/${path}`, {})).url}`,
    signDownload: async (path, seconds) => `${base}${(await call("POST", `/object/sign/${BUCKET}/${path}`, { expiresIn: seconds })).signedURL}`,
    list: async (folder) => ((await call("POST", `/object/list/${BUCKET}`, { prefix: folder, limit: 100 })) as Row[]).map((f) => ({ path: `${folder}/${f.name}`, size: Number(f.metadata?.size ?? 0) })),
    remove: async (paths) => { if (paths.length) await call("DELETE", `/object/${BUCKET}`, { prefixes: paths }); },
  };
}

const folder = (r: Row) => `${r.workspace_id}/${r.id}`;
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const hashToken = async (token: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
const newToken = () => hex(crypto.getRandomValues(new Uint8Array(24)).buffer);
const inDays = (days: number, now = new Date()) => new Date(now.getTime() + days * 864e5).toISOString();
const expired = (r: Row, now = new Date()) => Date.parse(r.expires_at) <= now.getTime();

/** What the agency sees. The link's hash never leaves the server. */
const view = (r: Row) => ({
  id: r.id, name: r.name, language: r.language, script: r.script,
  status: r.status === "submitted" ? "submitted" : expired(r) ? "expired" : "waiting",
  consent_name: r.consent_name ?? "", consent_at: r.consent_at ?? null, consent_text: r.consent_text ?? "",
  files: Object.keys(r.files ?? {}),
  quality: Object.entries((r.files ?? {}) as Record<Slot, Row>).filter(([, f]) => f.notes?.length).map(([slot, f]) => `${SLOTS[slot as Slot].label}: ${f.notes.map((n: string) => NOTES[n]).join(", ")}`),
  expires_at: r.expires_at, submitted_at: r.submitted_at ?? null, created_at: r.created_at,
});

const text = (v: unknown, name: string, max: number): string => {
  if (typeof v !== "string" || !v.trim()) throw new ValidationError([`${name} is required`]);
  if (v.trim().length > max) throw new ValidationError([`${name} is too long (up to ${max} characters)`]);
  return v.trim();
};

type Reply = (data: unknown, status?: number) => Response;

/** Agency side. The caller has already checked that this is an agency person. */
export async function agencyRecordings(x: { db: Db; vault: Vault; wsId: string; userId: string | null; method: string; body: () => Promise<unknown>; json: Reply }, rest: string[]): Promise<Response> {
  const [id, action] = rest;
  const { db, vault, wsId, method, json } = x;
  const fail = (status: number, error: string) => json({ error }, status);
  const days = (v: unknown) => {
    const n = v === undefined ? 7 : Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 30) throw new ValidationError(["days must be 1 to 30"]);
    return n;
  };
  if (!id) {
    if (method === "GET") {
      const rows = await db.select("marketing_recordings", { workspace_id: wsId }, { order: { column: "created_at" }, limit: 200 });
      return json({ items: rows.map(view), scripts: SCRIPTS });
    }
    if (method !== "POST") return fail(405, "Method not allowed");
    const b = ((await x.body()) ?? {}) as Row;
    const language = typeof b.language === "string" && Object.hasOwn(SCRIPTS, b.language) ? b.language : "English";
    const token = newToken();
    const row = await db.insert("marketing_recordings", {
      workspace_id: wsId, name: text(b.name, "name", 120), language,
      script: b.script === undefined || b.script === "" ? SCRIPTS[language as keyof typeof SCRIPTS] : text(b.script, "script", 3000),
      token_hash: await hashToken(token), status: "open", files: {}, expires_at: inDays(days(b.days)), created_by: x.userId,
    });
    return json({ item: view(row), token }, 201);
  }
  const [row] = /^[0-9a-f-]{36}$/i.test(id) ? await db.select("marketing_recordings", { workspace_id: wsId, id }, { limit: 1 }) : [];
  if (!row) return fail(404, "Not found");
  if (action === "files" && method === "GET") {
    const files = await Promise.all(Object.entries((row.files ?? {}) as Record<Slot, Row>).map(async ([slot, f]) => ({ slot, label: SLOTS[slot as Slot].label, url: await vault.signDownload(f.path, 600) })));
    return json({ items: files });
  }
  if (action === "link" && method === "POST") {
    if (row.status === "submitted") return fail(409, "This recording is already in. Delete it to record again.");
    const b = ((await x.body()) ?? {}) as Row;
    const token = newToken();
    const updated = await db.update("marketing_recordings", wsId, id, { token_hash: await hashToken(token), expires_at: inDays(days(b.days)) });
    return json({ item: view(updated!), token });
  }
  if (!action && method === "DELETE") {
    await vault.remove((await vault.list(folder(row))).map((f) => f.path));
    await db.deleteWhere("marketing_recordings", { workspace_id: wsId, id });
    return json({ removed: true });
  }
  return fail(405, "Method not allowed");
}

/** The person's side. `active` says whether this client still has the marketing module. */
export async function publicRecording(x: { db: Db; vault: Vault; token: string; method: string; anonKey: string; body: () => Promise<unknown>; json: Reply; active: (workspaceId: string) => Promise<{ name: string } | null> }, path: string): Promise<Response> {
  const { db, vault, method, json } = x;
  const fail = (status: number, error: string) => json({ error }, status);
  const gone = () => fail(404, "This link is not valid any more. Please ask for a new one.");
  if (!/^[0-9a-f]{48}$/.test(x.token)) return gone();
  const [row] = await db.select("marketing_recordings", { token_hash: await hashToken(x.token) }, { limit: 1 });
  if (!row || (row.status !== "submitted" && expired(row))) return gone();
  const ws = await x.active(row.workspace_id);
  if (!ws) return gone();
  const save = (patch: Row) => db.update("marketing_recordings", row.workspace_id, row.id, patch);

  if (path === "session" && method === "GET") {
    return json({
      name: row.name, business: ws.name, language: row.language, script: row.script, submitted: row.status === "submitted",
      consented: !!row.consent_at, consent_name: row.consent_name ?? "", consent_text: consentText(row.consent_name || row.name, ws.name),
      files: Object.keys(row.files ?? {}), expires_at: row.expires_at,
    });
  }
  if (method !== "POST") return fail(405, "Method not allowed");
  if (row.status === "submitted") return fail(409, "Your recording is already with us. Thank you!");
  const b = ((await x.body()) ?? {}) as Row;

  if (path === "consent") {
    if (b.agree !== true) return fail(400, "Please tick the consent box to continue.");
    const name = text(b.name, "your full name", 120);
    await save({ consent_name: name, consent_at: new Date().toISOString(), consent_version: CONSENT_VERSION, consent_text: consentText(name, ws.name) });
    return json({ ok: true, consent_text: consentText(name, ws.name) });
  }
  if (!row.consent_at) return fail(403, "Please give your consent first.");

  if (path === "upload") {
    const slot = String(b.slot ?? "") as Slot;
    if (!Object.hasOwn(SLOTS, slot)) return fail(400, "Unknown file");
    const type = String(b.type ?? "").split(";")[0];
    if (!(SLOTS[slot].types as readonly string[]).includes(type)) return fail(400, "That file type can't be used");
    const size = Number(b.size);
    if (!Number.isInteger(size) || size < 1) return fail(400, "The file is empty");
    if (size > SLOTS[slot].max) return fail(400, "The file is too big. Please record a shorter take.");
    const file = `${folder(row)}/${slot}-${newToken().slice(0, 12)}.${EXT[type]}`;
    const url = await vault.signUpload(file);
    const notes = Array.isArray(b.notes) ? [...new Set(b.notes)].filter((n): n is string => typeof n === "string" && Object.hasOwn(NOTES, n)).slice(0, 8) : [];
    // A retake replaces the earlier file.
    const before = row.files?.[slot]?.path;
    await save({ files: { ...(row.files ?? {}), [slot]: { path: file, type, notes } } });
    if (before) await vault.remove([before]).catch(() => {});
    return json({ url, type, apikey: x.anonKey });
  }

  if (path === "submit") {
    const there = new Map((await vault.list(folder(row))).map((f) => [f.path, f.size]));
    const missing = (Object.keys(SLOTS) as Slot[]).filter((s) => !there.get(row.files?.[s]?.path));
    if (missing.length) return fail(409, `Still missing: ${missing.map((s) => SLOTS[s].label.toLowerCase()).join(", ")}`);
    await save({ status: "submitted", submitted_at: new Date().toISOString() });
    return json({ ok: true });
  }
  return fail(404, "Not found");
}

/** Deletes every recording file of one client (used when the client's data is deleted). */
export async function removeRecordingFiles(db: Db, vault: Vault, workspaceId: string): Promise<void> {
  for (const r of await db.select("marketing_recordings", { workspace_id: workspaceId }, { limit: 1000 })) {
    await vault.remove((await vault.list(folder(r))).map((f) => f.path));
  }
}

/** Daily: links that ran out without being submitted lose their half-finished files and are removed. */
export async function sweepRecordings(db: Db, vault: Vault, now = new Date()): Promise<number> {
  let gone = 0;
  for (const r of await db.select("marketing_recordings", { status: "open" }, { limit: 1000 })) {
    // A week's grace, so the agency can still send a fresh link.
    if (Date.parse(r.expires_at) + 7 * 864e5 > now.getTime()) continue;
    await vault.remove((await vault.list(folder(r))).map((f) => f.path));
    await db.deleteWhere("marketing_recordings", { workspace_id: r.workspace_id, id: r.id });
    gone++;
  }
  return gone;
}
