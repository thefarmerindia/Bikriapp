/**
 * Running balances: stock on hand, and what each customer owes.
 *
 * Until now both were derived by summing a ledger on every read — `stockOf`
 * walked every stock movement the shop had ever made, `balanceOf` every khata
 * entry. That is correct, and it is why the numbers have always been
 * trustworthy, but it is O(history) — and history is about to move out of the
 * document into blocks the till does not load. A cashier cannot wait for last
 * year's bills to download before learning whether there are three packets of
 * salt left.
 *
 * So the balances become stored numbers and the ledger becomes the audit trail
 * rather than the arithmetic. That trade is only safe if the two can never
 * disagree, which is what `replayBalances` is for: it recomputes everything
 * from the ledger the old way, and a property test asserts that after any
 * sequence of operations it matches what was stored. CLAUDE.md's rule — the
 * books must replay to the same numbers — stops being a principle and becomes
 * an assertion.
 *
 * Every mutation goes through `applyMoves` / `applyKhata`. Nothing appends to a
 * ledger without passing through here; a site that forgets fails the test.
 */

import type { KhataEntry, StockMove } from './store';

/**
 * Stock is per (location, item), never per store — two tills sharing a godown
 * share one pool.
 *
 * The separator is NUL because it cannot occur in any id the app mints, so no
 * pair of ids can run together into a key that means something else. A visible
 * separator would only need one id containing it to corrupt a balance silently.
 */
const SEP = '\u0000';

export function stockKey(locationId: string, itemId: string): string {
  return `${locationId}${SEP}${itemId}`;
}

export function splitStockKey(key: string): { locationId: string; itemId: string } {
  const at = key.indexOf(SEP);
  return { locationId: key.slice(0, at), itemId: key.slice(at + 1) };
}

export interface Balances {
  /** `stockKey(locationId, itemId)` -> units on hand. */
  readonly stock: Readonly<Record<string, number>>;
  /**
   * partyId -> paise owed TO the shop. Positive is a debt the customer carries.
   *
   * A string because JSON has no bigint and this document is JSON — the same
   * choice every money field in the ledger already makes.
   */
  readonly khata: Readonly<Record<string, string>>;
}

export function emptyBalances(): Balances {
  return { stock: {}, khata: {} };
}

/**
 * Fold stock movements into the running totals.
 *
 * A key that reaches zero is deleted rather than stored as 0: the ledger has no
 * way to express "zero" other than by entries cancelling out, so a replay can
 * never produce one. Storing it would make two documents describing the same
 * shop compare unequal.
 */
export function applyMoves(balances: Balances, moves: readonly StockMove[]): Balances {
  if (moves.length === 0) return balances;
  const stock: Record<string, number> = { ...balances.stock };
  for (const m of moves) {
    const key = stockKey(m.locationId, m.itemId);
    const next = (stock[key] ?? 0) + m.delta;
    if (next === 0) delete stock[key];
    else stock[key] = next;
  }
  return { ...balances, stock };
}

/** Fold khata entries in. DEBIT is what the customer owes; CREDIT is payment. */
export function applyKhata(balances: Balances, entries: readonly KhataEntry[]): Balances {
  if (entries.length === 0) return balances;
  const khata: Record<string, string> = { ...balances.khata };
  for (const e of entries) {
    const delta = e.direction === 'DEBIT' ? BigInt(e.amountPaise) : -BigInt(e.amountPaise);
    const next = BigInt(khata[e.partyId] ?? '0') + delta;
    if (next === 0n) delete khata[e.partyId];
    else khata[e.partyId] = next.toString();
  }
  return { ...balances, khata };
}

/**
 * Drop every trace of an item.
 *
 * Only for an item that has never been billed — `deleteItem` removes its stock
 * rows outright in that case, so its balance has to go with them. An item that
 * HAS been billed is retired instead, and keeps both.
 */
export function forgetItem(balances: Balances, itemId: string): Balances {
  const stock: Record<string, number> = {};
  for (const [key, qty] of Object.entries(balances.stock)) {
    if (splitStockKey(key).itemId !== itemId) stock[key] = qty;
  }
  return { ...balances, stock };
}

/**
 * Recompute everything from the ledgers, the way the app used to on every read.
 *
 * This is the definition the stored balances must always match. It is the test
 * oracle, and it is also the repair: a document whose balances have drifted for
 * any reason at all can be put right by replaying it.
 */
export function replayBalances(ledgers: {
  readonly stock: readonly StockMove[];
  readonly khata: readonly KhataEntry[];
}): Balances {
  return applyKhata(applyMoves(emptyBalances(), ledgers.stock), ledgers.khata);
}

/** Where two sets of balances disagree, and by how much. Empty means identical. */
export function balanceDrift(stored: Balances, replayed: Balances): string[] {
  const problems: string[] = [];

  for (const key of new Set([...Object.keys(stored.stock), ...Object.keys(replayed.stock)])) {
    const a = stored.stock[key] ?? 0;
    const b = replayed.stock[key] ?? 0;
    if (a !== b) {
      const { locationId, itemId } = splitStockKey(key);
      problems.push(`stock ${itemId} at ${locationId}: stored ${a}, ledger says ${b}`);
    }
  }

  for (const id of new Set([...Object.keys(stored.khata), ...Object.keys(replayed.khata)])) {
    const a = BigInt(stored.khata[id] ?? '0');
    const b = BigInt(replayed.khata[id] ?? '0');
    if (a !== b) problems.push(`khata ${id}: stored ${a}, ledger says ${b}`);
  }

  return problems;
}
