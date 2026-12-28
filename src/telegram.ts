/**
 * The client Telegram bot: links a person's chat to their workspace, sends
 * approvals with one-tap buttons, alerts and the daily summary.
 */
import { waitingPosts } from "./calendar";
import type { Db, Row } from "./db";
import { Approvals, type ApprovalNotifier, type Decision } from "./approvals";
import type { Outbox } from "./outbox";

export interface TelegramApi {
  send(chatId: string, text: string, buttons?: { text: string; data?: string; url?: string }[][]): Promise<number | null>;
  answer(callbackId: string, text: string): Promise<void>;
  edit(chatId: string, messageId: number, text: string): Promise<void>;
}

export class BotApi implements TelegramApi {
  constructor(
    private readonly token: string,
    private readonly fetcher: typeof fetch = (...a) => fetch(...a),
  ) {}

  private async call(method: string, body: Row): Promise<Row | null> {
    if (!this.token) return null;
    const res = await this.fetcher(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.error("telegram", method, res.status);
      return null;
    }
    return (await res.json()) as Row;
  }

  async send(chatId: string, text: string, buttons?: { text: string; data?: string; url?: string }[][]): Promise<number | null> {
    const markup = buttons ? { inline_keyboard: buttons.map((row) => row.map((b) => (b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.data }))) } : undefined;
    const r = await this.call("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: markup });
    return r?.result?.message_id ?? null;
  }

  async answer(callbackId: string, text: string): Promise<void> {
    await this.call("answerCallbackQuery", { callback_query_id: callbackId, text });
  }

