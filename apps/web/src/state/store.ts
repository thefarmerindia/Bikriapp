import type { MoneyAccount, MoneyEntry, MoneyPlan } from './money';
import type { SkuAlias } from './salesImport';
import {
  allocateBillDiscount, basisPoints, billDiscountTotal, computeInvoice, computeLine, finYearOf,
  formatInvoiceNumber, milliunits, nextDeviceLetter, paise, resolvePrice, sum, times, validateSeries,
  type BasisPoints, type BillDiscount, type InvoiceTotals, type Milliunits, type Paise,
  type PriceMode, type PriceTier,
} from '@myshop/domain';
import { SEED_ITEMS } from '../data/catalogue';
import {
  applyKhata, applyMoves, balanceDrift, emptyBalances, forgetItem, replayBalances, stockKey,
  type Balances,
} from './balances';

/** The shape `loadState` and the cloud both have to arrive at. */
export const STATE_VERSION = 10;

/**
 * Local persistence.
 *
 * STUB (docs/STUBS.md): this is localStorage, not the SQLite/OPFS replica the
 * architecture calls for. It proves the shape — write locally first, survive a
 * reload, never block on a network — but it will not hold a real catalogue and
 * has no sync engine behind it.
 */
/**
 * The cloud is the source of truth: the shop lives at `orgs/<orgId>/state.json`
 * in the owner's own folder, and every change is written there.
 *
 * What is kept in the browser is a WRITE-THROUGH CACHE, not the record. It exists
 * for one reason: ADR-004 promises a shop can keep billing with no internet, and
 * a counter that stops selling when the line drops is not a POS. On load the cloud
 * wins; while offline the cache carries the shop and is flushed on reconnect.
 *
 * Keyed per organisation — one global key meant owner B saw owner A's takings
 * after signing in on the same browser.
 */
const LEGACY_KEY = 'myshop.v3';
const keyFor = (orgId: string): string => `myshop.cache.${orgId}`;

/* --------------------------------------------------------- sync metadata -- */

/**
 * What this DEVICE last knew about the cloud copy, stored beside the cache.
 *
 * Without this, "reload while offline, then reconnect" destroyed the work done
 * offline: the cache was the only copy of that day's bills, the cloud had an
 * older document, and the reconnect path adopted the cloud over the cache. A
 * device has to be able to say "the cloud I am looking at is the same revision I
 * last synced, but this cache has edits on top" — that claim is `rev` + `dirty`.
 */
export interface SyncMeta {
  /** The cloud revision this cache was last saved against. null = never synced. */
  readonly rev: string | null;
  /** True from the first unsynced local change until a save is confirmed. */
  readonly dirty: boolean;
  readonly updatedAt: string;
}

const META_PREFIX = 'myshop.meta.';

function metaKeyFor(orgId: string): string {
  return `${META_PREFIX}${orgId}`;
}

