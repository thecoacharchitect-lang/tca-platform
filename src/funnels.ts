/**
 * The funnel engine. Every business process is a funnel of stages that a
 * record (contact, deal, order…) moves through. Each stage can start Keystone
 * scenarios when a record enters it, waits in it too long, or leaves it. Exit
 * events couple funnels: Qualified starts Sales, Lost goes back to Nurture,
 * Won starts Delivery and Operations together.
 */
import { DbError, type Db, type Row } from "./db";
import { NotFound, type Actor } from "./crm";
import { ValidationError } from "./schema";
import type { Outbox } from "./outbox";

export interface WaitTimers {
  /** Asks for fireWait(membershipId, stageId) at `dueAt`. */
  schedule(workspaceId: string, membershipId: string, stageId: string, dueAt: Date): Promise<void>;
}

export const RECORD_TABLES: Record<string, { table: string; link?: string; label: (r: Row) => string }> = {
  contact: { table: "contacts", link: "contact_id", label: (r) => r.full_name },
  company: { table: "companies", link: "company_id", label: (r) => r.name },
  deal: { table: "deals", link: "deal_id", label: (r) => r.title },
  order: { table: "orders", link: "order_id", label: (r) => r.reference ?? "Order" },
  ticket: { table: "tickets", label: (r) => r.subject },
};

/** A record may re-enter the same funnel at most this often (stops loops). */
export const LOOP_LIMIT = { entries: 2, days: 30 };
const MAX_CHAIN = 6;

interface Loaded {
  funnel: Row;
  stages: Row[];
  automations: Row[];
}

export class FunnelEngine {
  private cache = new Map<string, Loaded>();

  constructor(
    private readonly db: Db,
    private readonly outbox: Outbox,
    private readonly timers: WaitTimers,
    readonly workspaceId: string,
    private readonly actor: Actor = "user",
    private readonly now: () => Date = () => new Date(),
  ) {}

  // ── Reading ──

  private async loadBy(filter: Row): Promise<Loaded> {
    const [funnel] = await this.db.select("funnels", { workspace_id: this.workspaceId, ...filter }, { limit: 1 });
    if (!funnel) throw new NotFound("Funnel not found");
    const cached = this.cache.get(funnel.id);
    if (cached) return cached;
    const stages = await this.db.select("funnel_stages", { workspace_id: this.workspaceId, funnel_id: funnel.id }, { order: { column: "position", ascending: true } });
    const automations = stages.length
      ? await this.db.selectIn("stage_automations", { workspace_id: this.workspaceId, active: true }, "stage_id", stages.map((s) => s.id))
      : [];
    const loaded = { funnel, stages, automations };
    this.cache.set(funnel.id, loaded);
    return loaded;
  }

  load(key: string): Promise<Loaded> {
    return this.loadBy({ key });
  }

  /** Every funnel with how many records sit in each stage (the Journey view). */
  async overview(): Promise<Row[]> {
    const funnels = (await this.db.select("funnels", { workspace_id: this.workspaceId }, { order: { column: "position", ascending: true } })).filter((f) => f.status !== "draft");
    const out: Row[] = [];
    for (const f of funnels) {
      const { stages } = await this.loadBy({ id: f.id });
      const members = await this.db.select("funnel_memberships", { workspace_id: this.workspaceId, funnel_id: f.id, status: "active" }, { limit: 5000 });
      out.push({
        key: f.key,
        name: f.name,
        kind: f.kind,
        record_type: f.record_type,
        total: members.length,
        stages: stages.map((s) => ({ key: s.key, name: s.name, count: members.filter((m) => m.stage_id === s.id).length })),
      });
    }
    return out;
  }

  /** Stages with the records in them (the pipeline board). */
  async board(key: string): Promise<Row> {
    const { funnel, stages, automations } = await this.load(key);
    const members = await this.db.select("funnel_memberships", { workspace_id: this.workspaceId, funnel_id: funnel.id, status: "active" }, { order: { column: "stage_entered_at" }, limit: 1000 });
    const rt = RECORD_TABLES[funnel.record_type];
    const records = await this.db.selectIn(rt.table, { workspace_id: this.workspaceId }, "id", members.map((m) => m.record_id));
    const byId = new Map(records.map((r) => [r.id, r]));
    const links = await this.db.select("funnel_links", { workspace_id: this.workspaceId, from_funnel_id: funnel.id });
    const defaults: Record<string, string[]> = { contact: ["qualified", "not_ready"], deal: ["won", "lost"], order: ["complete", "cancelled"], ticket: ["resolved"], company: ["qualified", "not_ready"] };
    return {
      funnel: { key: funnel.key, name: funnel.name, record_type: funnel.record_type, kind: funnel.kind },
      exits: [...new Set([...links.map((l) => l.exit_event), ...(defaults[funnel.record_type] ?? [])])],
      stages: stages.map((s) => ({
        key: s.key,
        name: s.name,
        wait_hours: s.wait_hours,
        automations: automations.filter((a) => a.stage_id === s.id).map((a) => ({ event: a.event, label: a.label ?? a.keystone_path })),
        items: members
          .filter((m) => m.stage_id === s.id)
          .map((m) => ({ membership_id: m.id, record_id: m.record_id, label: byId.get(m.record_id) ? rt.label(byId.get(m.record_id)!) : "(hidden)", since: m.stage_entered_at })),
      })),
    };
  }

