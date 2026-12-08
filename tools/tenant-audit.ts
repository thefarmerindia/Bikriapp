/**
 * Tenant audit — the HTTP half of the isolation proof.
 *
 * `rls-audit.ts` proves the DATABASE boundary: one org's SQL cannot touch
 * another's rows. This proves the boundary a customer actually meets: two real
 * shop owners signing up through the API, then trying every route one could use
 * to reach the other's data.
 *
 * The two are not interchangeable. Every shop's items, invoices, stock and khata
 * live in object storage, not Postgres, so RLS says nothing at all about them.
 * This audit is the only thing that does.
 *
 * It runs against a LIVE api (default :5070) and creates real accounts, so point
 * it at a development server, never production.
 *
 * Exits non-zero on any failure.
 */
// This file is a module purely so top-level await is legal; there is nothing to
// export. Without it tsc rejects every await here, while tsx runs it happily —
// so the typecheck gate would fail on a script that demonstrably works.
export {};

const BASE = process.env['API_URL'] ?? 'http://localhost:5070';

const failures: string[] = [];
const fail = (m: string, detail = '') => {
  failures.push(m);
  console.error(`  FAIL  ${m}${detail ? `  — ${detail}` : ''}`);
};
const pass = (m: string, detail = '') => console.log(`  ok    ${m}${detail ? `  — ${detail}` : ''}`);
const check = (ok: boolean, m: string, detail = '') => (ok ? pass(m, detail) : fail(m, detail));

interface Reply { readonly status: number; readonly body: Record<string, unknown> }

async function call(
  method: string, path: string, body?: unknown, token?: string, ifMatch?: string,
): Promise<Reply> {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token !== undefined ? { authorization: `Bearer ${token}` } : {}),
      ...(ifMatch !== undefined ? { 'if-match': ifMatch } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try { parsed = text === '' ? {} : (JSON.parse(text) as Record<string, unknown>); } catch { /* non-JSON */ }
  return { status: res.status, body: parsed };
}

/** A phone number no real person has, unique per run so reruns do not collide. */
const suffix = String(Math.floor(Math.random() * 9e7 + 1e7));
const phoneA = `90${suffix}`;
const phoneB = `91${suffix}`;
const phoneStaffB = `92${suffix}`;

const shopOf = (org: string) => ({
  version: 8,
  settings: { shopName: `Shop ${org}`, marker: `${org}-ONLY` },
  items: [{ id: 'i1', name: `${org} rice`, mrpPaise: 4500 }],
  stores: [], invoices: [], stock: [],
});
const docA = shopOf('A');
const docB = shopOf('B');

