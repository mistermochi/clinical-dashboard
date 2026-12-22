/* Minimal database surface used by every action handler, backed by
 * better-sqlite3 for the Express server and tests.
 */

import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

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

  constructor(dbPath = ":memory:") {
    this.sqlite = new Database(dbPath);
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

/** Dynamically load and apply all SQL migrations in alphabetical order. */
export async function applyMigrations(
  db: D1Shim,
  migrationsDir = path.resolve("migrations"),
): Promise<string[]> {
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  await db.exec(
    "CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)",
  );
  const applied: string[] = [];
  for (const file of files) {
    const already = await db
      .prepare("SELECT name FROM _migrations WHERE name = ?")
      .bind(file)
      .first<{ name: string }>();
    if (already) continue;
    await db.exec(readFileSync(path.join(migrationsDir, file), "utf8"));
    await db
      .prepare("INSERT INTO _migrations (name, applied_at) VALUES (?, ?)")
      .bind(file, Date.now())
      .run();
    applied.push(file);
  }
  return applied;
}

export function makeDb(dbPath = ":memory:"): DbLike {
  return new D1Shim(dbPath);
}
