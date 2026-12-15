/**
 * Database access. In production this talks to Supabase's REST API (PostgREST)
 * with the caller's own token, so row-level security decides what they see.
 * Tests use MemoryDb, which behaves the same for the calls the platform makes.
 */

export type Row = Record<string, any>;
export type Filters = Record<string, string | number | boolean>;

export interface ListOptions {
  order?: { column: string; ascending?: boolean };
  limit?: number;
  offset?: number;
}

export interface Db {
  select(table: string, filters: Filters, opts?: ListOptions): Promise<Row[]>;
  insert(table: string, row: Row): Promise<Row>;
  /** Updates one row by id inside a workspace. Null when no such row is visible. */
  update(table: string, workspaceId: string, id: string, patch: Row): Promise<Row | null>;
  remove(table: string, workspaceId: string, id: string): Promise<boolean>;
  /** Case-insensitive email match inside a workspace. */
  findByEmail(table: string, workspaceId: string, email: string): Promise<Row | null>;
  /** Rows whose `column` is one of `values` (at most 200), plus exact filters. */
  selectIn(table: string, filters: Filters, column: string, values: string[]): Promise<Row[]>;
  /** Updates rows matching all filters (e.g. id + status, so a stale update changes nothing). */
  updateWhere(table: string, filters: Filters, patch: Row): Promise<Row[]>;
  /** Contacts whose name, email or phone contains `q` (case-insensitive). */
  searchContacts(workspaceId: string, q: string, limit: number): Promise<Row[]>;
  /** How many rows match, without reading them. */
  count(table: string, filters: Filters): Promise<number>;
  /** Deletes rows matching all filters (agency/system only). */
  deleteWhere(table: string, filters: Filters): Promise<number>;
  /** Deletes rows whose `column` is earlier than `before` (retention clean-up, service only). */
  deleteBefore(table: string, column: string, before: string): Promise<number>;
}

/** Keeps search text to letters, digits and a few symbols, so it can't change the query. */
export const cleanSearch = (q: string) => q.toLowerCase().replace(/[^\p{L}\p{N}@.+\- ]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);

export class DbError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

