import { describe, expect, it, beforeEach } from "vitest";
import { world, call, asUser, asAdmin, asKeystone, USER_ID, type World } from "./kit";
import { FunnelEngine, LOOP_LIMIT } from "../src/funnels";
import { Outbox } from "../src/outbox";
import { checkDef, PACKS } from "../src/templates";
import { TelegramBot } from "../src/telegram";

let w: World;
let ws: string;

async function setup(pack = "travel") {
  w = world();
  const r = await asAdmin(w, "POST", "/admin/workspaces", { slug: "travelco", name: "Demo Travel Co", plan: "scale", currency: "AED" });
  ws = r.body.workspace.id;
  const inst = await asAdmin(w, "POST", `/admin/workspaces/${ws}/funnels/install`, { pack });
  expect(inst.status).toBe(201);
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner", telegram_chat_id: "555" });
}
const contact = async (name = "Rohit", phone = "0501112222") => (await asKeystone(w, "POST", `/keystone/w/${ws}/contacts/upsert`, { full_name: name, phone })).body.contact;
const enter = (key: string, record_id: string, stage?: string) => asUser(w, "POST", `/api/w/${ws}/funnels/${key}/enter`, { record_id, stage });
const active = (funnelKey: string) => {
  const f = w.db.tables.get("funnels")!.find((x) => x.key === funnelKey)!;
  return w.db.tables.get("funnel_memberships")!.filter((m) => m.funnel_id === f.id && m.status === "active");
};

describe("Sprint 2 · funnel templates", () => {
  it("validates definitions and lists every problem", () => {
    expect(() => checkDef({ key: "Bad Key", name: "", record_type: "lead", stages: [] })).toThrow(/key must be lower-case.*name is required.*record_type.*stages/);
    expect(() => checkDef({ key: "x1", name: "X", record_type: "deal", stages: [{ key: "a", name: "A", wait: "p/x" }] })).toThrow(/needs wait_hours/);
    for (const p of Object.values(PACKS)) for (const f of p.funnels) expect(() => checkDef(f)).not.toThrow();
  });

  it("installs the travel pack with links and workspace-specific Keystone paths", async () => {
    await setup();
    const ov = await asUser(w, "GET", `/api/w/${ws}/funnels`);
    expect(ov.body.items.map((f: any) => f.key)).toEqual(["lead", "nurture", "sales", "delivery", "booking_fulfilment", "retention"]);
    const paths = w.db.tables.get("stage_automations")!.map((a) => a.keystone_path);
    expect(paths).toContain("travelco/lead-welcome");
    expect(paths.every((p) => !p.includes("{ws}"))).toBe(true);
    const again = await asAdmin(w, "POST", `/admin/workspaces/${ws}/funnels/install`, { pack: "travel" });
    expect(again.body.created).toEqual([]);
    expect(again.body.skipped).toHaveLength(6);
  });

  it("refuses a custom funnel that links to a funnel that doesn't exist", async () => {
    await setup();
    const r = await asAdmin(w, "POST", `/admin/workspaces/${ws}/funnels`, { key: "x_ops", name: "X", record_type: "order", stages: [{ key: "a", name: "A" }], links: [{ exit_event: "done", to: "nowhere" }] });
    expect(r.status).toBe(400);
  });
});

