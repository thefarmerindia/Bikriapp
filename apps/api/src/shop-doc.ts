/**
 * Questions about a stored shop document, asked at the write boundary.
 *
 * The document is opaque JSON to the server — it deliberately holds no shop
 * schema. These are the few structural facts the API must know to protect a
 * shop from a bad write.
 */

const empty = (value: unknown): boolean => !Array.isArray(value) || value.length === 0;

/**
 * Where a device's copy of the shop is kept before a merge touches it.
 *
 * Timestamped AND random, so two devices stashing in the same millisecond still
 * get different keys: a stash is never allowed to overwrite another stash.
 */
export function stashKey(orgPrefix: string, now: Date, random: string): string {
  if (!/^orgs\/[0-9a-f-]{36}$/i.test(orgPrefix)) throw new RangeError('not an org prefix');
  if (!/^[0-9a-f]{8,32}$/.test(random)) throw new RangeError('random suffix must be hex');
  return `${orgPrefix}/recovered/${now.toISOString().replace(/[:.]/g, '-')}-${random}.json`;
}

/**
 * Nothing in it at all: no items, no bills, no customers, no ledger.
 *
 * A freshly opened shop looks like this, and so does a shop whose device cache
 * went blank. Telling them apart is not possible from the document alone —
 * which is why the caller compares it against what is already stored.
 */
export function isPristine(doc: unknown): boolean {
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return false;
  const d = doc as Record<string, unknown>;
  return empty(d['items']) && empty(d['invoices']) && empty(d['parties'])
    && empty(d['khata']) && empty(d['stock']);
}
