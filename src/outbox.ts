/**
 * Calls from the platform to Keystone. Each call is stored first, with an
 * idempotency key, then sent. A failed send is retried after 1, 5 and 30
 * minutes; after that it shows as failed in the agency console, where it can
 * be sent again. The same key is never stored twice, so a call can't double up.
 */
import { signKeystone } from "./auth";
import { DbError, type Db, type Row } from "./db";

export interface Sender {
  send(path: string, payload: unknown, idempotencyKey: string): Promise<void>;
}

export interface RetryScheduler {
  /** Asks for `retry(dispatchId)` to run after `delaySeconds`. */
  later(dispatchId: string, delaySeconds: number): Promise<void>;
}

export const RETRY_DELAYS = [60, 300, 1800];

export class KeystoneSender implements Sender {
  constructor(
    private readonly baseUrl: string,
    private readonly secret: string,
    private readonly fetcher: typeof fetch = (...a) => fetch(...a),
  ) {}

  async send(path: string, payload: unknown, idempotencyKey: string): Promise<void> {
    if (!this.baseUrl || !this.secret) throw new Error("Keystone is not configured (KEYSTONE_URL / KEYSTONE_SHARED_SECRET)");
    const body = JSON.stringify(payload);
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await this.fetcher(`${this.baseUrl.replace(/\/+$/, "")}/hook/${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Keystone-Timestamp": ts,
        "X-Keystone-Signature": await signKeystone(this.secret, ts, body),
        "Idempotency-Key": idempotencyKey,
      },
      body,
    });
    if (!res.ok) throw new Error(`Keystone answered ${res.status}`);
  }
}

export class Outbox {
  constructor(
    private readonly db: Db, // service role: dispatches are not visible to clients
    private readonly sender: Sender,
    private readonly retries: RetryScheduler,
  ) {}

  async enqueue(d: { workspaceId: string; kind: "stage" | "approval"; event: string; path: string; payload: Row; key: string }): Promise<Row | null> {
    let row: Row;
    try {
      row = await this.db.insert("dispatches", {
        workspace_id: d.workspaceId,
        kind: d.kind,
        event: d.event,
        keystone_path: d.path,
        payload: d.payload,
        idempotency_key: d.key,
        status: "pending",
        attempts: 0,
      });
    } catch (err) {
      if (err instanceof DbError && err.status === 409) return null; // already queued once
      throw err;
    }
    await this.attempt(row);
    return row;
  }

  /** Runs from the retry queue, or from "Send again" in the agency console. */
  async retry(dispatchId: string, manual = false): Promise<Row | null> {
    const [row] = await this.db.select("dispatches", { id: dispatchId }, { limit: 1 });
    if (!row || row.status === "sent") return row ?? null;
    if (row.status === "failed" && !manual) return row;
    if (manual) {
      row.attempts = 0;
      row.status = "pending";
    }
    return this.attempt(row);
  }

  private async attempt(row: Row): Promise<Row> {
    const attempts = (row.attempts ?? 0) + 1;
    try {
      await this.sender.send(row.keystone_path, row.payload, row.idempotency_key);
      const [done] = await this.db.updateWhere("dispatches", { id: row.id }, { status: "sent", attempts, sent_at: new Date().toISOString(), last_error: null });
      return done ?? row;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const final = attempts > RETRY_DELAYS.length;
      const [upd] = await this.db.updateWhere("dispatches", { id: row.id }, { status: final ? "failed" : "pending", attempts, last_error: message.slice(0, 500) });
      if (!final) await this.retries.later(row.id, RETRY_DELAYS[attempts - 1]);
      return upd ?? row;
    }
  }
}
