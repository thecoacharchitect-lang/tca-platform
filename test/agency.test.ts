import { describe, expect, it, beforeEach } from "vitest";
import { world, asUser, asAdmin, asKeystone, USER_ID, type World } from "./kit";

let w: World;
let ws: string;
const AGENT = "cccccccc-0000-4000-8000-000000000003";
const STAFF = "dddddddd-0000-4000-8000-000000000004";

beforeEach(async () => {
  w = world();
  ws = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "travelco", name: "Demo Travel Co", plan: "scale", currency: "AED" }, pack: "travel" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner" });
  await asAdmin(w, "PATCH", `/admin/workspaces/${ws}`, { client_can_edit: false });
});

describe("Agency team", () => {
  it("adds an existing person by email without a new invite, lists and removes them", async () => {
    w.deps.findUser = async (_e, email) => (email === "pankaj@example.com" ? AGENT : null);
    let invited = 0;
    const invite = w.deps.inviteUser;
    w.deps.inviteUser = async (e, email) => { invited++; return invite(e, email); };
    expect((await asAdmin(w, "POST", "/admin/team", { email: "pankaj@example.com" })).status).toBe(201);
    expect((await asAdmin(w, "POST", "/admin/team", { email: "pankaj@example.com" })).status).toBe(200); // already on the team
    expect(invited).toBe(0);
    expect((await asAdmin(w, "POST", "/admin/team", { email: "new@example.com" })).status).toBe(201);
    expect(invited).toBe(1);
    const team = (await asAdmin(w, "GET", "/admin/team")).body.items;
    expect(team.map((m: any) => m.user_id)).toContain(AGENT);
    expect((await asAdmin(w, "DELETE", `/admin/team/${AGENT}`)).status).toBe(200);
    expect((await asAdmin(w, "DELETE", `/admin/team/${AGENT}`)).status).toBe(404);
    expect((await asUser(w, "GET", "/admin/team", undefined, AGENT)).status).toBe(401); // the console stays admin-only
  });

  it("an agency admin works in a client's workspace with the switch off, logged under their name, but can't decide approvals", async () => {
    await w.db.insert("agency_admins", { user_id: AGENT });
    const me = (await asUser(w, "GET", "/api/me/workspaces", undefined, AGENT)).body.items.find((x: any) => x.id === ws);
    expect(me.access).toBe("agency");
    const as = (m: string, p: string, b?: unknown) => asUser(w, m, `/api/w/${ws}${p}`, b, AGENT);
    const added = await as("POST", "/contacts", { full_name: "Phone lead" });
    expect(added.status).toBe(201);
    const tl = await w.db.select("activities", { workspace_id: ws, contact_id: added.body.item.id });
    expect(tl.length).toBeGreaterThan(0);
    expect(tl.every((t) => t.actor === "agency")).toBe(true); // the client's timeline says "your agency"
    const workshop = (await as("GET", "/funnels")).body.items.find((f: any) => f.record_type === "contact");
    expect((await as("POST", `/funnels/${workshop.key}/enter`, { record_id: added.body.item.id })).status).toBe(201);
    const lead = (await asKeystone(w, "POST", `/keystone/w/${ws}/leads`, { full_name: "Rohit", phone: "0501112222" })).body;
    expect((await as("POST", `/memberships/${lead.membership.id}/move`, { stage: "engaged" })).status).toBe(200);
    const log = await w.db.select("audit_log", { workspace_id: ws, actor_id: AGENT });
    expect(log.length).toBeGreaterThanOrEqual(2);
    expect(log.every((l) => l.actor_kind === "agency")).toBe(true);

    const ap = (await asKeystone(w, "POST", `/keystone/w/${ws}/approvals`, { kind: "post", title: "x" })).body.approval;
    const tried = await as("POST", `/approvals/${ap.id}/decide`, { decision: "approved" });
    expect(tried.status).toBe(403);
    expect(tried.body.error).toContain("client's decision");
    expect((await asUser(w, "POST", `/api/w/${ws}/approvals/${ap.id}/decide`, { decision: "approved" })).status).toBe(200); // the client still can
  });

  it("an account manager is invited per client; the client owner stays done-for-you", async () => {
    w.deps.findUser = async () => STAFF;
    const r = await asAdmin(w, "POST", `/admin/workspaces/${ws}/invite`, { email: "staff@example.com", role: "account_manager" });
    expect(r.status).toBe(201);
    // inviting again changes the role instead of failing
    expect((await asAdmin(w, "POST", `/admin/workspaces/${ws}/invite`, { email: "staff@example.com", role: "account_manager" })).status).toBe(201);
    expect((await w.db.select("workspace_members", { workspace_id: ws, user_id: STAFF })).length).toBe(1);
    const me = (await asUser(w, "GET", "/api/me/workspaces", undefined, STAFF)).body.items.find((x: any) => x.id === ws);
    expect(me).toMatchObject({ access: "agency", my_role: "account_manager" });
    expect((await asUser(w, "POST", `/api/w/${ws}/contacts`, { full_name: "Added by staff" }, STAFF)).status).toBe(201);
    expect((await asUser(w, "POST", `/api/w/${ws}/contacts`, { full_name: "Owner try" })).status).toBe(403);
    const owner = (await asUser(w, "GET", "/api/me/workspaces")).body.items.find((x: any) => x.id === ws);
    expect(owner.access).toBe("client");
    const clientLog = await w.db.select("audit_log", { workspace_id: ws, actor_id: USER_ID });
    expect(clientLog.length).toBe(0); // refused changes are not logged as done
  });

  it("an agency admin who owns a workspace (the agency's own) is a client there", async () => {
    await w.db.insert("agency_admins", { user_id: USER_ID });
    const me = (await asUser(w, "GET", "/api/me/workspaces")).body.items.find((x: any) => x.id === ws);
    expect(me.access).toBe("client");
  });
});

