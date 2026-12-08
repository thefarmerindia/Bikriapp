/**
 * Reads the repo-root .env into process.env, without overriding anything already
 * set there.
 *
 * It exists because the scripts that matter most were the ones that silently did
 * not run. Both the migration runner and the RLS audit read DATABASE_URL straight
 * from the environment, so they only worked for whoever happened to have it
 * exported in their shell. Anyone opening a new terminal got
 * "DATABASE_URL is not set" and, in the audit's case, skipped the one gate that
 * proves tenants are isolated.
 */
import { readFileSync } from 'node:fs';

export function loadDotenv(from: URL): void {
  try {
    const raw = readFileSync(from, 'utf8');
    for (const line of raw.split('\n')) {
      const t = line.trim();
      if (t === '' || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq <= 0) continue;
      const key = t.slice(0, eq).trim();
      // A real environment variable always wins: that is how CI overrides the file.
      if (process.env[key] === undefined) process.env[key] = t.slice(eq + 1).trim();
    }
  } catch {
    /* no .env — rely on the real environment, as CI does */
  }
}
