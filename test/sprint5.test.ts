import { describe, expect, it, beforeEach } from "vitest";
import { world, asUser, asAdmin, asKeystone, USER_ID, type World } from "./kit";

let w: World;
let ws: string;

beforeEach(async () => {
  w = world();
  const r = await asAdmin(w, "POST", "/admin/onboard", {
    workspace: { slug: "travelco", name: "Demo Travel Co", plan: "scale", currency: "AED", timezone: "Asia/Dubai" },
    pack: "travel",
    invites: [{ email: "sam@example.com", role: "owner" }],
  });
  expect(r.status).toBe(201);
  expect(r.body.funnels.created).toHaveLength(6);
  expect(r.body.members).toHaveLength(1);
  ws = r.body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner", telegram_chat_id: "555" });
});

describe("Sprint 5 · onboarding", () => {
  it("checks the whole spec before creating anything", async () => {
    const bad = await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "exportco", name: "Demo Exports" }, pack: "nope" });
    expect(bad.status).toBe(400);
    expect(w.db.tables.get("workspaces")!.some((x) => x.slug === "exportco")).toBe(false);
  });
});

describe("Sprint 5 · lead intake", () => {
  it("adds the lead and puts it in the Lead funnel in one call; a repeat merges and stays put", async () => {
    const r1 = await asKeystone(w, "POST", `/keystone/w/${ws}/leads`, { full_name: "Rohit", phone: "0501112222", source: "meta_lead", tags: ["bali"] });
    expect(r1.status).toBe(201);
    expect(r1.body.membership).toMatchObject({ status: "active" });
    expect(w.sent.map((s) => s.path)).toEqual(["travelco/lead-welcome"]);
    const r2 = await asKeystone(w, "POST", `/keystone/w/${ws}/leads`, { full_name: "Rohit K", phone: "+971501112222", source: "website" });
    expect(r2.status).toBe(200);
    expect(r2.body.merged).toBe(true);
    expect(r2.body.membership.id).toBe(r1.body.membership.id);
    expect(w.sent).toHaveLength(1);
  });

  it("can start a different funnel and stage, and only automations can use it", async () => {
    const r = await asKeystone(w, "POST", `/keystone/w/${ws}/leads`, { full_name: "Old client", email: "old@example.com", funnel: "nurture", stage: "educate" });
    expect(r.body.membership).toBeTruthy();
    expect((await asUser(w, "POST", `/api/w/${ws}/leads`, { full_name: "x", email: "x@example.com" })).status).toBe(403);
  });
});

describe("Sprint 5 · quotes and payments", () => {
  it("logs quotes on the deal and contact, and a paid payment accepts the quote once", async () => {
    const lead = (await asKeystone(w, "POST", `/keystone/w/${ws}/leads`, { full_name: "Mehta family", phone: "0504445555" })).body;
    await asUser(w, "POST", `/api/w/${ws}/memberships/${lead.membership.id}/exit`, { event: "qualified" });
    const deal = w.db.tables.get("deals")![0];
    const q = await asKeystone(w, "POST", `/keystone/w/${ws}/quotes`, {
      title: "Dubai 5N", deal_id: deal.id, contact_id: lead.contact.id, currency: "aed", total: 7850, status: "sent",
      items: [{ name: "Hotel 5N", amount: 5200 }, { name: "Desert safari", amount: 650 }], document_url: "https://docs.example/q.pdf",
    });
    expect(q.status).toBe(201);
    expect((await asKeystone(w, "POST", `/keystone/w/${ws}/quotes`, { title: "x", currency: "AED", document_url: "http://insecure" })).status).toBe(400);

    const pay = { amount: 7850, currency: "AED", status: "paid", provider: "razorpay", provider_ref: "pay_123", quote_id: q.body.item.id, deal_id: deal.id, contact_id: lead.contact.id };
    const p1 = await asKeystone(w, "POST", `/keystone/w/${ws}/payments`, pay);
    const p2 = await asKeystone(w, "POST", `/keystone/w/${ws}/payments`, pay); // webhook sent twice
    expect(p1.status).toBe(201);
    expect(p2.status).toBe(200);
    expect(p2.body.duplicate).toBe(true);
    expect(w.db.tables.get("payments")!).toHaveLength(1);
    expect(p1.body.item.paid_at).toBeTruthy();
    expect(w.db.tables.get("quotes")![0].status).toBe("accepted");
    const tl = (await asUser(w, "GET", `/api/w/${ws}/contacts/${lead.contact.id}/timeline`)).body.items.map((a: any) => a.kind);
    expect(tl).toEqual(expect.arrayContaining(["quote.sent", "payment.paid"]));
  });

  it("keeps payments read-only and undeletable for clients", async () => {
    const p = await asKeystone(w, "POST", `/keystone/w/${ws}/payments`, { amount: 100, currency: "AED", status: "pending" });
    expect((await asUser(w, "POST", `/api/w/${ws}/payments`, { amount: 1, currency: "AED" })).status).toBe(403);
    expect((await asUser(w, "PATCH", `/api/w/${ws}/payments/${p.body.item.id}`, { status: "paid" })).status).toBe(403);
    expect((await asAdmin(w, "DELETE", `/admin/workspaces/${ws}/payments/${p.body.item.id}`)).status).toBe(403);
    expect((await asUser(w, "GET", `/api/w/${ws}/payments`)).body.items).toHaveLength(1);
  });
});

