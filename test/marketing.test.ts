import { describe, expect, it, beforeEach, vi, afterEach } from "vitest";
import { world, asUser, asAdmin, env, USER_ID, type World } from "./kit";

const STAFF = "aaaaaaaa-0000-4000-8000-000000000021";
const PEOPLE: Record<string, string> = { "owner@x.in": USER_ID, "staff@x.in": STAFF };

let w: World;
let ws: string;
const api = (who: string, m: string, p: string, b?: unknown) => asUser(w, m, `/api/w/${ws}${p}`, b, who);
const agency = (m: string, p: string, b?: unknown) => asAdmin(w, m, `/admin/workspaces/${ws}${p}`, b);
const module_ = (on: boolean) => agency("PUT", "/modules", { tasks: [{ key: "marketing", enabled: on }] });
const canEdit = (on: boolean) => agency("PATCH", "", { client_can_edit: on });
const giveTask = () => w.db.insert("member_tasks", { workspace_id: ws, user_id: USER_ID, task_key: "marketing" });
const OFFER = { kind: "offer", title: "Winter offer", price_text: "₹999", starts_on: "2027-01-01", ends_on: "2027-02-01", confirmed: true };

beforeEach(async () => {
  w = world();
  w.deps.findUser = async (_e, email) => PEOPLE[email] ?? null;
  ws = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "sample", name: "Sample Coaching", plan: "starter", currency: "INR" }, pack: "coach" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner" });
  await canEdit(false);
});

