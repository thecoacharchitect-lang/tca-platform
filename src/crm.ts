/**
 * CRM logic shared by the client dashboard API and by Keystone automations.
 * Every call is scoped to one workspace.
 */
import { DbError, type Db, type Row } from "./db";
import { ACTIVITY_FIELDS, COUNTRY_CODE_BY_CURRENCY, ENTITIES, type Entity, validate, ValidationError } from "./schema";

export type Actor = "user" | "agency" | "automation" | "system";

export class NotFound extends Error {}

export class Crm {
  private countryCode?: string;

  constructor(
    private readonly db: Db,
    readonly workspaceId: string,
    private readonly actor: Actor = "user",
  ) {}

  /** The workspace row, or NotFound when it is not visible to this caller. */
  async workspace(): Promise<Row> {
    const [ws] = await this.db.select("workspaces", { id: this.workspaceId }, { limit: 1 });
    if (!ws) throw new NotFound("Workspace not found");
    return ws;
  }

  private async cc(): Promise<string> {
    if (!this.countryCode) this.countryCode = COUNTRY_CODE_BY_CURRENCY[(await this.workspace()).currency] ?? "91";
    return this.countryCode;
  }

  static entity(name: string): Entity {
    const e = ENTITIES[name];
    if (!e) throw new NotFound(`Unknown record type: ${name}`);
    return e;
  }

  async list(name: string, query: { limit?: number; offset?: number; filters?: Record<string, string> } = {}): Promise<Row[]> {
    const e = Crm.entity(name);
    const filters: Record<string, string> = { workspace_id: this.workspaceId };
    // Only exact filters on known fields (e.g. ?stage=quote_sent&status=open).
    for (const [k, v] of Object.entries(query.filters ?? {})) if (k in e.fields && e.fields[k].type !== "json") filters[k] = v;
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    return this.db.select(e.table, filters, { order: { column: "created_at" }, limit, offset: Math.max(query.offset ?? 0, 0) });
  }

  async get(name: string, id: string): Promise<Row> {
    const e = Crm.entity(name);
    const [row] = await this.db.select(e.table, { workspace_id: this.workspaceId, id }, { limit: 1 });
    if (!row) throw new NotFound("Record not found");
    return row;
  }

  async create(name: string, input: unknown): Promise<Row> {
    const e = Crm.entity(name);
    const data = validate(e.fields, input, { countryCode: await this.cc() });
    await this.checkLinks(data);
    const row = await this.db.insert(e.table, { ...data, workspace_id: this.workspaceId });
    const noun = e.noun ?? singular(name);
    const label = row.full_name ?? row.name ?? row.title ?? row.reference ?? (row.amount !== undefined ? `${row.currency} ${row.amount}` : "record");
    if (e.timelineKey) {
      await this.log({ [e.timelineKey]: row.id, ...this.parentLinks(row) }, `${noun}.created`, `${capital(noun)} added: ${label}`);
    } else if (e.logToParents && Object.keys(this.parentLinks(row)).length) {
      await this.log(this.parentLinks(row), `${noun}.${row.status ?? "created"}`, `${capital(noun)} ${row.status ?? "added"}: ${label}`, { [`${noun}_id`]: row.id });
    }
    await this.afterStatus(name, row, null);
    return row;
  }

  async update(name: string, id: string, input: unknown): Promise<Row> {
    const e = Crm.entity(name);
    const patch = validate(e.fields, input, { partial: true, countryCode: await this.cc() });
    if (!Object.keys(patch).length) throw new ValidationError(["nothing to change"]);
    await this.checkLinks(patch);
    const before = e.stageField || "status" in patch ? await this.get(name, id) : null;
    const row = await this.db.update(e.table, this.workspaceId, id, patch);
    if (!row) throw new NotFound("Record not found");
    if (before && e.logToParents && "status" in patch && before.status !== row.status && Object.keys(this.parentLinks(row)).length) {
      const noun = e.noun ?? singular(name);
      const label = row.title ?? (row.amount !== undefined ? `${row.currency} ${row.amount}` : "");
      await this.log(this.parentLinks(row), `${noun}.${row.status}`, `${capital(noun)} ${String(row.status).replace(/_/g, " ")}: ${label}`, { [`${noun}_id`]: row.id, from: before.status });
    }
    if (before) await this.afterStatus(name, row, before);
    if (before && e.timelineKey) {
      const links = { [e.timelineKey]: row.id, ...this.parentLinks(row) };
      const sf = e.stageField;
      if (sf && sf in patch && before[sf] !== row[sf]) {
        await this.log(links, `${singular(name)}.stage_changed`, `Moved from ${before[sf]} to ${row[sf]}`, { from: before[sf], to: row[sf] });
      }
      if ("status" in patch && before.status !== row.status) {
        await this.log(links, `${singular(name)}.${row.status}`, `${capital(singular(name))} marked ${row.status}`, { from: before.status, to: row.status });
      }
    }
    return row;
  }

