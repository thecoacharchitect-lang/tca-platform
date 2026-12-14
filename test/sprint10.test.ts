import { describe, expect, it, beforeEach } from "vitest";
import { handle } from "../src/index";
import { LEGAL, retention } from "../src/legal";
import { world, env, asUser, asAdmin, asKeystone, USER_ID, type World } from "./kit";

let w: World;
let ws: string;
const VIEWER = "dddddddd-0000-4000-8000-000000000004";

beforeEach(async () => {
  w = world();
  ws = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "mindhood", name: "Đe Pankaj Mindhood", plan: "internal", currency: "INR" }, pack: "coach" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner" });
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: VIEWER, role: "viewer" });
});

describe("Sprint 10 · terms acceptance", () => {
  it("owners accept four documents, others two; acceptance is recorded once with IP and version", async () => {
    const owner = (await asUser(w, "GET", `/api/w/${ws}/terms`)).body.items;
    expect(owner.map((t: any) => t.document)).toEqual(["terms", "privacy", "client_agreement", "dpa"]);
    expect(owner.every((t: any) => !t.accepted)).toBe(true);
    const viewer = (await asUser(w, "GET", `/api/w/${ws}/terms`, undefined, VIEWER)).body.items;
    expect(viewer.map((t: any) => t.document)).toEqual(["terms", "privacy"]);

    const r = await asUser(w, "POST", `/api/w/${ws}/terms/accept`, { documents: ["terms", "privacy", "client_agreement", "dpa"] });
    expect(r.body.items.every((t: any) => t.accepted)).toBe(true);
    await asUser(w, "POST", `/api/w/${ws}/terms/accept`, { documents: ["terms"] });
    const rows = w.db.tables.get("terms_acceptances")!;
    expect(rows).toHaveLength(4);
    expect(rows.find((x) => x.document === "dpa")).toMatchObject({ workspace_id: ws, version: LEGAL.dpa.version, user_id: USER_ID });
    expect(rows.find((x) => x.document === "terms")!.workspace_id).toBeNull();
    expect(w.db.tables.get("audit_log")!.some((e) => e.action === "terms.accepted")).toBe(true);
    expect((await asUser(w, "POST", `/api/w/${ws}/terms/accept`, { documents: ["anything"] })).status).toBe(400);
  });

  it("serves the legal drafts as pages", async () => {
    for (const d of Object.values(LEGAL)) {
      const res = await handle(new Request(`https://tca.example${d.path}`), env, w.deps);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain(`<h1>${d.title}</h1>`);
      expect(html).toContain("DRAFT");
    }
    expect((await handle(new Request("https://tca.example/legal/nope"), env, w.deps)).status).toBe(404);
  });
});

describe("Sprint 10 · data requests", () => {
  async function person() {
    const lead = (await asKeystone(w, "POST", `/keystone/w/${ws}/leads`, { full_name: "Priya Deshmukh", phone: "9822011111", email: "priya@example.com", tags: ["workshop"] })).body;
    await asKeystone(w, "POST", `/keystone/w/${ws}/payments`, { amount: 99, currency: "INR", status: "paid", contact_id: lead.contact.id, provider: "razorpay", provider_ref: "pay_1" });
    await asUser(w, "POST", `/api/w/${ws}/tasks`, { title: "Call Priya", related_type: "contact", related_id: lead.contact.id });
    return lead.contact;
  }

  it("access: the owner downloads everything about one person, logged", async () => {
    const c = await person();
    const r = await asUser(w, "GET", `/api/w/${ws}/contacts/${c.id}/data`);
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Disposition")).toContain("attachment");
    const bundle = typeof r.body === "string" ? JSON.parse(r.body) : r.body;
    expect(bundle.person.email).toBe("priya@example.com");
    expect(bundle.payments).toHaveLength(1);
    expect(bundle.funnels).toHaveLength(1);
    expect(bundle.tasks).toHaveLength(1);
    expect(bundle.activities.length).toBeGreaterThan(0);
    expect(w.db.tables.get("data_requests")![0]).toMatchObject({ kind: "access", contact_ref: c.id });
    expect((await asUser(w, "GET", `/api/w/${ws}/contacts/${c.id}/data`, undefined, VIEWER)).status).toBe(403);
  });

  it("erasure: details, timeline, tasks and funnel places go; payments stay; marked do-not-contact; once only", async () => {
    const c = await person();
    const r = await asUser(w, "POST", `/api/w/${ws}/contacts/${c.id}/erase`, { note: "Asked by email on 15 Dec" });
    expect(r.body.erased).toBe(true);
    const after = w.db.tables.get("contacts")!.find((x) => x.id === c.id)!;
    expect(after).toMatchObject({ full_name: "Erased person", email: null, phone: null, tags: [], status: "do_not_contact" });
    expect(after.erased_at).toBeTruthy();
    expect(w.db.tables.get("activities")!.filter((a) => a.contact_id === c.id)).toHaveLength(0);
    expect(w.db.tables.get("tasks")!.filter((t) => t.related_id === c.id)).toHaveLength(0);
    expect(w.db.tables.get("funnel_memberships")!.filter((m) => m.record_id === c.id)).toHaveLength(0);
    expect(w.db.tables.get("payments")!.filter((p) => p.contact_id === c.id)).toHaveLength(1);
    expect((await asUser(w, "POST", `/api/w/${ws}/contacts/${c.id}/erase`, {})).body.removed).toEqual({ already: true });
    const log = (await asUser(w, "GET", `/api/w/${ws}/data-requests`)).body.items;
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ kind: "erasure", note: "Asked by email on 15 Dec" });
    expect((await asUser(w, "POST", `/api/w/${ws}/contacts/${c.id}/erase`, {}, VIEWER)).status).toBe(403);
    expect((await asKeystone(w, "POST", `/keystone/w/${ws}/contacts/${c.id}/erase`, {})).status).toBe(403);
  });
});

describe("Sprint 10 · retention", () => {
  it("drops outbound call bodies after 90 days and audit entries after 400 days", async () => {
    const old = new Date(Date.now() - 100 * 864e5).toISOString();
    w.db.tables.set("dispatches", [{ id: "d1", created_at: old }, { id: "d2", created_at: new Date().toISOString() }]);
    w.db.tables.set("audit_log", [{ id: "a1", at: new Date(Date.now() - 401 * 864e5).toISOString() }, { id: "a2", at: old }]);
    expect(await retention(w.db)).toEqual({ dispatches: 1, audit_log: 1 });
    expect(w.db.tables.get("dispatches")!.map((d) => d.id)).toEqual(["d2"]);
    expect(w.db.tables.get("audit_log")!.map((d) => d.id)).toEqual(["a2"]);
  });
});
