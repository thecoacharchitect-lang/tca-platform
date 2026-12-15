import { describe, expect, it, beforeEach } from "vitest";
import { receivables } from "../src/reports";
import { world, asUser, asAdmin, asKeystone, USER_ID, type World } from "./kit";

let w: World;
let ws: string;

beforeEach(async () => {
  w = world();
  ws = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "exportco", name: "Demo Exports", plan: "scale", currency: "INR" }, pack: "trading" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner" });
});

const active = (recordId: string) => w.db.tables.get("funnel_memberships")!.find((m) => m.record_id === recordId && m.status === "active")!;
const stageKey = (m: any) => w.db.tables.get("funnel_stages")!.find((s) => s.id === m.stage_id)!.key;

/** A company that said yes, all the way to a won deal with an order. */
async function toOrder(value = 50000) {
  const p = (await asKeystone(w, "POST", `/keystone/w/${ws}/prospects`, { company: { name: "Gulf Polymers LLC", website: "gulfpolymers.ae" }, people: [{ full_name: "Omar Haddad", email: "omar@gulfpolymers.ae" }] })).body;
  await asKeystone(w, "POST", `/keystone/w/${ws}/memberships/${p.membership.id}/exit`, { event: "interested" });
  const deal = w.db.tables.get("deals")!.find((d) => d.company_id === p.company.id)!;
  await asKeystone(w, "PATCH", `/keystone/w/${ws}/deals/${deal.id}`, { value, currency: "USD" });
  await asKeystone(w, "POST", `/keystone/w/${ws}/memberships/${active(deal.id).id}/move`, { stage: "po_received" });
  await asKeystone(w, "POST", `/keystone/w/${ws}/memberships/${active(deal.id).id}/exit`, { event: "won" });
  const order = w.db.tables.get("orders")!.find((o) => o.deal_id === deal.id)!;
  return { company: p.company, person: p.contacts[0], deal, order };
}

describe("Sprint 9 · B2B sales", () => {
  it("interested company → deal with the company's first person, RFQ checklist created", async () => {
    const p = (await asKeystone(w, "POST", `/keystone/w/${ws}/prospects`, { company: { name: "Nordic Coatings AB" }, people: [{ full_name: "Erik Lund", email: "erik@nordic.se" }] })).body;
    await asUser(w, "POST", `/api/w/${ws}/memberships/${p.membership.id}/exit`, { event: "interested" });
    const deal = w.db.tables.get("deals")!.find((d) => d.company_id === p.company.id)!;
    expect(deal).toMatchObject({ contact_id: p.contacts[0].id, title: "Nordic Coatings AB · B2B sales", stage: "rfq" });
    const tasks = w.db.tables.get("tasks")!.filter((t) => t.related_id === deal.id);
    expect(tasks.map((t) => t.title)).toEqual(["Check specs, quantity and delivery terms for Nordic Coatings AB · B2B sales", "Get production / supplier cost for Nordic Coatings AB · B2B sales"]);
  });

  it("won deal → order for the same company and amount, in Order fulfilment", async () => {
    const { company, order } = await toOrder();
    expect(order).toMatchObject({ company_id: company.id, amount: 50000, currency: "USD", stage: "production" });
    expect(stageKey(active(order.id))).toBe("production");
  });

  it("lost deal → the company goes back to account nurture", async () => {
    const p = (await asKeystone(w, "POST", `/keystone/w/${ws}/prospects`, { company: { name: "Acme Chemicals" } })).body;
    await asKeystone(w, "POST", `/keystone/w/${ws}/memberships/${p.membership.id}/exit`, { event: "interested" });
    const deal = w.db.tables.get("deals")!.find((d) => d.company_id === p.company.id)!;
    await asUser(w, "POST", `/api/w/${ws}/memberships/${active(deal.id).id}/exit`, { event: "lost" });
    expect(stageKey(active(p.company.id))).toBe("cooling");
  });
});

describe("Sprint 9 · order operations", () => {
  it("dispatch creates the six export document tasks, once", async () => {
    const { order } = await toOrder();
    await asUser(w, "POST", `/api/w/${ws}/memberships/${active(order.id).id}/move`, { stage: "dispatch" });
    const docs = w.db.tables.get("tasks")!.filter((t) => t.related_id === order.id && t.related_type === "order");
    expect(docs.map((t) => t.title.split(" — ")[0])).toEqual(expect.arrayContaining(["Commercial invoice", "Packing list", "Certificate of origin", "Shipping bill", "Bill of lading / airway bill", "Insurance certificate"]));
    expect(docs.filter((t) => t.title.includes(" — "))).toHaveLength(6);
  });

  it("invoice waits 30 days for the payment reminder; a full payment moves the order to Paid", async () => {
    const { order } = await toOrder(1000);
    await asUser(w, "POST", `/api/w/${ws}/memberships/${active(order.id).id}/move`, { stage: "invoiced" });
    const m = active(order.id);
    expect(Math.round((Date.parse(m.wait_due_at) - Date.parse(m.stage_entered_at)) / 864e5)).toBe(30);

    const part = await asKeystone(w, "POST", `/keystone/w/${ws}/payments`, { amount: 400, currency: "USD", status: "paid", order_id: order.id, provider: "bank", provider_ref: "UTR1" });
    expect(part.body.moved).toBeNull();
    expect(stageKey(active(order.id))).toBe("invoiced");

    const rest = await asKeystone(w, "POST", `/keystone/w/${ws}/payments`, { amount: 600, currency: "USD", status: "paid", order_id: order.id, provider: "bank", provider_ref: "UTR2" });
    expect(rest.body.moved).toBeTruthy();
    expect(stageKey(active(order.id))).toBe("paid");
    expect(w.sent.some((s: any) => s.path === "exportco/payment-receipt")).toBe(true);

    const again = await asKeystone(w, "POST", `/keystone/w/${ws}/payments`, { amount: 600, currency: "USD", status: "paid", order_id: order.id, provider: "bank", provider_ref: "UTR2" });
    expect(again.body.duplicate).toBe(true);
  });

  it("completed order → the company enters Account care, which leads back to sales on a repeat", async () => {
    const { company, order } = await toOrder();
    await asUser(w, "POST", `/api/w/${ws}/memberships/${active(order.id).id}/exit`, { event: "complete" });
    expect(stageKey(active(company.id))).toBe("feedback");
  });
});

describe("Sprint 9 · unpaid invoices", () => {
  it("reports what is still owed and what is overdue", async () => {
    const { order } = await toOrder(1000);
    await asUser(w, "POST", `/api/w/${ws}/memberships/${active(order.id).id}/move`, { stage: "invoiced" });
    await asKeystone(w, "POST", `/keystone/w/${ws}/payments`, { amount: 250, currency: "USD", status: "paid", order_id: order.id, provider: "bank", provider_ref: "U1" });
    const r = (await asUser(w, "GET", `/api/w/${ws}/reports?days=30`)).body;
    expect(r.receivables).toMatchObject({ invoices: 1, owed: 750, overdue: 0 });
    const later = await receivables(w.db, ws, w.db.tables.get("funnel_memberships")!, w.db.tables.get("payments")!, new Date(Date.now() + 31 * 864e5));
    expect(later).toMatchObject({ overdue: 1, items: [expect.objectContaining({ overdue: true, currency: "USD" })] });
  });
});
