import postgres from 'postgres';
import { HttpError } from './http.js';

let client: postgres.Sql<{}> | null = null;

/** Lazily-created, instance-wide Postgres client (reused across warm serverless invocations). */
export function db(): postgres.Sql<{}> {
  if (client) return client;
  const url = process.env.DATABASE_URL;
  if (!url) throw new HttpError(503, 'Database is not configured. Set DATABASE_URL.', 'DB_NOT_CONFIGURED');
  const sslEnv = (process.env.DATABASE_SSL || '').toLowerCase();
  const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  const ssl = sslEnv === 'disable' || (isLocal && sslEnv !== 'require') ? false : 'require';
  client = postgres(url, {
    max: Number(process.env.DATABASE_POOL_MAX || 3),
    idle_timeout: 20,
    connect_timeout: 15,
    prepare: false, // compatible with PgBouncer / Supabase transaction pooler
    ssl,
    transform: postgres.camel,
    onnotice: () => {},
    // Keep DATE columns as plain 'YYYY-MM-DD' strings (no timezone shifting).
    types: { date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x } } as any,
  });
  return client;
}

export type Sql = postgres.Sql<{}>;
