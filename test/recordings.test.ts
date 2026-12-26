import { describe, expect, it, beforeEach } from "vitest";
import { world, call, asUser, asAdmin, USER_ID, type World } from "./kit";
import { purgeClosed } from "../src/index";
import { sweepRecordings, supabaseVault } from "../src/recordings";
import "../web/record-quality.js";

let w: World;
let ws: string;
const agency = (m: string, p: string, b?: unknown) => asAdmin(w, m, `/admin/workspaces/${ws}/marketing/recordings${p}`, b);
const person = (token: string, m: string, p: string, b?: unknown) => call(w, m, `/record-api/${p}`, b, { "X-Record-Token": token });
const vault = () => w.deps.vault(null as never);
const put = (path: string) => w.files.set(path, 1000);
const link = async (name = "Snehal") => (await agency("POST", "", { name })).body as { item: any; token: string };
const send = async (token: string, slot: string, type = slot === "video" ? "video/webm" : "image/jpeg") => {
  const r = await person(token, "POST", "upload", { slot, type, size: 1000 });
  if (r.status === 200) put(r.body.url.replace("https://db.example/upload/", ""));
  return r;
};
const all = async (token: string) => { for (const s of ["front", "left", "right", "video"]) await send(token, s); };

beforeEach(async () => {
  w = world();
  ws = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "sample", name: "Sample Travel", plan: "starter", currency: "INR" }, pack: "coach" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner" });
  await asAdmin(w, "PUT", `/admin/workspaces/${ws}/modules`, { tasks: [{ key: "marketing", enabled: true }] });
});

describe("Clone recording", () => {
  it("the agency makes a link; only the hash is kept and the client cannot see recordings", async () => {
    const { item, token } = await link();
    expect(token).toMatch(/^[0-9a-f]{48}$/);
    expect(item).toMatchObject({ name: "Snehal", status: "waiting", files: [] });
    expect(JSON.stringify(w.db.tables.get("marketing_recordings"))).not.toContain(token);
    expect(JSON.stringify((await agency("GET", "")).body)).not.toContain("token_hash");
    expect((await asUser(w, "GET", `/api/w/${ws}/marketing/recordings`)).status).toBe(403);
    expect((await asUser(w, "POST", `/api/w/${ws}/marketing/recordings`, { name: "x" })).status).toBe(403);
  });

  it("nothing is uploaded or sent before consent", async () => {
    const { token } = await link();
    expect((await person(token, "GET", "session")).body).toMatchObject({ business: "Sample Travel", consented: false });
    expect((await send(token, "front")).status).toBe(403);
    expect((await person(token, "POST", "submit", {})).status).toBe(403);
    expect((await person(token, "POST", "consent", { name: "Snehal P", agree: false })).status).toBe(400);
    expect((await person(token, "POST", "consent", { name: "Snehal P", agree: true })).status).toBe(200);
    expect(w.db.tables.get("marketing_recordings")![0].consent_text).toContain("I, Snehal P,");
  });

  it("takes four files, then closes the link to changes", async () => {
    const { item, token } = await link();
    await person(token, "POST", "consent", { name: "Snehal P", agree: true });
    expect((await send(token, "video", "image/jpeg")).status).toBe(400);
    expect((await send(token, "passport")).status).toBe(400);
    expect((await person(token, "POST", "upload", { slot: "video", type: "video/webm", size: 60 * 1024 * 1024 })).status).toBe(400);
    await send(token, "front");
    expect((await person(token, "POST", "submit", {})).body.error).toContain("video with voice");
    await send(token, "front"); // retake replaces the first
    expect([...w.files.keys()].filter((p) => p.includes("/front-"))).toHaveLength(1);
    await all(token);
    expect((await person(token, "POST", "submit", {})).status).toBe(200);
    expect((await send(token, "front")).status).toBe(409);
    expect((await agency("POST", `/${item.id}/link`, {})).status).toBe(409);
    expect((await agency("GET", `/${item.id}/files`)).body.items.map((f: any) => f.slot).sort()).toEqual(["front", "left", "right", "video"]);
    expect((await agency("DELETE", `/${item.id}`)).status).toBe(200);
    expect(w.files.size).toBe(0);
    expect((await person(token, "GET", "session")).status).toBe(404);
  });

  it("refuses wrong, expired and replaced links, and a client without the module", async () => {
    const { item, token } = await link();
    expect((await person("0".repeat(48), "GET", "session")).status).toBe(404);
    expect((await person("", "GET", "session")).status).toBe(404);
    const again = (await agency("POST", `/${item.id}/link`, {})).body.token;
    expect((await person(token, "GET", "session")).status).toBe(404);
    expect((await person(again, "GET", "session")).status).toBe(200);
    w.db.updateWhere("marketing_recordings", { id: item.id }, { expires_at: "2020-01-01T00:00:00Z" });
    expect((await person(again, "GET", "session")).status).toBe(404);
    const other = (await link("Ravi")).token;
    await asAdmin(w, "PUT", `/admin/workspaces/${ws}/modules`, { tasks: [{ key: "marketing", enabled: false }] });
    expect((await person(other, "GET", "session")).status).toBe(404);
  });

  it("removes files when a link is abandoned or the client is deleted", async () => {
    const a = await link();
    await person(a.token, "POST", "consent", { name: "A", agree: true });
    await send(a.token, "front");
    expect(await sweepRecordings(w.db, vault())).toBe(0);
    expect(await sweepRecordings(w.db, vault(), new Date(Date.now() + 20 * 864e5))).toBe(1);
    expect(w.files.size).toBe(0);
    const b = await link();
    await person(b.token, "POST", "consent", { name: "B", agree: true });
    await send(b.token, "front");
    await asAdmin(w, "PATCH", `/admin/workspaces/${ws}`, { status: "closing" });
    await purgeClosed(w.db, new Date(Date.now() + 40 * 864e5), vault());
    expect(w.files.size).toBe(0);
  });

  it("serves the page with camera allowed, and only there", async () => {
    const page = await call(w, "GET", "/record");
    expect(page.status).toBe(200);
    expect(page.headers.get("Permissions-Policy")).toContain("camera=(self)");
    expect((await call(w, "GET", "/app")).headers.get("Permissions-Policy")).toContain("camera=()");
    expect((await call(w, "GET", "/record/console.js")).status).toBe(404);
  });

  it("talks to the private folder the way Supabase expects", async () => {
    const calls: string[] = [];
    const v = supabaseVault("https://x.supabase.co/", "svc", (async (url: string, init: any) => {
      calls.push(`${init.method} ${url}`);
      return new Response(JSON.stringify(url.includes("/upload/sign/") ? { url: "/object/upload/sign/marketing-private/a?token=t" } : url.includes("/list/") ? [{ name: "f.jpg", metadata: { size: 5 } }] : { signedURL: "/object/sign/marketing-private/a?token=t" }));
    }) as typeof fetch);
    expect(await v.signUpload("a")).toBe("https://x.supabase.co/storage/v1/object/upload/sign/marketing-private/a?token=t");
    expect(await v.list("w/r")).toEqual([{ path: "w/r/f.jpg", size: 5 }]);
    await v.remove(["w/r/f.jpg"]);
    expect(calls.at(-1)).toBe("DELETE https://x.supabase.co/storage/v1/object/marketing-private");
  });
});

