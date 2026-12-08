/**
 * The API: accounts, sessions, and tenant-scoped object storage.
 *
 * The browser never talks to B2 directly. This server holds the B2 application
 * key server-side, accepts the upload over HTTP, writes the object into a local
 * cache directory and mirrors it to B2 (source of truth). Reads serve from the
 * local cache first and fall back to B2 when the local file is gone — so a fresh
 * session that lost its browser cache still renders everything, exactly as long
 * as the object key survives in the data model.
 *
 * This is the mechanical replacement for ASSUMPTION A-012 (the embedded B2 key).
 *
 * Object keys are namespaced per organisation as `orgs/<orgId>/...`, and that
 * prefix comes from the SESSION — never from anything the caller sends. If a
 * client could name its own folder, one shop would read another's images by
 * guessing a key: the same failure RLS prevents on the database side.
 */
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { z } from 'zod';
import {
  countInvoicesOnDay, daysRemaining, effectiveStatus, GRACE_DAYS, mayAddBills,
  PLANS, planOf, todayBillingDay,
} from '@myshop/domain';
import { bearerFrom, orgPrefix } from './auth.js';
import { isPristine, stashKey } from './shop-doc.js';
import { randomBytes } from 'node:crypto';
import {
  AuthError, addEmployee, listStaff, login, logout, pruneDeadSessions, resolveSession, setOrgPlan,
  signup, updateEmployee, type Caller,
} from './accounts.js';
import { dotenv } from './env.js';
import { buildDeliver, otpChannelFromEnv, type OtpChannel } from './email.js';
import { configureMedia, uploadObject, getObject, listObjects, headObject } from './media.js';
import { consumeCode, requestOtp, resetPassword, verifyOtp } from './otp.js';
import { localPath, hasLocal, writeLocal } from './storage.js';
import { FOLDER_OK, KEY_OK } from './keys.js';
import type { ServerResponse } from 'node:http';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

/* ------------------------------------------------------------- config -- */

dotenv({ cwd: ROOT }).then(() => {
  const envSchema = z.object({
    B2_KEY_ID: z.string().min(8, 'Set B2_KEY_ID in the root .env.'),
    B2_APP_KEY: z.string().min(8, 'Set B2_APP_KEY in the root .env.'),
    B2_BUCKET: z.string().min(1, 'Set B2_BUCKET in the root .env.'),
    B2_ENDPOINT: z.string().min(1).default('s3.us-west-004.backblazeb2.com'),
    B2_REGION: z.string().min(1).default('us-west-004'),
    API_PORT: z.coerce.number().int().positive().default(5070),
    UPLOADS_DIR: z.string().default(join(ROOT, 'apps/api/uploads')),
    // The APP role, never the owner: a superuser ignores every RLS policy.
    // See migrations/0002_app_role.sql and docs/HISTORY.md.
    DATABASE_URL: z.string().min(1, 'Set DATABASE_URL (use the myshop_app role).'),
  });

  const env = envSchema.safeParse(process.env);
  if (!env.success) {
    console.error('Configuration error — refusing to start:');
    for (const issue of env.error.issues) console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
    process.exit(1);
  }

  // The OTP channel is declared, never silently defaulted past dev. A future
  // paid channel must be switched on in env, not patched in code.
  const otpChannel: OtpChannel = otpChannelFromEnv();
  const deliverCode = buildDeliver(otpChannel);
  console.log(`[otp] sign-in codes travel by "${otpChannel}"`);

  const { B2_KEY_ID, B2_APP_KEY, B2_BUCKET, B2_ENDPOINT, API_PORT, UPLOADS_DIR } = env.data;

  /*
   * Development must not share a bucket with production.
   *
   * Both pointed at "shopdb" until 2026-09-11. A shop document lives at
   * orgs/<orgId>/state.json, so a local machine writing under an org id that
   * also exists live would overwrite that shop's entire catalogue, khata and
   * sale history — with no error, because the write is perfectly valid. Nothing
   * was lost, but only because no local id happened to match.
   *
   * The convention is a "-dev" suffix, and it is enforced rather than
   * documented, because a documented convention is one someone has not read.
   */
  if (process.env['NODE_ENV'] !== 'production' && !B2_BUCKET.endsWith('-dev')) {
    console.error(
      `FATAL: B2_BUCKET is "${B2_BUCKET}" and NODE_ENV is not production.\n` +
      'Development shares Backblaze with the live shops, and a matching org id\n' +
      'silently overwrites a real shop. Point B2_BUCKET at a bucket whose name\n' +
      'ends in "-dev", or set NODE_ENV=production if this really is the server.',
    );
    process.exit(1);
  }
  // Printed because it is the setting most worth seeing before anything is written.
  console.log(`[b2] bucket "${B2_BUCKET}"`);

  configureMedia({ keyId: B2_KEY_ID, appKey: B2_APP_KEY, bucket: B2_BUCKET, endpoint: B2_ENDPOINT, region: env.data.B2_REGION });

  const sql = postgres(env.data.DATABASE_URL, { max: 10, prepare: false });
  void sql`SELECT rolsuper FROM pg_roles WHERE rolname = current_user`
    .then(([r]) => {
      if (r?.['rolsuper'] === true) {
        console.error(
          'FATAL: the API is connected as a SUPERUSER, which bypasses every RLS policy.\n' +
          'Tenant isolation would not be in effect. Point DATABASE_URL at myshop_app.',
        );
        process.exit(1);
      }
    })
    .catch(() => { /* the first real query will surface a bad URL */ });

  start(API_PORT, UPLOADS_DIR, sql, { otpChannel, deliverCode });
});

