/**
 * Funnel definitions and the industry packs built from them. A definition is
 * plain JSON, so custom funnels made for one client can be saved back as
 * templates. Keystone paths use {ws} for the workspace slug.
 */
import type { Db, Row } from "./db";
import { ValidationError } from "./schema";

export interface StageDef {
  key: string;
  name: string;
  wait_hours?: number;
  enter?: string;
  wait?: string;
  exit?: string;
  /** Several steps per event, each with the app it uses (saved from the builder). */
  steps?: { event: "enter" | "wait" | "exit"; app?: string | null; label: string; path: string }[];
  /** Tasks created when a record enters this stage. {name} becomes the record's name. */
  checklist?: { title: string; due_hours?: number }[];
}

export interface FunnelDef {
  key: string;
  name: string;
  record_type: "contact" | "company" | "deal" | "order" | "ticket";
  kind?: "marketing" | "main" | "nurture" | "operations" | "support";
  stages: StageDef[];
  /** exit event → funnel key (and optional stage) it starts */
  links?: { exit_event: string; to: string; to_stage?: string }[];
}

const KEY = /^[a-z][a-z0-9_]{1,40}$/;
const PATH = /^[a-z0-9{][a-z0-9/_{}-]{1,80}$/;

export function checkDef(def: unknown): FunnelDef {
  const p: string[] = [];
  const d = def as FunnelDef;
  if (!d || typeof d !== "object") throw new ValidationError(["funnel must be an object"]);
  if (!KEY.test(d.key ?? "")) p.push("key must be lower-case letters, numbers and _");
  if (!d.name || typeof d.name !== "string") p.push("name is required");
  if (!["contact", "company", "deal", "order", "ticket"].includes(d.record_type)) p.push("record_type must be contact, company, deal, order or ticket");
  if (d.kind && !["marketing", "main", "nurture", "operations", "support"].includes(d.kind)) p.push("kind is not valid");
  if (!Array.isArray(d.stages) || !d.stages.length || d.stages.length > 20) p.push("stages: 1 to 20 needed");
  const seen = new Set<string>();
  for (const [i, s] of (d.stages ?? []).entries()) {
    if (!KEY.test(s?.key ?? "")) p.push(`stage ${i + 1}: key is not valid`);
    if (seen.has(s?.key)) p.push(`stage ${s.key} appears twice`);
    seen.add(s?.key);
    if (!s?.name) p.push(`stage ${i + 1}: name is required`);
    if (s?.wait_hours !== undefined && !(typeof s.wait_hours === "number" && s.wait_hours > 0 && s.wait_hours <= 24 * 90)) p.push(`stage ${s.key}: wait_hours must be between 0 and 2160`);
    for (const ev of ["enter", "wait", "exit"] as const) if (s?.[ev] !== undefined && !PATH.test(s[ev]!)) p.push(`stage ${s.key}: ${ev} path is not valid`);
    if (s?.wait && !s.wait_hours) p.push(`stage ${s.key}: a wait automation needs wait_hours`);
    if (s?.checklist !== undefined) {
      if (!Array.isArray(s.checklist) || s.checklist.length > 15) p.push(`stage ${s.key}: checklist must be a list of up to 15 items`);
      else for (const t of s.checklist) {
        if (!t || typeof t.title !== "string" || !t.title.trim() || t.title.length > 200) p.push(`stage ${s.key}: each checklist item needs a title (up to 200 characters)`);
        if (t?.due_hours !== undefined && !(typeof t.due_hours === "number" && t.due_hours > 0 && t.due_hours <= 24 * 90)) p.push(`stage ${s.key}: due_hours must be between 0 and 2160`);
      }
    }
  }
  for (const l of d.links ?? []) {
    if (!KEY.test(l?.exit_event ?? "") || !KEY.test(l?.to ?? "")) p.push("each link needs exit_event and to");
  }
  if (p.length) throw new ValidationError(p);
  return d;
}

/** "{ws}/quote-followup" → "Quote followup" (a readable default the builder can rename). */
const stepLabel = (path: string) => {
  const t = path.split("/").pop()!.replace(/[-_]+/g, " ").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** Creates funnels (skipping keys that already exist), then their links. */
export async function installFunnels(db: Db, workspace: Row, defs: FunnelDef[], opts: { status?: "draft" | "live" } = {}): Promise<{ created: string[]; skipped: string[]; links: number }> {
  const ws = workspace.id;
  const created: string[] = [];
  const skipped: string[] = [];
  defs.forEach(checkDef);
  const existing = await db.select("funnels", { workspace_id: ws });
  const ids = new Map<string, string>(existing.map((f) => [f.key, f.id]));
  let pos = existing.length;
  for (const d of defs) {
    if (ids.has(d.key)) {
      skipped.push(d.key);
      continue;
    }
    const f = await db.insert("funnels", { workspace_id: ws, key: d.key, name: d.name, record_type: d.record_type, kind: d.kind ?? "main", position: pos++, status: opts.status ?? "live" });
    ids.set(d.key, f.id);
    for (const [i, s] of d.stages.entries()) {
      const st = await db.insert("funnel_stages", { workspace_id: ws, funnel_id: f.id, key: s.key, name: s.name, position: i, wait_hours: s.wait_hours ?? null, checklist: (s.checklist ?? []).map((t) => ({ title: t.title.trim(), due_hours: t.due_hours ?? null })) });
      if (s.steps?.length) {
        for (const [j, x] of s.steps.entries()) {
          await db.insert("stage_automations", { workspace_id: ws, stage_id: st.id, event: x.event, keystone_path: x.path.replace(/\{ws\}/g, workspace.slug), label: x.label, app: x.app ?? null, position: j, active: true });
        }
      } else {
        for (const ev of ["enter", "wait", "exit"] as const) {
          const path = s[ev];
          if (path) await db.insert("stage_automations", { workspace_id: ws, stage_id: st.id, event: ev, keystone_path: path.replace(/\{ws\}/g, workspace.slug), label: stepLabel(path), active: true, position: 0 });
        }
      }
    }
    created.push(d.key);
  }
  let links = 0;
  for (const d of defs) {
    if (!created.includes(d.key)) continue;
    for (const l of d.links ?? []) {
      const to = ids.get(l.to);
      if (!to) {
        if (opts.status === "draft") continue; // a single template: links to funnels this workspace doesn't have are dropped
        throw new ValidationError([`${d.key}: linked funnel ${l.to} does not exist`]);
      }
      await db.insert("funnel_links", { workspace_id: ws, from_funnel_id: ids.get(d.key), exit_event: l.exit_event, to_funnel_id: to, to_stage_key: l.to_stage ?? null });
      links++;
    }
  }
  return { created, skipped, links };
}

const nurture: FunnelDef = {
  key: "nurture",
  name: "Lead nurture",
  record_type: "contact",
  kind: "nurture",
  stages: [
    { key: "cooling", name: "Cooling", wait_hours: 72, wait: "{ws}/nurture-educate" },
    { key: "educate", name: "Educate", enter: "{ws}/nurture-educate", wait_hours: 168, wait: "{ws}/nurture-reengage" },
    { key: "reengage", name: "Re-engage", enter: "{ws}/nurture-reengage" },
  ],
  links: [{ exit_event: "buying_signal", to: "sales" }],
};

const retention = (name = "Retention"): FunnelDef => ({
  key: "retention",
  name,
  record_type: "contact",
  kind: "main",
  stages: [
    { key: "review", name: "Review", enter: "{ws}/review-request" },
    { key: "referral", name: "Referral", enter: "{ws}/referral-offer" },
    { key: "repeat", name: "Repeat" },
  ],
  links: [{ exit_event: "repeat", to: "sales" }],
});

export const PACKS: Record<string, { name: string; funnels: FunnelDef[] }> = {
  travel: {
    name: "Travel agency pack",
    funnels: [
      {
        key: "lead",
        name: "Lead",
        record_type: "contact",
        stages: [
          { key: "captured", name: "Captured", enter: "{ws}/lead-welcome" },
          { key: "engaged", name: "Engaged", wait_hours: 48, wait: "{ws}/ai-call-followup" },
          { key: "qualified", name: "Qualified" },
        ],
        links: [
          { exit_event: "qualified", to: "sales" },
          { exit_event: "not_ready", to: "nurture" },
        ],
      },
      nurture,
      {
        key: "sales",
        name: "Sales",
        record_type: "deal",
        stages: [
          { key: "enquiry", name: "Enquiry", enter: "{ws}/itinerary-draft" },
          { key: "quote_sent", name: "Quote sent", enter: "{ws}/quote-send", wait_hours: 24, wait: "{ws}/quote-followup" },
          { key: "booked", name: "Booked", enter: "{ws}/payment-link" },
        ],
        links: [
          { exit_event: "won", to: "delivery" },
          { exit_event: "won", to: "booking_fulfilment" },
          { exit_event: "lost", to: "nurture" },
        ],
      },
      {
        key: "delivery",
        name: "Delivery",
        record_type: "order",
        stages: [
          { key: "paid", name: "Paid", enter: "{ws}/receipt-invoice" },
          { key: "docs_ready", name: "Docs ready" },
          { key: "trip_done", name: "Trip done" },
        ],
        links: [{ exit_event: "complete", to: "retention" }],
      },
      {
        key: "booking_fulfilment",
        name: "Booking fulfilment",
        record_type: "order",
        kind: "operations",
        stages: [
          { key: "booked", name: "Booked" },
          { key: "vendor_confirmations", name: "Vendor confirmations", enter: "{ws}/vendor-request", wait_hours: 24, wait: "{ws}/vendor-reminder" },
          { key: "visa_docs", name: "Visa / docs", enter: "{ws}/docs-checklist", wait_hours: 48, wait: "{ws}/docs-reminder" },
          { key: "tickets_issued", name: "Tickets issued", enter: "{ws}/send-tickets" },
          { key: "travelling", name: "Travelling", enter: "{ws}/bon-voyage" },
          { key: "closed", name: "Closed" },
        ],
      },
      retention(),
    ],
  },
  coach: {
    name: "Coach / trainer pack",
    funnels: [
      {
        key: "lead",
        name: "Workshop lead",
        record_type: "contact",
        stages: [
          { key: "registered", name: "Registered", enter: "{ws}/registration-confirm" },
          { key: "paid", name: "Paid", enter: "{ws}/zoom-link" },
          { key: "attended", name: "Attended", enter: "{ws}/post-workshop" },
        ],
        links: [
          { exit_event: "qualified", to: "sales" },
          { exit_event: "not_ready", to: "nurture" },
          { exit_event: "no_show", to: "nurture" },
        ],
      },
      nurture,
      {
        key: "sales",
        name: "High-ticket sales",
        record_type: "deal",
        stages: [
          { key: "discovery_call", name: "Discovery call", enter: "{ws}/call-booking" },
          { key: "proposal", name: "Proposal", wait_hours: 48, wait: "{ws}/proposal-followup" },
          { key: "enrolled", name: "Enrolled", enter: "{ws}/payment-link" },
        ],
        links: [
          { exit_event: "won", to: "delivery" },
          { exit_event: "lost", to: "nurture" },
        ],
      },
      {
        key: "delivery",
        name: "Program delivery",
        record_type: "order",
        stages: [
          { key: "onboarding", name: "Onboarding", enter: "{ws}/program-welcome" },
          { key: "in_program", name: "In program" },
          { key: "completed", name: "Completed" },
        ],
        links: [{ exit_event: "complete", to: "retention" }],
      },
      retention("Renewal"),
    ],
  },
  agency: {
    name: "Agency / services pack",
    funnels: [
      {
        key: "lead",
        name: "Prospects",
        record_type: "contact",
        stages: [
          { key: "identified", name: "Identified" },
          { key: "contacted", name: "Contacted", enter: "{ws}/first-touch", wait_hours: 72, wait: "{ws}/first-touch-followup" },
          { key: "replied", name: "Replied", enter: "{ws}/reply-alert" },
        ],
        links: [
          { exit_event: "qualified", to: "sales" },
          { exit_event: "not_ready", to: "nurture" },
        ],
      },
      nurture,
      {
        key: "sales",
        name: "Agency sales",
        record_type: "deal",
        stages: [
          { key: "discovery_call", name: "Discovery call", enter: "{ws}/call-booking" },
          { key: "proposal", name: "Proposal sent", wait_hours: 72, wait: "{ws}/proposal-followup" },
          { key: "signed", name: "Signed", enter: "{ws}/setup-invoice" },
        ],
        links: [
          { exit_event: "won", to: "delivery" },
          { exit_event: "lost", to: "nurture" },
        ],
      },
      {
        key: "delivery",
        name: "Client onboarding",
        record_type: "order",
        stages: [
          { key: "kickoff", name: "Kickoff", enter: "{ws}/kickoff-checklist" },
          { key: "build", name: "Build" },
          { key: "testing", name: "Testing with client" },
          { key: "live", name: "Live", enter: "{ws}/go-live-note" },
        ],
        links: [{ exit_event: "complete", to: "retention" }],
      },
      retention("Retainer renewal"),
    ],
  },
  trading: {
    name: "Trading / export pack (B2B)",
    funnels: [
      {
        key: "lead",
        name: "Prospecting",
        record_type: "company",
        stages: [
          { key: "target", name: "Target" },
          { key: "researched", name: "Researched", enter: "{ws}/company-research" },
          { key: "approach_drafted", name: "Approach drafted", enter: "{ws}/outreach-draft" },
          { key: "contacted", name: "Contacted", wait_hours: 96, wait: "{ws}/outreach-followup" },
          {
            key: "meeting",
            name: "Meeting",
            enter: "{ws}/meeting-booking",
            checklist: [
              { title: "Send the meeting agenda to {name}", due_hours: 4 },
              { title: "Prepare product list and prices for {name}", due_hours: 24 },
            ],
          },
        ],
        links: [
          { exit_event: "interested", to: "sales" },
          { exit_event: "not_now", to: "nurture" },
        ],
      },
      {
        key: "nurture",
        name: "Account nurture",
        record_type: "company",
        kind: "nurture",
        stages: [
          { key: "cooling", name: "Cooling", wait_hours: 720, wait: "{ws}/account-checkin" },
          { key: "reengage", name: "Re-engage", enter: "{ws}/account-reengage" },
        ],
        links: [{ exit_event: "buying_signal", to: "sales" }],
      },
      {
        key: "sales",
        name: "B2B sales",
        record_type: "deal",
        stages: [
          {
            key: "rfq",
            name: "RFQ received",
            enter: "{ws}/rfq-received",
            checklist: [
              { title: "Check specs, quantity and delivery terms for {name}", due_hours: 24 },
              { title: "Get production / supplier cost for {name}", due_hours: 48 },
            ],
          },
          { key: "quotation", name: "Quotation sent", enter: "{ws}/quotation-send", wait_hours: 72, wait: "{ws}/quotation-followup" },
          { key: "negotiation", name: "Negotiation" },
          { key: "po_received", name: "PO received", enter: "{ws}/po-confirm" },
        ],
        links: [
          { exit_event: "won", to: "operations" },
          { exit_event: "lost", to: "nurture" },
        ],
      },
      {
        key: "operations",
        name: "Order fulfilment",
        record_type: "order",
        kind: "operations",
        stages: [
          { key: "production", name: "Production / sourcing", enter: "{ws}/production-start", checklist: [{ title: "Confirm production or supplier slot for {name}", due_hours: 24 }] },
          { key: "qc", name: "Quality check", checklist: [{ title: "Quality check, photos and test report for {name}", due_hours: 48 }] },
          {
            key: "dispatch",
            name: "Dispatch",
            enter: "{ws}/dispatch-notice",
            checklist: [
              { title: "Commercial invoice — {name}", due_hours: 24 },
              { title: "Packing list — {name}", due_hours: 24 },
              { title: "Certificate of origin — {name}", due_hours: 72 },
              { title: "Shipping bill — {name}", due_hours: 72 },
              { title: "Bill of lading / airway bill — {name}", due_hours: 120 },
              { title: "Insurance certificate — {name}", due_hours: 48 },
            ],
          },
          { key: "invoiced", name: "Invoiced", enter: "{ws}/invoice-send", wait_hours: 720, wait: "{ws}/payment-reminder" },
          { key: "paid", name: "Paid", enter: "{ws}/payment-receipt" },
        ],
        links: [{ exit_event: "complete", to: "retention" }],
      },
      {
        key: "retention",
        name: "Account care",
        record_type: "company",
        kind: "main",
        stages: [
          { key: "feedback", name: "Feedback", enter: "{ws}/order-feedback" },
          { key: "reorder", name: "Reorder due", wait_hours: 1440, wait: "{ws}/reorder-reminder" },
        ],
        links: [{ exit_event: "repeat", to: "sales" }],
      },
    ],
  },
};
