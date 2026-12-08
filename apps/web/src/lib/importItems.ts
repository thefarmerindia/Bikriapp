/**
 * Turn a spreadsheet into a plan for changing the catalogue.
 *
 * Nothing here writes anything. It reads a grid, decides what each row would
 * do, and hands back a plan the owner confirms — because the difference between
 * "312 new items" and "312 items overwritten" is the difference between a good
 * morning and a lost catalogue, and that has to be visible before the fact.
 *
 * Two rules shape the rest:
 *
 *   The SKU is the identity. It is what a barcode scan finds and what a
 *   distributor's file already keys on, so a row whose SKU is already in the
 *   shop updates that item and a new SKU creates one. Nothing matches on name;
 *   two shops' "Soap" are not the same soap.
 *
 *   One bad row fails the whole file. A half-loaded catalogue is worse than no
 *   catalogue: the owner cannot tell which half. So problems are reported with
 *   file line numbers and nothing is applied until they are gone.
 */

import { normaliseHeader, parse, toCsv } from '@myshop/domain';
import type { StoredItem } from '../state/store';

/* --------------------------------------------------------------- columns -- */

type Field =
  | 'sku' | 'name' | 'category' | 'unit' | 'barcode' | 'hsn' | 'gst'
  | 'cost' | 'retail' | 'wholesale' | 'wholesaleMinQty'
  | 'askAtBilling' | 'openingStock' | 'active';

interface ColumnSpec {
  readonly field: Field;
  /** What the sample file calls it. */
  readonly header: string;
  readonly required: boolean;
  /** Other spellings seen in the wild, already normalised. */
  readonly aliases: readonly string[];
  readonly example: readonly [string, string, string];
  readonly help: string;
}

/**
 * Aliases are what other people's files actually say — a Tally export, a
 * distributor's price list, a sheet someone's nephew made. Bare `rate` maps to
 * the selling price, not the tax rate: in an Indian shop "what's the rate" is
 * never a question about GST.
 */
export const COLUMNS: readonly ColumnSpec[] = [
  { field: 'sku', header: 'SKU', required: true,
    aliases: ['itemcode', 'code', 'productcode', 'itemid', 'articlecode'],
    example: ['SOAP100', 'OIL200', 'STITCH'],
    help: 'Your code for the item. This is what matches an existing item, so keep it steady.' },
  { field: 'name', header: 'Item Name', required: true,
    aliases: ['name', 'productname', 'item', 'product', 'description', 'particulars'],
    example: ['Soap 100g', 'Hair Oil 200ml', 'Stitching — shirt'],
    help: 'What it is called on the bill.' },
  { field: 'category', header: 'Category', required: false,
    aliases: ['group', 'itemgroup', 'department'],
    example: ['Personal care', 'Personal care', 'Service'],
    help: 'Left blank, it goes to your first category.' },
  { field: 'unit', header: 'Unit', required: false,
    aliases: ['uom', 'units', 'unitofmeasure'],
    example: ['PCS', 'PCS', 'PCS'],
    help: 'PCS, KG, LTR, BOX… anything you like.' },
  { field: 'barcode', header: 'Barcode', required: false,
    aliases: ['ean', 'upc', 'barcodeno'],
    example: ['8901234567890', '', ''],
    help: 'Optional. Used by the scanner.' },
  { field: 'hsn', header: 'HSN', required: false,
    aliases: ['hsncode', 'hsnsac', 'sac', 'saccode'],
    example: ['3401', '3305', '9988'],
    help: 'Optional. Printed on a GST bill.' },
  { field: 'gst', header: 'GST %', required: false,
    aliases: ['gst', 'gstrate', 'tax', 'taxrate', 'taxpercent', 'gstpercentage'],
    example: ['18', '18', '5'],
    help: 'The percentage, not the amount. 18 means 18%.' },
  { field: 'cost', header: 'Cost Price', required: false,
    aliases: ['cost', 'costprice', 'purchaseprice', 'purchaserate', 'buyingprice', 'purchase'],
    example: ['30', '190', '0'],
    help: 'What you pay for it. Rupees.' },
  { field: 'retail', header: 'Retail Price', required: false,
    aliases: ['price', 'sellingprice', 'saleprice', 'sellingrate', 'mrp', 'rate'],
    example: ['45', '260', '0'],
    help: 'What the customer pays. Rupees.' },
  { field: 'wholesale', header: 'Wholesale Price', required: false,
    aliases: ['wholesale', 'bulkprice', 'wholesalerate', 'dealerprice'],
    example: ['', '240', ''],
    help: 'Optional. Charged once the quantity reaches the minimum below.' },
  { field: 'wholesaleMinQty', header: 'Wholesale Min Qty', required: false,
    aliases: ['minqty', 'wholesaleqty', 'bulkqty', 'minimumqty'],
    example: ['', '12', ''],
    help: 'Optional. How many before the wholesale price applies.' },
  { field: 'askAtBilling', header: 'Ask Price At Billing', required: false,
    aliases: ['priceonbill', 'askprice', 'variableprice', 'askatbill'],
    example: ['no', 'no', 'yes'],
    help: 'Yes for work where every job is a different number — repairs, stitching, delivery.' },
  { field: 'openingStock', header: 'Opening Stock', required: false,
    aliases: ['opening', 'stock', 'qty', 'quantity', 'stockqty', 'openingqty'],
    example: ['48', '20', '0'],
    help: 'Only used for a NEW item. On an item you already have, it is ignored — change stock where it leaves a record.' },
  { field: 'active', header: 'Active', required: false,
    aliases: ['enabled', 'status'],
    example: ['yes', 'yes', 'yes'],
    help: 'No hides it from billing without deleting it.' },
];