  // ── Moving ──

  /** Puts a record into a funnel (first stage unless given). Entering twice is harmless. */
  async enter(key: string, recordId: string, stageKey?: string, depth = 0): Promise<Row> {
    const { funnel, stages } = await this.load(key);
    if (funnel.status === "draft") throw new ValidationError([`${funnel.name} is still a draft`]);
    if (!stages.length) throw new ValidationError([`funnel ${key} has no stages`]);
    const stage = stageKey ? stages.find((s) => s.key === stageKey) : stages[0];
    if (!stage) throw new ValidationError([`stage ${stageKey} is not in funnel ${key}`]);
    const record = await this.record(funnel.record_type, recordId);

    const history = await this.db.select("funnel_memberships", { workspace_id: this.workspaceId, funnel_id: funnel.id, record_id: recordId }, { limit: 100 });
    const active = history.find((m) => m.status === "active");
    if (active) return active;
    const since = this.now().getTime() - LOOP_LIMIT.days * 864e5;
    if (history.filter((m) => Date.parse(m.entered_at) >= since).length >= LOOP_LIMIT.entries) {
      await this.log(funnel.record_type, record, "funnel.loop_blocked", `Not re-entered ${funnel.name}: already entered ${LOOP_LIMIT.entries} times in ${LOOP_LIMIT.days} days`);
      throw new ValidationError([`${funnel.name}: this record re-entered too often (loop guard)`]);
    }

    const at = this.now().toISOString();
    let m: Row;
    try {
      m = await this.db.insert("funnel_memberships", {
        workspace_id: this.workspaceId,
        funnel_id: funnel.id,
        record_type: funnel.record_type,
        record_id: recordId,
        stage_id: stage.id,
        status: "active",
        entered_at: at,
        stage_entered_at: at,
        wait_fired: false,
        wait_due_at: stage.wait_hours ? new Date(Date.parse(at) + Number(stage.wait_hours) * 36e5).toISOString() : null,
      });
    } catch (err) {
      if (err instanceof DbError && err.status === 409) {
        const [again] = await this.db.select("funnel_memberships", { funnel_id: funnel.id, record_id: recordId, status: "active" }, { limit: 1 });
        if (again) return again;
      }
      throw err;
    }
    await this.syncStage(funnel.record_type, recordId, stage.key);
    await this.log(funnel.record_type, record, "funnel.entered", `Entered ${funnel.name} at ${stage.name}`, { funnel: funnel.key, stage: stage.key });
    await this.afterStageEntered(m, funnel, stage, record, depth);
    return m;
  }

  /** Moves a record to another stage of the same funnel. */
  async move(membershipId: string, stageKey: string): Promise<Row> {
    const m = await this.membership(membershipId);
    const { funnel, stages } = await this.loadBy({ id: m.funnel_id });
    const from = stages.find((s) => s.id === m.stage_id)!;
    const to = stages.find((s) => s.key === stageKey);
    if (!to) throw new ValidationError([`stage ${stageKey} is not in funnel ${funnel.key}`]);
    if (to.id === from.id) return m;
    const record = await this.record(funnel.record_type, m.record_id);
    const at = this.now().toISOString();
    // The status/stage filter makes a stale move (someone else moved it first) change nothing.
    const [moved] = await this.db.updateWhere(
      "funnel_memberships",
      { id: m.id, status: "active", stage_id: from.id },
      { stage_id: to.id, stage_entered_at: at, wait_fired: false, wait_due_at: to.wait_hours ? new Date(Date.parse(at) + Number(to.wait_hours) * 36e5).toISOString() : null },
    );
    if (!moved) throw new ValidationError(["this record was moved by someone else; refresh"]);
    await this.dispatch("exit", moved, funnel, from, record, { to_stage: to.key });
    await this.syncStage(funnel.record_type, m.record_id, to.key);
    await this.log(funnel.record_type, record, "funnel.moved", `${funnel.name}: ${from.name} → ${to.name}`, { funnel: funnel.key, from: from.key, to: to.key });
    await this.afterStageEntered(moved, funnel, to, record, 0);
    return moved;
  }