  async remove(name: string, id: string): Promise<void> {
    const e = Crm.entity(name);
    if (!(await this.db.remove(e.table, this.workspaceId, id))) throw new NotFound("Record not found");
  }

  /**
   * Adds a contact, or merges into the one that already has this email or phone.
   * Merging only fills gaps: it never overwrites what the workspace already knows.
   */
  async upsertContact(input: unknown): Promise<{ contact: Row; merged: boolean }> {
    const e = Crm.entity("contacts");
    const data = validate(e.fields, input, { countryCode: await this.cc() });
    if (!data.email && !data.phone) throw new ValidationError(["email or phone is required to match a contact"]);
    const existing = await this.findContact(data.email as string | undefined, data.phone as string | undefined);
    if (!existing) {
      try {
        return { contact: await this.create("contacts", input), merged: false };
      } catch (err) {
        // Someone added the same person a moment ago: merge into theirs instead.
        if (!(err instanceof DbError && err.status === 409)) throw err;
        const again = await this.findContact(data.email as string | undefined, data.phone as string | undefined);
        if (!again) throw err;
        return this.mergeInto(again, data);
      }
    }
    return this.mergeInto(existing, data);
  }

  /** Adds a company, or returns the one with the same website domain or name. */
  async upsertCompany(input: unknown): Promise<{ company: Row; merged: boolean }> {
    const e = Crm.entity("companies");
    const data = validate(e.fields, input);
    const domain = companyDomain(data.website as string | undefined);
    const all = await this.db.select("companies", { workspace_id: this.workspaceId }, { limit: 5000 });
    const name = String(data.name).trim().toLowerCase();
    const found = (domain && all.find((c) => companyDomain(c.website) === domain)) || all.find((c) => String(c.name).trim().toLowerCase() === name);
    if (!found) return { company: await this.create("companies", input), merged: false };
    const patch: Row = {};
    for (const [k, v] of Object.entries(data)) {
      if (k === "custom") { const m = { ...(v as Row), ...(found.custom ?? {}) }; if (JSON.stringify(m) !== JSON.stringify(found.custom ?? {})) patch.custom = m; }
      else if (k !== "name" && (found[k] === null || found[k] === undefined || found[k] === "")) patch[k] = v;
    }
    return { company: Object.keys(patch).length ? await this.update("companies", found.id, patch) : found, merged: true };
  }

  private async mergeInto(existing: Row, data: Record<string, unknown>): Promise<{ contact: Row; merged: boolean }> {
    const patch: Row = {};
    for (const [k, v] of Object.entries(data)) {
      if (k === "tags") {
        const tags = [...new Set([...(existing.tags ?? []), ...(v as string[])])];
        if (tags.length !== (existing.tags ?? []).length) patch.tags = tags;
      } else if (k === "score") {
        if ((v as number) > (existing.score ?? 0)) patch.score = v;
      } else if (k === "custom") {
        const merged = { ...(v as Row), ...(existing.custom ?? {}) };
        if (Object.keys(merged).length !== Object.keys(existing.custom ?? {}).length) patch.custom = merged;
      } else if (existing[k] === null || existing[k] === undefined || existing[k] === "") {
        patch[k] = v;
      }
    }
    const contact = Object.keys(patch).length ? (await this.db.update("contacts", this.workspaceId, existing.id, patch)) ?? existing : existing;
    await this.log(
      { contact_id: existing.id },
      "contact.seen_again",
      `Came in again${data.source ? ` from ${data.source}` : ""}`,
      { source: data.source ?? null, filled: Object.keys(patch) },
    );
    return { contact, merged: true };
  }

  private async findContact(email?: string, phone?: string): Promise<Row | null> {
    if (email) {
      const byEmail = await this.db.findByEmail("contacts", this.workspaceId, email);
      if (byEmail) return byEmail;
    }
    if (phone) {
      const [byPhone] = await this.db.select("contacts", { workspace_id: this.workspaceId, phone }, { limit: 1 });
      if (byPhone) return byPhone;
    }
    return null;
  }