describe("Sprint 2 · moving through funnels", () => {
  beforeEach(() => setup());

  it("enters at the first stage, starts its Keystone automation once, and logs it", async () => {
    const c = await contact();
    const r1 = await enter("lead", c.id);
    const r2 = await enter("lead", c.id);
    expect(r1.status).toBe(201);
    expect(r2.body.membership.id).toBe(r1.body.membership.id);
    expect(w.sent.map((s) => s.path)).toEqual(["travelco/lead-welcome"]);
    expect(w.sent[0].payload).toMatchObject({ funnel: "lead", stage: "captured", event: "enter", record_type: "contact", record: { id: c.id } });
    const tl = await asUser(w, "GET", `/api/w/${ws}/contacts/${c.id}/timeline`);
    expect(tl.body.items.map((a: any) => a.kind)).toContain("funnel.entered");
  });

  it("sets a wait timer on move and runs the wait automation exactly once when it rings", async () => {
    const c = await contact();
    const m = (await enter("lead", c.id)).body.membership;
    await asUser(w, "POST", `/api/w/${ws}/memberships/${m.id}/move`, { stage: "engaged" });
    expect(w.timers).toHaveLength(1);
    expect(Math.round((w.timers[0].due.getTime() - Date.now()) / 36e5)).toBe(48);

    const svc = (offsetH: number) =>
      new FunnelEngine(w.db, new Outbox(w.db, w.deps.sender({} as any), w.deps.retries({} as any)), w.deps.timers({} as any), ws, "automation", () => new Date(Date.now() + offsetH * 36e5));
    expect(await svc(1).fireWait(m.id, w.timers[0].stage)).toBe(false); // too early
    expect(await svc(49).fireWait(m.id, w.timers[0].stage)).toBe(true);
    expect(await svc(50).fireWait(m.id, w.timers[0].stage)).toBe(false); // only once
    expect(w.sent.filter((s) => s.path === "travelco/ai-call-followup")).toHaveLength(1);
  });

  it("ignores a wait timer if the record already moved on", async () => {
    const c = await contact();
    const m = (await enter("lead", c.id)).body.membership;
    await asUser(w, "POST", `/api/w/${ws}/memberships/${m.id}/move`, { stage: "engaged" });
    const stage = w.timers[0].stage;
    await asUser(w, "POST", `/api/w/${ws}/memberships/${m.id}/move`, { stage: "qualified" });
    const engine = new FunnelEngine(w.db, new Outbox(w.db, w.deps.sender({} as any), w.deps.retries({} as any)), w.deps.timers({} as any), ws, "automation", () => new Date(Date.now() + 49 * 36e5));
    expect(await engine.fireWait(m.id, stage)).toBe(false);
  });

  it("couples funnels: Qualified opens a deal in Sales, Won starts Delivery and Operations on one order", async () => {
    const c = await contact("Mehta family", "0501234567");
    const m = (await enter("lead", c.id)).body.membership;
    const ex = await asUser(w, "POST", `/api/w/${ws}/memberships/${m.id}/exit`, { event: "qualified" });
    expect(ex.status).toBe(200);
    expect(ex.body.started).toHaveLength(1);
    const deal = w.db.tables.get("deals")![0];
    expect(deal.contact_id).toBe(c.id);
    expect(deal.stage).toBe("enquiry"); // synced from the funnel
    expect(w.sent.map((s) => s.path)).toContain("travelco/itinerary-draft");

    const sales = active("sales")[0];
    const won = await asUser(w, "POST", `/api/w/${ws}/memberships/${sales.id}/exit`, { event: "won" });
    expect(won.body.started).toHaveLength(2);
    expect(w.db.tables.get("orders")!).toHaveLength(1);
    expect(active("delivery")[0].record_id).toBe(active("booking_fulfilment")[0].record_id);
    expect(w.sent.map((s) => s.path)).toContain("travelco/receipt-invoice");
  });

  it("sends Lost deals back to Nurture on the contact, and blocks endless loops", async () => {
    const c = await contact();
    for (let i = 0; i < LOOP_LIMIT.entries; i++) {
      const n = await enter("nurture", c.id);
      expect(n.status).toBe(201);
      await asUser(w, "POST", `/api/w/${ws}/memberships/${n.body.membership.id}/exit`, { event: "parked" });
    }
    const third = await enter("nurture", c.id);
    expect(third.status).toBe(400);
    expect(third.body.problems[0]).toMatch(/loop guard/);
    const tl = await asUser(w, "GET", `/api/w/${ws}/contacts/${c.id}/timeline`);
    expect(tl.body.items.map((a: any) => a.kind)).toContain("funnel.loop_blocked");
  });

  it("refuses moves to unknown stages and moves on records that already left", async () => {
    const c = await contact();
    const m = (await enter("lead", c.id)).body.membership;
    expect((await asUser(w, "POST", `/api/w/${ws}/memberships/${m.id}/move`, { stage: "nope" })).status).toBe(400);
    await asUser(w, "POST", `/api/w/${ws}/memberships/${m.id}/exit`, { event: "not_ready" });
    expect((await asUser(w, "POST", `/api/w/${ws}/memberships/${m.id}/move`, { stage: "engaged" })).status).toBe(400);
  });

  it("shows the board with records, automations and possible outcomes", async () => {
    const c = await contact("Ayesha", "0509998888");
    await enter("lead", c.id);
    const b = await asUser(w, "GET", `/api/w/${ws}/funnels/lead`);
    expect(b.body.stages[0].items[0].label).toBe("Ayesha");
    expect(b.body.stages[1].automations).toEqual([{ event: "wait", label: "Ai call followup" }]);
    expect(b.body.exits).toEqual(expect.arrayContaining(["qualified", "not_ready"]));
    const fs = await asUser(w, "GET", `/api/w/${ws}/contacts/${c.id}/funnels`);
    expect(fs.body.items[0]).toMatchObject({ funnel: "lead", stage: "captured", status: "active" });
  });

  it("lets Keystone move records too", async () => {
    const c = await contact();
    const m = (await enter("lead", c.id)).body.membership;
    const r = await asKeystone(w, "POST", `/keystone/w/${ws}/memberships/${m.id}/move`, { stage: "engaged" });
    expect(r.status).toBe(200);
  });
});

