import { describe, expect, it, beforeEach } from "vitest";
import { world, asUser, asAdmin, USER_ID, type World } from "./kit";

const OWNER2 = "aaaaaaaa-0000-4000-8000-000000000002";
const OWNER3 = "aaaaaaaa-0000-4000-8000-000000000003";
const U1 = "aaaaaaaa-0000-4000-8000-000000000011";
const U2 = "aaaaaaaa-0000-4000-8000-000000000012";
const U3 = "aaaaaaaa-0000-4000-8000-000000000013";
const PEOPLE: Record<string, string> = { "owner@kem.in": USER_ID, "owner2@kem.in": OWNER2, "owner3@kem.in": OWNER3, "u1@kem.in": U1, "u2@kem.in": U2, "u3@kem.in": U3 };

let w: World;
let ws: string;
let invited: string[];
const api = (who: string, m: string, p: string, b?: unknown) => asUser(w, m, `/api/w/${ws}${p}`, b, who);
const b64 = (t: string) => btoa(t);

beforeEach(async () => {
  w = world();
  invited = [];
  w.deps.findUser = async (_e, email) => PEOPLE[email] ?? null;
  w.deps.inviteUser = async (_e, email) => { invited.push(email); return "bbbbbbbb-0000-4000-8000-0000000000aa"; };
  ws = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "kemtech", name: "Kemtech Impex", plan: "starter", currency: "INR" }, pack: "coach" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner" });
  await asAdmin(w, "PUT", `/admin/workspaces/${ws}/modules`, { tasks: [{ key: "gst_recon" }] });
});

describe("Sprint 11 · team and task access", () => {
  it("owner adds users with tasks; each task includes 2 users, the agency can add more", async () => {
    expect((await api(USER_ID, "POST", "/team/users", { email: "u1@kem.in", tasks: ["gst_recon"] })).status).toBe(201);
    expect((await api(USER_ID, "POST", "/team/users", { email: "u2@kem.in", tasks: ["gst_recon"] })).status).toBe(201);
    const third = await api(USER_ID, "POST", "/team/users", { email: "u3@kem.in", tasks: ["gst_recon"] });
    expect(third.status).toBe(409);
    expect(third.body.error).toMatch(/includes 2 users/);
    // A brand-new person is not even emailed when the task is full.
    const stranger = await api(USER_ID, "POST", "/team/users", { email: "new@kem.in", tasks: ["gst_recon"] });
    expect(stranger.status).toBe(409);
    expect(invited).toEqual([]);

    await asAdmin(w, "PUT", `/admin/workspaces/${ws}/modules`, { tasks: [{ key: "gst_recon", extra_users: 1 }] });
    expect((await api(USER_ID, "POST", "/team/users", { email: "u3@kem.in", tasks: ["gst_recon"] })).status).toBe(201);

    const t = (await api(USER_ID, "GET", "/team")).body;
    expect(t.tasks[0]).toMatchObject({ key: "gst_recon", used: 3, cap: 3 });
    expect(t.items.find((i: any) => i.user_id === U1)).toMatchObject({ role: "user", tasks: ["gst_recon"], email: "aaaa@example.com" });
  });

  it("a task user, or an outsider, cannot manage the team; unknown tasks are refused", async () => {
    await api(USER_ID, "POST", "/team/users", { email: "u1@kem.in", tasks: ["gst_recon"] });
    expect((await api(U1, "GET", "/team")).status).toBe(403);
    expect((await api(U1, "POST", "/team/users", { email: "u2@kem.in", tasks: ["gst_recon"] })).status).toBe(403);
    expect((await api(USER_ID, "POST", "/team/users", { email: "u2@kem.in", tasks: ["payroll"] })).status).toBe(400);
  });

  it("a client has up to 2 owners and never zero", async () => {
    expect((await api(USER_ID, "POST", "/team/owners", { email: "owner2@kem.in" })).status).toBe(201);
    const third = await api(USER_ID, "POST", "/team/owners", { email: "owner3@kem.in" });
    expect(third.status).toBe(409);
    expect(third.body.error).toMatch(/at most 2 owners/);
    expect((await api(USER_ID, "DELETE", `/team/members/${OWNER2}`)).status).toBe(200);
    const last = await api(USER_ID, "DELETE", `/team/members/${USER_ID}`);
    expect(last.status).toBe(409);
    expect(last.body.error).toMatch(/at least one owner/);
  });

  it("changing someone's tasks and removing them takes their access away", async () => {
    await api(USER_ID, "POST", "/team/users", { email: "u1@kem.in", tasks: ["gst_recon"] });
    expect((await api(U1, "GET", "/work")).body.tasks.map((t: any) => t.key)).toEqual(["gst_recon"]);
    await api(USER_ID, "PUT", `/team/members/${U1}/tasks`, { tasks: [] });
    expect((await api(U1, "GET", "/work")).body.tasks).toEqual([]);
    await api(USER_ID, "PUT", `/team/members/${U1}/tasks`, { tasks: ["gst_recon"] });
    expect((await api(USER_ID, "DELETE", `/team/members/${U1}`)).status).toBe(200);
    expect(w.db.tables.get("member_tasks")!.filter((r) => r.user_id === U1)).toHaveLength(0);
  });

  it("each person sees only the tasks they may open; an owner without the task only views", async () => {
    await api(USER_ID, "POST", "/team/users", { email: "u1@kem.in", tasks: ["gst_recon"] });
    await api(USER_ID, "POST", "/team/users", { email: "u2@kem.in", tasks: [] });
    const own = (await api(USER_ID, "GET", "/work")).body;
    expect(own).toMatchObject({ is_owner: true, can_manage_team: true });
    expect(own.tasks[0]).toMatchObject({ key: "gst_recon", can_work: false });
    expect((await api(U1, "GET", "/work")).body.tasks[0].can_work).toBe(true);
    expect((await api(U2, "GET", "/work")).body.tasks).toEqual([]);
    expect((await api(U2, "GET", "/recon/runs")).status).toBe(403);
  });
});

