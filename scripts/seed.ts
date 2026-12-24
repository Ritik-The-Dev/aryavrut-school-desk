import { loadEnv } from './lib/env';

async function main() {
  loadEnv();
  const { createPool } = await import('../src/db/pool');
  const { runMigrations } = await import('./migrate');
  const { seedDatabase } = await import('./lib/seed-core');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const pool = createPool(url);
  try {
    await runMigrations(pool);
  } finally {
    await pool.end();
  }
  const summary = await seedDatabase();
  console.log('[seed] loaded synthetic school:', summary);
  const { getPool } = await import('../src/db/pool');
  await getPool().end();
}

main().catch((error) => {
  console.error('[seed] failed:', error);
  process.exitCode = 1;
});
