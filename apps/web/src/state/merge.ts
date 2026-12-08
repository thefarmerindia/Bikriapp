/**
 * Merge two copies of one shop: this device's, and the cloud's.
 *
 * Replaces "take the cloud copy and discard this device's changes", which was
 * the only way out of a conflict — and which lost any bill taken on the second
 * till. The owner's rule is that no data is deleted unless they name it, so
 * the merge is built to KEEP:
 *
 *   Ledgers — bills, khata entries, stock movements, cancellations — are
 *   append-only, so the merge keeps every entry either device has. They are
 *   combined as multisets on their full content, not on id alone: stock
 *   movements have no id, and one bill selling the same item on two lines
 *   writes two identical movements in the same millisecond. Keyed on content,
 *   an entry present twice on one side and once on the other is kept twice.
 *
 *   Records — items, customers, stores, stock locations, per-store prices,
 *   expenses, settings, devices — can be edited, so when both devices changed
 *   the same record the newer edit wins and the other version is set aside in
 *   `recovered`, never dropped. A tie goes to the cloud. Expenses are here, not
 *   with the ledgers, because renaming a category rewrites existing expenses;
 *   as a ledger that would have kept both spellings and counted the expense
 *   twice.
 *
 *   Deletions the owner asked for leave a tombstone. A record is dropped only if
 *   its tombstone is at least as new as its last edit — so deleting on one till
 *   removes it everywhere, but editing it on another till after the deletion
 *   brings it back rather than losing that edit.
 *
 * The result is canonical: ledgers are sorted into a fixed order, and records
 * keep the cloud's order with new ones after. So merging the same two copies
 * always gives the same document, and a device whose copy already matches the
 * cloud reports nothing to upload — two tills do not ping-pong saves.
 *
 * Per-device fields — which store this till is on — always stay local.
 */

import { replayBalances } from './balances';
import type { MoneyEntry, MoneyPlan } from './money';
import type { SkuAlias } from './salesImport';
import type { ChannelPrice, Recipe } from './store';
import type {
  AppState, Cancellation, Device, Expense, KhataEntry, Party, Recovered, SavedInvoice,
  StaffMember, StockLocation, StockMove, Store, StoredItem, StoreItemOverride, Tombstone,
} from './store';