describe("Sprint 11 · GST reconciliation runs and history", () => {
  const INPUT = { T: { company: "Kemtech Impex", rows: [{ row: 1 }] }, B: { inv: [{ row: 1 }] } };
  beforeEach(async () => {
    await api(USER_ID, "POST", "/team/users", { email: "u1@kem.in", tasks: ["gst_recon"] });
    await api(USER_ID, "POST", "/team/users", { email: "u2@kem.in", tasks: ["gst_recon"] });
    await api(USER_ID, "POST", "/team/users", { email: "u3@kem.in", tasks: [] });
  });
  const start = async (who = U1) => (await api(who, "POST", "/recon/runs", { title: "Kemtech Impex, October 2026", period_label: "October 2026", input: INPUT, summary: { pending: 36 } })).body.run.id as string;

  it("a task user starts a run, saves decisions as they go; the owner sees who decided what", async () => {
    const id = await start();
    expect((await api(U1, "PUT", `/recon/runs/${id}/items`, { items: { "s:missing|3|": "accepted", "t:notbooked||7": "done" }, summary: { pending: 34 } })).body.saved).toBe(2);
    // A colleague changes the same decision: it is recorded as them, not as the first person.
    await api(U2, "PUT", `/recon/runs/${id}/items`, { items: { "s:missing|3|": "rejected" } });
    const view = (await api(USER_ID, "GET", `/recon/runs/${id}`)).body;
    expect(view.input).toEqual(INPUT);
    expect(view.items.find((i: any) => i.key === "s:missing|3|")).toMatchObject({ value: "rejected", by: U2 });
    expect(view.items.find((i: any) => i.key === "t:notbooked||7")).toMatchObject({ value: "done", by: U1 });
    expect(view.run.summary).toEqual({ pending: 34 });
    expect(view.can_work).toBe(false); // the owner only views
    expect((await api(U1, "GET", `/recon/runs/${id}`)).body.can_work).toBe(true);
  });

  it("an owner can only view, until given the task; a user without the task sees nothing", async () => {
    const id = await start();
    expect((await api(USER_ID, "POST", "/recon/runs", { title: "x", input: INPUT })).status).toBe(403);
    expect((await api(USER_ID, "PUT", `/recon/runs/${id}/items`, { items: { a: "accepted" } })).status).toBe(403);
    expect((await api(U3, "GET", "/recon/runs")).status).toBe(403);
    await api(USER_ID, "PUT", `/team/members/${USER_ID}/tasks`, { tasks: ["gst_recon"] });
    expect((await api(USER_ID, "PUT", `/recon/runs/${id}/items`, { items: { a: "accepted" } })).status).toBe(200);
    // An owner holding the task does not use up a user seat.
    expect((await api(USER_ID, "GET", "/team")).body.tasks[0]).toMatchObject({ used: 2, cap: 2 });
  });

  it("finishing keeps the Excel and PDF in history, locks the run, and lets everyone with access download them", async () => {
    const id = await start();
    await api(U1, "PUT", `/recon/runs/${id}/items`, { items: { "s:a": "accepted" } });
    const done = await api(U1, "POST", `/recon/runs/${id}/final`, { filename_base: "Kemtech Impex October-2026", xlsx: b64("XLSXBYTES"), pdf: b64("%PDF-1.4"), summary: { pending: 0 } });
    expect(done.status).toBe(200);
    expect(done.body.run).toMatchObject({ status: "final", finished_by: U1 });
    expect((await api(U1, "PUT", `/recon/runs/${id}/items`, { items: { "s:a": "rejected" } })).status).toBe(409);
    expect((await api(U1, "POST", `/recon/runs/${id}/final`, { xlsx: b64("a"), pdf: b64("b") })).status).toBe(409);

    const history = (await api(USER_ID, "GET", "/recon/runs")).body.items;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ status: "final", finished_by_email: "aaaa@example.com" });
    expect(history[0].files.map((f: any) => f.kind).sort()).toEqual(["pdf", "xlsx"]);
    const pdf = history[0].files.find((f: any) => f.kind === "pdf");
    expect(pdf.filename).toBe("Kemtech Impex October-2026 final.pdf");
    for (const who of [USER_ID, U1, U2]) {
      const res = await asUserRaw(who, `/api/w/${ws}/recon/files/${pdf.id}`);
      expect(res.headers.get("Content-Type")).toBe("application/pdf");
      expect(await res.text()).toBe("%PDF-1.4");
    }
    expect((await api(U3, "GET", `/recon/files/${pdf.id}`)).status).toBe(403);
  });

  it("rejects bad uploads and keys", async () => {
    const id = await start();
    expect((await api(U1, "PUT", `/recon/runs/${id}/items`, { items: { k: "Not Allowed!" } })).status).toBe(400);
    expect((await api(U1, "PUT", `/recon/runs/${id}/items`, { items: ["x"] })).status).toBe(400);
    expect((await api(U1, "POST", `/recon/runs/${id}/final`, { xlsx: "not base64!!", pdf: b64("p") })).status).toBe(400);
    expect((await api(U1, "POST", "/recon/runs", { title: "no input" })).status).toBe(400);
    expect((await api(U1, "GET", `/recon/runs/${"cccccccc-0000-4000-8000-00000000ffff"}`)).status).toBe(404);
  });
});

async function asUserRaw(sub: string, path: string) {
  const { handle } = await import("../src/index");
  const { env, jwt } = await import("./kit");
  return handle(new Request(`https://tca.example${path}`, { headers: { Authorization: `Bearer ${jwt(sub)}` } }), env, w.deps);
}