export function loadSyncMeta(orgId: string): SyncMeta {
  try {
    const raw = localStorage.getItem(metaKeyFor(orgId));
    if (raw === null) return { rev: null, dirty: false, updatedAt: '' };
    const parsed = JSON.parse(raw) as SyncMeta;
    return {
      rev: typeof parsed.rev === 'string' ? parsed.rev : null,
      dirty: parsed.dirty === true,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    // A corrupt meta block must not look like "clean": defaulting dirty to true
    // refuses to overwrite the cloud until the device has re-read it.
    return { rev: null, dirty: true, updatedAt: '' };
  }
}

export function saveSyncMeta(orgId: string, meta: SyncMeta): void {
  try {
    localStorage.setItem(metaKeyFor(orgId), JSON.stringify(meta));
  } catch {
    /* private mode: the session simply will not survive a reload */
  }
}

/** The revision of an organisation that has never saved. Matches the server. */
export const EMPTY_REV = 'empty';

/**
 * What a device does with its cache when it meets the cloud again.
 *
 * - adopt-cloud: the cache holds nothing the cloud does not — the cloud wins.
 * - keep-local: the cache has edits piled on a cloud that has NOT moved; the
 *   device keeps its work and uploads it (this is the fix for the reload-offline
 *   Data Loss gap: reconnect used to adopt the cloud over those bills).
 * - conflict: both sides moved. Neither is destroyed; the device shows the
 *   existing conflict flow and keeps billing from the cache.
 *
 * There is no "push" decision here because "push" is the CONSEQUENCE of
 * keep-local, and it happens only after the caller has re-read the cloud and
 * holds its revision, so the push is conditional on that revision.
 */
export type Reconcile = 'adopt-cloud' | 'keep-local' | 'conflict';

export function reconcileCache(meta: SyncMeta, cloudRev: string): Reconcile {
  // A shop that has never saved has nothing to collide with: the cache is all
  // that exists, so it wins and gets uploaded.
  if (cloudRev === EMPTY_REV) return 'keep-local';
  // Clean cache: nothing local to protect, so the cloud is simply adopted.
  if (!meta.dirty) return 'adopt-cloud';
  // Dirty cache and the cloud still holds exactly the revision this cache was
  // built on: the cache is the cloud plus local edits. Keep it, push it.
  if (meta.rev === cloudRev) return 'keep-local';
  // Dirty cache and the cloud moved underneath it: a real cross-device collision.
  return 'conflict';
}

/* ------------------------------------------------------------------ items -- */

/**
 * Money is serialised as a decimal string, not a JSON number: JSON has no
 * integer type and a paise value must survive a round trip exactly.
 */
export interface StoredItem {
  readonly id: string;
  readonly sku: string;
  /** How it is sold: PCS, KG, LTR… Chosen from the shop's own list. */
  readonly unit: string;
  readonly barcode: string;
  readonly name: string;
  readonly hsn: string;
  readonly category: string;
  readonly rateBp: number;
  readonly costPaise: string;
  readonly retailPaise: string;
  readonly wholesalePaise: string | null;
  readonly wholesaleMinQty: number | null;
  /**
   * Price and cost are entered on the bill, not stored here.
   *
   * For work rather than goods — a repair, a stitching job, a delivery — where
   * every job is a different number. The stored retail/cost are ignored for
   * these; what the biller types becomes the line.
   */
  readonly askAtBilling: boolean;
  readonly active: boolean;
  /**
   * The stock pools whose stores list this item. A store that keeps its own
   * stock keeps its own product list; stores sharing a pool share one list.
   * Absent on items made before 2026-09-14 — see `listingOf` for how those are read.
   */
  readonly locationIds?: readonly string[];
  /** B2 object key for the product image (see lib/b2.ts). Null when unset. */
  readonly imageKey: string | null;
  /** When this record was last changed. Newer wins when two devices changed it. */
  readonly updatedAt?: string;
}

/** The shape the domain engine wants: branded, typed, ready to price. */
export interface PricedItem {
  readonly id: string;
  readonly sku: string;
  readonly unit: string;
  readonly barcode: string;
  readonly name: string;
  readonly hsn: string;
  readonly category: string;
  readonly rate: BasisPoints;
  readonly cost: Paise;
  readonly retail: Paise;
  readonly wholesale: Paise | null;
  readonly wholesaleMinQty: Milliunits | null;
  /** See StoredItem.askAtBilling. */
  readonly askAtBilling: boolean;
  readonly imageKey: string | null;
}

export function toPriced(i: StoredItem): PricedItem {
  return {
    id: i.id, sku: i.sku, unit: i.unit, barcode: i.barcode, name: i.name, hsn: i.hsn,
    category: i.category,
    askAtBilling: i.askAtBilling === true,
    rate: basisPoints(i.rateBp),
    cost: paise(BigInt(i.costPaise)),
    retail: paise(BigInt(i.retailPaise)),
    wholesale: i.wholesalePaise === null ? null : paise(BigInt(i.wholesalePaise)),
    wholesaleMinQty: i.wholesaleMinQty === null ? null : milliunits(i.wholesaleMinQty),
    imageKey: i.imageKey,
  };
}

/* --------------------------------------------------- marketplace pricing -- */

/** This item's figures on one marketplace, or null when it has none of its own. */
export function channelPriceOf(state: AppState, channel: string, itemId: string): ChannelPrice | null {
  return (state.channelPrices ?? []).find((c) => c.channel === channel && c.itemId === itemId) ?? null;
}

/**
 * What this item costs on one marketplace.
 *
 * Falls back to the shop's own cost, which is the right answer for an item
 * that costs the same everywhere — and means an incomplete price list never
 * produces a zero-cost sale and an imaginary profit.
 */
export function costOnChannel(state: AppState, item: StoredItem, channel: string | null): Paise {
  const own = paise(BigInt(item.costPaise));
  if (channel === null) return own;
  const set = channelPriceOf(state, channel, item.id);
  return set?.costPaise == null ? own : paise(BigInt(set.costPaise));
}

/** The same, for what it sells at. */
export function priceOnChannel(state: AppState, item: StoredItem, channel: string | null): Paise {
  const own = paise(BigInt(item.retailPaise));
  if (channel === null) return own;
  const set = channelPriceOf(state, channel, item.id);
  return set?.retailPaise == null ? own : paise(BigInt(set.retailPaise));
}

/**
 * Write one item's figures for one marketplace.
 *
 * Both fields empty removes the row rather than storing two nulls: "no
 * separate figure" is the absence of a row, and a list full of empty rows is
 * a list nobody can read.
 */
export function setChannelPrice(
  state: AppState,
  input: { channel: string; itemId: string; costPaise: string | null; retailPaise: string | null },
): AppState {
  const others = (state.channelPrices ?? [])
    .filter((c) => !(c.channel === input.channel && c.itemId === input.itemId));
  const empty = input.costPaise === null && input.retailPaise === null;
  return {
    ...state,
    channelPrices: empty ? others : [...others, { ...input, updatedAt: stamp() }],
  };
}

/* ----------------------------------------------------- product mapping -- */

/**
 * What one item is made of.
 *
 * A shop that sells a gift set assembled from two products it also sells
 * separately has one product with no stock of its own and two that do. The
 * recipe is how the till knows the set can still be sold.
 *
 * It is a STOCK fact and nothing else. It never sets a price: what a set sells
 * for is the shop's decision, not the sum of its parts.
 */
export interface Recipe {
  readonly itemId: string;
  readonly parts: readonly RecipePart[];
  readonly updatedAt?: string;
}

export interface RecipePart {
  readonly itemId: string;
  /** How many of this part one of the made-up item takes. Always one or more. */
  readonly qty: number;
}

/** Is the shop using product mapping at all? Off on every older document. */
export const mappingOn = (state: AppState): boolean => state.settings.productMapping === true;

/**
 * This item's recipe, or null.
 *
 * Answers null while product mapping is off, so nothing that reads it has to
 * remember the switch — a recipe written, then switched off, stops applying
 * without being deleted.
 */
export function recipeOf(state: AppState, itemId: string): Recipe | null {
  if (!mappingOn(state)) return null;
  const found = (state.recipes ?? []).find((r) => r.itemId === itemId);
  return found === undefined || found.parts.length === 0 ? null : found;
}

/**
 * Write what an item is made of. No parts removes the row.
 *
 * A part of zero or less is dropped rather than stored: "none of this" is not
 * an ingredient, and a zero would make `setsFromParts` divide by nothing.
 * An item is never a part of itself — that is a recipe that can never be made.
 */
export function setRecipe(state: AppState, itemId: string, parts: readonly RecipePart[]): AppState {
  const clean = parts
    .filter((p) => p.itemId !== itemId && p.qty > 0)
    .map((p) => ({ itemId: p.itemId, qty: Math.floor(p.qty) }));
  const others = (state.recipes ?? []).filter((r) => r.itemId !== itemId);
  return {
    ...state,
    recipes: clean.length === 0 ? others : [...others, { itemId, parts: clean, updatedAt: stamp() }],
  };
}

/**
 * How many whole sets this location's parts could make.
 *
 * The part that runs out first decides it — three lids and one jar make one
 * gift set, not two. One level deep: a part that is itself made of others is
 * counted by its own stock, never expanded. That is a deliberate floor rather
 * than a wrong answer, and it keeps this a walk over a handful of rows.
 */
export function setsFromParts(state: AppState, locationId: string, itemId: string): number {
  const recipe = recipeOf(state, itemId);
  if (recipe === null) return 0;
  let sets = Infinity;
  for (const part of recipe.parts) {
    const have = stockOf(state, locationId, part.itemId);
    sets = Math.min(sets, Math.floor(have / part.qty));
    if (sets <= 0) return 0;
  }
  return sets === Infinity ? 0 : sets;
}

/**
 * What can be sold here: what is on the shelf, plus what its parts could make.
 *
 * Kept apart from `stockOf`, which stays the honest count of this item and is
 * what the inventory screen and every report read. Only the till adds the two.
 */
export function sellableOf(state: AppState, locationId: string, itemId: string): {
  readonly own: number; readonly fromParts: number; readonly total: number;
} {
  const own = stockOf(state, locationId, itemId);
  const fromParts = setsFromParts(state, locationId, itemId);
  return { own, fromParts, total: own + fromParts };
}

/** What the parts of one of these cost, added up. Zero without a recipe. */
export function partsCostOf(state: AppState, itemId: string): bigint {
  const recipe = recipeOf(state, itemId);
  if (recipe === null) return 0n;
  const byId = new Map(state.items.map((i) => [i.id, i]));
  return recipe.parts.reduce(
    (n, p) => n + BigInt(byId.get(p.itemId)?.costPaise ?? '0') * BigInt(p.qty), 0n,
  );
}

/**
 * Build sets now, out of the parts, so they are on the shelf as their own stock.
 *
 * The alternative — letting the till make one up at the moment of sale — is
 * already there. This is for the shop that spends Sunday assembling forty gift
 * boxes: afterwards the boxes ARE the stock, and the parts are gone, which is
 * what the stockroom actually looks like.
 *
 * Refused rather than allowed to go negative, unlike a sale. Nobody is standing
 * at the counter, and a shop cannot assemble what it does not have.
 */
export function assemble(
  state: AppState, locationId: string, itemId: string, qty: number,
): AppState {
  const recipe = recipeOf(state, itemId);
  if (recipe === null) throw new Error('This item is not made of anything yet.');
  if (!Number.isInteger(qty) || qty <= 0) throw new Error('Say how many to build.');

  const can = setsFromParts(state, locationId, itemId);
  if (can < qty) {
    const item = state.items.find((i) => i.id === itemId);
    throw new Error(
      can === 0
        ? `There are not enough parts to build one ${item?.name ?? 'of these'}.`
        : `The parts here can build ${can}, not ${qty}.`,
    );
  }

  const at = stamp();
  const assemblyId = uid('asm');
  const item = state.items.find((i) => i.id === itemId);
  const moves: StockMove[] = [
    ...recipe.parts.map((p): StockMove => ({
      itemId: p.itemId, delta: -(p.qty * qty), locationId,
      reason: 'ASSEMBLY' as const, at, ref: null, assemblyId,
      note: `into ${item?.sku ?? 'a set'}`,
    })),
    {
      itemId, delta: qty, locationId,
      reason: 'ASSEMBLY' as const, at, ref: null, assemblyId,
      note: 'built from parts',
    },
  ];
  return appendMoves(state, moves);
}

/* ------------------------------------------------------------------ staff -- */

export type Role = 'OWNER' | 'MANAGER' | 'CASHIER' | 'ACCOUNTANT' | 'STOCK_CLERK';

export type Permission =
  | 'invoice.create' | 'invoice.edit' | 'price.override' | 'price.wholesale'
  | 'item.manage' | 'cost.view' | 'stock.adjust'
  | 'khata.view' | 'khata.write'
  | 'report.sales.view' | 'report.pnl.view'
  | 'money.view' | 'money.manage'
  | 'user.manage' | 'settings.manage';

/**
 * Role presets, straight from docs/PERMISSIONS.md.
 *
 * The two that matter commercially are `cost.view` and `report.pnl.view`: a
 * cashier seeing purchase price is a well-known reason shop owners abandon
 * billing software, so neither is granted below MANAGER.
 */
export const ROLE_PRESETS: Record<Role, readonly Permission[]> = {
  OWNER: [
    'invoice.create', 'invoice.edit', 'price.override', 'price.wholesale', 'item.manage', 'cost.view',
    'stock.adjust', 'khata.view', 'khata.write', 'report.sales.view', 'report.pnl.view',
    'user.manage', 'settings.manage', 'money.view', 'money.manage',
  ],
  MANAGER: [
    'invoice.create', 'invoice.edit', 'price.override', 'price.wholesale', 'item.manage', 'cost.view',
    'stock.adjust', 'khata.view', 'khata.write', 'report.sales.view', 'report.pnl.view',
    'user.manage', 'settings.manage',
  ],
  CASHIER: ['invoice.create', 'khata.view', 'khata.write'],
  ACCOUNTANT: [
    'cost.view', 'khata.view', 'khata.write', 'report.sales.view', 'report.pnl.view',
  ],
  STOCK_CLERK: ['item.manage', 'stock.adjust'],
};

export interface StaffMember {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: Role;
  /** Grants beyond the role preset. */
  readonly extra: readonly Permission[];
  /**
   * Which stores this person may open. `null` means every store, including ones
   * created later — the owner's default. A cashier is normally pinned to one.
   */
  readonly storeIds: readonly string[] | null;
  readonly active: boolean;
}

/** Stores this person may open, in display order. */
export function storesFor(state: AppState, staff: StaffMember): readonly Store[] {
  const active = state.stores.filter((st) => st.active);
  return staff.storeIds === null
    ? active
    : active.filter((st) => staff.storeIds?.includes(st.id));
}



/* --------------------------------------------------------------- settings -- */

/**
 * Lists the shop controls.
 *
 * These are *labels the shop chooses*. Deliberately NOT here: GST slabs (set by
 * law — see RESEARCH/002), payment methods (each carries behaviour — CREDIT posts
 * to the khata), and roles (permissions hang off them). Making those editable
 * would let a shop configure itself into an invalid invoice or a broken ledger.
 */
export interface ShopLists {
  readonly categories: readonly string[];
  readonly units: readonly string[];
  readonly expenseCategories: readonly string[];
  /**
   * The marketplaces this shop sells on, for stores in e-commerce mode.
   *
   * A list rather than a fixed set: a shop that starts selling on Ajio next
   * month adds it here, and every item gains a column for it. Absent on
   * documents written before 2026-09-23 — see `channelsOf`.
   */
  readonly channels?: readonly string[];
}

export const DEFAULT_LISTS: ShopLists = {
  categories: ['Grocery', 'Dairy', 'Personal care', 'Household', 'Snacks'],
  units: ['PCS', 'KG', 'GRAM', 'LTR', 'ML', 'BOX', 'PACKET', 'DOZEN'],
  expenseCategories: ['Rent', 'Salaries', 'Electricity', 'Transport', 'Supplies', 'Other'],
  channels: ['Meesho', 'Amazon', 'Flipkart'],
};

/** The marketplaces this shop sells on. Older documents carry none. */
export const channelsOf = (state: AppState): readonly string[] => state.settings.lists.channels ?? [];

export interface ShopSettings {
  readonly shopName: string;
  readonly line2: string;
  readonly address: string;
  readonly gstin: string;
  readonly stateCode: string;
  readonly prefix: string;
  readonly deviceCode: string;
  /** How a new billing session starts: price shown includes/excludes GST (see
   *  ADR-011), or the shop is not GST-registered and charges no tax at all. */
  readonly defaultPriceMode: PriceMode;
  readonly lists: ShopLists;
  /** B2 object key for the shop logo (see lib/b2.ts). Null when unset. */
  readonly logoKey: string | null;
  /**
   * Whether the line table prints an HSN column.
   *
   * Off by default: the shop asked for the bill without it, and most of what a
   * counter hands over is a B2C slip nobody reads the code on. It is a switch
   * rather than a deletion because Rule 46 requires HSN on a tax invoice for
   * most registered shops — see A-016 in docs/ASSUMPTIONS.md — so a shop told
   * otherwise by its accountant can turn it back on without waiting for a
   * release. The code itself is still on every item and still drives the rate.
   */
  readonly showHsn?: boolean;
  /**
   * A staff member's signature, by user id: the image printed over the
   * signatory line on the bills they raise. B2 object keys, like the logo.
   *
   * In the shop document rather than on the staff account on purpose. It is
   * something this shop's bills carry, not a fact about the person, and a
   * signature added at one shop has no business appearing on another shop's
   * invoices — the same account can work at both.
   */
  readonly signatures?: Readonly<Record<string, string>>;
  /**
   * One item may be made of others, and selling it may draw on them.
   *
   * Off unless the shop asks for it: most shops sell what they stock, and a
   * "made of" box on every item is a question they should never be asked.
   */
  readonly productMapping?: boolean;
  /** When this record was last changed. Newer wins when two devices changed it. */
  readonly updatedAt?: string;
}

/* ------------------------------------------------------------ transactions -- */

/**
 * MARKETPLACE is money a marketplace collected for the shop — Meesho, Amazon,
 * Flipkart. It is not offered at the counter: only an import writes it.
 */
export type PaymentMethod = 'CASH' | 'UPI' | 'CARD' | 'CREDIT' | 'MARKETPLACE';

export interface Tender { readonly method: PaymentMethod; readonly amountPaise: string }

export interface SavedLine {
  readonly itemId: string; readonly name: string; readonly sku: string;
  readonly qty: number; readonly rateBp: number; readonly tier: PriceTier;
  readonly unitPricePaise: string;
  /** That line's share of the bill discount, exact. Line sums = invoice discount. */
  readonly discountPaise: string; readonly taxablePaise: string;
  readonly taxPaise: string; readonly grossPaise: string; readonly costPaise: string;
  /**
   * HSN as it stood at the moment of sale. Stored on the line, not looked up
   * from the item at print time, for the same reason every other figure here
   * is: a reprint years later must show what was billed, not what the item
   * says today. Absent on bills made before 2026-09-11.
   */
  readonly hsn?: string;
  /**
   * What this line actually took out of stock, when that is not simply `qty`
   * of `itemId` — a made-up item sold partly or wholly out of its parts.
   *
   * Written on the bill rather than worked out later from the recipe, because
   * a recipe can change and a cancellation must give back exactly what the
   * sale took. Absent on every ordinary line, and on bills made before
   * product mapping existed.
   */
  readonly taken?: readonly TakenFrom[];
}

/** One item, and how many of it a line drew. */
export interface TakenFrom {
  readonly itemId: string;
  readonly qty: number;
}

export interface SavedInvoice {
  readonly id: string; readonly invoiceNo: string; readonly seq: number;
  /** Money is per store; stock is per location. Reports must not mix them. */
  readonly storeId: string;
  readonly eventTime: string; readonly mode: PriceMode;
  readonly partyId: string | null; readonly staffId: string;
  /** Denormalised on purpose: a bill must still name its biller years later. */
  readonly staffName?: string;
  readonly lines: readonly SavedLine[];
  readonly subtotalPaise: string; readonly discountPaise: string; readonly taxablePaise: string;
  readonly taxPaise: string; readonly roundOffPaise: string; readonly totalPaise: string;
  readonly tenders: readonly Tender[]; readonly onCredit: boolean;
  /**
   * Set when this bill was issued to replace an earlier one. Written once, at
   * creation — an issued bill is never updated, only cancelled and replaced.
   */
  readonly replaces?: { readonly id: string; readonly invoiceNo: string };
  /** Set when the bill came from a marketplace file instead of the counter. */
  readonly source?: InvoiceSource;
}

/**
 * Where a bill came from, when it was not rung up at the till.
 *
 * `orderIds` is what stops the same day being imported twice: the file itself
 * is never kept, so the order numbers on the bill are the shop's only record
 * of what has already been taken in.
 */
export interface InvoiceSource {
  readonly kind: 'MARKETPLACE';
  readonly marketplace: string;
  readonly formatId: string;
  readonly orderIds: readonly string[];
  readonly importedAt: string;
}

/**
 * A bill cancelled and replaced by a corrected one.
 *
 * Its own append-only record, deliberately NOT a status field on the invoice:
 * an issued invoice is never updated (CLAUDE.md, and GST — a tax invoice is
 * cancelled and reissued, not edited). "Cancelled" is derived from the
 * existence of this record, so the original bill stays byte-for-byte what was
 * handed to the customer, and two devices' histories merge by id.
 */
/**
 * A bill taken out of the books, and why.
 *
 * Two kinds, one record. An EDIT cancels a bill and names the one that
 * replaced it, so the trail runs forward. A WITHDRAWAL cancels it and names
 * nothing, because nothing replaced it — the sale came off the books and no
 * other sale took its place.
 *
 * The replacement fields are therefore absent on a withdrawal rather than
 * blank: "replaced by ''" would print on a bill and read as a lost number.
 */
export interface Cancellation {
  readonly id: string;
  readonly invoiceId: string;
  readonly invoiceNo: string;
  /** Absent when the bill was withdrawn rather than corrected. */
  readonly replacedById?: string;
  readonly replacedByNo?: string;
  readonly reason: string;
  readonly at: string;
  readonly staffId: string;
  readonly staffName: string;
}

/** Whether this bill was withdrawn outright rather than corrected. */
export function isWithdrawal(c: Cancellation): boolean {
  return c.replacedById === undefined;
}

export interface Party {
  readonly id: string; readonly name: string; readonly phone: string;
  readonly isWholesale: boolean;
  /** Where to deliver, and where a reminder is sent. Optional — DPDP data
   *  minimisation: do not collect an address for a small cash sale. */
  readonly address: string;
  /** Free note the shop keeps: "pays on Fridays", "brother of Ramesh". */
  readonly note: string;
  /**
   * The store this customer belongs to. Each store keeps its own customers and
   * udhar. Absent on customers made before 2026-09-14 — see `partiesFor`.
   */
  readonly storeId?: string;
  /** When this record was last changed. Newer wins when two devices changed it. */
  readonly updatedAt?: string;
}

export type KhataDirection = 'DEBIT' | 'CREDIT';

export interface KhataEntry {
  readonly id: string; readonly partyId: string; readonly direction: KhataDirection;
  readonly amountPaise: string; readonly note: string; readonly eventTime: string;
  readonly refInvoiceNo: string | null;
  /** Where a payment received went, and at which store. Older entries: cash, first store. */
  readonly account?: MoneyAccount;
  readonly storeId?: string;
}

/* ----------------------------------------------------- stores & locations -- */

/**
 * Where goods physically ARE. Not the same thing as the till they are billed at.
 * Two stores pointing here share one stock pool; separate locations keep stock
 * apart. A location with no store is a godown. See ADR-013.
 */
export interface StockLocation {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
  /** When this record was last changed. Newer wins when two devices changed it. */
  readonly updatedAt?: string;
}

/** Where you BILL. Owns its invoice series, so two tills never collide. */
export interface Store {
  readonly id: string;
  readonly name: string;
  readonly line2: string;
  readonly stockLocationId: string;
  /**
   * Branches in one state usually share ONE registration; another state is always
   * another GSTIN (RESEARCH/006). Empty means unregistered. This decides whether a
   * transfer is a bookkeeping entry or a taxable supply.
   */
  readonly gstin: string;
  /** Invoice series is per store: prefix + counter code. Rule 46(b), ADR-005. */
  readonly prefix: string;
  readonly deviceCode: string;
  readonly active: boolean;
  /**
   * This outlet sells through marketplaces.
   *
   * It is what turns on per-platform costs and prices: a counter-only shop
   * should never be asked for a Meesho cost, and an e-commerce outlet cannot
   * work out its profit without one.
   */
  readonly ecommerce?: boolean;
  /** When this record was last changed. Newer wins when two devices changed it. */
  readonly updatedAt?: string;
}

/**
 * What one product costs and sells for on one marketplace.
 *
 * Kept apart from the item because it is a different fact with a different
 * owner: the shop's own cost is what the supplier charged, while a platform's
 * cost is that plus whatever it takes to get the goods onto that platform.
 * Either field null means "no separate figure — use the item's own".
 */
export interface ChannelPrice {
  readonly channel: string;
  readonly itemId: string;
  readonly costPaise: string | null;
  readonly retailPaise: string | null;
  readonly updatedAt?: string;
}

/**
 * Per-store override of the org-level item. Every field nullable, `null` meaning
 * inherit — so an identical catalogue everywhere needs no rows at all.
 */
export interface StoreItemOverride {
  readonly storeId: string;
  readonly itemId: string;
  readonly retailPaise: string | null;
  readonly wholesalePaise: string | null;
  /** null = inherit; false = this store does not sell it. */
  readonly active: boolean | null;
  /** When this record was last changed. Newer wins when two devices changed it. */
  readonly updatedAt?: string;
}

export interface StockMove {
  readonly itemId: string; readonly delta: number;
  /** Movements belong to a PLACE, not a till. The grain of the whole ledger. */
  readonly locationId: string;
  readonly reason: 'SALE' | 'CANCELLATION' | 'OPENING' | 'ADJUSTMENT' | 'PURCHASE' | 'TRANSFER_IN' | 'TRANSFER_OUT' | 'ASSEMBLY';
  readonly at: string; readonly ref: string | null; readonly note?: string;
  /** Both halves of a transfer share this, so it is auditable from either end. */
  readonly transferId?: string;
  /** Every movement of one assembly shares this — the parts out and the sets in. */
  readonly assemblyId?: string;
}

export interface Expense {
  readonly id: string; readonly category: string; readonly amountPaise: string;
  readonly note: string; readonly at: string;
  /** Which store bore it. Rent belongs to one outlet, not to the group. */
  readonly storeId: string;
  /** Paid from the drawer or the bank. Older expenses: the drawer. */
  readonly account?: MoneyAccount;
  /** When this record was last changed. Newer wins when two devices changed it. */
  readonly updatedAt?: string;
}

/**
 * An id for a new ledger entry: time, plus a random part.
 *
 * Time alone was not enough. Merging two devices' ledgers keys on content, and
 * two devices can create genuinely different entries that are byte-identical —
 * the same customer paying the same amount in the same millisecond — which a
 * merge would then count once. The random part makes two real events always
 * different, so the merge can never collapse them.
 */
export function uid(prefix: string): string {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(16).slice(2, 10);
  return `${prefix}-${Date.now()}-${random}`;
}

/** The moment of an edit, as stored on the record. */
export const stamp = (): string => new Date().toISOString();

function withTombstone(state: AppState, t: Tombstone): AppState {
  return { ...state, tombstones: [...(state.tombstones ?? []), t] };
}

/** Set-aside versions that can be put back. The rest (duplicate numbers, device clashes) are notes. */
export const RESTORABLE_KINDS: ReadonlySet<string> = new Set([
  'item', 'party', 'store', 'location', 'storeItem', 'expense', 'settings', 'moneyPlan',
]);

/**
 * Put a set-aside version back.
 *
 * A swap, not an overwrite: the version it replaces is itself set aside, so a
 * restore can be undone by restoring that, and nothing is lost either way. The
 * restored version is stamped now, so it is the newest edit when devices merge.
 */
export function restoreRecovered(state: AppState, recoveredId: string): AppState {
  const r = (state.recovered ?? []).find((x) => x.id === recoveredId);
  if (r === undefined || !RESTORABLE_KINDS.has(r.kind)) return state;
  const at = stamp();
  const value: unknown = { ...(r.value as object), updatedAt: at };
  let current: unknown = undefined;

  function swap<T>(list: readonly T[], match: (x: T) => boolean): readonly T[] {
    const i = list.findIndex(match);
    current = i >= 0 ? list[i] : undefined;
    return i >= 0 ? list.map((x, n) => (n === i ? (value as T) : x)) : [...list, value as T];
  }
  const id = (r.value as { id?: string }).id;

  let next: AppState;
  switch (r.kind) {
    case 'item': next = { ...state, items: swap(state.items, (x) => x.id === id) }; break;
    case 'party': next = { ...state, parties: swap(state.parties, (x) => x.id === id) }; break;
    case 'store': next = { ...state, stores: swap(state.stores, (x) => x.id === id) }; break;
    case 'location': next = { ...state, stockLocations: swap(state.stockLocations, (x) => x.id === id) }; break;
    case 'expense': next = { ...state, expenses: swap(state.expenses, (x) => x.id === id) }; break;
    case 'storeItem': {
      const v = r.value as StoreItemOverride;
      next = { ...state, storeItems: swap(state.storeItems, (x) => x.storeId === v.storeId && x.itemId === v.itemId) };
      break;
    }
    case 'moneyPlan': {
      const storeId = (r.value as MoneyPlan).storeId;
      next = { ...state, moneyPlans: swap(state.moneyPlans ?? [], (x) => x.storeId === storeId) };
      break;
    }
    case 'settings':
      current = state.settings;
      next = { ...state, settings: value as ShopSettings };
      break;
    default:
      return state;
  }

  const displaced: Recovered[] = current === undefined ? [] : [{
    id: `r-restored-${r.id}-${at}`, at, kind: r.kind, recordId: r.recordId,
    reason: 'Replaced when an earlier version was restored. Restore this to undo that.',
    value: current,
  }];
  return { ...next, recovered: [...(state.recovered ?? []), ...displaced] };
}

export function addExpense(
  state: AppState,
  e: { category: string; amountPaise: string; note: string; account?: MoneyAccount },
): AppState {
  return {
    ...state,
    expenses: [{
      id: uid('e'), ...e,
      at: new Date().toISOString(), storeId: state.currentStoreId,
    }, ...state.expenses],
  };
}

export function removeExpense(state: AppState, id: string): AppState {
  return withTombstone(
    { ...state, expenses: state.expenses.filter((e) => e.id !== id) },
    { kind: 'expense', id, at: stamp() },
  );
}

export function saveLists(state: AppState, lists: ShopLists): AppState {
  return { ...state, settings: { ...state.settings, lists, updatedAt: stamp() } };
}

/** Items still using a label — a list entry in use must not simply vanish. */
export function itemsUsing(state: AppState, field: 'category' | 'unit', value: string): number {
  return state.items.filter((i) => i[field] === value).length;
}

export function expensesUsing(state: AppState, category: string): number {
  return state.expenses.filter((e) => e.category === category).length;
}

/** Renaming a label carries every row that used it. */
export function renameListEntry(
  state: AppState, kind: keyof ShopLists, from: string, to: string,
): AppState {
  const at = stamp();
  const lists = {
    ...state.settings.lists,
    [kind]: (state.settings.lists[kind] ?? []).map((x) => (x === from ? to : x)),
  };
  if (kind === 'channels') {
    // A renamed marketplace keeps its prices and its remembered SKU codes:
    // the shop renamed a label, it did not start selling somewhere else.
    return {
      ...state,
      settings: { ...state.settings, lists, updatedAt: at },
      ...(state.channelPrices === undefined ? {} : {
        channelPrices: state.channelPrices.map((c) => (c.channel === from ? { ...c, channel: to, updatedAt: at } : c)),
      }),
      ...(state.skuAliases === undefined ? {} : {
        skuAliases: state.skuAliases.map((a) => (a.marketplace === from ? { ...a, marketplace: to, updatedAt: at } : a)),
      }),
    };
  }

  return {
    ...state,
    settings: { ...state.settings, lists, updatedAt: at },
    items: kind === 'categories'
      ? state.items.map((i) => (i.category === from ? { ...i, category: to, updatedAt: at } : i))
      : kind === 'units'
        ? state.items.map((i) => (i.unit === from ? { ...i, unit: to, updatedAt: at } : i))
        : state.items,
    expenses: kind === 'expenseCategories'
      ? state.expenses.map((e) => (e.category === from ? { ...e, category: to, updatedAt: at } : e))
      : state.expenses,
  };
}

export interface AppState {
  readonly version: 10;
  /** Invoice sequence is per store, keyed by store id. */
  readonly nextSeqByStore: Record<string, number>;
  readonly settings: ShopSettings;
  readonly stores: readonly Store[];
  readonly stockLocations: readonly StockLocation[];
  readonly currentStoreId: string;
  readonly storeItems: readonly StoreItemOverride[];
  readonly items: readonly StoredItem[];
  readonly staff: readonly StaffMember[];
  readonly currentStaffId: string;
  readonly invoices: readonly SavedInvoice[];
  readonly parties: readonly Party[];
  readonly khata: readonly KhataEntry[];
  readonly stock: readonly StockMove[];
  readonly expenses: readonly Expense[];
  /**
   * Stock on hand and what each customer owes, kept in step with the ledgers
   * above by `appendMoves` / `appendKhata`. Derived data, stored — the ledgers
   * remain the authority, and `replayBalances` is what says so.
   */
  readonly balances: Balances;
  /** Bills cancelled and replaced. Optional: documents before 2026-09-13 have none. */
  readonly cancellations?: readonly Cancellation[];
  /**
   * Deletions the owner asked for, remembered so a merge with a device that has
   * not heard about them does not bring the record back. See merge.ts.
   */
  readonly tombstones?: readonly Tombstone[];
  /** Versions set aside when two devices changed the same thing. Never discarded. */
  readonly recovered?: readonly Recovered[];
  /** Devices that bill, each on its own letter within a store's series. */
  readonly devices?: readonly Device[];
  /** Next invoice sequence per device series, keyed `${storeId}:${letter}`. */
  readonly nextSeqByDevice?: Readonly<Record<string, number>>;
  /** Money that moved outside a bill: purchases, owner in/out, counts. Append-only. */
  readonly money?: readonly MoneyEntry[];
  /** How each store means to use its money. One per store; newest edit wins. */
  readonly moneyPlans?: readonly MoneyPlan[];
  /** A marketplace's code for a product, tied to a shop item. See salesImport. */
  readonly skuAliases?: readonly SkuAlias[];
  /** Per-marketplace cost and price, for stores in e-commerce mode. */
  readonly channelPrices?: readonly ChannelPrice[];
  /** What a made-up item is made of. Only where product mapping is on. */
  readonly recipes?: readonly Recipe[];
}

export interface Tombstone {
  readonly kind: 'item' | 'expense' | 'storeItem';
  /** The record's id; for a per-store price, `${storeId}:${itemId}`. */
  readonly id: string;
  readonly at: string;
}

export interface Recovered {
  readonly id: string;
  readonly at: string;
  /** What kind of record this was: 'item', 'party', 'settings', 'invoice-number'… */
  readonly kind: string;
  readonly recordId: string;
  readonly reason: string;
  /** The version that was not kept, exactly as it was. */
  readonly value: unknown;
}

export interface Device {
  /** Random, created once per browser and kept in localStorage. */
  readonly id: string;
  readonly storeId: string;
  /** The letter in this store's series — SHR1A. null after losing a letter clash. */
  readonly letter: string | null;
  readonly registeredAt: string;
  /** A human hint such as "Chrome on Android". Informational only. */
  readonly label: string;
  readonly updatedAt?: string;
}

const SEED_PARTIES: Party[] = [
  { id: 'p1', name: 'Ramesh Traders', phone: '+91 98765 43210', isWholesale: true,
    address: 'Shop 8, Laxmi Market, Pune', note: 'Settles on the 1st of the month' },
  { id: 'p2', name: 'Sunita General', phone: '+91 99880 12345', isWholesale: false,
    address: '', note: '' },
  { id: 'p3', name: 'Mohan Kumar', phone: '+91 97001 55221', isWholesale: false,
    address: 'Flat 3B, Shanti Nagar', note: '' },
];

/**
 * A single-shop owner never sees the word "location": signup creates one store and
 * one location silently. The concept only surfaces when a second store is added.
 */
const SEED_LOCATIONS: StockLocation[] = [
  { id: 'loc1', name: 'MG Road — shop floor', active: true },
];

const SEED_STORES: Store[] = [
  { id: 'st1', name: 'Sharma Kirana Store', line2: 'MG Road · Counter 1',
    stockLocationId: 'loc1', gstin: '', prefix: 'SHR', deviceCode: '1', active: true },
];

const SEED_STAFF: StaffMember[] = [
  { id: 's1', name: 'Anil Sharma', email: 'anil@myshop.dev', role: 'OWNER',
    extra: [], storeIds: null, active: true },
  { id: 's2', name: 'Priya K.', email: 'priya@myshop.dev', role: 'CASHIER',
    extra: [], storeIds: null, active: true },
];

const SEED_SETTINGS: ShopSettings = {
  shopName: 'Sharma Kirana Store',
  line2: 'MG Road · Counter 2',
  address: 'Shop 14, MG Road, Pune 411001',
  gstin: '',
  stateCode: '27',
  prefix: 'SHR',
  deviceCode: '2',
  defaultPriceMode: 'INCLUSIVE',
  lists: DEFAULT_LISTS,
  logoKey: null,
};

function isoDaysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString();
}

