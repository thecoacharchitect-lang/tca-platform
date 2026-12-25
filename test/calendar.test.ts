import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { world, asUser, asAdmin, USER_ID, type World } from "./kit";
import { readDate, readPlan, matchKeyword, keywords, overLimit } from "../src/calendar";
import { TelegramBot } from "../src/telegram";
import { publishDue, captureLeads, istNow, type Publish } from "../src/publish";

let w: World;
let ws: string;
const api = (m: string, p: string, b?: unknown) => asUser(w, m, `/api/w/${ws}${p}`, b);
const agency = (m: string, p: string, b?: unknown) => asAdmin(w, m, `/admin/workspaces/${ws}${p}`, b);
const HEAD = "Date\tDay\tLocation\tMedia type\tHook\tTopic\tContent type\tSeason or event\tHook style\tCTA\tNeeded before posting\tStatus\tMedia link";
const row = (date: string, format: string, hook: string, needs = "", link = "https://cdn.example.com/a.jpg") => [date, "Mon", "Armenia", format, hook, "Topic", "Offer", "Winter", "Question", "Comment ARMENIA", needs, "Planned", link].join("\t");
const plan = (...rows: string[]) => [HEAD, ...rows].join("\n");
const posts = async () => (await agency("GET", "/marketing/posts")).body.posts as any[];
const importPlan = (text: string) => agency("POST", "/marketing/posts/import", { vertical: "social", year: 2027, text });
const ids = async () => (await posts()).map((p) => p.id);
const decide = (id: string, body: object) => api("POST", `/marketing/posts/${id}/decide`, body);

beforeEach(async () => {
  w = world();
  ws = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "sample", name: "Sample Travel", plan: "starter", currency: "INR" }, pack: "coach" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner" });
  await agency("PATCH", "", { client_can_edit: false }); // done for you
  await agency("PUT", "/modules", { tasks: [{ key: "marketing", enabled: true }] });
  w.db.insert("member_tasks", { workspace_id: ws, user_id: USER_ID, task_key: "marketing" });
});

describe("reading a plan", () => {
  it("reads the usual date forms and refuses dates that don't exist", () => {
    expect(readDate("4 Jan", 2027)).toBe("2027-01-04");
    expect(readDate("04/02/2027")).toBe("2027-02-04");
    expect(readDate("2027-03-01")).toBe("2027-03-01");
    expect(readDate("31 Feb 2027")).toBe("");
    expect(readDate("4 Jan")).toBe("");
    expect(readDate("Jan 4, 2027")).toBe("2027-01-04");
    expect(readDate("1/4/2027", undefined, "Mon")).toBe("2027-01-04"); // US sheet
    expect(readDate("4/1/2027", undefined, "Mon")).toBe("2027-01-04"); // Indian sheet
  });
  it("names every bad row and adds nothing", () => {
    const r = readPlan(plan(row("soon", "Image carousel", "A"), row("4 Jan", "Podcast", "B")), "social", 2027);
    expect(r.problems).toHaveLength(2);
  });
  it("matches a keyword as a whole word, in any script", () => {
    const list = keywords("ARMENIA=Armenia, UAE=UAE");
    expect(matchKeyword("armenia please!", list)?.[1]).toBe("Armenia");
    expect(matchKeyword("Armenians are kind", list)).toBeUndefined();
    expect(matchKeyword("आर्मेनिया भेजें", keywords("आर्मेनिया=Armenia"))?.[1]).toBe("Armenia");
  });
  it("holds the package limit per month", () => {
    const all = [{ id: "1", post_date: "2027-01-02", format: "post", status: "posted" }];
    const next = [{ id: "2", post_date: "2027-01-09", format: "post", status: "planned" }];
    expect(overLimit(all, next, { post: 1 })).toHaveLength(1);
    expect(overLimit(all, next, { post: 2 })).toHaveLength(0);
    expect(overLimit(all, next, { post: 0 })).toHaveLength(0); // no package set
  });
});

