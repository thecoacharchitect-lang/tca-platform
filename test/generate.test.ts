import { describe, expect, it, beforeEach } from "vitest";
import { world, asUser, asAdmin, USER_ID, type World } from "./kit";
import { planContent, produceContent, planSlots, inventedFigures, type Write, type Draw } from "../src/generate";

let w: World;
let ws: string;
const agency = (m: string, p: string, b?: unknown) => asAdmin(w, m, `/admin/workspaces/${ws}${p}`, b);
const posts = async () => (await agency("GET", "/marketing/posts")).body.posts as any[];
const now = new Date("2027-01-03T13:30:00Z"); // Sunday evening in India
const draw: Draw = async (p) => (p.format === "carousel" ? [new Uint8Array(1), new Uint8Array(1)] : [new Uint8Array(1)]);
const upload = async (path: string) => `https://cdn.example.com/${path}`;
const writer = (extra: Partial<Record<number, object>> = {}, reject: number[] = []): Write => async (_s, prompt) => {
  if (prompt.startsWith("Check these drafts")) return JSON.stringify({ reject });
  const asked = prompt.includes("POSTS TO WRITE") ? JSON.parse(prompt.split("POSTS TO WRITE\n")[1].split("\n")[0]) : [{ slot: 1 }];
  return "```json\n" + JSON.stringify({ posts: asked.map((a: any) => ({ slot: a.slot, title: `Hook ${a.slot}`, caption: "Words. Comment ARMENIA", slides: ["One", "Two"], location: "Armenia", topic: "t", content_type: "education", cta: "Comment ARMENIA", ...extra[a.slot] })) }) + "\n```";
};

beforeEach(async () => {
  w = world();
  ws = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "sample", name: "Sample Travel", plan: "starter", currency: "INR" }, pack: "coach" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner" });
  await agency("PATCH", "", { client_can_edit: false });
  await agency("PUT", "/modules", { tasks: [{ key: "marketing", enabled: true }] });
  w.db.insert("member_tasks", { workspace_id: ws, user_id: USER_ID, task_key: "marketing" });
  await agency("PUT", "/marketing/settings", { platforms: { instagram: { on: true, formats: ["post", "carousel"], days: ["mon", "wed", "fri"] } }, quantities: { post: 4, carousel: 4 }, schedule: { start: "2027-01-01" }, keywords: "ARMENIA=Armenia" });
});

describe("content engine", () => {
  it("fills only posting days, within the package, and nothing without a start date", () => {
    const s = { schedule: { start: "2027-01-01", advance_days: 7 }, quantities: { post: 1, carousel: 1 }, platforms: { instagram: { on: true, formats: ["post", "carousel"], days: ["mon", "wed", "fri"] } } };
    expect(planSlots(s, [], "2027-01-03").map((x) => [x.post_date, x.format])).toEqual([["2027-01-04", "post"], ["2027-01-06", "carousel"]]);
    expect(planSlots({ ...s, schedule: { start: "" } }, [], "2027-01-03")).toEqual([]);
  });

  it("refuses money figures that are not in the facts", () => {
    expect(inventedFigures("Only ₹49,999 and 20% off", "price: ₹49999")).toEqual(["20%"]);
  });

  it("writes, draws and sends for approval on its own, once", async () => {
    expect(await planContent({ db: w.db, write: writer(), now })).toBe(3);
    expect(await planContent({ db: w.db, write: writer(), now })).toBe(0);
    expect(await produceContent({ db: w.db, write: writer(), draw, upload, now })).toEqual({ rewritten: 0, drawn: 3, sent: 3 });
    const all = await posts();
    expect(all.every((p) => p.status === "for_approval" && p.media_urls.length)).toBe(true);
  });

  it("drops invented prices and whatever the second reading rejects", async () => {
    expect(await planContent({ db: w.db, write: writer({ 1: { caption: "Just ₹999" } }, [2]), now })).toBe(1);
  });

  it("rewrites what the client sends back and asks again", async () => {
    await planContent({ db: w.db, write: writer(), now });
    await produceContent({ db: w.db, write: writer(), draw, upload, now });
    const [first] = await posts();
    await asUser(w, "POST", `/api/w/${ws}/marketing/posts/${first.id}/decide`, { decision: "changes", note: "Shorter hook" });
    const r = await produceContent({ db: w.db, write: writer({ 1: { title: "Short" } }), draw, upload, now });
    expect(r).toEqual({ rewritten: 1, drawn: 1, sent: 1 });
    expect((await posts()).find((p) => p.id === first.id)).toMatchObject({ title: "Short", status: "for_approval" });
  });

  it("pays for a failed rewrite only once", async () => {
    await planContent({ db: w.db, write: writer(), now });
    await produceContent({ db: w.db, write: writer(), draw, upload, now });
    const [first] = await posts();
    await asUser(w, "POST", `/api/w/${ws}/marketing/posts/${first.id}/decide`, { decision: "changes", note: "Add a price" });
    let calls = 0;
    const bad: Write = async (s, p) => (calls++, writer({ 1: { caption: "Just ₹999" } })(s, p));
    await produceContent({ db: w.db, write: bad, draw, upload, now });
    await produceContent({ db: w.db, write: bad, draw, upload, now });
    expect(calls).toBe(1);
  });

  it("stops at $5 until the agency approves $7", async () => {
    w.db.insert("marketing_usage", { workspace_id: ws, month: "2027-01", spent: 4.8 });
    expect(await planContent({ db: w.db, write: writer(), now })).toBe(0);
    expect((await asUser(w, "POST", `/api/w/${ws}/marketing/budget`, {})).status).toBe(403);
    w.db.updateWhere("marketing_usage", { workspace_id: ws }, { raised_at: now.toISOString() });
    const costly: Write = async (s, p, spent) => (await spent?.(0.25), writer()(s, p));
    expect(await planContent({ db: w.db, write: costly, now })).toBe(3);
    expect((await w.db.select("marketing_usage", { workspace_id: ws }))[0].spent).toBe(5.3);
  });

  it("lets the agency approve the higher budget", async () => {
    expect((await agency("POST", "/marketing/budget", {})).body.budget).toMatchObject({ limit: 7, raised: true });
    expect((await agency("GET", "/marketing/report")).body.budget.limit).toBe(7);
  });

  it("does nothing when the steps are by hand", async () => {
    await agency("PUT", "/marketing/settings", { steps: { plan: "manual", creation: "manual", approval: "manual" } });
    expect(await planContent({ db: w.db, write: writer(), now })).toBe(0);
  });
});
