import { describe, expect, it } from 'vitest';
import { isPristine, stashKey } from '../src/shop-doc.js';

/**
 * The predicate behind the refusal that would have saved "TheFarmer" on
 * 13 September 2026, when a blank shop was written over 260 items.
 */
const shop = (over: Record<string, unknown> = {}) => ({
  items: [], invoices: [], parties: [], khata: [], stock: [],
  settings: { shopName: 'Anything' }, ...over,
});

describe('isPristine', () => {
  it('is true for a shop with nothing in it', () => {
    expect(isPristine(shop())).toBe(true);
  });

  it('is true even though settings and stores are filled in', () => {
    // A new shop always has a name and a store; that is not "data".
    expect(isPristine(shop({ stores: [{ id: 'st1' }], nextSeqByStore: { st1: 1 } }))).toBe(true);
  });

  it.each(['items', 'invoices', 'parties', 'khata', 'stock'])(
    'is false when %s has anything in it', (field) => {
      expect(isPristine(shop({ [field]: [{ id: 'x' }] }))).toBe(false);
    });

  it('is false for things that are not a shop, so nothing is refused by accident', () => {
    for (const junk of [null, undefined, 42, 'shop', []]) expect(isPristine(junk)).toBe(false);
  });
});

describe('stashKey', () => {
  const org = 'orgs/c51318f3-8673-4a47-a2b6-61024e2536a7';
  const now = new Date('2026-09-13T09:43:44.357Z');

  it('files a stash under the org, by time, with a random suffix', () => {
    expect(stashKey(org, now, 'a1b2c3d4e5f60718'))
      .toBe(`${org}/recovered/2026-09-13T09-43-44-357Z-a1b2c3d4e5f60718.json`);
  });

  it('gives two stashes in the same millisecond different keys', () => {
    expect(stashKey(org, now, 'aaaaaaaa')).not.toBe(stashKey(org, now, 'bbbbbbbb'));
  });

  it('refuses anything that is not an org prefix or a hex suffix', () => {
    expect(() => stashKey('orgs/../other', now, 'aaaaaaaa')).toThrow();
    expect(() => stashKey(org, now, '../../x')).toThrow();
  });
});