/* ----------------------------------------------------------- helpers -- */

/* The folder and key rules live in keys.ts, where one test holds them together. */

/**
 * `decodeURIComponent` throws URIError on a malformed escape — `/%` is enough.
 * It was called unguarded on every request in the ACCESS LOG, with no
 * process-level handler, so any scanner that sent a bad URL killed the API and
 * left systemd to restart it. It happened five times before anyone looked.
 */
function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function safeName(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 60) || 'image';
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};
function mimeFor(name: string): string {
  const m = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? MIME[m[0]] ?? 'application/octet-stream' : 'application/octet-stream';
}

const MAX_UPLOAD = 15 * 1024 * 1024; // 15 MB — product photos, not videos

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

/* ------------------------------------------------------------ routes -- */

/**
 * POST /api/upload
 * Headers: x-folder (see FOLDERS in keys.ts), x-filename (original file name).
 * Body: raw image bytes.
 * Response: 201 { "key": "web/<folder>/<timestamp>_<name>" }
 */
async function handleUpload(
  req: import('node:http').IncomingMessage, res: ServerResponse,
  uploadsDir: string, caller: Caller,
): Promise<void> {
  const folder = String(req.headers['x-folder'] ?? '').replace(/^web\//, '');
  const filename = String(req.headers['x-filename'] ?? '');
  if (!FOLDER_OK.test(folder)) return json(res, 400, { error: `x-folder must match ${FOLDER_OK}` });

  const declared = Number(req.headers['content-length'] ?? '0');
  if (Number.isFinite(declared) && declared > MAX_UPLOAD) return json(res, 413, { error: 'Upload too large.' });

  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of req) {
      total += (chunk as Buffer).length;
      if (total > MAX_UPLOAD) return json(res, 413, { error: 'Upload too large.' });
      chunks.push(chunk as Buffer);
    }
    const bytes = new Uint8Array(Buffer.concat(chunks));
    const clean = safeName(filename);
    // The org segment comes from the session. A caller cannot write outside its
    // own folder even by sending a crafted x-folder.
    const key = `${orgPrefix(caller.orgId)}/${folder}/${Date.now()}_${clean}`;
    const contentType = req.headers['content-type'] || mimeFor(clean);

    // Local cache first, B2 mirror second — but bake the "no mirror, no save"
    // rule in: if B2 is down the upload fails instead of silently being local-only.
    try {
      await uploadObject({ key, body: bytes, contentType });
      await writeLocal(uploadsDir, key, bytes);
    } catch (err) {
      console.error('B2 mirror failed for', key, err instanceof Error ? err.message : err);
      return json(res, 502, { error: 'B2 unreachable; upload not saved.' });
    }
    return json(res, 201, { key });
  } catch (err) {
    console.error('upload failed', err instanceof Error ? err.message : err);
    return json(res, 500, { error: 'Upload failed.' });
  }
}

/**
 * GET /api/objects/web/<folder>/<name>
 * Serves the key from the local cache when present, otherwise from B2 (which
 * then lands in the local cache too).
 */