describe("Marketing module", () => {
  it("is off until the agency switches it on", async () => {
    expect((await api(USER_ID, "GET", "/marketing")).status).toBe(403);
    expect((await agency("GET", "/marketing")).status).toBe(403);
    await module_(true);
    expect((await api(USER_ID, "GET", "/marketing")).status).toBe(200);
    expect((await api(USER_ID, "GET", "/work")).body.tasks).toEqual([{ key: "marketing", name: "Marketing", can_work: false }]);
    await module_(false);
    expect((await api(USER_ID, "GET", "/marketing")).status).toBe(403);
  });

  it("starts a client with every platform and lead source off", async () => {
    await module_(true);
    const d = (await agency("GET", "/marketing")).body;
    expect(d.can_setup).toBe(true);
    expect(Object.values(d.settings.platforms).map((p: any) => p.on)).toEqual([false, false, false, false]);
    expect(Object.values(d.settings.sources).map((s: any) => s.on)).toEqual([false, false, false, false, false]);
    expect(d.settings.steps.closing).toBe("manual");
    expect(d.funnels.length).toBeGreaterThan(0);
  });

  it("the agency changes one thing at a time and the rest is kept", async () => {
    await module_(true);
    const funnel = (await agency("GET", "/marketing")).body.funnels[0].key;
    await agency("PUT", "/marketing/settings", { platforms: { instagram: { on: true, formats: ["post", "faceless_reel"] } }, quantities: { post: 8 } });
    const r = await agency("PUT", "/marketing/settings", { sources: { whatsapp: { on: true, funnel } }, hot_lead: "ai_caller" });
    expect(r.status).toBe(200);
    const s = (await agency("GET", "/marketing")).body.settings;
    expect(s.platforms.instagram).toMatchObject({ on: true, formats: ["post", "faceless_reel"], time: "18:00" });
    expect(s.quantities.post).toBe(8);
    expect(s.sources.whatsapp).toEqual({ on: true, funnel });
    expect(s.hot_lead).toBe("ai_caller");
    expect(w.db.tables.get("marketing_settings")).toHaveLength(1);
  });

  it("refuses unknown names and values that make no sense", async () => {
    await module_(true);
    const bad: unknown[] = [
      { platforms: { myspace: { on: true } } },
      { platforms: { instagram: { formats: ["podcast"] } } },
      { platforms: { instagram: { time: "6pm" } } },
      { steps: { posting: "sometimes" } },
      { sources: { comments: { funnel: "no-such-funnel" } } },
      { quantities: { post: -1 } },
      { mix: { offers: 90 } },
      { schedule: { start: "2027-02-01", end: "2027-01-01" } },
      { schedule: { reel_min: 60, reel_max: 20 } },
      { toString: 1 },
      { platforms: "all" },
    ];
    for (const b of bad) expect((await agency("PUT", "/marketing/settings", b)).status, JSON.stringify(b)).toBe(400);
    expect(w.db.tables.get("marketing_settings") ?? []).toHaveLength(0);
  });

  it("done for you: a client sees the library but changes nothing, and never sees the setup", async () => {
    await module_(true);
    await agency("POST", "/marketing/items", OFFER);
    const d = (await api(USER_ID, "GET", "/marketing")).body;
    expect(d.items).toHaveLength(1);
    expect(d).toMatchObject({ can_setup: false, can_edit_library: false, settings: null, funnels: [] });
    expect((await api(USER_ID, "POST", "/marketing/items", OFFER)).status).toBe(403);
    expect((await api(USER_ID, "DELETE", `/marketing/items/${d.items[0].id}`)).status).toBe(403);
    expect((await api(USER_ID, "PUT", "/marketing/settings", { hot_lead: "ai_caller" })).status).toBe(403);
  });

  it("with Client can edit on, a client with the task edits the library but not the setup", async () => {
    await module_(true);
    await canEdit(true);
    // An owner without the task only views, the same as for other task modules.
    expect((await api(USER_ID, "POST", "/marketing/items", OFFER)).status).toBe(403);
    await giveTask();
    const made = await api(USER_ID, "POST", "/marketing/items", OFFER);
    expect(made.status).toBe(201);
    expect((await api(USER_ID, "PATCH", `/marketing/items/${made.body.item.id}`, { confirmed: false })).body.item.confirmed).toBe(false);
    expect((await api(USER_ID, "PUT", "/marketing/settings", { hot_lead: "ai_caller" })).status).toBe(403);
    expect((await api(USER_ID, "DELETE", `/marketing/items/${made.body.item.id}`)).status).toBe(200);
  });

  it("checks offers and media, and keeps each client's library apart", async () => {
    await module_(true);
    for (const b of [{ kind: "gift", title: "x" }, { kind: "offer" }, { kind: "offer", title: "x", starts_on: "2027-02-01", ends_on: "2027-01-01" }, { kind: "offer", title: "x", url: "http://a.com" }, { kind: "offer", title: "x", confirmed: "yes" }, { kind: "offer", title: "x", workspace_id: "other" }]) {
      expect((await agency("POST", "/marketing/items", b)).status, JSON.stringify(b)).toBe(400);
    }
    expect((await agency("POST", "/marketing/media", { kind: "photo", title: "p" })).status).toBe(400);
    const photo = await agency("POST", "/marketing/media", { kind: "photo", title: "Team", url: "https://example.com/t.jpg" });
    expect(photo.body.item).toMatchObject({ rights_ok: false });

    const other = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "other", name: "Other Shop", plan: "starter", currency: "INR" }, pack: "coach" })).body.workspace.id;
    await asAdmin(w, "PUT", `/admin/workspaces/${other}/modules`, { tasks: [{ key: "marketing" }] });
    expect((await asAdmin(w, "GET", `/admin/workspaces/${other}/marketing`)).body.media).toEqual([]);
    expect((await asAdmin(w, "DELETE", `/admin/workspaces/${other}/marketing/media/${photo.body.item.id}`)).status).toBe(404);
    expect((await asUser(w, "GET", `/api/w/${other}/marketing`, undefined, USER_ID)).status).not.toBe(200);
  });

  it("content can be planned for YouTube with a format, and old content still works", async () => {
    const post = (b: unknown) => agency("POST", "/content", b);
    expect((await post({ channel: "youtube", title: "Short", format: "faceless_reel" })).status).toBe(201);
    expect((await post({ channel: "instagram", title: "As before" })).status).toBe(201);
    expect((await post({ channel: "instagram", title: "x", format: "podcast" })).status).toBe(400);
  });
});

