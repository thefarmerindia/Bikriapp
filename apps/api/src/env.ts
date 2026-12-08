/**
 * Minimal .env loader — reads the repo-root .env (shared with the frozen
 * prototype) and populates process.env without overriding existing values.
 */
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export async function dotenv(opts: { cwd: string }): Promise<void> {
  try {
    const dir = opts.cwd.endsWith('/') ? opts.cwd : opts.cwd + '/';
    const raw = await readFile(pathToFileURL(dir + '.env'), 'utf8');
    for (const line of raw.split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq <= 0) continue;
      const key = t.slice(0, eq).trim();
      const value = t.slice(eq + 1).trim();
      if (key && process.env[key] === undefined) process.env[key] = value;
    }
  } catch {
    /* no .env — rely on process.env (tests, CI or explicit export) */
  }
}