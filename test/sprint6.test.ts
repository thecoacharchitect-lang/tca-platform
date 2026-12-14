import { describe, expect, it, beforeEach } from "vitest";
import { handle } from "../src/index";
import { purgeClosed, toCsv } from "../src/index";
import { world, env, call, asUser, asAdmin, asKeystone, USER_ID, jwt, type World } from "./kit";

let w: World;
let ws: string;
const VIEWER = "dddddddd-0000-4000-8000-000000000004";

beforeEach(async () => {
  w = world();
  ws = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "traveleo", name: "Traveleo FZ LLC", plan: "scale", currency: "AED" }, pack: "travel" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner" });
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: VIEWER, role: "viewer" });
});

describe("Sprint 6 · audit log", () => {
  it("records agency changes, deletes, decisions and exports", async () => {
    const t = await asUser(w, "POST", `/api/w/${ws}/tasks`, { title: "Call vendor" });
    await asUser(w, "DELETE", `/api/w/${ws}/tasks/${t.body.item.id}`);
    const a = (await asKeystone(w, "POST", `/keystone/w/${ws}/approvals`, { kind: "post", title: "x" })).body.approval;
    await asUser(w, "POST", `/api/w/${ws}/approvals/${a.id}/decide`, { decision: "rejected" });
    await asUser(w, "GET", `/api/w/${ws}/export/contacts`);
    const log = (await asAdmin(w, "GET", `/admin/workspaces/${ws}/audit`)).body.items.map((e: any) => e.action);
    expect(log).toEqual(expect.arrayContaining(["delete", "approval.rejected", "export", `POST /admin/workspaces/${ws}/members`]));
    const del = w.db.tables.get("audit_log")!.find((e) => e.action === "delete")!;
    expect(del).toMatchObject({ actor_kind: "user", actor_id: USER_ID, target: `tasks/${t.body.item.id}` });
  });
});

describe("Sprint 6 · rate limits and the admin token", () => {
  it("answers 429 when a caller is over the limit", async () => {
    w.limits.blocked.add(`user:${USER_ID}`);
    expect((await asUser(w, "GET", `/api/w/${ws}/contacts`)).status).toBe(429);
    w.limits.blocked.add("admin:local");
    expect((await asAdmin(w, "GET", "/admin/overview")).status).toBe(429);
  });

  it("locks the console when the admin token is shorter than 32 characters", async () => {
    const res = await handle(new Request("https://tca.example/admin/overview", { headers: { Authorization: "Bearer short" } }), { ...env, ADMIN_TOKEN: "short" }, w.deps);
    expect(res.status).toBe(401);
  });
});

describe("Sprint 6 · search and counts", () => {
  it("searches name, email and phone on the server, ignoring symbols that could change the query", async () => {
    await asKeystone(w, "POST", `/keystone/w/${ws}/contacts/upsert`, { full_name: "Rohit Kulkarni", phone: "0501112222" });
    await asKeystone(w, "POST", `/keystone/w/${ws}/contacts/upsert`, { full_name: "Ayesha Shaikh", email: "ayesha@example.com" });
    const by = async (q: string) => (await asUser(w, "GET", `/api/w/${ws}/contacts?q=${encodeURIComponent(q)}`)).body.items.map((c: any) => c.full_name);
    expect(await by("rohit")).toEqual(["Rohit Kulkarni"]);
    expect(await by("AYESHA@")).toEqual(["Ayesha Shaikh"]);
    expect(await by("1112222")).toEqual(["Rohit Kulkarni"]);
    expect(await by("rohit),")).toEqual(["Rohit Kulkarni"]);
    expect(await by("x),full_name.ilike.*")).toEqual([]); // a filter smuggled in the text is just text
  });

  it("shows member emails and uses counts in the overview", async () => {
    const m = await asAdmin(w, "GET", `/admin/workspaces/${ws}/members`);
    expect(m.body.items.find((x: any) => x.user_id === USER_ID).email).toBe("aaaa@example.com");
    const o = await asAdmin(w, "GET", "/admin/overview");
    expect(o.body.items[0]).toMatchObject({ status: "active", contacts: 0 });
  });
});

describe("Sprint 6 · export", () => {
  it("gives owners a CSV, protected against spreadsheet formulas", async () => {
    await asKeystone(w, "POST", `/keystone/w/${ws}/contacts/upsert`, { full_name: "=HYPERLINK(\"http://evil\")", email: "x@example.com", tags: ["a,b"] });
    const r = await call(w, "GET", `/api/w/${ws}/export/contacts`, undefined, { Authorization: `Bearer ${jwt()}` });
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toContain("text/csv");
    expect(r.headers.get("Content-Disposition")).toMatch(/traveleo-contacts-\d{4}-\d{2}-\d{2}\.csv/);
    expect(r.body).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(r.body).not.toContain("search_text");
    expect((await asUser(w, "GET", `/api/w/${ws}/export/contacts`, undefined, VIEWER)).status).toBe(403);
    expect((await asUser(w, "GET", `/api/w/${ws}/export/secrets`)).status).toBe(404);
  });

  it("escapes commas, quotes and line breaks", () => {
    expect(toCsv([{ a: 'He said "hi"', b: "x,y", c: "line\nbreak", d: { k: 1 } }])).toBe('a,b,c,d\r\n"He said ""hi""","x,y","line\nbreak","{""k"":1}"');
  });
});

describe("Sprint 6 · closing a workspace", () => {
  it("stops changes for 30 days, keeps reading and export, then deletes everything", async () => {
    await asKeystone(w, "POST", `/keystone/w/${ws}/contacts/upsert`, { full_name: "Rohit", phone: "0501112222" });
    const c = await asAdmin(w, "PATCH", `/admin/workspaces/${ws}`, { status: "closing" });
    expect(c.body.workspace.status).toBe("closing");
    const due = c.body.workspace.delete_after;
    expect(Math.round((Date.parse(due) - Date.now()) / 864e5)).toBeGreaterThanOrEqual(29);

    expect((await asUser(w, "POST", `/api/w/${ws}/contacts`, { full_name: "New" })).status).toBe(403);
    expect((await asKeystone(w, "POST", `/keystone/w/${ws}/leads`, { full_name: "Lead", phone: "0509990000" })).status).toBe(403);
    expect((await asUser(w, "GET", `/api/w/${ws}/contacts`)).body.items).toHaveLength(1);
    expect((await asUser(w, "GET", `/api/w/${ws}/export/contacts`)).status).toBe(200);

    expect(await purgeClosed(w.db, new Date())).toEqual([]); // not yet
    expect(await purgeClosed(w.db, new Date(Date.now() + 31 * 864e5))).toEqual(["traveleo"]);
    expect(w.db.tables.get("workspaces")!.some((x) => x.id === ws)).toBe(false);
    expect(w.db.tables.get("audit_log")!.some((e) => e.action === "workspace.deleted" && e.target === "traveleo")).toBe(true);

    expect((await asAdmin(w, "PATCH", `/admin/workspaces/${ws}`, { status: "gone" })).status).toBe(404);
  });

  it("can be reopened before the date", async () => {
    await asAdmin(w, "PATCH", `/admin/workspaces/${ws}`, { status: "closing" });
    const r = await asAdmin(w, "PATCH", `/admin/workspaces/${ws}`, { status: "active" });
    expect(r.body.workspace).toMatchObject({ status: "active", delete_after: null });
    expect((await asUser(w, "POST", `/api/w/${ws}/contacts`, { full_name: "Back" })).status).toBe(201);
  });
});
