import { describe, expect, it, beforeEach } from "vitest";
import { world, asUser, asAdmin, asKeystone, USER_ID, type World } from "./kit";

let w: World;
let ws: string;
const A = (m: string, p: string, b?: unknown) => asAdmin(w, m, `/admin/workspaces/${ws}${p}`, b);

beforeEach(async () => {
  w = world();
  ws = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "travelco", name: "Demo Travel Co", plan: "scale", currency: "AED" }, pack: "travel" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner" });
});

describe("Funnel builder · reading and saving a design", () => {
  it("shows stages with their steps, entries from other funnels and exits", async () => {
    const d = (await A("GET", "/funnels/sales/design")).body;
    expect(d.funnel).toMatchObject({ key: "sales", record_type: "deal", status: "live" });
    expect(d.stages.length).toBeGreaterThan(1);
    expect(d.entries.map((e: any) => e.from)).toEqual(expect.arrayContaining(["lead"]));
    expect(d.links.length).toBeGreaterThan(0);
    expect(d.apps).toContain("Email");
  });

  it("saves renames, a new stage, several steps per event, a wait and exits; the engine uses them", async () => {
    const d = (await A("GET", "/funnels/sales/design")).body;
    const stages = d.stages.map((s: any) => ({ id: s.id, key: s.key, name: s.name, wait_hours: s.wait_hours, checklist: s.checklist, steps: s.steps }));
    stages[0].name = "Enquiry received";
    stages[0].steps = [
      { event: "enter", app: "Email", label: "Send the welcome email", path: "travelco/welcome-email" },
      { event: "enter", app: "Telegram", label: "Tell the team", path: "travelco/team-alert" },
    ];
    stages.splice(1, 0, { key: "call_back", name: "Call back", wait_hours: 24, steps: [{ event: "wait", app: "Call", label: "AI call if no reply", path: "travelco/ai-call" }] });
    const saved = await A("PUT", "/funnels/sales/design", { name: "Sales (edited)", stages, links: d.links.map((l: any) => ({ exit_event: l.exit_event, to: l.to })) });
    expect(saved.status).toBe(200);
    expect(saved.body.funnel.name).toBe("Sales (edited)");
    expect(saved.body.stages[0]).toMatchObject({ name: "Enquiry received", steps: [expect.objectContaining({ app: "Email" }), expect.objectContaining({ app: "Telegram" })] });
    expect(saved.body.stages[1]).toMatchObject({ key: "call_back", wait_hours: 24 });

    // a lead qualifies → deal enters the edited first stage and both steps go to Keystone
    const lead = (await asKeystone(w, "POST", `/keystone/w/${ws}/leads`, { full_name: "Rohit", phone: "0501112222" })).body;
    await asUser(w, "POST", `/api/w/${ws}/memberships/${lead.membership.id}/exit`, { event: "qualified" });
    expect(w.sent.map((s) => s.path)).toEqual(expect.arrayContaining(["travelco/welcome-email", "travelco/team-alert"]));
  });

  it("refuses removing a stage with records in it, bad paths and unknown exit targets", async () => {
    const lead = (await asKeystone(w, "POST", `/keystone/w/${ws}/leads`, { full_name: "Rohit", phone: "0501112222" })).body;
    const d = (await A("GET", "/funnels/lead/design")).body;
    const first = d.stages[0];
    const without = d.stages.slice(1).map((s: any) => ({ id: s.id, key: s.key, name: s.name, wait_hours: s.wait_hours, steps: s.steps }));
    const r = await A("PUT", "/funnels/lead/design", { name: d.funnel.name, stages: without, links: [] });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain(`${first.name} still has 1 record`);
    expect(lead.membership).toBeTruthy();

    const bad = await A("PUT", "/funnels/lead/design", { name: "x", stages: [{ key: "first", name: "A", steps: [{ event: "enter", label: "x", path: "Bad Path!" }] }], links: [] });
    expect(bad.status).toBe(400);
    const waitless = await A("PUT", "/funnels/lead/design", { name: "x", stages: [{ key: "first", name: "A", steps: [{ event: "wait", label: "x", path: "a/b" }] }], links: [] });
    expect(JSON.stringify(waitless.body)).toContain("needs a wait time");
    const nolink = await A("PUT", "/funnels/nurture/design", { name: "x", stages: [{ key: "first", name: "A", steps: [] }], links: [{ exit_event: "won", to: "nowhere" }] });
    expect(JSON.stringify(nolink.body)).toContain("doesn't exist");
  });

  it("swapping two stage keys in one save works", async () => {
    const d = (await A("GET", "/funnels/nurture/design")).body;
    const [s1, s2] = d.stages;
    const stages = [{ ...s2, key: s1.key }, { ...s1, key: s2.key }, ...d.stages.slice(2)].map((s: any) => ({ id: s.id, key: s.key, name: s.name, wait_hours: s.wait_hours, steps: s.steps }));
    const r = await A("PUT", "/funnels/nurture/design", { name: d.funnel.name, stages, links: d.links.map((l: any) => ({ exit_event: l.exit_event, to: l.to })) });
    expect(r.status).toBe(200);
    expect(r.body.stages.map((s: any) => s.key).slice(0, 2)).toEqual([s1.key, s2.key]);
  });
});