/**
 * A brand new shop starts EMPTY.
 *
 * The seed catalogue and its three invented customers existed when this was a
 * single-user prototype. Handing a real shop twelve items it does not stock and
 * customers who do not exist makes the app look broken on first use, and the first
 * thing the owner would have to do is delete it all. Sample data is offered
 * explicitly instead (Manage → Items).
 */
export function newOrgState(shopName: string): AppState {
  const base = emptyState();
  return {
    ...base,
    settings: { ...base.settings, shopName, line2: '' },
    stores: base.stores.map((st) => ({ ...st, name: shopName, line2: '' })),
    stockLocations: base.stockLocations.map((l) => ({ ...l, name: `${shopName} — stock` })),
    items: [],
    parties: [],
    stock: [],
    staff: [],
    balances: emptyBalances(),
  };
}

/** The demo shop, kept for sample data and for the seeded development store. */
export function emptyState(): AppState {
  const seeded: Omit<AppState, 'balances'> = {
    version: STATE_VERSION,
    nextSeqByStore: { st1: 1 },
    settings: SEED_SETTINGS,
    stores: SEED_STORES,
    stockLocations: SEED_LOCATIONS,
    currentStoreId: 'st1',
    storeItems: [],
    items: SEED_ITEMS,
    staff: SEED_STAFF,
    currentStaffId: 's1',
    invoices: [],
    parties: SEED_PARTIES,
    khata: [],
    stock: SEED_ITEMS.map((i) => ({
      itemId: i.id, delta: openingStockFor(i.id), locationId: 'loc1',
      reason: 'OPENING' as const, at: isoDaysAgo(30), ref: null,
    })),
    expenses: [],
  };
  // Built by replay rather than written out by hand: the seed is the only
  // place a document is created from nothing, and hand-keeping two versions of
  // the same numbers in step is how they stop being the same numbers.
  return { ...seeded, balances: replayBalances(seeded) };
}

