import { type Handler, parseJson } from "./shared";

export const documentHandlers: {
  listDocuments: Handler<"listDocuments">;
  getDocument: Handler<"getDocument">;
  listRecommendations: Handler<"listRecommendations">;
  saveRecommendations: Handler<"saveRecommendations">;
} = {
  async listDocuments(db) {
    const { results } = await db.prepare(
      `SELECT d.*, (SELECT COUNT(*) FROM doc_sections s WHERE s.document_id=d.id) AS sections
       FROM documents d ORDER BY d.created_at DESC LIMIT 100`).all<Record<string, unknown>>();
    return { documents: results.map((r) => ({
      id: Number(r.id), title: String(r.title), issuer: (r.issuer as string) ?? null,
      year: r.year == null ? null : Number(r.year), doi: (r.doi as string) ?? null,
      pageCount: Number(r.page_count), status: String(r.status),
      failure: (r.failure as string) ?? null, sections: Number(r.sections),
      createdAt: Number(r.created_at),
    })) };
  },

  async getDocument(db, args) {
    const doc = await db.prepare("SELECT * FROM documents WHERE id=?").bind(args.id).first<Record<string, unknown>>();
    if (!doc) throw new Error("Document not found.");
    const { results } = await db.prepare(
      "SELECT * FROM doc_sections WHERE document_id=? ORDER BY ord").bind(args.id).all<Record<string, unknown>>();
    return {
      id: Number(doc.id), title: String(doc.title), issuer: (doc.issuer as string) ?? null,
      pageCount: Number(doc.page_count), status: String(doc.status),
      sections: results.map((r) => ({ ord: Number(r.ord), heading: String(r.heading),
        pageStart: Number(r.page_start), pageEnd: Number(r.page_end), charCount: Number(r.char_count) })),
    };
  },

  async listRecommendations(db, args) {
    const { results } = await db.prepare(
      "SELECT * FROM recommendations WHERE document_id=? ORDER BY chapter, label").bind(args.documentId).all<Record<string, unknown>>();
    return { recommendations: results.map((r) => ({
      id: Number(r.id), kind: String(r.kind), label: String(r.label),
      chapter: (r.chapter as string) ?? null, statement: String(r.statement),
      grade: (r.grade as string) ?? null, population: (r.population as string) ?? null,
      thresholds: parseJson(String(r.thresholds ?? "[]"), []),
      quote: String(r.quote), page: Number(r.page),
      sectionHeading: (r.section_heading as string) ?? null,
      method: String(r.extraction_method), confidence: String(r.confidence),
    })) };
  },

  async saveRecommendations(db, args) {
    const doc = await db.prepare("SELECT id FROM documents WHERE id=?").bind(args.documentId).first();
    if (!doc) throw new Error("Document not found.");
    // Idempotent re-extract: replace the document's rows wholesale.
    await db.prepare("DELETE FROM recommendations WHERE document_id=?").bind(args.documentId).run();
    for (const r of args.rows) {
      const sec = await db.prepare("SELECT id FROM doc_sections WHERE document_id=? AND ord=?")
        .bind(args.documentId, r.sectionOrd).first<{ id: number }>();
      await db.prepare(
        `INSERT INTO recommendations(document_id,kind,label,chapter,statement,grade,population,
         thresholds,quote,page,section_id,section_heading,extraction_method,confidence,status,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'extracted',?)`,
      ).bind(args.documentId, r.kind, r.label, r.chapter, r.statement, r.grade, r.population,
        JSON.stringify(r.thresholds), r.quote, r.page, sec?.id ?? null, r.sectionHeading,
        r.method, r.confidence, Date.now()).run();
    }
    const status = args.rows.length ? "extracted" : "extracted-empty";
    await db.prepare("UPDATE documents SET status=? WHERE id=?").bind(status, args.documentId).run();
    await db.prepare("INSERT INTO audit_log(at,actor,action,entity,detail) VALUES(?,?,?,?,?)")
      .bind(Date.now(), "", "document.extracted", String(args.documentId),
        JSON.stringify({ rows: args.rows.length })).run();
    return { saved: args.rows.length,
      graded: args.rows.filter((r) => r.kind === "graded").length,
      practicePoints: args.rows.filter((r) => r.kind === "practice-point").length, status };
  },
};
