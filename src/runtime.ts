/**
 * Cloudflare pieces: the wait timer (one Durable Object alarm per waiting
 * record, ringing at the exact time) and the retry queue for Keystone calls.
 */
import { FunnelEngine, type WaitTimers } from "./funnels";
import { KeystoneSender, Outbox, type RetryScheduler } from "./outbox";
import { PostgrestDb } from "./db";
import type { Env } from "./index";

export const serviceDbFor = (env: Env) => new PostgrestDb(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY, env.SUPABASE_SERVICE_KEY, undefined, env.SUPABASE_SCHEMA ?? "tca");

export class QueueRetries implements RetryScheduler {
  constructor(private readonly queue: Queue | undefined) {}
  async later(dispatchId: string, delaySeconds: number): Promise<void> {
    if (!this.queue) return; // local runs: the agency console's "Send again" covers it
    await this.queue.send({ dispatch_id: dispatchId }, { delaySeconds });
  }
}

export class DurableTimers implements WaitTimers {
  constructor(private readonly ns: DurableObjectNamespace | undefined) {}
  async schedule(workspaceId: string, membershipId: string, stageId: string, dueAt: Date): Promise<void> {
    if (!this.ns) return;
    const stub = this.ns.get(this.ns.idFromName(`${membershipId}:${stageId}`));
    await stub.fetch("https://timer/set", {
      method: "POST",
      body: JSON.stringify({ workspace_id: workspaceId, membership_id: membershipId, stage_id: stageId, due: dueAt.toISOString() }),
    });
  }
}

export function outboxFor(env: Env): Outbox {
  return new Outbox(serviceDbFor(env), new KeystoneSender(env.KEYSTONE_URL ?? "", env.KEYSTONE_SHARED_SECRET ?? ""), new QueueRetries(env.DISPATCH_QUEUE));
}

/** One alarm per waiting record. When it rings, the engine checks the record is still in that stage. */
export class FunnelTimer {
  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env,
  ) {}

  async fetch(req: Request): Promise<Response> {
    const t = (await req.json()) as { workspace_id: string; membership_id: string; stage_id: string; due: string };
    await this.state.storage.put("timer", t);
    await this.state.storage.setAlarm(Math.max(Date.parse(t.due), Date.now() + 1000));
    return new Response("ok");
  }

  async alarm(): Promise<void> {
    const t = await this.state.storage.get<{ workspace_id: string; membership_id: string; stage_id: string }>("timer");
    if (!t) return;
    const engine = new FunnelEngine(serviceDbFor(this.env), outboxFor(this.env), new DurableTimers(this.env.FUNNEL_TIMER), t.workspace_id, "automation");
    await engine.fireWait(t.membership_id, t.stage_id);
    await this.state.storage.delete("timer");
  }
}