describe("calendar and approval", () => {
  it("imports a plan once", async () => {
    const text = plan(row("4 Jan", "Single image post", "A"), row("6 Jan", "Motion graphics reel", "B"));
    expect((await importPlan(text)).body).toEqual({ added: 2, skipped: 0 });
    expect((await importPlan(text)).body).toEqual({ added: 0, skipped: 2 });
    expect((await posts())[0]).toMatchObject({ status: "planned", post_date: "2027-01-04", platforms: ["instagram", "facebook"] });
  });

  it("done for you: the client sees and approves, but plans nothing", async () => {
    await importPlan(plan(row("4 Jan", "Single image post", "A")));
    const [id] = await ids();
    expect((await api("GET", "/marketing/posts")).body).toMatchObject({ can_plan: false, can_decide: true });
    expect((await api("POST", "/marketing/posts/send", { ids: [id] })).status).toBe(403);
    expect((await api("PATCH", `/marketing/posts/${id}`, { title: "x" })).status).toBe(403);
    expect((await decide(id, { decision: "approve" })).status).toBe(409); // not sent yet
    expect((await agency("POST", "/marketing/posts/send", { ids: [id] })).body.sent).toBe(1);
    expect((await agency("POST", `/marketing/posts/${id}/decide`, { decision: "approve" })).status).toBe(403); // never the agency
    expect((await decide(id, { decision: "approve" })).body.post).toMatchObject({ status: "approved", decided_by: USER_ID });
  });

  it("holds posts that are not ready, and a change after approval needs approval again", async () => {
    await importPlan(plan(row("4 Jan", "Single image post", "A", "Confirmed price"), row("6 Jan", "Single image post", "B", "", ""), row("8 Jan", "Text post", "C", "", "")));
    const r = (await agency("POST", "/marketing/posts/send", { ids: await ids() })).body;
    expect(r.sent).toBe(1);
    expect(r.held.map((h: any) => h.why)).toEqual(["still needed: Confirmed price", "add the finished creative's link"]);
    const c = (await posts()).find((p) => p.title === "C");
    await decide(c.id, { decision: "approve" });
    await agency("PATCH", `/marketing/posts/${c.id}`, { caption: "new words" });
    expect((await posts()).find((p) => p.id === c.id)).toMatchObject({ status: "planned", decided_by: null });
  });

  it("counts rounds of changes and needs a note", async () => {
    await agency("PUT", "/marketing/settings", { schedule: { revisions: 1 } });
    await importPlan(plan(row("4 Jan", "Single image post", "A")));
    const [id] = await ids();
    await agency("POST", "/marketing/posts/send", { ids: [id] });
    expect((await decide(id, { decision: "changes" })).status).toBe(400);
    expect((await decide(id, { decision: "changes", note: "Bigger logo" })).body.post.status).toBe("changes");
    await agency("POST", "/marketing/posts/send", { ids: [id] });
    expect((await decide(id, { decision: "changes", note: "again" })).status).toBe(409);
  });

  it("is closed when the module is off", async () => {
    await agency("PUT", "/modules", { tasks: [{ key: "marketing", enabled: false }] });
    expect((await api("GET", "/marketing/posts")).status).toBe(403);
    expect((await agency("POST", "/marketing/posts/import", { vertical: "social", text: "" })).status).toBe(403);
  });
});

