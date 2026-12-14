// Contact import from a CSV (or rows already split by the page).
// Each row is matched by email or phone: new people are added, known people
// are merged (gaps filled, tags added, nothing overwritten).
import { Crm } from "./crm";
import { FunnelEngine } from "./funnels";
import { ValidationError } from "./schema";

type Row = Record<string, any>;

/** Rows per request. The page sends a bigger file in batches of this size. */
export const IMPORT_BATCH = 250;

/** Splits CSV text into rows of cells (quotes, doubled quotes, commas and line breaks inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const t = text.replace(/^﻿/, "");
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

/** Common header names people use, mapped to contact fields. */
const HEADERS: Record<string, string> = {
  name: "full_name", full_name: "full_name", fullname: "full_name", "full name": "full_name", "customer name": "full_name", "participant name": "full_name",
  email: "email", "email address": "email", "e-mail": "email", mail: "email",
  phone: "phone", mobile: "phone", "mobile number": "phone", "phone number": "phone", whatsapp: "phone", "whatsapp number": "phone", contact: "phone",
  source: "source", tags: "tags", tag: "tags", city: "city", notes: "notes",
};

/** Turns CSV rows into contact objects. Unknown columns go into `custom`. */
export function rowsToContacts(rows: string[][]): Row[] {
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[_]+/g, " ").replace(/\s+/g, " "));
  const field = head.map((h) => HEADERS[h] ?? HEADERS[h.replace(/ /g, "_")] ?? null);
  return rows.slice(1).map((cells) => {
    const c: Row = {};
    const custom: Row = {};
    cells.forEach((raw, i) => {
      const v = raw.trim();
      if (!v) return;
      const f = field[i];
      if (f === "tags") c.tags = v.split(/[;|]/).map((x) => x.trim()).filter(Boolean);
      else if (f === "city" || f === "notes") custom[f] = v;
      else if (f) c[f] = v;
      else if (head[i]) custom[head[i].slice(0, 40)] = v.slice(0, 500);
    });
    if (Object.keys(custom).length) c.custom = custom;
    return c;
  });
}

export interface ImportResult {
  created: number;
  merged: number;
  entered: number;
  failed: { row: number; problem: string }[];
}

/**
 * Adds or merges each contact. `rowOffset` keeps row numbers right across batches
 * (row 2 is the first line under the header). With `funnel`, each person also
 * enters that funnel's first stage (its first-stage automation runs for each one).
 */
export async function importContacts(crm: Crm, engine: FunnelEngine | null, contacts: Row[], opts: { tag?: string; source?: string; funnel?: string; rowOffset?: number } = {}): Promise<ImportResult> {
  if (!Array.isArray(contacts)) throw new ValidationError(["rows must be a list"]);
  if (contacts.length > IMPORT_BATCH) throw new ValidationError([`at most ${IMPORT_BATCH} rows per request; send the rest in another batch`]);
  const out: ImportResult = { created: 0, merged: 0, entered: 0, failed: [] };
  const start = (opts.rowOffset ?? 0) + 2;
  for (let i = 0; i < contacts.length; i++) {
    const input = { ...contacts[i] };
    if (opts.tag) input.tags = [...new Set([...(Array.isArray(input.tags) ? input.tags : []), opts.tag])];
    if (opts.source && !input.source) input.source = opts.source;
    if (!input.full_name && (input.email || input.phone)) input.full_name = String(input.email ?? input.phone).split("@")[0];
    try {
      const r = await crm.upsertContact(input);
      r.merged ? out.merged++ : out.created++;
      if (engine && opts.funnel) {
        try {
          await engine.enter(opts.funnel, r.contact.id);
          out.entered++;
        } catch (err) {
          if (!(err instanceof ValidationError) && !(err instanceof Error && /already|409/i.test(err.message))) throw err;
        }
      }
    } catch (err) {
      const problem = err instanceof ValidationError ? err.problems.join("; ") : err instanceof Error ? err.message : "could not add";
      out.failed.push({ row: start + i, problem });
    }
  }
  return out;
}