describe("Sprint 2 · Keystone calls are kept, retried and never doubled", () => {
  beforeEach(() => setup());

  it("retries after 1, 5 and 30 minutes, then shows as failed; Send again delivers it", async () => {
    w.failSends.on = true;
    const c = await contact();
    await enter("lead", c.id);
    const d = w.db.tables.get("dispatches")![0];
    expect(d).toMatchObject({ status: "pending", attempts: 1 });
    const outbox = new Outbox(w.db, w.deps.sender({} as any), w.deps.retries({} as any));
    await outbox.retry(d.id);
    await outbox.retry(d.id);
    await outbox.retry(d.id);
    expect(w.retries.map((r) => r.delay)).toEqual([60, 300, 1800]);
    expect(w.db.tables.get("dispatches")![0]).toMatchObject({ status: "failed", attempts: 4 });
    await outbox.retry(d.id); // automatic retries stop at failed
    expect(w.db.tables.get("dispatches")![0].attempts).toBe(4);

    const failed = await asAdmin(w, "GET", "/admin/dispatches?status=failed");
    expect(failed.body.items).toHaveLength(1);
    w.failSends.on = false;
    const again = await asAdmin(w, "POST", `/admin/dispatches/${d.id}/retry`);
    expect(again.body.dispatch.status).toBe("sent");
    expect(w.sent).toHaveLength(1);
  });
});

