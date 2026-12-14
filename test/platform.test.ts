import { describe, expect, it, beforeEach } from "vitest";
import { handle, type Env, type Deps } from "../src/index";
import { MemoryDb, PostgrestDb } from "../src/db";
import { signKeystone, safeEqual, looksLikeLiveJwt } from "../src/auth";
import { normalizePhone, validate, ENTITIES } from "../src/schema";

const env: Env = {
  ENVIRONMENT: "test",
  SUPABASE_URL: "https://db.example",
  SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_KEY: "service",
  ADMIN_TOKEN: "admin-secret",
  KEYSTONE_SHARED_SECRET: "ks-secret",
};

const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const userJwt = b64({ alg: "HS256" }) + "." + b64({ role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 }) + ".sig";

let db: MemoryDb;
let deps: Deps;
let ws: string;

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await handle(
    new Request(`https://tca.example${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }),
    env,
    deps,
  );
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const asUser = (m: string, p: string, b?: unknown) => call(m, p, b, { Authorization: `Bearer ${userJwt}` });
const asAdmin = (m: string, p: string, b?: unknown) => call(m, p, b, { Authorization: "Bearer admin-secret" });
async function asKeystone(m: string, p: string, b: unknown, secret = "ks-secret", ts = String(Math.floor(Date.now() / 1000))) {
  const text = JSON.stringify(b);
  return call(m, p, text, { "X-Keystone-Timestamp": ts, "X-Keystone-Signature": await signKeystone(secret, ts, text) });
}

beforeEach(async () => {
  db = new MemoryDb();
  deps = { userDb: () => db, serviceDb: () => db };
  const r = await asAdmin("POST", "/admin/workspaces", { slug: "traveleo", name: "Traveleo FZ LLC", plan: "scale", currency: "aed", timezone: "Asia/Dubai" });
  expect(r.status).toBe(201);
  ws = r.body.workspace.id;
});

describe("access", () => {
  it("rejects calls without a valid sign-in", async () => {
    expect((await call("GET", `/api/w/${ws}/contacts`)).status).toBe(401);
    expect((await call("GET", `/api/w/${ws}/contacts`, undefined, { Authorization: "Bearer nope" })).status).toBe(401);
    const expired = b64({}) + "." + b64({ role: "authenticated", exp: 1 }) + ".x";
    expect(looksLikeLiveJwt(expired)).toBe(false);
  });

  it("rejects a wrong admin token", async () => {
    expect((await call("GET", "/admin/workspaces", undefined, { Authorization: "Bearer admin-secreT" })).status).toBe(401);
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });

  it("hides workspaces the person can't see", async () => {
    const other = "11111111-1111-4111-8111-111111111111";
    expect((await asUser("GET", `/api/w/${other}/contacts`)).status).toBe(404);
  });

  it("accepts only correctly signed, fresh Keystone calls", async () => {
    const body = { full_name: "Asha", email: "asha@example.com" };
    expect((await asKeystone("POST", `/keystone/w/${ws}/contacts/upsert`, body, "wrong")).status).toBe(401);
    const old = String(Math.floor(Date.now() / 1000) - 600);
    expect((await asKeystone("POST", `/keystone/w/${ws}/contacts/upsert`, body, "ks-secret", old)).status).toBe(401);
    expect((await asKeystone("POST", `/keystone/w/${ws}/contacts/upsert`, body)).status).toBe(201);
  });

  it("stops automations from deleting records", async () => {
    const c = await asUser("POST", `/api/w/${ws}/contacts`, { full_name: "Ravi" });
    expect((await asKeystone("DELETE", `/keystone/w/${ws}/contacts/${c.body.item.id}`, {})).status).toBe(403);
  });
});

describe("validation", () => {
  it("refuses fields that can't be set, like workspace_id", async () => {
    const r = await asUser("POST", `/api/w/${ws}/contacts`, { full_name: "X", workspace_id: "evil" });
    expect(r.status).toBe(400);
    expect(r.body.problems).toContain("workspace_id is not a field you can set");
  });

  it("explains every problem at once", async () => {
    const r = await asUser("POST", `/api/w/${ws}/deals`, { value: "abc", status: "maybe" });
    expect(r.status).toBe(400);
    expect(r.body.problems).toEqual(expect.arrayContaining(["title is required", "value must be a number", "status must be one of: open, won, lost"]));
  });

  it("normalises phones with the workspace's country", () => {
    expect(normalizePhone("050 123 4567", "971")).toBe("+971501234567");
    expect(normalizePhone("98765 43210")).toBe("+919876543210");
    expect(normalizePhone("0091 98765 43210")).toBe("+919876543210");
    expect(normalizePhone("+1 (415) 555-0100")).toBe("+14155550100");
    expect(normalizePhone("call me")).toBeNull();
  });

  it("cleans tags and emails", () => {
    const out = validate(ENTITIES.contacts.fields, { full_name: " Asha ", email: " Asha@Example.COM ", tags: ["Bali", "bali", " VIP "] });
    expect(out).toEqual({ full_name: "Asha", email: "asha@example.com", tags: ["bali", "vip"] });
  });

  it("does not allow links to another workspace's records", async () => {
    const other = await asAdmin("POST", "/admin/workspaces", { slug: "kemtech", name: "Kemtech Impex" });
    const c = await asAdmin("POST", `/admin/workspaces/${other.body.workspace.id}/contacts`, { full_name: "Ashish" });
    const r = await asUser("POST", `/api/w/${ws}/deals`, { title: "Leak", contact_id: c.body.item.id });
    expect(r.status).toBe(400);
  });
});

describe("contacts and dedupe", () => {
  it("merges a returning lead instead of duplicating, filling only gaps", async () => {
    const first = await asKeystone("POST", `/keystone/w/${ws}/contacts/upsert`, { full_name: "Rohit Kulkarni", phone: "050 111 2222", source: "meta_lead", tags: ["bali"] });
    expect(first.status).toBe(201);
    expect(first.body.contact.phone).toBe("+971501112222");

    const again = await asKeystone("POST", `/keystone/w/${ws}/contacts/upsert`, {
      full_name: "R. Kulkarni",
      phone: "+971 50 111 2222",
      email: "rohit@example.com",
      source: "website",
      tags: ["family"],
      score: 70,
    });
    expect(again.status).toBe(200);
    expect(again.body.merged).toBe(true);
    const c = again.body.contact;
    expect(c.full_name).toBe("Rohit Kulkarni"); // never overwritten
    expect(c.source).toBe("meta_lead");
    expect(c.email).toBe("rohit@example.com"); // gap filled
    expect(c.tags).toEqual(["bali", "family"]);
    expect(c.score).toBe(70);

    const list = await asUser("GET", `/api/w/${ws}/contacts`);
    expect(list.body.items).toHaveLength(1);

    const tl = await asUser("GET", `/api/w/${ws}/contacts/${c.id}/timeline`);
    expect(tl.body.items.map((a: any) => a.kind).sort()).toEqual(["contact.created", "contact.seen_again"]);
    expect(tl.body.items.find((a: any) => a.kind === "contact.seen_again").actor).toBe("automation");
  });

  it("matches email case-insensitively", async () => {
    await asUser("POST", `/api/w/${ws}/contacts`, { full_name: "Ayesha", email: "ayesha@example.com" });
    const r = await asUser("POST", `/api/w/${ws}/contacts/upsert`, { full_name: "Ayesha S", email: "AYESHA@example.com" });
    expect(r.body.merged).toBe(true);
  });

  it("needs an email or phone to match", async () => {
    expect((await asUser("POST", `/api/w/${ws}/contacts/upsert`, { full_name: "No details" })).status).toBe(400);
  });

  it("reports a plain duplicate create as a conflict", async () => {
    await asUser("POST", `/api/w/${ws}/contacts`, { full_name: "A", email: "a@example.com" });
    expect((await asUser("POST", `/api/w/${ws}/contacts`, { full_name: "B", email: "a@example.com" })).status).toBe(409);
  });
});

describe("deals, orders and the timeline", () => {
  it("logs stage and status changes on the deal and its contact", async () => {
    const c = await asUser("POST", `/api/w/${ws}/contacts`, { full_name: "Mehta family", phone: "0501234567" });
    const d = await asUser("POST", `/api/w/${ws}/deals`, { title: "Dubai 5N", contact_id: c.body.item.id, value: 7850, currency: "aed", stage: "enquiry" });
    expect(d.status).toBe(201);
    const id = d.body.item.id;
    await asUser("PATCH", `/api/w/${ws}/deals/${id}`, { stage: "quote_sent" });
    await asUser("PATCH", `/api/w/${ws}/deals/${id}`, { stage: "quote_sent" }); // no change, no entry
    await asUser("PATCH", `/api/w/${ws}/deals/${id}`, { status: "won", stage: "booked" });

    const dealTl = (await asUser("GET", `/api/w/${ws}/deals/${id}/timeline`)).body.items.map((a: any) => a.kind).sort();
    expect(dealTl).toEqual(["deal.created", "deal.stage_changed", "deal.stage_changed", "deal.won"]);
    const contactTl = (await asUser("GET", `/api/w/${ws}/contacts/${c.body.item.id}/timeline`)).body.items.map((a: any) => a.kind);
    expect(contactTl).toContain("deal.won");
  });

  it("lets Keystone add timeline entries but only linked to a record", async () => {
    const c = await asUser("POST", `/api/w/${ws}/contacts`, { full_name: "Joseph" });
    expect((await asKeystone("POST", `/keystone/w/${ws}/activities`, { kind: "call.completed", summary: "AI call: interested, call back Friday" })).status).toBe(400);
    const r = await asKeystone("POST", `/keystone/w/${ws}/activities`, { contact_id: c.body.item.id, kind: "call.completed", summary: "AI call: interested", payload: { minutes: 3 } });
    expect(r.status).toBe(201);
    expect(r.body.activity.actor).toBe("automation");
  });

  it("filters lists by exact field values", async () => {
    await asUser("POST", `/api/w/${ws}/orders`, { reference: "TRV-1", stage: "visa_docs" });
    await asUser("POST", `/api/w/${ws}/orders`, { reference: "TRV-2", stage: "booked" });
    const r = await asUser("GET", `/api/w/${ws}/orders?stage=visa_docs`);
    expect(r.body.items.map((o: any) => o.reference)).toEqual(["TRV-1"]);
  });

  it("deletes for people, 404s for unknown ids and types", async () => {
    const t = await asUser("POST", `/api/w/${ws}/tasks`, { title: "Call vendor", related_type: "order" });
    expect((await asUser("DELETE", `/api/w/${ws}/tasks/${t.body.item.id}`)).status).toBe(204);
    expect((await asUser("GET", `/api/w/${ws}/tasks/${t.body.item.id}`)).status).toBe(404);
    expect((await asUser("GET", `/api/w/${ws}/invoices`)).status).toBe(404);
  });
});

describe("agency console", () => {
  it("validates new workspaces and adds members", async () => {
    expect((await asAdmin("POST", "/admin/workspaces", { slug: "Bad Slug!", name: "x" })).status).toBe(400);
    const m = await asAdmin("POST", `/admin/workspaces/${ws}/members`, { user_id: "22222222-2222-4222-8222-222222222222", role: "approver" });
    expect(m.status).toBe(201);
    expect((await asAdmin("POST", `/admin/workspaces/${ws}/members`, { user_id: "22222222-2222-4222-8222-222222222222", role: "god" })).status).toBe(400);
  });
});

describe("Supabase client", () => {
  it("sends the user's token, filters by workspace and escapes email wildcards", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response("[]", { status: 200 });
    }) as unknown as typeof fetch;
    const pg = new PostgrestDb("https://db.example/", "anon", "user-token", fake);
    await pg.findByEmail("contacts", "ws-1", "a_b%c@example.com");
    await pg.update("deals", "ws-1", "id-1", { stage: "x" });
    const u1 = new URL(calls[0].url);
    expect(u1.pathname).toBe("/rest/v1/contacts");
    expect(u1.searchParams.get("workspace_id")).toBe("eq.ws-1");
    expect(u1.searchParams.get("email")).toBe("ilike.a\\_b\\%c@example.com");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer user-token");
    const u2 = new URL(calls[1].url);
    expect(u2.searchParams.get("id")).toBe("eq.id-1");
    expect(u2.searchParams.get("workspace_id")).toBe("eq.ws-1");
    expect(calls[1].init.method).toBe("PATCH");
  });

  it("turns a row-level-security refusal into 403 and a unique clash into 409", async () => {
    const fake = (async () => new Response(JSON.stringify({ code: "42501", message: "rls" }), { status: 401 })) as unknown as typeof fetch;
    await expect(new PostgrestDb("https://db", "a", "t", fake).insert("contacts", {})).rejects.toMatchObject({ status: 403 });
    const dup = (async () => new Response(JSON.stringify({ code: "23505", message: "dup" }), { status: 409 })) as unknown as typeof fetch;
    await expect(new PostgrestDb("https://db", "a", "t", dup).insert("contacts", {})).rejects.toMatchObject({ status: 409 });
  });
});