  async edit(chatId: string, messageId: number, text: string): Promise<void> {
    await this.call("editMessageText", { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML", disable_web_page_preview: true });
  }
}

/** Escapes text for Telegram's HTML mode. */
export const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const LABEL: Record<Decision, string> = { approved: "Approved", rejected: "Rejected", changes_requested: "Changes requested" };

export class TelegramBot implements ApprovalNotifier {
  constructor(
    private readonly db: Db, // service role
    private readonly api: TelegramApi,
    private readonly outbox: Outbox,
    private readonly appUrl: string,
  ) {}

  private async chats(workspaceId: string, roles: string[]): Promise<Row[]> {
    const members = await this.db.select("workspace_members", { workspace_id: workspaceId });
    return members.filter((m) => m.telegram_chat_id && roles.includes(m.role));
  }

  async approvalCreated(a: Row): Promise<void> {
    const text = [
      `<b>${esc(a.kind).toUpperCase()} · waiting for you</b>`,
      esc(a.title),
      a.body ? `\n${esc(String(a.body).slice(0, 600))}` : "",
      a.preview_url ? `\n<a href="${esc(a.preview_url)}">Open preview</a>` : "",
    ].join("\n");
    const buttons = [
      [
        { text: "Approve", data: `ap:${a.id}:a` },
        { text: "Request changes", data: `ap:${a.id}:c` },
      ],
      [{ text: "Reject", data: `ap:${a.id}:r` }],
    ];
    for (const m of await this.chats(a.workspace_id, ["owner", "approver"])) await this.api.send(m.telegram_chat_id, text, buttons);
  }

  /** Alerts from Keystone (hot lead, delay, error the client should know about). */
  async notify(workspaceId: string, text: string, link?: { text: string; url: string }): Promise<number> {
    const chats = await this.chats(workspaceId, ["owner", "approver", "viewer"]);
    const buttons = link && /^https:\/\//.test(link.url) ? [[{ text: link.text.slice(0, 40), url: link.url }]] : undefined;
    for (const m of chats) await this.api.send(m.telegram_chat_id, esc(text).slice(0, 3500), buttons);
    return chats.length;
  }

  /** Handles one update from Telegram's webhook. */
  async handle(update: Row): Promise<void> {
    if (update.callback_query) return this.onButton(update.callback_query);
    const msg = update.message;
    if (!msg?.chat?.id || typeof msg.text !== "string") return;
    const chatId = String(msg.chat.id);
    const start = /^\/start\s+([A-Za-z0-9]{6,40})$/.exec(msg.text.trim());
    if (start) return this.link(chatId, start[1]);
    const ref = /\[ref:([0-9a-f-]{36})\]/.exec(msg.reply_to_message?.text ?? "");
    if (ref) return this.changeNote(chatId, ref[1], msg.text);
    if (msg.text.trim() === "/start") {
      await this.api.send(chatId, `Open your dashboard and choose <b>Connect Telegram</b> to link this chat.\n${esc(this.appUrl)}`);
    }
  }

  private async link(chatId: string, code: string): Promise<void> {
    const [row] = await this.db.select("telegram_links", { code }, { limit: 1 });
    if (!row || Date.parse(row.expires_at) < Date.now()) {
      await this.api.send(chatId, "That link has expired. Open your dashboard and choose Connect Telegram again.");
      return;
    }
    await this.db.updateWhere("workspace_members", { workspace_id: row.workspace_id, user_id: row.user_id }, { telegram_chat_id: chatId });
    await this.db.updateWhere("telegram_links", { code }, { expires_at: new Date(0).toISOString() });
    const [ws] = await this.db.select("workspaces", { id: row.workspace_id }, { limit: 1 });
    await this.api.send(chatId, `Connected to <b>${esc(ws?.name ?? "your workspace")}</b>. Approvals, alerts and your daily summary will come here.`);
  }

  private async memberFor(chatId: string, workspaceId: string): Promise<Row | null> {
    const [m] = await this.db.select("workspace_members", { workspace_id: workspaceId, telegram_chat_id: chatId }, { limit: 1 });
    return m ?? null;
  }

  private async onButton(q: Row): Promise<void> {
    const chatId = String(q.message?.chat?.id ?? "");
    const m = /^ap:([0-9a-f-]{36}):([acr])$/.exec(q.data ?? "");
    if (!m || !chatId) return this.api.answer(q.id, "Unknown button");
    const [approval] = await this.db.select("approvals", { id: m[1] }, { limit: 1 });
    const member = approval ? await this.memberFor(chatId, approval.workspace_id) : null;
    if (!approval || !member || !["owner", "approver"].includes(member.role)) return this.api.answer(q.id, "You can't decide this one");
    const decision: Decision = m[2] === "a" ? "approved" : m[2] === "r" ? "rejected" : "changes_requested";
    try {
      const row = await new Approvals(this.db, approval.workspace_id, this.outbox).decide(approval.id, decision, { userId: member.user_id, via: "telegram" });
      await this.api.answer(q.id, LABEL[decision]);
      if (q.message?.message_id) await this.api.edit(chatId, q.message.message_id, `<b>${esc(row.title)}</b>\n${LABEL[decision]} by you.`);
      if (decision === "changes_requested") {
        await this.api.send(chatId, `What should change in “${esc(row.title)}”? Reply to this message. [ref:${row.id}]`);
      }
    } catch (err) {
      await this.api.answer(q.id, err instanceof Error ? err.message.slice(0, 180) : "Could not save that");
    }
  }

  private async changeNote(chatId: string, approvalId: string, text: string): Promise<void> {
    const [approval] = await this.db.select("approvals", { id: approvalId }, { limit: 1 });
    const member = approval ? await this.memberFor(chatId, approval.workspace_id) : null;
    if (!approval || !member) return;
    const row = await new Approvals(this.db, approval.workspace_id, this.outbox).addNote(approvalId, text);
    await this.api.send(chatId, row ? "Got it. The change has been sent." : "That approval is no longer waiting for changes.");
  }

  /** Once a day (19:00 IST): what happened in the last 24 hours, per workspace. */
  /** A reminder with a link only. Content is read and approved on the dashboard. */
  async approvalReminders(): Promise<number> {
    let sent = 0;
    for (const task of await this.db.select("workspace_tasks", { task_key: "marketing" })) {
      const waiting = (await this.db.select("marketing_posts", { workspace_id: task.workspace_id, status: "for_approval" }, { limit: 500 })).length;
      if (!waiting) continue;
      const [ws] = await this.db.select("workspaces", { id: task.workspace_id }, { limit: 1 });
      if (!ws || ws.status !== "active") continue;
      const text = `<b>${esc(ws.name)}</b>: ${waiting} post${waiting === 1 ? " is" : "s are"} waiting for your approval.`;
      const buttons = this.appUrl.startsWith("https://") ? [[{ text: "Review on the dashboard", url: `${this.appUrl.replace(/\/+$/, "").replace(/\/app$/, "")}/app?open=approvals` }]] : undefined;
      for (const c of await this.chats(ws.id, ["owner", "approver"])) {
        await this.api.send(c.telegram_chat_id, text, buttons);
        sent++;
      }
    }
    return sent;
  }

  /** Leads nobody has worked yet, on the days the agency chose after they arrived. Runs once a day. */
  async followUpReminders(now = new Date()): Promise<number> {
    let sent = 0;
    const day = (at: number) => Math.floor((at + 330 * 60000) / 864e5);
    for (const task of await this.db.select("workspace_tasks", { task_key: "marketing" })) {
      const [row] = await this.db.select("marketing_settings", { workspace_id: task.workspace_id }, { limit: 1 });
      const s = row?.data ?? {};
      if (s.steps?.followup !== "auto" || s.schedule?.paused) continue;
      const days: number[] = s.schedule?.followup_days ?? [1, 3, 7];
      const due = (await this.db.select("marketing_leads", { workspace_id: task.workspace_id, status: "new" }, { limit: 1000 })).filter((l) => days.includes(day(now.getTime()) - day(Date.parse(l.created_at)))).length;
      if (!due) continue;
      const [ws] = await this.db.select("workspaces", { id: task.workspace_id }, { limit: 1 });
      if (!ws || ws.status !== "active") continue;
      const text = `<b>${esc(ws.name)}</b>: ${due} lead${due === 1 ? " is" : "s are"} waiting for a follow-up.`;
      const buttons = this.appUrl.startsWith("https://") ? [[{ text: "Open leads", url: this.appUrl }]] : undefined;
      for (const c of await this.chats(ws.id, ["owner", "approver"])) {
        await this.api.send(c.telegram_chat_id, text, buttons);
        sent++;
      }
    }
    return sent;
  }

  async dailySummary(now = new Date()): Promise<number> {
    let sent = 0;
    const since = now.getTime() - 864e5;
    for (const ws of await this.db.select("workspaces", {})) {
      const chats = await this.chats(ws.id, ["owner", "approver", "viewer"]);
      if (!chats.length) continue;
      const acts = (await this.db.select("activities", { workspace_id: ws.id }, { order: { column: "occurred_at" }, limit: 1000 })).filter((a) => Date.parse(a.occurred_at) >= since);
      const count = (k: string) => acts.filter((a) => a.kind === k).length;
      const pending = (await this.db.select("approvals", { workspace_id: ws.id, status: "pending" }, { limit: 200 })).length + (await waitingPosts(this.db, ws.id)).length;
      const text = [
        `<b>Daily summary · ${esc(ws.name)}</b>`,
        `New leads: ${count("contact.created")}`,
        `Returning leads: ${count("contact.seen_again")}`,
        `Deals won: ${count("deal.won")}`,
        `Orders completed: ${count("order.complete")}`,
        `Waiting for you: ${pending}`,
      ].join("\n");
      const buttons = this.appUrl.startsWith("https://") ? [[{ text: "Open dashboard", url: this.appUrl }]] : undefined;
      for (const c of chats) {
        await this.api.send(c.telegram_chat_id, text, buttons);
        sent++;
      }
    }
    return sent;
  }
}
