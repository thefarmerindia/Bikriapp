import { describe, expect, it } from 'vitest';
import { mergeStates } from '../src/state/merge';
import { newOrgState, restoreRecovered, type AppState, type StoredItem } from '../src/state/store';

const item = (over: Partial<StoredItem>): StoredItem => ({
  id: 'a', sku: 'A', unit: 'PCS', barcode: '', name: 'Atta', hsn: '', category: 'Grocery', rateBp: 500,
  costPaise: '1000', retailPaise: '2000', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null, ...over,
});
const shopWith = (i: StoredItem): AppState => ({ ...newOrgState('T'), items: [i] });

function clashed() {
  const older = shopWith(item({ retailPaise: '2500', updatedAt: '2026-09-13T10:00:00.000Z' }));
  const newer = shopWith(item({ retailPaise: '3000', updatedAt: '2026-09-13T10:05:00.000Z' }));
  return mergeStates(older, newer).state;
}

describe('restoring a set-aside version', () => {
  it('puts the older price back', () => {
    const m = clashed();
    const r = m.recovered!.find((x) => x.kind === 'item')!;
    expect(restoreRecovered(m, r.id).items[0]!.retailPaise).toBe('2500');
  });

  it('keeps the version it replaces, so nothing is lost by restoring', () => {
    const m = clashed();
    const r = m.recovered!.find((x) => x.kind === 'item')!;
    const restored = restoreRecovered(m, r.id);
    const displaced = restored.recovered!.find((x) => x.id !== r.id && x.kind === 'item')!;
    expect((displaced.value as StoredItem).retailPaise).toBe('3000');
    // And the original set-aside entry is still there too.
    expect(restored.recovered!.some((x) => x.id === r.id)).toBe(true);
  });

  it('can be undone by restoring what it displaced', () => {
    const m = clashed();
    const first = restoreRecovered(m, m.recovered!.find((x) => x.kind === 'item')!.id);
    const displaced = first.recovered!.at(-1)!;
    expect(restoreRecovered(first, displaced.id).items[0]!.retailPaise).toBe('3000');
  });

  it('stamps the restored version as the newest edit, so it wins the next merge', () => {
    const m = clashed();
    const restored = restoreRecovered(m, m.recovered!.find((x) => x.kind === 'item')!.id);
    const other = shopWith(item({ retailPaise: '3000', updatedAt: '2026-09-13T10:05:00.000Z' }));
    expect(mergeStates(other, restored).state.items[0]!.retailPaise).toBe('2500');
  });

  it('does nothing for a note that is not a restorable record', () => {
    const s = { ...newOrgState('T'), recovered: [{ id: 'n', at: '', kind: 'invoice-number', recordId: 'SHR1/2627/00001', reason: '', value: [] }] };
    expect(restoreRecovered(s, 'n')).toBe(s);
  });
});