/** Opening quantities live with the seed data, not in the item record. */
const OPENING: Record<string, number> = {
  i1: 48, i2: 6, i3: 22, i4: 64, i5: 9, i6: 37,
  i7: 83, i8: 4, i9: 120, i10: 31, i11: 17, i12: 52,
};
function openingStockFor(id: string): number {
  return OPENING[id] ?? 0;
}

/**
 * Is this actually a shop?
 *
 * The cloud document is remote input and must be checked like any other. It is
 * not hostile here — it is the shop's own data — but it can be truncated, from a
 * newer version of the app, or (as happened during development) something else
 * entirely that got PUT to the same key. Adopting it unchecked crashed the app on
 * `settings.defaultPriceMode` with no way back in, which is far worse than
 * ignoring a bad document.
 */
export function isAppState(doc: unknown): doc is AppState {
  if (doc === null || typeof doc !== 'object') return false;
  const d = doc as Partial<AppState>;
  return (
    typeof d.version === 'number' &&
    typeof d.settings === 'object' && d.settings !== null &&
    Array.isArray(d.items) && Array.isArray(d.stores) &&
    Array.isArray(d.invoices) && Array.isArray(d.stock)
  );
}

/**
 * Bring a stored document up to the current shape. THE one door.
 *
 * Both the local cache and the cloud copy come through here. The cloud path
 * used to skip migration entirely and hand the document straight to `setState`,
 * so an older document from B2 was used at whatever shape it happened to have.
 *
 * Returns null when the input is not a shop at all, or is from a NEWER build
 * than this one. Null means "I cannot read this", never "here is a blank shop":
 * inventing an empty shop is how a stale tab replaces a real catalogue with
 * nothing. See HISTORY, 2026-09-11.
 */
/**
 * Put the balances back in step with the ledgers if anything has knocked them
 * out. Returns the same object when they already agree, so the common path
 * allocates nothing.
 */
export function healBalances(state: AppState): AppState {
  const replayed = replayBalances(state);
  if (balanceDrift(state.balances, replayed).length === 0) return state;
  return { ...state, balances: replayed };
}

export function adoptDocument(doc: unknown): AppState | null {
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return null;
  const version = (doc as { version?: unknown }).version;
  if (typeof version !== 'number') return null;

  switch (version) {
    case 3: return migrateV9(migrateV8(migrateV7(migrateV6(migrateV5(migrateV4(migrateV3(doc as AppStateV3)))))));
    case 4: return migrateV9(migrateV8(migrateV7(migrateV6(migrateV5(migrateV4(doc as AppStateV4))))));
    case 5: return migrateV9(migrateV8(migrateV7(migrateV6(migrateV5(doc as AppStateV5)))));
    case 6: return migrateV9(migrateV8(migrateV7(migrateV6(doc as AppStateV6))));
    case 7: return migrateV9(migrateV8(migrateV7(doc as AppStateV7)));
    case 8: return migrateV9(migrateV8(doc as AppStateV8));
    case 9: return migrateV9(doc as AppStateV9);
    // Current shape — but trust the ledger over the stored figures anyway.
    // A tab left open on an older build during a deploy can append to a ledger
    // without knowing balances exist, and this is where that gets put right,
    // silently and at no cost the old code did not already pay on every read.
    //
    // When history moves into blocks this becomes a check over the resident
    // part only; a full replay will no longer be possible here, and will not
    // need to be, because by then no build appends without a balance.
    case STATE_VERSION: return healBalances(doc as AppState);
    // Newer than this build understands — a rolled-back deploy, or a tab left
    // open across one. Refuse it rather than migrate downwards and drop the
    // fields this build has never heard of.
    default: return null;
  }
}

export function loadState(orgId: string, shopName = 'My Shop'): AppState {
  try {
    const raw = localStorage.getItem(keyFor(orgId)) ?? adoptLegacy(orgId);
    if (raw === null) return newOrgState(shopName);
    if (!raw) return emptyState();

    const adopted = adoptDocument(JSON.parse(raw));
    if (adopted !== null) return adopted;

    // Unreadable. A blank shop is the correct thing to show — it is honest
    // about knowing nothing — and `mayWrite` keeps it from being uploaded over
    // the cloud copy before that copy has been read.
    return newOrgState(shopName);
  } catch {
    // A corrupt cache must never stop the shop billing.
    return newOrgState(shopName);
  }
}


/**
 * v3 → v4: product images and the shop logo. Old rows simply have no image
 * assigned yet — both new fields are `null`, and the rest of the state is
 * passed through untouched. A shop mid-billing session loses nothing.
 */
interface AppStateV3 extends Omit<AppStateV5, 'version'> {
  readonly version: 3;
}
interface AppStateV4 extends Omit<AppStateV5, 'version'> {
  readonly version: 4;
}
function migrateV3(prev: AppStateV3): AppStateV4 {
  return {
    ...prev,
    version: 4,
    settings: { ...prev.settings, logoKey: null },
    items: prev.items.map((i) => ({ ...i, imageKey: null })),
  } as AppStateV4;
}

/**
 * v4 → v5: price mode is no longer a boolean first. A shop could already choose
 * "tax inclusive" or "tax exclusive" as the session default; the non-GST mode is
 * the new third option, so the default becomes a real PriceMode and each saved
 * invoice records the mode it was billed under instead of a lossy boolean.
 */
function migrateV4(prev: AppStateV4): AppStateV5 {
  const settings = prev.settings as unknown as ShopSettings & { priceInclusiveDefault?: boolean };
  const byBoolean = settings.priceInclusiveDefault ? 'INCLUSIVE' as const : 'EXCLUSIVE' as const;
  return {
    ...prev,
    version: 5,
    settings: { ...settings, defaultPriceMode: byBoolean },
    invoices: prev.invoices.map((inv) => {
      const old = inv as unknown as SavedInvoice & { priceInclusive?: boolean };
      return {
        ...old,
        mode: old.priceInclusive === undefined ? old.mode : (old.priceInclusive ? 'INCLUSIVE' as const : 'EXCLUSIVE' as const),
        discountPaise: '0',
        lines: (old.lines as readonly SavedLine[]).map((l) => ({ ...l, discountPaise: '0' })),
      };
    }),
  };
}