/** JSON with sorted keys, so equal content always compares equal. */
export function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).filter((k) => obj[k] !== undefined).sort()
    .map((k) => `${JSON.stringify(k)}:${stable(obj[k])}`).join(',')}}`;
}

/** FNV-1a, hex. Only for stable ids of set-aside versions; not security. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const ts = (x: string | undefined): string => x ?? '';

/** When a record was last edited. A record that never carried one (legacy staff) was never edited. */
const editedAt = (r: object): string => ts((r as { readonly updatedAt?: string }).updatedAt);

interface Ctx {
  readonly at: string;
  readonly setAside: Recovered[];
  readonly tombs: ReadonlyMap<string, string>;
}

function setAside(ctx: Ctx, kind: string, recordId: string, reason: string, value: unknown): void {
  ctx.setAside.push({
    // Deterministic, so merging the same clash twice does not record it twice.
    id: `r-${hash(`${kind}|${recordId}|${stable(value)}`)}`,
    at: ctx.at, kind, recordId, reason, value,
  });
}

const CLASH = 'Changed on two devices before they synced. The newer change was kept; this is the other one.';

function records<T extends object>(
  ctx: Ctx, kind: string, local: readonly T[], cloud: readonly T[],
  keyOf: (r: T) => string, tombKind: Tombstone['kind'] | null,
): T[] {
  const L = new Map(local.map((r) => [keyOf(r), r] as const));
  const C = new Map(cloud.map((r) => [keyOf(r), r] as const));
  const keys = [...C.keys(), ...[...L.keys()].filter((k) => !C.has(k))];
  const out: T[] = [];
  for (const key of keys) {
    const l = L.get(key);
    const c = C.get(key);
    let win: T;
    if (l !== undefined && c !== undefined && stable(l) !== stable(c)) {
      const localNewer = editedAt(l) > editedAt(c);
      win = localNewer ? l : c;
      setAside(ctx, kind, key, CLASH, localNewer ? c : l);
    } else {
      win = (c ?? l) as T;
    }
    if (tombKind !== null) {
      const dead = ctx.tombs.get(`${tombKind}|${key}`);
      if (dead !== undefined && dead >= editedAt(win)) continue;
    }
    out.push(win);
  }
  return out;
}

/** Every entry either side holds, each as many times as the side holding it most. */
function multiset<T>(local: readonly T[], cloud: readonly T[]): T[] {
  const inCloud = new Map<string, number>();
  for (const r of cloud) inCloud.set(stable(r), (inCloud.get(stable(r)) ?? 0) + 1);
  const out = [...cloud];
  const seenLocal = new Map<string, number>();
  for (const r of local) {
    const k = stable(r);
    const n = (seenLocal.get(k) ?? 0) + 1;
    seenLocal.set(k, n);
    if (n > (inCloud.get(k) ?? 0)) out.push(r);
  }
  return out;
}

/**
 * Sort by a time field; entries with the same time keep the order they arrived
 * in, cloud's first.
 *
 * Ties are common, not rare — every line of one bill shares a timestamp. The
 * first version broke ties by content, which reordered the cloud's own entries
 * on every merge, so a device with nothing new still looked changed and
 * uploaded. Keeping arrival order means a merge that adds nothing reproduces
 * the cloud copy exactly.
 */
function byTime<T>(rows: T[], timeOf: (r: T) => string, newestFirst: boolean): T[] {
  return rows
    .map((r, i) => ({ r, t: timeOf(r), i }))
    .sort((a, b) => (a.t !== b.t ? (a.t < b.t ? -1 : 1) * (newestFirst ? -1 : 1) : a.i - b.i))
    .map(({ r }) => r);
}

function maxCounters(
  a: Readonly<Record<string, number>> | undefined, b: Readonly<Record<string, number>> | undefined,
): Record<string, number> {
  const out: Record<string, number> = { ...(b ?? {}) };
  for (const [k, v] of Object.entries(a ?? {})) out[k] = Math.max(out[k] ?? 0, v);
  return out;
}

export interface MergeResult {
  readonly state: AppState;
  /** Versions set aside by this merge. Also already appended to `state.recovered`. */
  readonly setAside: readonly Recovered[];
  /** The merged shop differs from the cloud copy and must be uploaded. */
  readonly changedFromCloud: boolean;
}

export function mergeStates(local: AppState, cloud: AppState, at = new Date().toISOString()): MergeResult {
  // Tombstones first: every other decision reads them.
  const tombMap = new Map<string, Tombstone>();
  for (const t of [...(cloud.tombstones ?? []), ...(local.tombstones ?? [])]) {
    const key = `${t.kind}|${t.id}`;
    const prev = tombMap.get(key);
    if (prev === undefined || t.at > prev.at) tombMap.set(key, t);
  }
  const tombstones = byTime([...tombMap.values()], (t) => t.at, false);
  const ctx: Ctx = {
    at, setAside: [],
    tombs: new Map([...tombMap.entries()].map(([k, t]) => [k, t.at])),
  };

  const items = records<StoredItem>(ctx, 'item', local.items, cloud.items, (i) => i.id, 'item');
  const liveItems = new Set(items.map((i) => i.id));
  // A deleted item takes its stock rows and per-store prices with it — the same
  // thing deleteItem does on the device where the owner pressed Delete.
  const deletedItem = (itemId: string) => !liveItems.has(itemId) && tombMap.has(`item|${itemId}`);

  const parties = records<Party>(ctx, 'party', local.parties, cloud.parties, (p) => p.id, null);
  const stores = records<Store>(ctx, 'store', local.stores, cloud.stores, (s) => s.id, null);
  const stockLocations = records<StockLocation>(ctx, 'location', local.stockLocations, cloud.stockLocations, (l) => l.id, null);
  const storeItems = records<StoreItemOverride>(
    ctx, 'storeItem', local.storeItems, cloud.storeItems, (o) => `${o.storeId}:${o.itemId}`, 'storeItem',
  ).filter((o) => !deletedItem(o.itemId));
  const expenses = byTime(
    records<Expense>(ctx, 'expense', local.expenses, cloud.expenses, (e) => e.id, 'expense'),
    (e) => e.at, true,
  );
  const staff = records<StaffMember>(ctx, 'staff', local.staff, cloud.staff, (s) => s.id, null);

  let settings = cloud.settings;
  if (stable(local.settings) !== stable(cloud.settings)) {
    const localNewer = ts(local.settings.updatedAt) > ts(cloud.settings.updatedAt);
    settings = localNewer ? local.settings : cloud.settings;
    setAside(ctx, 'settings', 'settings', CLASH, localNewer ? cloud.settings : local.settings);
  }

  const invoices = byTime(multiset<SavedInvoice>(local.invoices, cloud.invoices), (i) => i.eventTime, true);
  const khata = byTime(multiset<KhataEntry>(local.khata, cloud.khata), (k) => k.eventTime, false);
  const stock = byTime(
    multiset<StockMove>(local.stock, cloud.stock).filter((m) => !deletedItem(m.itemId)),
    (m) => m.at, false,
  );
  // Money entries are a ledger like khata: every row from either device is kept.
  const money = byTime(multiset<MoneyEntry>(local.money ?? [], cloud.money ?? []), (m) => m.eventTime, false);
  // One plan per store; two devices editing it at once keep the newer and set the other aside.
  const moneyPlans = records<MoneyPlan>(ctx, 'moneyPlan', local.moneyPlans ?? [], cloud.moneyPlans ?? [], (p) => p.storeId, null);
  // One row per marketplace per item; the newer edit wins, as any record does.
  const channelPrices = records<ChannelPrice>(ctx, 'channelPrice', local.channelPrices ?? [], cloud.channelPrices ?? [], (c) => `${c.channel}|${c.itemId}`, null);
  // One recipe per made-up item; the newer edit wins, as any record does.
  const recipes = records<Recipe>(ctx, 'recipe', local.recipes ?? [], cloud.recipes ?? [], (r) => r.itemId, null);
  // One mapping per marketplace code; the newer edit wins, as any record does.
  const skuAliases = records<SkuAlias>(ctx, 'skuAlias', local.skuAliases ?? [], cloud.skuAliases ?? [], (a) => `${a.marketplace}|${a.sku}`, null);
  const cancellations = byTime(
    multiset<Cancellation>(local.cancellations ?? [], cloud.cancellations ?? []), (c) => c.at, false,
  );

  // Two different bills sharing a number can only come from two devices on one
  // series before per-device numbering. Both are real sales: keep both, and
  // say so where the owner will see it.
  //
  // Compared by CONTENT, not id. An id is the number plus a millisecond, so two
  // tills selling in the same millisecond produce two different bills with the
  // SAME id — the first version of this check keyed on id and missed exactly
  // the collision it was written for.
  const byNumber = new Map<string, Map<string, SavedInvoice>>();
  for (const inv of invoices) {
    const versions = byNumber.get(inv.invoiceNo) ?? new Map<string, SavedInvoice>();
    versions.set(stable(inv), inv);
    byNumber.set(inv.invoiceNo, versions);
  }
  for (const [no, versions] of byNumber) {
    if (versions.size > 1) {
      setAside(ctx, 'invoice-number', no,
        'Two different bills carry this number — issued on two devices at once. Both bills are kept.',
        [...versions.keys()].sort().map((k) => ({ id: versions.get(k)!.id, eventTime: versions.get(k)!.eventTime, totalPaise: versions.get(k)!.totalPaise })));
    }
  }

  // Devices: one letter per store. If two devices claimed the same letter, the
  // one registered first keeps it and the other is told to register again —
  // which it must do before billing, so no bill is issued on a clashing letter.
  const deviceRecords = records<Device>(ctx, 'device', local.devices ?? [], cloud.devices ?? [], (d) => d.id, null);
  const holder = new Map<string, Device>();
  const clashLosers = new Set<string>();
  for (const d of [...deviceRecords].sort((a, b) => (a.registeredAt === b.registeredAt ? (a.id < b.id ? -1 : 1) : a.registeredAt < b.registeredAt ? -1 : 1))) {
    if (d.letter === null) continue;
    const key = `${d.storeId}:${d.letter}`;
    if (holder.has(key)) clashLosers.add(d.id);
    else holder.set(key, d);
  }
  const devices = deviceRecords.map((d) => {
    if (!clashLosers.has(d.id)) return d;
    setAside(ctx, 'device', d.id, `Letter ${d.letter} was claimed by two devices at once. This device will get a new letter.`, d);
    return { ...d, letter: null, updatedAt: at };
  });

  const recoveredMap = new Map<string, Recovered>();
  for (const r of [...(cloud.recovered ?? []), ...(local.recovered ?? []), ...ctx.setAside]) {
    if (!recoveredMap.has(r.id)) recoveredMap.set(r.id, r);
  }
  const recovered = [...recoveredMap.values()];

  // The optional collections are written only when either copy has them or they
  // hold something. Writing empty ones into a document that never had them made
  // every merge look like a change, so a device with nothing new still uploaded
  // — two tills trading empty saves every few seconds.
  const optional = <K extends 'cancellations' | 'tombstones' | 'recovered' | 'devices' | 'nextSeqByDevice' | 'money' | 'moneyPlans' | 'skuAliases' | 'channelPrices' | 'recipes'>(
    key: K, value: NonNullable<AppState[K]>, empty: boolean,
  ): Partial<Pick<AppState, K>> =>
    (empty && local[key] === undefined && cloud[key] === undefined ? {} : { [key]: value } as Pick<AppState, K>);
  const nextSeqByDevice = maxCounters(local.nextSeqByDevice, cloud.nextSeqByDevice);

  const merged: AppState = {
    ...cloud,
    version: Math.max(local.version, cloud.version) as AppState['version'],
    settings,
    stores, stockLocations, storeItems, items, staff, parties, expenses,
    invoices, khata, stock,
    // Derived from the merged ledgers, never taken from either copy: each side's
    // balances only knew its own half of the rows.
    balances: replayBalances({ stock, khata }),
    ...optional('cancellations', cancellations, cancellations.length === 0),
    ...optional('money', money, money.length === 0),
    ...optional('moneyPlans', moneyPlans, moneyPlans.length === 0),
    ...optional('skuAliases', skuAliases, skuAliases.length === 0),
    ...optional('channelPrices', channelPrices, channelPrices.length === 0),
    ...optional('recipes', recipes, recipes.length === 0),
    ...optional('tombstones', tombstones, tombstones.length === 0),
    ...optional('recovered', recovered, recovered.length === 0),
    ...optional('devices', devices, devices.length === 0),
    ...optional('nextSeqByDevice', nextSeqByDevice, Object.keys(nextSeqByDevice).length === 0),
    nextSeqByStore: maxCounters(local.nextSeqByStore, cloud.nextSeqByStore),
    // Which store this till is billing at is this device's business alone.
    currentStoreId: local.currentStoreId,
    currentStaffId: local.currentStaffId,
  };

  // Ledgers compare as contents: two copies holding the same bills in a
  // different order are the same shop and must not trigger an upload.
  const asContents = (rows: readonly unknown[] | undefined) => (rows ?? []).map(stable).sort();
  const comparable = (s: AppState) => stable({
    ...s, currentStoreId: '', currentStaffId: '', balances: null,
    invoices: asContents(s.invoices), khata: asContents(s.khata), stock: asContents(s.stock),
    cancellations: asContents(s.cancellations), money: asContents(s.money), moneyPlans: s.moneyPlans ?? [], skuAliases: s.skuAliases ?? [], channelPrices: s.channelPrices ?? [], recipes: s.recipes ?? [], tombstones: s.tombstones ?? [], recovered: s.recovered ?? [],
    devices: s.devices ?? [], nextSeqByDevice: s.nextSeqByDevice ?? {},
  });
  const newAside = ctx.setAside.filter((r) => !(cloud.recovered ?? []).some((c) => c.id === r.id));
  return {
    state: merged,
    setAside: newAside,
    changedFromCloud: comparable(merged) !== comparable(cloud),
  };
}