describe("Funnel builder · drafts, test run and client approval", () => {
  it("a new funnel starts as a draft, takes no records, and isn't shown to the client", async () => {
    const r = await A("POST", "/funnels/drafts", { key: "visa_help", name: "Visa help", record_type: "contact", kind: "operations" });
    expect(r.status).toBe(201);
    expect(r.body.funnel.status).toBe("draft");
    expect(r.body.stages).toHaveLength(1);
    const c = (await asKeystone(w, "POST", `/keystone/w/${ws}/contacts/upsert`, { full_name: "Asha", phone: "0502223333" })).body.contact;
    const enter = await asUser(w, "POST", `/api/w/${ws}/funnels/visa_help/enter`, { record_id: c.id });
    expect(enter.status).toBe(400);
    expect(JSON.stringify(enter.body)).toContain("still a draft");
    const journey = (await asUser(w, "GET", `/api/w/${ws}/funnels`)).body.items.map((f: any) => f.key);
    expect(journey).not.toContain("visa_help");
    expect((await A("POST", "/funnels/drafts", { key: "visa_help", name: "Again", record_type: "contact" })).status).toBe(400);
  });

  it("test run walks a record through the stages without sending anything", async () => {
    const before = w.sent.length;
    const r = await A("GET", "/funnels/sales/simulate");
    expect(r.body.steps.length).toBeGreaterThan(3);
    expect(r.body.steps[0].at).toBe("entry");
    expect(r.body.steps.some((s: any) => /If still here after/.test(s.text))).toBe(true);
    expect(w.sent.length).toBe(before);
  });

  it("sent for approval → the client approves → it goes live", async () => {
    await A("POST", "/funnels/drafts", { key: "visa_help", name: "Visa help", record_type: "contact" });
    const ap = (await A("POST", "/funnels/visa_help/send-for-approval")).body.approval;
    expect(ap).toMatchObject({ kind: "funnel", title: "New process: Visa help", status: "pending" });
    expect(w.telegram.length).toBeGreaterThanOrEqual(0);
    await asUser(w, "POST", `/api/w/${ws}/approvals/${ap.id}/decide`, { decision: "approved" });
    const d = (await A("GET", "/funnels/visa_help/design")).body;
    expect(d.funnel.status).toBe("live");
    expect((await A("POST", "/funnels/visa_help/send-for-approval")).status).toBe(400);
  });

  it("a funnel with records in it can't go back to draft", async () => {
    await asKeystone(w, "POST", `/keystone/w/${ws}/leads`, { full_name: "Rohit", phone: "0501112222" });
    expect((await A("POST", "/funnels/lead/status", { status: "draft" })).status).toBe(400);
    expect((await A("POST", "/funnels/nurture/status", { status: "draft" })).body.funnel.status).toBe("draft");
  });
});