/**
 * v5 → v6: multi-store. The shop that existed becomes store `st1` at location
 * `loc1`, built from the settings it already had, and every historical stock
 * movement and invoice is tagged with them.
 *
 * Tagging history is safe here precisely because there was only ever one place:
 * assigning it is recovering information, not inventing it. Once a second
 * location exists, re-homing history would be corruption — which is why changing
 * a store's location later never rewrites the past (see MULTI_STORE.md §5).
 */
interface AppStateV5 extends Omit<AppStateV6,
  'version' | 'stores' | 'stockLocations' | 'currentStoreId' | 'storeItems'
  | 'nextSeqByStore' | 'stock' | 'invoices'> {
  readonly version: 5;
  readonly nextSeq: number;
  /** Before v6 a movement had no location — there was only ever one place. */
  readonly stock: readonly Omit<StockMove, 'locationId'>[];
  readonly invoices: readonly Omit<SavedInvoice, 'storeId'>[];
}
function migrateV5(prev: AppStateV5): AppStateV6 {
  const st = prev.settings;
  return {
    ...prev,
    version: 6,
    stores: [{
      id: 'st1', name: st.shopName, line2: st.line2, stockLocationId: 'loc1',
      prefix: st.prefix, deviceCode: st.deviceCode, active: true,
    }],
    stockLocations: [{ id: 'loc1', name: `${st.shopName} — shop floor`, active: true }],
    currentStoreId: 'st1',
    storeItems: [],
    nextSeqByStore: { st1: prev.nextSeq },
    stock: prev.stock.map((m) => ({ ...m, locationId: 'loc1' })),
    invoices: prev.invoices.map((inv) => ({ ...inv, storeId: 'st1' })),
  };
}

/**
 * v6 → v7: stores carry a GSTIN, and staff carry store access.
 *
 * Existing stores inherit the org GSTIN — before multi-store there was one
 * registration and one shop, so that is a fact being recorded, not a guess.
 * Everyone keeps access to every store (`null`), because narrowing access
 * silently could lock a shop out of its own till.
 */
interface AppStateV6 extends Omit<AppStateV7, 'version' | 'stores' | 'staff'> {
  readonly version: 6;
  readonly stores: readonly Omit<Store, 'gstin'>[];
  readonly staff: readonly Omit<StaffMember, 'storeIds'>[];
}
function migrateV6(prev: AppStateV6): AppStateV7 {
  return {
    ...prev,
    version: 7,
    stores: prev.stores.map((st) => ({ ...st, gstin: prev.settings.gstin })),
    staff: prev.staff.map((m) => ({ ...m, storeIds: null })),
  };
}

/**
 * v7 → v8: the shop's own lists, a unit on every item, and a store on every
 * expense. Existing items take PCS — the honest default, since before this there
 * was no unit and everything was implicitly counted in pieces. Existing expenses
 * are attributed to the current store, which is exact for the single-shop history
 * that is the only history that can exist here.
 */
interface AppStateV7 extends Omit<AppState, 'version' | 'settings' | 'items' | 'expenses'> {
  readonly version: 7;
  readonly settings: Omit<ShopSettings, 'lists'>;
  readonly items: readonly Omit<StoredItem, 'unit'>[];
  readonly expenses: readonly Omit<Expense, 'storeId'>[];
}
/**
 * v8 → v9: an item may ask for its price at billing time.
 *
 * Every existing item is ordinary goods with a fixed price, so the flag is
 * false. Nothing else about a shop changes, and a bill part-built on v8 keeps
 * every line it had.
 */
interface AppStateV8 extends Omit<AppState, 'version' | 'items'> {
  readonly version: 8;
  readonly items: readonly Omit<StoredItem, 'askAtBilling'>[];
}
function migrateV8(prev: AppStateV8): AppStateV9 {
  return {
    ...prev,
    version: 9,
    items: prev.items.map((i) => ({ ...i, askAtBilling: false })),
  } as AppStateV9;
}

/** v9 had no stored balances: every read summed the ledger. */
type AppStateV9 = Omit<AppState, 'version' | 'balances'> & { readonly version: 9 };

function migrateV9(prev: AppStateV9): AppState {
  // Computed the old way, once, from the whole ledger — which is exactly what
  // every read used to do. So the first v10 document holds the same numbers the
  // v9 document displayed, by construction.
  return { ...prev, version: STATE_VERSION, balances: replayBalances(prev) };
}

function migrateV7(prev: AppStateV7): AppStateV8 {
  return {
    ...prev,
    version: 8,
    settings: { ...prev.settings, lists: DEFAULT_LISTS },
    items: prev.items.map((i) => ({ ...i, unit: 'PCS' })),
    expenses: prev.expenses.map((e) => ({ ...e, storeId: prev.currentStoreId })),
  };
}

/**
 * One-time adoption of the pre-accounts store.
 *
 * Only ever runs on a device that has data from before sign-in existed, and hands
 * it to the first organisation that signs in. That is right for a development
 * machine and harmless in production, where the legacy key cannot exist — but it
 * is a judgement call, so it is loud rather than silent, and the old key is
 * removed so it can never be adopted twice.
 */
function adoptLegacy(orgId: string): string | null {
  try {
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy === null) return null;
    localStorage.setItem(keyFor(orgId), legacy);
    localStorage.removeItem(LEGACY_KEY);
    console.info(`Adopted pre-accounts local data into org ${orgId}.`);
    return legacy;
  } catch {
    return null;
  }
}

export function saveState(s: AppState, orgId: string): void {
  try {
    localStorage.setItem(keyFor(orgId), JSON.stringify(s));
  } catch {
    /* quota or private mode — billing continues, persistence does not */
  }
}

/**
 * Stock is the sum of an append-only ledger, never a stored counter — and it is
 * scoped to a LOCATION, not a store. Two stores sharing a location see one pool.
 */
/* ------------------------------------------------------------ the ledgers -- */
//
// Two functions, and every append to a ledger goes through one of them. They
// keep the ledger and its running balance in step in a single step, so there is
// no window in which a document has one without the other — and no call site
// that can remember the append and forget the balance.
//
// `balances.test.ts` replays the ledgers of a randomly built shop and asserts
// the stored balances match. A site added later that bypasses these fails it.

/** Append stock movements and move the on-hand figures with them. */
export function appendMoves(state: AppState, moves: readonly StockMove[]): AppState {
  if (moves.length === 0) return state;
  return {
    ...state,
    stock: [...state.stock, ...moves],
    balances: applyMoves(state.balances, moves),
  };
}

/** Append khata entries and move what the customer owes with them. */
export function appendKhata(state: AppState, entries: readonly KhataEntry[]): AppState {
  if (entries.length === 0) return state;
  return {
    ...state,
    khata: [...state.khata, ...entries],
    balances: applyKhata(state.balances, entries),
  };
}

/**
 * Is this item on the product list of this stock pool?
 *
 * Items made before per-store lists carry no `locationIds`. They are read as
 * belonging to the shop's first pool — where every one of them was created —
 * plus any pool they have actually had stock in, so an item a second store has
 * already sold or received stays on its list. Built once per call site: the
 * stock ledger is scanned a single time, not once per item.
 */
export function listingOf(state: AppState): (item: StoredItem, locationId: string) => boolean {
  const first = state.stockLocations[0]?.id ?? 'loc1';
  const touched = new Set(state.stock.map((m) => `${m.locationId}|${m.itemId}`));
  return (item, locationId) => (item.locationIds !== undefined
    ? item.locationIds.includes(locationId)
    : locationId === first || touched.has(`${locationId}|${item.id}`));
}

/** Every pool that lists the item, written out — so adding one keeps the rest. */
function listedPools(state: AppState, item: StoredItem, listed: ReturnType<typeof listingOf>): string[] {
  return state.stockLocations.map((l) => l.id).filter((id) => listed(item, id));
}

/** Put items on a pool's product list. Nothing else about them changes. */
export function listItemsAt(state: AppState, itemIds: readonly string[], locationId: string): AppState {
  const want = new Set(itemIds);
  const listed = listingOf(state);
  const at = stamp();
  let changed = false;
  const items = state.items.map((i) => {
    if (!want.has(i.id) || listed(i, locationId)) return i;
    changed = true;
    return { ...i, locationIds: [...listedPools(state, i, listed), locationId], updatedAt: at };
  });
  return changed ? { ...state, items } : state;
}

/**
 * The customers of one store.
 *
 * Customers made before per-store lists carry no `storeId`; they belong to the
 * shop's first store, and to any store that has already billed them.
 */
export function partiesFor(state: AppState, storeId: string): readonly Party[] {
  const first = state.stores[0]?.id ?? storeId;
  const billedHere = new Set(state.invoices.filter((i) => i.storeId === storeId && i.partyId !== null).map((i) => i.partyId));
  return state.parties.filter((p) => (p.storeId !== undefined
    ? p.storeId === storeId
    : storeId === first || billedHere.has(p.id)));
}

export function stockOf(state: AppState, locationId: string, itemId: string): number {
  // Read, not a sum. The ledger still says the same thing — see appendMoves.
  return state.balances.stock[stockKey(locationId, itemId)] ?? 0;
}

/** Total across every location — for org-wide reporting, never for a bill. */
export function stockEverywhere(state: AppState, itemId: string): number {
  // Walks locations, not history: a shop has a handful of the former and an
  // unbounded number of the latter.
  let total = 0;
  for (const loc of state.stockLocations) {
    total += state.balances.stock[stockKey(loc.id, itemId)] ?? 0;
  }
  return total;
}

export function storeById(state: AppState, id: string): Store | undefined {
  return state.stores.find((st) => st.id === id);
}

/** The pool a store bills from. */
export function locationOfStore(state: AppState, storeId: string): string {
  return storeById(state, storeId)?.stockLocationId ?? state.stockLocations[0]?.id ?? 'loc1';
}

/** How many stores draw on this location — 2+ means they share stock. */
export function storesSharing(state: AppState, locationId: string): readonly Store[] {
  return state.stores.filter((st) => st.stockLocationId === locationId && st.active);
}

/**
 * The item as THIS store sells it. Returns null when the store does not stock it.
 * Store override sits ahead of everything in ADR-012's resolution order.
 */
export function itemForStore(
  state: AppState,
  storeId: string,
  item: StoredItem,
): PricedItem | null {
  const o = state.storeItems.find((x) => x.storeId === storeId && x.itemId === item.id);
  const active = o?.active ?? item.active;
  if (!active) return null;
  return toPriced({
    ...item,
    retailPaise: o?.retailPaise ?? item.retailPaise,
    wholesalePaise: o?.wholesalePaise ?? item.wholesalePaise,
  });
}

export function setStoreItemOverride(state: AppState, o: StoreItemOverride): AppState {
  const rest = state.storeItems.filter(
    (x) => !(x.storeId === o.storeId && x.itemId === o.itemId),
  );
  // An override that overrides nothing is not stored — an identical catalogue
  // everywhere should mean zero rows, not one row per item per store.
  const empty = o.retailPaise === null && o.wholesalePaise === null && o.active === null;
  if (empty) {
    return withTombstone({ ...state, storeItems: rest }, { kind: 'storeItem', id: `${o.storeId}:${o.itemId}`, at: stamp() });
  }
  return { ...state, storeItems: [...rest, { ...o, updatedAt: stamp() }] };
}

export function upsertStore(state: AppState, input: Store): AppState {
  const store: Store = { ...input, updatedAt: stamp() };
  const exists = state.stores.some((st) => st.id === store.id);
  return {
    ...state,
    stores: exists ? state.stores.map((st) => (st.id === store.id ? store : st)) : [...state.stores, store],
    nextSeqByStore: exists ? state.nextSeqByStore : { ...state.nextSeqByStore, [store.id]: 1 },
  };
}

export function upsertLocation(state: AppState, input: StockLocation): AppState {
  const loc: StockLocation = { ...input, updatedAt: stamp() };
  const exists = state.stockLocations.some((l) => l.id === loc.id);
  return {
    ...state,
    stockLocations: exists
      ? state.stockLocations.map((l) => (l.id === loc.id ? loc : l))
      : [...state.stockLocations, loc],
  };
}