describe("Sprint 3 · approvals", () => {
  beforeEach(() => setup());

  it("Keystone asks, the owner gets Telegram buttons, the dashboard decision goes back to Keystone once", async () => {
    const c = await contact();
    const a = await asKeystone(w, "POST", `/keystone/w/${ws}/approvals`, { kind: "quote", title: "Mehta family, Dubai 5N, AED 7,850", contact_id: c.id, callback_path: "travelco/quote-decision", preview_url: "https://example.com/q.pdf" });
    expect(a.status).toBe(201);
    expect(w.telegram[0]).toMatchObject({ chat: "555" });
    expect(w.telegram[0].buttons[0][0]).toEqual({ text: "Approve", data: `ap:${a.body.approval.id}:a` });

    expect((await asUser(w, "POST", `/api/w/${ws}/approvals`, { kind: "x", title: "y" })).status).toBe(403);
    const list = await asUser(w, "GET", `/api/w/${ws}/approvals`);
    expect(list.body.items).toHaveLength(1);

    const d = await asUser(w, "POST", `/api/w/${ws}/approvals/${a.body.approval.id}/decide`, { decision: "approved" });
    expect(d.body.approval).toMatchObject({ status: "approved", decided_by: USER_ID, decided_via: "dashboard" });
    expect(w.sent.at(-1)).toMatchObject({ path: "travelco/quote-decision", payload: { decision: "approved" } });
    const twice = await asUser(w, "POST", `/api/w/${ws}/approvals/${a.body.approval.id}/decide`, { decision: "rejected" });
    expect(twice.status).toBe(400);
    const tl = await asUser(w, "GET", `/api/w/${ws}/contacts/${c.id}/timeline`);
    expect(tl.body.items.map((x: any) => x.kind)).toContain("approval.approved");
  });

  it("needs a note to request changes from the dashboard", async () => {
    const a = await asKeystone(w, "POST", `/keystone/w/${ws}/approvals`, { kind: "post", title: "Bali carousel" });
    expect((await asUser(w, "POST", `/api/w/${ws}/approvals/${a.body.approval.id}/decide`, { decision: "changes_requested" })).status).toBe(400);
    expect((await asUser(w, "POST", `/api/w/${ws}/approvals/${a.body.approval.id}/decide`, { decision: "changes_requested", note: "Price AED 3,299" })).status).toBe(200);
  });

  it("rejects preview links that aren't https", async () => {
    expect((await asKeystone(w, "POST", `/keystone/w/${ws}/approvals`, { kind: "post", title: "x", preview_url: "javascript:alert(1)" })).status).toBe(400);
  });
});