describe("publishing and leads", () => {
  const calls: any[] = [];
  const ok: Publish = async (_ws, r) => { calls.push(r); return { status: 200, data: { id: `${r.app}-1` } }; };
  const at = (s: string) => new Date(`${s}+05:30`);
  const approved = async (settings: object = {}) => {
    calls.length = 0;
    await agency("PUT", "/marketing/settings", { platforms: { instagram: { on: true, time: "18:00" }, facebook: { on: true } }, steps: { posting: "auto", capture: "auto" }, sources: { comments: { on: true } }, keywords: "ARMENIA=Armenia", ...settings });
    await importPlan(plan(row("4 Jan", "Single image post", "A")));
    const [id] = await ids();
    await agency("POST", "/marketing/posts/send", { ids: [id] });
    await decide(id, { decision: "approve" });
    return id;
  };

  it("uses India time", () => expect(istNow(new Date("2027-01-04T12:30:00Z"))).toBe("2027-01-04T18:00"));

  it("publishes an approved post once, at its time, to both pages", async () => {
    await approved();
    expect((await publishDue(w.db, ok, at("2027-01-04T17:45:00"))).posted).toBe(0);
    expect((await publishDue(w.db, ok, at("2027-01-04T18:00:00"))).posted).toBe(1);
    expect((await publishDue(w.db, ok, at("2027-01-04T18:15:00"))).posted).toBe(0);
    expect(calls.map((c) => c.app)).toEqual(["instagram", "facebook"]);
    expect((await posts())[0]).toMatchObject({ status: "posted", posted: { instagram: "instagram-1", facebook: "facebook-1" } });
  });

  it("sends an approved Short to YouTube with its video link", async () => {
    calls.length = 0;
    await agency("PUT", "/marketing/settings", { platforms: { youtube: { on: true, time: "18:00" } }, steps: { posting: "auto" } });
    await agency("POST", "/marketing/posts/import", { vertical: "video", year: 2027, text: plan(row("4 Jan", "Short", "Poll the room", "", "https://cdn.example.com/a.mp4")) });
    const [id] = await ids();
    await agency("POST", "/marketing/posts/send", { ids: [id] });
    await decide(id, { decision: "approve" });
    expect((await publishDue(w.db, ok, at("2027-01-04T18:00:00"))).posted).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ app: "youtube", format: "short", media: ["https://cdn.example.com/a.mp4"] });
    expect((await posts())[0]).toMatchObject({ status: "posted", posted: { youtube: "youtube-1" } });
  });

  it("publishes nothing when posting is manual, paused or unapproved", async () => {
    await approved({ steps: { posting: "manual" } });
    expect((await publishDue(w.db, ok, at("2027-01-04T19:00:00"))).posted).toBe(0);
    await agency("PUT", "/marketing/settings", { steps: { posting: "auto" }, schedule: { paused: true } });
    expect((await publishDue(w.db, ok, at("2027-01-04T19:00:00"))).posted).toBe(0);
    await importPlan(plan(row("2 Jan", "Single image post", "Never approved")));
    await agency("PUT", "/marketing/settings", { schedule: { paused: false } });
    await publishDue(w.db, ok, at("2027-01-04T19:00:00"));
    expect((await posts()).find((p) => p.title === "Never approved").status).toBe("planned");
  });

  it("a failed platform is retried alone, and a missed post is not sent late on its own", async () => {
    const id = await approved();
    const half: Publish = async (_w, r) => (r.app === "facebook" ? { status: 400, data: { error: "token expired" } } : { status: 200, data: { id: "ig" } });
    await publishDue(w.db, half, at("2027-01-04T18:00:00"));
    expect((await posts())[0]).toMatchObject({ status: "failed", error: "facebook: token expired", posted: { instagram: "ig" } });
    await agency("POST", `/marketing/posts/${id}/retry`);
    await publishDue(w.db, ok, new Date());
    // The retry time is "now", so nothing is sent before the post's own date.
    await publishDue(w.db, ok, at("2027-01-04T18:30:00"));
    expect(calls.map((c) => c.app)).toEqual(["facebook"]);
    await importPlan(plan(row("5 Jan", "Single image post", "Late")));
    const late = (await posts()).find((p) => p.title === "Late");
    await agency("POST", "/marketing/posts/send", { ids: [late.id] });
    await decide(late.id, { decision: "approve" });
    await publishDue(w.db, ok, at("2027-01-08T10:00:00"));
    expect((await posts()).find((p) => p.title === "Late")).toMatchObject({ status: "failed" });
  });

  it("turns keyword comments into leads once", async () => {
    await approved();
    await publishDue(w.db, ok, at("2027-01-04T18:00:00"));
    const comments: Publish = async (_w, r) => ({ status: 200, data: { comments: r.app === "instagram" ? [{ id: "c1", name: "agent_pune", message: "Armenia" }, { id: "c2", name: "x", message: "nice" }] : [] } });
    expect(await captureLeads(w.db, comments, at("2027-01-05T10:00:00"))).toBe(1);
    expect(await captureLeads(w.db, comments, at("2027-01-05T10:15:00"))).toBe(0);
    expect((await api("GET", "/marketing/leads")).body.leads[0]).toMatchObject({ name: "agent_pune", location: "Armenia", status: "new" });
    expect((await agency("GET", "/marketing/report")).body).toMatchObject({ posts: { total: 1, by_status: { Posted: 1 } }, leads: { total: 1 } });
  });

  it("answers a new keyword comment once, with the agency's own words", async () => {
    await approved();
    await publishDue(w.db, ok, at("2027-01-04T18:00:00"));
    await agency("PUT", "/marketing/settings", { reply_text: "Thank you. Send us your dates." });
    const sent: any[] = [];
    const ask: Publish = async (_w, r) => {
      if (r.action === "reply") return sent.push(r), { status: 200, data: { id: "9" } };
      return { status: 200, data: { comments: r.app === "instagram" ? [{ id: "700001", post_id: "800001", name: "agent", message: "Armenia" }] : [] } };
    };
    await captureLeads(w.db, ask, at("2027-01-05T10:00:00"));
    await captureLeads(w.db, ask, at("2027-01-05T10:15:00"));
    expect(sent).toEqual([{ action: "reply", app: "instagram", post_id: "800001", comment_id: "700001", caption: "Thank you. Send us your dates." }]);
  });

  it("reminds the team about an untouched lead on the chosen days only", async () => {
    await agency("POST", `/members`, { user_id: "22222222-2222-4222-8222-222222222222", role: "approver", telegram_chat_id: "555" });
    await agency("PUT", "/marketing/settings", { keywords: "ARMENIA=Armenia" });
    await agency("POST", "/marketing/leads/import", { platform: "linkedin", text: "Asha\tArmenia details" });
    const bot = new TelegramBot(w.db, w.deps.telegram({} as any), {} as any, "https://app.example/app");
    const after = (days: number) => new Date(Date.now() + days * 864e5);
    expect(await bot.followUpReminders(after(2))).toBe(0);
    expect(await bot.followUpReminders(after(3))).toBe(1);
    expect(w.telegram.at(-1)!.text).toMatch(/1 lead is waiting/);
  });

  it("comments pasted by hand become leads only with a keyword", async () => {
    await agency("PUT", "/marketing/settings", { keywords: "ARMENIA=Armenia" });
    const r = await agency("POST", "/marketing/leads/import", { platform: "linkedin", text: "Asha\tArmenia details\nRavi\tGood post" });
    expect(r.body).toEqual({ added: 1, ignored: 1 });
    expect((await api("POST", "/marketing/leads/import", { text: "a\tARMENIA" })).status).toBe(403);
  });
});

