import { SCHEMA_STATEMENTS } from "./schema";
import type { Env } from "./types";

type Op =
  | { op: "all"; sql: string; params?: unknown[] }
  | { op: "run"; sql: string; params?: unknown[] }
  | { op: "batch"; statements: { sql: string; params?: unknown[] }[] }
  | { op: "multi"; statements: { sql: string; params?: unknown[] }[] };

function clean(params: unknown[] = []): unknown[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === "boolean") return p ? 1 : 0;
    return p;
  });
}

/**
 * Single SQLite-backed Durable Object owns every table. The Worker only talks
 * to it through these three operations, so there is one writer and no races.
 */
export class RaqibDB implements DurableObject {
  private ctx: DurableObjectState;

  private ready = false;

  constructor(ctx: DurableObjectState, _env: Env) {
    this.ctx = ctx;
    ctx.blockConcurrencyWhile(async () => {
      this.ensureSchema();
    });
  }

  /** CREATE IF NOT EXISTS on every fresh instance, so new tables land on deploy. */
  private ensureSchema(): void {
    if (this.ready) return;
    for (const statement of SCHEMA_STATEMENTS) {
      this.ctx.storage.sql.exec(statement);
    }
    // additive column migrations for tables that already exist
    const columns: [string, string][] = [
      ["users", "verified INTEGER NOT NULL DEFAULT 1"],
      ["users", "plan TEXT NOT NULL DEFAULT 'free'"],
      ["users", "site_limit INTEGER NOT NULL DEFAULT 3"],
      ["users", "signup_ip TEXT"],
      ["users", "name TEXT"],
      ["users", "handle TEXT"],
      ["sites", "badge_token TEXT"],
      ["incidents", "ref TEXT"],
      ["sites", "paused_until INTEGER"],
      ["sites", "next_security_at INTEGER"],
      ["users", "seen_version TEXT"],
      ["sites", "bypass_name TEXT"],
      ["sites", "bypass_value TEXT"],
      ["settings", "email_alerts INTEGER NOT NULL DEFAULT 0"],
      ["settings", "alert_email TEXT"],
      ["settings", "webhook_url TEXT"],
      ["settings", "webhook_enabled INTEGER NOT NULL DEFAULT 0"],
      ["rollup_hourly", "hist TEXT"],
      ["rollup_daily", "hist TEXT"],
      ["alerts", "user_id TEXT"]
    ];
    for (const [table, column] of columns) {
      try {
        this.ctx.storage.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`);
      } catch {
        /* already there */
      }
    }
    this.ready = true;
  }

  async fetch(request: Request): Promise<Response> {
    let payload: Op;
    try {
      payload = (await request.json()) as Op;
    } catch {
      return Response.json({ error: "bad request" }, { status: 400 });
    }
    const sql = this.ctx.storage.sql;
    try {
      this.ensureSchema();
      if (payload.op === "all") {
        const rows = [...sql.exec(payload.sql, ...clean(payload.params))];
        return Response.json({ rows });
      }
      if (payload.op === "run") {
        const cursor = sql.exec(payload.sql, ...clean(payload.params));
        return Response.json({ rowsWritten: cursor.rowsWritten });
      }
      if (payload.op === "multi") {
        const out: unknown[][] = [];
        for (const statement of payload.statements) {
          out.push([...sql.exec(statement.sql, ...clean(statement.params))]);
        }
        return Response.json({ results: out });
      }
      if (payload.op === "batch") {
        const out: unknown[][] = [];
        for (const statement of payload.statements) {
          out.push([...sql.exec(statement.sql, ...clean(statement.params))]);
        }
        return Response.json({ results: out });
      }
      return Response.json({ error: "unknown op" }, { status: 400 });
    } catch (error) {
      return Response.json(
        { error: error instanceof Error ? error.message : String(error) },
        { status: 500 },
      );
    }
  }
}

function stub(env: Env) {
  return env.DB.get(env.DB.idFromName("main"));
}

async function call<T>(env: Env, payload: Op): Promise<T> {
  const response = await stub(env).fetch("https://raqib.internal/sql", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  const body = (await response.json()) as { rows?: T; error?: string };
  if (body.error) throw new Error(`db: ${body.error}`);
  return body as T;
}

export async function all<T = Record<string, unknown>>(
  env: Env,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const body = await call<{ rows: T[] }>(env, { op: "all", sql, params });
  return body.rows ?? [];
}

export async function first<T = Record<string, unknown>>(
  env: Env,
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await all<T>(env, sql, params);
  return rows.length ? rows[0] : null;
}

export async function run(
  env: Env,
  sql: string,
  params: unknown[] = [],
): Promise<void> {
  await call(env, { op: "run", sql, params });
}

/** Several reads in a single round trip to the object. */
export async function select<T extends unknown[]>(
  env: Env,
  statements: { sql: string; params?: unknown[] }[],
): Promise<T> {
  const body = await call<{ results: unknown[] }>(env, { op: "multi", statements });
  return (body.results ?? []) as T;
}

export async function batch(
  env: Env,
  statements: { sql: string; params?: unknown[] }[],
): Promise<void> {
  await call(env, { op: "batch", statements });
}
