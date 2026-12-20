/* Minimal database surface used by every action handler, plus an
 * in-memory better-sqlite3 implementation for local dev.
 *
 * The real Worker passes a Cloudflare D1Database; local dev (server.ts)
 * passes D1Shim. Same handler code, two bindings.
 */

import Database from "better-sqlite3";

type SqliteDatabase = InstanceType<typeof Database>;
type SqliteStatement = ReturnType<SqliteDatabase["prepare"]>;

export interface DbStmt {
  bind(...params: unknown[]): DbStmt;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { last_row_id: number; changes: number } }>;
}

export interface DbLike {
  prepare(sql: string): DbStmt;
}

class BoundStmt implements DbStmt {
  private stmt: SqliteStatement;
  private params: unknown[] = [];

  constructor(stmt: SqliteStatement) {
    this.stmt = stmt;
  }

  bind(...params: unknown[]): DbStmt {
    this.params = params;
    return this;
  }

  async first<T>(): Promise<T | null> {
    return ((this.stmt as any).get(...this.params) as T | null) ?? null;
  }

  async all<T>(): Promise<{ results: T[] }> {
    return { results: (this.stmt as any).all(...this.params) as T[] };
  }

  async run(): Promise<{ meta: { last_row_id: number; changes: number } }> {
    const res = (this.stmt as any).run(...this.params);
    return {
      meta: {
        last_row_id: Number(res.lastInsertRowid),
        changes: res.changes,
      },
    };
  }

  /** Synchronous run, used by batch() inside a transaction. */
  runSync(): { meta: { last_row_id: number; changes: number } } {
    const res = (this.stmt as any).run(...this.params);
    return {
      meta: {
        last_row_id: Number(res.lastInsertRowid),
        changes: res.changes,
      },
    };
  }
}

export class D1Shim implements DbLike {
  private sqlite: SqliteDatabase;
  private stmtCache = new Map<string, SqliteStatement>();

  constructor() {
    this.sqlite = new Database(":memory:");
    this.sqlite.pragma("journal_mode = WAL");
  }

  prepare(sql: string): DbStmt {
    let stmt = this.stmtCache.get(sql);
    if (!stmt) {
      stmt = this.sqlite.prepare(sql);
      this.stmtCache.set(sql, stmt);
    }
    return new BoundStmt(stmt!);
  }

  async batch(stmts: DbStmt[]): Promise<void> {
    const tx = this.sqlite.transaction(() => {
      for (const s of stmts) {
        (s as BoundStmt).runSync();
      }
    });
    tx();
  }

  async exec(sql: string): Promise<void> {
    this.sqlite.exec(sql);
  }

  close(): void {
    this.sqlite.close();
  }
}

export function makeDb(): DbLike {
  return new D1Shim();
}
