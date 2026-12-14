/**
 * What each CRM record type accepts from the outside. Anything not listed is
 * rejected, so a client can never set workspace_id, id or timestamps.
 */

export type FieldType = "string" | "text" | "int" | "number" | "date" | "timestamp" | "uuid" | "json" | "tags" | "email" | "phone" | "currency";

export interface Field {
  type: FieldType;
  required?: boolean;
  oneOf?: readonly string[];
  max?: number;
  min?: number;
}

export interface Entity {
  table: string;
  fields: Record<string, Field>;
  /** Field that moves through stages (stage changes are written to the timeline). */
  stageField?: string;
  /** Timeline link column for this record type. */
  timelineKey?: "contact_id" | "company_id" | "deal_id" | "order_id";
}

const custom: Field = { type: "json" };

export const ENTITIES: Record<string, Entity> = {
  companies: {
    table: "companies",
    timelineKey: "company_id",
    fields: {
      name: { type: "string", required: true, max: 200 },
      website: { type: "string", max: 300 },
      industry: { type: "string", max: 100 },
      country: { type: "string", max: 100 },
      notes: { type: "text", max: 5000 },
      custom,
    },
  },
  contacts: {
    table: "contacts",
    timelineKey: "contact_id",
    fields: {
      full_name: { type: "string", required: true, max: 200 },
      company_id: { type: "uuid" },
      email: { type: "email" },
      phone: { type: "phone" },
      source: { type: "string", max: 100 },
      tags: { type: "tags" },
      score: { type: "int", min: 0, max: 100 },
      status: { type: "string", oneOf: ["active", "archived", "do_not_contact"] },
      owner_user_id: { type: "uuid" },
      custom,
    },
  },
  deals: {
    table: "deals",
    timelineKey: "deal_id",
    stageField: "stage",
    fields: {
      title: { type: "string", required: true, max: 200 },
      contact_id: { type: "uuid" },
      company_id: { type: "uuid" },
      value: { type: "number", min: 0 },
      currency: { type: "currency" },
      stage: { type: "string", max: 60 },
      status: { type: "string", oneOf: ["open", "won", "lost"] },
      expected_close: { type: "date" },
      custom,
    },
  },
  orders: {
    table: "orders",
    timelineKey: "order_id",
    stageField: "stage",
    fields: {
      contact_id: { type: "uuid" },
      deal_id: { type: "uuid" },
      reference: { type: "string", max: 100 },
      amount: { type: "number", min: 0 },
      currency: { type: "currency" },
      stage: { type: "string", max: 60 },
      status: { type: "string", oneOf: ["open", "complete", "cancelled"] },
      starts_on: { type: "date" },
      custom,
    },
  },
  tickets: {
    table: "tickets",
    fields: {
      subject: { type: "string", required: true, max: 300 },
      contact_id: { type: "uuid" },
      order_id: { type: "uuid" },
      priority: { type: "string", oneOf: ["low", "normal", "high"] },
      status: { type: "string", oneOf: ["open", "waiting", "resolved"] },
      custom,
    },
  },
  tasks: {
    table: "tasks",
    fields: {
      title: { type: "string", required: true, max: 300 },
      due_at: { type: "timestamp" },
      assignee_user_id: { type: "uuid" },
      status: { type: "string", oneOf: ["open", "done"] },
      related_type: { type: "string", oneOf: ["contact", "company", "deal", "order", "ticket"] },
      related_id: { type: "uuid" },
    },
  },
};

export const ACTIVITY_FIELDS: Record<string, Field> = {
  contact_id: { type: "uuid" },
  company_id: { type: "uuid" },
  deal_id: { type: "uuid" },
  order_id: { type: "uuid" },
  kind: { type: "string", required: true, max: 41 },
  summary: { type: "string", required: true, max: 500 },
  payload: { type: "json" },
  occurred_at: { type: "timestamp" },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export class ValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join("; "));
  }
}

/**
 * Normalises a phone number to +<country><number>. Ten-digit local numbers get
 * the workspace's default country code. Returns null when it can't be a phone.
 */
