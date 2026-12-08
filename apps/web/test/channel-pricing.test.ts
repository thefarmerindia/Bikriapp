/**
 * A product costs a different amount on every marketplace.
 *
 * Each platform takes its own cut and ships its own way, so one shop cost
 * across all of them gives a profit figure that is wrong on every platform at
 * once. These tests are about which cost a sale is priced at, and about the
 * difference between "no figure for Meesho" and "costs nothing on Meesho".
 */
import { basisPoints, paise, type BillDiscount } from '@myshop/domain';
import { describe, expect, it } from 'vitest';
import { planImport } from '../src/lib/importItems';
import { mergeStates } from '../src/state/merge';
import {
  channelPriceOf, channelsOf, costOnChannel, importItems, newOrgState, priceOnChannel,
  saveLists, setChannelPrice, upsertItem, type AppState, type StoredItem,
} from '../src/state/store';
import { commitImport, planImport as planSales } from '../src/state/salesImport';
import type { ImportedOrder } from '../src/lib/marketplace/format';
import { marketplaceOptions } from '../src/components/ImportSales';

const NONE: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };
void NONE;

const item = (id: string, sku: string): StoredItem => ({
  id, sku, unit: 'PCS', barcode: '', name: `Item ${sku}`, hsn: '820190', category: 'Garden',
  rateBp: 500, costPaise: '20000', retailPaise: '30000', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true, imageKey: null,
});

function shop(): AppState {
  let s = newOrgState('TheFarmer');
  s = upsertItem(s, item('i-1', 'TF-GTK-009'), 50, s.stockLocations[0]!.id);
  return s;
}

const order = (over: { sku: string; qty: number; total: string; id?: string }): ImportedOrder => ({
  orderId: over.id ?? 'ord-1', day: '2026-09-21', page: 1, cashOnDelivery: false,
  totalPaise: over.total,
  lines: [{ sku: over.sku, description: '', qty: over.qty, amountPaise: over.total }],
});

describe('the marketplaces a shop sells on', () => {
  it('starts with the three the app knows, and is a list the shop owns', () => {
    const s = shop();
    expect(channelsOf(s)).toEqual(['Meesho', 'Amazon', 'Flipkart']);
    const more = saveLists(s, { ...s.settings.lists, channels: [...channelsOf(s), 'Myntra'] });
    expect(channelsOf(more)).toContain('Myntra');
  });

  it('is empty on a document written before marketplaces existed', () => {
    const s = shop();
    const older = { ...s, settings: { ...s.settings, lists: { ...s.settings.lists, channels: undefined } } };
    expect(channelsOf(older as AppState)).toEqual([]);
  });
});

describe('a cost per marketplace', () => {
  it('falls back to the shop’s own where a platform has none', () => {
    const s = shop();
    expect(costOnChannel(s, s.items[0]!, 'Meesho')).toBe(paise(20000n));
    expect(costOnChannel(s, s.items[0]!, null)).toBe(paise(20000n));
  });

  it('uses the platform’s figure once it is set', () => {
    const s = setChannelPrice(shop(), { channel: 'Meesho', itemId: 'i-1', costPaise: '24000', retailPaise: '27800' });
    expect(costOnChannel(s, s.items[0]!, 'Meesho')).toBe(paise(24000n));
    expect(priceOnChannel(s, s.items[0]!, 'Meesho')).toBe(paise(27800n));
    // Another platform is untouched by it.
    expect(costOnChannel(s, s.items[0]!, 'Amazon')).toBe(paise(20000n));
  });

  it('keeps one figure when only one is given', () => {
    const s = setChannelPrice(shop(), { channel: 'Amazon', itemId: 'i-1', costPaise: '26000', retailPaise: null });
    expect(costOnChannel(s, s.items[0]!, 'Amazon')).toBe(paise(26000n));
    // The price still comes from the item: a blank is not a zero.
    expect(priceOnChannel(s, s.items[0]!, 'Amazon')).toBe(paise(30000n));
  });

  it('removes the row when both are cleared, rather than storing two blanks', () => {
    let s = setChannelPrice(shop(), { channel: 'Meesho', itemId: 'i-1', costPaise: '24000', retailPaise: null });
    expect(channelPriceOf(s, 'Meesho', 'i-1')).not.toBeNull();
    s = setChannelPrice(s, { channel: 'Meesho', itemId: 'i-1', costPaise: null, retailPaise: null });
    expect(channelPriceOf(s, 'Meesho', 'i-1')).toBeNull();
  });
});

describe('an imported marketplace sale', () => {
  const sell = (s: AppState, marketplace: string) => {
    const plan = planSales(s, [order({ sku: 'TF-GTK-009', qty: 2, total: '60000' })], marketplace, 'sheet');
    return commitImport(s, plan, { staffId: 'u', staffName: 'Owner' });
  };

  it('is costed at that platform’s cost, not the shop’s', () => {
    const s = setChannelPrice(shop(), { channel: 'Meesho', itemId: 'i-1', costPaise: '24000', retailPaise: null });
    const bill = sell(s, 'Meesho').invoices[0]!;
    // Two units at the Meesho cost, not at the shop's 200.00.
    expect(bill.lines.reduce((n, l) => n + BigInt(l.costPaise), 0n)).toBe(48000n);
  });

  it('uses the shop’s cost on a platform that has none of its own', () => {
    const s = setChannelPrice(shop(), { channel: 'Meesho', itemId: 'i-1', costPaise: '24000', retailPaise: null });
    const bill = sell(s, 'Amazon').invoices[0]!;
    expect(bill.lines.reduce((n, l) => n + BigInt(l.costPaise), 0n)).toBe(40000n);
  });

  it('bills what the customer paid either way — only the cost differs', () => {
    const s = setChannelPrice(shop(), { channel: 'Meesho', itemId: 'i-1', costPaise: '24000', retailPaise: '99900' });
    expect(sell(s, 'Meesho').invoices[0]!.totalPaise).toBe('60000');
  });
});