async function handleObject(
  req: import('node:http').IncomingMessage,
  res: ServerResponse,
  key: string,
  uploadsDir: string,
  caller: Caller,
): Promise<void> {
  if (!KEY_OK.test(key)) return json(res, 404, { error: 'Object not found.' });
  // The check that makes the prefix mean anything. 404 rather than 403: telling
  // a caller an object exists but is not theirs is itself a disclosure.
  if (!key.startsWith(`${orgPrefix(caller.orgId)}/`)) {
    return json(res, 404, { error: 'Object not found.' });
  }
  try {
    if (!await hasLocal(uploadsDir, key)) {
      const bytes = await getObject({ key });
      await writeLocal(uploadsDir, key, bytes);
    }
    const file = await readFile(localPath(uploadsDir, key));
    res.writeHead(200, { 'content-type': mimeFor(key), 'content-length': String(file.length) });
    res.end(file);
  } catch (err) {
    if ((err as { status?: number }).status === 404) return json(res, 404, { error: 'Object not found.' });
    console.error('GET object failed for', key, err instanceof Error ? err.message : err);
    return json(res, 500, { error: 'Failed to read object.' });
  }
}

/* ----------------------------------------------------------- shop size -- */

/**
 * The whole shop is one document, so its size is a hard operational limit rather
 * than a detail. Measured against this server:
 *
 * | invoices | document | save  |
 * |---------:|---------:|------:|
 * |      500 |   0.4 MB |  3.8s |
 * |    3,000 |   2.4 MB |  6.6s |
 * |    6,500 |   5.1 MB |  9.4s |
 * |   ~7,300 |   8.0 MB | refused |
 *
 * A shop writing 30 bills a day reaches the ceiling in roughly eight months, and
 * finds saving sluggish long before that. Raising the cap does not help — it buys
 * months at the price of minute-long saves. The fix is to stop sending the whole
 * shop on every edit, which is what docs/SYNC_PROTOCOL.md and packages/sync are
 * for; see TASKS 20.
 *
 * Until then the one thing that must not happen is a shop quietly ceasing to back
 * itself up. So the size travels with every response, and the client warns with
 * months of headroom rather than discovering the wall by hitting it.
 */
/**
 * Origins allowed to call this API, or null for "any" (development only).
 *
 * Required under NODE_ENV=production for the same reason AUTH_OTP_CHANNEL is: a
 * deploy that forgets it should stop, not quietly serve the whole internet.
 */
const ALLOWED_ORIGINS: readonly string[] | null = (() => {
  const raw = process.env['ALLOWED_ORIGINS']?.trim();
  if (raw === undefined || raw === '') {
    if (process.env['NODE_ENV'] === 'production') {
      throw new Error(
        'ALLOWED_ORIGINS is not set and NODE_ENV=production. Set it to your web ' +
        'origin, e.g. ALLOWED_ORIGINS=https://app.example.com',
      );
    }
    return null;
  }
  return raw.split(',').map((o) => o.trim()).filter((o) => o !== '');
})();

const STATE_MAX_BYTES = 8 * 1024 * 1024;
/** Warn from 60%: at 30 bills a day that is about three months of notice. */
const STATE_WARN_BYTES = Math.floor(STATE_MAX_BYTES * 0.6);

/* ------------------------------------------------------- shop revisions -- */

/**
 * A revision is the hash of the stored bytes — an ETag by another name.
 *
 * Deriving it from content rather than keeping a counter means there is no extra
 * state to lose, no migration, and no way for the number to disagree with what is
 * actually in the file.
 */
function revisionOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 32);
}

/** The revision of a shop that has never been saved. */
const EMPTY_REV = 'empty';

async function readCurrent(key: string): Promise<{ rev: string; state: unknown }> {
  try {
    const bytes = await getObject({ key });
    return { rev: revisionOf(bytes), state: JSON.parse(Buffer.from(bytes).toString('utf8')) };
  } catch (err) {
    if ((err as { status?: number }).status === 404) return { rev: EMPTY_REV, state: null };
    throw err;
  }
}

/* --------------------------------------------------------------- app -- */

