/**
 * What content writing may cost per client per month (US dollars, India-time months).
 * $5; the agency can approve $7 for the month. Counted from each reply's token use.
 */
import type { Db } from "./db";

export const LIMIT = 5;
export const RAISED_LIMIT = 7;
/** Room kept free before starting a piece of writing and its check, so the limit is not passed. */
const RESERVE = 0.4;
/** Claude Sonnet 5.6 list price per token. Change with the model. */
const IN = 2 / 1e6, OUT = 10 / 1e6;

export const cost = (usage: any) => (Number(usage?.input_tokens) || 0) * IN + (Number(usage?.output_tokens) || 0) * OUT;
export const monthOf = (now: Date) => new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 7);

export async function budget(db: Db, ws: string, month: string) {
  const [row] = await db.select("marketing_usage", { workspace_id: ws, month }, { limit: 1 });
  const raised = !!row?.raised_at;
  return { month, spent: Number(row?.spent ?? 0), raised, limit: raised ? RAISED_LIMIT : LIMIT };
}
export const affordable = async (db: Db, ws: string, month: string) => {
  const b = await budget(db, ws, month);
  return b.spent + RESERVE <= b.limit;
};

async function save(db: Db, ws: string, month: string, patch: (spent: number) => Record<string, unknown>) {
  const [row] = await db.select("marketing_usage", { workspace_id: ws, month }, { limit: 1 });
  const next = patch(Number(row?.spent ?? 0));
  if (row) await db.updateWhere("marketing_usage", { workspace_id: ws, month }, next);
  else await db.insert("marketing_usage", { workspace_id: ws, month, spent: 0, ...next });
}
export const charge = (db: Db, ws: string, month: string, usd: number) => save(db, ws, month, (spent) => ({ spent: Number((spent + usd).toFixed(6)) }));
export const approveRaise = (db: Db, ws: string, month: string) => save(db, ws, month, () => ({ raised_at: new Date().toISOString() }));
