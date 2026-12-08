/**
 * The id a store goes by on the server.
 *
 * Stores live in the shop document with ids like `st1` or `st-1789323676679`.
 * The server keeps which stores a person may open in `memberships.store_id`, a
 * UUID column, and validates UUIDs on the way in — so pinning an employee to a
 * store was refused outright, and every employee could only ever be "every
 * store". Rather than migrate the accounts database, each store id maps to a
 * fixed UUID here, on both the way out and the way back. The same store always
 * gives the same UUID, on every device, forever.
 *
 * Not a secret and not a security boundary: the server re-reads memberships on
 * every request, and this only names which rows to write.
 */

/** 32 bits of a string, mixed with a seed (murmur-style finaliser). */
function mix32(text: string, seed: number): number {
  let h = (seed ^ text.length) >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h = Math.imul(h ^ text.charCodeAt(i), 0x5bd1e995);
    h ^= h >>> 15;
  }
  h = Math.imul(h ^ (h >>> 13), 0x85ebca6b);
  h ^= h >>> 16;
  return h >>> 0;
}

/** A UUID (version 8, the "custom" layout) for a document store id. */
export function storeKey(storeId: string): string {
  const hex = [0x9e3779b9, 0x85ebca77, 0xc2b2ae3d, 0x27d4eb2f]
    .map((seed) => mix32(`bikri-store:${storeId}`, seed).toString(16).padStart(8, '0'))
    .join('');
  const variant = (0x8 | (parseInt(hex[16]!, 16) & 0x3)).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Store ids to send. null (every store) stays null. */
export function toStoreKeys(storeIds: readonly string[] | null): string[] | null {
  return storeIds === null ? null : storeIds.map(storeKey);
}

/**
 * Server keys back to this shop's store ids. A key matching no store here (a
 * store since removed) is dropped. A key that already IS a store id is kept.
 */
export function fromStoreKeys(
  keys: readonly string[] | null, stores: readonly { readonly id: string }[],
): string[] | null {
  if (keys === null) return null;
  const byKey = new Map(stores.map((st) => [storeKey(st.id), st.id]));
  const ids = new Set(stores.map((st) => st.id));
  return keys.map((k) => byKey.get(k) ?? (ids.has(k) ? k : null)).filter((x): x is string => x !== null);
}