/**
 * A transfer is TWO ledger rows sharing a transferId, written together — out of
 * the source, into the destination. Stock is therefore never in limbo, and the
 * movement is auditable from either end.
 *
 * In-transit stock is deliberately not modelled: a kirana chain moves goods by
 * scooter, and an unreceived-transfer queue nobody clears is worse than none.
 */
export interface TransferArgs {
  readonly fromLocationId: string; readonly toLocationId: string;
  readonly itemId: string; readonly qty: number; readonly note: string;
}

/**
 * Why a transfer cannot go ahead, or null if it can.
 *
 * Deliberately separate from `transferStock`: the check must be answerable
 * WITHOUT mutating, because the caller runs it before dispatching. An earlier
 * version threw from inside the reducer, where React re-throws during the update
 * phase — the caller's try/catch never saw it and the whole app white-screened.
 * A safety guard that crashes the app is worse than no guard.
 */
export function whyTransferBlocked(state: AppState, args: TransferArgs): string | null {
  if (args.qty <= 0) return 'Enter how many to move.';
  if (args.fromLocationId === args.toLocationId) {
    return 'Source and destination are the same location.';
  }
  // A move between DIFFERENT registrations is a deemed supply between distinct
  // persons: it needs a tax invoice and GST, not a stock movement (RESEARCH/006).
  // Refusing is a limitation; recording it untaxed would understate tax.
  const gstinAt = (locationId: string): string | null => {
    const st = state.stores.find((x) => x.stockLocationId === locationId && x.active);
    return st ? st.gstin.trim() : null;
  };
  const from = gstinAt(args.fromLocationId);
  const to = gstinAt(args.toLocationId);
  if (from !== null && to !== null && from !== '' && to !== '' && from !== to) {
    return 'These locations are under different GST registrations, so moving stock '
      + 'between them is a taxable supply needing a tax invoice — not supported yet. '
      + 'Bill it as a sale instead.';
  }
  return null;
}

export function transferStock(state: AppState, args: TransferArgs): AppState {
  const blocked = whyTransferBlocked(state, args);
  // Belt and braces: the caller checks first, so reaching here is a caller bug.
  if (blocked !== null) return state;
  const at = new Date().toISOString();
  // Both halves of a transfer share this, so it cannot be a stamp two
  // transfers in the same millisecond would both answer to.
  const transferId = uid('tr');
  // Stock that arrives at a pool puts the item on that pool's list.
  return appendMoves(listItemsAt(state, [args.itemId], args.toLocationId), [
    { itemId: args.itemId, delta: -args.qty, locationId: args.fromLocationId,
      reason: 'TRANSFER_OUT' as const, at, ref: transferId, note: args.note, transferId },
    { itemId: args.itemId, delta: args.qty, locationId: args.toLocationId,
      reason: 'TRANSFER_IN' as const, at, ref: transferId, note: args.note, transferId },
  ]);
}

/**
 * What this customer owes, in paise. Positive is a debt they carry.
 *
 * A stored number now rather than a sum over every entry they have ever made.
 * The entries remain the authority — `replayBalances` recomputes this from them
 * and a property test asserts the two never differ.
 */
export function balanceOf(state: AppState, partyId: string): bigint {
  return BigInt(state.balances.khata[partyId] ?? '0');
}

export interface CartEntry {
  /**
   * Identifies the LINE, not the item.
   *
   * Two ask-at-billing jobs for the same service are different work at different
   * prices and must stay separate rows; keying the cart on item id merged them
   * and silently averaged nothing while doubling a quantity. Ordinary goods still
   * merge — that is what a second tap of the same packet means.
   */
  readonly lineId: string;
  readonly item: PricedItem;
  readonly qty: number;
}

export interface ComputedBill {
  readonly lines: readonly (ReturnType<typeof computeLine> & { entry: CartEntry })[];
  readonly totals: InvoiceTotals;
}

/** The one place a cart becomes money. Client and server share this code path. */
export function computeBill(
  entries: readonly CartEntry[],
  mode: PriceMode,
  discount: BillDiscount,
  partyIsWholesale: boolean,
  roundToNearestRupee: boolean,
): ComputedBill {
  const resolved = entries.map((entry) => {
    const quantity = milliunits(entry.qty);
    const price = resolvePrice({
      retailPrice: entry.item.retail,
      wholesalePrice: entry.item.wholesale,
      wholesaleMinQty: entry.item.wholesaleMinQty,
      quantity,
      partyIsWholesale,
    });
    return { entry, quantity, price };
  });

  // The bill discount is ONE number the customer was quoted — a percent or a flat
  // amount, both reduced to a single paise figure first, then split across the
  // lines exactly (largest remainder) so the per-line shares sum to it.
  const gross = resolved.map((r) => times(r.price.unitPrice, r.quantity));
  // A flat amount typed before items were removed must not crash the live bill;
  // cap it at the subtotal. The server still rejects an over-the-bill discount.
  const capped: BillDiscount =
    discount.kind === 'AMOUNT' && discount.amount > sum(gross)
      ? { kind: 'AMOUNT', amount: sum(gross) }
      : discount;
  const total = billDiscountTotal(gross, capped);
  const discounts = allocateBillDiscount(gross, total);

  const lines = resolved.map((r, i) => {
    const line = computeLine({
      unitPrice: r.price.unitPrice, quantity: r.quantity, discount: discounts[i] ?? paise(0n),
      rate: r.entry.item.rate, mode, interState: false,
      tier: r.price.tier, listPrice: r.price.listPrice,
    });
    return { ...line, entry: r.entry };
  });
  return { lines, totals: computeInvoice(lines, { roundToNearestRupee }) };
}

/**
 * Per store, always — even when two stores share a stock pool. Rule 46(b)
 * numbering is per series and two tills must never collide (ADR-005).
 */
/** This device's series on a store: its letter, the full till code, and its counter key. */
export function deviceSeries(
  state: AppState, deviceId: string | undefined, storeId: string,
): { readonly letter: string; readonly deviceCode: string; readonly key: string } | null {
  if (deviceId === undefined) return null;
  const d = (state.devices ?? []).find((x) => x.id === deviceId && x.storeId === storeId);
  const store = storeById(state, storeId);
  if (d === undefined || d.letter === null || store === undefined) return null;
  return { letter: d.letter, deviceCode: `${store.deviceCode}${d.letter}`, key: `${storeId}:${d.letter}` };
}

export function nextInvoiceNumber(state: AppState, storeId = state.currentStoreId, deviceId?: string): string {
  const store = storeById(state, storeId);
  const prefix = store?.prefix ?? state.settings.prefix;
  const series = deviceSeries(state, deviceId, storeId);
  if (series !== null) {
    return formatInvoiceNumber(
      { prefix, deviceCode: series.deviceCode, finYear: finYearOf(new Date()) },
      state.nextSeqByDevice?.[series.key] ?? 1,
    );
  }
  const deviceCode = store?.deviceCode ?? state.settings.deviceCode;
  return formatInvoiceNumber(
    { prefix, deviceCode, finYear: finYearOf(new Date()) },
    state.nextSeqByStore[storeId] ?? 1,
  );
}

/**
 * Give this device a letter on a store, so its bills never share a number with
 * another device's. Idempotent: a device already holding a letter keeps it.
 *
 * The letter is only SAFE to bill on once a save that contains it has reached
 * the cloud — two devices registering at the same moment can both pick the
 * same letter, and the merge gives it to whoever registered first. The app
 * therefore blocks billing until the registration has synced.
 *
 * A device that lost a clash re-registers with the time of re-registration, so
 * "first to claim this letter keeps it" stays true for the new letter. Counters
 * are per series and merge by the higher value, so even a letter changing
 * hands never reissues a number.
 */
export function registerDevice(
  state: AppState,
  args: { readonly deviceId: string; readonly storeId: string; readonly label: string; readonly at: string },
): { readonly state: AppState; readonly letter: string } | { readonly error: string } {
  const store = storeById(state, args.storeId);
  if (store === undefined) return { error: 'This store no longer exists.' };
  const devices = state.devices ?? [];
  const mine = devices.find((d) => d.id === args.deviceId && d.storeId === args.storeId);
  if (mine !== undefined && mine.letter !== null) return { state, letter: mine.letter };

  const taken = devices.filter((d) => d.storeId === args.storeId && d.letter !== null).map((d) => d.letter as string);
  const letter = nextDeviceLetter(taken);
  if (letter === null) {
    return { error: 'Every device letter on this store is taken (24 devices). Bill from an existing device.' };
  }
  const problems = validateSeries({
    prefix: store.prefix, deviceCode: `${store.deviceCode}${letter}`, finYear: finYearOf(new Date(args.at)),
  });
  if (problems.length > 0) {
    return {
      error: `This store's bill series (${store.prefix}${store.deviceCode}) leaves no room for a device letter. `
        + 'In Manage → Stores, keep the prefix and counter code to 4 characters together.',
    };
  }

  const record: Device = mine !== undefined
    ? { ...mine, letter, registeredAt: args.at, updatedAt: args.at }
    : { id: args.deviceId, storeId: args.storeId, letter, registeredAt: args.at, label: args.label, updatedAt: args.at };
  return {
    letter,
    state: {
      ...state,
      devices: mine !== undefined ? devices.map((d) => (d === mine ? record : d)) : [...devices, record],
    },
  };
}

export interface CommitArgs {
  readonly bill: ComputedBill;
  readonly mode: PriceMode;
  readonly partyId: string | null;
  readonly tenders: readonly { method: PaymentMethod; amount: Paise }[];
  /**
   * Who billed it, from the SESSION.
   *
   * This used to read a `currentStaffId` held in app state, which only ever
   * changed through the "switch to" impersonation control. With that gone the
   * field was frozen at its seed value, so every bill in every shop would have
   * been attributed to the same imaginary person.
   */
  readonly staffId: string;
  readonly staffName: string;
  /** When this sale is the corrected version of an earlier bill. See commitEdit. */
  readonly replaces?: { readonly id: string; readonly invoiceNo: string };
  /** A marketplace import; the bill carries it and dedupe reads it back. */
  readonly source?: InvoiceSource;
  /**
   * When the sale happened, if not now. An imported day is dated the day the
   * customer ordered — never the day the file was opened.
   */
  readonly at?: string;
  /**
   * The device billing it. When that device holds a letter on the store, the
   * bill is numbered on the device's own series (SHR1A/…) and its counter;
   * otherwise on the store's shared series, as before.
   */
  readonly deviceId?: string;
}

/**
 * What each line of a bill actually takes out of stock, and what it cost.
 *
 * An ordinary line takes its own item and nothing else. A made-up item takes
 * what is on the shelf FIRST — a set already assembled is a set already paid
 * for in parts — and makes up the rest out of its parts.
 *
 * Two lines of the same product on one bill do not both claim the same units:
 * what the earlier line took is held back from the later one, or a bill for
 * six would draw the shelf's three twice and take nothing from the parts.
 *
 * Short on parts as well? The sale still goes through and the parts go
 * negative, exactly as an ordinary item does today. A till that refuses a
 * customer standing at the counter because a number in a database disagrees is
 * a worse bug than a number that needs correcting.
 */
function drawFor(
  state: AppState, locationId: string, lines: ComputedBill['lines'],
): readonly (readonly TakenFrom[])[] {
  const left = new Map<string, number>();
  const remaining = (itemId: string): number => {
    const held = left.get(itemId);
    if (held !== undefined) return held;
    const have = stockOf(state, locationId, itemId);
    left.set(itemId, have);
    return have;
  };

  return lines.map((l) => {
    const itemId = l.entry.item.id;
    const qty = l.entry.qty;
    const recipe = recipeOf(state, itemId);
    if (recipe === null) {
      left.set(itemId, remaining(itemId) - qty);
      return [{ itemId, qty }];
    }

    // Off the shelf first, as many as are really there.
    const own = Math.max(0, Math.min(qty, remaining(itemId)));
    left.set(itemId, remaining(itemId) - own);
    const made = qty - own;
    if (made === 0) return [{ itemId, qty: own }];

    const taken: TakenFrom[] = own > 0 ? [{ itemId, qty: own }] : [];
    for (const part of recipe.parts) {
      const needed = part.qty * made;
      left.set(part.itemId, remaining(part.itemId) - needed);
      taken.push({ itemId: part.itemId, qty: needed });
    }
    return taken;
  });
}