describe("Removing a person from a workspace", () => {
  it("removes their access and Telegram link codes; 404 if not a member; console-only", async () => {
    w.deps.findUser = async () => STAFF;
    await asAdmin(w, "POST", `/admin/workspaces/${ws}/invite`, { email: "wrong@example.com", role: "owner" });
    await w.db.insert("telegram_links", { code: "ABC123", workspace_id: ws, user_id: STAFF, expires_at: new Date(Date.now() + 6e5).toISOString() });
    expect((await asUser(w, "DELETE", `/admin/workspaces/${ws}/members/${STAFF}`, undefined, STAFF)).status).toBe(401);
    expect((await asAdmin(w, "DELETE", `/admin/workspaces/${ws}/members/${STAFF}`)).status).toBe(200);
    expect(await w.db.select("workspace_members", { workspace_id: ws, user_id: STAFF })).toHaveLength(0);
    expect(await w.db.select("telegram_links", { user_id: STAFF })).toHaveLength(0);
    expect((await asAdmin(w, "DELETE", `/admin/workspaces/${ws}/members/${STAFF}`)).status).toBe(404);
    const log = await w.db.select("audit_log", { workspace_id: ws });
    expect(log.some((l) => String(l.action).includes("DELETE") && String(l.action).includes("members"))).toBe(true);
    // the right person can then be invited
    w.deps.findUser = async () => null;
    expect((await asAdmin(w, "POST", `/admin/workspaces/${ws}/invite`, { email: "right@example.com", role: "owner" })).status).toBe(201);
  });
});

describe("Console can edit everything", () => {
  it("edits client details, refuses a taken address and bad values", async () => {
    const r = await asAdmin(w, "PATCH", `/admin/workspaces/${ws}`, { name: "Travel Co Renamed", plan: "growth", currency: "INR", timezone: "Asia/Dubai", slug: "travelco-2" });
    expect(r.status).toBe(200);
    expect(r.body.workspace).toMatchObject({ name: "Travel Co Renamed", plan: "growth", currency: "INR", timezone: "Asia/Dubai", slug: "travelco-2" });
    const other = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "other-co", name: "Other", plan: "starter", currency: "INR" } })).body.workspace;
    expect(other).toBeTruthy();
    expect((await asAdmin(w, "PATCH", `/admin/workspaces/${ws}`, { slug: "other-co" })).status).toBe(409);
    expect((await asAdmin(w, "PATCH", `/admin/workspaces/${ws}`, { slug: "Bad Slug" })).status).toBe(400);
    expect((await asAdmin(w, "PATCH", `/admin/workspaces/${ws}`, { timezone: "Mars/Olympus" })).status).toBe(400);
    expect((await asAdmin(w, "PATCH", `/admin/workspaces/${ws}`, { plan: "platinum" })).status).toBe(400);
    expect((await asAdmin(w, "PATCH", `/admin/workspaces/${ws}`, {})).status).toBe(400);
  });

  it("works inside a client's account from the console, but approvals stay the client's", async () => {
    expect((await asAdmin(w, "POST", `/admin/workspaces/${ws}/contacts`, { full_name: "From console" })).status).toBe(201);
    const ap = (await asKeystone(w, "POST", `/keystone/w/${ws}/approvals`, { kind: "post", title: "x" })).body.approval;
    expect((await asAdmin(w, "POST", `/admin/workspaces/${ws}/approvals/${ap.id}/decide`, { decision: "approved" })).status).toBe(403);
    expect((await asAdmin(w, "GET", `/admin/workspaces/${ws}/approvals`)).status).toBe(200);
  });

  it("changes a person's role", async () => {
    const r = await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "approver" });
    expect(r.status).toBe(201);
    expect((await w.db.select("workspace_members", { workspace_id: ws, user_id: USER_ID }))[0].role).toBe("approver");
  });
});