describe('the spreadsheet', () => {
  const grid = [
    ['SKU', 'Item Name', 'Cost Price', 'Retail Price', 'Meesho Cost', 'Meesho Price', 'Amazon Cost'],
    ['TF-GTK-009', 'Garden tool set', '200.00', '300.00', '240.00', '278.00', '260.00'],
  ];

  it('reads a cost and a price per marketplace', () => {
    const plan = planImport(grid, { existing: [], defaultCategory: 'Garden', channels: ['Meesho', 'Amazon'] });
    expect(plan.problems).toEqual([]);
    expect(plan.rows[0]!.channelPrices).toEqual([
      { channel: 'Meesho', costPaise: '24000', retailPaise: '27800' },
      { channel: 'Amazon', costPaise: '26000', retailPaise: null },
    ]);
  });

  it('treats those columns as unknown for a shop that sells on no marketplace', () => {
    const plan = planImport(grid, { existing: [], defaultCategory: 'Garden' });
    expect(plan.unknownColumns).toEqual(expect.arrayContaining(['Meesho Cost', 'Meesho Price', 'Amazon Cost']));
    expect(plan.rows[0]!.channelPrices).toBeUndefined();
  });

  it('writes them into the shop when the import is applied', () => {
    const s = shop();
    const plan = planImport(grid, { existing: s.items, defaultCategory: 'Garden', channels: ['Meesho', 'Amazon'] });
    const after = importItems(s, plan.rows.map((r) => ({
      item: r.item, openingQty: r.openingQty, ...(r.channelPrices ? { channelPrices: r.channelPrices } : {}),
    })), s.stockLocations[0]!.id);

    const listed = after.items.find((i) => i.sku === 'TF-GTK-009')!;
    expect(costOnChannel(after, listed, 'Meesho')).toBe(paise(24000n));
    expect(costOnChannel(after, listed, 'Amazon')).toBe(paise(26000n));
    expect(costOnChannel(after, listed, 'Flipkart')).toBe(paise(20000n));
  });

  it('leaves a marketplace alone when its column is blank, instead of clearing it', () => {
    let s = setChannelPrice(shop(), { channel: 'Meesho', itemId: 'i-1', costPaise: '24000', retailPaise: null });
    const onlyName = [['SKU', 'Item Name', 'Cost Price', 'Retail Price'], ['TF-GTK-009', 'Renamed', '200.00', '300.00']];
    const plan = planImport(onlyName, { existing: s.items, defaultCategory: 'Garden', channels: ['Meesho'] });
    s = importItems(s, plan.rows.map((r) => ({ item: r.item, openingQty: r.openingQty })), s.stockLocations[0]!.id);
    expect(costOnChannel(s, s.items[0]!, 'Meesho')).toBe(paise(24000n));
  });
});

describe('two devices', () => {
  it('keep the newer figure for a marketplace and set the other aside', () => {
    const base = shop();
    const counter = setChannelPrice(base, { channel: 'Meesho', itemId: 'i-1', costPaise: '24000', retailPaise: null });
    const phone = setChannelPrice(base, { channel: 'Meesho', itemId: 'i-1', costPaise: '25000', retailPaise: null });
    const merged = mergeStates(counter, phone);
    // One row, not two: the same product on the same platform is one fact.
    expect(merged.state.channelPrices).toHaveLength(1);
    expect(merged.setAside.some((r) => r.kind === 'channelPrice')).toBe(true);
  });

  it('keep figures set on different marketplaces at the same time', () => {
    const base = shop();
    const counter = setChannelPrice(base, { channel: 'Meesho', itemId: 'i-1', costPaise: '24000', retailPaise: null });
    const phone = setChannelPrice(base, { channel: 'Amazon', itemId: 'i-1', costPaise: '26000', retailPaise: null });
    const merged = mergeStates(counter, phone).state;
    expect(costOnChannel(merged, merged.items[0]!, 'Meesho')).toBe(paise(24000n));
    expect(costOnChannel(merged, merged.items[0]!, 'Amazon')).toBe(paise(26000n));
  });
});

describe('the two lists of marketplaces', () => {
  it('offers a marketplace the shop added, so its sales can be costed at its own cost', () => {
    const s = saveLists(shop(), { ...shop().settings.lists, channels: [...channelsOf(shop()), 'Snapdeal'] });
    expect(marketplaceOptions(channelsOf(s))).toContain('Snapdeal');
    // And the item can carry a figure for it.
    const priced = setChannelPrice(s, { channel: 'Snapdeal', itemId: 'i-1', costPaise: '28000', retailPaise: null });
    expect(costOnChannel(priced, priced.items[0]!, 'Snapdeal')).toBe(paise(28000n));
  });

  it('keeps the built-ins, without repeating one the shop also listed', () => {
    const options = marketplaceOptions(['Meesho', 'Amazon', 'Flipkart']);
    expect(options.filter((m) => m === 'Meesho')).toHaveLength(1);
    expect(options[options.length - 1]).toBe('Other');
  });
});