describe("creatives", () => {
  afterEach(() => vi.unstubAllGlobals());
  const jpeg = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 1, 2));
  it("takes a full-size photo through the agency console", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}"));
    await importPlan(plan(row("4 Jan", "Single image post", "A", "", "")));
    const [id] = await ids();
    const photo = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0) + "a".repeat(600_000));
    expect((await asAdmin(w, "POST", `/admin/workspaces/${ws}/marketing/posts/${id}/creative`, { image: photo })).status).toBe(201);
  });

  it("stores only a real JPEG, only for the agency in done-for-you", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => (seen.push(url), new Response("{}")));
    await importPlan(plan(row("4 Jan", "Single image post", "A", "", "")));
    const [id] = await ids();
    const r = await agency("POST", `/marketing/posts/${id}/creative`, { image: jpeg });
    expect(r.status).toBe(201);
    expect(r.body.url).toMatch(new RegExp(`/storage/v1/object/public/marketing/${ws}/[0-9a-f-]+\\.jpg$`));
    expect((await agency("POST", `/marketing/posts/${id}/creative`, { image: btoa("<svg/>") })).status).toBe(400);
    expect((await api("POST", `/marketing/posts/${id}/creative`, { image: jpeg })).status).toBe(403);
    expect(seen).toHaveLength(1);
  });
});
