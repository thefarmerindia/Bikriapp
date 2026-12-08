import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api, type Plan, type PlanUsage, type SaveReply, type SubscriptionState } from '../lib/api';
import { mergeStates } from './merge';
import { fromStoreKeys } from '../lib/storeKey';
import { commitImport, rememberAlias, type ImportPlan } from './salesImport';
import {
  recordCount, recordPurchase, recordSimple, recordTransfer, reverseEntry, savePlan, startTracking,
  type MoneyAccount, type MoneyPlan, type PurchaseArgs, type Recorded,
} from './money';
import { Conflict, pullMerging, saveMerging, StillChanging, type SyncIO, type Synced } from './sync';
import { basisPoints, type BillDiscount, type Paise, type PriceMode } from '@myshop/domain';
import {
  addKhataPayment, addParty, adjustStock, balanceOf, commitSale, computeBill,
  itemForStore, listItemsAt, listingOf, partiesFor, loadState, locationOfStore, setStoreItemOverride, storeById, storesFor,
  storesSharing,
  addExpense, archiveItem, deleteItem, expensesUsing, importItems, itemUsage, itemsUsing, removeExpense,
  renameListEntry, restoreItem, saveLists,
  transferStock, upsertLocation, upsertStore, whyTransferBlocked,
  loadSyncMeta, reconcileCache, saveSyncMeta,
  type ShopLists, type TransferArgs,
  adoptDocument, isAppState, nextInvoiceNumber, ROLE_PRESETS, saveSettings, saveState, stockEverywhere, stockOf, upsertItem,
  setChannelPrice, setRecipe, sellableOf, assemble,
  updateParty, type AppState, type StockLocation, type Store, type StoreItemOverride, type CartEntry, type PaymentMethod, type Permission, type Role,
  type ItemImport, type NewParty, type Party, type PricedItem, type SavedInvoice, type ShopSettings,
  type StoredItem,
  commitEdit, editSeed, deviceSeries, registerDevice, restoreRecovered,
  whyWithdrawBlocked, withdrawInvoice,
} from './store';

/**
 * Who is signed in, straight from the session.
 *
 * This type deliberately mirrors the server's `Caller`. It used to omit
 * `storeIds`, so the app had nothing to narrow the store switcher with and
 * defaulted to "every store" — which handed a cashier pinned to one branch the
 * keys to all of them. A field the server sends and the client drops is not a
 * smaller type, it is a silent grant.
 */
export interface Identity {
  readonly userId: string;
  readonly orgId: string;
  readonly shopName: string;
  readonly name: string;
  readonly email: string;
  readonly role: string;
  readonly permissions: readonly string[];
  /** null means every store, including ones added later. */
  readonly storeIds: readonly string[] | null;
  /** The org's subscription tier, from the session. Updated by every sync. */
  readonly planId: string;
}

export type SyncStatus =
  | 'loading' | 'saved' | 'saving' | 'offline' | 'error' | 'conflict' | 'too-big'
  /** Today's bill allowance is spent. Resets at midnight. */
  | 'limit'
  /** The subscription has ended. Only a renewal clears this, not midnight. */
  | 'lapsed';

/** A save the server refused because the cloud moved on beneath this device. */
function conflicted(e: unknown): boolean {
  return e instanceof ApiError && (e.status === 409 || e.status === 428);
}

/**
 * This browser's device id, created once and kept in localStorage. It decides
 * which letter this device bills on (SHR1A), so it must survive reloads; if
 * storage is unavailable the id lasts for the session, and the device simply
 * registers again next time.
 */
function thisDeviceId(): string {
  try {
    const existing = localStorage.getItem('myshop.device');
    if (existing !== null && existing !== '') return existing;
    const id = `d-${crypto.randomUUID()}`;
    localStorage.setItem('myshop.device', id);
    return id;
  } catch {
    return `d-${Math.random().toString(16).slice(2)}`;
  }
}

/** "Chrome on Android" — only so an owner can tell devices apart in a list. */
function deviceLabel(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'device';
  return `${browser} on ${os}`;
}

/** Unique per cart line. Never persisted — a bill is rebuilt from its lines. */
let lineSeq = 0;
const newLineId = () => `l${(lineSeq += 1)}`;

