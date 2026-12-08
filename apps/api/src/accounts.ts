/**
 * Accounts: signing up a shop, signing in, and resolving a session to a caller.
 *
 * Every tenant-scoped statement runs inside `withOrg`, which sets `app.org_id`
 * for that transaction only. Nothing here filters by org in SQL — Postgres RLS
 * does it, and the application not being able to forget is the entire point
 * (ADR-002).
 */
import postgres from 'postgres';
import { isPaidPlan, planOf, renewedPeriodEnd, type Subscription } from '@myshop/domain';
import {
  ATTEMPT_WINDOW_MS, describeWait, hashPassword, hashToken, lockDurationMs, newSessionToken,
  normaliseEmail, sessionExpiry, verifyPassword,
} from './auth.js';

export interface Caller {
  readonly userId: string;
  readonly orgId: string;
  /** The shop's name, so the client does not have to invent a placeholder. */
  readonly shopName: string;
  readonly name: string;
  readonly email: string;
  readonly role: string;
  readonly permissions: readonly string[];
  /** null means every store in the org, including ones created later. */
  readonly storeIds: readonly string[] | null;
  /**
   * The org's subscription tier. Read from the database on every resolution —
   * an upgrade is a row change, and like a permission it must take effect on the
   * next request, not in thirty days.
   */
  readonly planId: string;
  /**
   * Whether that tier is PAID FOR, and until when. Read with the plan on every
   * resolution for the same reason: a subscription that ended this morning must
   * take effect on the next save, not whenever a token happens to expire.
   *
   * The status here is the stored one. What is true right now is
   * `effectiveStatus(caller.subscription)` — see @myshop/domain.
   */
  readonly subscription: Subscription;
}

export type Db = postgres.Sql;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Sets app.org_id for this transaction only. The one place it is ever set.
 *
 * `set_config(..., true)` scopes the setting to the transaction, so it dies with
 * it — which is what makes this safe behind PgBouncer in transaction mode: a
 * pooled connection cannot carry one tenant's setting into another's query.
 *
 * The uuid check is NOT defence against injection; the value is parameterised.
 * It is defence against a caller passing something that would silently make
 * every policy match no rows — a shop that appears empty rather than an error.
 * The check existed in `packages/db/src/client.ts` and was lost when this file
 * moved to the raw postgres driver; that version is dead code, so nothing was
 * enforcing it.
 */