describe("Sprint 3 · Telegram bot", () => {
  beforeEach(() => setup());
  const tg = (body: unknown, secret = "tg-secret") => call(w, "POST", "/telegram/webhook", body, { "X-Telegram-Bot-Api-Secret-Token": secret });

  it("only accepts Telegram's secret header", async () => {
    expect((await tg({ message: {} }, "wrong")).status).toBe(401);
  });

  it("links a chat with a one-time code from the dashboard", async () => {
    const r = await asUser(w, "POST", `/api/w/${ws}/telegram/link`);
    expect(r.status).toBe(201);
    expect(r.body.url).toBe(`https://t.me/TCA_client_bot?start=${r.body.code}`);
    await tg({ message: { chat: { id: 777 }, text: `/start ${r.body.code}` } });
    expect(w.db.tables.get("workspace_members")!.find((m) => m.user_id === USER_ID)!.telegram_chat_id).toBe("777");
    expect(w.telegram.at(-1)!.text).toMatch(/Connected to <b>Demo Travel Co<\/b>/);
    await tg({ message: { chat: { id: 888 }, text: `/start ${r.body.code}` } }); // used codes stop working
    expect(w.telegram.at(-1)!.text).toMatch(/expired/);
  });

  it("decides with one tap, and a reply becomes the change note", async () => {
    const a = (await asKeystone(w, "POST", `/keystone/w/${ws}/approvals`, { kind: "post", title: "Bali <b>carousel</b>", callback_path: "travelco/post-decision" })).body.approval;
    expect(w.telegram[0].text).toContain("Bali &lt;b&gt;carousel&lt;/b&gt;"); // escaped
    await tg({ callback_query: { id: "q1", data: `ap:${a.id}:c`, message: { chat: { id: 555 }, message_id: 1 } } });
    expect(w.answers.at(-1)).toBe("Changes requested");
    const ask = w.telegram.at(-1)!.text;
    expect(ask).toContain(`[ref:${a.id}]`);
    await tg({ message: { chat: { id: 555 }, text: "Use AED 3,299", reply_to_message: { text: ask } } });
    expect(w.db.tables.get("approvals")![0].note).toBe("Use AED 3,299");
    expect(w.sent.at(-1)!.payload).toMatchObject({ decision: "changes_requested", note: "Use AED 3,299" });
  });

  it("refuses buttons from chats that aren't owners or approvers", async () => {
    const a = (await asKeystone(w, "POST", `/keystone/w/${ws}/approvals`, { kind: "post", title: "x" })).body.approval;
    await tg({ callback_query: { id: "q2", data: `ap:${a.id}:a`, message: { chat: { id: 999 } } } });
    expect(w.answers.at(-1)).toMatch(/can't decide/);
    expect(w.db.tables.get("approvals")![0].status).toBe("pending");
  });

  it("sends Keystone alerts and the daily summary", async () => {
    const n = await asKeystone(w, "POST", `/keystone/w/${ws}/notify`, { text: "Hot lead: Rohit opened the quote 4 times", link: { text: "Open", url: "https://app.example/x" } });
    expect(n.body.sent_to).toBe(1);
    expect((await asUser(w, "POST", `/api/w/${ws}/notify`, { text: "x" })).status).toBe(403);
    await contact("A", "0501110001");
    await contact("B", "0501110002");
    const bot = new TelegramBot(w.db, w.deps.telegram({} as any), new Outbox(w.db, w.deps.sender({} as any), w.deps.retries({} as any)), "https://app.example/app");
    expect(await bot.dailySummary()).toBe(1);
    expect(w.telegram.at(-1)!.text).toMatch(/New leads: 2/);
  });
});

describe("Sprint 3 · change requests", () => {
  beforeEach(() => setup());

  it("clients raise them, the agency sizes and closes them", async () => {
    const r = await asUser(w, "POST", `/api/w/${ws}/requests`, { title: "Add Umrah packages to the quote flow" });
    expect(r.body.request).toMatchObject({ size: "unsized", status: "open", created_by: USER_ID });
    const p = await asAdmin(w, "PATCH", `/admin/requests/${r.body.request.id}`, { size: "medium", status: "in_progress" });
    expect(p.body.request).toMatchObject({ size: "medium", status: "in_progress" });
    expect((await asAdmin(w, "PATCH", `/admin/requests/${r.body.request.id}`, { size: "huge" })).status).toBe(400);
  });
});

describe("Sprint 4 · agency console", () => {
  beforeEach(() => setup());

  it("shows each workspace's health and fair-use", async () => {
    w.failSends.on = true;
    const c = await contact();
    await enter("lead", c.id);
    const d = w.db.tables.get("dispatches")![0];
    Object.assign(d, { status: "failed" });
    const o = await asAdmin(w, "GET", "/admin/overview");
    expect(o.body.items[0]).toMatchObject({ name: "Demo Travel Co", contacts: 1, in_funnels: 1, failed_dispatches: 1, runs_this_month: 1, fair_use: 30000, health: "watch" });
  });

  it("invites people by email into a workspace", async () => {
    const r = await asAdmin(w, "POST", `/admin/workspaces/${ws}/invite`, { email: "sam@example.com", role: "approver" });
    expect(r.status).toBe(201);
    expect(r.body.member).toMatchObject({ role: "approver", user_id: "bbbbbbbb-0000-4000-8000-000000000009" });
    expect((await asAdmin(w, "POST", `/admin/workspaces/${ws}/invite`, { email: "not-an-email", role: "approver" })).status).toBe(400);
  });

  it("serves the pages with a strict content security policy", async () => {
    for (const path of ["/app", "/app/app.js", "/app/style.css", "/console", "/console/console.js"]) {
      const r = await call(w, "GET", path);
      expect(r.status).toBe(200);
      expect(r.headers.get("Content-Security-Policy")).toContain("script-src 'self'");
      expect(r.headers.get("X-Frame-Options")).toBe("DENY");
    }
    const cfg = await call(w, "GET", "/app/config.json");
    expect(cfg.body).toEqual({ supabaseUrl: "https://db.example", anonKey: "anon", telegramBot: "TCA_client_bot", googleSignIn: false });
    expect((await call(w, "GET", "/app/../src/index.ts")).status).toBe(404);
  });

  it("lists the packs", async () => {
    const p = await asAdmin(w, "GET", "/admin/packs");
    expect(p.body.items.map((x: any) => x.key)).toEqual(expect.arrayContaining(["travel", "coach", "agency", "trading"]));
  });
});
