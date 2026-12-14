// Legal records: which terms each person accepted, and data requests (access / erasure)
// from people in a client's CRM. Everything here is written with the service key and audited.
import { DbError, type Db, type Row } from "./db";
import { NotFound } from "./crm";

/** Current versions. Changing one asks everyone concerned to accept again. */
export const LEGAL: Record<string, { title: string; version: string; path: string; ownersOnly: boolean }> = {
  terms: { title: "Terms of Use", version: "2026-12-15-draft", path: "/legal/terms-of-use", ownersOnly: false },
  privacy: { title: "Privacy Policy", version: "2026-12-15-draft", path: "/legal/privacy-policy", ownersOnly: false },
  client_agreement: { title: "Client Service Agreement", version: "2026-12-15-draft", path: "/legal/client-agreement", ownersOnly: true },
  dpa: { title: "Data Processing Terms", version: "2026-12-15-draft", path: "/legal/dpa", ownersOnly: true },
};

/** What this person must have accepted in this workspace, and whether they have. */
export async function termsStatus(service: Db, wsId: string, userId: string, role: string | undefined): Promise<Row[]> {
  const mine = await service.select("terms_acceptances", { user_id: userId }, { limit: 200 });
  return Object.entries(LEGAL)
    .filter(([, d]) => !d.ownersOnly || role === "owner")
    .map(([key, d]) => ({
      document: key,
      title: d.title,
      version: d.version,
      url: d.path,
      accepted: mine.some((a) => a.document === key && a.version === d.version && (d.ownersOnly ? a.workspace_id === wsId : a.workspace_id === null)),
    }));
}

export async function acceptTerms(service: Db, wsId: string, userId: string, role: string | undefined, documents: string[], meta: { ip?: string | null; userAgent?: string | null }): Promise<Row[]> {
  const status = await termsStatus(service, wsId, userId, role);
  for (const doc of documents) {
    const s = status.find((x) => x.document === doc);
    if (!s || s.accepted) continue;
    const d = LEGAL[doc];
    try {
      await service.insert("terms_acceptances", { workspace_id: d.ownersOnly ? wsId : null, user_id: userId, document: doc, version: d.version, accepted_at: new Date().toISOString(), ip: meta.ip ?? null, user_agent: (meta.userAgent ?? "").slice(0, 300) || null });
    } catch (err) {
      if (!(err instanceof DbError && err.status === 409)) throw err;
    }
  }
  return termsStatus(service, wsId, userId, role);
}

/** Everything the workspace holds about one person (for an access request). */
export async function exportPerson(db: Db, wsId: string, contactId: string): Promise<Row> {
  const [contact] = await db.select("contacts", { workspace_id: wsId, id: contactId }, { limit: 1 });
  if (!contact) throw new NotFound("Contact not found");
  const by = { workspace_id: wsId, contact_id: contactId };
  const [activities, deals, orders, quotes, payments, memberships, tasks] = await Promise.all([
    db.select("activities", by, { order: { column: "occurred_at", ascending: true }, limit: 5000 }),
    db.select("deals", by, { limit: 500 }),
    db.select("orders", by, { limit: 500 }),
    db.select("quotes", by, { limit: 500 }),
    db.select("payments", by, { limit: 500 }),
    db.select("funnel_memberships", { workspace_id: wsId, record_id: contactId }, { limit: 500 }),
    db.select("tasks", { workspace_id: wsId, related_id: contactId }, { limit: 500 }),
  ]);
  const { search_text: _s, ...person } = contact;
  return { exported_at: new Date().toISOString(), person, activities, deals, orders, quotes, payments, funnels: memberships, tasks };
}

/**
 * Erases a person: their details are blanked, their timeline, tasks and funnel places are deleted,
 * and they are marked do-not-contact. Payments and quotes stay (tax and accounting records) but
 * point at the blanked record. Returns counts of what was removed.
 */
export async function erasePerson(service: Db, wsId: string, contactId: string): Promise<Row> {
  const [contact] = await service.select("contacts", { workspace_id: wsId, id: contactId }, { limit: 1 });
  if (!contact) throw new NotFound("Contact not found");
  if (contact.erased_at) return { already: true };
  const removed = {
    activities: await service.deleteWhere("activities", { workspace_id: wsId, contact_id: contactId }),
    tasks: await service.deleteWhere("tasks", { workspace_id: wsId, related_id: contactId }),
    funnels: await service.deleteWhere("funnel_memberships", { workspace_id: wsId, record_id: contactId }),
  };
  await service.updateWhere("contacts", { workspace_id: wsId, id: contactId }, {
    full_name: "Erased person", email: null, phone: null, tags: [], custom: {}, score: 0, source: null, status: "do_not_contact", erased_at: new Date().toISOString(),
  });
  return removed;
}

/** Rolling clean-up run by the daily job: old outbound call bodies and old audit entries. */
export async function retention(service: Db, now = new Date()): Promise<Row> {
  const day = 864e5;
  return {
    dispatches: await service.deleteBefore("dispatches", "created_at", new Date(now.getTime() - 90 * day).toISOString()),
    audit_log: await service.deleteBefore("audit_log", "at", new Date(now.getTime() - 400 * day).toISOString()),
  };
}