export async function withOrg<T>(
  sql: Db, orgId: string, fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  if (!UUID.test(orgId)) throw new TypeError(`org id must be a uuid, got "${orgId}"`);
  return sql.begin(async (tx) => {
    await tx`select set_config('app.org_id', ${orgId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

/**
 * Most authority first. Used only to pick ONE role to show when someone holds
 * several memberships — never to widen what they may do, which is the union of
 * their permissions.
 */
const ROLE_RANK = ['OWNER', 'MANAGER', 'ACCOUNTANT', 'STOCK_CLERK', 'CASHIER'];

/** Roles an owner or manager may hand out. OWNER is not among them. */
export const GRANTABLE_ROLES = ['MANAGER', 'CASHIER', 'ACCOUNTANT', 'STOCK_CLERK'];

export class AuthError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/* --------------------------------------------------------------- signup -- */

export interface SignupInput {
  readonly shopName: string;
  readonly ownerName: string;
  readonly email: string;
  readonly password: string;
}

/**
 * Creates the organisation, its owner, and the shop's first store — all or
 * nothing. A half-made shop (an org with no owner, or an owner who cannot reach
 * a till) is worse than a failed signup, so it is one transaction.
 */
export async function signup(sql: Db, input: SignupInput): Promise<{ token: string; caller: Caller }> {
  const email = normaliseEmail(input.email);
  if (email === null) throw new AuthError('Enter a valid email address.');
  if (input.password.length < 8) throw new AuthError('Password must be at least 8 characters.');
  if (input.shopName.trim() === '') throw new AuthError('The shop needs a name.');
  if (input.ownerName.trim() === '') throw new AuthError('Your name is needed.');

  const existing = await sql`SELECT id FROM users WHERE email = ${email}`;
  if (existing.length > 0) {
    throw new AuthError('That email already has an account. Sign in instead.', 409);
  }

  const passwordHash = await hashPassword(input.password);

  const created = await sql.begin(async (tx) => {
    const [org] = await tx<{ id: string }[]>`
      INSERT INTO orgs (legal_name) VALUES (${input.shopName.trim()}) RETURNING id`;
    const [user] = await tx<{ id: string }[]>`
      INSERT INTO users (email, full_name, password_hash)
      VALUES (${email}, ${input.ownerName.trim()}, ${passwordHash}) RETURNING id`;
    if (!org || !user) throw new AuthError('Could not create the account.', 500);

    // Tenant tables from here on, so the org must be declared first.
    await tx`select set_config('app.org_id', ${org.id}, true)`;
    await tx`
      INSERT INTO memberships (org_id, store_id, user_id, role, permissions)
      VALUES (${org.id}, ${null}, ${user.id}, 'OWNER', ${tx.array([])})`;
    const [store] = await tx<{ id: string }[]>`
      INSERT INTO stores (org_id, name) VALUES (${org.id}, ${input.shopName.trim()})
      RETURNING id`;
    return { orgId: org.id, userId: user.id, storeId: store?.id ?? null };
  });

  const token = await openSession(sql, created.userId, created.orgId);
  const caller = await resolveSession(sql, token);
  if (caller === null) throw new AuthError('Signed up but could not start a session.', 500);
  return { token, caller };
}

/* ---------------------------------------------------------------- login -- */

export async function login(
  sql: Db, input: { email: string; password: string; userAgent?: string },
): Promise<{ token: string; caller: Caller }> {
  const email = normaliseEmail(input.email);
  // Deliberately the same message for "no such account" and "wrong password":
  // distinguishing them tells an attacker which addresses have an account.
  const invalid = new AuthError('Wrong email or password.', 401);
  if (email === null) throw invalid;

  const [user] = await sql<{
    id: string; password_hash: string | null;
    failed_login_count: number; locked_until: Date | null; last_failed_login_at: Date | null;
  }[]>`
    SELECT id, password_hash, failed_login_count, locked_until, last_failed_login_at
    FROM users WHERE email = ${email}`;
  if (!user || user.password_hash === null) throw invalid;

  // Checked BEFORE the password is verified. Verifying first would let an attacker
  // keep testing passwords against a locked account and read the answer from how
  // long scrypt took to say no.
  const now = Date.now();
  if (user.locked_until !== null && user.locked_until.getTime() > now) {
    throw new AuthError(
      `Too many wrong passwords. Try again ${describeWait(user.locked_until.getTime() - now)}.`,
      429,
    );
  }

  if (!await verifyPassword(input.password, user.password_hash)) {
    await recordFailedLogin(sql, user.id, user.failed_login_count, user.last_failed_login_at);
    throw invalid;
  }

  // A clean sign-in clears the streak. Someone who finally remembers their
  // password should not be one typo away from a lockout.
  if (user.failed_login_count !== 0 || user.locked_until !== null) {
    await sql`
      UPDATE users
      SET failed_login_count = 0, locked_until = NULL, last_failed_login_at = NULL
      WHERE id = ${user.id}`;
  }

  return sessionForUser(sql, user.id, input.userAgent);
}

/**
 * Opens a session for a person who has proven who they are (password or OTP),
 * attached to the first live shop they belong to. Declaring WHO is asking, not
 * which org — the org is what we are looking up.
 */
export async function sessionForUser(
  sql: Db, userId: string, userAgent: string | undefined,
): Promise<{ token: string; caller: Caller }> {
  const [membership] = await sql.begin(async (tx) => {
    await tx`select set_config('app.user_id', ${userId}, true)`;
    return tx<{ org_id: string }[]>`
      SELECT org_id FROM memberships
      WHERE user_id = ${userId} AND revoked_at IS NULL
      ORDER BY created_at LIMIT 1`;
  }) as { org_id: string }[];
  if (!membership) throw new AuthError('This account is not attached to any shop.', 403);

  const token = await openSession(sql, userId, membership.org_id, userAgent);
  const caller = await resolveSession(sql, token);
  if (caller === null) throw new AuthError('Could not start a session.', 500);
  return { token, caller };
}

/**
 * Counts one wrong password and, past the free allowance, closes the account for
 * a while. Counters live in Postgres so they survive a deploy and are shared by
 * every API instance — in memory an attacker could reset them by waiting for a
 * restart, or dodge them by spreading guesses across instances.
 */
async function recordFailedLogin(
  sql: Db, userId: string, previousCount: number, lastFailedAt: Date | null,
): Promise<void> {
  const stale = lastFailedAt === null || Date.now() - lastFailedAt.getTime() > ATTEMPT_WINDOW_MS;
  const failed = (stale ? 0 : previousCount) + 1;
  const lockMs = lockDurationMs(failed);
  const lockedUntil = lockMs > 0 ? new Date(Date.now() + lockMs) : null;
  await sql`
    UPDATE users
    SET failed_login_count = ${failed},
        last_failed_login_at = now(),
        locked_until = ${lockedUntil}
    WHERE id = ${userId}`;
}

async function openSession(
  sql: Db, userId: string, orgId: string, userAgent?: string,
): Promise<string> {
  const token = newSessionToken();
  await sql`
    INSERT INTO sessions (token_hash, user_id, org_id, expires_at, user_agent)
    VALUES (${hashToken(token)}, ${userId}, ${orgId}, ${sessionExpiry()}, ${userAgent ?? null})`;
  return token;
}

/**
 * Deletes sessions that expired or were revoked more than a week ago.
 *
 * Without this the table only grows: every sign-in adds a row and nothing ever
 * removes one. It is not urgent — 58 rows after a day of testing — but it is
 * unbounded, and an auth table nobody prunes is the sort of thing that is
 * discovered when it is already millions of rows on the hot path of every request.
 *
 * The week of grace keeps recently-expired sessions readable, so "signed out on
 * <date>" stays answerable for a support question.
 */
export async function pruneDeadSessions(sql: Db): Promise<number> {
  const gone = await sql`
    DELETE FROM sessions
    WHERE (expires_at < now() - interval '7 days')
       OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '7 days')
    RETURNING token_hash`;
  return gone.length;
}

export async function logout(sql: Db, token: string): Promise<void> {
  await sql`
    UPDATE sessions SET revoked_at = now()
    WHERE token_hash = ${hashToken(token)} AND revoked_at IS NULL`;
}

/* ------------------------------------------------------------- resolving -- */

/**
 * Token → caller, with permissions read fresh from `memberships` every time.
 *
 * This is the reason for opaque tokens: the prototype baked `role` into a 30-day
 * JWT, so demoting or firing someone did nothing for a month.
 */
export async function resolveSession(sql: Db, token: string): Promise<Caller | null> {
  const [row] = await sql<{
    user_id: string; org_id: string; full_name: string; email: string; legal_name: string;
    plan: string; sub_status: string; current_period_end: Date | null;
  }[]>`
    SELECT s.user_id, s.org_id, u.full_name, u.email, o.legal_name,
           o.plan, o.sub_status, o.current_period_end
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    JOIN orgs  o ON o.id = s.org_id
    WHERE s.token_hash = ${hashToken(token)}
      AND s.revoked_at IS NULL
      AND s.expires_at > now()`;
  if (!row) return null;

  // EVERY membership, not the first one. A person may be attached to several
  // stores, which is several rows; reading one row silently dropped the rest and
  // pinned them to whichever store happened to sort first.
  const rows = await withOrg(sql, row.org_id, async (tx) =>
    tx<{ role: string; permissions: string[]; store_id: string | null }[]>`
      SELECT role, permissions, store_id FROM memberships
      WHERE user_id = ${row.user_id} AND revoked_at IS NULL
      ORDER BY created_at`);
  // Membership revoked since the session was opened: the session is now worthless.
  if (rows.length === 0) return null;

  // A NULL store_id means "every store, including ones added later", so it wins
  // over any list — narrowing it would revoke access the owner did grant.
  const storeIds = rows.some((m) => m.store_id === null)
    ? null
    : [...new Set(rows.map((m) => m.store_id as string))];
  const permissions = [...new Set(rows.flatMap((m) => m.permissions))];
  const role = rows.map((m) => m.role).sort(
    (a, b) => ROLE_RANK.indexOf(a) - ROLE_RANK.indexOf(b),
  )[0] as string;

  void sql`UPDATE sessions SET last_seen_at = now() WHERE token_hash = ${hashToken(token)}`
    .catch(() => { /* last-seen is telemetry; never fail a request for it */ });

  return {
    userId: row.user_id,
    orgId: row.org_id,
    shopName: row.legal_name,
    name: row.full_name,
    email: row.email,
    role,
    permissions,
    storeIds,
    planId: planOf(row.plan).id,
    subscription: {
      planId: planOf(row.plan).id,
      status: row.sub_status as Subscription['status'],
      currentPeriodEnd: row.current_period_end?.toISOString() ?? null,
    },
  };
}

/**
 * Changes the org's subscription tier.
 *
 * Owner-only: a plan is a contract, and the person who signed the shop up is the
 * only one who trades it. The tier is a DB row, checked on every
 * `resolveSession`, so an upgrade takes effect on the very next save — no token
 * to refresh, no cache to clear.
 */
export async function setOrgPlan(sql: Db, actor: Caller, planId: string): Promise<void> {
  if (actor.role !== 'OWNER') throw new AuthError('Only the owner can change the plan.', 403);
  const plan = planOf(planId);
  if (plan.id !== planId) throw new AuthError('That plan does not exist.', 400);

  /*
   * A paid tier is not something a caller may simply assert.
   *
   * This endpoint used to set ANY tier, including unlimited, on request — so
   * the whole subscription model was a label the customer typed. Moving UP to a
   * paid tier now happens only through `recordPayment`, which writes the money
   * ledger and the period together.
   *
   * Moving DOWN to the free tier stays open: a shop must always be able to stop
   * paying us without asking permission.
   */
  if (isPaidPlan(plan)) {
    throw new AuthError(
      'A paid plan starts when its first payment is recorded, not on request. '
      + 'Use the renewal link to pay, and the plan changes with it.',
      402,
    );
  }

  await withOrg(sql, actor.orgId, async (tx) => {
    await tx`UPDATE orgs SET plan = ${plan.id}, sub_status = 'active' WHERE id = ${actor.orgId}`;
    // Downgrades are part of the subscription's history, so they belong in its
    // ledger even though no money moved.
    await tx`
      INSERT INTO subscription_events (org_id, kind, plan, amount_paise, actor_user_id, note)
      VALUES (${actor.orgId}, 'plan_change', ${plan.id}, 0, ${actor.userId},
              'Moved to the free tier by the owner')`;
  });
}

/**
 * Record a payment and move the period with it. The only way onto a paid tier.
 *
 * The ledger row and the period are written in ONE transaction: a payment taken
 * without the days it bought, or days granted with no payment behind them,
 * would both be worse than the failure that interrupted them.
 *
 * `providerRef` is unique per provider in the schema, so a webhook that retries
 * — or an operator who double-taps — cannot credit the same money twice.
 */
export async function recordPayment(sql: Db, input: {
  readonly orgId: string;
  readonly planId: string;
  readonly amountPaise: bigint;
  readonly provider: string;
  readonly providerRef: string | null;
  readonly note: string;
  /** Null for a provider webhook, which has no person behind it. */
  readonly actorUserId: string | null;
}): Promise<{ planId: string; currentPeriodEnd: string }> {
  const plan = planOf(input.planId);
  if (plan.id !== input.planId) throw new AuthError('That plan does not exist.', 400);
  if (input.amountPaise < 0n) throw new AuthError('A payment cannot be negative. Post a refund.', 400);

  return withOrg(sql, input.orgId, async (tx) => {
    const [org] = await tx<{ plan: string; sub_status: string; current_period_end: Date | null }[]>`
      SELECT plan, sub_status, current_period_end FROM orgs WHERE id = ${input.orgId}`;
    if (!org) throw new AuthError('That shop does not exist.', 404);

    // Renew from wherever the subscription stands, so paying early never costs
    // a shop days it already holds. See renewedPeriodEnd.
    const end = renewedPeriodEnd({
      planId: plan.id,
      status: org.sub_status as Subscription['status'],
      currentPeriodEnd: org.current_period_end?.toISOString() ?? null,
    });

    await tx`
      INSERT INTO subscription_events
        (org_id, kind, plan, amount_paise, period_end, provider, provider_ref, note, actor_user_id)
      VALUES (${input.orgId}, 'payment', ${plan.id}, ${input.amountPaise.toString()}::bigint,
              ${end}::date, ${input.provider}, ${input.providerRef},
              ${input.note}, ${input.actorUserId})`;

    await tx`
      UPDATE orgs
      SET plan = ${plan.id}, sub_status = 'active', current_period_end = ${end}::date
      WHERE id = ${input.orgId}`;

    return { planId: plan.id, currentPeriodEnd: end };
  });
}

/* ------------------------------------------------------------ employees -- */

/**
 * An owner or manager adds a member of staff. The new person signs in with their
 * own email and password — never a shared login, because an audit trail that says
 * "the shop" did something is no audit trail.
 */
export interface StaffInput {
  readonly name: string;
  readonly email: string;
  readonly password: string;
  readonly role: string;
  /** The shop's own word for the job. Grants nothing — see StaffRow.title. */
  readonly title: string | null;
  /** null means every store, including ones created later. */
  readonly storeIds: readonly string[] | null;
  /** Grants beyond the role preset. */
  readonly permissions: readonly string[];
}

/** Refuses unless the caller may manage people. */
function requireUserManage(actor: Caller): void {
  if (!actor.permissions.includes('user.manage')
    && actor.role !== 'OWNER' && actor.role !== 'MANAGER') {
    throw new AuthError('You do not have permission to manage staff.', 403);
  }
}

/**
 * An owner or manager adds a member of staff. The new person signs in with their
 * own email and password — never a shared login, because an audit trail that says
 * "the shop" did something is no audit trail.
 *
 * Access to several stores is several membership rows. `resolveSession` unions
 * them back together.
 */
export async function addEmployee(
  sql: Db, actor: Caller, input: StaffInput,
): Promise<{ userId: string }> {
  requireUserManage(actor);
  const email = normaliseEmail(input.email);
  if (email === null) throw new AuthError('Enter a valid email address.');
  if (input.password.length < 8) throw new AuthError('Password must be at least 8 characters.');
  if (input.name.trim() === '') throw new AuthError('This person needs a name.');
  // An owner is created by signing up, never granted — otherwise a manager could
  // promote themselves past the person who hired them.
  if (!GRANTABLE_ROLES.includes(input.role)) {
    throw new AuthError(`Role must be one of ${GRANTABLE_ROLES.join(', ')}.`);
  }
  if (input.storeIds !== null && input.storeIds.length === 0) {
    throw new AuthError('Choose at least one store, or give access to all of them.');
  }

  const passwordHash = await hashPassword(input.password);

  return sql.begin(async (tx) => {
    const [existing] = await tx<{ id: string }[]>`SELECT id FROM users WHERE email = ${email}`;
    const userId = existing?.id ?? (await tx<{ id: string }[]>`
      INSERT INTO users (email, full_name, password_hash)
      VALUES (${email}, ${input.name.trim()}, ${passwordHash}) RETURNING id`)[0]?.id;
    if (!userId) throw new AuthError('Could not create the account.', 500);

    await tx`select set_config('app.org_id', ${actor.orgId}, true)`;
    const [dupe] = await tx<{ id: string }[]>`
      SELECT id FROM memberships WHERE user_id = ${userId} AND revoked_at IS NULL`;
    if (dupe) throw new AuthError('That person is already on this shop.', 409);

    await insertMemberships(tx, actor.orgId, userId, input.role, input.title, input.storeIds, input.permissions);
    return { userId };
  }) as Promise<{ userId: string }>;
}

/** One row per store, or a single row with NULL for "every store". */
async function insertMemberships(
  tx: postgres.TransactionSql,
  orgId: string,
  userId: string,
  role: string,
  title: string | null,
  storeIds: readonly string[] | null,
  permissions: readonly string[],
): Promise<void> {
  const targets: (string | null)[] = storeIds === null ? [null] : [...new Set(storeIds)];
  for (const storeId of targets) {
    await tx`
      INSERT INTO memberships (org_id, store_id, user_id, role, title, permissions)
      VALUES (${orgId}, ${storeId}, ${userId}, ${role}, ${title}, ${tx.array([...permissions])})`;
  }
}

export interface StaffRow {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  readonly role: string;
  /**
   * The shop's own word for the job — "Counter boy", "Munim ji". Grants nothing;
   * `role` is what permissions hang off. null means the shop never set one, and
   * the role label reads perfectly well on its own.
   */
  readonly title: string | null;
  readonly permissions: readonly string[];
  readonly storeIds: readonly string[] | null;
  readonly active: boolean;
}

/**
 * Everyone attached to this shop, revoked people included so the UI can show
 * them switched off rather than making them vanish.
 */
export async function listStaff(sql: Db, actor: Caller): Promise<StaffRow[]> {
  requireUserManage(actor);
  const rows = await withOrg(sql, actor.orgId, async (tx) =>
    tx<{
      user_id: string; full_name: string; email: string; role: string; title: string | null;
      permissions: string[]; store_id: string | null; revoked_at: Date | null;
    }[]>`
      SELECT m.user_id, u.full_name, u.email, m.role, m.title, m.permissions, m.store_id, m.revoked_at
      FROM memberships m JOIN users u ON u.id = m.user_id
      ORDER BY u.full_name, m.created_at`);

  // Several rows per person (one per store) collapse into one entry.
  const byUser = new Map<string, StaffRow & { storeIds: string[] | null }>();
  for (const r of rows) {
    const live = r.revoked_at === null;
    const prev = byUser.get(r.user_id);
    if (!prev) {
      byUser.set(r.user_id, {
        userId: r.user_id, name: r.full_name, email: r.email, role: r.role,
        title: r.title, permissions: r.permissions,
        storeIds: r.store_id === null ? null : [r.store_id],
        active: live,
      });
      continue;
    }
    if (!live) continue;
    const merged = prev.storeIds === null || r.store_id === null
      ? null
      : [...new Set([...prev.storeIds, r.store_id])];
    byUser.set(r.user_id, {
      ...prev, storeIds: merged, active: prev.active || live,
      permissions: [...new Set([...prev.permissions, ...r.permissions])],
    });
  }
  return [...byUser.values()];
}

/**
 * Change someone's role, stores, permissions, or switch them off.
 *
 * Memberships are append-only: the old rows are revoked and new ones written, so
 * "who could do what, when" stays answerable. Revoking takes effect on their next
 * request — `resolveSession` re-reads this table every time.
 */
export async function updateEmployee(
  sql: Db,
  actor: Caller,
  userId: string,
  patch: {
    role?: string | undefined;
    /** The shop's own word for the job. Undefined leaves it alone. */
    title?: string | null | undefined;
    storeIds?: readonly string[] | null | undefined;
    permissions?: readonly string[] | undefined;
    active?: boolean | undefined;
  },
): Promise<{ userId: string }> {
  requireUserManage(actor);
  if (userId === actor.userId) {
    // Otherwise a manager can quietly widen their own access, and an owner can
    // lock themselves out of their own shop.
    throw new AuthError('You cannot change your own access.', 403);
  }

  return sql.begin(async (tx) => {
    await tx`select set_config('app.org_id', ${actor.orgId}, true)`;
    const current = await tx<{
      role: string; title: string | null; permissions: string[]; store_id: string | null;
    }[]>`
      SELECT role, title, permissions, store_id FROM memberships
      WHERE user_id = ${userId} AND revoked_at IS NULL`;
    if (current.length === 0) throw new AuthError('That person is not on this shop.', 404);
    if (current.some((m) => m.role === 'OWNER')) {
      throw new AuthError('The owner\'s access cannot be changed here.', 403);
    }

    const role = patch.role ?? current[0]?.role ?? 'CASHIER';
    if (!GRANTABLE_ROLES.includes(role)) {
      throw new AuthError(`Role must be one of ${GRANTABLE_ROLES.join(', ')}.`);
    }
    const storeIds = patch.storeIds !== undefined
      ? patch.storeIds
      : (current.some((m) => m.store_id === null)
        ? null
        : current.map((m) => m.store_id as string));
    if (storeIds !== null && storeIds.length === 0) {
      throw new AuthError('Choose at least one store, or give access to all of them.');
    }
    const permissions = patch.permissions ?? current[0]?.permissions ?? [];
    // Untouched by a patch that does not mention it — a store change must not
    // silently wipe what the shop calls this person.
    const title = patch.title !== undefined ? patch.title : (current[0]?.title ?? null);

    await tx`
      UPDATE memberships SET revoked_at = now()
      WHERE user_id = ${userId} AND revoked_at IS NULL`;

    // active === false means revoke and write nothing back: they keep their
    // account and their history, and simply cannot get in.
    if (patch.active !== false) {
      await insertMemberships(tx, actor.orgId, userId, role, title, storeIds, permissions);
    }
    return { userId };
  }) as Promise<{ userId: string }>;
}