try {
  const health = await call('GET', '/api/health');
  if (health.status !== 200) {
    console.error(`No API at ${BASE}. Start it with: pnpm --filter @myshop/api dev`);
    process.exit(1);
  }

  // ---- 0. Two independent owners -------------------------------------------
  console.log('\ntwo owners, signed up through the front door');
  const a = await call('POST', '/api/auth/signup',
    { shopName: 'Anand Traders', ownerName: 'Anand', phone: phoneA, password: 'anand-pass-1' });
  const b = await call('POST', '/api/auth/signup',
    { shopName: 'Bharat Stores', ownerName: 'Bharat', phone: phoneB, password: 'bharat-pass-1' });
  if (a.status !== 201 || b.status !== 201) {
    console.error('  FAIL  signup did not work at all', a.status, b.status, JSON.stringify(a.body), JSON.stringify(b.body));
    process.exit(1);
  }
  const userA = a.body['user'] as { orgId: string };
  const userB = b.body['user'] as { orgId: string };
  const tokenA = a.body['token'] as string;
  const tokenB = b.body['token'] as string;
  const orgA = userA.orgId;
  const orgB = userB.orgId;

  check(orgA !== orgB, 'two signups land in different organisations');
  check(tokenA !== tokenB, 'two signups get different session tokens');

  // ---- 1. The shop document -------------------------------------------------
  console.log('\nthe shop document — one file per owner');
  const savedA = await call('PUT', '/api/state', docA, tokenA, 'empty');
  const savedB = await call('PUT', '/api/state', docB, tokenB, 'empty');
  check(savedA.status === 200, 'A can save its shop', `HTTP ${savedA.status}`);
  check(savedB.status === 200, 'B can save its shop', `HTTP ${savedB.status}`);
  let revA = savedA.body['rev'] as string;

  const readA = await call('GET', '/api/state', undefined, tokenA);
  const readB = await call('GET', '/api/state', undefined, tokenB);
  check(JSON.stringify(readA.body['state']) === JSON.stringify(docA), 'A reads back exactly what A wrote');
  check(JSON.stringify(readB.body['state']) === JSON.stringify(docB), 'B reads back exactly what B wrote');
  check(!JSON.stringify(readA.body).includes('B-ONLY'), "A's shop holds no trace of B");
  check(!JSON.stringify(readB.body).includes('A-ONLY'), "B's shop holds no trace of A");

  // ---- 2. Object storage ----------------------------------------------------
  //
  // The prefix is derived from the SESSION and never from the request, so these
  // are attempts to make the server look somewhere it did not choose.
  console.log("\nobject storage — B trying to name A's folder");
  for (const key of [
    `orgs/${orgA}/state.json`,
    `orgs/${orgA}/web/logo/shop.png`,
    `../orgs/${orgA}/state.json`,
    `orgs/${orgB}/../${orgA}/state.json`,
    `orgs/${orgA}%2Fstate.json`,
  ]) {
    const r = await call('GET', `/api/objects/${key}`, undefined, tokenB);
    // 404 not 403: telling a caller an object exists but is not theirs is itself
    // a disclosure.
    check(r.status === 404, `B denied  ${key.slice(0, 46)}`, `HTTP ${r.status}`);
  }

  const listing = await call('GET', `/api/objects?prefix=orgs/${orgA}/`, undefined, tokenB);
  const keys = ((listing.body['objects'] as { key: string }[] | undefined) ?? []).map((o) => o.key);
  // The ASSERTION THAT MATTERS is not "B sees nothing" — B sees its own files,
  // which is correct. It is that nothing B sees belongs to A. An earlier version
  // of this audit checked for an empty list and reported a leak that did not
  // exist; the query parameter is ignored entirely.
  check(keys.every((k) => !k.includes(orgA)), "B's listing contains nothing of A's",
    `${keys.length} own objects, 0 of A's`);
  check(keys.every((k) => k.startsWith(`orgs/${orgB}/`)), 'every key B can list is inside B');

  // ---- 3. Staff -------------------------------------------------------------
  console.log('\nstaff — an employee is confined to the shop that hired them');
  const staffA = await call('GET', '/api/staff', undefined, tokenA);
  const staffB = await call('GET', '/api/staff', undefined, tokenB);
  const peopleA = (staffA.body['staff'] as { phone: string }[] | undefined) ?? [];
  const peopleB = (staffB.body['staff'] as { phone: string }[] | undefined) ?? [];
  check(peopleA.every((p) => p.phone !== phoneB), 'A sees only its own people', `${peopleA.length}`);
  check(peopleB.every((p) => p.phone !== phoneA), 'B sees only its own people', `${peopleB.length}`);

  const hired = await call('POST', '/api/staff',
    { name: 'Cashier of B', phone: phoneStaffB, password: 'cashier-pass-1', role: 'CASHIER', storeId: null },
    tokenB);
  check(hired.status === 201, 'B can hire a cashier', `HTTP ${hired.status}`);

  const staffLogin = await call('POST', '/api/auth/login',
    { phone: phoneStaffB, password: 'cashier-pass-1' });
  check(staffLogin.status === 200, "B's cashier can sign in", `HTTP ${staffLogin.status}`);
  if (staffLogin.status === 200) {
    const tokenS = staffLogin.body['token'] as string;
    const userS = staffLogin.body['user'] as { orgId: string; role: string };
    check(userS.orgId === orgB, "B's cashier lands in B, not A");
    check(userS.role === 'CASHIER', 'a cashier is a cashier', userS.role);

    const seen = await call('GET', '/api/state', undefined, tokenS);
    check(JSON.stringify(seen.body).includes('B-ONLY'), "B's cashier can work in B's shop");
    check(!JSON.stringify(seen.body).includes('A-ONLY'), "B's cashier cannot see A's shop");
    check((await call('GET', `/api/objects/orgs/${orgA}/state.json`, undefined, tokenS)).status === 404,
      "B's cashier denied A's objects");

    // An OWNER is created by signing up, never granted — otherwise anyone who can
    // add staff could promote themselves past the person who hired them.
    const escalate = await call('POST', '/api/staff',
      { name: 'Sneaky', phone: `93${suffix}`, password: 'sneaky-pass-1', role: 'OWNER', storeId: null },
      tokenS);
    check(escalate.status >= 400, 'a cashier cannot mint an OWNER', `HTTP ${escalate.status}`);
  }

  // ---- 4. Sessions ----------------------------------------------------------
  console.log('\nsessions');
  check((await call('GET', '/api/state', undefined, 'not-a-real-token')).status === 401, 'a garbage token is refused');
  check((await call('GET', '/api/state')).status === 401, 'no token is refused');
  check((await call('GET', '/api/state', undefined, `${tokenA.slice(0, -4)}aaaa`)).status === 401,
    'a tampered token is refused');

  const dupe = await call('POST', '/api/auth/signup',
    { shopName: 'Copycat', ownerName: 'C', phone: phoneA, password: 'other-pass-1' });
  check(dupe.status === 409, 'one phone number cannot open two shops', `HTTP ${dupe.status}`);

  const wrongPass = await call('POST', '/api/auth/login', { phone: phoneA, password: 'WRONG-PASSWORD' });
  const noSuchUser = await call('POST', '/api/auth/login', { phone: '9999999999', password: 'WRONG-PASSWORD' });
  check(wrongPass.status === 401, 'a wrong password is refused');
  // Distinguishing them tells an attacker which numbers have accounts.
  check(wrongPass.body['error'] === noSuchUser.body['error'],
    'wrong password and unknown number are indistinguishable', String(wrongPass.body['error']));

  // Signing out one device must not sign out the others.
  const second = await call('POST', '/api/auth/login', { phone: phoneB, password: 'bharat-pass-1' });
  const tokenB2 = second.body['token'] as string | undefined;
  await call('POST', '/api/auth/logout', undefined, tokenB);
  check((await call('GET', '/api/state', undefined, tokenB)).status === 401, 'a signed-out token is dead');
  if (tokenB2 !== undefined) {
    check((await call('GET', '/api/state', undefined, tokenB2)).status === 200,
      "signing out one device left B's other device signed in");
  }

  // ---- 5. The shop's data survives the round trip ---------------------------
  console.log('\nno loss');
  const big = {
    version: 8, settings: { shopName: 'Anand Traders' }, stores: [], stock: [],
    items: Array.from({ length: 500 }, (_, i) => ({ id: `i${i}`, name: `item ${i}`, mrpPaise: i * 100 })),
    invoices: Array.from({ length: 300 }, (_, i) => ({ id: `inv${i}`, totalPaise: i * 7 })),
  };
  const savedBig = await call('PUT', '/api/state', big, tokenA, revA);
  revA = savedBig.body['rev'] as string;
  const backAgain = await call('GET', '/api/state', undefined, tokenA);
  check(JSON.stringify(backAgain.body['state']) === JSON.stringify(big),
    '500 items and 300 invoices survive a round trip byte for byte');

  const rejected = await call('PUT', '/api/state', 'not an object', tokenA, revA);
  check(rejected.status === 400, 'a non-object shop document is refused', `HTTP ${rejected.status}`);
  const afterReject = await call('GET', '/api/state', undefined, tokenA);
  check(JSON.stringify(afterReject.body['state']) === JSON.stringify(big),
    'a refused write left the stored shop untouched');
  // ---- 6. Two devices, one shop --------------------------------------------
  //
  // The failure this prevents was real and silent: a sale rung up on the counter
  // vanished because a phone saved a few seconds later from a copy that predated
  // it. Neither device saw an error.
  console.log('\ntwo devices editing the same shop');
  const start = await call('GET', '/api/state', undefined, tokenA);
  const startRev = start.body['rev'] as string;
  const asPhone = { ...big, items: [{ id: 'phone', name: 'sold on the phone', mrpPaise: 100 }] };
  const asCounter = { ...big, items: [{ id: 'counter', name: 'sold at the counter', mrpPaise: 200 }] };

  const phoneSave = await call('PUT', '/api/state', asPhone, tokenA, startRev);
  check(phoneSave.status === 200, 'the first device saves normally', `HTTP ${phoneSave.status}`);

  // The counter still holds the revision from BEFORE the phone saved.
  const counterSave = await call('PUT', '/api/state', asCounter, tokenA, startRev);
  check(counterSave.status === 409, 'the second device is refused, not silently accepted',
    `HTTP ${counterSave.status}`);
  check(typeof counterSave.body['state'] === 'object' && counterSave.body['state'] !== null,
    'the refusal hands back the winning shop, so nothing has to be guessed');

  const stillThere = await call('GET', '/api/state', undefined, tokenA);
  const survivors = ((stillThere.body['state'] as { items?: { id: string }[] }).items ?? []).map((i) => i.id);
  check(survivors.includes('phone'), "the first device's sale is still there", survivors.join(','));

  // Reload, re-apply, retry — what the Reload button does.
  const merged = {
    ...(stillThere.body['state'] as object),
    items: [...((stillThere.body['state'] as { items: unknown[] }).items), { id: 'counter', name: 'sold at the counter' }],
  };
  const retry = await call('PUT', '/api/state', merged, tokenA, stillThere.body['rev'] as string);
  check(retry.status === 200, 'reloading and retrying succeeds', `HTTP ${retry.status}`);
  const bothNow = await call('GET', '/api/state', undefined, tokenA);
  const ids = ((bothNow.body['state'] as { items: { id: string }[] }).items).map((i) => i.id);
  check(ids.includes('phone') && ids.includes('counter'), 'both sales survive', ids.join(','));

  const blind = await call('PUT', '/api/state', asPhone, tokenA);
  check(blind.status === 428, 'a save claiming to replace nothing is refused when there IS something',
    `HTTP ${blind.status}`);

  // ---- 7. Guessing passwords ------------------------------------------------
  console.log('\nguessing passwords');
  const victimPhone = `94${suffix}`;
  const victim = await call('POST', '/api/auth/signup',
    { shopName: 'Target', ownerName: 'T', phone: victimPhone, password: 'correct-horse-1' });
  check(victim.status === 201, 'a third shop opens', `HTTP ${victim.status}`);

  let allowed = 0;
  let blocked = false;
  for (let i = 0; i < 15; i += 1) {
    const attempt = await call('POST', '/api/auth/login', { phone: victimPhone, password: `guess-${i}` });
    if (attempt.status === 429) { blocked = true; break; }
    allowed += 1;
  }
  check(blocked, 'guessing is eventually blocked, not unlimited', `${allowed} guesses got through`);
  check(allowed <= 10, 'blocked well before a weak password would fall', `${allowed} guesses`);

  // The lock is on the account, so it holds even for someone who now has the
  // right password — otherwise it would not be a lock.
  const whileLocked = await call('POST', '/api/auth/login',
    { phone: victimPhone, password: 'correct-horse-1' });
  check(whileLocked.status === 429, 'the lock holds even against the correct password',
    `HTTP ${whileLocked.status}`);

  // And it must never be permanent — a shop locked out of its own till forever,
  // by anyone who knows its phone number, would be worse than the attack.
  check(String(whileLocked.body['error']).includes('Try again'),
    'the shop is told when it can try again', String(whileLocked.body['error']));
} catch (err) {
  fail('the audit itself threw', err instanceof Error ? err.message : String(err));
}

console.log('');
if (failures.length > 0) {
  console.error(`Tenant audit FAILED — ${failures.length} problem(s):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('Tenant audit passed. No route lets one shop reach another.');
