/**
 * Approvals: Keystone asks ("approve this post / quote / campaign"), the
 * client decides in the dashboard or with one tap on Telegram, and the
 * decision goes back to Keystone so the work continues or stops.
 */
import type { Db, Row } from "./db";
import { NotFound } from "./crm";
import type { Outbox } from "./outbox";
import { validate, ValidationError, type Field } from "./schema";

export type Decision = "approved" | "rejected" | "changes_requested";

export interface ApprovalNotifier {
  approvalCreated(approval: Row): Promise<void>;
}

const FIELDS: Record<string, Field> = {
  kind: { type: "string", required: true, max: 60 },
  title: { type: "string", required: true, max: 200 },
  body: { type: "text", max: 4000 },
  preview_url: { type: "string", max: 1000 },
  payload: { type: "json" },
  contact_id: { type: "uuid" },
  deal_id: { type: "uuid" },
  order_id: { type: "uuid" },
  callback_path: { type: "string", max: 80 },
};

export class Approvals {
  constructor(
    private readonly db: Db,
    readonly workspaceId: string,
    private readonly outbox?: Outbox,
    private readonly notifier?: ApprovalNotifier,
    /** Service-key database, for effects a client can't write themselves (publishing an approved funnel). */
    private readonly service?: Db,
  ) {}

  async list(status = "pending", limit = 50): Promise<Row[]> {
    const filters: Row = { workspace_id: this.workspaceId };
    if (status !== "all") filters.status = status;
    return this.db.select("approvals", filters, { order: { column: "created_at" }, limit: Math.min(Math.max(limit, 1), 200) });
  }

  /** Keystone (or the agency) asks for a decision. */
  async create(input: unknown): Promise<Row> {
    const data = validate(FIELDS, input);
    if (data.preview_url && !/^https:\/\//.test(String(data.preview_url))) throw new ValidationError(["preview_url must start with https://"]);
    if (data.callback_path && !/^[a-z0-9][a-z0-9/_-]{1,80}$/.test(String(data.callback_path))) throw new ValidationError(["callback_path is not valid"]);
    for (const [col, table] of [["contact_id", "contacts"], ["deal_id", "deals"], ["order_id", "orders"]] as const) {
      if (data[col] && !(await this.db.select(table, { workspace_id: this.workspaceId, id: String(data[col]) }, { limit: 1 })).length) {
        throw new ValidationError([`${col} does not match a record in this workspace`]);
      }
    }
    const row = await this.db.insert("approvals", { ...data, workspace_id: this.workspaceId, status: "pending" });
    if (this.notifier) await this.notifier.approvalCreated(row);
    return row;
  }

  /** Records a decision once; a second decision on the same approval is refused. */
  async decide(id: string, decision: Decision, opts: { note?: string; userId?: string | null; via: "dashboard" | "telegram" }): Promise<Row> {
    if (!["approved", "rejected", "changes_requested"].includes(decision)) throw new ValidationError(["decision must be approved, rejected or changes_requested"]);
    const note = opts.note?.toString().trim().slice(0, 2000) || null;
    if (decision === "changes_requested" && !note && opts.via === "dashboard") throw new ValidationError(["say what should change"]);
    const [current] = await this.db.select("approvals", { workspace_id: this.workspaceId, id }, { limit: 1 });
    if (!current) throw new NotFound("Approval not found");
    if (current.status !== "pending") throw new ValidationError([`already ${current.status.replace("_", " ")}`]);
    const [row] = await this.db.updateWhere(
      "approvals",
      { workspace_id: this.workspaceId, id, status: "pending" },
      { status: decision, note, decided_by: opts.userId ?? null, decided_via: opts.via, decided_at: new Date().toISOString() },
    );
    if (!row) throw new ValidationError(["already decided"]);
    // Content waiting on this approval follows the decision.
    const contentStatus = { approved: "approved", rejected: "rejected", changes_requested: "draft" }[decision];
    await this.db.updateWhere("content_items", { workspace_id: this.workspaceId, approval_id: row.id }, { status: contentStatus });
    const link: Row = {};
    for (const k of ["contact_id", "deal_id", "order_id"]) if (row[k]) link[k] = row[k];
    if (Object.keys(link).length) {
      await this.db.insert("activities", {
        workspace_id: this.workspaceId,
        ...link,
        kind: `approval.${decision}`,
        summary: `${row.title}: ${decision.replace("_", " ")}${note ? ` (${note})` : ""}`,
        payload: { approval_id: row.id, via: opts.via },
        actor: "user",
      });
    }
    // A new process the client approved goes live.
    if (row.kind === "funnel" && decision === "approved" && typeof row.payload?.funnel_key === "string") {
      await (this.service ?? this.db).updateWhere("funnels", { workspace_id: this.workspaceId, key: row.payload.funnel_key, status: "draft" }, { status: "live" });
    }
    if (row.callback_path && this.outbox) {
      await this.outbox.enqueue({
        workspaceId: this.workspaceId,
        kind: "approval",
        event: decision,
        path: row.callback_path,
        key: `approval:${row.id}`,
        payload: { workspace_id: this.workspaceId, approval_id: row.id, kind: row.kind, decision, note, payload: row.payload },
      });
    }
    return row;
  }

  /** A change note sent later (e.g. as a Telegram reply) is added to a changes_requested approval. */
  async addNote(id: string, note: string): Promise<Row | null> {
    const [row] = await this.db.updateWhere("approvals", { workspace_id: this.workspaceId, id, status: "changes_requested" }, { note: note.slice(0, 2000) });
    if (row?.callback_path && this.outbox) {
      await this.outbox.enqueue({
        workspaceId: this.workspaceId,
        kind: "approval",
        event: "change_note",
        path: row.callback_path,
        key: `approval-note:${row.id}:${Date.now()}`,
        payload: { workspace_id: this.workspaceId, approval_id: row.id, kind: row.kind, decision: "changes_requested", note: row.note, payload: row.payload },
      });
    }
    return row ?? null;
  }
}