  /** Adds an entry to the timeline (people and Keystone automations). */
  async addActivity(input: unknown): Promise<Row> {
    const data = validate(ACTIVITY_FIELDS, input);
    if (!/^[a-z][a-z0-9_.]{1,40}$/.test(String(data.kind))) throw new ValidationError(["kind must look like message.sent"]);
    if (!data.contact_id && !data.company_id && !data.deal_id && !data.order_id) {
      throw new ValidationError(["link the entry to a contact, company, deal or order"]);
    }
    await this.checkLinks(data);
    return this.db.insert("activities", { ...data, workspace_id: this.workspaceId, actor: this.actor });
  }

  async timeline(name: string, id: string, limit = 100): Promise<Row[]> {
    const e = Crm.entity(name);
    if (!e.timelineKey) throw new NotFound(`${name} have no timeline`);
    await this.get(name, id);
    return this.db.select(
      "activities",
      { workspace_id: this.workspaceId, [e.timelineKey]: id },
      { order: { column: "occurred_at" }, limit: Math.min(Math.max(limit, 1), 500) },
    );
  }

  private async log(links: Row, kind: string, summary: string, payload: Row = {}): Promise<void> {
    await this.db.insert("activities", { workspace_id: this.workspaceId, ...links, kind, summary, payload, actor: this.actor });
  }

  /** A deal's contact and an order's deal/contact also get the entry on their timelines. */
  private parentLinks(row: Row): Row {
    const links: Row = {};
    for (const k of ["contact_id", "company_id", "deal_id", "order_id"]) if (row[k]) links[k] = row[k];
    return links;
  }

  /** A paid payment marks its quote accepted. */
  private async afterStatus(name: string, row: Row, before: Row | null): Promise<void> {
    if (name === "payments" && row.status === "paid" && before?.status !== "paid" && row.quote_id) {
      await this.db.updateWhere("quotes", { workspace_id: this.workspaceId, id: row.quote_id }, { status: "accepted" });
    }
  }

  /** Records a provider payment once: the same provider reference twice returns the first one. */
  async recordPayment(input: unknown): Promise<{ payment: Row; duplicate: boolean }> {
    const data = validate(Crm.entity("payments").fields, input);
    if (data.provider && data.provider_ref) {
      const [existing] = await this.db.select("payments", { workspace_id: this.workspaceId, provider: String(data.provider), provider_ref: String(data.provider_ref) }, { limit: 1 });
      if (existing) {
        if (data.status && data.status !== existing.status) return { payment: await this.update("payments", existing.id, { status: data.status, ...(data.paid_at ? { paid_at: data.paid_at } : {}) }), duplicate: true };
        return { payment: existing, duplicate: true };
      }
    }
    if (data.status === "paid" && !data.paid_at) (input as Row).paid_at = new Date().toISOString();
    try {
      return { payment: await this.create("payments", input), duplicate: false };
    } catch (err) {
      if (err instanceof DbError && err.status === 409 && data.provider_ref) {
        const [existing] = await this.db.select("payments", { workspace_id: this.workspaceId, provider: String(data.provider), provider_ref: String(data.provider_ref) }, { limit: 1 });
        if (existing) return { payment: existing, duplicate: true };
      }
      throw err;
    }
  }

  /** Linked records must exist in the same workspace (stops cross-workspace links). */
  private async checkLinks(data: Record<string, unknown>): Promise<void> {
    const links: [string, string][] = [
      ["contact_id", "contacts"],
      ["company_id", "companies"],
      ["deal_id", "deals"],
      ["order_id", "orders"],
    ];
    if (typeof data.quote_id === "string") links.push(["quote_id", "quotes"]);
    for (const [col, table] of links) {
      const v = data[col];
      if (typeof v !== "string") continue;
      const [hit] = await this.db.select(table, { workspace_id: this.workspaceId, id: v }, { limit: 1 });
      if (!hit) throw new ValidationError([`${col} does not match a record in this workspace`]);
    }
  }
}

const singular = (name: string) => name.replace(/ies$/, "y").replace(/s$/, "");
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "https://www.example-exports.com/about" → "example-exports.com" */
export function companyDomain(website?: string | null): string | null {
  if (!website) return null;
  const m = String(website).trim().toLowerCase().match(/^(?:https?:\/\/)?(?:www\.)?([^/?#\s]+)/);
  return m ? m[1] : null;
}