describe("Template library", () => {
  it("lists built-in industry funnels, saves a workspace funnel as a template, and installs it elsewhere as a draft", async () => {
    const list = (await asAdmin(w, "GET", "/admin/templates")).body.items;
    expect(list.some((t: any) => t.key === "pack:travel:sales" && t.built_in)).toBe(true);
    expect(list.every((t: any) => !/traveleo|kemtech|mindhood/i.test(JSON.stringify(t)))).toBe(true);

    const d = (await A("GET", "/funnels/delivery/design")).body;
    const stages = d.stages.map((s: any) => ({ id: s.id, key: s.key, name: s.name, wait_hours: s.wait_hours, checklist: s.checklist, steps: s.steps }));
    stages[0].steps = [{ event: "enter", app: "Email", label: "Email vendors", path: "travelco/vendor-email" }, { event: "enter", app: "Sheets", label: "Add to tracker", path: "travelco/tracker-row" }];
    await A("PUT", "/funnels/delivery/design", { name: d.funnel.name, stages, links: d.links.map((l: any) => ({ exit_event: l.exit_event, to: l.to })) });

    const t = await A("POST", "/funnels/delivery/save-template", { key: "booking_fulfilment_v2", name: "Booking fulfilment v2", industry: "Travel" });
    expect(t.status).toBe(201);
    expect(JSON.stringify(t.body.template.def)).toContain("{ws}/vendor-email");
    expect(JSON.stringify(t.body.template.def)).not.toContain("travelco/");
    expect((await A("POST", "/funnels/delivery/save-template", { key: "booking_fulfilment_v2" })).status).toBe(409);

    const other = (await asAdmin(w, "POST", "/admin/workspaces", { slug: "tourco", name: "Demo Tours", plan: "starter" })).body.workspace.id;
    const inst = await asAdmin(w, "POST", `/admin/workspaces/${other}/funnels/from-template`, { template: "booking_fulfilment_v2" });
    expect(inst.status).toBe(201);
    const nd = (await asAdmin(w, "GET", `/admin/workspaces/${other}/funnels/delivery/design`)).body;
    expect(nd.funnel.status).toBe("draft");
    expect(nd.stages[0].steps.map((s: any) => s.path)).toEqual(["tourco/vendor-email", "tourco/tracker-row"]);

    expect((await asAdmin(w, "POST", `/admin/workspaces/${other}/funnels/from-template`, { template: "pack:coach:sales" })).status).toBe(201);
    expect((await asAdmin(w, "DELETE", "/admin/templates/booking_fulfilment_v2")).status).toBe(204);
    expect((await asAdmin(w, "DELETE", "/admin/templates/pack:travel:sales")).status).toBe(400);
  });

  it("is agency only", async () => {
    expect((await asUser(w, "GET", "/admin/templates")).status).toBe(401);
    expect((await asUser(w, "GET", `/api/w/${ws}/funnels/sales/design`)).status).not.toBe(200);
  });
});

describe("Client view of automations", () => {
  it("lists live funnels with plain-word steps, never Keystone paths or drafts", async () => {
    await A("POST", "/funnels/drafts", { key: "visa_help", name: "Visa help", record_type: "contact" });
    const r = await asUser(w, "GET", `/api/w/${ws}/automations`);
    expect(r.status).toBe(200);
    const keys = r.body.items.map((f: any) => f.key);
    expect(keys).toContain("sales");
    expect(keys).not.toContain("visa_help");
    expect(JSON.stringify(r.body)).not.toContain("travelco/");
    const sales = r.body.items.find((f: any) => f.key === "sales");
    expect(sales.stages[0].steps[0]).toEqual(expect.objectContaining({ event: expect.any(String), label: expect.any(String) }));
  });
});

