import { runSurveillance } from "../surveillance";
import type { Handler } from "./shared";

export const evidenceHandlers: {
  listEvidenceInbox: Handler<"listEvidenceInbox">;
  decideEvidenceInbox: Handler<"decideEvidenceInbox">;
  runSurveillanceNow: Handler<"runSurveillanceNow">;
} = {
  async listEvidenceInbox(db) {
    const { results } = await db.prepare(
      `SELECT e.*, w.label AS source_label, w.hierarchy_tier AS tier
       FROM evidence_inbox e LEFT JOIN watch_sources w ON w.id=e.source_id
       WHERE e.status IN ('new','accepted') ORDER BY e.detected_at DESC LIMIT 100`,
    ).all<Record<string, unknown>>();
    const items = results.map((r) => ({
      id: Number(r.id), title: String(r.title), url: String(r.url),
      doi: (r.doi as string) ?? null, publishedAt: (r.published_at as string) ?? null,
      detectedAt: Number(r.detected_at), status: String(r.status),
      sourceLabel: (r.source_label as string) ?? null, tier: (r.tier as string) ?? null,
    }));
    return { items, newCount: items.filter((i) => i.status === "new").length };
  },

  async decideEvidenceInbox(db, args) {
    await db.prepare("UPDATE evidence_inbox SET status=? WHERE id=?").bind(args.decision, args.id).run();
    await db.prepare("INSERT INTO audit_log(at,actor,action,entity,detail) VALUES(?,?,?,?,?)")
      .bind(Date.now(), "", `inbox.${args.decision}`, String(args.id), "{}").run();
    return { ok: true };
  },

  async runSurveillanceNow(db) {
    return runSurveillance(db);
  },
};