  /** Takes a record out of a funnel with a named outcome, and starts the linked funnels. */
  async exit(membershipId: string, exitEvent: string, depth = 0): Promise<Row[]> {
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(exitEvent)) throw new ValidationError(["exit event must look like won or not_ready"]);
    const m = await this.membership(membershipId);
    const { funnel, stages } = await this.loadBy({ id: m.funnel_id });
    const stage = stages.find((s) => s.id === m.stage_id)!;
    const record = await this.record(funnel.record_type, m.record_id);
    const [done] = await this.db.updateWhere("funnel_memberships", { id: m.id, status: "active" }, { status: "exited", exit_event: exitEvent, exited_at: this.now().toISOString() });
    if (!done) throw new ValidationError(["this record already left the funnel"]);
    await this.dispatch("exit", done, funnel, stage, record, { exit_event: exitEvent });
    await this.log(funnel.record_type, record, "funnel.exited", `Left ${funnel.name}: ${exitEvent.replace(/_/g, " ")}`, { funnel: funnel.key, exit_event: exitEvent });

    if (depth >= MAX_CHAIN) return [];
    const links = await this.db.select("funnel_links", { workspace_id: this.workspaceId, from_funnel_id: funnel.id, exit_event: exitEvent });
    const started: Row[] = [];
    for (const link of links) {
      const target = await this.loadBy({ id: link.to_funnel_id });
      try {
        const targetId = await this.carryOver(funnel.record_type, record, target.funnel);
        if (!targetId) continue;
        started.push(await this.enter(target.funnel.key, targetId, link.to_stage_key ?? undefined, depth + 1));
      } catch (err) {
        if (!(err instanceof ValidationError)) throw err; // loop guard etc.: recorded on the timeline already
      }
    }
    return started;
  }

  /** Runs once when the wait timer for a stage rings, if the record is still there. */
  async fireWait(membershipId: string, stageId: string): Promise<boolean> {
    const [m] = await this.db.select("funnel_memberships", { workspace_id: this.workspaceId, id: membershipId }, { limit: 1 });
    if (!m || m.status !== "active" || m.stage_id !== stageId || m.wait_fired) return false;
    if (m.wait_due_at && Date.parse(m.wait_due_at) > this.now().getTime() + 1000) return false;
    const [claimed] = await this.db.updateWhere("funnel_memberships", { id: m.id, stage_id: stageId, wait_fired: false }, { wait_fired: true });
    if (!claimed) return false;
    const { funnel, stages } = await this.loadBy({ id: m.funnel_id });
    const stage = stages.find((s) => s.id === stageId)!;
    const record = await this.record(funnel.record_type, m.record_id);
    await this.dispatch("wait", claimed, funnel, stage, record, {});
    await this.log(funnel.record_type, record, "funnel.waiting", `Waiting at ${stage.name} for ${stage.wait_hours} h`, { funnel: funnel.key, stage: stage.key });
    return true;
  }

  // ── Helpers ──

  private async afterStageEntered(m: Row, funnel: Row, stage: Row, record: Row, _depth: number): Promise<void> {
    if (m.wait_due_at) await this.timers.schedule(this.workspaceId, m.id, stage.id, new Date(m.wait_due_at));
    await this.checklist(m, funnel, stage, record);
    await this.dispatch("enter", m, funnel, stage, record, {});
  }

  private async dispatch(event: "enter" | "wait" | "exit", m: Row, funnel: Row, stage: Row, record: Row, extra: Row): Promise<void> {
    const { automations } = await this.loadBy({ id: funnel.id });
    for (const a of automations.filter((x) => x.stage_id === stage.id && x.event === event)) {
      await this.outbox.enqueue({
        workspaceId: this.workspaceId,
        kind: "stage",
        event,
        path: a.keystone_path,
        // Same membership + stage + event + time = same call, so a retry never doubles it.
        key: `stage:${m.id}:${stage.id}:${event}:${a.id}:${event === "enter" ? m.stage_entered_at : event === "exit" ? extra.exit_event ?? extra.to_stage : "w"}`,
        payload: {
          workspace_id: this.workspaceId,
          funnel: funnel.key,
          stage: stage.key,
          event,
          membership_id: m.id,
          record_type: funnel.record_type,
          record,
          ...extra,
        },
      });
    }
  }

  /** Creates the stage's checklist tasks for this record (once per stage visit). */
  private async checklist(m: Row, funnel: Row, stage: Row, record: Row): Promise<void> {
    const items: Row[] = Array.isArray(stage.checklist) ? stage.checklist : [];
    if (!items.length) return;
    const name = RECORD_TABLES[funnel.record_type].label(record) ?? "";
    const base = Date.parse(m.stage_entered_at);
    let made = 0;
    for (const [i, t] of items.entries()) {
      try {
        await this.db.insert("tasks", {
          workspace_id: this.workspaceId,
          title: String(t.title).replace(/\{name\}/g, name).slice(0, 300),
          due_at: t.due_hours ? new Date(base + Number(t.due_hours) * 36e5).toISOString() : null,
          status: "open",
          related_type: funnel.record_type,
          related_id: record.id,
          origin: `checklist:${m.id}:${stage.id}:${m.stage_entered_at}:${i}`,
        });
        made++;
      } catch (err) {
        if (!(err instanceof DbError && err.status === 409)) throw err;
      }
    }
    if (made) await this.log(funnel.record_type, record, "tasks.created", `${made} task${made > 1 ? "s" : ""} for ${stage.name}`, { stage: stage.key });
  }

  /** The record a linked funnel should run on: the same one, or one created/found from it. */
  private async carryOver(fromType: string, record: Row, target: Row): Promise<string | null> {
    const to = target.record_type;
    if (fromType === to) return record.id;
    if (to === "contact") return record.contact_id ?? null;
    if (to === "company") return record.company_id ?? null;
    if (to === "deal" && fromType === "contact") {
      const deal = await this.db.insert("deals", { workspace_id: this.workspaceId, contact_id: record.id, company_id: record.company_id ?? null, title: `${record.full_name} · ${target.name}`, stage: "new", status: "open" });
      await this.log("deal", deal, "deal.created", `Deal opened from ${target.name}`);
      return deal.id;
    }
    if (to === "deal" && fromType === "company") {
      const [person] = await this.db.select("contacts", { workspace_id: this.workspaceId, company_id: record.id }, { order: { column: "created_at", ascending: true }, limit: 1 });
      const deal = await this.db.insert("deals", { workspace_id: this.workspaceId, company_id: record.id, contact_id: person?.id ?? null, title: `${record.name} · ${target.name}`, stage: "new", status: "open" });
      await this.log("deal", deal, "deal.created", `Deal opened from ${target.name}`);
      return deal.id;
    }
    if (to === "deal") return record.deal_id ?? null;
    if (to === "order" && fromType === "deal") {
      // Delivery and Operations both start from one won deal: they share one order.
      const [open] = await this.db.select("orders", { workspace_id: this.workspaceId, deal_id: record.id, status: "open" }, { limit: 1 });
      if (open) return open.id;
      const order = await this.db.insert("orders", { workspace_id: this.workspaceId, contact_id: record.contact_id ?? null, company_id: record.company_id ?? null, deal_id: record.id, reference: null, amount: record.value ?? null, currency: record.currency ?? null, stage: "new", status: "open" });
      await this.log("order", order, "order.created", `Order opened from deal ${record.title}`);
      return order.id;
    }
    if (to === "ticket") {
      const t = await this.db.insert("tickets", { workspace_id: this.workspaceId, contact_id: fromType === "contact" ? record.id : record.contact_id ?? null, subject: `Follow-up: ${RECORD_TABLES[fromType].label(record)}`, priority: "normal", status: "open" });
      return t.id;
    }
    return null;
  }

  private async record(type: string, id: string): Promise<Row> {
    const rt = RECORD_TABLES[type];
    if (!rt) throw new ValidationError([`unknown record type ${type}`]);
    const [r] = await this.db.select(rt.table, { workspace_id: this.workspaceId, id }, { limit: 1 });
    if (!r) throw new NotFound("Record not found");
    return r;
  }

  private async membership(id: string): Promise<Row> {
    const [m] = await this.db.select("funnel_memberships", { workspace_id: this.workspaceId, id }, { limit: 1 });
    if (!m) throw new NotFound("Not in this funnel");
    if (m.status !== "active") throw new ValidationError(["this record already left the funnel"]);
    return m;
  }

  /** Deals and orders show their funnel stage in their own stage column. */
  private async syncStage(type: string, id: string, stageKey: string): Promise<void> {
    if (type === "deal" || type === "order") await this.db.updateWhere(RECORD_TABLES[type].table, { workspace_id: this.workspaceId, id }, { stage: stageKey });
  }

  private async log(type: string, record: Row, kind: string, summary: string, payload: Row = {}): Promise<void> {
    const rt = RECORD_TABLES[type];
    if (!rt?.link) return;
    const links: Row = { [rt.link]: record.id };
    if (type !== "contact" && record.contact_id) links.contact_id = record.contact_id;
    await this.db.insert("activities", { workspace_id: this.workspaceId, ...links, kind, summary, payload, actor: this.actor });
  }
}
