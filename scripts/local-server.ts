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
  const ws = (await asAdmin(w, "POST", "/admin/workspaces", { slug: "travelco", name: "Demo Travel Co", plan: "scale", currency: "AED", timezone: "Asia/Dubai" })).body.workspace.id;
  const mh = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "coachco", name: "Demo Coaching", plan: "internal", currency: "INR" }, pack: "coach" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${mh}/members`, { user_id: USER_ID, role: "owner" });
  await asAdmin(w, "POST", `/admin/workspaces/${mh}/import/contacts`, { funnel: "lead", tag: "workshop-dec", csv: "Name,Mobile,Email\nPriya Deshmukh,9822011111,priya@example.com\nAmit Joshi,9822022222,\nSneha Kale,9822033333,sneha@example.com\nRahul Pawar,9822044444," });
  const tca = (await asAdmin(w, "POST", "/admin/onboard", { workspace: { slug: "coach-architect", name: "The Coach Architect", plan: "internal", currency: "INR" }, pack: "agency" })).body.workspace.id;
  await asAdmin(w, "POST", `/admin/workspaces/${tca}/members`, { user_id: USER_ID, role: "owner" });
  await asAdmin(w, "POST", `/admin/workspaces/${tca}/import/contacts`, { funnel: "lead", csv: "Name,Email,Company\nArun Mehra,arun@example.com,Demo Exports\nSam Rao,sam@example.com,Demo Travel Co" });
  const kem = (await asAdmin(w, "POST", "/admin/workspaces", { slug: "exportco", name: "Demo Exports", plan: "scale" })).body.workspace.id;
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
  const deal = (w.db.tables.get("deals") ?? [])[0];
  const q = (await asKeystone(w, "POST", `/keystone/w/${ws}/quotes`, { title: "Mehta family · Dubai 5N", deal_id: deal?.id, contact_id: ids[3], currency: "AED", total: 7850, status: "sent", valid_until: "2026-12-31", document_url: "https://example.com/quote.pdf", payment_link_url: "https://example.com/pay" })).body.item;
  await asKeystone(w, "POST", `/keystone/w/${ws}/quotes`, { title: "Rohit · Bali 6N/7N", contact_id: ids[0], currency: "AED", total: 6598, status: "draft" });
  await asKeystone(w, "POST", `/keystone/w/${ws}/payments`, { amount: 2000, currency: "AED", status: "paid", provider: "razorpay", provider_ref: "pay_demo_1", quote_id: q.id, contact_id: ids[3] });
  const appr = (await asKeystone(w, "POST", `/keystone/w/${ws}/approvals`, { kind: "Instagram post", title: "Desert safari reel", callback_path: "travelco/post-decision" })).body.approval;
  await asKeystone(w, "POST", `/keystone/w/${ws}/content`, { channel: "instagram", title: "Desert safari reel", caption: "Sunset dunes, BBQ dinner, from AED 199.", scheduled_for: new Date(Date.now() + 2 * 864e5).toISOString(), status: "pending_approval", approval_id: appr.id });
  await asKeystone(w, "POST", `/keystone/w/${ws}/content`, { channel: "facebook", title: "Europe early-bird", caption: "Book by 31 Dec, save 12%.", scheduled_for: new Date(Date.now() + 4 * 864e5).toISOString(), status: "approved" });
  for (let i = 1; i <= 14; i++) {
    const day = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10);
    await asKeystone(w, "POST", `/keystone/w/${ws}/metrics`, [{ day, source: "meta_ads", spend: 300 + i * 10, currency: "AED", clicks: 200 + i * 7, leads: 5 + (i % 4) }]);
  }
  await asKeystone(w, "POST", `/keystone/w/${ws}/activities`, { contact_id: ids[1], kind: "call.completed", summary: "AI call: wants Dubai in March", payload: { outcome: "interested", minutes: 4 } });
  await asAdmin(w, "POST", `/admin/workspaces/${kem}/members`, { user_id: "cccccccc-0000-4000-8000-000000000003", role: "owner" });
  w.failSends.on = true;
  await asAdmin(w, "POST", `/admin/workspaces/${kem}/funnels/install`, { pack: "trading" });
  await asAdmin(w, "POST", `/admin/workspaces/${kem}/members`, { user_id: USER_ID, role: "owner" });
  const prospects: [string, string, string, [string, string, string][]][] = [
    ["Acme Chemicals", "acmechem.com", "USA", [["Daniel Ross", "daniel@acmechem.com", "Procurement manager"]]],
    ["Gulf Polymers LLC", "gulfpolymers.ae", "UAE", [["Omar Haddad", "omar@gulfpolymers.ae", "Purchase head"], ["Lina Saleh", "lina@gulfpolymers.ae", "Logistics"]]],
    ["Nordic Coatings AB", "nordiccoatings.se", "Sweden", [["Erik Lund", "erik@nordiccoatings.se", "Sourcing lead"]]],
  ];
  const pm: any[] = [];
  for (const [name, website, country, people] of prospects) pm.push((await asKeystone(w, "POST", `/keystone/w/${kem}/prospects`, { company: { name, website, country, industry: "Chemicals" }, people: people.map(([full_name, email, role]) => ({ full_name, email, role })) })).body.membership);
  await asKeystone(w, "POST", `/keystone/w/${kem}/memberships/${pm[1].id}/move`, { stage: "meeting" });
  await asKeystone(w, "POST", `/keystone/w/${kem}/memberships/${pm[2].id}/move`, { stage: "researched" });
  // Acme said yes: RFQ → PO → order → invoiced, part paid
  await asKeystone(w, "POST", `/keystone/w/${kem}/memberships/${pm[0].id}/exit`, { event: "interested" });
  const kd = (await asUser(w, "GET", `/api/w/${kem}/deals`)).body.items[0];
  await asKeystone(w, "PATCH", `/keystone/w/${kem}/deals/${kd.id}`, { value: 18500, currency: "USD" });
  const dm = (await asUser(w, "GET", `/api/w/${kem}/deals/${kd.id}/funnels`)).body.items.find((x: any) => x.status === "active");
  await asKeystone(w, "POST", `/keystone/w/${kem}/memberships/${dm.membership_id ?? dm.id}/exit`, { event: "won" });
  const ko = (await asUser(w, "GET", `/api/w/${kem}/orders`)).body.items[0];
  await asKeystone(w, "PATCH", `/keystone/w/${kem}/orders/${ko.id}`, { reference: "KI-2026-014" });
  const om = (await asUser(w, "GET", `/api/w/${kem}/orders/${ko.id}/funnels`)).body.items.find((x: any) => x.status === "active");
  await asKeystone(w, "POST", `/keystone/w/${kem}/memberships/${om.membership_id ?? om.id}/move`, { stage: "dispatch" });
  await asKeystone(w, "POST", `/keystone/w/${kem}/memberships/${om.membership_id ?? om.id}/move`, { stage: "invoiced" });
  await asKeystone(w, "POST", `/keystone/w/${kem}/payments`, { amount: 5000, currency: "USD", status: "paid", order_id: ko.id, provider: "bank", provider_ref: "UTR-ADV-1" });
  for (const d of w.db.tables.get("dispatches") ?? []) if (d.status === "pending") Object.assign(d, { status: "failed", attempts: 4, last_error: "Keystone answered 503" });
  w.failSends.on = false;
  // AGENCY_DEMO=1: you are agency staff in Demo Exports (account manager), not its owner.
  if (process.env.AGENCY_DEMO) await asAdmin(w, "POST", `/admin/workspaces/${kem}/members`, { user_id: USER_ID, role: "account_manager" });
}

// WORK_DEMO=1: Demo Exports also has the GST task switched on, with one task user (aaaaaaaa-…-0011).
async function seedWork() {
  const kem = (w.db.tables.get("workspaces") ?? []).find((x: any) => x.slug === "exportco")!.id;
  w.deps.findUser = async (_e: any, email: string) => (email === "accounts@exportco.in" ? "aaaaaaaa-0000-4000-8000-000000000011" : null);
  await asAdmin(w, "PUT", `/admin/workspaces/${kem}/modules`, { tasks: [{ key: "gst_recon" }] });
  await asUser(w, "POST", `/api/w/${kem}/team/users`, { email: "accounts@exportco.in", tasks: ["gst_recon"] });
}

await seed();
if (process.env.WORK_DEMO) await seedWork();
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
