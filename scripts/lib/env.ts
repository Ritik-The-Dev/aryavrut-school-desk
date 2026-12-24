import { existsSync } from 'node:fs';
import path from 'node:path';
import { config } from 'dotenv';

let loaded = false;

/** Loads .env.local (then .env) for scripts run outside Next.js. */
export function loadEnv(): void {
  if (loaded) return;
  const root = process.cwd();
  for (const file of ['.env.local', '.env']) {
    const full = path.join(root, file);
    if (existsSync(full)) config({ path: full, override: false, quiet: true });
  }
  loaded = true;
}

export function requireEnv(name: string): string {
  loadEnv();
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Copy .env.example to .env.local or run npm run setup.`);
  return value;
}