describe("Recording quality checks", () => {
  const Q = (globalThis as any).TCAQuality;
  const good = { face: 140, around: 130, glare: 0 };
  const keys = (l: object, sharp = 100) => Q.judgePicture({ ...good, ...l }, sharp).map((f: any) => f.key);

  it("names what is wrong with the picture", () => {
    expect(keys({})).toEqual([]);
    expect(keys({ face: 40 }, 2)).toEqual(["dark"]);
    expect(keys({ face: 230 })).toEqual(["bright"]);
    expect(keys({ face: 100, around: 190 })).toEqual(["backlit"]);
    expect(keys({ face: 75, around: 80 })).toEqual(["dim"]);
    expect(keys({}, 5)).toEqual(["blurry"]);
    expect(keys({}, 20)).toEqual(["soft"]);
  });

  it("measures a flat picture as blurred and a detailed one as sharp", () => {
    const px = (f: (x: number, y: number) => number) => Uint8ClampedArray.from({ length: 40 * 40 * 4 }, (_, i) => f(Math.floor(i / 4) % 40, Math.floor(i / 160)));
    expect(Q.sharpness(px(() => 120), 40, 40)).toBeLessThan(1);
    expect(Q.sharpness(px((x, y) => ((x + y) % 2 ? 200 : 60)), 40, 40)).toBeGreaterThan(1000);
    expect(Math.round(Q.light(px(() => 100), 40, 40).face)).toBe(100);
  });

  it("judges the room before recording and the voice while recording", () => {
    const level = (db: number) => Array(40).fill(db);
    expect(Q.judgeSound(level(-30), 0, false)[0].key).toBe("noisy");
    expect(Q.judgeSound(level(-60), 0, false)).toEqual([]);
    expect(Q.judgeSound(level(-50), 0, true)[0].key).toBe("quiet");
    expect(Q.judgeSound(level(-20), 0.5, true)[0].key).toBe("loud");
    expect(Q.judgeSound(level(-20), 0, true)).toEqual([]);
  });

  it("tells the agency what was sent despite a warning, ignoring made-up notes", async () => {
    const { token } = await link();
    await person(token, "POST", "consent", { name: "Snehal P", agree: true });
    await person(token, "POST", "upload", { slot: "front", type: "image/jpeg", size: 10, notes: ["dim", "<b>", "toString", "dim"] });
    expect((await agency("GET", "")).body.items[0].quality).toEqual(["Face, straight: dim"]);
  });
});
