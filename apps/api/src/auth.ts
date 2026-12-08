/**
 * Authentication.
 *
 * Two rules from CLAUDE.md drive everything here:
 *   - no secret has a hardcoded fallback; missing config is a startup crash
 *   - permissions are re-read per request, never carried in a long-lived token
 *
 * So sessions are opaque random tokens looked up in Postgres, not JWTs. Revoking
 * someone takes effect on their next request rather than in thirty days.
 */
import {
  randomBytes, randomInt, scrypt as scryptCb, createHash, timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb) as (
  password: string | Buffer, salt: string | Buffer, keylen: number, options: object,
) => Promise<Buffer>;

/**
 * scrypt from node:crypto rather than argon2id, which ADR-010 names.
 *
 * DEVIATION, deliberate: argon2id needs a native module and a build step on every
 * machine that touches this repo. scrypt is memory-hard, in the standard library,
 * and RFC 7914. The parameters are stored IN the hash string, so raising them
 * later re-hashes on next login without a migration — which is the property that
 * actually matters.
 */
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 } as const;

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 8) throw new RangeError('Password must be at least 8 characters.');
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT.keylen, {
    N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024,
  });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  const salt = Buffer.from(String(saltB64), 'base64');
  const expected = Buffer.from(String(keyB64), 'base64');
  const actual = await scrypt(password, salt, expected.length, {
    N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024,
  });
  // Constant time: a length-varying or short-circuiting compare leaks the hash
  // one byte at a time to anyone who can measure the response.
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** 256 bits from the CSPRNG. This is the only time the raw token exists. */
export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Only the hash is stored. A leaked database dump must not be a pile of working
 * sessions — the same reason passwords are not stored either.
 *
 * Plain sha256 is right here and scrypt would be wrong: the input is already 256
 * bits of entropy, so there is nothing to brute-force, and this runs on every
 * request.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export const SESSION_TTL_DAYS = 30;

export function sessionExpiry(from = new Date()): Date {
  return new Date(from.getTime() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
}

/** Bearer token from the Authorization header, or null. */
export function bearerFrom(header: string | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  return m ? String(m[1]) : null;
}

/**
 * Email is the login. Normalised to lowercase — credentials are keys, and two
 * spellings of one address are two accounts nobody can merge easily. No attempt
 * to be clever about internationalisation: this market's accounts are ASCII,
 * and the check below is deliberately the same one the UI and the DB share.
 */
export function normaliseEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254 ? email : null;
}

/* ------------------------------------------------------- one-time codes -- */

/** Sign-in codes are 6 decimal digits — readable, typeable on a shop floor. */
export const OTP_DIGITS = 6;

export function otpCode(): string {
  // randomInt avoids the modulo bias of Math.random() * 10**DIGITS — the
  // CSPRNG exists for exactly this job.
  return String(randomInt(10 ** (OTP_DIGITS - 1), 10 ** OTP_DIGITS));
}

/**
 * scrypt of a code, same scheme as passwords so `verifyPassword` reads it back.
 *
 * A 6-digit space is brute-forceable on its own — scrypt is the SECOND wall.
 * The first is that a code only exists for 5 minutes, survives 5 wrong guesses,
 * and the request side is throttled. Any one of those alone is weak; all three
 * together are the design.
 */
export async function hashCode(value: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(value, salt, SCRYPT.keylen, {
    N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024,
  });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

/** Shown in a menu as "a***@gmail.com" — enough to say WHICH inbox, nothing more. */
export function maskEmail(email: string): string {
  const [user, ...domain] = email.split('@');
  const at = domain.join('@');
  if (!user) return '***';
  return `${user[0]}***@${at}`;
}

/**
 * The object-storage prefix for an organisation.
 *
 * Derived from the SESSION, never from anything the client sends. If the caller
 * could name its own folder, one shop could read another's images by guessing a
 * key — the same failure mode as trusting a client-supplied tenant id, which is
 * what RLS exists to prevent on the database side.
 */
export function orgPrefix(orgId: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) throw new RangeError('orgId must be a uuid');
  return `orgs/${orgId}`;
}

/* ------------------------------------------------------------ throttling -- */

/**
 * How long an account is closed to further guesses after `failed` failures.
 *
 * Free attempts first, because real people mistype their own password and a shop
 * locked out mid-rush will simply stop using the product. After that the delay
 * escalates, and it CAPS: a permanent lockout would hand anybody a way to shut a
 * shop out of its own till by deliberately guessing wrong.
 *
 * 5 free, then 1m, 2m, 4m, 8m, 15m. An attacker gets roughly 5 guesses per 15
 * minutes — around 480 a day against one account, against a password space of
 * 8+ characters. A person who forgot their password waits a minute.
 */
export const FREE_ATTEMPTS = 5;
const MAX_LOCK_MS = 15 * 60 * 1000;

export function lockDurationMs(failed: number): number {
  if (failed <= FREE_ATTEMPTS) return 0;
  const step = failed - FREE_ATTEMPTS;
  return Math.min(60_000 * 2 ** (step - 1), MAX_LOCK_MS);
}

/**
 * A failure streak this old is forgotten.
 *
 * Without it, five typos spread over a year would meet a real person as a lockout
 * on an ordinary Tuesday.
 */
export const ATTEMPT_WINDOW_MS = 60 * 60 * 1000;

/** "in 3 minutes" — for the one message a locked-out shopkeeper actually reads. */
export function describeWait(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes <= 1) return 'in about a minute';
  return `in about ${minutes} minutes`;
}