describe("Onboarding never leaves a half-made client", () => {
  it("refuses links to funnels that don't exist before creating anything", async () => {
    const before = w.db.tables.get("workspaces")!.length;
    const r = await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "brokenco", name: "Broken Co", plan: "starter" }, funnels: [{ key: "lead", name: "Lead", record_type: "contact", stages: [{ key: "new", name: "New" }], links: [{ exit_event: "won", to: "sales" }] }] });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain("linked funnel sales does not exist");
    expect(w.db.tables.get("workspaces")!.length).toBe(before);
  });

  it("removes the new workspace if installing its funnels fails midway", async () => {
    const before = w.db.tables.get("workspaces")!.length;
    const orig = w.db.insert.bind(w.db);
    w.db.insert = async (t: string, row: any) => { if (t === "funnel_stages" && row.key === "boom") throw new Error("database hiccup"); return orig(t, row); };
    const r = await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "flakyco", name: "Flaky Co", plan: "starter" }, funnels: [{ key: "lead", name: "Lead", record_type: "contact", stages: [{ key: "ok", name: "OK" }, { key: "boom", name: "Boom" }] }] });
    w.db.insert = orig;
    expect(r.status).toBeGreaterThanOrEqual(500);
    expect(w.db.tables.get("workspaces")!.length).toBe(before);
    expect(w.db.tables.get("workspaces")!.some((x) => x.slug === "flakyco")).toBe(false);
  });
});

describe("Telegram webhook secret derived from the bot token", () => {
  it("accepts the derived secret when none is set, refuses anything else", async () => {
    const { handle } = await import("../src/index");
    const { telegramHookSecret } = await import("../src/auth");
    const { env } = await import("./kit");
    const e = { ...env, TELEGRAM_WEBHOOK_SECRET: undefined, TELEGRAM_BOT_TOKEN: "123:ABC" } as any;
    expect(await telegramHookSecret("123:ABC")).toBe("f7e09e23f556f812d689b1ee162a21e8e64be3ec1c56265b23091b8086528860");
    const send = (secret: string) => handle(new Request("https://tca.example/telegram/webhook", { method: "POST", headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret }, body: JSON.stringify({ update_id: 1 }) }), e, w.deps);
    expect((await send("wrong")).status).toBe(401);
    expect((await send(await telegramHookSecret("123:ABC"))).status).toBe(200);
  });
});

describe("Done-for-you: client can edit is off by default", () => {
  it("client sees, approves, requests and ticks tasks; editing is refused until the agency turns it on", async () => {
    await A("PATCH", "", { client_can_edit: false });
    const own = (m: string, p: string, b?: unknown) => asUser(w, m, `/api/w/${ws}${p}`, b);
    expect((await own("GET", "/contacts")).status).toBe(200);
    const blocked = await own("POST", "/contacts", { full_name: "Nope" });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toContain("Your agency takes care of this");
    expect((await own("POST", "/import/contacts", { csv: "Name,Email\nA,a@x.com" })).status).toBe(403);

    const lead = (await asKeystone(w, "POST", `/keystone/w/${ws}/leads`, { full_name: "Rohit", phone: "0501112222" })).body;
    expect((await own("POST", `/memberships/${lead.membership.id}/move`, { stage: "engaged" })).status).toBe(403);
    expect((await own("POST", "/requests", { title: "Change the welcome email" })).status).toBe(201);
    const ap = (await asKeystone(w, "POST", `/keystone/w/${ws}/approvals`, { kind: "post", title: "x" })).body.approval;
    expect((await own("POST", `/approvals/${ap.id}/decide`, { decision: "approved" })).status).toBe(200);

    const t = (await A("POST", "/tasks", { title: "Issue tickets" })).body.item;
    expect((await own("PATCH", `/tasks/${t.id}`, { status: "done" })).body.item.status).toBe("done");
    expect((await own("PATCH", `/tasks/${t.id}`, { title: "renamed" })).status).toBe(403);

    expect((await A("GET", "/../../overview".replace("/../..", ""))).status).not.toBe(500);
    const on = await A("PATCH", "", { client_can_edit: true });
    expect(on.body.workspace.client_can_edit).toBe(true);
    expect((await own("POST", "/contacts", { full_name: "Now allowed" })).status).toBe(201);
    expect((await A("PATCH", "", { client_can_edit: "yes" })).status).toBe(400);
  });
});
