/**
 * The whole way in from a spreadsheet: the sample the shop downloads, written
 * as a real .xlsx, read back by the app's own reader, planned, and applied.
 *
 * Each piece has its own tests. This one exists because the pieces have been
 * wrong together before — a column can be read, shown in the preview, and then
 * dropped on the way into the shop.
 */
import { paise } from '@myshop/domain';
import { describe, expect, it } from 'vitest';
import { planImport, sampleCsv, sampleHelpRows, sampleRows } from '../src/lib/importItems';
import { readXlsx } from '../src/lib/xlsx';
import { writeXlsx } from '../src/lib/xlsxWrite';
import {
  costOnChannel, importItems, newOrgState, priceOnChannel, type AppState, type ItemImport,
} from '../src/state/store';

const CHANNELS = ['Meesho', 'Amazon'];

/** What the Import panel does with a plan, including the marketplace figures. */
const asImports = (rows: readonly { item: ItemImport['item']; openingQty: number; channelPrices?: ItemImport['channelPrices'] }[]): ItemImport[] =>
  rows.map((r) => ({
    item: r.item,
    openingQty: r.openingQty,
    ...(r.channelPrices === undefined ? {} : { channelPrices: r.channelPrices }),
  }));

const shop = (): AppState => newOrgState('TheFarmer');

describe('the sample workbook', () => {
  it('survives the round trip through a real .xlsx, cell for cell', async () => {
    const rows = sampleRows(CHANNELS);
    const back = await readXlsx(await writeXlsx('Items', rows));
    // A row that ends in blanks comes back short: an empty cell is written as
    // nothing at all, which is what every spreadsheet does. Reading pads it.
    const pad = (r: readonly string[]) => [...r, ...Array(rows[0]!.length - r.length).fill('')];
    expect(back.map(pad)).toEqual(rows.map(pad));
  });

  it('carries a marketplace pair per platform, and only for the shop’s own', async () => {
    const [header] = sampleRows(CHANNELS);
    expect(header).toContain('Meesho Cost');
    expect(header).toContain('Amazon Price');
    expect(sampleRows()[0]!.some((h) => /Meesho|Amazon/.test(h))).toBe(false);
  });

  it('shows a different figure on each platform, above the shop’s own cost', () => {
    const rows = sampleRows(CHANNELS);
    const at = (name: string) => rows[0]!.indexOf(name);
    const first = rows[1]!;
    const own = Number(first[at('Cost Price')]);
    const meesho = Number(first[at('Meesho Cost')]);
    const amazon = Number(first[at('Amazon Cost')]);
    expect(meesho).toBeGreaterThan(own);
    expect(amazon).toBeGreaterThan(meesho);
  });

  it('leaves them blank on the row that has no price of its own', () => {
    const rows = sampleRows(CHANNELS);
    const at = (name: string) => rows[0]!.indexOf(name);
    // The third example is a service, priced at the counter.
    expect(rows[3]![at('Meesho Cost')]).toBe('');
    expect(rows[3]![at('Meesho Price')]).toBe('');
  });

  it('is the same file as the CSV fallback', () => {
    expect(sampleCsv(CHANNELS).split('\r\n')[0]).toBe(`﻿${sampleRows(CHANNELS)[0]!.join(',')}`);
  });

  it('explains every marketplace column in the guide', () => {
    const guide = sampleHelpRows(CHANNELS).map((r) => r[0]);
    for (const c of CHANNELS) {
      expect(guide).toContain(`${c} Cost`);
      expect(guide).toContain(`${c} Price`);
    }
  });
});

describe('importing that workbook into a shop', () => {
  /** Download the sample, load it straight back — the first thing anyone does. */
  const loadSample = async (channels: readonly string[]) => {
    const grid = await readXlsx(await writeXlsx('Items', sampleRows(channels)));
    return planImport(grid, { existing: [], defaultCategory: 'Grocery', channels });
  };

  it('reads with no problems and no unknown columns', async () => {
    const plan = await loadSample(CHANNELS);
    expect(plan.problems).toEqual([]);
    expect(plan.unknownColumns).toEqual([]);
    expect(plan.creates).toBe(3);
  });

  it('puts the items in, with their marketplace figures', async () => {
    const plan = await loadSample(CHANNELS);
    const after = importItems(shop(), asImports(plan.rows), shop().stockLocations[0]!.id);

    const soap = after.items.find((i) => i.sku === 'SOAP100')!;
    const row = plan.rows.find((r) => r.item.sku === 'SOAP100')!;
    const meesho = row.channelPrices!.find((c) => c.channel === 'Meesho')!;

    expect(costOnChannel(after, soap, 'Meesho')).toBe(paise(BigInt(meesho.costPaise!)));
    expect(priceOnChannel(after, soap, 'Meesho')).toBe(paise(BigInt(meesho.retailPaise!)));
    // A platform the file said nothing about still falls back to the shop's own.
    expect(costOnChannel(after, soap, 'Flipkart')).toBe(paise(BigInt(soap.costPaise)));
  });

  it('treats the marketplace columns as unknown for a counter-only shop', async () => {
    const grid = await readXlsx(await writeXlsx('Items', sampleRows(CHANNELS)));
    const plan = planImport(grid, { existing: [], defaultCategory: 'Grocery' });
    expect(plan.problems).toEqual([]);
    expect(plan.unknownColumns).toEqual(['Meesho Cost', 'Meesho Price', 'Amazon Cost', 'Amazon Price']);
    expect(plan.rows.every((r) => r.channelPrices === undefined)).toBe(true);
  });

  it('updates an existing catalogue without touching what the file leaves out', async () => {
    const first = await loadSample(CHANNELS);
    let state = importItems(shop(), asImports(first.rows), shop().stockLocations[0]!.id);
    const before = state.items.find((i) => i.sku === 'SOAP100')!;

    // A second file, the same three items, with no marketplace columns at all.
    const plain = await readXlsx(await writeXlsx('Items', sampleRows()));
    const again = planImport(plain, { existing: state.items, defaultCategory: 'Grocery', channels: CHANNELS });
    expect(again.updates).toBe(3);
    state = importItems(state, asImports(again.rows), state.stockLocations[0]!.id);

    const soap = state.items.find((i) => i.sku === 'SOAP100')!;
    expect(soap.id).toBe(before.id);
    // The Meesho figure set by the first file is still there.
    expect(costOnChannel(state, soap, 'Meesho')).not.toBe(paise(BigInt(soap.costPaise)));
  });

  it('refuses a workbook whose amounts are not amounts, naming the line', async () => {
    const rows = sampleRows(CHANNELS).map((r) => [...r]);
    const at = rows[0]!.indexOf('Meesho Cost');
    rows[1]![at] = 'about ten';
    const plan = planImport(await readXlsx(await writeXlsx('Items', rows)), {
      existing: [], defaultCategory: 'Grocery', channels: CHANNELS,
    });
    expect(plan.problems.length).toBeGreaterThan(0);
    expect(plan.problems[0]!.message).toContain('Meesho');
  });
});