describe("Connected accounts", () => {
  afterEach(() => vi.unstubAllGlobals());

  const keystone = (status = 200, data: unknown = { apps: [] }) => {
    const calls: { url: string; body: any; headers: any }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: any) => {
      calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
      return new Response(JSON.stringify(data), { status });
    });
    env.KEYSTONE_URL = "https://keystone.test/";
    env.KEYSTONE_SHARED_SECRET = "s3cret";
    return calls;
  };

  it("a client sees status but cannot change it, even with Client can edit on", async () => {
    await module_(true);
    await canEdit(true);
    await giveTask();
    const calls = keystone();
    expect((await api(USER_ID, "GET", "/marketing/connections")).status).toBe(200);
    expect((await api(USER_ID, "POST", "/marketing/connections", { action: "save", app: "facebook", asset: "1" })).status).toBe(403);
    expect(calls.map((c) => c.body.action)).toEqual(["list"]);
  });

  it("the account owner can press Connect, even done-for-you; the agency cannot do it for them", async () => {
    await module_(true);
    await canEdit(false);
    await giveTask();
    const calls = keystone(200, { url: "https://www.facebook.com/dialog" });
    const r = await api(USER_ID, "POST", "/marketing/connections", { action: "connect", app: "facebook", back: "https://evil.example" });
    expect(r.body.url).toBe("https://www.facebook.com/dialog");
    expect(calls[0].body).toMatchObject({ action: "connect", app: "facebook", workspace_id: ws });
    expect(calls[0].body.back).toMatch(new RegExp(`/app\\?open=connections&ws=${ws}$`));
    expect(calls[0].body.back).not.toContain("evil");
    expect((await agency("POST", "/marketing/connections", { action: "connect", app: "facebook" })).status).toBe(403);
  });

  it("the agency saves through a signed call, always for the workspace being viewed", async () => {
    await module_(true);
    const calls = keystone();
    const r = await agency("POST", "/marketing/connections", { action: "save", app: "facebook", asset: "111111", workspace_id: "someone-else" });
    expect(r.status).toBe(200);
    expect(calls[0].url).toBe("https://keystone.test/platform/connections");
    expect(calls[0].body).toEqual({ action: "save", app: "facebook", asset: "111111", workspace_id: ws });
    expect(calls[0].headers["X-Keystone-Signature"]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("shows a refusal as it is and hides other faults", async () => {
    await module_(true);
    keystone(400, { error: "This Facebook Page is already connected to another client" });
    expect((await agency("POST", "/marketing/connections", { action: "save", app: "facebook", asset: "1" })).body.error).toMatch(/another client/);
    keystone(500, { error: "stack trace" });
    const r = await agency("GET", "/marketing/connections");
    expect(r.status).toBe(502);
    expect(JSON.stringify(r.body)).not.toMatch(/stack/);
  });
});

describe("Logo file", () => {
  const PNG = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2));
  it("is stored on the platform and listed, only as a real PNG with permission", async () => {
    await module_(true);
    const stored: string[] = [];
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: any, init: any) => String(url).includes("/storage/v1/object/marketing/") ? (stored.push(init.headers["Content-Type"]), new Response("{}")) : real(url, init));
    expect((await agency("POST", "/marketing/media/logo", { image: btoa("not a picture"), rights_ok: true })).status).toBe(400);
    expect((await agency("POST", "/marketing/media/logo", { image: PNG })).status).toBe(400);
    expect((await api(USER_ID, "POST", "/marketing/media/logo", { image: PNG, rights_ok: true })).status).toBe(403);
    const made = await agency("POST", "/marketing/media/logo", { image: PNG, rights_ok: true });
    expect(made.status).toBe(201);
    expect(made.body.item).toMatchObject({ kind: "logo", rights_ok: true });
    expect(made.body.item.url).toMatch(/\/public\/marketing\/.+logo-.+\.png$/);
    expect(stored).toEqual(["image/png"]);
    vi.unstubAllGlobals();
  });
});
