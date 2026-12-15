import { describe, expect, it, beforeEach } from "vitest";
import { checkDef } from "../src/templates";
import { companyDomain } from "../src/crm";
import { world, asUser, asAdmin, asKeystone, USER_ID, type World } from "./kit";

let w: World;
let ws: string;

beforeEach(async () => {
  w = world();
  ws = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "exportco", name: "Demo Exports", plan: "scale", currency: "INR" }, pack: "trading" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner" });
});

const prospect = (extra: Record<string, unknown> = {}) =>
  asKeystone(w, "POST", `/keystone/w/${ws}/prospects`, {
    company: { name: "Gulf Polymers LLC", website: "https://www.gulfpolymers.ae/about", country: "UAE", industry: "Plastics" },
    people: [{ full_name: "Omar Haddad", email: "omar@gulfpolymers.ae", role: "Purchase head" }, { full_name: "Lina", phone: "+971501234567" }],
    ...extra,
  });

describe("Sprint 8 · prospects", () => {
  it("adds the company and its people and puts the company into Prospecting", async () => {
    const r = await prospect();
    expect(r.status).toBe(201);
    expect(r.body.membership).toBeTruthy();
    expect(r.body.contacts.map((c: any) => c.company_id)).toEqual([r.body.company.id, r.body.company.id]);
    expect(r.body.contacts[0].custom.role).toBe("Purchase head");
    const people = await asUser(w, "GET", `/api/w/${ws}/companies/${r.body.company.id}/contacts`);
    expect(people.body.items.map((p: any) => p.full_name)).toEqual(["Omar Haddad", "Lina"]);
    const fs = await asUser(w, "GET", `/api/w/${ws}/companies/${r.body.company.id}/funnels`);
    expect(fs.body.items[0]).toMatchObject({ funnel_name: "Prospecting", stage_name: "Target" });
  });

  it("finds the same company again by website or name instead of adding it twice", async () => {
    const first = (await prospect()).body.company;
    const again = await asKeystone(w, "POST", `/keystone/w/${ws}/prospects`, { company: { name: "GULF POLYMERS", website: "gulfpolymers.ae", country: "United Arab Emirates" } });
    expect(again.status).toBe(200);
    expect(again.body.company.id).toBe(first.id);
    expect(again.body.company.country).toBe("UAE"); // known details are kept
    const byName = await asKeystone(w, "POST", `/keystone/w/${ws}/prospects`, { company: { name: " gulf polymers llc " }, funnel: "" });
    expect(byName.body.company.id).toBe(first.id);
    expect(w.db.tables.get("companies")!).toHaveLength(1);
    expect(companyDomain("HTTPS://www.Example-Exports.com/x?y")).toBe("example-exports.com");
  });

  it("is not for client users", async () => {
    expect((await asUser(w, "POST", `/api/w/${ws}/prospects`, { company: { name: "X" } })).status).toBe(403);
  });
});

describe("Sprint 8 · stage checklists", () => {
  it("creates meeting tasks once when a company reaches Meeting, linked to the company", async () => {
    const r = (await prospect()).body;
    const m = r.membership;
    await asKeystone(w, "POST", `/keystone/w/${ws}/memberships/${m.id}/move`, { stage: "meeting" });
    const tasks = (await asUser(w, "GET", `/api/w/${ws}/tasks?related_id=${r.company.id}&status=open`)).body.items;
    expect(tasks.map((t: any) => t.title).sort()).toEqual(["Prepare product list and prices for Gulf Polymers LLC", "Send the meeting agenda to Gulf Polymers LLC"]);
    expect(tasks.every((t: any) => t.related_type === "company" && t.due_at)).toBe(true);
    expect(w.db.tables.get("activities")!.some((a) => a.kind === "tasks.created" && a.company_id === r.company.id)).toBe(true);
    // a task can be ticked off
    expect((await asUser(w, "PATCH", `/api/w/${ws}/tasks/${tasks[0].id}`, { status: "done" })).body.item.status).toBe("done");
  });

  it("rejects bad checklists in custom funnels", () => {
    const base = { key: "x_funnel", name: "X", record_type: "order", stages: [{ key: "dispatch", name: "Dispatch", checklist: [] as unknown[] }] };
    base.stages[0].checklist = [{ title: "" }];
    expect(() => checkDef(base)).toThrow(/title/);
    base.stages[0].checklist = Array.from({ length: 16 }, () => ({ title: "x" }));
    expect(() => checkDef(base)).toThrow(/up to 15/);
    base.stages[0].checklist = [{ title: "Packing list", due_hours: 0 }];
    expect(() => checkDef(base)).toThrow(/due_hours/);
    base.stages[0].checklist = [{ title: "Packing list", due_hours: 24 }];
    expect(checkDef(base).key).toBe("x_funnel");
  });

  it("not now → account nurture, keeping the company", async () => {
    const r = (await prospect()).body;
    await asUser(w, "POST", `/api/w/${ws}/memberships/${r.membership.id}/exit`, { event: "not_now" });
    const fs = (await asUser(w, "GET", `/api/w/${ws}/companies/${r.company.id}/funnels`)).body.items;
    expect(fs.find((m: any) => m.status === "active")).toMatchObject({ funnel_name: "Account nurture", stage_name: "Cooling" });
  });
});
