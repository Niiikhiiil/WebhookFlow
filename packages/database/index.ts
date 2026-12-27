import { DatabaseSync } from "node:sqlite";
import pg from "pg";
import fs from "node:fs";
import path from "node:path";
import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import { env, root } from "../config/index.ts";
export { sql };
export const postgres = env.DATABASE_PROVIDER === "postgresql";
if (!postgres && env.DATABASE_PROVIDER !== "sqlite")
  throw Error("Unknown provider");
const url = env.DATABASE_URL!;
if (!url?.startsWith(postgres ? "postgresql://" : "file:"))
  throw Error("Invalid database URL");
const dialect = postgres ? new PgDialect() : new SQLiteSyncDialect();
const pool = postgres ? new pg.Pool({ connectionString: url }) : null;
pg.types.setTypeParser(20, Number);
export function sqlite(file: string) {
  const name = path.resolve(root, file.slice(5));
  fs.mkdirSync(path.dirname(name), { recursive: true });
  const db = new DatabaseSync(name);
  db.exec(
    "pragma busy_timeout=5000; pragma journal_mode=WAL; pragma foreign_keys=ON;",
  );
  return db;
}
const db = postgres ? null : sqlite(url);
export async function migrate() {
  const script = fs.readFileSync(
    root + "packages/database/" + env.DATABASE_PROVIDER + ".sql",
    "utf8",
  );
  if (pool) await pool.query("BEGIN;" + script + "COMMIT;");
  else db!.exec("BEGIN IMMEDIATE;" + script + "COMMIT;");
}
export type Row = Record<string, any>;
export type Query = (s: SQL) => Promise<Row[]>;
let tail = Promise.resolve();
export async function tx<T>(fn: (q: Query) => Promise<T>): Promise<T> {
  const client = await pool?.connect();
  let release = () => {};
  if (!client) {
    const last = tail;
    tail = new Promise<void>((r) => (release = r));
    await last;
  }
  const exec = async (s: string) => (client ? client.query(s) : db!.exec(s));
  try {
    await exec(client ? "BEGIN" : "BEGIN IMMEDIATE");
    const result = await fn(async (s) => {
      const { sql: text, params } = dialect.sqlToQuery(s);
      return client
        ? (await client.query(text, params)).rows
        : db!.prepare(text).all(...(params as any[]));
    });
    await exec("COMMIT");
    return result;
  } catch (e) {
    await exec("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client?.release();
    release();
  }
}
export const query: Query = (s) => tx((q) => q(s));
export const lock = postgres ? sql.raw(" FOR UPDATE") : sql.empty();
export const audit = (
  q: Query,
  p: string,
  action: string,
  subject: string,
  actor = "system",
) =>
  q(
    sql`insert into activity(project,created,action,subject,actor) values(${p},${Date.now()},${action},${subject},${actor})`,
  );
export async function close() {
  db?.close();
  await pool?.end();
}