export function normalizePhone(raw: string, defaultCountryCode = "91"): string | null {
  let s = raw.trim().replace(/[\s\-().]/g, "");
  if (s.startsWith("00")) s = `+${s.slice(2)}`;
  if (!s.startsWith("+")) {
    s = s.replace(/^0+/, "");
    if (!/^\d+$/.test(s)) return null;
    s = s.length <= 10 ? `+${defaultCountryCode}${s}` : `+${s}`;
  }
  return /^\+[0-9]{8,15}$/.test(s) ? s : null;
}

export const normalizeEmail = (raw: string): string | null => {
  const e = raw.trim().toLowerCase();
  return EMAIL.test(e) && e.length <= 254 ? e : null;
};

function coerce(name: string, f: Field, v: unknown, ctx: { countryCode: string }, problems: string[]): unknown {
  if (v === null) {
    if (f.required) problems.push(`${name} is required`);
    return null;
  }
  const bad = (why: string) => {
    problems.push(`${name} ${why}`);
    return undefined;
  };
  switch (f.type) {
    case "string":
    case "text": {
      if (typeof v !== "string") return bad("must be text");
      const s = f.type === "string" ? v.trim() : v;
      if (f.required && !s) return bad("is required");
      if (f.max && s.length > f.max) return bad(`must be at most ${f.max} characters`);
      if (f.oneOf && !f.oneOf.includes(s)) return bad(`must be one of: ${f.oneOf.join(", ")}`);
      return s;
    }
    case "int":
    case "number": {
      const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
      if (typeof n !== "number" || !Number.isFinite(n)) return bad("must be a number");
      if (f.type === "int" && !Number.isInteger(n)) return bad("must be a whole number");
      if (f.min !== undefined && n < f.min) return bad(`must be at least ${f.min}`);
      if (f.max !== undefined && n > f.max) return bad(`must be at most ${f.max}`);
      return n;
    }
    case "date":
      return typeof v === "string" && DATE.test(v) && !Number.isNaN(Date.parse(v)) ? v : bad("must be a date (YYYY-MM-DD)");
    case "timestamp":
      return typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : bad("must be a date and time");
    case "uuid":
      return isUuid(v) ? v.toLowerCase() : bad("must be an id");
    case "json":
      return v && typeof v === "object" && !Array.isArray(v) ? v : bad("must be an object");
    case "tags": {
      if (!Array.isArray(v) || !v.every((t) => typeof t === "string")) return bad("must be a list of text");
      return [...new Set(v.map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 50);
    }
    case "email":
      return typeof v === "string" ? normalizeEmail(v) ?? bad("is not a valid email") : bad("must be text");
    case "phone":
      return typeof v === "string" ? normalizePhone(v, ctx.countryCode) ?? bad("is not a valid phone number") : bad("must be text");
    case "currency":
      return typeof v === "string" && /^[A-Za-z]{3}$/.test(v) ? v.toUpperCase() : bad("must be a 3-letter currency code");
  }
}

/** Checks and cleans input. `partial` is for updates: required fields may be missing. */
export function validate(
  fields: Record<string, Field>,
  input: unknown,
  opts: { partial?: boolean; countryCode?: string } = {},
): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ValidationError(["body must be a JSON object"]);
  const problems: string[] = [];
  const out: Record<string, unknown> = {};
  const ctx = { countryCode: opts.countryCode ?? "91" };
  for (const key of Object.keys(input)) if (!(key in fields)) problems.push(`${key} is not a field you can set`);
  for (const [name, f] of Object.entries(fields)) {
    const v = (input as Record<string, unknown>)[name];
    if (v === undefined) {
      if (f.required && !opts.partial) problems.push(`${name} is required`);
      continue;
    }
    const c = coerce(name, f, v, ctx, problems);
    if (c !== undefined) out[name] = c;
  }
  if (problems.length) throw new ValidationError(problems);
  return out;
}

/** Country calling code used for local phone numbers, from the workspace's currency. */
export const COUNTRY_CODE_BY_CURRENCY: Record<string, string> = {
  INR: "91",
  AED: "971",
  USD: "1",
  GBP: "44",
  SGD: "65",
  AUD: "61",
  SAR: "966",
};