/** Supabase PostgREST client. `bearer` is the user's token, or the service key for agency/Keystone calls. */
export class PostgrestDb implements Db {
  constructor(
    private readonly url: string,
    private readonly apiKey: string,
    private readonly bearer: string,
    private readonly fetcher: typeof fetch = (...a) => fetch(...a),
    private readonly schema: string = "tca",
  ) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      apikey: this.apiKey,
      Authorization: `Bearer ${this.bearer}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      // The platform's tables live in their own schema inside Keystone's Supabase project.
      "Accept-Profile": this.schema,
      "Content-Profile": this.schema,
      ...extra,
    };
  }

  private endpoint(table: string, params: URLSearchParams): string {
    const base = this.url.replace(/\/+$/, "");
    const qs = params.toString();
    return `${base}/rest/v1/${encodeURIComponent(table)}${qs ? `?${qs}` : ""}`;
  }

  private static filterParams(filters: Filters): URLSearchParams {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) p.append(k, `eq.${String(v)}`);
    return p;
  }

  private async send(method: string, url: string, body?: unknown, prefer?: string): Promise<Row[]> {
    const res = await this.fetcher(url, {
      method,
      headers: this.headers(prefer ? { Prefer: prefer } : {}),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) {
      let code: string | undefined;
      let message = `Database error ${res.status}`;
      try {
        const err = JSON.parse(text);
        code = err.code;
        if (err.message) message = err.message;
      } catch {
        /* not JSON */
      }
      // 23505 = unique violation, 42501 / PGRST301 = not allowed by row-level security.
      const status = code === "23505" ? 409 : code === "42501" ? 403 : res.status >= 500 ? 502 : res.status;
      throw new DbError(message, status, code);
    }
    return text ? (JSON.parse(text) as Row[]) : [];
  }

  async select(table: string, filters: Filters, opts: ListOptions = {}): Promise<Row[]> {
    const p = PostgrestDb.filterParams(filters);
    p.set("select", "*");
    if (opts.order) p.set("order", `${opts.order.column}.${opts.order.ascending ? "asc" : "desc"}`);
    if (opts.limit !== undefined) p.set("limit", String(opts.limit));
    if (opts.offset !== undefined) p.set("offset", String(opts.offset));
    return this.send("GET", this.endpoint(table, p));
  }

  async insert(table: string, row: Row): Promise<Row> {
    const rows = await this.send("POST", this.endpoint(table, new URLSearchParams()), row, "return=representation");
    if (!rows[0]) throw new DbError("Not allowed to add this record", 403);
    return rows[0];
  }

  async update(table: string, workspaceId: string, id: string, patch: Row): Promise<Row | null> {
    const p = PostgrestDb.filterParams({ id, workspace_id: workspaceId });
    const rows = await this.send("PATCH", this.endpoint(table, p), patch, "return=representation");
    return rows[0] ?? null;
  }

  async remove(table: string, workspaceId: string, id: string): Promise<boolean> {
    const p = PostgrestDb.filterParams({ id, workspace_id: workspaceId });
    const rows = await this.send("DELETE", this.endpoint(table, p), undefined, "return=representation");
    return rows.length > 0;
  }

  async findByEmail(table: string, workspaceId: string, email: string): Promise<Row | null> {
    const p = PostgrestDb.filterParams({ workspace_id: workspaceId });
    // ilike with every wildcard escaped is an exact, case-insensitive match.
    p.append("email", `ilike.${email.replace(/([\\%_])/g, "\\$1")}`);
    p.set("select", "*");
    p.set("limit", "1");
    const rows = await this.send("GET", this.endpoint(table, p));
    return rows[0] ?? null;
  }

  async selectIn(table: string, filters: Filters, column: string, values: string[]): Promise<Row[]> {
    if (!values.length) return [];
    if (values.some((v) => !/^[A-Za-z0-9_-]+$/.test(v))) throw new DbError("Bad id in list", 400);
    const p = PostgrestDb.filterParams(filters);
    p.append(column, `in.(${values.slice(0, 200).join(",")})`);
    p.set("select", "*");
    return this.send("GET", this.endpoint(table, p));
  }

  async updateWhere(table: string, filters: Filters, patch: Row): Promise<Row[]> {
    if (!Object.keys(filters).length) throw new DbError("Refusing an update without filters", 400);
    return this.send("PATCH", this.endpoint(table, PostgrestDb.filterParams(filters)), patch, "return=representation");
  }

  async searchContacts(workspaceId: string, q: string, limit: number): Promise<Row[]> {
    const term = cleanSearch(q);
    const p = PostgrestDb.filterParams({ workspace_id: workspaceId });
    if (term) p.append("search_text", `ilike.*${term.replace(/\s+/g, "*")}*`);
    p.set("select", "*");
    p.set("order", "created_at.desc");
    p.set("limit", String(Math.min(Math.max(limit, 1), 200)));
    return this.send("GET", this.endpoint("contacts", p));
  }

  async count(table: string, filters: Filters): Promise<number> {
    const p = PostgrestDb.filterParams(filters);
    p.set("select", "id");
    const res = await this.fetcher(this.endpoint(table, p), { method: "HEAD", headers: this.headers({ Prefer: "count=exact" }) });
    if (!res.ok) throw new DbError(`Database error ${res.status}`, res.status >= 500 ? 502 : res.status);
    const range = res.headers.get("Content-Range") ?? "";
    const n = Number(range.split("/")[1]);
    return Number.isFinite(n) ? n : 0;
  }

  async deleteBefore(table: string, column: string, before: string): Promise<number> {
    if (!/^[a-z_]+$/.test(column) || Number.isNaN(Date.parse(before))) throw new DbError("Bad retention filter", 400);
    const p = new URLSearchParams();
    p.append(column, `lt.${before}`);
    p.set("select", "id");
    const rows = await this.send("DELETE", this.endpoint(table, p), undefined, "return=representation");
    return Array.isArray(rows) ? rows.length : 0;
  }

  async deleteWhere(table: string, filters: Filters): Promise<number> {
    if (!Object.keys(filters).length) throw new DbError("Refusing a delete without filters", 400);
    const rows = await this.send("DELETE", this.endpoint(table, PostgrestDb.filterParams(filters)), undefined, "return=representation");
    return rows.length;
  }
}

/** In-memory database for tests. No row-level security: tests of access go through the route layer. */
export class MemoryDb implements Db {
  readonly tables = new Map<string, Row[]>();

  private t(table: string): Row[] {
    if (!this.tables.has(table)) this.tables.set(table, []);
    return this.tables.get(table)!;
  }

  private static matches(row: Row, filters: Filters): boolean {
    return Object.entries(filters).every(([k, v]) => String(row[k]) === String(v));
  }

  async select(table: string, filters: Filters, opts: ListOptions = {}): Promise<Row[]> {
    let rows = this.t(table).filter((r) => MemoryDb.matches(r, filters));
    if (opts.order) {
      const { column, ascending } = opts.order;
      rows = [...rows].sort((a, b) => (a[column] < b[column] ? -1 : a[column] > b[column] ? 1 : 0) * (ascending ? 1 : -1));
    }
    const start = opts.offset ?? 0;
    return rows.slice(start, opts.limit !== undefined ? start + opts.limit : undefined).map((r) => ({ ...r }));
  }

  async insert(table: string, row: Row): Promise<Row> {
    const now = new Date().toISOString();
    // Test-only defaults. In the real database client_can_edit defaults to false; tests start with it on
    // so older tests can act as hands-on clients, and the switch's own tests turn it off.
    const defaults: Row = table === "workspaces" ? { status: "active", client_can_edit: true } : {};
    const stored: Row = { id: crypto.randomUUID(), created_at: now, ...defaults, ...row };
    if (table !== "activities" && table !== "workspace_members") stored.updated_at = now;
    if (table === "activities" && !stored.occurred_at) stored.occurred_at = now;
    if (table === "dispatches" && this.t(table).some((r) => r.idempotency_key === stored.idempotency_key)) {
      throw new DbError("duplicate key value violates unique constraint", 409, "23505");
    }
    if (table === "funnel_memberships" && this.t(table).some((r) => r.funnel_id === stored.funnel_id && r.record_id === stored.record_id && r.status === "active" && (stored.status ?? "active") === "active")) {
      throw new DbError("duplicate key value violates unique constraint", 409, "23505");
    }
    if (table === "contacts") {
      const clash = this.t(table).find(
        (r) =>
          r.workspace_id === stored.workspace_id &&
          ((stored.email && r.email && String(r.email).toLowerCase() === String(stored.email).toLowerCase()) ||
            (stored.phone && r.phone === stored.phone)),
      );
      if (clash) throw new DbError("duplicate key value violates unique constraint", 409, "23505");
    }
    this.t(table).push(stored);
    return { ...stored };
  }

  async update(table: string, workspaceId: string, id: string, patch: Row): Promise<Row | null> {
    const row = this.t(table).find((r) => r.id === id && r.workspace_id === workspaceId);
    if (!row) return null;
    Object.assign(row, patch, { updated_at: new Date().toISOString() });
    return { ...row };
  }

  async remove(table: string, workspaceId: string, id: string): Promise<boolean> {
    const rows = this.t(table);
    const i = rows.findIndex((r) => r.id === id && r.workspace_id === workspaceId);
    if (i < 0) return false;
    rows.splice(i, 1);
    return true;
  }

  async findByEmail(table: string, workspaceId: string, email: string): Promise<Row | null> {
    const row = this.t(table).find(
      (r) => r.workspace_id === workspaceId && r.email && String(r.email).toLowerCase() === email.toLowerCase(),
    );
    return row ? { ...row } : null;
  }

  async selectIn(table: string, filters: Filters, column: string, values: string[]): Promise<Row[]> {
    const set = new Set(values.map(String));
    return this.t(table)
      .filter((r) => MemoryDb.matches(r, filters) && set.has(String(r[column])))
      .map((r) => ({ ...r }));
  }

  async searchContacts(workspaceId: string, q: string, limit: number): Promise<Row[]> {
    const parts = cleanSearch(q).split(/\s+/).filter(Boolean);
    return this.t("contacts")
      .filter((r) => r.workspace_id === workspaceId)
      .filter((r) => {
        const text = `${r.full_name ?? ""} ${r.email ?? ""} ${r.phone ?? ""}`.toLowerCase();
        let at = 0;
        for (const p of parts) {
          const i = text.indexOf(p, at);
          if (i < 0) return false;
          at = i + p.length;
        }
        return true;
      })
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }

  async count(table: string, filters: Filters): Promise<number> {
    return this.t(table).filter((r) => MemoryDb.matches(r, filters)).length;
  }

  async deleteBefore(table: string, column: string, before: string): Promise<number> {
    const rows = this.t(table);
    const keep = rows.filter((r) => !(r[column] && Date.parse(r[column]) < Date.parse(before)));
    this.tables.set(table, keep);
    return rows.length - keep.length;
  }

  async deleteWhere(table: string, filters: Filters): Promise<number> {
    const rows = this.t(table);
    const keep = rows.filter((r) => !MemoryDb.matches(r, filters));
    const n = rows.length - keep.length;
    this.tables.set(table, keep);
    return n;
  }

  async updateWhere(table: string, filters: Filters, patch: Row): Promise<Row[]> {
    const rows = this.t(table).filter((r) => MemoryDb.matches(r, filters));
    for (const r of rows) Object.assign(r, patch);
    return rows.map((r) => ({ ...r }));
  }
}