describe("Sprint 5 · content calendar", () => {
  it("content waiting on an approval follows the decision", async () => {
    const a = (await asKeystone(w, "POST", `/keystone/w/${ws}/approvals`, { kind: "Instagram post", title: "Bali carousel", callback_path: "travelco/post-decision" })).body.approval;
    const c = await asKeystone(w, "POST", `/keystone/w/${ws}/content`, {
      channel: "instagram", title: "Bali carousel", caption: "6N/7N from AED 3,299", media_urls: ["https://cdn.example/1.jpg"], scheduled_for: "2026-12-20T14:00:00Z", status: "pending_approval", approval_id: a.id,
    });
    expect(c.status).toBe(201);
    await asUser(w, "POST", `/api/w/${ws}/approvals/${a.id}/decide`, { decision: "approved" });
    expect(w.db.tables.get("content_items")![0].status).toBe("approved");
    expect((await asKeystone(w, "POST", `/keystone/w/${ws}/content`, { channel: "tiktok", title: "x" })).status).toBe(400);
    expect((await asKeystone(w, "POST", `/keystone/w/${ws}/content`, { channel: "instagram", title: "x", media_urls: ["javascript:x"] })).status).toBe(400);
  });
});

describe("Sprint 5 · ad metrics and reports", () => {
  it("replaces a day's metrics when sent again and reports cost per lead", async () => {
    const day = new Date().toISOString().slice(0, 10);
    await asKeystone(w, "POST", `/keystone/w/${ws}/metrics`, [{ day, source: "meta_ads", spend: 400, currency: "AED", clicks: 300, leads: 8 }]);
    await asKeystone(w, "POST", `/keystone/w/${ws}/metrics`, [{ day, source: "meta_ads", spend: 500, currency: "AED", clicks: 320, leads: 10 }]);
    expect(w.db.tables.get("metrics_daily")!).toHaveLength(1);
    expect((await asUser(w, "POST", `/api/w/${ws}/metrics`, [])).status).toBe(403);

    await asKeystone(w, "POST", `/keystone/w/${ws}/leads`, { full_name: "A", phone: "0501110001", source: "meta_lead" });
    await asKeystone(w, "POST", `/keystone/w/${ws}/leads`, { full_name: "B", phone: "0501110002", source: "meta_lead" });
    const c = (await asKeystone(w, "POST", `/keystone/w/${ws}/leads`, { full_name: "C", phone: "0501110003", source: "website" })).body.contact;
    await asKeystone(w, "POST", `/keystone/w/${ws}/activities`, { contact_id: c.id, kind: "call.completed", summary: "AI call", payload: { outcome: "interested" } });

    const r = await asUser(w, "GET", `/api/w/${ws}/reports?days=7`);
    expect(r.status).toBe(200);
    expect(r.body.leads.total).toBe(3);
    expect(r.body.leads.by_source).toEqual({ meta_lead: 2, website: 1 });
    expect(r.body.leads.by_day).toHaveLength(8);
    expect(r.body.ads[0]).toMatchObject({ source: "meta_ads", spend: 500, leads: 10, cost_per_lead: 50 });
    expect(r.body.calls).toEqual({ total: 1, outcomes: { interested: 1 } });
    expect(r.body.funnels.find((f: any) => f.key === "lead")).toMatchObject({ entered: 3, active: 3 });
  });
});