export function useApp(identity: Identity) {
  const { orgId, shopName } = identity;
  // Seeded from the cache so the first paint is instant; the cloud then wins.
  const [state, setState] = useState<AppState>(() => loadState(orgId, shopName));
  const [sync, setSync] = useState<SyncStatus>('loading');
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  /**
   * How big the shop's one document has become, and whether that is close to the
   * point where it can no longer be saved at all.
   *
   * Surfaced rather than hidden because the failure it precedes is the worst kind:
   * billing carries on from the cache and nothing reaches the cloud. A shop must
   * hear about that with months to spare, not on the day it stops.
   */
  /**
   * Where the shop stands against today's bill allowance, as the SERVER counts
   * it (bundled into every state reply). The client never decides the limit —
   * it only stops offering a sale the server would refuse.
   */
  const [plan, setPlan] = useState<PlanUsage | null>(null);
  const [subscription, setSubscription] = useState<SubscriptionState | null>(null);
  /** The tiers on sale. null until the plan screen asks; usage comes from sync. */
  const [plans, setPlans] = useState<readonly Plan[] | null>(null);
  /** Skips the save that would otherwise fire from adopting the cloud copy. */
  const hydrating = useRef(true);
  /**
   * Saving is disabled until a read has SUCCEEDED.
   *
   * Without this a failed load leaves the app holding whatever the cache had —
   * possibly nothing — and the next write destroys the cloud record. Which is
   * exactly what happened: a shape mismatch made every load look empty, and the
   * app cheerfully saved that over twelve items. Never write before you have read.
   */
  const mayWrite = useRef(false);
  /**
   * The revision this device last read or wrote.
   *
   * Every save is conditional on it. If the cloud has moved on — another device
   * saved — the server refuses rather than letting this device flatten work it
   * never saw.
   */
  const rev = useRef<string>('empty');
  const timer = useRef<number | null>(null);
  /** Latest sync status for the retry timer, which must not re-read React state. */
  const syncRef = useRef<SyncStatus>('loading');
  /** Guards against two saves racing the same revision (retry + write-through). */
  const inFlight = useRef(false);
  /** Latest state for the reconnect handler, which is registered once. */
  const stateRef = useRef<AppState>(state);
  /*
   * Keep stateRef current BEFORE any effect runs. It used to be updated only in
   * the write-through effect, which is declared after the effects and saves that
   * read it — so they saw the shop as it was one render ago. Measured, in the
   * hook's own tests: a device registering on first open never uploaded it, and
   * a reconnect uploaded the pre-merge copy, deleting another device's bill from
   * the cloud while this device believed it was in sync. A layout effect runs
   * before every useEffect of the same commit.
   */
  useLayoutEffect(() => { stateRef.current = state; }, [state]);
  /**
   * The exact shop object this hook adopted from a save or pull. The write-through
   * effect skips marking THAT object as a fresh edit — compared by identity, so a
   * real edit landing in the same render is never skipped by mistake.
   */
  const adopted = useRef<AppState | null>(null);
  /** A save was asked for while one was running; run it when that one ends. */
  const pushAgain = useRef(false);
  /** The last successful save's reply, for plan usage and document size. */
  const lastSave = useRef<SaveReply | null>(null);
  const deviceId = useMemo(() => thisDeviceId(), []);
  /** True once the cloud copy has been read, so writing and registering are safe. */
  const [cloudReady, setCloudReady] = useState(false);
  /** This device's series key (`st1:A`) as the cloud has confirmed holding it. */
  const [confirmedSeries, setConfirmedSeries] = useState<string | null>(null);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  /** Said once after a merge brought in, or set aside, another device's changes. */
  const [mergeNotice, setMergeNotice] = useState<string | null>(null);
  const [entries, setEntries] = useState<readonly CartEntry[]>([]);
  const [mode, setMode] = useState<PriceMode>(state.settings.defaultPriceMode);
  /** Bill discount: a percent of the bill or a flat amount. Session-only. */
  const [discount, setDiscount] = useState<BillDiscount>({ kind: 'PERCENT', bp: basisPoints(0) });
  /** Round the total to the nearest rupee, or charge the exact paise. Session-only. */
  const [roundOff, setRoundOff] = useState<boolean>(true);
  /**
   * The bill being corrected, while its lines sit in the cart. Saving then
   * cancels it and issues the replacement (commitEdit) instead of a fresh sale.
   */
  const [editing, setEditing] = useState<SavedInvoice | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [partyId, setPartyId] = useState<string | null>(null);

  /** Latest status for guards that must not depend on a re-render. */
  useEffect(() => { syncRef.current = sync; }, [sync]);

  /** Talks to the server in the shape the sync engine (sync.ts) expects. */
  const io = useMemo<SyncIO>(() => ({
    put: async (doc, r) => {
      try {
        const out = await api.putState(doc, r);
        lastSave.current = out;
        return { rev: out.rev };
      } catch (e) {
        if (e instanceof ApiError && (e.status === 409 || e.status === 428)) {
          const body = e.body as { rev?: string; state?: unknown } | null;
          throw new Conflict(body?.rev ?? '', body?.state ?? null);
        }
        throw e;
      }
    },
    get: async () => {
      const r = await api.getState();
      return { rev: r.rev, state: r.state };
    },
    rev: async () => (await api.getRev()).rev,
    stash: async (doc) => { await api.stash(doc); },
  }), []);

  /**
   * Take in the result of a save or pull.
   *
   * The shop may have been edited while the network call was out. Those edits
   * are merged into the result, never overwritten by it; if they add anything
   * the cloud lacks, the caller is told to save again.
   */
  const applySynced = useCallback((result: Synced, sent: AppState): boolean => {
    rev.current = result.rev;
    const latest = stateRef.current;
    let next = result.state;
    let stillAhead = false;
    if (latest !== sent) {
      const m = mergeStates(latest, result.state);
      next = m.state;
      stillAhead = m.changedFromCloud;
    }
    if (next !== latest) {
      adopted.current = next;
      stateRef.current = next;
      setState(next);
    }
    saveSyncMeta(orgId, { rev: result.rev, dirty: stillAhead, updatedAt: new Date().toISOString() });
    // The cloud now holds result.state's devices: this device's letter is safe to bill on.
    setConfirmedSeries(deviceSeries(result.state, deviceId, latest.currentStoreId)?.key ?? null);
    if (result.setAside.length > 0) {
      setMergeNotice(
        `Brought in changes from another device. ${result.setAside.length} change${result.setAside.length === 1 ? ' was' : 's were'} `
        + 'made on two devices at once; the newer was kept and the other saved in Manage → Recovered. Nothing was lost.',
      );
    }
    return stillAhead;
  }, [orgId, deviceId]);

  /**
   * The one place a save leaves this device.
   *
   * If another device saved first, the server refuses — and instead of offering
   * to discard this device's work, the sync engine keeps a copy on the server,
   * merges, and saves the merge. Every other failure keeps the change in the
   * local cache; a refused save is never a lost one.
   */
  const pushNow = useCallback(async (): Promise<void> => {
    if (inFlight.current) { pushAgain.current = true; return; }
    if (syncRef.current === 'too-big' || syncRef.current === 'limit') return;
    inFlight.current = true;
    setSync('saving');
    const sent = stateRef.current;
    let ok = false;
    try {
      const result = await saveMerging(io, sent, rev.current);
      const stillAhead = applySynced(result, sent);
      if (lastSave.current !== null) setPlan(lastSave.current.plan);
      setSync('saved');
      setLastSaved(new Date());
      ok = true;
      if (stillAhead) pushAgain.current = true;
    } catch (e) {
      if (e instanceof StillChanging) { setSync('error'); return; }
      if (e instanceof ApiError && e.status === 413) { setSync('too-big'); return; }
      if (e instanceof ApiError && e.status === 402) {
        /*
         * The document was NOT touched either way — the change is safe in this
         * device's cache. Stop auto-retrying; only a person makes the save
         * acceptable again.
         *
         * Two different things arrive as 402 and must not be told as one. A
         * spent daily allowance clears itself at midnight; an ended
         * subscription does not, and saying "resets at midnight" to a shop
         * whose subscription lapsed would be a promise that never comes true.
         */
        const body = e.body as { plan?: PlanUsage; subscription?: SubscriptionState } | null;
        if (body?.plan) setPlan(body.plan);
        if (body?.subscription) setSubscription(body.subscription);
        setSync(body?.subscription?.mayAddBills === false ? 'lapsed' : 'limit');
        return;
      }
      setSync(e instanceof ApiError && e.status === 0 ? 'offline' : 'error');
    } finally {
      inFlight.current = false;
      if (ok && pushAgain.current) { pushAgain.current = false; void pushRef.current(); } else if (!ok) pushAgain.current = false;
    }
  }, [io, applySynced]);
  const pushRef = useRef(pushNow);
  useEffect(() => { pushRef.current = pushNow; });

  /**
   * Read the cloud, then decide — using the persisted sync meta (store.ts) —
   * whether the cloud, the cache or neither wins.
   *
   * This is where the reload-offline gap closes. The old code looked at the
   * cloud copy, saw an older document, and adopted it over the cache that held
   * that morning's offline sales. Now the device knows whether its cache sits on
   * top of the same revision the cloud still contains (keep-local — upload it)
   * or whether the cloud moved while it was away (conflict — touch neither).
   */
  const readAndReconcile = useCallback(async (): Promise<void> => {
    try {
      const res = await api.getState();
      const meta = loadSyncMeta(orgId);
      const decision = reconcileCache(meta, res.rev);
      // Through the same migration door as the local cache. This used to hand
      // the raw cloud document to setState, so a document written by an older
      // build was used at whatever shape it happened to have.
      const doc = adoptDocument(res.state as unknown);
      if (decision === 'adopt-cloud') {
        if (doc !== null) {
          setState(doc);
          saveSyncMeta(orgId, { rev: res.rev, dirty: false, updatedAt: new Date().toISOString() });
        } else if (res.state !== null && res.state !== undefined) {
          // Something is at that key but it is not a shop. Refusing to write
          // would be a deadlock — the corrupt document could never be replaced.
          // Overwrite it, but ONLY from a cache that is itself a valid shop.
          if (!isAppState(stateRef.current)) { setSync('error'); return; }
          console.warn('Replacing the invalid cloud copy with this device\'s data.');
        }
      } else if (decision === 'conflict') {
        // Both sides moved while this device was away. Keep every bill: stash
        // this device's copy, merge, and save the merge if it adds anything.
        rev.current = res.rev;
        setPlan(res.plan);
        mayWrite.current = true;
        setCloudReady(true);
        if (isAppState(doc)) {
          const local = stateRef.current;
          try { await api.stash(local); } catch { /* the device cache still holds it */ }
          const m = mergeStates(local, doc);
          adopted.current = m.state;
          // Before the save below reads it: save the MERGE, not the pre-merge copy.
          stateRef.current = m.state;
          setState(m.state);
          saveSyncMeta(orgId, { rev: res.rev, dirty: m.changedFromCloud, updatedAt: new Date().toISOString() });
          setConfirmedSeries(deviceSeries(doc, deviceId, local.currentStoreId)?.key ?? null);
          if (m.setAside.length > 0) {
            setMergeNotice('Brought in changes made on another device while this one was away. Nothing was lost; anything changed on both was saved in Manage → Recovered.');
          }
          setSync('saved');
          if (m.changedFromCloud) void pushRef.current();
          return;
        }
      }
      // adopt-cloud and keep-local both end here: safe to write against res.rev.
      rev.current = res.rev;
      setPlan(res.plan);
      mayWrite.current = true;
      setCloudReady(true);
      if (isAppState(doc)) setConfirmedSeries(deviceSeries(doc, deviceId, stateRef.current.currentStoreId)?.key ?? null);
      setSync('saved');
      if (decision === 'keep-local') {
        // The cache holds bills the cloud has never seen. Upload them now.
        void pushRef.current();
      }
    } catch (e) {
      // Offline is not an error state to a shop — it is Tuesday. The cache
      // carries them; writing stays DISABLED so the unread cloud copy is never
      // overwritten by what is only a cache (mayWrite stays false).
      setSync(e instanceof ApiError && e.status === 0 ? 'offline' : 'error');
    }
  }, [orgId]);

  /** Load from the cloud. The document there is the record; the cache is only
   * what lets the shop keep working when the line is down. */
  useEffect(() => {
    let cancelled = false;
    hydrating.current = true;
    void readAndReconcile()
      .finally(() => {
        if (cancelled) return;
        window.setTimeout(() => { hydrating.current = false; }, 0);
      });
    return () => { cancelled = true; };
  }, [orgId, readAndReconcile]);

  /**
   * Bring in what other devices saved, while this one is open.
   *
   * A HEAD-backed revision check every 20 seconds, and at once when the device
   * regains focus, becomes visible or reconnects. Unsaved local edits are merged
   * with the cloud's changes, not replaced. Skipped while a save is running or
   * queued, and while the tab is hidden.
   */
  const pullNow = useCallback(async (): Promise<void> => {
    if (!mayWrite.current || inFlight.current || timer.current !== null) return;
    if (syncRef.current === 'too-big' || syncRef.current === 'limit') return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    inFlight.current = true;
    const sent = stateRef.current;
    let again = false;
    try {
      const result = await pullMerging(io, sent, rev.current);
      if (result !== null) {
        again = applySynced(result, sent);
        if (result.uploaded && lastSave.current !== null) setPlan(lastSave.current.plan);
        setSync('saved');
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) setSync('offline');
    } finally {
      inFlight.current = false;
      if (again) void pushRef.current();
    }
  }, [io, applySynced]);
  const pullRef = useRef(pullNow);
  useEffect(() => { pullRef.current = pullNow; });

  /**
   * Back online, focused, or visible again: first finish any read that never
   * happened (never write over a cloud copy this device has not seen), then
   * retry a save that was interrupted, then look for other devices' changes.
   */
  useEffect(() => {
    const wake = () => {
      if (!mayWrite.current) { void readAndReconcile(); return; }
      if (syncRef.current === 'offline' || syncRef.current === 'error') { void pushRef.current(); return; }
      void pullRef.current();
    };
    const onVisible = () => { if (document.visibilityState === 'visible') wake(); };
    window.addEventListener('online', wake);
    window.addEventListener('focus', wake);
    document.addEventListener('visibilitychange', onVisible);
    const every = window.setInterval(wake, 20_000);
    return () => {
      window.removeEventListener('online', wake);
      window.removeEventListener('focus', wake);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(every);
    };
  }, [readAndReconcile]);

  /**
   * Give this device its own letter on the store it is billing at, once the
   * cloud has been read — and again if a clash with another device took it
   * away. Billing waits until the cloud confirms holding it (confirmedSeries).
   */
  useEffect(() => {
    if (!cloudReady) return;
    // The shop as committed in THIS render — kept current by the layout effect
    // above. Registering against a stale copy would save a shop missing whatever
    // the cloud just delivered.
    const s = stateRef.current;
    if (deviceSeries(s, deviceId, s.currentStoreId) !== null) { setDeviceError(null); return; }
    const r = registerDevice(s, { deviceId, storeId: s.currentStoreId, label: deviceLabel(), at: new Date().toISOString() });
    if ('error' in r) { setDeviceError(r.error); return; }
    setDeviceError(null);
    // Saved explicitly. Left to the write-through effect, a registration made
    // straight after load was skipped as part of hydrating and never uploaded —
    // so the device waited for a confirmation that could never come.
    adopted.current = r.state;
    stateRef.current = r.state;
    setState(r.state);
    saveSyncMeta(orgId, { ...loadSyncMeta(orgId), dirty: true, updatedAt: new Date().toISOString() });
    void pushRef.current();
  }, [cloudReady, state.currentStoreId, state.devices, deviceId, orgId]);

  /**
   * Write-through: the cache updates immediately so a reload never loses a bill,
   * and the cloud is written after a short pause so a burst of edits is one PUT.
   *
   * The dirty flag is set HERE, the moment a real edit lands — before the
   * upload is even attempted — so a tab that dies in the gap still knows on its
   * next load that the cache is ahead of the cloud. That is exactly what the
   * reconnect fix (reconcileCache) keyed on. Reading back the meta preserves the
   * cloud base revision the edit sits on.
   */
  useEffect(() => {
    stateRef.current = state;
    saveState(state, orgId);
    if (hydrating.current) return;
    // Adopted from a save or pull: that is the cloud's shop, not a new edit.
    if (adopted.current === state) { adopted.current = null; return; }
    if (syncRef.current === 'too-big') return;
    saveSyncMeta(orgId, {
      ...loadSyncMeta(orgId), dirty: true, updatedAt: new Date().toISOString(),
    });
    if (!mayWrite.current) return; // never write before reading — but it IS marked dirty
    if (timer.current !== null) window.clearTimeout(timer.current);
    setSync('saving');
    timer.current = window.setTimeout(() => { timer.current = null; void pushRef.current(); }, 700);
    return () => { if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null; } };
  }, [state, orgId]);

  /**
   * The catalogue AS THIS STORE SELLS IT: org items, with any per-store price or
   * availability override applied. A store that does not stock something simply
   * does not see it.
   */
  const catalogue: readonly PricedItem[] = useMemo(() => {
    // A store sells only what is on its own pool's product list (listingOf).
    const listed = listingOf(state);
    const pool = locationOfStore(state, state.currentStoreId);
    return state.items
      .filter((i) => listed(i, pool))
      .map((i) => itemForStore(state, state.currentStoreId, i))
      .filter((i): i is PricedItem => i !== null);
  }, [state]);

  const store = useMemo(
    () => storeById(state, state.currentStoreId) ?? state.stores[0],
    [state],
  );
  /** The stock pool this store bills from. */
  const locationId = useMemo(
    () => locationOfStore(state, state.currentStoreId),
    [state],
  );

  /**
   * The signed-in person, from the SERVER — not the local staff list.
   *
   * Permissions must follow the session: a new shop has an empty local staff list,
   * and deriving `can()` from it locked the owner out of their own billing screen.
   * The local list is for managing people; the session says who you are.
   */
  const staff = useMemo(
    () => ({
      id: identity.userId, name: identity.name, email: identity.email,
      role: (identity.role as Role), extra: identity.permissions as Permission[],
      // From the SESSION. This was hardcoded to null — "every store" — so a
      // cashier pinned to one branch was offered all of them in the switcher.
      // The server names stores by UUID (lib/storeKey); this shop names them st1…
      storeIds: fromStoreKeys(identity.storeIds, state.stores), active: true,
    }),
    [identity.userId, identity.name, identity.email, identity.role,
     identity.permissions, identity.storeIds, state.stores],
  );

  /**
   * Someone who may open only some stores always lands in one of them.
   *
   * Which store is open is kept per device, and the shop document remembers the
   * last one used — often a store this person is not allowed in. They were
   * shown that store's data until they switched.
   */
  useEffect(() => {
    if (staff.storeIds === null) return;
    const allowed = storesFor(state, staff);
    if (allowed.length === 0 || allowed.some((st) => st.id === state.currentStoreId)) return;
    setState((s) => ({ ...s, currentStoreId: allowed[0]!.id }));
  }, [staff, state.stores, state.currentStoreId]); // eslint-disable-line react-hooks/exhaustive-deps

  const perms = useMemo(() => {
    const preset = ROLE_PRESETS[identity.role as Role] ?? [];
    return new Set<Permission>([...preset, ...(identity.permissions as Permission[])]);
  }, [identity.role, identity.permissions]);
  const can = useCallback((p: Permission) => perms.has(p), [perms]);

  /**
   * Run a money action. Checked against the shop as it stands now, so a refusal
   * comes back to the form; applied through the updater, so it lands on the
   * latest state even if another change arrived in the same moment.
   */
  const applyMoney = (fn: (s: AppState) => Recorded): string | null => {
    const first = fn(stateRef.current);
    if ('error' in first) return first.error;
    setState((s) => { const r = fn(s); return 'error' in r ? s : r.state; });
    return null;
  };

  const party = useMemo(
    () => state.parties.find((p) => p.id === partyId) ?? null,
    [state.parties, partyId],
  );

  const bill = useMemo(
    () => computeBill(entries, mode, discount, party?.isWholesale ?? false, roundOff),
    [entries, mode, discount, party, roundOff],
  );

  /**
   * Add to the bill.
   *
   * Ordinary goods merge with the line already there — a second tap of the same
   * packet means two of it. Ask-at-billing work never merges: two repairs at two
   * prices are two jobs, and folding them into one line would keep the first
   * price and silently double it.
   */
  const add = useCallback((item: PricedItem, qty = 1) => {
    setEntries((prev) => {
      if (!item.askAtBilling) {
        const at = prev.findIndex((e) => e.item.id === item.id && !e.item.askAtBilling);
        if (at !== -1) return prev.map((e, i) => (i === at ? { ...e, qty: e.qty + qty } : e));
      }
      return [...prev, { lineId: newLineId(), item, qty }];
    });
  }, []);

  // Keyed on the LINE, not the item — see CartEntry.lineId.
  const setQty = useCallback((lineId: string, qty: number) => {
    setEntries((prev) =>
      qty <= 0 ? prev.filter((e) => e.lineId !== lineId)
               : prev.map((e) => (e.lineId === lineId ? { ...e, qty } : e)));
  }, []);

  const remove = useCallback((lineId: string) => {
    setEntries((prev) => prev.filter((e) => e.lineId !== lineId));
  }, []);

  const clear = useCallback(() => {
    setEntries([]);
    setDiscount({ kind: 'PERCENT', bp: basisPoints(0) });
  }, []);

  const search = useCallback(
    (query: string): readonly PricedItem[] => {
      const q = query.trim().toLowerCase();
      if (q === '') return catalogue;
      return catalogue.filter(
        (i) =>
          i.name.toLowerCase().includes(q) ||
          i.sku.toLowerCase().includes(q) ||
          i.barcode.includes(q),
      );
    },
    [catalogue],
  );

  /**
   * Resolves raw input synchronously — exact barcode or SKU first, then fuzzy.
   * Deliberately does not read rendered results: a scanner types at machine speed
   * and sends Enter immediately, and a dropped scan is a lost sale.
   */
  const commitScan = useCallback(
    (raw: string): PricedItem | undefined => {
      const c = raw.trim().toLowerCase();
      if (c === '') return undefined;
      const exact = catalogue.find((i) => i.barcode === c || i.sku.toLowerCase() === c);
      const hit = exact ?? search(raw)[0];
      if (hit) add(hit);
      return hit;
    },
    [add, catalogue, search],
  );

  /** Load a saved bill into the cart, at the prices it was billed at. */
  const beginEdit = useCallback((invoice: SavedInvoice) => {
    const seed = editSeed(stateRef.current, invoice);
    setEntries(seed.entries);
    setMode(seed.mode);
    setPartyId(seed.partyId);
    setDiscount(seed.discount);
    setRoundOff(seed.roundOff);
    setEditing(invoice);
    setEditError(null);
  }, []);

  /** Stop editing. The original bill was never touched, so nothing to undo. */
  const cancelEdit = useCallback(() => {
    setEditing(null);
    setEditError(null);
    setEntries([]);
    setPartyId(null);
    setDiscount({ kind: 'PERCENT', bp: basisPoints(0) });
  }, []);

  const series = deviceSeries(state, deviceId, state.currentStoreId);
  const deviceReady = series !== null && confirmedSeries === series.key;

  const takePayment = useCallback(
    (tenders: readonly { method: PaymentMethod; amount: Paise }[]): SavedInvoice | null => {
      if (bill.lines.length === 0) return null;
      // Never bill on a letter the cloud has not confirmed: another device may hold it.
      if (!deviceReady) return null;
      if (editing !== null) {
        try {
          const result = commitEdit(state, {
            originalId: editing.id, reason: 'Edited',
            bill, mode, partyId, tenders, deviceId,
            staffId: identity.userId, staffName: identity.name,
          });
          setState(result.state);
          setEntries([]);
          setDiscount({ kind: 'PERCENT', bp: basisPoints(0) });
          setEditing(null);
          setEditError(null);
          return result.invoice;
        } catch (e) {
          // Most likely another device replaced this bill first. Nothing was
          // written; the corrected lines stay in the cart to bill as a new sale.
          setEditError(e instanceof Error ? e.message : 'This bill could not be edited.');
          return null;
        }
      }
      const result = commitSale(state, {
        bill, mode, partyId, tenders, deviceId,
        staffId: identity.userId, staffName: identity.name,
      });
      setState(result.state);
      setEntries([]);
      setDiscount({ kind: 'PERCENT', bp: basisPoints(0) });
      return result.invoice;
    },
    [bill, mode, partyId, state, editing, deviceReady, deviceId, identity.userId, identity.name],
  );

  return {
    state,
    sync,
    lastSaved,
    /** How far this shop is through today's bill allowance (server-counted). */
    plan,
    /** The tiers on sale, for the Manage → Plan screen. */
    plans,
    /** Owner only. Changes the org's tier; takes effect on the next save. */
    upgradePlan: useCallback(async (planId: string): Promise<boolean> => {
      try {
        await api.upgradePlan(planId);
        void api.getPlan()
          .then((r) => { setPlan(r.plan); setPlans(r.plans); })
          .catch(() => { /* the next state reply re-syncs the usage */ });
        return true;
      } catch {
        return false;
      }
    }, []),
    /** Force a write — used when coming back online. */
    flush: useCallback(() => {
      void pushRef.current();
    }, []),

    catalogue,
    staff,
    can,
    entries, bill, mode, setMode,
    discount, setDiscount,
    roundOff, setRoundOff,
    party, partyId, setPartyId,
    add, setQty, remove, clear, search, commitScan,
    takePayment,
    editing, editError, beginEdit, cancelEdit,
    /**
     * Adds a customer and hands them back, without touching the till's bill.
     *
     * `createParty` selects whoever it creates onto the open bill, which is
     * right at the counter and wrong everywhere else — a customer added while
     * writing last month's paperwork must not appear on the sale in progress.
     */
    addCustomer: useCallback((draft: NewParty): Party => {
      const { state: next, party } = addParty(stateRef.current, draft);
      setState(next);
      return party;
    }, []),

    /** Creates the customer and selects them onto the bill in one step. */
    createParty: useCallback((draft: NewParty) => {
      setState((s) => {
        const { state: next, party } = addParty(s, draft);
        setPartyId(party.id);
        return next;
      });
    }, []),
    editParty: useCallback((party: Parameters<typeof updateParty>[1]) => {
      setState((s) => updateParty(s, party));
    }, []),
    receivePayment: useCallback((id: string, amount: Paise, account: MoneyAccount = 'CASH') => {
      setState((s) => addKhataPayment(s, id, amount, account));
    }, []),
    saveItem: useCallback((item: StoredItem, openingQty: number) => {
      setState((s) => upsertItem(s, item, openingQty, locationOfStore(s, s.currentStoreId)));
    }, []),
    /** A whole spreadsheet in one state change — see importItems in the store. */
    importItems: useCallback((rows: readonly ItemImport[]) => {
      setState((s) => importItems(s, rows, locationOfStore(s, s.currentStoreId)));
    }, []),
    itemUsage: (itemId: string) => itemUsage(state, itemId),
    /** Removes it outright when it has never been billed; retires it otherwise. */
    deleteItem: useCallback((itemId: string) => setState((s) => deleteItem(s, itemId)), []),
    archiveItem: useCallback((itemId: string) => setState((s) => archiveItem(s, itemId)), []),
    restoreItem: useCallback((itemId: string) => setState((s) => restoreItem(s, itemId)), []),
    adjust: useCallback((itemId: string, delta: number, note: string) => {
      setState((s) => adjustStock(s, locationOfStore(s, s.currentStoreId), itemId, delta, note));
    }, []),

    /* ---- multi-store (ADR-013, docs/MULTI_STORE.md) ---- */
    store,
    /** This store's customers only (partiesFor). */
    parties: partiesFor(state, state.currentStoreId),
    /** Put catalogue items from other stores on this store's product list. */
    listItemsHere: useCallback((itemIds: readonly string[]) => {
      setState((s) => listItemsAt(s, itemIds, locationOfStore(s, s.currentStoreId)));
    }, []),
    /** Only the stores this person may open (StaffMember.storeIds). */
    stores: staff ? storesFor(state, staff) : state.stores,
    allStores: state.stores,
    locations: state.stockLocations,
    locationId,
    switchStore: useCallback((id: string) => {
      setState((s) => ({ ...s, currentStoreId: id }));
      setEntries([]);           // a half-built bill belongs to the till it started at
      setEditing(null);
      setPartyId(null);
    }, []),
    saveStore: useCallback((st: Store) => setState((s) => upsertStore(s, st)), []),
    saveLocation: useCallback((l: StockLocation) => setState((s) => upsertLocation(s, l)), []),
    /** One item's cost and price on one marketplace. Blank fields remove the row. */
    setChannelPrice: useCallback((p: Parameters<typeof setChannelPrice>[1]) => {
      setState((s) => setChannelPrice(s, p));
    }, []),
    /**
     * A bill for a sale that already happened, dated the day it happened.
     *
     * Its own cart, kept away from the till's: someone entering last month's
     * paper bills must not disturb the customer standing at the counter. In
     * the books it is an ordinary sale — a number from this store's series,
     * stock out, khata if it was on credit. Not in the books, nothing is
     * written here at all; the screen prints an estimate instead.
     */
    billEarlier: useCallback((input: {
      readonly bill: ReturnType<typeof computeBill>;
      readonly mode: PriceMode;
      readonly partyId: string | null;
      readonly tenders: readonly { method: PaymentMethod; amount: Paise }[];
      /** When the sale happened, as an ISO instant. */
      readonly at: string;
    }): SavedInvoice | null => {
      if (input.bill.lines.length === 0) return null;
      // The same rule the till follows: never bill on a letter the cloud has
      // not confirmed, whatever date the bill carries.
      if (!deviceReady) return null;
      const result = commitSale(stateRef.current, {
        bill: input.bill, mode: input.mode, partyId: input.partyId,
        tenders: input.tenders, deviceId, at: input.at,
        staffId: identity.userId, staffName: identity.name,
      });
      setState(result.state);
      return result.invoice;
    }, [deviceReady, deviceId, identity.userId, identity.name]),

    /** What an item is made of. No parts removes the recipe. */
    setRecipe: useCallback((itemId: string, parts: Parameters<typeof setRecipe>[2]) => {
      setState((s) => setRecipe(s, itemId, parts));
    }, []),
    /**
     * Build sets now, out of the parts at this location.
     *
     * Throws what it cannot do — there are not enough parts — so the screen can
     * say it. Nothing is written when it throws.
     */
    assemble: useCallback((itemId: string, qty: number) => {
      const next = assemble(stateRef.current, locationId, itemId, qty);
      setState(next);
    }, [locationId]),
    setOverride: useCallback((o: StoreItemOverride) => {
      setState((s) => setStoreItemOverride(s, o));
    }, []),
    /** Returns why it was refused, or null when it went through. Never throws. */
    transfer: useCallback((a: TransferArgs): string | null => {
      const blocked = whyTransferBlocked(state, a);
      if (blocked !== null) return blocked;
      setState((s) => transferStock(s, a));
      return null;
    }, [state]),
    sharingLocation: (id: string) => storesSharing(state, id),
    /** Stock at a NAMED location — the Dashboard aggregates over locations, not stores. */
    stockAt: (locationId: string, itemId: string) => stockOf(state, locationId, itemId),
    stockEverywhere: (itemId: string) => stockEverywhere(state, itemId),
    updateSettings: useCallback((next: ShopSettings) => {
      setState((s) => saveSettings(s, next));
    }, []),

    /* ---- the shop's own lists ---- */
    lists: state.settings.lists,
    saveLists: useCallback((l: ShopLists) => setState((s) => saveLists(s, l)), []),
    renameLabel: useCallback((kind: keyof ShopLists, from: string, to: string) => {
      setState((s) => renameListEntry(s, kind, from, to));
    }, []),
    /** How many rows would be orphaned by removing a label. */
    labelUsage: (kind: keyof ShopLists, value: string): number =>
      kind === 'expenseCategories'
        ? expensesUsing(state, value)
        : itemsUsing(state, kind === 'categories' ? 'category' : 'unit', value),

    /* ---- expenses ---- */
    expenses: state.expenses.filter((e) => e.storeId === state.currentStoreId),
    addExpense: useCallback((e: { category: string; amountPaise: string; note: string; account?: MoneyAccount }) => {
      setState((s) => addExpense(s, e));
    }, []),
    removeExpense: useCallback((id: string) => setState((s) => removeExpense(s, id)), []),
    /* ---- marketplace imports (state/salesImport.ts) ---- */
    /** Ties a marketplace's code to an item, once and for good. */
    mapSku: useCallback((marketplace: string, sku: string, itemId: string) => {
      setState((s) => rememberAlias(s, marketplace, sku, itemId));
    }, []),
    /** Makes the day's bills. Returns what it made, for the message afterwards. */
    importMarketplaceSales: (plan: ImportPlan) => {
      const who = { staffId: staff.id, staffName: staff.name, ...(series !== null ? { deviceId } : {}) };
      const out = commitImport(stateRef.current, plan, who);
      setState((s) => commitImport(s, plan, who).state);
      return out.invoices;
    },

    /* ---- money (state/money.ts) ---- */
    /** Every money action returns why it was refused, or null when it went through. */
    startMoney: (cashPaise: bigint, bankPaise: bigint) => applyMoney((s) => startTracking(s, { cashPaise, bankPaise, staffName: staff.name })),
    recordPurchase: (a: Omit<PurchaseArgs, 'staffName'>) => applyMoney((s) => recordPurchase(s, { ...a, staffName: staff.name })),
    recordMoney: (a: Omit<Parameters<typeof recordSimple>[1], 'staffName'>) => applyMoney((s) => recordSimple(s, { ...a, staffName: staff.name })),
    transferMoney: (a: Omit<Parameters<typeof recordTransfer>[1], 'staffName'>) => applyMoney((s) => recordTransfer(s, { ...a, staffName: staff.name })),
    countMoney: (a: Omit<Parameters<typeof recordCount>[1], 'staffName'>) => applyMoney((s) => recordCount(s, { ...a, staffName: staff.name })),
    undoMoney: (entryId: string) => applyMoney((s) => reverseEntry(s, entryId, { staffName: staff.name })),
    saveMoneyPlan: useCallback((plan: MoneyPlan) => setState((s) => savePlan(s, plan)), []),
    /** Scoped to the current store's location. Org-wide totals: stockEverywhere. */
    stockOf: (itemId: string) => stockOf(state, locationId, itemId),
    /** What the till can sell: this item's own stock, plus what its parts make. */
    sellable: (itemId: string) => sellableOf(state, locationId, itemId),
    balanceOf: (id: string) => balanceOf(state, id),
    nextInvoiceNo: nextInvoiceNumber(state, state.currentStoreId, series !== null ? deviceId : undefined),
    /** False until this device's letter is confirmed by the cloud; billing waits. */
    deviceReady, deviceError, deviceLetter: series?.letter ?? null,
    mergeNotice, dismissMergeNotice: useCallback(() => setMergeNotice(null), []),
    /** Put a set-aside version back; the version it replaces is kept in turn. */
    restoreRecovered: useCallback((id: string) => setState((s) => restoreRecovered(s, id)), []),
    /**
     * Take a bill out of the books: off the sale list, the P&L, the dashboard
     * and the day's takings, with its stock and its udhaar put back.
     *
     * Returns the refusal as a sentence, or null when it is done — the same
     * shape as `transfer`, because the screen has to say why rather than
     * appear to have ignored the press.
     */
    withdrawBill: useCallback((invoiceId: string, reason: string): string | null => {
      const blocked = whyWithdrawBlocked(state, invoiceId);
      if (blocked !== null) return blocked;
      setState((s) => (
        whyWithdrawBlocked(s, invoiceId) === null
          ? withdrawInvoice(s, {
              invoiceId, reason, staffId: identity.userId, staffName: identity.name,
            }).state
          // Another device got there first between the question and the answer.
          : s
      ));
      return null;
    }, [state, identity.userId, identity.name]),
    itemCount: entries.length,
    unitCount: entries.reduce((n, e) => n + e.qty, 0),
  };
}

export type App = ReturnType<typeof useApp>;
