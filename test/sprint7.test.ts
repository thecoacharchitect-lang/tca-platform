import { describe, expect, it, beforeEach } from "vitest";
import { parseCsv, rowsToContacts, IMPORT_BATCH } from "../src/importer";
import { PACKS } from "../src/templates";
import { world, asUser, asAdmin, asKeystone, USER_ID, type World } from "./kit";

let w: World;
let ws: string;
const VIEWER = "dddddddd-0000-4000-8000-000000000004";

beforeEach(async () => {
  w = world();
  ws = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "mindhood", name: "Đe Pankaj Mindhood", plan: "internal", currency: "INR" }, pack: "coach" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner" });
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: VIEWER, role: "viewer" });
});

describe("Sprint 7 · CSV reading", () => {
  it("handles quotes, commas, line breaks inside quotes, Windows line ends and a BOM", () => {
    const rows = parseCsv('﻿Name,Notes\r\n"Kulkarni, Rohit","said ""hi""\nthen left"\r\n\r\nAsha,ok');
    expect(rows).toEqual([["Name", "Notes"], ["Kulkarni, Rohit", 'said "hi"\nthen left'], ["Asha", "ok"]]);
  });

  it("maps common headers and keeps unknown columns as extra details", () => {
    const c = rowsToContacts(parseCsv("Participant Name,Mobile Number,E-mail,Tags,City,Batch\nRohit,9876543210,R@X.com,vip; nov,Pune,B7"));
    expect(c[0]).toEqual({ full_name: "Rohit", phone: "9876543210", email: "R@X.com", tags: ["vip", "nov"], custom: { city: "Pune", batch: "B7" } });
  });
});

describe("Sprint 7 · contact import", () => {
  const csv = "Name,Email,Phone\nRohit Kulkarni,rohit@example.com,9876543210\nAsha Patil,,9822000000\n,,\nNo Contact,,\n,meera@example.com,";

  it("adds new people, matches known ones, skips blank lines and reports bad rows by row number", async () => {
    await asKeystone(w, "POST", `/keystone/w/${ws}/contacts/upsert`, { full_name: "Rohit K", phone: "+919876543210", tags: ["paid"] });
    const r = await asUser(w, "POST", `/api/w/${ws}/import/contacts`, { csv, tag: "workshop-nov" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ created: 2, merged: 1, total: 4, next_offset: null });
    expect(r.body.failed).toEqual([{ row: 4, problem: expect.stringContaining("email or phone") }]);
    const rohit = w.db.tables.get("contacts")!.find((c) => c.phone === "+919876543210")!;
    expect(rohit).toMatchObject({ full_name: "Rohit K", email: "rohit@example.com" });
    expect(rohit.tags).toEqual(expect.arrayContaining(["paid", "workshop-nov"]));
    expect(w.db.tables.get("contacts")!.find((c) => c.email === "meera@example.com")!.full_name).toBe("meera");
    expect(w.db.tables.get("audit_log")!.some((e) => e.action === "import")).toBe(true);
  });

  it("can put everyone into a funnel, once", async () => {
    const r = await asUser(w, "POST", `/api/w/${ws}/import/contacts`, { csv, funnel: "nurture" });
    expect(r.body.entered).toBe(3);
    await asUser(w, "POST", `/api/w/${ws}/import/contacts`, { csv, funnel: "nurture" });
    expect(w.db.tables.get("funnel_memberships")!.filter((m) => m.status === "active")).toHaveLength(3);
  });

  it("works in batches with row numbers that carry on", async () => {
    const lines = ["Name,Phone", ...Array.from({ length: IMPORT_BATCH + 5 }, (_, i) => `P${i},98${String(i).padStart(8, "0")}`)];
    lines[IMPORT_BATCH + 3] = "Broken,12";
    const first = await asUser(w, "POST", `/api/w/${ws}/import/contacts`, { csv: lines.join("\n") });
    expect(first.body).toMatchObject({ created: IMPORT_BATCH, next_offset: IMPORT_BATCH, total: IMPORT_BATCH + 5 });
    const second = await asUser(w, "POST", `/api/w/${ws}/import/contacts`, { csv: lines.join("\n"), offset: first.body.next_offset });
    expect(second.body).toMatchObject({ created: 4, next_offset: null });
    expect(second.body.failed[0].row).toBe(IMPORT_BATCH + 4);
  });

  it("is for owners and the agency only", async () => {
    expect((await asUser(w, "POST", `/api/w/${ws}/import/contacts`, { csv }, VIEWER)).status).toBe(403);
    expect((await asKeystone(w, "POST", `/keystone/w/${ws}/import/contacts`, { csv })).status).toBe(403);
    expect((await asAdmin(w, "POST", `/admin/workspaces/${ws}/import/contacts`, { csv })).body.created).toBe(3);
    expect((await asUser(w, "POST", `/api/w/${ws}/import/contacts`, { csv: "Name\n" })).status).toBe(400);
  });
});

describe("Sprint 7 · Mindhood and client zero", () => {
  it("coach pack: a workshop no-show goes to nurture", async () => {
    const lead = (await asKeystone(w, "POST", `/keystone/w/${ws}/leads`, { full_name: "Rohit", phone: "9876543210", source: "meta_ads" })).body;
    expect(lead.membership).toBeTruthy();
    await asUser(w, "POST", `/api/w/${ws}/memberships/${lead.membership.id}/exit`, { event: "no_show" });
    const fs = (await asUser(w, "GET", `/api/w/${ws}/contacts/${lead.contact.id}/funnels`)).body.items;
    expect(fs.find((m: any) => m.status === "active").funnel_name).toBe("Lead nurture");
  });

  it("agency pack installs prospect → sales → onboarding → renewal and carries a won deal into onboarding", async () => {
    expect(PACKS.agency.funnels.map((f) => f.key)).toEqual(["lead", "nurture", "sales", "delivery", "retention"]);
    const tca = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "coach-architect", name: "The Coach Architect", plan: "internal", currency: "INR" }, pack: "agency" })).body.workspace.id;
    await asAdmin(w, "POST", `/admin/workspaces/${tca}/members`, { user_id: USER_ID, role: "owner" });
    const p = (await asKeystone(w, "POST", `/keystone/w/${tca}/leads`, { full_name: "Ashish Gandhi", email: "ashish@example.com" })).body;
    await asUser(w, "POST", `/api/w/${tca}/memberships/${p.membership.id}/exit`, { event: "qualified" });
    const deals = w.db.tables.get("deals")!.filter((d) => d.workspace_id === tca);
    expect(deals).toHaveLength(1);
    const dealM = w.db.tables.get("funnel_memberships")!.find((m) => m.record_id === deals[0].id && m.status === "active")!;
    await asUser(w, "POST", `/api/w/${tca}/memberships/${dealM.id}/exit`, { event: "won" });
    const order = w.db.tables.get("orders")!.find((o) => o.workspace_id === tca)!;
    const orderFs = (await asUser(w, "GET", `/api/w/${tca}/orders/${order.id}/funnels`)).body.items;
    expect(orderFs[0]).toMatchObject({ funnel_name: "Client onboarding", stage_name: "Kickoff" });
  });
});
