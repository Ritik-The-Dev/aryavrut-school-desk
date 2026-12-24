import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

export function createPool(connectionString: string): Pool {
  if (!connectionString) throw new Error('DATABASE_URL is not configured');
  const needsSsl =
    /sslmode=require/i.test(connectionString) || /neon\.tech/i.test(connectionString);
  return new Pool({
    connectionString,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    max: Number(process.env.PG_POOL_MAX ?? 5),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });
}

type GlobalWithPool = typeof globalThis & { __aryavrutPool?: Pool };

export function getPool(): Pool {
  const g = globalThis as GlobalWithPool;
  if (!g.__aryavrutPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not configured');
    g.__aryavrutPool = createPool(url);
  }
  return g.__aryavrutPool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, params);
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