/** Every spelling that resolves to a field, including the printed header. */
const LOOKUP: ReadonlyMap<string, Field> = new Map(
  COLUMNS.flatMap((c) => [normaliseHeader(c.header), ...c.aliases].map((k) => [k, c.field] as const)),
);

/* --------------------------------------------------------------- reading -- */

const YES = new Set(['yes', 'y', 'true', '1', 'haan', 'ha', 'हाँ', 'हा']);
const NO = new Set(['', 'no', 'n', 'false', '0', 'nahi', 'नहीं']);

function readFlag(text: string, fallback: boolean): boolean | null {
  const v = text.trim().toLowerCase();
  if (v === '') return fallback;
  if (YES.has(v)) return true;
  if (NO.has(v)) return false;
  return null;
}

/** Rupees to paise, through the one parser the whole app rounds with. */
function readMoney(text: string): bigint | null {
  const v = text.trim();
  if (v === '') return 0n;
  try {
    return parse(v);
  } catch {
    return null;
  }
}

/** A percentage to basis points. 18 → 1800, 2.5 → 250. */
function readPercent(text: string): number | null {
  const v = text.trim().replace('%', '').trim();
  if (v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  const bp = Math.round(n * 100);
  return bp;
}

function readCount(text: string): number | null {
  const v = text.trim();
  if (v === '') return 0;
  const n = Number(v.replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

/* ------------------------------------------------------------------ plan -- */

export interface ImportProblem {
  /** Line in the file, counting the header as line 1 — what the owner sees. */
  readonly line: number;
  readonly sku: string;
  readonly message: string;
}

export interface ImportRow {
  readonly line: number;
  readonly action: 'create' | 'update';
  readonly item: StoredItem;
  /** Applied only when creating; see the Opening Stock column's help. */
  readonly openingQty: number;
  readonly before: StoredItem | null;
  /**
   * What this row said about each marketplace, for a shop in e-commerce mode.
   *
   * Present only for the channels the caller asked about, and only where the
   * file actually carried a figure: a blank cell means "use the shop's own",
   * which is the absence of a value, not a zero.
   */
  readonly channelPrices?: readonly {
    readonly channel: string;
    readonly costPaise: string | null;
    readonly retailPaise: string | null;
  }[];
}

export interface ImportPlan {
  readonly rows: readonly ImportRow[];
  readonly problems: readonly ImportProblem[];
  /** Headers in the file that mean nothing here. Reported, never fatal. */
  readonly unknownColumns: readonly string[];
  /** Rows that carried an opening stock for an item that already exists. */
  readonly openingIgnored: number;
  get creates(): number;
  get updates(): number;
}

export interface ImportOptions {
  readonly existing: readonly StoredItem[];
  readonly defaultCategory: string;
  /**
   * The marketplaces this shop sells on. Each one adds two optional columns,
   * "<Channel> Cost" and "<Channel> Price". Empty for a counter-only shop,
   * whose file then has no marketplace columns to misread.
   */
  readonly channels?: readonly string[];
  /** Injected so a test can be deterministic. */
  readonly newId?: (n: number) => string;
}

/** `Meesho Cost` / `meeshocost`, and the same for a price. */
const channelHeaders = (channel: string) => ({
  cost: [`${normaliseHeader(channel)}cost`, `${normaliseHeader(channel)}costprice`, `${normaliseHeader(channel)}buying`],
  price: [`${normaliseHeader(channel)}price`, `${normaliseHeader(channel)}selling`, `${normaliseHeader(channel)}sellingprice`, `${normaliseHeader(channel)}mrp`],
});

const defaultNewId = (): string =>
  // Not `i-${Date.now()}`: a bulk import creates hundreds of items inside one
  // millisecond, and identical ids would silently collapse them into one.
  `i-${crypto.randomUUID()}`;

/**
 * Work out what a grid would do to the catalogue. Reads nothing, writes nothing.
 */
export function planImport(
  grid: readonly (readonly string[])[],
  { existing, defaultCategory, channels = [], newId = defaultNewId }: ImportOptions,
): ImportPlan {
  const problems: ImportProblem[] = [];
  const rows: ImportRow[] = [];
  let openingIgnored = 0;

  const headerAt = grid.findIndex((r) => r.some((c) => c.trim() !== ''));
  if (headerAt === -1) {
    return plan([], [{ line: 1, sku: '', message: 'The file is empty.' }], [], 0);
  }

  // Map each column position to a field, and notice a file that names one
  // field twice — silently taking the last would drop a column the owner filled.
  const headers = (grid[headerAt] ?? []).map((h) => h.trim());
  const columnOf = new Map<Field, number>();
  const unknownColumns: string[] = [];

  /** Which column holds each marketplace's cost and price, when there is one. */
  const channelAt = new Map<string, { cost?: number; price?: number }>();
  const channelLookup = new Map<string, { channel: string; part: 'cost' | 'price' }>();
  for (const channel of channels) {
    const { cost, price } = channelHeaders(channel);
    for (const key of cost) channelLookup.set(key, { channel, part: 'cost' });
    for (const key of price) channelLookup.set(key, { channel, part: 'price' });
  }

  headers.forEach((h, at) => {
    if (h === '') return;
    const marketplace = channelLookup.get(normaliseHeader(h));
    if (marketplace !== undefined) {
      channelAt.set(marketplace.channel, { ...channelAt.get(marketplace.channel), [marketplace.part]: at });
      return;
    }
    const field = LOOKUP.get(normaliseHeader(h));
    if (field === undefined) { unknownColumns.push(h); return; }
    if (columnOf.has(field)) {
      problems.push({ line: headerAt + 1, sku: '', message: `Two columns both mean “${h}”. Remove one.` });
      return;
    }
    columnOf.set(field, at);
  });

  for (const spec of COLUMNS) {
    if (spec.required && !columnOf.has(spec.field)) {
      problems.push({
        line: headerAt + 1, sku: '',
        message: `There is no “${spec.header}” column. ${spec.help}`,
      });
    }
  }
  if (problems.length > 0) return plan([], problems, unknownColumns, 0);

  const bySku = new Map(existing.map((i) => [i.sku.trim().toLowerCase(), i]));
  const seen = new Map<string, number>();
  let created = 0;

  for (let r = headerAt + 1; r < grid.length; r += 1) {
    const cells = grid[r] ?? [];
    if (!cells.some((c) => c.trim() !== '')) continue;
    const line = r + 1;

    const cell = (f: Field): string => {
      const at = columnOf.get(f);
      return at === undefined ? '' : (cells[at] ?? '').trim();
    };
    const sku = cell('sku');
    const fail = (message: string) => problems.push({ line, sku, message });

    if (sku === '') { fail('No SKU. Every row needs one — it is how the item is matched.'); continue; }

    const key = sku.toLowerCase();
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      fail(`SKU “${sku}” is also on line ${earlier}. Each SKU may appear once.`);
      continue;
    }
    seen.set(key, line);

    const name = cell('name');
    if (name === '') { fail('No item name.'); continue; }

    const askAtBilling = readFlag(cell('askAtBilling'), false);
    if (askAtBilling === null) { fail(`“${cell('askAtBilling')}” is not a yes or a no in Ask Price At Billing.`); continue; }

    const active = readFlag(cell('active'), true);
    if (active === null) { fail(`“${cell('active')}” is not a yes or a no in Active.`); continue; }

    const cost = readMoney(cell('cost'));
    if (cost === null) { fail(`Cost Price “${cell('cost')}” is not an amount.`); continue; }
    if (cost < 0n) { fail('Cost Price cannot be negative.'); continue; }

    const retail = readMoney(cell('retail'));
    if (retail === null) { fail(`Retail Price “${cell('retail')}” is not an amount.`); continue; }
    if (retail < 0n) { fail('Retail Price cannot be negative.'); continue; }
    if (retail === 0n && !askAtBilling) {
      fail('Retail Price is missing. Put a price, or set Ask Price At Billing to yes.');
      continue;
    }

    const wholesaleText = cell('wholesale');
    const wholesale = wholesaleText === '' ? null : readMoney(wholesaleText);
    if (wholesale === null && wholesaleText !== '') { fail(`Wholesale Price “${wholesaleText}” is not an amount.`); continue; }

    const minQtyText = cell('wholesaleMinQty');
    const minQty = minQtyText === '' ? null : readCount(minQtyText);
    if (minQty === null && minQtyText !== '') { fail(`Wholesale Min Qty “${minQtyText}” is not a number.`); continue; }
    if (wholesale !== null && (minQty === null || minQty <= 0)) {
      fail('A wholesale price needs a Wholesale Min Qty of at least 1.');
      continue;
    }

    const gstText = cell('gst');
    const gstBp = gstText === '' ? null : readPercent(gstText);
    if (gstBp === null && gstText !== '') {
      fail(`GST “${gstText}” is not a percentage between 0 and 100. Write 18, not 0.18.`);
      continue;
    }

    const openingText = cell('openingStock');
    const opening = readCount(openingText);
    if (opening === null) { fail(`Opening Stock “${openingText}” is not a number.`); continue; }

    const before = bySku.get(key) ?? null;
    const category = cell('category') || before?.category || defaultCategory;
    const unit = (cell('unit') || before?.unit || 'PCS').toUpperCase();

    // On an update, a column the file leaves out keeps its current value. A
    // distributor's price list has three columns; it must not blank the rest.
    const item: StoredItem = {
      id: before?.id ?? newId(created),
      sku,
      name,
      category,
      unit,
      barcode: columnOf.has('barcode') ? cell('barcode') : before?.barcode ?? '',
      hsn: columnOf.has('hsn') ? cell('hsn') : before?.hsn ?? '',
      rateBp: gstBp ?? before?.rateBp ?? 0,
      costPaise: columnOf.has('cost') ? cost.toString() : before?.costPaise ?? '0',
      retailPaise: columnOf.has('retail') ? retail.toString() : before?.retailPaise ?? '0',
      wholesalePaise: columnOf.has('wholesale')
        ? (wholesale === null ? null : wholesale.toString())
        : before?.wholesalePaise ?? null,
      wholesaleMinQty: columnOf.has('wholesale') ? minQty : before?.wholesaleMinQty ?? null,
      askAtBilling: columnOf.has('askAtBilling') ? askAtBilling : before?.askAtBilling ?? false,
      active: columnOf.has('active') ? active : before?.active ?? true,
      imageKey: before?.imageKey ?? null,
    };

    if (before !== null && opening > 0) openingIgnored += 1;
    if (before === null) created += 1;

    /*
     * The marketplace columns, where the file carried any.
     *
     * A blank cell is left alone rather than written as zero: "no separate
     * figure for Meesho" and "costs nothing on Meesho" are different claims,
     * and only one of them is ever true.
     */
    const channelPrices = [...channelAt.entries()]
      .map(([channel, at]) => {
        const read = (column: number | undefined): string | null => {
          if (column === undefined) return null;
          const text = (cells[column] ?? '').trim();
          if (text === '') return null;
          try {
            return parse(text).toString();
          } catch {
            fail(`“${text}” is not an amount, in ${channel}.`);
            return null;
          }
        };
        return { channel, costPaise: read(at.cost), retailPaise: read(at.price) };
      })
      .filter((c) => c.costPaise !== null || c.retailPaise !== null);

    rows.push({
      line,
      action: before === null ? 'create' : 'update',
      item,
      openingQty: before === null ? opening : 0,
      before,
      ...(channelPrices.length === 0 ? {} : { channelPrices }),
    });
  }

  return plan(rows, problems, unknownColumns, openingIgnored);
}

function plan(
  rows: readonly ImportRow[], problems: readonly ImportProblem[],
  unknownColumns: readonly string[], openingIgnored: number,
): ImportPlan {
  return {
    rows, problems, unknownColumns, openingIgnored,
    get creates() { return rows.filter((r) => r.action === 'create').length; },
    get updates() { return rows.filter((r) => r.action === 'update').length; },
  };
}

/* ---------------------------------------------------------------- sample -- */

/**
 * The file to hand someone who has never seen this before: the exact headers,
 * three rows that between them show a plain good, a wholesale price and a
 * service priced at the counter, and a last line explaining each column.
 */
/**
 * What a marketplace column shows in the sample.
 *
 * Worked out from the row's own cost and price rather than written down
 * separately, so the example never contradicts the Cost Price beside it, and
 * each platform differs from the next — which is the whole reason the columns
 * exist. A row with no price of its own (a service, billed at the counter)
 * leaves them blank.
 */
const channelExample = (base: string, uplift: number, at: number): string => {
  const n = Number(base);
  if (!Number.isFinite(n) || n <= 0) return '';
  return (n * (1 + uplift) + n * 0.04 * at).toFixed(2);
};

/**
 * The sample a shop starts from, as a grid.
 *
 * `channels` adds a cost and a price column per marketplace, so an
 * e-commerce shop's sample is the file it actually needs to fill in rather
 * than one it has to guess how to extend.
 */
export function sampleRows(channels: readonly string[] = []): string[][] {
  const cost = COLUMNS.find((c) => c.field === 'cost')!.example;
  const retail = COLUMNS.find((c) => c.field === 'retail')!.example;
  const header = [
    ...COLUMNS.map((c) => c.header),
    ...channels.flatMap((c) => [`${c} Cost`, `${c} Price`]),
  ];
  const rows = [0, 1, 2].map((n) => [
    ...COLUMNS.map((c) => c.example[n] ?? ''),
    ...channels.flatMap((_, at) => [
      channelExample(cost[n] ?? '', 0.2, at),
      channelExample(retail[n] ?? '', 0.15, at),
    ]),
  ]);
  return [header, ...rows];
}

/** The same file, as CSV, for a device that cannot write a workbook. */
export function sampleCsv(channels: readonly string[] = []): string {
  return toCsv(sampleRows(channels));
}

/* ---------------------------------------------------------------- export -- */

/** One item as the sheet sees it, with what only the shop can supply. */
export interface ItemExport {
  readonly item: StoredItem;
  /** What is on the shelf now. Goes in the Opening Stock column. */
  readonly stock: number;
  /** Per marketplace, in the same order as `channels`. Blank where unset. */
  readonly channelPrices?: readonly { readonly cost: string | null; readonly retail: string | null }[];
}

/** Paise to the rupees-and-paise a person types back in. Blank stays blank. */
const rupees = (p: string | null): string => (p === null ? '' : (Number(p) / 100).toFixed(2));

/**
 * The shop's own catalogue, in the file the shop uploads.
 *
 * The same headers and the same spellings as the sample, so what comes out
 * goes back in: change a column of prices in Excel, load it back, and every
 * row matches on SKU. `itemsToRows` is why the sample and the export can never
 * disagree — they are one row of headers, built from one list of columns.
 *
 * Opening Stock carries the stock on hand. On a SKU the shop already has the
 * importer ignores it (stock moves where it leaves a record), so a round trip
 * cannot quietly restate the shelf; on a new SKU — a second store loading this
 * file — it is exactly the opening figure that store wants.
 */
export function itemsToRows(rows: readonly ItemExport[], channels: readonly string[] = []): string[][] {
  const header = [
    ...COLUMNS.map((c) => c.header),
    ...channels.flatMap((c) => [`${c} Cost`, `${c} Price`]),
  ];
  const body = rows.map(({ item, stock, channelPrices }) => [
    item.sku,
    item.name,
    item.category,
    item.unit,
    item.barcode,
    item.hsn,
    String(item.rateBp / 100),
    rupees(item.costPaise),
    rupees(item.retailPaise),
    rupees(item.wholesalePaise),
    item.wholesaleMinQty === null ? '' : String(item.wholesaleMinQty),
    item.askAtBilling ? 'yes' : 'no',
    String(stock),
    item.active ? 'yes' : 'no',
    ...channels.flatMap((_, at) => {
      const set = channelPrices?.[at];
      return [rupees(set?.cost ?? null), rupees(set?.retail ?? null)];
    }),
  ]);
  return [header, ...body];
}

/** The same file, as CSV, for a device that cannot write a workbook. */
export function itemsCsv(rows: readonly ItemExport[], channels: readonly string[] = []): string {
  return toCsv(itemsToRows(rows, channels));
}

/** A one-line-per-column explanation, downloaded beside the sample. */
export function sampleHelpRows(channels: readonly string[] = []): string[][] {
  return [
    ['Column', 'Needed?', 'What goes in it'],
    ...COLUMNS.map((c) => [c.header, c.required ? 'Yes' : 'Optional', c.help]),
    ...channels.flatMap((c) => [
      [`${c} Cost`, 'Optional', `What the item costs you on ${c}. Blank uses the Cost column.`],
      [`${c} Price`, 'Optional', `What it sells for on ${c}. Blank uses the Retail column.`],
    ]),
  ];
}

export function sampleHelp(channels: readonly string[] = []): string {
  return toCsv(sampleHelpRows(channels));
}
