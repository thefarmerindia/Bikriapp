/**
 * One-time-password login.
 *
 * Email is the identity; the code proves whoever holds the inbox. The design
 * has three independent walls, none of which is strong alone:
 *   1. a code lasts 5 minutes,
 *   2. it dies after 5 wrong guesses (each guess re-hashes and compares), and
 *   3. the request side is throttled — max 5 codes per address per hour with a
 *      60-second resend cooldown.
 * Brute force needs to beat all three at once, and the codes are scrypt-hashed
 * at rest so a dumped database is not a dump of working codes.
 *
 * Account enumeration is prevented the same way password login prevents it:
 * a wrong code, an expired code, a missing code and an address with no account
 * all answer with the same words. Only a CORRECT code reveals that an account
 * exists — and whoever typed the code has already proven they own the inbox.
 */
import postgres from 'postgres';
import type { Caller, Db } from './accounts.js';
import { AuthError, sessionForUser } from './accounts.js';
import { hashPassword, hashCode, maskEmail, normaliseEmail, otpCode, verifyPassword } from './auth.js';

/** Code lives for 5 minutes — long enough, short enough. */
/** A code survives 5 wrong guesses, then dies. */
export const OTP_MAX_ATTEMPTS = 5;
/** Nobody needs more than 5 codes an hour. */
export const OTP_REQUESTS_PER_HOUR = 5;
/** And not two in the same minute. */
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;

const GENERIC_BAD_CODE = 'That code is not right — or it has expired.';

export interface DeliverCode {
  (email: string, code: string): Promise<void>;
}

export interface OtpRequestResult {
  ok: true;
  /** Which inbox the code went to — e.g. "a***@gmail.com". */
  emailMasked: string;
  /** Only ever in dev mode, where there is no real mailbox. Never set otherwise. */
  devCode: string | null;
}

export async function requestOtp(
  sql: Db,
  rawEmail: string,
  deliver: DeliverCode,
  opts: { dev?: boolean } = {},
): Promise<OtpRequestResult> {
  const email = normaliseEmail(rawEmail);
  if (email === null) throw new AuthError('Enter a valid email address.');

  const [cooldown] = await sql<{ last: Date }[]>`
    SELECT requested_at AS last FROM otp_codes
    WHERE email = ${email} ORDER BY requested_at DESC LIMIT 1`;
  if (cooldown && Date.now() - cooldown.last.getTime() < OTP_RESEND_COOLDOWN_MS) {
    throw new AuthError('Wait about a minute between codes.', 429);
  }

  const [sent] = await sql<{ n: number }[]>`
    SELECT count(*) AS n FROM otp_sends
    WHERE email = ${email} AND sent_at > now() - interval '1 hour'`;
  if ((sent?.n ?? 0) >= OTP_REQUESTS_PER_HOUR) {
    throw new AuthError('Too many codes for this address. Try again in about an hour.', 429);
  }

  // Any outstanding code for this address is already dead: the newest one wins.
  await sql`UPDATE otp_codes SET used_at = now() WHERE email = ${email} AND used_at IS NULL`;

  const code = otpCode();
  const codeHash = await hashCode(code);
  await sql.begin(async (tx: postgres.TransactionSql) => {
    await tx`
      INSERT INTO otp_codes (email, code_hash, expires_at)
      VALUES (${email}, ${codeHash}, now() + interval '5 minutes')`;
    // Every send is a row, so the hourly throttle cannot be reset by deleting
    // codes. This is append-only, like the audit log.
    await tx`INSERT INTO otp_sends (email) VALUES (${email})`;
  });

  await deliver(email, code);
  return { ok: true, emailMasked: maskEmail(email), devCode: opts.dev === true ? code : null };
}

/**
 * Consumes a code for `rawEmail`: a wrong code, an expired code, a spent code
 * and a code that was never sent all answer with the same generic words. On
 * success the code is burned here — it cannot be replayed, either through
 * `/api/otp/verify` or as the proof on a signup call.
 *
 * This is the ONE place a code is judged. Sign-in, staff tools and signup all
 * call it, so the walls around a code (5-minute life, 5 attempts then death)
 * cannot be tuned differently per door.
 */
export async function consumeCode(sql: Db, rawEmail: string, code: string): Promise<string> {
  const email = normaliseEmail(rawEmail);
  if (email === null || code.length === 0) throw new AuthError(GENERIC_BAD_CODE, 401);

  const [row] = await sql<{ id: string; code_hash: string; attempts: number }[]>`
    SELECT id, code_hash, attempts FROM otp_codes
    WHERE email = ${email} AND used_at IS NULL AND expires_at > now()
    ORDER BY requested_at DESC LIMIT 1`;
  if (!row) throw new AuthError(GENERIC_BAD_CODE, 401);

  // Over the attempts budget already? The code is spent; let the generic path
  // answer.
  if (row.attempts >= OTP_MAX_ATTEMPTS) {
    await sql`UPDATE otp_codes SET used_at = now() WHERE id = ${row.id}`;
    throw new AuthError(GENERIC_BAD_CODE, 401);
  }

  const correct = await verifyPassword(code, row.code_hash);
  if (!correct) {
    const attempts = row.attempts + 1;
    // The final wrong guess burns the code too, so there is no "one more try"
    // left hanging.
    await sql`
      UPDATE otp_codes SET attempts = ${attempts}, used_at = CASE
        WHEN ${attempts} >= ${OTP_MAX_ATTEMPTS} THEN now() ELSE NULL END
      WHERE id = ${row.id}`;
    throw new AuthError(GENERIC_BAD_CODE, 401);
  }

  await sql`UPDATE otp_codes SET used_at = now() WHERE id = ${row.id}`;
  return email;
}

export async function verifyOtp(
  sql: Db,
  rawEmail: string,
  code: string,
  userAgent: string | undefined,
): Promise<{ token: string; user: Caller }> {
  const email = await consumeCode(sql, rawEmail, code);

  const [user] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${email}`;
  if (!user) throw new AuthError(GENERIC_BAD_CODE, 401);

  const { token, caller } = await sessionForUser(sql, user.id, userAgent);
  return { token, user: caller };
}

/**
 * Forgot-password. The code takes the place of the old password: whoever can
 * spend a fresh code for the inbox owns it, so they may set a new password.
 * The code burns here — as above — and being an address with NO account is
 * indistinguishable from a wrong code, so nothing leaks about who is signed up.
 */
export async function resetPassword(
  sql: Db,
  rawEmail: string,
  code: string,
  newPassword: string,
  userAgent: string | undefined,
): Promise<{ token: string; user: Caller }> {
  const email = await consumeCode(sql, rawEmail, code);
  if (newPassword.length < 8) throw new AuthError('Password must be at least 8 characters.');

  const [user] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${email}`;
  if (!user) throw new AuthError(GENERIC_BAD_CODE, 401);

  await sql`UPDATE users SET password_hash = ${await hashPassword(newPassword)} WHERE id = ${user.id}`;

  const { token, caller } = await sessionForUser(sql, user.id, userAgent);
  return { token, user: caller };
}