async function readJson(req: import('node:http').IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    total += (chunk as Buffer).length;
    // Auth bodies are tiny; the state document is the whole shop.
    if (total > STATE_MAX_BYTES) {
      throw new AuthError(
        'This shop is now too large to save in one piece. Nothing has been lost — '
        + 'it is still on this device — but it can no longer reach the cloud. '
        + 'Please get in touch.',
        413,
      );
    }
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new AuthError('Body must be JSON.', 400);
  }
}

// Every string is bounded. Nothing here was, so a signup with a 100,000-character
// shop name was accepted and stored — measured. A field with no ceiling is a row
// with no ceiling, and the person who finds that first will not be a shopkeeper.
//
// The limits are generous enough that no real shop meets them: the longest legal
// name in the GST register is far under 200, and 10 lines of address is already
// more than a receipt can print.
const NAME_MAX = 200;
const EMAIL_MAX = 254;
// scrypt is not sensitive to input length (2 MB hashes as fast as 8 bytes,
// measured), so this is about storage and sanity, not CPU.
const PASSWORD_MAX = 512;

const signupBody = z.object({
  shopName: z.string().min(1).max(NAME_MAX), ownerName: z.string().min(1).max(NAME_MAX),
  email: z.string().min(1).max(EMAIL_MAX), password: z.string().min(8).max(PASSWORD_MAX),
  // A six-digit code proves the inbox is the signer's. Without a spendable
  // code there is no account.
  code: z.string().regex(/^\d{6}$/),
});
const loginBody = z.object({
  email: z.string().min(1).max(EMAIL_MAX), password: z.string().min(1).max(PASSWORD_MAX),
});
const resetPasswordBody = z.object({
  email: z.string().min(1).max(EMAIL_MAX),
  code: z.string().regex(/^\d{6}$/),
  password: z.string().min(8).max(PASSWORD_MAX),
});
const staffBody = z.object({
  name: z.string().min(1).max(NAME_MAX), email: z.string().min(1).max(EMAIL_MAX),
  password: z.string().min(8).max(PASSWORD_MAX),
  // Proof that the address belongs to the person being added, and that somebody
  // can actually read it. Without this an owner could bind a login to a typo and
  // nobody would find out until that person tried to reset their password.
  code: z.string().regex(/^\d{6}$/),
  role: z.string().min(1).max(40),
  // The shop's own word for the job. Free text on purpose — it grants nothing,
  // so there is nothing here to validate against a list.
  title: z.string().max(60).nullable().default(null),
  // null means every store, including ones added later.
  storeIds: z.array(z.string().uuid()).max(500).nullable().default(null),
  permissions: z.array(z.string().max(60)).max(100).default([]),
});
const staffPatchBody = z.object({
  role: z.string().min(1).max(40).optional(),
  title: z.string().max(60).nullable().optional(),
  storeIds: z.array(z.string().uuid()).max(500).nullable().optional(),
  permissions: z.array(z.string().max(60)).max(100).optional(),
  active: z.boolean().optional(),
});

const otpRequestBody = z.object({ email: z.string().min(1).max(EMAIL_MAX) });
const otpVerifyBody = z.object({
  email: z.string().min(1).max(EMAIL_MAX), code: z.string().min(1).max(20),
});

const planBody = z.object({ planId: z.string().min(1).max(40) });

/* --------------------------------------------------------- plan usage -- */

/**
 * How many invoices the shop has created TODAY, plus what its tier allows.
 *
 * Counted from the stored document on every read/write, so it can never disagree
 * with what the shop is actually running on. The day is the Asia/Kolkata
 * midnight-to-midnight calendar day, because that is the boundary an Indian
 * shop experiences (billingDay.ts).
 */
function invoicesOf(doc: unknown): { eventTime?: string }[] {
  const invoices = (doc as { invoices?: unknown } | null)?.invoices;
  return Array.isArray(invoices) ? invoices as { eventTime?: string }[] : [];
}

function planUsageFor(caller: Caller, doc: unknown) {
  const plan = planOf(caller.planId);
  const usedToday = countInvoicesOnDay(invoicesOf(doc), todayBillingDay());
  const remaining = plan.dailyBillLimit === null ? null
    : Math.max(0, plan.dailyBillLimit - usedToday);
  return {
    planId: plan.id, label: plan.label, dailyBillLimit: plan.dailyBillLimit,
    usedToday, remaining,
  };
}

/**
 * What the client is told about the subscription.
 *
 * `status` is the DERIVED one, never the stored column — the client must see
 * what is true now, not what a row last recorded. `daysRemaining` is what the
 * renewal notice counts down.
 */