/** Did this line simply take its own item, the way every ordinary line does? */
function isPlainDraw(itemId: string, qty: number, taken: readonly TakenFrom[]): boolean {
  return taken.length === 1 && taken[0]!.itemId === itemId && taken[0]!.qty === qty;
}

/**
 * What a line cost the shop, given what it actually took.
 *
 * A unit off the shelf costs what that item cost. A unit made up out of parts
 * costs what the parts cost — that is what the shop gave up to fulfil it, and
 * a set's own cost field says nothing about a set that was never assembled.
 * Parts are costed at their own cost even on a marketplace bill: a platform's
 * cost belongs to the thing sold there, not to what it was built from.
 */
function costOfLine(
  state: AppState, line: ComputedBill['lines'][number], taken: readonly TakenFrom[],
): bigint {
  const item = line.entry.item;
  const own = taken.find((t) => t.itemId === item.id)?.qty ?? 0;
  const byId = new Map(state.items.map((i) => [i.id, i]));
  let total = item.cost * BigInt(own);
  for (const t of taken) {
    if (t.itemId === item.id) continue;
    total += BigInt(byId.get(t.itemId)?.costPaise ?? '0') * BigInt(t.qty);
  }
  return total;
}

export function commitSale(state: AppState, args: CommitArgs): { state: AppState; invoice: SavedInvoice } {
  const storeId = state.currentStoreId;
  const locationId = locationOfStore(state, storeId);
  const series = deviceSeries(state, args.deviceId, storeId);
  const invoiceNo = nextInvoiceNumber(state, storeId, args.deviceId);
  const at = args.at ?? new Date().toISOString();
  const creditTender = args.tenders.find((t) => t.method === 'CREDIT');
  // What each line really takes off the shelves — the same for every ordinary
  // line, and the parts for a made-up item that has run out.
  const drawn = drawFor(state, locationId, args.bill.lines);

  const invoice: SavedInvoice = {
    id: uid(invoiceNo),
    invoiceNo,
    seq: series !== null ? state.nextSeqByDevice?.[series.key] ?? 1 : state.nextSeqByStore[storeId] ?? 1,
    storeId,
    eventTime: at,
    mode: args.mode,
    partyId: args.partyId,
    staffId: args.staffId,
    staffName: args.staffName,
    lines: args.bill.lines.map((l, n) => ({
      itemId: l.entry.item.id, name: l.entry.item.name, sku: l.entry.item.sku,
      qty: l.entry.qty, rateBp: l.rate, tier: l.tier,
      unitPricePaise: l.unitPrice.toString(),
      discountPaise: l.discount.toString(),
      taxablePaise: l.taxable.toString(),
      taxPaise: l.tax.toString(),
      grossPaise: l.gross.toString(),
      costPaise: costOfLine(state, l, drawn[n] ?? []).toString(),
      hsn: l.entry.item.hsn,
      // Only where it says something the line does not: a made-up item that
      // came out of its parts.
      ...(isPlainDraw(l.entry.item.id, l.entry.qty, drawn[n] ?? [])
        ? {}
        : { taken: drawn[n] ?? [] }),
    })),
    subtotalPaise: args.bill.totals.subtotal.toString(),
    discountPaise: args.bill.totals.discount.toString(),
    taxablePaise: args.bill.totals.taxable.toString(),
    taxPaise: args.bill.totals.tax.toString(),
    roundOffPaise: args.bill.totals.roundOff.toString(),
    totalPaise: args.bill.totals.total.toString(),
    tenders: args.tenders.map((t) => ({ method: t.method, amountPaise: t.amount.toString() })),
    ...(args.source !== undefined ? { source: args.source } : {}),
    onCredit: creditTender !== undefined,
    ...(args.replaces ? { replaces: args.replaces } : {}),
  };

  // Billed at a store; deducted from that store's location. A line made up
  // out of parts writes one movement per part, each naming the item it went
  // into, so the ledger reads as what happened rather than as a mystery.
  const moves: StockMove[] = args.bill.lines.flatMap((l, n) => {
    const taken = drawn[n] ?? [{ itemId: l.entry.item.id, qty: l.entry.qty }];
    const plain = isPlainDraw(l.entry.item.id, l.entry.qty, taken);
    return taken.map((t): StockMove => ({
      itemId: t.itemId, delta: -t.qty, locationId,
      reason: 'SALE' as const, at, ref: invoiceNo,
      ...(plain || t.itemId === l.entry.item.id ? {} : { note: `for ${l.entry.item.sku}` }),
    }));
  });

  const khata: KhataEntry[] =
    creditTender && args.partyId
      ? [{
          id: uid('k'), partyId: args.partyId, direction: 'DEBIT' as const,
          amountPaise: creditTender.amount.toString(), note: 'Credit sale',
          eventTime: at, refInvoiceNo: invoiceNo,
        }]
      : [];

  const posted = appendKhata(appendMoves(state, moves), khata);
  return {
    invoice,
    state: {
      ...posted,
      ...(series !== null
        ? { nextSeqByDevice: { ...state.nextSeqByDevice, [series.key]: (state.nextSeqByDevice?.[series.key] ?? 1) + 1 } }
        : { nextSeqByStore: { ...state.nextSeqByStore, [storeId]: (state.nextSeqByStore[storeId] ?? 1) + 1 } }),
      invoices: [invoice, ...state.invoices],
    },
  };
}

/** The cancellation that replaced this bill, if any. */
export function cancellationOf(state: AppState, invoiceId: string): Cancellation | undefined {
  return (state.cancellations ?? []).find((c) => c.invoiceId === invoiceId);
}

/**
 * Bills that still count: every issued bill that has not been cancelled.
 *
 * Every total — sales, P&L, dashboard, exports — must read this, not
 * `state.invoices`. A replaced bill and its replacement are both in the books;
 * summing both would count the sale twice.
 */
export function activeInvoices(state: AppState): readonly SavedInvoice[] {
  const cancelled = new Set((state.cancellations ?? []).map((c) => c.invoiceId));
  return cancelled.size === 0 ? state.invoices : state.invoices.filter((i) => !cancelled.has(i.id));
}

export interface EditArgs extends CommitArgs {
  /** The bill being corrected. */
  readonly originalId: string;
  readonly reason: string;
}

export interface WithdrawArgs {
  readonly invoiceId: string;
  readonly reason: string;
  readonly staffId: string;
  readonly staffName: string;
}

/**
 * Take a bill out of the books.
 *
 * What a shopkeeper means by "delete this bill": it should stop counting. It
 * leaves the sale list, the P&L, the dashboard, the day's takings and the
 * money plan, because every one of those reads `activeInvoices` and this puts
 * a cancellation against it.
 *
 * What it is NOT is a delete. The invoice row stays exactly as it was issued,
 * its number is never reused, and the cancellation records who withdrew it,
 * when and why. A shop that can make a sale disappear without trace is a shop
 * that cannot prove anything about its own books — and the one thing the
 * owner will eventually need from this software is proof.
 *
 * Everything the bill did is undone the way every correction here is undone:
 * by appending the opposite, never by editing what happened. Stock goes back
 * through CANCELLATION movements — the parts, for a made-up item that was
 * sold out of its parts — and udhaar comes off through a reversing entry.
 *
 * This is `commitEdit` without the replacement, and deliberately shares its
 * reversal so the two can never drift into undoing different things.
 */
/**
 * Why this bill cannot be taken out of the books, or null when it can.
 *
 * Asked before the press, so the screen can say why rather than look like it
 * ignored the tap. `withdrawInvoice` checks the same things again against the
 * state it actually writes to, because between the question and the answer
 * another device may have got there first.
 */
export function whyWithdrawBlocked(state: AppState, invoiceId: string): string | null {
  const invoice = state.invoices.find((i) => i.id === invoiceId);
  if (invoice === undefined) return 'That bill could not be found.';
  const already = cancellationOf(state, invoice.id);
  if (already === undefined) return null;
  return already.replacedByNo === undefined
    ? `Bill ${invoice.invoiceNo} is already out of the books.`
    : `Bill ${invoice.invoiceNo} was already replaced by ${already.replacedByNo}.`;
}

export function withdrawInvoice(
  state: AppState, args: WithdrawArgs,
): { state: AppState; cancellation: Cancellation } {
  const invoice = state.invoices.find((i) => i.id === args.invoiceId);
  if (invoice === undefined) throw new Error('That bill could not be found.');
  const already = cancellationOf(state, invoice.id);
  if (already !== undefined) {
    throw new Error(already.replacedByNo === undefined
      ? `Bill ${invoice.invoiceNo} is already out of the books.`
      : `Bill ${invoice.invoiceNo} was already replaced by ${already.replacedByNo}.`);
  }

  const at = new Date().toISOString();
  const reversed = reverseInvoiceEffects(state, invoice, at);

  const cancellation: Cancellation = {
    id: uid('c'),
    invoiceId: invoice.id, invoiceNo: invoice.invoiceNo,
    reason: args.reason, at, staffId: args.staffId, staffName: args.staffName,
  };

  return {
    cancellation,
    state: {
      ...reversed,
      // Withdrawing another store's bill must not move this till.
      currentStoreId: state.currentStoreId,
      cancellations: [...(state.cancellations ?? []), cancellation],
    },
  };
}

/**
 * Put back what a bill took: its stock, and any udhaar it put on the khata.
 *
 * Shared by the two ways a bill leaves the books — a correction and a
 * withdrawal — because they undo exactly the same things and a second copy
 * would eventually undo a different set.
 */
function reverseInvoiceEffects(state: AppState, invoice: SavedInvoice, at: string): AppState {
  const locationId = locationOfStore(state, invoice.storeId);

  /*
   * Exactly what that bill took, not what the recipe says today.
   *
   * A made-up item sold out of its parts must give the PARTS back; a recipe
   * edited since would give back the wrong things, and a bill written before
   * product mapping existed carries no `taken` and is simply its own line.
   */
  const stockBack: StockMove[] = invoice.lines.flatMap((l) =>
    (l.taken ?? [{ itemId: l.itemId, qty: l.qty }]).map((t): StockMove => ({
      itemId: t.itemId, delta: t.qty, locationId,
      reason: 'CANCELLATION' as const, at, ref: invoice.invoiceNo,
      ...(t.itemId === l.itemId ? {} : { note: `for ${l.sku}` }),
    })));

  const credit = invoice.tenders.find((t) => t.method === 'CREDIT');
  const khataBack: KhataEntry[] = credit !== undefined && invoice.partyId !== null
    ? [{
        id: uid('k-cancel'), partyId: invoice.partyId, direction: 'CREDIT' as const,
        amountPaise: credit.amountPaise, note: `Bill ${invoice.invoiceNo} cancelled`,
        eventTime: at, refInvoiceNo: invoice.invoiceNo,
      }]
    : [];

  // Through appendMoves/appendKhata so the stored balances move with the rows.
  return appendKhata(appendMoves(state, stockBack), khataBack);
}

/**
 * "Edit bill": cancel the original and issue a corrected replacement, as one
 * state change.
 *
 * Nothing that exists is modified. The original invoice is left exactly as it
 * was handed to the customer. Its stock comes back through CANCELLATION
 * movements and any udhar it put on the khata comes off through a reversing
 * CREDIT entry — the same way every correction in these books works — and the
 * replacement is an ordinary new bill with its own number, at the ORIGINAL
 * bill's store, because money belongs to the store that made the sale.
 *
 * The replacement is the SAME SALE, corrected. So it keeps the original's
 * event time and the original's biller: the sale happened when it happened and
 * whoever rang it up rang it up, and a corrected bill that says otherwise
 * would move a Tuesday's takings to Thursday and put the wrong name — and now
 * the wrong signature — on the paper. What is new about the correction is on
 * the cancellation row: who made it, when, and why. It keeps its own number,
 * which Rule 46(b) requires and no amount of tidiness can borrow.
 */
