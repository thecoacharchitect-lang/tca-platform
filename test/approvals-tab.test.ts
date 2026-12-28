import { describe, expect, it, beforeEach } from "vitest";
import { world, asUser, asAdmin, USER_ID, type World } from "./kit";

let w: World;
let ws: string;
const api = (m: string, p: string, b?: unknown) => asUser(w, m, `/api/w/${ws}${p}`, b);
const agency = (m: string, p: string, b?: unknown) => asAdmin(w, m, `/admin/workspaces/${ws}${p}`, b);
const HEAD = "Date\tDay\tLocation\tMedia type\tHook\tTopic\tContent type\tSeason or event\tHook style\tCTA\tNeeded before posting\tStatus\tMedia link";
const PLAN = [HEAD, ["4 Jan", "Mon", "Armenia", "Single image post", "A", "Topic", "Offer", "Winter", "Question", "Comment", "", "Planned", "https://cdn.example.com/a.jpg"].join("\t")].join("\n");
const waiting = async () => (await api("GET", "/approvals")).body.items as any[];
const send = async () => {
  await agency("POST", "/marketing/posts/import", { vertical: "social", year: 2027, text: PLAN });
  const [p] = (await agency("GET", "/marketing/posts")).body.posts;
  await agency("POST", "/marketing/posts/send", { ids: [p.id] });
  return p.id as string;
};

beforeEach(async () => {
  w = world();
  ws = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "sample", name: "Sample Travel", plan: "starter", currency: "INR" }, pack: "coach" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner" });
  await agency("PATCH", "", { client_can_edit: false });
  await agency("PUT", "/modules", { tasks: [{ key: "marketing", enabled: true }] });
  w.db.insert("member_tasks", { workspace_id: ws, user_id: USER_ID, task_key: "marketing" });
});

describe("marketing posts in the Approvals screen", () => {
  it("lists a sent post, counts it, and drops it once approved", async () => {
    expect(await waiting()).toEqual([]);
    const id = await send();
    expect(await waiting()).toMatchObject([{ id, kind: "post", preview_url: "https://cdn.example.com/a.jpg", post: { can_decide: true } }]);
    expect((await api("GET", "/reports?days=7")).body.approvals.pending).toBe(1);
    expect((await api("POST", `/marketing/posts/${id}/decide`, { decision: "approve" })).status).toBe(200);
    expect(await waiting()).toEqual([]);
  });

  it("shows the agency what is waiting, without letting it decide", async () => {
    await send();
    expect((await agency("GET", "/approvals")).body.items).toMatchObject([{ kind: "post", post: { can_decide: false } }]);
  });

  it("an owner without the Marketing task sees it but cannot decide", async () => {
    await send();
    w.db.tables.get("member_tasks")!.length = 0;
    expect(await waiting()).toMatchObject([{ post: { can_decide: false } }]);
  });

  it("shows nothing from a module that is off", async () => {
    await send();
    await agency("PUT", "/modules", { tasks: [{ key: "marketing", enabled: false }] });
    expect(await waiting()).toEqual([]);
  });
});