function subscriptionFor(caller: Caller) {
  const sub = caller.subscription;
  return {
    planId: sub.planId,
    status: effectiveStatus(sub),
    currentPeriodEnd: sub.currentPeriodEnd,
    daysRemaining: daysRemaining(sub),
    mayAddBills: mayAddBills(sub),
    graceDays: GRACE_DAYS,
  };
}

function start(
  port: number,
  uploadsDir: string,
  sql: postgres.Sql,
  otp: { otpChannel: OtpChannel; deliverCode: (email: string, code: string) => Promise<void> },
): void {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const started = Date.now();
    res.on('finish', () => {
      console.log(`${req.method ?? '?'} ${safeDecode(req.url ?? '/')} -> ${res.statusCode} (${Date.now() - started}ms)`);
    });

    /*
     * Which origins may call this API.
     *
     * Credentials travel in an Authorization header rather than a cookie, so
     * there is no CSRF surface here — but "*" still leaves signup, sign-in and
     * the OTP request open to any page on the internet to drive from a browser,
     * which is a free abuse and email-bombing surface. In production the origin
     * is named; locally it stays open so the dev client on another port works.
     *
     * ALLOWED_ORIGINS is a comma-separated list, echoed back only on a match,
     * because the header may name exactly one origin.
     */
    const origin = req.headers.origin;
    if (ALLOWED_ORIGINS === null) {
      res.setHeader('access-control-allow-origin', '*');
    } else if (typeof origin === 'string' && ALLOWED_ORIGINS.includes(origin)) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('vary', 'origin');
    }
    // if-match carries the revision a save is replacing. Leaving it out of this
    // list does not fail loudly — the browser silently drops the header, and every
    // conditional write turns back into a blind overwrite.
    res.setHeader('access-control-allow-headers', 'authorization, content-type, if-match, x-folder, x-filename');
    res.setHeader('access-control-allow-methods', 'GET, POST, PUT, PATCH, OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); return void res.end(); }

    /** Resolves the caller, or answers 401 and returns null. */
    const requireCaller = async (): Promise<Caller | null> => {
      const token = bearerFrom(req.headers.authorization);
      if (token === null) { json(res, 401, { error: 'Sign in first.' }); return null; }
      const caller = await resolveSession(sql, token);
      if (caller === null) { json(res, 401, { error: 'Session expired. Sign in again.' }); return null; }
      return caller;
    };

    try {
      if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { ok: true });

      /* ---- accounts ---- */
      if (req.method === 'POST' && url.pathname === '/api/auth/signup') {
        const body = signupBody.parse(await readJson(req));
        // The code is the proof of inbox ownership and it burns HERE, before any
        // account work — a forged signup with a guessed code, a spent code or no
        // code at all fails with the same words as a wrong password.
        await consumeCode(sql, body.email, body.code);
        const { token, caller } = await signup(sql, {
          shopName: body.shopName, ownerName: body.ownerName, email: body.email, password: body.password,
        });
        return json(res, 201, { token, user: caller });
      }
      if (req.method === 'POST' && url.pathname === '/api/auth/login') {
        const body = loginBody.parse(await readJson(req));
        const { token, caller } = await login(sql, {
          ...body, userAgent: String(req.headers['user-agent'] ?? ''),
        });
        return json(res, 200, { token, user: caller });
      }
      if (req.method === 'POST' && url.pathname === '/api/auth/reset-password') {
        const body = resetPasswordBody.parse(await readJson(req));
        const { token, user } = await resetPassword(
          sql, body.email, body.code, body.password, String(req.headers['user-agent'] ?? ''),
        );
        return json(res, 200, { token, user });
      }
      if (req.method === 'POST' && url.pathname === '/api/otp/request') {
        const body = otpRequestBody.parse(await readJson(req));
        return json(res, 200, await requestOtp(sql, body.email, otp.deliverCode, {
          dev: otp.otpChannel === 'dev',
        }));
      }
      if (req.method === 'POST' && url.pathname === '/api/otp/verify') {
        const body = otpVerifyBody.parse(await readJson(req));
        return json(res, 200, await verifyOtp(
          sql, body.email, body.code, String(req.headers['user-agent'] ?? ''),
        ));
      }
      if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
        const token = bearerFrom(req.headers.authorization);
        if (token !== null) await logout(sql, token);
        return json(res, 200, { ok: true });
      }
      if (req.method === 'GET' && url.pathname === '/api/auth/me') {
        const caller = await requireCaller();
        if (caller === null) return;
        return json(res, 200, { user: caller });
      }
      if (req.method === 'GET' && url.pathname === '/api/staff') {
        const caller = await requireCaller();
        if (caller === null) return;
        return json(res, 200, { staff: await listStaff(sql, caller) });
      }
      if (req.method === 'POST' && url.pathname === '/api/staff') {
        const caller = await requireCaller();
        if (caller === null) return;
        const body = staffBody.parse(await readJson(req));
        // Burns before any account work, exactly as signup does.
        await consumeCode(sql, body.email, body.code);
        const out = await addEmployee(sql, caller, body);
        return json(res, 201, out);
      }
      if (req.method === 'PATCH' && url.pathname.startsWith('/api/staff/')) {
        const caller = await requireCaller();
        if (caller === null) return;
        const userId = safeDecode(url.pathname.slice('/api/staff/'.length));
        if (!/^[0-9a-f-]{36}$/i.test(userId)) return json(res, 400, { error: 'Unknown person.' });
        const body = staffPatchBody.parse(await readJson(req));
        return json(res, 200, await updateEmployee(sql, caller, userId, body));
      }

      /* ---- the shop's data, one document per owner ---- */
      //
      // Stored at orgs/<orgId>/state.json in the same bucket as the images. A
      // whole-document read/write, which is honest about what it is: there is no
      // partial update and no merge, so two devices editing at once means last
      // writer wins. The sync engine (docs/SYNC_PROTOCOL.md) is what replaces
      // this; until then a version check at least makes a clobber visible.
      /*
       * "Has the shop changed since I last looked?" — asked by every open device
       * every few seconds, so it must not download the shop to answer. Saves
       * store the revision as metadata; a document saved before that existed
       * falls back to one full read, once, until its next save.
       */
      if (req.method === 'GET' && url.pathname === '/api/state/rev') {
        const caller = await requireCaller();
        if (caller === null) return;
        const key = `${orgPrefix(caller.orgId)}/state.json`;
        try {
          const head = await headObject(key);
          if (head === null) return json(res, 200, { rev: EMPTY_REV });
          const rev = head.metadata['rev'] ?? (await readCurrent(key)).rev;
          return json(res, 200, { rev });
        } catch (err) {
          console.error('state rev failed', err instanceof Error ? err.message : err);
          return json(res, 502, { error: 'Could not check for changes.' });
        }
      }

      /*
       * Keep a device's copy of the shop before a merge touches it — so that if
       * the merge itself were ever wrong, what the device held still exists.
       * Every stash gets a new timestamped, random key: nothing here overwrites
       * anything, and nothing here is ever deleted.
       */
      if (req.method === 'POST' && url.pathname === '/api/state/stash') {
        const caller = await requireCaller();
        if (caller === null) return;
        const body = await readJson(req);
        if (typeof body !== 'object' || body === null || Array.isArray(body)) {
          return json(res, 400, { error: 'A stash must be a shop document.' });
        }
        try {
          const key = stashKey(orgPrefix(caller.orgId), new Date(), randomBytes(8).toString('hex'));
          await uploadObject({ key, body: new Uint8Array(Buffer.from(JSON.stringify(body), 'utf8')), contentType: 'application/json' });
          return json(res, 201, { ok: true, key });
        } catch (err) {
          console.error('stash failed', err instanceof Error ? err.message : err);
          return json(res, 502, { error: "Could not keep a copy of this device's data." });
        }
      }

      if (req.method === 'GET' && url.pathname === '/api/state') {
        const caller = await requireCaller();
        if (caller === null) return;
        try {
          const bytes = await getObject({ key: `${orgPrefix(caller.orgId)}/state.json` });
          // ALWAYS the same envelope. Returning the bare document here while the
          // client looked for `.state` meant it read `undefined`, treated the shop
          // as empty, and then saved that emptiness back over the record.
          const parsed: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'));
          return json(res, 200, {
            state: parsed, rev: revisionOf(bytes),
            bytes: bytes.byteLength, nearLimit: bytes.byteLength >= STATE_WARN_BYTES,
            plan: planUsageFor(caller, parsed), subscription: subscriptionFor(caller),
          });
        } catch (err) {
          // No document yet is not an error — it is a shop that has not saved.
          if ((err as { status?: number }).status === 404) {
            return json(res, 200, { state: null, rev: EMPTY_REV, plan: planUsageFor(caller, null) });
          }
          console.error('state read failed', err instanceof Error ? err.message : err);
          return json(res, 502, { error: 'Could not read your shop data.' });
        }
      }
      if (req.method === 'PUT' && url.pathname === '/api/state') {
        const caller = await requireCaller();
        if (caller === null) return;
        const body = await readJson(req);
        if (typeof body !== 'object' || body === null || Array.isArray(body)) {
          return json(res, 400, { error: 'State must be a JSON object.' });
        }
        const key = `${orgPrefix(caller.orgId)}/state.json`;
        try {
          // What is stored right now, and what the caller last saw.
          const current = await readCurrent(key);
          const expected = req.headers['if-match'];

          if (typeof expected !== 'string') {
            // No claim about what it is replacing. Allowed only when there is
            // nothing to destroy.
            if (current.rev !== EMPTY_REV) {
              return json(res, 428, {
                error: 'This shop already has data. Reload before saving.',
                rev: current.rev,
              });
            }
          } else if (expected !== current.rev) {
            // Somebody else saved since this device last read. Refusing is the
            // whole point: accepting silently is how a sale made on the counter
            // disappeared when the phone saved a few seconds later.
            return json(res, 409, {
              error: 'This shop was changed on another device. Reload to get the latest, then try again.',
              rev: current.rev,
              state: current.state,
            });
          }

          /*
           * A pristine empty shop must never land on top of a shop with data.
           *
           * The backstop for what emptied "TheFarmer" on 13 September 2026: a
           * client whose local cache had gone blank uploaded that blank with a
           * MATCHING rev, so every check above passed and 260 items were gone.
           * The client bug is fixed; this is the seatbelt.
           *
           * Narrow on purpose. It refuses only a document with nothing at all in
           * it, over a stored document that has something. A new shop's first
           * save passes (nothing is stored yet). Deleting every item but keeping
           * the bills passes (invoices are not empty). Only the shape that means
           * "I have forgotten everything" is refused.
           */
          if (current.rev !== EMPTY_REV && isPristine(body) && !isPristine(current.state)) {
            return json(res, 409, {
              error: 'That save would replace this shop with an empty one. '
                + 'Reload to get the latest, then try again.',
              rev: current.rev,
              state: current.state,
            });
          }

          // The plan's daily invoice allowance, enforced here at the document
          // boundary. The whole shop is one document, so the rule has to be
          // shape-aware: refuse only when THIS SAVE introduces invoices beyond
          // the tier — a shop that is already over (a burst uploaded late at
          // night, or a legacy limit) may still edit items and settings, because
          // refusing those protects nobody. The day is Asia/Kolkata.
          /*
           * Subscription first, then the allowance.
           *
           * Both are enforced the same SHAPE-AWARE way: refuse only a save that
           * introduces NEW BILLS. Everything else keeps working — items,
           * settings, stock, and above all recording that a customer settled
           * their khata, which is money coming in and the last thing to take
           * from a shop that is behind on a payment. Read and export are never
           * touched anywhere; see lapsedCapabilities() and ASSUMPTIONS A-015.
           */
          const billsNow = invoicesOf(current.state).length;
          const billsInBody = invoicesOf(body).length;
          const addsBills = billsInBody > billsNow;

          if (addsBills && !mayAddBills(caller.subscription)) {
            return json(res, 402, {
              error: 'This shop\u2019s subscription has ended, so new bills cannot be saved. '
                + 'Everything already in the shop is safe and still open \u2014 you can read it, '
                + 'export it, and record payments received. Renew to start billing again.',
              subscription: subscriptionFor(caller),
              plan: planUsageFor(caller, current.state),
            });
          }

          const plan = planOf(caller.planId);
          const usedToday = countInvoicesOnDay(invoicesOf(current.state), todayBillingDay());
          const inBodyToday = countInvoicesOnDay(invoicesOf(body), todayBillingDay());
          if (plan.dailyBillLimit !== null
            && inBodyToday > plan.dailyBillLimit
            && inBodyToday > usedToday) {
            return json(res, 402, {
              error: `This shop has reached its ${plan.label} limit of ${plan.dailyBillLimit} bills for today. `
                + 'Nothing you just made has been lost — it is on this device. Upgrade to keep billing.',
              plan: planUsageFor(caller, current.state), subscription: subscriptionFor(caller),
            });
          }

          const bytes = new Uint8Array(Buffer.from(JSON.stringify(body), 'utf8'));
          // The revision rides along as metadata, so GET /api/state/rev can answer
          // from a HEAD instead of downloading the whole shop.
          await uploadObject({ key, body: bytes, contentType: 'application/json', metadata: { rev: revisionOf(bytes) } });
          return json(res, 200, {
            ok: true, savedAt: new Date().toISOString(), rev: revisionOf(bytes),
            bytes: bytes.byteLength, nearLimit: bytes.byteLength >= STATE_WARN_BYTES,
            plan: planUsageFor(caller, body), subscription: subscriptionFor(caller),
          });
        } catch (err) {
          console.error('state write failed', err instanceof Error ? err.message : err);
          // Loud: a shop must never believe a bill was saved when it was not.
          return json(res, 502, { error: 'Could not save. Your last change is not stored.' });
        }
      }

      /* ---- the subscription plan ---- */
      if (req.method === 'GET' && url.pathname === '/api/plan') {
        const caller = await requireCaller();
        if (caller === null) return;
        let stored: unknown = null;
        try {
          stored = (await readCurrent(`${orgPrefix(caller.orgId)}/state.json`)).state;
        } catch (err) {
          console.error('plan read failed', err instanceof Error ? err.message : err);
        }
        return json(res, 200, {
          plan: planUsageFor(caller, stored), subscription: subscriptionFor(caller),
          plans: PLANS.map((p) => ({ ...p, pricePaise: p.pricePaise?.toString() ?? null })),
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/plan') {
        const caller = await requireCaller();
        if (caller === null) return;
        const body = planBody.parse(await readJson(req));
        await setOrgPlan(sql, caller, body.planId);
        return json(res, 200, { ok: true, planId: planOf(body.planId).id });
      }

      /* ---- objects, all tenant-scoped ---- */
      if (req.method === 'POST' && url.pathname === '/api/upload') {
        const caller = await requireCaller();
        if (caller === null) return;
        return void (await handleUpload(req, res, uploadsDir, caller));
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/objects/')) {
        const caller = await requireCaller();
        if (caller === null) return;
        const key = safeDecode(url.pathname.slice('/api/objects/'.length));
        return void (await handleObject(req, res, key, uploadsDir, caller));
      }
      if (req.method === 'GET' && url.pathname === '/api/objects') {
        const caller = await requireCaller();
        if (caller === null) return;
        try {
          // Listed under this org's prefix only — never the whole bucket.
          const objects = await listObjects(`${orgPrefix(caller.orgId)}/`);
          return json(res, 200, { prefix: `${orgPrefix(caller.orgId)}/`, count: objects.length, objects });
        } catch (err) {
          console.error('B2 list failed', err instanceof Error ? err.message : err);
          return json(res, 502, { error: 'B2 unreachable.' });
        }
      }

      return json(res, 404, { error: 'Not found.' });
    } catch (err) {
      if (err instanceof AuthError) return json(res, err.status, { error: err.message });
      if (err instanceof z.ZodError) {
        return json(res, 400, { error: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
      }
      console.error('Unhandled request error:', err instanceof Error ? err.message : err);
      return json(res, 500, { error: 'Internal error.' });
    }
  });

  server.listen(port, () => {
    console.log(`api listening on http://localhost:${port}`);
    console.log(`  uploads dir: ${uploadsDir}`);
  });

  // Housekeeping. Once at boot and daily after — a cron job would be one more
  // thing to deploy and forget for a table that grows by a row per sign-in.
  const prune = () => {
    void pruneDeadSessions(sql)
      .then((n) => { if (n > 0) console.log(`pruned ${n} dead session(s)`); })
      // Never fatal: failing to tidy up is not a reason to stop serving shops.
      .catch((err: unknown) => console.error('session prune failed', err instanceof Error ? err.message : err));
  };
  prune();
  // unref so this timer alone never holds the process open on shutdown.
  setInterval(prune, 24 * 60 * 60 * 1000).unref();
}