export function commitEdit(
  state: AppState, args: EditArgs,
): { state: AppState; invoice: SavedInvoice; cancellation: Cancellation } {
  const original = state.invoices.find((i) => i.id === args.originalId);
  if (original === undefined) throw new Error('That bill could not be found.');
  const already = cancellationOf(state, original.id);
  if (already !== undefined) {
    throw new Error(`Bill ${original.invoiceNo} was already replaced by ${already.replacedByNo}.`);
  }

  const at = new Date().toISOString();

  // The same reversal a withdrawal does: stock back, udhaar off.
  const reversed: AppState = {
    ...reverseInvoiceEffects(state, original, at),
    currentStoreId: original.storeId,
  };

  const sale = commitSale(reversed, {
    ...args,
    // The sale's own time and its own biller, not the correction's.
    at: args.at ?? original.eventTime,
    staffId: original.staffId,
    ...(original.staffName === undefined ? {} : { staffName: original.staffName }),
    replaces: { id: original.id, invoiceNo: original.invoiceNo },
  });

  const cancellation: Cancellation = {
    id: uid('c'),
    invoiceId: original.id, invoiceNo: original.invoiceNo,
    replacedById: sale.invoice.id, replacedByNo: sale.invoice.invoiceNo,
    reason: args.reason, at, staffId: args.staffId, staffName: args.staffName,
  };

  return {
    invoice: sale.invoice,
    cancellation,
    state: {
      ...sale.state,
      // Editing a bill from another store must not move this till.
      currentStoreId: state.currentStoreId,
      cancellations: [...(state.cancellations ?? []), cancellation],
    },
  };
}

/**
 * A saved bill turned back into a cart, at the prices it was ACTUALLY billed
 * at — not today's. Correcting a quantity on last week's bill must not
 * silently reprice every other line.
 */
export function editSeed(state: AppState, invoice: SavedInvoice): {
  readonly entries: readonly CartEntry[];
  readonly mode: PriceMode;
  readonly partyId: string | null;
  readonly discount: BillDiscount;
  readonly roundOff: boolean;
} {
  const byId = new Map(state.items.map((i) => [i.id, i]));
  const entries = invoice.lines.map((l, n): CartEntry => {
    const now = byId.get(l.itemId);
    const unit = paise(BigInt(l.unitPricePaise));
    const wholesale = l.tier === 'WHOLESALE';
    return {
      lineId: `edit-${invoice.id}-${n}`,
      qty: l.qty,
      item: {
        id: l.itemId, sku: l.sku, name: l.name,
        unit: now?.unit ?? 'PCS', barcode: now?.barcode ?? '', category: now?.category ?? '',
        hsn: l.hsn ?? now?.hsn ?? '',
        rate: basisPoints(l.rateBp),
        cost: paise(l.qty > 0 ? BigInt(l.costPaise) / BigInt(l.qty) : 0n),
        // The billed price, whichever tier it came from: set as both, so the
        // same customer resolves to the same price either way.
        retail: unit,
        wholesale: wholesale ? unit : null,
        wholesaleMinQty: wholesale ? milliunits(1) : null,
        askAtBilling: false,
        imageKey: now?.imageKey ?? null,
      },
    };
  });
  return {
    entries,
    mode: invoice.mode,
    partyId: invoice.partyId,
    discount: invoice.discountPaise === '0'
      ? { kind: 'PERCENT', bp: basisPoints(0) }
      : { kind: 'AMOUNT', amount: paise(BigInt(invoice.discountPaise)) },
    roundOff: invoice.roundOffPaise !== '0',
  };
}

export function addKhataPayment(
  state: AppState, partyId: string, amount: Paise, account: MoneyAccount = 'CASH',
): AppState {
  return appendKhata(state, [
    {
      id: uid('k'), partyId, direction: 'CREDIT',
      amountPaise: amount.toString(), note: 'Payment received',
      eventTime: new Date().toISOString(), refInvoiceNo: null,
      account, storeId: state.currentStoreId,
    },
  ]);
}

/* -------------------------------------------------------------- party CRUD -- */

export interface NewParty {
  readonly name: string;
  readonly phone: string;
  readonly isWholesale: boolean;
  readonly address: string;
  readonly note: string;
}

/**
 * Phone is the identity here, as it is everywhere in this market. An existing
 * number returns the existing party rather than creating a duplicate — two rows
 * for one person means two khata balances, and the customer is told the wrong one.
 */
export function addParty(state: AppState, draft: NewParty): { state: AppState; party: Party } {
  const phone = draft.phone.trim();
  // The same phone at ANOTHER store is another store's customer, not this one.
  const existing = phone !== '' ? partiesFor(state, state.currentStoreId).find((p) => p.phone.trim() === phone) : undefined;
  if (existing) return { state, party: existing };

  const party: Party = {
    // `uid`, not `p-${Date.now()}`: two customers added inside one millisecond
    // took the same id, and a khata balance is keyed by it — one person's
    // udhar would have read against another's name. The same reasoning as the
    // item importer's ids, which learnt this first.
    id: uid('p'),
    name: draft.name.trim(),
    phone,
    isWholesale: draft.isWholesale,
    address: draft.address.trim(),
    note: draft.note.trim(),
    storeId: state.currentStoreId,
    updatedAt: stamp(),
  };
  return { state: { ...state, parties: [...state.parties, party] }, party };
}

export function updateParty(state: AppState, party: Party): AppState {
  const stamped: Party = { ...party, updatedAt: stamp() };
  return { ...state, parties: state.parties.map((p) => (p.id === party.id ? stamped : p)) };
}

/* --------------------------------------------------------------- item CRUD -- */

/**
 * How much history an item is carrying.
 *
 * Deciding whether an item can be removed outright, or only retired. A bill from
 * March names the item it sold; deleting the row would leave that bill pointing
 * at nothing and quietly change what the category report says about March.
 */
export function itemUsage(state: AppState, itemId: string): {
  readonly billedLines: number;
  readonly stockMovements: number;
  readonly onHand: number;
} {
  const billedLines = state.invoices.reduce(
    (n, inv) => n + inv.lines.filter((l) => l.itemId === itemId).length, 0);
  const rows = state.stock.filter((m) => m.itemId === itemId);
  return {
    billedLines,
    stockMovements: rows.length,
    onHand: rows.reduce((n, m) => n + m.delta, 0),
  };
}

/**
 * Retire an item: it disappears from billing and stays in every past bill.
 *
 * This is what "delete" means for anything that has ever been sold, and it is
 * the safe default. `itemForStore` already returns null for an inactive item, so
 * nothing else has to know.
 */
export function archiveItem(state: AppState, itemId: string): AppState {
  return {
    ...state,
    items: state.items.map((i) => (i.id === itemId ? { ...i, active: false, updatedAt: stamp() } : i)),
  };
}

/** Bring a retired item back. */
export function restoreItem(state: AppState, itemId: string): AppState {
  return {
    ...state,
    items: state.items.map((i) => (i.id === itemId ? { ...i, active: true, updatedAt: stamp() } : i)),
  };
}

/**
 * Remove an item and everything that only exists because of it.
 *
 * Refuses when the item appears on any bill — that is not squeamishness, it is
 * that an invoice is an append-only record and a report reads item categories
 * live, so removing the row rewrites history in two places at once. Retire it
 * instead.
 */
export function deleteItem(state: AppState, itemId: string): AppState {
  if (itemUsage(state, itemId).billedLines > 0) return archiveItem(state, itemId);
  // The one place a ledger SHRINKS, so it is the one place the balance cannot
  // be folded forward — it has to lose the same rows. Only ever reached for an
  // item with no bills. Remembered as a tombstone so a device that has not heard
  // about the deletion cannot merge the item back.
  return withTombstone({
    ...state,
    items: state.items.filter((i) => i.id !== itemId),
    storeItems: state.storeItems.filter((o) => o.itemId !== itemId),
    stock: state.stock.filter((m) => m.itemId !== itemId),
    balances: forgetItem(state.balances, itemId),
  }, { kind: 'item', id: itemId, at: stamp() });
}

export function upsertItem(
  state: AppState, input: StoredItem, openingQty: number, locationId: string,
): AppState {
  const prev = state.items.find((i) => i.id === input.id);
  const exists = prev !== undefined;
  // A new item goes on the list of the pool it was made in. An edit keeps the
  // listing it had — the editor's copy may predate a listing another device added.
  const listing = exists ? prev.locationIds : [locationId];
  const { locationIds: _ignored, ...fields } = input;
  const item: StoredItem = { ...fields, ...(listing !== undefined ? { locationIds: listing } : {}), updatedAt: stamp() };
  const items = exists
    ? state.items.map((i) => (i.id === item.id ? item : i))
    : [...state.items, item];

  // A new item's opening quantity is a ledger movement, not a column.
  const opening: StockMove[] = exists || openingQty === 0 ? [] : [{
    itemId: item.id, delta: openingQty, locationId, reason: 'OPENING' as const,
    at: new Date().toISOString(), ref: null,
  }];

  return appendMoves({ ...state, items }, opening);
}

/** One item's worth of a bulk import: the row, and the stock it opens with. */
export interface ItemImport {
  readonly item: StoredItem;
  /** Only ever non-zero for an item that is not in the catalogue yet. */
  readonly openingQty: number;
  /** What the file said this item costs and sells for on each marketplace. */
  readonly channelPrices?: readonly {
    readonly channel: string;
    readonly costPaise: string | null;
    readonly retailPaise: string | null;
  }[];
}

/**
 * Apply a whole imported file at once.
 *
 * Deliberately not a loop over `upsertItem`: several hundred rows would be
 * several hundred state versions, several hundred renders and several hundred
 * cloud saves, and a failure halfway would leave the catalogue in a state
 * nobody chose. One call, one new state, one save.
 */
export function importItems(
  state: AppState, rows: readonly ItemImport[], locationId: string,
): AppState {
  if (rows.length === 0) return state;

  const at = new Date().toISOString();
  const byId = new Map(state.items.map((i) => [i.id, i]));
  const opening: StockMove[] = [];
  const listed = listingOf(state);

  for (const { item, openingQty } of rows) {
    const prev = byId.get(item.id);
    const isNew = prev === undefined;
    // Importing into a store lists every row there. An item already on other
    // stores' lists stays on them too.
    const pools = isNew ? [locationId] : [...new Set([...listedPools(state, prev, listed), locationId])];
    byId.set(item.id, { ...item, locationIds: pools, updatedAt: at });
    if (isNew && openingQty !== 0) {
      opening.push({
        itemId: item.id, delta: openingQty, locationId,
        reason: 'OPENING', at, ref: null,
      });
    }
  }

  /*
   * Marketplace figures arrive with the row, and are written here rather than
   * by the caller: one import is one state change, and a half-applied import
   * that left the items in and the prices out would be worse than either.
   *
   * A blank column leaves what was already set alone — clearing a marketplace
   * figure is done in the item editor, not by omitting a column.
   */
  const prices = new Map((state.channelPrices ?? []).map((c) => [`${c.channel}|${c.itemId}`, c]));
  for (const row of rows) {
    for (const p of row.channelPrices ?? []) {
      const key = `${p.channel}|${row.item.id}`;
      const had = prices.get(key);
      prices.set(key, {
        channel: p.channel,
        itemId: row.item.id,
        costPaise: p.costPaise ?? had?.costPaise ?? null,
        retailPaise: p.retailPaise ?? had?.retailPaise ?? null,
        updatedAt: at,
      });
    }
  }

  return appendMoves({
    ...state,
    // Existing items keep their place in the list; new ones land at the end,
    // in file order, so the preview and the catalogue read the same way.
    items: [...byId.values()],
    ...(prices.size === 0 ? {} : { channelPrices: [...prices.values()] }),
  }, opening);
}

export function adjustStock(
  state: AppState, locationId: string, itemId: string, delta: number, note: string,
): AppState {
  if (delta === 0) return state;
  return appendMoves(state, [{
    itemId, delta, locationId, reason: 'ADJUSTMENT',
    at: new Date().toISOString(), ref: null, note,
  }]);
}

/* -------------------------------------------------------------- staff CRUD -- */
//
// Deliberately gone: upsertStaff and canDeactivate.
//
// People are server accounts now (`GET/POST/PATCH /api/staff`), not rows in this
// document — a local list could not authenticate anyone, and the "switch to"
// control beside it let anyone become anyone with no password. `state.staff` and
// `currentStaffId` survive only because they are in v8 documents already saved;
// nothing reads them for access, and a later migration should drop them.

export function saveSettings(state: AppState, settings: ShopSettings): AppState {
  return { ...state, settings: { ...settings, updatedAt: stamp() } };
}
