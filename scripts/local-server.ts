/// <reference types="node" />
// Local preview: the real Worker code with an in-memory database and sample
// data, so the dashboard and console can be opened in a browser without
// Supabase or Keystone. Run: npx vite-node scripts/local-server.ts
import { createServer } from "node:http";
import { handle } from "../src/index";
import { world, env, asAdmin, asKeystone, asUser, USER_ID } from "../test/kit";

const w = world();
const PORT = Number(process.env.PORT ?? 8788);

async function seed() {
  const ws = (await asAdmin(w, "POST", "/admin/workspaces", { slug: "traveleo", name: "Traveleo FZ LLC", plan: "scale", currency: "AED", timezone: "Asia/Dubai" })).body.workspace.id;
  await asAdmin(w, "POST", "/admin/workspaces", { slug: "mindhood", name: "Đe Pankaj Mindhood", plan: "internal" });
  const kem = (await asAdmin(w, "POST", "/admin/workspaces", { slug: "kemtech", name: "Kemtech Impex", plan: "scale" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/funnels/install`, { pack: "travel" });
  await asAdmin(w, "POST", `/admin/workspaces/${ws}/members`, { user_id: USER_ID, role: "owner", telegram_chat_id: "555" });
  const people: [string, string, string, string[]][] = [
    ["Rohit Kulkarni", "0501112222", "meta_lead", ["bali", "family"]],
    ["Ayesha Shaikh", "0502223333", "website", ["dubai"]],
    ["Joseph Mathew", "0503334444", "instagram_dm", ["honeymoon"]],
    ["Mehta family", "0504445555", "meta_lead", ["europe"]],
    ["Sara Khan", "0505556666", "referral", []],
    ["Vikram Rao", "0506667777", "website", ["bali"]],
  ];
  const ids: string[] = [];
  for (const [full_name, phone, source, tags] of people) ids.push((await asKeystone(w, "POST", `/keystone/w/${ws}/contacts/upsert`, { full_name, phone, source, tags })).body.contact.id);
  const enter = async (f: string, id: string) => (await asUser(w, "POST", `/api/w/${ws}/funnels/${f}/enter`, { record_id: id })).body.membership;
  const m = await Promise.all(ids.map((id) => enter("lead", id)));
  await asUser(w, "POST", `/api/w/${ws}/memberships/${m[1].id}/move`, { stage: "engaged" });
  await asUser(w, "POST", `/api/w/${ws}/memberships/${m[2].id}/move`, { stage: "engaged" });
  await asUser(w, "POST", `/api/w/${ws}/memberships/${m[3].id}/exit`, { event: "qualified" });
  await asUser(w, "POST", `/api/w/${ws}/memberships/${m[4].id}/exit`, { event: "not_ready" });
  await asKeystone(w, "POST", `/keystone/w/${ws}/approvals`, { kind: "Instagram post", title: "Bali 6N/7N winter offer carousel, 5 slides", body: "Scheduled for 7:30 pm if approved.", contact_id: ids[0] });
  await asKeystone(w, "POST", `/keystone/w/${ws}/approvals`, { kind: "Quote", title: "Mehta family, Dubai 5N, AED 7,850", contact_id: ids[3] });
  await asKeystone(w, "POST", `/keystone/w/${ws}/activities`, { contact_id: ids[0], kind: "call.completed", summary: "AI call: interested in Bali, call back Friday" });
  await asUser(w, "POST", `/api/w/${ws}/requests`, { title: "Add Umrah packages to the quote flow", details: "Same steps as Dubai." });
  await asAdmin(w, "POST", `/admin/workspaces/${kem}/members`, { user_id: "cccccccc-0000-4000-8000-000000000003", role: "owner" });
  w.failSends.on = true;
  await asAdmin(w, "POST", `/admin/workspaces/${kem}/funnels`, { key: "prospecting", name: "Prospecting", record_type: "company", kind: "main", stages: [{ key: "target", name: "Target", enter: "kemtech/research" }, { key: "researched", name: "Researched" }, { key: "meeting", name: "Meeting" }] });
  const co = (await asAdmin(w, "POST", `/admin/workspaces/${kem}/companies`, { name: "Acme Chemicals" })).body.item;
  await asAdmin(w, "POST", `/admin/workspaces/${kem}/funnels/prospecting/enter`, { record_id: co.id });
  for (const d of w.db.tables.get("dispatches") ?? []) if (d.status === "pending") Object.assign(d, { status: "failed", attempts: 4, last_error: "Keystone answered 503" });
  w.failSends.on = false;
}

await seed();
createServer(async (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const r = await handle(new Request(`http://localhost:${PORT}${req.url}`, { method: req.method, headers: req.headers as any, body: req.method === "GET" || req.method === "HEAD" ? undefined : body }), env, w.deps);
  const headers: Record<string, string> = {};
  r.headers.forEach((v, k) => (headers[k] = k === "content-security-policy" ? v.replace("connect-src 'self'", "connect-src 'self' http://localhost:*") : v));
  res.writeHead(r.status, headers);
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(PORT, () => console.log(`local preview on http://localhost:${PORT}/app and /console`));
