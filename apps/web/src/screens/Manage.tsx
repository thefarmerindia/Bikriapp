import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { paise, parse, type PriceMode } from '@myshop/domain';
import { CATEGORIES } from '../data/catalogue';
import type { App } from '../state/useApp';
import {
  ROLE_PRESETS, channelPriceOf, channelsOf, listingOf, mappingOn, partsCostOf, recipeOf, setsFromParts, type Permission, type Role, type ShopSettings, type StaffMember, type StoredItem, type Store, RESTORABLE_KINDS, type Recovered,
} from '../state/store';
import { ApiError, api, type Plan, type PlanUsage, type ServerStaff } from '../lib/api';
import { fromStoreKeys, toStoreKeys } from '../lib/storeKey';
import { amount, money } from '../lib/format';
import { IconCheck, IconDownload, IconInfo, IconPlus, IconSearch, IconSheet, IconTrash, IconUpload } from '../components/Icons';
import { downloadItemsSheet, downloadSampleItems } from '../lib/sampleSheet';
import { hasSignature } from '../lib/signature';
import { ImportItems } from '../components/ImportItems';
import { ImagePicker } from '../components/ImagePicker';
import { B2Image } from '../components/B2Image';
import { BackBar, detailPane, listPane, paneRow } from '../components/Pane';
import { useNarrow } from '../lib/viewport';

/**
 * The bar over a list: what is in it on the left, what adds to it on the right.
 *
 * On a phone the two stopped fitting on one line. "0 people at Sharma General
 * Store" left "Add person" about 90px and the button broke into two lines of
 * its own; the item list with three buttons overran the card entirely. The
 * count takes the first line there and the buttons sit under it.
 */
const listHeader = (narrow: boolean): CSSProperties => ({
  display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
  padding: narrow ? '10px 12px' : '12px 16px', borderBottom: '1px solid var(--rule)',
});

const listHeading = (narrow: boolean): CSSProperties => ({
  fontSize: 13.5, fontWeight: 600, flexGrow: 1, minWidth: 0,
  ...(narrow ? { flexBasis: '100%' } : {}),
});

type Tab = 'ITEMS' | 'STORES' | 'STAFF' | 'LISTS' | 'PLAN' | 'SHOP';

const TABS: readonly { id: Tab; label: string; perm: Permission }[] = [
  { id: 'ITEMS', label: 'Items', perm: 'item.manage' },
  { id: 'STORES', label: 'Stores & stock', perm: 'settings.manage' },
  { id: 'STAFF', label: 'Staff & access', perm: 'user.manage' },
  { id: 'LISTS', label: 'Lists', perm: 'settings.manage' },
  // No perm: the LIMIT is read-only and every employee (that someday bills) has a
  // stake in it. Changing tiers is owner-only, and that check is inside the tab.
  { id: 'PLAN', label: 'Plan', perm: 'settings.manage' },
  { id: 'SHOP', label: 'Shop settings', perm: 'settings.manage' },
  // Versions set aside when two devices changed the same thing. Owners and managers.
];

/** GST 2.0 slabs. Not a free-text field — an invented rate is an invalid invoice. */
const SLABS = [0, 5, 18, 40];

export function Manage({ app }: { readonly app: App }) {
  const narrow = useNarrow();
  const [tab, setTab] = useState<Tab>('ITEMS');
  const active = TABS.find((t) => t.id === tab);

  return (
    <div style={{
      flexGrow: 1, display: 'flex', flexDirection: 'column', minHeight: 0,
      padding: 'var(--pad-screen)', gap: 12,
    }}>
      {/*
        Seven sections. On a phone they scroll sideways as one line each rather
        than wrapping into stacks of two and three words with the last of them
        cut off at the edge.
      */}
      <div
        className={narrow ? 'scroll-x' : undefined}
        style={{
          display: 'flex', gap: 2, background: 'var(--fill)', padding: 2,
          borderRadius: 'var(--r-btn)', alignSelf: narrow ? 'stretch' : 'flex-start',
          flexShrink: 0,
        }}
      >
        {TABS.map((t) => {
          const on = t.id === tab;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              style={{
                fontSize: 12.5, fontWeight: on ? 600 : 500,
                color: on ? 'var(--text)' : 'var(--muted)',
                background: on ? 'var(--surface)' : 'transparent',
                padding: narrow ? '8px 13px' : '6px 14px', borderRadius: 'var(--r-ctl)',
                boxShadow: on ? 'var(--shadow-card)' : 'none',
                whiteSpace: 'nowrap', flexShrink: 0,
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {active && !app.can(active.perm) ? (
        <Denied permission={active.perm} role={app.staff?.role ?? 'CASHIER'} />
      ) : (
        <>
          {tab === 'ITEMS' && <Items app={app} />}
          {tab === 'STORES' && <Stores app={app} />}
          {tab === 'STAFF' && <Staff app={app} />}
          {tab === 'LISTS' && <Lists app={app} />}
          {tab === 'PLAN' && <Plan app={app} />}
          {tab === 'SHOP' && <Shop app={app} />}
        </>
      )}
    </div>
  );
}

function Denied({ permission, role }: { readonly permission: string; readonly role: string }) {
  return (
    <div style={{
      flexGrow: 1, display: 'flex', flexDirection: 'column', alignItems: 'center',
      justifyContent: 'center', gap: 8, color: 'var(--muted)',
    }}>
      <span style={{ fontSize: 15, fontWeight: 600 }}>Not available to you</span>
      <span style={{ fontSize: 13, maxWidth: 460, textAlign: 'center', lineHeight: 1.55 }}>
        This needs the <code>{permission}</code> permission, which the {role} role does not
        carry. An owner can grant it under Staff &amp; access.
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ items -- */

const blankItem = (): StoredItem => ({
  id: `i-${Date.now()}`, sku: '', unit: 'PCS', barcode: '', name: '', hsn: '',
  category: CATEGORIES[0], rateBp: 500,
  costPaise: '0', retailPaise: '0', wholesalePaise: null, wholesaleMinQty: null,
  askAtBilling: false, active: true,
  imageKey: null,
});

function Items({ app }: { readonly app: App }) {
  const narrow = useNarrow();
  const [editing, setEditing] = useState<StoredItem | null>(null);
  const [openingQty, setOpeningQty] = useState('0');
  const [error, setError] = useState<string | null>(null);
  /** Two taps to remove anything — the second one says what will happen. */
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [importing, setImporting] = useState(false);
  /** Picking products from other stores to put on this store's list. */
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  /** Finding one item in a catalogue of hundreds: by name, SKU or barcode. */
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  /**
   * Marketplace figures, while they are being typed.
   *
   * Held apart from the item because they are saved the moment a field is
   * left, not when the item is saved: they belong to a different record, and
   * an owner who fixes a Meesho cost and closes the panel has not lost it.
   */
  const [draftPrice, setDraftPrice] = useState<Record<string, string>>({});
  /** The part being added to what this item is made of. */
  const [part, setPart] = useState({ itemId: '', qty: '1' });
  /** How many to build now, in the Made of box. */
  const [building, setBuilding] = useState('1');
  /**
   * Cost, retail and wholesale WHILE THEY ARE BEING TYPED.
   *
   * These boxes used to be drawn straight from the stored paise and reprinted
   * as `(n / 100).toFixed(2)` on every keystroke, which fought whoever was
   * typing: "6" became "6.00" with the caret thrown to the end, and the next
   * digit made "6.000", which is not an amount, so the field reset to 0.00.
   * A cost of ₹60.05 could not be entered at all.
   *
   * So the text is kept as typed and only parsed when it parses — the same
   * thing the Money screen's rupee box does, for the same reason.
   */
  const [draftMoney, setDraftMoney] = useState<Record<string, string>>({});
  const ecommerce = app.store?.ecommerce === true;
  const mapping = mappingOn(app.state);
  const channels = channelsOf(app.state);
  // This store's product list, and everything else in the account that it could add.
  const listed = listingOf(app.state);
  const pool = app.locationId;
  const mine = app.state.items.filter((i) => listed(i, pool));
  const elsewhere = app.state.items.filter((i) => !listed(i, pool));

  /**
   * The list's own categories, not only the shop's list: an imported
   * catalogue can carry heads nobody added to Manage → Lists, and filtering
   * by a head you can see is the point.
   */
  const categories = [...new Set([...app.lists.categories, ...mine.map((i) => i.category)])]
    .filter((c) => c.trim() !== '')
    .sort((a, b) => a.localeCompare(b));

  const q = query.trim().toLowerCase();
  const shown = mine.filter((i) => (category === '' || i.category === category)
    && (q === ''
      || i.name.toLowerCase().includes(q)
      || i.sku.toLowerCase().includes(q)
      || i.barcode.toLowerCase().includes(q)));
  const filtering = q !== '' || category !== '';

  /**
   * The catalogue as the sheet sees it.
   *
   * Every item on this store's list — not the filtered view. Somebody who has
   * searched for "atta" and pressed download wants their catalogue, not the
   * four rows they were looking at; a file that quietly held a subset would be
   * loaded back as if it were the whole list.
   */
  const sheetRows = () => mine.map((i) => ({
    item: i,
    stock: app.stockOf(i.id),
    channelPrices: channelsOf(app.state).map((c) => {
      const set = channelPriceOf(app.state, c, i.id);
      return { cost: set?.costPaise ?? null, retail: set?.retailPaise ?? null };
    }),
  }));
  /** A brand new item has nothing to delete yet. */
  const isNewItem = editing !== null && !app.state.items.some((i) => i.id === editing.id);

  const toPaiseStr = (text: string): string => {
    try {
      return parse(text === '' ? '0' : text).toString();
    } catch {
      return '0';
    }
  };
  const fromPaiseStr = (p: string | null): string =>
    p === null ? '' : (Number(p) / 100).toFixed(2);

  /**
   * One money box in the item editor.
   *
   * `commit` gets the parsed paise, or null where the box is empty and the
   * field allows it. A half-typed "60." changes nothing until it is an amount
   * again, so the last good value is never lost mid-keystroke.
   */
  const moneyBox = (key: string, stored: string | null, commit: (paise: string | null) => void) => ({
    className: 'num',
    style: input,
    value: draftMoney[key] ?? fromPaiseStr(stored),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const text = e.target.value;
      setDraftMoney({ ...draftMoney, [key]: text });
      if (text.trim() === '') return commit(null);
      try {
        const value = parse(text);
        if (value >= 0n) commit(value.toString());
      } catch { /* not an amount yet — keep the last good one */ }
    },
    // Tidied to two places once the typing stops, so the field reads the way
    // every other amount in the app does.
    onBlur: () => {
      const { [key]: _gone, ...rest } = draftMoney;
      setDraftMoney(rest);
    },
  });

  /** One marketplace's figures for the item on screen. Blank means "use the shop's". */
  const saveChannel = (channel: string) => {
    if (!editing) return;
    const read = (key: string, stored: string | null | undefined): string | null => {
      const typed = draftPrice[`${channel}|${key}`];
      if (typed === undefined) return stored ?? null;
      return typed.trim() === '' ? null : toPaiseStr(typed);
    };
    const set = channelPriceOf(app.state, channel, editing.id);
    app.setChannelPrice({
      channel,
      itemId: editing.id,
      costPaise: read('cost', set?.costPaise),
      retailPaise: read('price', set?.retailPaise),
    });
  };

  const save = () => {
    if (!editing) return;
    if (editing.name.trim() === '') return setError('The item needs a name.');
    if (editing.sku.trim() === '') return setError('The item needs an SKU — it is how a scan finds it.');
    const clash = app.state.items.find(
      (i) => i.id !== editing.id && i.sku.toLowerCase() === editing.sku.trim().toLowerCase(),
    );
    if (clash) {
      return setError(listed(clash, pool)
        ? `SKU ${editing.sku} already belongs to “${clash.name}”.`
        : `SKU ${editing.sku} is “${clash.name}” at another store. Use “From other stores” to sell it here too.`);
    }
    // An ask-at-billing item may sit at zero: its price arrives on the bill.
    if (!editing.askAtBilling && BigInt(editing.retailPaise) <= 0n) {
      return setError('Retail price must be more than zero.');
    }

    app.saveItem(
      { ...editing, sku: editing.sku.trim(), name: editing.name.trim(), barcode: editing.barcode.trim() },
      Number(openingQty) || 0,
    );
    setEditing(null);
    setError(null);
    setDraftPrice({});
    setDraftMoney({});
  };

  return (
    <div style={paneRow(narrow)}>
      <div style={{
        flexGrow: 1, background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 'var(--r-card)', overflow: 'hidden', display: 'flex', flexDirection: 'column', minWidth: 0,
        ...listPane(narrow, editing !== null),
      }}>
        <div style={listHeader(narrow)}>
          <span style={listHeading(narrow)}>
            {filtering ? `${shown.length} of ${mine.length} items` : `${mine.length} items`}
          </span>
          {elsewhere.length > 0 && (
            <button
              onClick={() => { setAdding(!adding); setPicked(new Set()); }}
              title="Sell products this account already has at another store"
              style={{
                height: 'var(--h-sm)', padding: '0 13px', borderRadius: 'var(--r-ctl)', background: 'var(--fill)',
                color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 600, flexShrink: 0, whiteSpace: 'nowrap',
              }}
            >
              From other stores
            </button>
          )}
          {/*
            The sheet, offered where the items are rather than only inside the
            import panel — somebody with a catalogue to load does not know the
            panel exists until they have found the file they were supposed to
            have. A shop with items downloads ITS items; a shop with none
            downloads the blank one to fill in, because exporting an empty
            catalogue is a file with nothing in it.
          */}
          <button
            onClick={() => {
              void (mine.length > 0
                ? downloadItemsSheet(sheetRows(), channelsOf(app.state))
                : downloadSampleItems(channelsOf(app.state)));
            }}
            title={mine.length > 0
              ? 'Your items as an Excel file — edit it and load it back'
              : 'An Excel file with the exact columns this screen reads'}
            style={{
              height: 'var(--h-sm)', padding: '0 13px', borderRadius: 'var(--r-ctl)', background: 'var(--fill)',
              color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 600, flexShrink: 0, whiteSpace: 'nowrap',
            }}
          >
            <IconDownload />
            {mine.length > 0 ? 'Items sheet' : 'Sample sheet'}
          </button>
          <button
            onClick={() => setImporting(true)}
            title="Load a whole catalogue from Excel or CSV"
            style={{
              height: 'var(--h-sm)', padding: '0 13px', borderRadius: 'var(--r-ctl)', background: 'var(--fill)',
              color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 600, flexShrink: 0, whiteSpace: 'nowrap',
            }}
          >
            <IconUpload />
            Import
          </button>
          <button
            onClick={() => { setEditing(blankItem()); setOpeningQty('0'); setError(null); setConfirmDelete(false); setDraftPrice({}); setDraftMoney({}); setPart({ itemId: '', qty: '1' }); }}
            style={{
              height: 'var(--h-sm)', padding: '0 14px', borderRadius: 'var(--r-ctl)', background: 'var(--brand)',
              color: '#fff', display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 600, flexShrink: 0, whiteSpace: 'nowrap',
            }}
          >
            <IconPlus />
            Add item
          </button>
        </div>

        {mine.length > 0 && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '10px 16px', borderBottom: '1px solid var(--rule)', flexWrap: 'wrap' }}>
            <span style={{
              display: 'flex', alignItems: 'center', gap: 7, flexGrow: 1, minWidth: 180,
              height: 'var(--h-sm)', padding: '0 10px', borderRadius: 'var(--r-ctl)',
              border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--faint)',
            }}>
              <IconSearch />
              <input
                aria-label="Search items"
                value={query}
                placeholder="Search name, SKU or barcode"
                onChange={(e) => setQuery(e.target.value)}
                style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: 12.5, flexGrow: 1, minWidth: 0, color: 'var(--text)' }}
              />
            </span>
            <select
              aria-label="Category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              style={{
                height: 'var(--h-sm)', borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)',
                background: 'var(--surface)', fontSize: 12.5, padding: '0 8px', maxWidth: 170,
              }}
            >
              <option value="">All categories</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            {filtering && (
              <button
                onClick={() => { setQuery(''); setCategory(''); }}
                style={{
                  height: 'var(--h-sm)', padding: '0 12px', borderRadius: 'var(--r-ctl)',
                  border: '1px solid var(--border)', background: 'var(--surface)',
                  fontSize: 12.5, fontWeight: 600, color: 'var(--muted)',
                }}
              >
                Clear
              </button>
            )}
          </div>
        )}

        {importing && <ImportItems app={app} onClose={() => setImporting(false)} />}

        {adding && (
          <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--rule)', display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 320 }}>
            <span style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }}>
              Products at your other stores. Ticked ones join this store’s list with no stock — stock arrives by a purchase,
              an adjustment or a transfer. Nothing changes at the other store.
            </span>
            <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
              {elsewhere.map((i) => (
                <label key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, padding: '4px 2px' }}>
                  <input
                    type="checkbox"
                    checked={picked.has(i.id)}
                    onChange={(e) => {
                      const next = new Set(picked);
                      if (e.target.checked) next.add(i.id); else next.delete(i.id);
                      setPicked(next);
                    }}
                  />
                  <span style={{ flexGrow: 1 }}>{i.name}</span>
                  <span className="num" style={{ fontSize: 10.5, color: 'var(--faint)' }}>{i.sku}</span>
                </label>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                onClick={() => setPicked(picked.size === elsewhere.length ? new Set() : new Set(elsewhere.map((i) => i.id)))}
                style={{ height: 'var(--h-sm)', padding: '0 12px', borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)', fontSize: 12, fontWeight: 600 }}
              >
                {picked.size === elsewhere.length ? 'Clear' : 'Tick all'}
              </button>
              <div style={{ flexGrow: 1 }} />
              <button
                disabled={picked.size === 0}
                onClick={() => { app.listItemsHere([...picked]); setAdding(false); setPicked(new Set()); }}
                style={{
                  height: 'var(--h-sm)', padding: '0 14px', borderRadius: 'var(--r-ctl)', fontSize: 12.5, fontWeight: 600,
                  background: picked.size === 0 ? 'var(--fill)' : 'var(--ok)', color: picked.size === 0 ? 'var(--faint)' : '#fff',
                }}
              >
                Add {picked.size || ''} to this store
              </button>
            </div>
          </div>
        )}

        <div style={{
          flexGrow: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 7,
          // overflow-y:auto makes overflow-x compute to auto too, which slices a
          // block's shadow flush against both sides. This is the room it needs.
          padding: '8px 11px 10px',
        }}>
          {shown.length === 0 && filtering && (
            <div style={{ padding: '22px 14px', textAlign: 'center', color: 'var(--faint)', fontSize: 12.5, lineHeight: 1.6 }}>
              Nothing matches {q !== '' ? `“${query.trim()}”` : 'that'}{category !== '' && ` in ${category}`}.
            </div>
          )}

          {/*
            An empty catalogue is where the sample matters most: a shop with
            four hundred items to enter should be told there is a sheet for it
            before it starts typing them one at a time.
          */}
          {mine.length === 0 && !importing && (
            <div className="droplet" style={{
              display: 'flex', flexDirection: 'column', gap: 10, padding: narrow ? '16px 14px' : '20px 22px',
              margin: narrow ? '4px 0' : '6px 2px',
            }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <span style={{ color: 'var(--brand)', display: 'flex' }}><IconSheet /></span>
                <span style={{ fontSize: 13.5, fontWeight: 600 }}>No items yet</span>
              </span>
              <span style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.55 }}>
                Add them one at a time, or fill the whole catalogue into a spreadsheet and load
                it back. The sample has the exact columns this screen reads — only{' '}
                <strong style={{ color: 'var(--text)' }}>SKU</strong> and{' '}
                <strong style={{ color: 'var(--text)' }}>Item Name</strong> are compulsory.
              </span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', paddingTop: 2 }}>
                <button
                  onClick={() => { void downloadSampleItems(channelsOf(app.state)); }}
                  style={{
                    height: 'var(--h-md)', padding: '0 14px', borderRadius: 'var(--r-ctl)',
                    background: 'var(--brand)', color: '#fff', display: 'flex', alignItems: 'center',
                    gap: 7, fontSize: 12.5, fontWeight: 600,
                  }}
                >
                  <IconDownload />
                  Download the sample
                </button>
                <button
                  onClick={() => setImporting(true)}
                  style={{
                    height: 'var(--h-md)', padding: '0 14px', borderRadius: 'var(--r-ctl)',
                    background: 'var(--surface)', border: '1px solid var(--border)',
                    display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 600,
                  }}
                >
                  <IconUpload />
                  Load a filled sheet
                </button>
              </div>
            </div>
          )}
          {shown.map((i) => (
            <button
              key={i.id}
              onClick={() => { setEditing(i); setOpeningQty('0'); setError(null); setDraftPrice({}); setDraftMoney({}); setPart({ itemId: '', qty: '1' }); }}
              className="stack-block flat"
              data-selected={editing?.id === i.id ? 'true' : undefined}
              style={{
                display: 'grid',
                /*
                 * Four columns need 260px before the name gets a pixel, which
                 * on a phone left it about 60px and spilling. Three columns
                 * there — what it sells for, and how many are left — and the
                 * cost stays on the laptop, where there is room for it. One
                 * line per item either way: a taller row means fewer items on
                 * screen, which is the opposite of what a list is for.
                 */
                gridTemplateColumns: narrow ? '1fr 44px 74px' : '1fr 80px 90px 90px',
                alignItems: 'center', width: '100%',
                padding: narrow ? '9px 11px' : '11px 15px',
                textAlign: 'left', gap: narrow ? 8 : 0,
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                <span style={{
                  fontSize: 13, fontWeight: 500, minWidth: 0,
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>
                  {i.name}
                </span>
                <span className="num" style={{
                  fontSize: 10.5, color: 'var(--faint)', minWidth: 0,
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>
                  {narrow ? `${i.sku} · GST ${i.rateBp / 100}%` : `${i.sku} · ${i.category} · GST ${i.rateBp / 100}%`}
                </span>
              </div>
              <span className="num" style={{ fontSize: 12.5, textAlign: 'right', color: 'var(--muted)' }}>
                {app.stockOf(i.id)}
              </span>
              {!narrow && (
                <span className="num" style={{ fontSize: 12.5, textAlign: 'right', color: app.can('cost.view') ? 'var(--muted)' : 'transparent' }}>
                  {app.can('cost.view') ? fromPaiseStr(i.costPaise) : '—'}
                </span>
              )}
              <span className="num" style={{ fontSize: 13, textAlign: 'right', fontWeight: 600 }}>
                {fromPaiseStr(i.retailPaise)}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div style={{
        width: 400, flexShrink: 0, background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 'var(--r-card)', padding: narrow ? 14 : 18, display: 'flex', flexDirection: 'column',
        gap: 12, overflowY: 'auto',
        ...detailPane(narrow, editing !== null),
      }}>
        {narrow && editing !== null && (
          <BackBar label="Items" onBack={() => { setEditing(null); setError(null); setDraftPrice({}); }} />
        )}
        {editing === null ? (
          <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--faint)', padding: 24 }}>
            <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 6 }}>Pick an item to edit</div>
            <div style={{ fontSize: 12.5, lineHeight: 1.5 }}>Or add a new one. Everything you sell has to exist here first.</div>
          </div>
        ) : (
          <>
            <span style={{ fontSize: 14, fontWeight: 600 }}>
              {app.state.items.some((i) => i.id === editing.id) ? 'Edit item' : 'New item'}
            </span>

            <Field label="Name">
              <input style={input} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            </Field>
            <div style={{ display: 'flex', gap: 10 }}>
              <Field label="SKU">
                <input style={input} value={editing.sku} onChange={(e) => setEditing({ ...editing, sku: e.target.value })} />
              </Field>
              <Field label="Barcode">
                <input style={input} value={editing.barcode} onChange={(e) => setEditing({ ...editing, barcode: e.target.value })} />
              </Field>
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <Field label="Category">
                {/*
                  The item's own head is always an option, even when Manage →
                  Lists has never heard of it. An imported catalogue carries
                  heads nobody added, and a select that cannot show one falls
                  back to the first — so opening such an item and saving it
                  silently refiled it.
                */}
                <select style={input} value={editing.category} onChange={(e) => setEditing({ ...editing, category: e.target.value })}>
                  {withOwn(app.lists.categories, editing.category).map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="Unit">
                <select style={input} value={editing.unit} onChange={(e) => setEditing({ ...editing, unit: e.target.value })}>
                  {withOwn(app.lists.units, editing.unit).map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </Field>
              <Field label="HSN">
                <input style={input} value={editing.hsn} onChange={(e) => setEditing({ ...editing, hsn: e.target.value })} />
              </Field>
            </div>

            <ImagePicker
              label="Product image"
              value={editing.imageKey}
              onPicked={(k) => setEditing({ ...editing, imageKey: k })}
              onClear={() => setEditing({ ...editing, imageKey: null })}
            />

            <Field label="GST rate">
              <div style={{ display: 'flex', gap: 6 }}>
                {SLABS.map((s) => {
                  const on = editing.rateBp === s * 100;
                  return (
                    <button
                      key={s}
                      onClick={() => setEditing({ ...editing, rateBp: s * 100 })}
                      style={{
                        flexGrow: 1, height: 'var(--h-sm)', borderRadius: 'var(--r-ctl)', fontSize: 12.5, fontWeight: on ? 600 : 500,
                        background: on ? 'var(--brand)' : 'var(--surface)',
                        color: on ? '#fff' : 'var(--muted)',
                        border: `1px solid ${on ? 'var(--brand)' : 'var(--border)'}`,
                      }}
                    >
                      {s}%
                    </button>
                  );
                })}
              </div>
            </Field>

            {/*
              Work rather than goods. The stored cost and retail below become
              defaults the biller can accept or type over, so a service still
              carries a sensible starting number.
            */}
            <label style={{
              display: 'flex', alignItems: 'flex-start', gap: 10, padding: '11px 12px',
              border: `1px solid ${editing.askAtBilling ? 'var(--accent-line)' : 'var(--border)'}`,
              background: editing.askAtBilling ? 'var(--accent-soft)' : 'var(--surface)',
              borderRadius: 'var(--r-ctl)', cursor: 'pointer',
            }}>
              <input
                type="checkbox"
                checked={editing.askAtBilling}
                onChange={(e) => setEditing({ ...editing, askAtBilling: e.target.checked })}
                style={{ marginTop: 2 }}
              />
              <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 13, fontWeight: 500 }}>Ask for price on every bill</span>
                <span style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.45 }}>
                  For work, not goods — a repair, stitching, a delivery. Every job is
                  a different number, so the biller types it.
                </span>
              </span>
            </label>

            <div style={{ display: 'flex', gap: 10 }}>
              {app.can('cost.view') && (
                <Field label={editing.askAtBilling ? 'Usual cost ₹' : 'Cost ₹'}>
                  <input
                    {...moneyBox('cost', editing.costPaise, (v) => setEditing({ ...editing, costPaise: v ?? '0' }))}
                  />
                </Field>
              )}
              <Field label={editing.askAtBilling ? 'Usual price ₹' : 'Retail ₹'}>
                <input
                  {...moneyBox('retail', editing.retailPaise, (v) => setEditing({ ...editing, retailPaise: v ?? '0' }))}
                />
              </Field>
            </div>

            {ecommerce && channels.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ fontSize: 11, color: 'var(--faint)', fontWeight: 500, letterSpacing: '0.03em' }}>
                  ON EACH MARKETPLACE
                </span>
                <div style={{
                  display: 'grid', gridTemplateColumns: '1fr 92px 92px', gap: 6, alignItems: 'center',
                  fontSize: 10.5, color: 'var(--faint)', fontWeight: 600,
                }}>
                  <span />
                  <span style={{ textAlign: 'right' }}>COST ₹</span>
                  <span style={{ textAlign: 'right' }}>PRICE ₹</span>
                </div>
                {channels.map((channel) => {
                  const set = channelPriceOf(app.state, channel, editing.id);
                  return (
                    <div key={channel} style={{ display: 'grid', gridTemplateColumns: '1fr 92px 92px', gap: 6, alignItems: 'center' }}>
                      <span style={{ fontSize: 12.5 }}>{channel}</span>
                      <input
                        aria-label={`${channel} cost`}
                        className="num"
                        style={{ ...input, textAlign: 'right' }}
                        placeholder={fromPaiseStr(editing.costPaise)}
                        value={draftPrice[`${channel}|cost`] ?? (set?.costPaise == null ? '' : fromPaiseStr(set.costPaise))}
                        onChange={(e) => setDraftPrice({ ...draftPrice, [`${channel}|cost`]: e.target.value })}
                        onBlur={() => saveChannel(channel)}
                      />
                      <input
                        aria-label={`${channel} price`}
                        className="num"
                        style={{ ...input, textAlign: 'right' }}
                        placeholder={fromPaiseStr(editing.retailPaise)}
                        value={draftPrice[`${channel}|price`] ?? (set?.retailPaise == null ? '' : fromPaiseStr(set.retailPaise))}
                        onChange={(e) => setDraftPrice({ ...draftPrice, [`${channel}|price`]: e.target.value })}
                        onBlur={() => saveChannel(channel)}
                      />
                    </div>
                  );
                })}
                <span style={{ fontSize: 10.5, color: 'var(--faint)', lineHeight: 1.5 }}>
                  Left blank, a platform uses the shop's own figures above. An imported sale is
                  costed at its own platform's cost, so profit per platform is real.
                </span>
              </div>
            )}

            {mapping && (() => {
              const parts = recipeOf(app.state, editing.id)?.parts ?? [];
              const nameOf = (id: string) => app.state.items.find((i) => i.id === id)?.name ?? id;
              const write = (next: readonly { itemId: string; qty: number }[]) =>
                app.setRecipe(editing.id, next);
              const addPart = () => {
                if (part.itemId === '') return;
                const qty = Math.max(1, Math.floor(Number(part.qty) || 1));
                const without = parts.filter((p) => p.itemId !== part.itemId);
                write([...without, { itemId: part.itemId, qty }]);
                setPart({ itemId: '', qty: '1' });
              };
              // An item cannot be made of itself, and a part it already has is
              // changed on its own row rather than added twice.
              const choices = mine.filter((i) => i.id !== editing.id && !parts.some((p) => p.itemId === i.id));

              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 11, color: 'var(--faint)', fontWeight: 500, letterSpacing: '0.03em' }}>
                    MADE OF
                  </span>
                  {parts.map((p) => (
                    <div key={p.itemId} style={{ display: 'grid', gridTemplateColumns: '1fr 66px 28px', gap: 6, alignItems: 'center' }}>
                      <span style={{ fontSize: 12.5 }}>{nameOf(p.itemId)}</span>
                      <input
                        aria-label={`How many ${nameOf(p.itemId)}`}
                        className="num"
                        style={{ ...input, textAlign: 'right' }}
                        value={String(p.qty)}
                        onChange={(e) => {
                          const qty = Math.max(1, Math.floor(Number(e.target.value) || 1));
                          write(parts.map((x) => (x.itemId === p.itemId ? { ...x, qty } : x)));
                        }}
                      />
                      <button
                        aria-label={`Remove ${nameOf(p.itemId)}`}
                        onClick={() => write(parts.filter((x) => x.itemId !== p.itemId))}
                        style={{ color: 'var(--faint)', fontSize: 15 }}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 66px 28px', gap: 6, alignItems: 'center' }}>
                    <select
                      aria-label="Add a part"
                      style={input}
                      value={part.itemId}
                      onChange={(e) => setPart({ ...part, itemId: e.target.value })}
                    >
                      <option value="">Add a part…</option>
                      {choices.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                    </select>
                    <input
                      aria-label="How many of it"
                      className="num"
                      style={{ ...input, textAlign: 'right' }}
                      value={part.qty}
                      onChange={(e) => setPart({ ...part, qty: e.target.value })}
                    />
                    <button aria-label="Add this part" onClick={addPart} style={{ color: 'var(--ok)', fontSize: 17, fontWeight: 600 }}>+</button>
                  </div>
                  <span style={{ fontSize: 10.5, color: 'var(--faint)', lineHeight: 1.5 }}>
                    {parts.length === 0
                      ? 'Nothing yet — this item sells from its own stock.'
                      : `Sold with none on the shelf, one takes ${parts.map((p) => `${p.qty} × ${nameOf(p.itemId)}`).join(' and ')}. `
                        + `Its parts can make ${setsFromParts(app.state, pool, editing.id)} more right now.`}
                  </span>

                  {parts.length > 0 && (() => {
                    const canBuild = setsFromParts(app.state, pool, editing.id);
                    const partsCost = partsCostOf(app.state, editing.id);
                    const ownCost = BigInt(editing.costPaise);
                    const build = () => {
                      const n = Math.floor(Number(building) || 0);
                      try {
                        app.assemble(editing.id, n);
                        setError(null);
                      } catch (e) {
                        setError(e instanceof Error ? e.message : 'Those could not be built.');
                      }
                    };
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 2 }}>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <input
                            aria-label="How many to build"
                            className="num"
                            style={{ ...input, width: 72, textAlign: 'right' }}
                            value={building}
                            onChange={(e) => setBuilding(e.target.value)}
                          />
                          <button
                            onClick={build}
                            disabled={canBuild === 0}
                            style={{
                              height: 'var(--h-md)', padding: '0 14px', borderRadius: 'var(--r-ctl)',
                              fontSize: 12.5, fontWeight: 600, flexGrow: 1,
                              background: canBuild === 0 ? 'var(--fill)' : 'var(--ok)',
                              color: canBuild === 0 ? 'var(--faint)' : '#fff',
                              cursor: canBuild === 0 ? 'not-allowed' : 'pointer',
                            }}
                          >
                            Build now, from the parts
                          </button>
                        </div>
                        {/*
                          Building at one cost and valuing at another would
                          quietly inflate the stock value on every batch, so
                          both figures are on screen and the change is a click
                          the owner makes, never one the app makes for them.
                        */}
                        <span style={{ fontSize: 10.5, color: 'var(--faint)', lineHeight: 1.5 }}>
                          Its parts cost {money(paise(partsCost))} a piece.{' '}
                          {partsCost !== ownCost && partsCost > 0n && (
                            <>
                              This item is costed at {money(paise(ownCost))}, so every one you build
                              would change your stock value.{' '}
                              <button
                                onClick={() => setEditing({ ...editing, costPaise: partsCost.toString() })}
                                style={{ color: 'var(--brand)', fontWeight: 600, textDecoration: 'underline' }}
                              >
                                Use {money(paise(partsCost))}
                              </button>
                              {' '}— then save the item.
                            </>
                          )}
                        </span>
                      </div>
                    );
                  })()}
                </div>
              );
            })()}

            <div style={{ display: 'flex', gap: 10 }}>
              <Field label="Wholesale ₹ (optional)">
                <input
                  {...moneyBox('wholesale', editing.wholesalePaise, (v) => setEditing({ ...editing, wholesalePaise: v }))}
                />
              </Field>
              <Field label="Wholesale from qty">
                <input style={input} className="num" value={editing.wholesaleMinQty ?? ''}
                  onChange={(e) => setEditing({
                    ...editing,
                    wholesaleMinQty: e.target.value.trim() === '' ? null : Number(e.target.value),
                  })} />
              </Field>
            </div>

            {!app.state.items.some((i) => i.id === editing.id) && (
              <Field label="Opening stock">
                <input style={input} className="num" value={openingQty} onChange={(e) => setOpeningQty(e.target.value)} />
              </Field>
            )}

            {error && (
              <div style={{
                fontSize: 12.5, color: '#8a5d09', background: 'var(--warn-bg)',
                border: '1px solid var(--warn-border)', borderRadius: 'var(--r-ctl)', padding: '9px 12px',
              }}>
                {error}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, paddingTop: 4 }}>
              <button onClick={save} style={{
                flexGrow: 1, height: 'var(--h-lg)', borderRadius: 'var(--r-btn)', background: 'var(--ok)', color: '#fff',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7,
                fontSize: 13.5, fontWeight: 600,
              }}>
                <IconCheck />
                Save item
              </button>
              <button onClick={() => { setEditing(null); setError(null); setConfirmDelete(false); setDraftPrice({}); setDraftMoney({}); setPart({ itemId: '', qty: '1' }); }} style={{
                height: 'var(--h-lg)', padding: '0 16px', borderRadius: 'var(--r-btn)', background: 'var(--surface)',
                border: '1px solid var(--border)', color: 'var(--muted)', fontSize: 13,
              }}>
                Cancel
              </button>
            </div>

            {/*
              Only for an item that already exists. What this offers depends on
              whether the item carries history: one that has been sold is retired,
              never removed, because a past bill names it and the category report
              reads the item's category live.
            */}
            {!isNewItem && (() => {
              const use = app.itemUsage(editing.id);
              const sold = use.billedLines > 0;
              return (
                <div style={{
                  marginTop: 10, paddingTop: 12, borderTop: '1px solid var(--rule)',
                  display: 'flex', flexDirection: 'column', gap: 8,
                }}>
                  {confirmDelete ? (
                    <>
                      <span style={{ fontSize: 12.5, color: 'var(--text)', lineHeight: 1.5 }}>
                        {sold
                          ? `“${editing.name}” is on ${use.billedLines} bill${use.billedLines === 1 ? '' : 's'}. It will stop appearing on the billing screen, and every past bill keeps it.`
                          : `Remove “${editing.name}” completely? It has never been billed, so nothing will point at a missing item.`}
                      </span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          onClick={() => {
                            if (sold) app.archiveItem(editing.id); else app.deleteItem(editing.id);
                            setConfirmDelete(false); setEditing(null); setError(null);
                          }}
                          style={{
                            flexGrow: 1, height: 'var(--h-md)', borderRadius: 'var(--r-btn)',
                            background: 'var(--danger)', color: '#fff', fontSize: 13, fontWeight: 600,
                          }}
                        >
                          {sold ? 'Retire it' : 'Delete it'}
                        </button>
                        <button
                          onClick={() => setConfirmDelete(false)}
                          style={{
                            height: 'var(--h-md)', padding: '0 14px', borderRadius: 'var(--r-btn)',
                            background: 'var(--surface)', border: '1px solid var(--border)',
                            color: 'var(--muted)', fontSize: 12.5,
                          }}
                        >
                          Keep it
                        </button>
                      </div>
                    </>
                  ) : editing.active ? (
                    <button
                      onClick={() => setConfirmDelete(true)}
                      style={{
                        alignSelf: 'flex-start', fontSize: 12.5, color: 'var(--danger)',
                        textDecoration: 'underline', padding: 2,
                      }}
                    >
                      {sold ? 'Retire this item' : 'Delete this item'}
                    </button>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>Retired — not on the billing screen.</span>
                      <button
                        onClick={() => { app.restoreItem(editing.id); setEditing(null); }}
                        style={{ fontSize: 12.5, color: 'var(--accent)', textDecoration: 'underline', padding: 2 }}
                      >
                        Bring it back
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}
          </>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ lists -- */

const LIST_KINDS = [
  { key: 'categories' as const, label: 'Item categories', hint: 'How the shop groups what it sells.' },
  { key: 'units' as const, label: 'Units', hint: 'How each item is sold — pieces, kilos, litres.' },
  { key: 'expenseCategories' as const, label: 'Expense categories', hint: 'What money goes out on.' },
];

/**
 * The lists a shop controls.
 *
 * Deliberately absent: GST slabs, payment methods and roles. A slab is set by law,
 * each payment method carries behaviour (CREDIT posts to the khata), and
 * permissions hang off roles — letting a shop edit those would let it configure
 * itself into an invalid invoice or a broken ledger.
 */
function Lists({ app }: { readonly app: App }) {
  const narrow = useNarrow();
  /** Which list is on screen. Three columns do not fit a phone. */
  const [shown, setShown] = useState<typeof LIST_KINDS[number]['key']>('categories');
  const [adding, setAdding] = useState<Record<string, string>>({});
  const [renaming, setRenaming] = useState<{ kind: string; from: string; to: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** A list a document may not carry yet — `channels` arrived later — reads as empty. */
  const listOf = (kind: keyof typeof app.lists): readonly string[] => app.lists[kind] ?? [];

  const add = (kind: keyof typeof app.lists) => {
    const value = (adding[kind] ?? '').trim();
    if (value === '') return;
    if (listOf(kind).some((x) => x.toLowerCase() === value.toLowerCase())) {
      return setError(`"${value}" is already in that list.`);
    }
    app.saveLists({ ...app.lists, [kind]: [...listOf(kind), value] });
    setAdding({ ...adding, [kind]: '' });
    setError(null);
  };

  const remove = (kind: keyof typeof app.lists, value: string) => {
    const used = app.labelUsage(kind, value);
    if (used > 0) {
      // Removing a label in use would orphan those rows into a category that no
      // longer exists. Rename instead — it carries every row with it.
      return setError(`"${value}" is used by ${used} ${used === 1 ? 'row' : 'rows'}. Rename it instead, or move those first.`);
    }
    // Marketplaces are the one list that may be empty: a shop that stops
    // selling on every platform is a shop with no platforms, not an error.
    if (listOf(kind).length === 1 && kind !== 'channels') {
      return setError('A list cannot be empty — there would be nothing to choose.');
    }
    app.saveLists({ ...app.lists, [kind]: listOf(kind).filter((x) => x !== value) });
    setError(null);
  };

  const commitRename = () => {
    if (!renaming) return;
    const to = renaming.to.trim();
    if (to === '' || to === renaming.from) return setRenaming(null);
    app.renameLabel(renaming.kind as keyof typeof app.lists, renaming.from, to);
    setRenaming(null);
    setError(null);
  };

  return (
    <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0 }}>
      {error !== null && (
        <div style={{
          fontSize: 12.5, color: '#8a5d09', background: 'var(--warn-bg)',
          border: '1px solid var(--warn-border)', borderRadius: 'var(--r-ctl)', padding: '10px 12px',
        }}>
          {error}
        </div>
      )}

      {/*
        Three lists side by side is right on a laptop and impossible on a
        phone — each column would be 110px wide, holding a name, a usage
        count, Rename and a bin. One at a time instead, picked at the top.
      */}
      {narrow && (
        <div className="scroll-x" style={{
          display: 'flex', gap: 2, background: 'var(--fill)', padding: 2,
          borderRadius: 'var(--r-btn)', flexShrink: 0,
        }}>
          {LIST_KINDS.map(({ key, label }) => {
            const on = key === shown;
            return (
              <button
                key={key}
                onClick={() => setShown(key)}
                style={{
                  flexGrow: 1, whiteSpace: 'nowrap', padding: '8px 12px', borderRadius: 'var(--r-ctl)',
                  fontSize: 12.5, fontWeight: on ? 600 : 500,
                  background: on ? 'var(--surface)' : 'transparent',
                  color: on ? 'var(--text)' : 'var(--muted)',
                  boxShadow: on ? 'var(--shadow-card)' : 'none',
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      <div style={{ display: 'flex', gap: 16, flexGrow: 1, minHeight: 0 }}>
        {LIST_KINDS.map(({ key, label, hint }) => (
          <div key={key} style={{
            flexGrow: 1, background: 'var(--surface)', border: '1px solid var(--border)',
            borderRadius: 'var(--r-card)', display: 'flex', flexDirection: 'column',
            overflow: 'hidden', minWidth: 0,
            ...(narrow && key !== shown ? { display: 'none' } : {}),
          }}>
            <div style={{
              display: narrow ? 'none' : 'block',
              padding: '13px 16px', borderBottom: '1px solid var(--rule)',
            }}>
              <div style={{ fontSize: 13.5, fontWeight: 600 }}>{label}</div>
              <div style={{ fontSize: 11, color: 'var(--faint)', marginTop: 2 }}>{hint}</div>
            </div>
            {narrow && (
              <div style={{ padding: '11px 13px 0', fontSize: 11, color: 'var(--faint)' }}>{hint}</div>
            )}

            <div style={{
          flexGrow: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 7,
          // overflow-y:auto makes overflow-x compute to auto too, which slices a
          // block's shadow flush against both sides. This is the room it needs.
          padding: '8px 11px 10px',
        }}>
              {app.lists[key].map((value) => {
                const used = app.labelUsage(key, value);
                const isRenaming = renaming?.kind === key && renaming.from === value;
                return (
                  <div key={value} style={{
                    display: 'flex', alignItems: 'center', gap: 8,
                    padding: narrow ? '10px 12px' : '9px 14px',
                    borderBottom: '1px solid var(--rule)',
                    flexWrap: narrow ? 'wrap' : 'nowrap',
                  }}>
                    {isRenaming ? (
                      <input
                        autoFocus
                        style={{ ...input, height: 'var(--h-sm)' }}
                        value={renaming.to}
                        onChange={(e) => setRenaming({ ...renaming, to: e.target.value })}
                        onKeyDown={(e) => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') setRenaming(null); }}
                        onBlur={commitRename}
                      />
                    ) : (
                      <>
                        <span style={{ flexGrow: 1, fontSize: 13 }}>{value}</span>
                        <span className="num" style={{ fontSize: 10.5, color: 'var(--faint)' }}>
                          {used > 0 ? `${used} in use` : 'unused'}
                        </span>
                        <button
                          onClick={() => setRenaming({ kind: key, from: value, to: value })}
                          style={{ fontSize: 11, color: 'var(--brand)', padding: '2px 6px' }}
                        >
                          Rename
                        </button>
                        <button
                          onClick={() => remove(key, value)}
                          aria-label={`Remove ${value}`}
                          style={{ color: used > 0 ? 'var(--disabled)' : 'var(--faint)', display: 'flex', padding: 2 }}
                        >
                          <IconTrash />
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            <div style={{ display: 'flex', gap: 6, padding: 12, borderTop: '1px solid var(--rule)' }}>
              <input
                style={{ ...input, height: 'var(--h-sm)' }}
                placeholder={`Add to ${label.toLowerCase()}…`}
                value={adding[key] ?? ''}
                onChange={(e) => setAdding({ ...adding, [key]: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && add(key)}
              />
              <button onClick={() => add(key)} style={{
                height: 'var(--h-sm)', padding: '0 12px', borderRadius: 'var(--r-ctl)',
                background: 'var(--brand)', color: '#fff', display: 'flex',
                alignItems: 'center', gap: 5, fontSize: 12.5, fontWeight: 600, flexShrink: 0,
              }}>
                <IconPlus />
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Five lines explaining what rename and remove do, on a screen where
          both buttons are right there. It stays on the laptop. */}
      <div style={{
        display: narrow ? 'none' : 'flex', gap: 9, color: 'var(--faint)', padding: '0 4px',
      }}>
        <IconInfo />
        <span style={{ fontSize: 11.5, lineHeight: 1.55, maxWidth: 900 }}>
          Renaming carries every row that used the old label. Removing one that is
          still in use is refused, because those rows would point at a label that no
          longer exists. <strong>GST slabs, payment methods and roles are not here on
          purpose</strong> — a slab is set by law, each payment method carries
          behaviour, and permissions hang off roles.
        </span>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- stores -- */

/**
 * Stores and stock locations (ADR-013).
 *
 * The owner is never asked about "locations". They are asked whether the new
 * outlet keeps its own stock, and the mapping falls out of the answer.
 */
function Stores({ app }: { readonly app: App }) {
  const narrow = useNarrow();
  const [editing, setEditing] = useState<Store | null>(null);
  /** The platform being typed into the box under the marketplace switch. */
  const [platform, setPlatform] = useState('');
  const [ownStock, setOwnStock] = useState(true);
  const [shareWith, setShareWith] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  const [xfer, setXfer] = useState({ from: '', to: '', itemId: '', qty: '' });
  /** Folded away on a phone until somebody asks for it. */
  const [xferOpen, setXferOpen] = useState(false);
  // Its own error state: the editor's `error` renders inside the store panel,
  // which is closed while transferring — a refused transfer was failing silently.
  const [xferError, setXferError] = useState<string | null>(null);

  const locName = (id: string) =>
    app.locations.find((l) => l.id === id)?.name ?? '—';

  /**
   * The shop's marketplace list, edited where the switch that needs it lives.
   *
   * It is one list for the whole shop rather than one per outlet: the same
   * product on Meesho costs the same whichever counter entered it, and two
   * outlets keeping separate spellings of "Meesho" would price nothing.
   */
  const addPlatform = () => {
    const value = platform.trim();
    if (value === '') return;
    const already = channelsOf(app.state).some((c) => c.toLowerCase() === value.toLowerCase());
    if (already) {
      setPlatform('');
      return setError(`“${value}” is already there.`);
    }
    app.saveLists({ ...app.lists, channels: [...channelsOf(app.state), value] });
    setPlatform('');
    setError(null);
  };

  /** Nothing entered is thrown away — the figures wait for the platform to come back. */
  const dropPlatform = (name: string) => {
    app.saveLists({ ...app.lists, channels: channelsOf(app.state).filter((c) => c !== name) });
    setError(null);
  };

  const save = () => {
    if (!editing) return;
    if (editing.name.trim() === '') return setError('The store needs a name.');
    // +1 for the device letter every till adds (SHR1A): see registerDevice.
    const len = editing.prefix.length + editing.deviceCode.length + 1 + 4 + 2 + 5;
    if (len > 16) return setError(`With a device letter, invoice numbers would be ${len} characters; GST allows 16. Keep the prefix and counter code to 4 characters together.`);
    const clash = app.stores.find(
      (st) => st.id !== editing.id &&
        st.prefix === editing.prefix && st.deviceCode === editing.deviceCode,
    );
    if (clash) return setError(`"${clash.name}" already uses ${editing.prefix}${editing.deviceCode}. Two tills must never share a series.`);

    const isNew = !app.stores.some((st) => st.id === editing.id);
    let locationId = editing.stockLocationId;
    if (isNew) {
      if (ownStock) {
        locationId = `loc-${Date.now()}`;
        app.saveLocation({ id: locationId, name: `${editing.name.trim()} — stock`, active: true });
      } else {
        if (shareWith === '') return setError('Pick the store it shares stock with.');
        locationId = shareWith;
      }
    }
    app.saveStore({ ...editing, name: editing.name.trim(), stockLocationId: locationId });
    setEditing(null);
    setError(null);
  };

  const doTransfer = () => {
    const qty = Number(xfer.qty);
    if (!xfer.itemId) return setXferError('Choose an item to move.');
    if (!xfer.from || !xfer.to) return setXferError('Choose both a source and a destination.');
    if (!Number.isFinite(qty) || qty <= 0) return setXferError('Enter how many to move.');
    const refused = app.transfer({
      fromLocationId: xfer.from, toLocationId: xfer.to,
      itemId: xfer.itemId, qty, note: 'Manual transfer',
    });
    if (refused !== null) return setXferError(refused);
    setXfer({ from: '', to: '', itemId: '', qty: '' });
    setXferError(null);
  };

  return (
    <div style={paneRow(narrow)}>
      <div style={{
        flexGrow: 1, background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 'var(--r-card)', overflow: 'hidden', display: 'flex', flexDirection: 'column', minWidth: 0,
        ...listPane(narrow, editing !== null),
      }}>
        <div style={listHeader(narrow)}>
          <span style={listHeading(narrow)}>
            {app.stores.length} store{app.stores.length === 1 ? '' : 's'} · {app.locations.length} stock location{app.locations.length === 1 ? '' : 's'}
          </span>
          <button
            onClick={() => {
              setEditing({
                id: `st-${Date.now()}`, name: '', line2: '', stockLocationId: '',
                gstin: app.store?.gstin ?? '',
                prefix: 'SHR', deviceCode: String(app.stores.length + 1), active: true,
              });
              setOwnStock(true);
              setShareWith(app.stores[0]?.stockLocationId ?? '');
              setError(null);
            }}
            style={{
              height: 'var(--h-sm)', padding: '0 14px', borderRadius: 'var(--r-ctl)',
              background: 'var(--brand)', color: '#fff', display: 'flex',
              alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 600, flexShrink: 0, whiteSpace: 'nowrap',
            }}
          >
            <IconPlus />
            Add store
          </button>
        </div>

        <div style={{
          flexGrow: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 7,
          // overflow-y:auto makes overflow-x compute to auto too, which slices a
          // block's shadow flush against both sides. This is the room it needs.
          padding: '8px 11px 10px',
        }}>
          {app.stores.map((st) => {
            const sharing = app.sharingLocation(st.stockLocationId);
            return (
              <button
                key={st.id}
                onClick={() => { setEditing(st); setError(null); }}
                className="stack-block flat"
                data-selected={editing?.id === st.id ? 'true' : undefined}
                style={{
                  display: 'flex', alignItems: 'center', gap: 12, width: '100%',
                  padding: '12px 15px', textAlign: 'left',
                  opacity: st.active ? 1 : 0.5,
                }}
              >
                <span style={{ display: 'flex', flexDirection: 'column', gap: 3, flexGrow: 1, minWidth: 0 }}>
                  <span style={{
                    fontSize: 13.5, fontWeight: 500,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>
                    {st.name}
                    {st.id === app.state.currentStoreId && (
                      <span style={{ fontSize: 10, color: 'var(--ok)', fontWeight: 600, marginLeft: 8 }}>OPEN</span>
                    )}
                  </span>
                  <span className="num" style={{
                    fontSize: 10.5, color: 'var(--faint)',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>
                    {st.prefix}{st.deviceCode}/…  ·  {locName(st.stockLocationId)}
                  </span>
                </span>
                <span style={{
                  fontSize: 10, fontWeight: 600, letterSpacing: '0.04em', padding: '3px 8px',
                  borderRadius: 6, flexShrink: 0, whiteSpace: 'nowrap',
                  background: sharing.length > 1 ? 'var(--tier-bg)' : 'var(--fill)',
                  color: sharing.length > 1 ? 'var(--tier)' : 'var(--muted)',
                  border: `1px solid ${sharing.length > 1 ? 'var(--tier-border)' : 'var(--fill-strong)'}`,
                }}>
                  {sharing.length > 1 ? `SHARED ×${sharing.length}` : 'OWN STOCK'}
                </span>
              </button>
            );
          })}
        </div>

        {app.locations.length > 1 && (
          <div style={{
            borderTop: '1px solid var(--rule)', display: 'flex', flexDirection: 'column',
            padding: narrow ? '8px 12px' : '14px 16px', gap: narrow ? 8 : 10, flexShrink: 0,
          }}>
            {/*
              Four fields, a button and four lines of explanation took two thirds
              of a phone screen and pushed the store list into a strip at the top.
              A transfer is a thing you do now and then, not something to keep on
              screen, so on a phone it is one line until it is opened.
            */}
            {narrow ? (
              <button
                onClick={() => setXferOpen(!xferOpen)}
                aria-expanded={xferOpen}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left',
                  fontSize: 12.5, fontWeight: 600, color: 'var(--muted)', padding: '2px 0',
                }}
              >
                <span style={{ flexGrow: 1 }}>Move stock between locations</span>
                <span style={{ fontSize: 11, color: 'var(--faint)' }}>{xferOpen ? 'Close' : 'Open'}</span>
              </button>
            ) : (
              <span style={{ fontSize: 13, fontWeight: 600 }}>Move stock between locations</span>
            )}
            {(!narrow || xferOpen) && (<>
            <div style={narrow
              ? { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, alignItems: 'end' }
              : { display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <Field label="Item" wide>
                <select style={input} value={xfer.itemId} onChange={(e) => setXfer({ ...xfer, itemId: e.target.value })}>
                  <option value="">Choose…</option>
                  {app.state.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select>
              </Field>
              <Field label="From">
                <select style={input} value={xfer.from} onChange={(e) => setXfer({ ...xfer, from: e.target.value })}>
                  <option value="">Choose…</option>
                  {app.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </Field>
              <Field label="To">
                <select style={input} value={xfer.to} onChange={(e) => setXfer({ ...xfer, to: e.target.value })}>
                  <option value="">Choose…</option>
                  {app.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </Field>
              <Field label="Qty">
                <input style={input} className="num" value={xfer.qty} onChange={(e) => setXfer({ ...xfer, qty: e.target.value })} />
              </Field>
              <button onClick={doTransfer} style={{
                height: 'var(--h-md)', padding: '0 16px', borderRadius: 'var(--r-ctl)',
                background: 'var(--ok)', color: '#fff', fontSize: 12.5, fontWeight: 600,
              }}>
                Transfer
              </button>
            </div>
            {xferError !== null && (
              <div style={{
                fontSize: 12.5, color: '#8a5d09', background: 'var(--warn-bg)',
                border: '1px solid var(--warn-border)', borderRadius: 'var(--r-ctl)',
                padding: '10px 12px', lineHeight: 1.5,
              }}>
                {xferError}
              </div>
            )}
            {/*
              The full note is four lines, which is a screenful on a phone. The
              part that changes what somebody does — that a transfer across GST
              registrations is refused — stays; the rest is on the laptop.
            */}
            <span style={{ fontSize: 11, color: 'var(--faint)', lineHeight: 1.5 }}>
              {narrow
                ? 'Both ledger rows are written at once. Moving stock between different GST registrations is refused here.'
                : `A transfer writes two ledger rows at once — out of one location, into the
                   other — so stock is never in limbo. Goods are treated as arriving
                   immediately; there is no in-transit state. Moving stock between different
                   GST registrations is a taxable supply and is refused here.`.replace(/\s+/g, ' ')}
            </span>
            </>)}
          </div>
        )}
      </div>

      <div style={{
        width: 400, flexShrink: 0, background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 'var(--r-card)', padding: narrow ? 14 : 18, display: 'flex', flexDirection: 'column',
        gap: 12, overflowY: 'auto',
        ...detailPane(narrow, editing !== null),
      }}>
        {narrow && editing !== null && <BackBar label="Stores" onBack={() => { setEditing(null); setError(null); }} />}
        {editing === null ? (
          <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--faint)', padding: 24 }}>
            <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 6 }}>Pick a store to edit</div>
            <div style={{ fontSize: 12.5, lineHeight: 1.5 }}>
              Or add one. Two counters in the same shop can share stock; separate
              outlets keep their own.
            </div>
          </div>
        ) : (
          <>
            <span style={{ fontSize: 14, fontWeight: 600 }}>
              {app.stores.some((st) => st.id === editing.id) ? 'Edit store' : 'New store'}
            </span>

            <Field label="Store name">
              <input style={input} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            </Field>
            <Field label="Counter / branch line">
              <input style={input} value={editing.line2} onChange={(e) => setEditing({ ...editing, line2: e.target.value })} />
            </Field>

            <div style={{ display: 'flex', gap: 10 }}>
              <Field label="Invoice prefix">
                <input style={input} maxLength={3} value={editing.prefix}
                  onChange={(e) => setEditing({ ...editing, prefix: e.target.value.toUpperCase() })} />
              </Field>
              <Field label="Counter code">
                <input style={input} maxLength={2} value={editing.deviceCode}
                  onChange={(e) => setEditing({ ...editing, deviceCode: e.target.value.toUpperCase() })} />
              </Field>
            </div>
            <span style={{ fontSize: 11, color: 'var(--faint)', lineHeight: 1.5 }}>
              Every device bills on its own letter in this store's series — <code className="num">{editing.prefix}{editing.deviceCode}A/2627/00001</code>,{' '}
              <code className="num">{editing.prefix}{editing.deviceCode}B/…</code> — so two tills never issue the same number.
            </span>

            <div style={{ height: 1, background: 'var(--rule)', margin: '2px 0' }} />
            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 12.5 }}>
              <input
                type="checkbox"
                checked={editing.ecommerce === true}
                onChange={(e) => setEditing({ ...editing, ecommerce: e.target.checked })}
                style={{ marginTop: 3 }}
              />
              <span>
                <strong style={{ fontWeight: 600 }}>This outlet sells on marketplaces</strong>
                <span style={{ display: 'block', fontSize: 11, color: 'var(--faint)', lineHeight: 1.5 }}>
                  Turns on a cost and a price per platform on every item — Meesho, Amazon and the rest
                  each take a different cut.
                </span>
              </span>
            </label>

            {editing.ecommerce === true && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingLeft: 26 }}>
                <span style={{ fontSize: 11, color: 'var(--faint)', fontWeight: 600, letterSpacing: '0.03em' }}>
                  PLATFORMS PRICED SEPARATELY
                </span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {channelsOf(app.state).map((c) => (
                    <span
                      key={c}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 6, padding: '4px 6px 4px 10px',
                        borderRadius: 'var(--r-ctl)', background: 'var(--ok-bg)', color: 'var(--ok)',
                        border: '1px solid var(--ok-border)', fontSize: 12, fontWeight: 600,
                      }}
                    >
                      {c}
                      <button
                        aria-label={`Remove ${c}`}
                        title={`Stop pricing ${c} separately`}
                        onClick={() => dropPlatform(c)}
                        style={{ color: 'inherit', opacity: 0.7, fontSize: 14, lineHeight: 1, padding: '0 2px' }}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  {channelsOf(app.state).length === 0 && (
                    <span style={{ fontSize: 11.5, color: 'var(--faint)' }}>
                      None yet — add the first one below.
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    aria-label="New platform"
                    style={{ ...input, flexGrow: 1 }}
                    placeholder="Myntra, JioMart, your own website…"
                    value={platform}
                    onChange={(e) => setPlatform(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPlatform(); } }}
                  />
                  <button
                    onClick={addPlatform}
                    style={{
                      height: 'var(--h-md)', padding: '0 16px', borderRadius: 'var(--r-ctl)',
                      background: 'var(--ok)', color: '#fff', fontSize: 12.5, fontWeight: 600, flexShrink: 0,
                    }}
                  >
                    Add platform
                  </button>
                </div>
                <span style={{ fontSize: 10.5, color: 'var(--faint)', lineHeight: 1.5 }}>
                  Each one adds a cost and a price box on every item, and a column in the item
                  spreadsheet. Removing a platform keeps the figures already entered — add it back
                  and they return. The list is shared by every outlet in this shop.
                </span>
              </div>
            )}

            {!app.stores.some((st) => st.id === editing.id) && (
              <>
                <div style={{ height: 1, background: 'var(--rule)', margin: '2px 0' }} />
                <Field label="Does this outlet keep its own stock?">
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {[
                      { v: true, l: 'Yes — its own stock', d: 'A separate pool. Reorders on its own.' },
                      { v: false, l: 'No — shares stock', d: 'One pool. Sell here, it drops there too.' },
                    ].map((o) => {
                      const on = ownStock === o.v;
                      return (
                        <button key={o.l} onClick={() => setOwnStock(o.v)} style={{
                          display: 'flex', flexDirection: 'column', gap: 2, padding: '9px 12px',
                          borderRadius: 'var(--r-ctl)', textAlign: 'left',
                          background: on ? 'var(--brand-soft)' : 'var(--surface)',
                          border: `1px solid ${on ? 'var(--brand)' : 'var(--border)'}`,
                        }}>
                          <span style={{ fontSize: 12.5, fontWeight: on ? 600 : 500, color: on ? 'var(--brand)' : 'var(--text)' }}>{o.l}</span>
                          <span style={{ fontSize: 11, color: 'var(--faint)' }}>{o.d}</span>
                        </button>
                      );
                    })}
                  </div>
                </Field>

                {!ownStock && (
                  <Field label="Shares stock with">
                    <select style={input} value={shareWith} onChange={(e) => setShareWith(e.target.value)}>
                      <option value="">Choose…</option>
                      {app.stores.filter((st) => st.active).map((st) => (
                        <option key={st.id} value={st.stockLocationId}>{st.name}</option>
                      ))}
                    </select>
                  </Field>
                )}
              </>
            )}

            {error && (
              <div style={{
                fontSize: 12.5, color: '#8a5d09', background: 'var(--warn-bg)',
                border: '1px solid var(--warn-border)', borderRadius: 'var(--r-ctl)', padding: '9px 12px',
              }}>
                {error}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, paddingTop: 4 }}>
              <button onClick={save} style={{
                flexGrow: 1, height: 'var(--h-lg)', borderRadius: 'var(--r-btn)', background: 'var(--ok)',
                color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
                gap: 7, fontSize: 13.5, fontWeight: 600,
              }}>
                <IconCheck />
                Save store
              </button>
              <button onClick={() => { setEditing(null); setError(null); }} style={{
                height: 'var(--h-lg)', padding: '0 16px', borderRadius: 'var(--r-btn)',
                background: 'var(--surface)', border: '1px solid var(--border)',
                color: 'var(--muted)', fontSize: 13,
              }}>
                Cancel
              </button>
            </div>

            <div style={{ display: 'flex', gap: 8, color: 'var(--faint)', paddingTop: 4 }}>
              <IconInfo />
              <span style={{ fontSize: 11, lineHeight: 1.5 }}>
                Changing which stock a store draws on never rewrites history — past
                movements stay where they happened.
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ staff -- */

const ALL_PERMS: readonly Permission[] = [
  'invoice.create', 'price.override', 'price.wholesale', 'item.manage', 'cost.view',
  'stock.adjust', 'khata.view', 'khata.write', 'report.sales.view', 'report.pnl.view',
  'user.manage', 'settings.manage', 'money.view', 'money.manage',
];

/**
 * What each permission means to the person granting it.
 *
 * The identifiers are for the code; a shop owner deciding whether their cashier
 * should see `report.pnl.view` has to guess, and guessing wrong about that one
 * is how a cashier ends up seeing the margin.
 */
const PERM_LABEL: Readonly<Record<Permission, string>> = {
  'invoice.create': 'Make bills and take payment',
  'invoice.edit': 'Edit bills (cancels and reissues)',
  'price.override': 'Change a price while billing',
  'price.wholesale': 'Give wholesale rates',
  'item.manage': 'Add and edit items',
  'cost.view': 'See what stock cost you',
  'stock.adjust': 'Correct stock counts',
  'money.view': 'See cash, bank and the money plan',
  'money.manage': 'Record purchases, owner money and counts; edit the plan',
  'khata.view': 'See who owes money',
  'khata.write': 'Record udhaar and payments',
  'report.sales.view': 'See sale history',
  'report.pnl.view': 'See profit and loss',
  'user.manage': 'Add and remove staff',
  'settings.manage': 'Change shop settings',
};

/** The role in plain words, with what it is for. */
const ROLE_LABEL: Readonly<Record<string, { name: string; detail: string }>> = {
  MANAGER: { name: 'Manager', detail: 'Runs the shop. Everything except changing plan and owner settings.' },
  CASHIER: { name: 'Cashier', detail: 'Bills and takes payment. Never sees cost or profit.' },
  ACCOUNTANT: { name: 'Accountant', detail: 'Books, khata and reports. Does not touch stock.' },
  STOCK_CLERK: { name: 'Stock clerk', detail: 'Receives and counts stock. No money, no reports.' },
};

/**
 * Roles an owner or manager may hand out. OWNER is deliberately absent: it comes
 * from signing up, never from a grant, or a manager could promote themselves past
 * the person who hired them. The server refuses it too.
 */
const GRANTABLE_ROLES: readonly Role[] = ['MANAGER', 'CASHIER', 'ACCOUNTANT', 'STOCK_CLERK'];

/**
 * Staff, backed by real server accounts.
 *
 * This list used to live in the browser, and "Switch to" let anyone become
 * anyone with no password — fine as a preview of permissions, useless and
 * dangerous as access control. Everyone here now has their own login: they sign
 * in with their own phone number, and the audit trail names a person rather than
 * "the shop".
 */
function Staff({ app }: { readonly app: App }) {
  const narrow = useNarrow();
  const [people, setPeople] = useState<readonly ServerStaff[] | null>(null);
  /** Adding somebody is two steps: their details, then the code we emailed them. */
  const [staffStage, setStaffStage] = useState<'details' | 'code'>('details');
  const [staffCode, setStaffCode] = useState('');
  const [editing, setEditing] = useState<Draft | null>(null);
  /** Whose signature is being set. Separate from the access editor on purpose. */
  const [signing, setSigning] = useState<ServerStaff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const out = await api.listStaff();
      // Stores come back as server keys (lib/storeKey); name them as this shop does.
      setPeople(out.staff.map((p) => ({ ...p, storeIds: fromStoreKeys(p.storeIds, app.allStores) })));
      setError(null);
    } catch (e) {
      setPeople([]);
      setError(e instanceof ApiError ? e.message : 'Could not load the people on this shop.');
    }
  }, [app.allStores]);

  useEffect(() => { void load(); }, [load]);

  // The people who work at THIS store: the owner and anyone for every store, plus
  // those pinned here. Each store keeps its own team.
  const here = people === null ? null
    : people.filter((p) => p.storeIds === null || p.storeIds.includes(app.state.currentStoreId));

  /**
   * Emails a code to the person being added.
   *
   * They are usually standing at the counter — this is the shop proving the
   * address works and belongs to them before a login is bound to it. A typo here
   * used to create an account nobody could ever sign into or reset.
   */
  const sendStaffCode = async () => {
    if (editing === null) return;
    setBusy(true);
    setError(null);
    try {
      await api.requestOtp(editing.email);
      setStaffStage('code');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not send the code. Check the address.');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (editing === null) return;
    setBusy(true);
    setError(null);
    try {
      if (editing.userId === null) {
        await api.addStaff({
          name: editing.name, email: editing.email, password: editing.password,
          role: editing.role, title: editing.title.trim() || null,
          storeIds: toStoreKeys(editing.storeIds), permissions: editing.extra,
          code: staffCode,
        });
      } else {
        await api.updateStaff(editing.userId, {
          role: editing.role, title: editing.title.trim() || null,
          storeIds: toStoreKeys(editing.storeIds),
          permissions: editing.extra, active: editing.active,
        });
      }
      await load();
      setEditing(null);
      setStaffStage('details');
      setStaffCode('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const isNew = editing?.userId === null;
  const canSave = editing !== null && !busy && (
    isNew
      ? editing.name.trim() !== '' && editing.email.trim() !== '' && editing.password.length >= 8
        // On the second step the code is what is missing, not the details.
        && (staffStage === 'details' || staffCode.length === 6)
      : true
  ) && (editing.storeIds === null || editing.storeIds.length > 0);

  return (
    <div style={paneRow(narrow)}>
      <div style={{
        flexGrow: 1, background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 'var(--r-card)', overflow: 'hidden', display: 'flex', flexDirection: 'column',
        ...listPane(narrow, editing !== null),
      }}>
        <div style={listHeader(narrow)}>
          <span style={listHeading(narrow)}>
            {here === null ? 'Loading…' : `${here.length} ${here.length === 1 ? 'person' : 'people'}${app.allStores.length > 1 ? ` at ${app.store?.name ?? 'this store'}` : ''}`}
          </span>
          <button
            onClick={() => {
              setError(null); setStaffStage('details'); setStaffCode('');
              // With more than one store, a new person works at the store that is open.
              setEditing({ ...blankDraft(), storeIds: app.allStores.length > 1 ? [app.state.currentStoreId] : null });
            }}
            style={{
              height: 'var(--h-sm)', padding: '0 14px', borderRadius: 'var(--r-ctl)', background: 'var(--brand)',
              color: '#fff', display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 600, flexShrink: 0, whiteSpace: 'nowrap',
            }}
          >
            <IconPlus />
            Add person
          </button>
        </div>

        <div style={{
          flexGrow: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 7,
          // overflow-y:auto makes overflow-x compute to auto too, which slices a
          // block's shadow flush against both sides. This is the room it needs.
          padding: '8px 11px 10px',
        }}>
          {(here ?? []).map((s) => (
            <div
              key={s.userId}
              className="stack-block"
              data-selected={editing?.userId === s.userId ? 'true' : undefined}
              style={{
                display: 'flex', alignItems: 'center', gap: 12, padding: '12px 15px', minWidth: 0,
                opacity: s.active ? 1 : 0.5,
              }}
            >
              <button
                onClick={() => { setError(null); setEditing(draftOf(s)); }}
                disabled={s.role === 'OWNER'}
                title={s.role === 'OWNER' ? 'The owner\'s access cannot be changed here.' : ''}
                style={{
                  // Without a floor of nothing this never shrinks, and the
                  // address inside it pushes the role chip off the card.
                  display: 'flex', alignItems: 'center', gap: 12, flexGrow: 1, minWidth: 0,
                  textAlign: 'left',
                  cursor: s.role === 'OWNER' ? 'default' : 'pointer',
                }}
              >
                <span style={{
                  width: 34, height: 34, flexShrink: 0,
                  borderRadius: '50%', background: 'var(--accent-soft)', color: 'var(--brand)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 600,
                }}>
                  {s.name.split(' ').map((w) => w[0]).slice(0, 2).join('') || '?'}
                </span>
                {/*
                  An address is long and a phone is narrow: without somewhere to
                  end, "ramesh.kumar@example.com" pushed the role chip off the
                  card. Both lines end in an ellipsis, and the stores a person
                  works at join the second line rather than taking a column.
                */}
                <span style={{ display: 'flex', flexDirection: 'column', gap: 2, flexGrow: 1, minWidth: 0 }}>
                  <span style={{
                    fontSize: 13, fontWeight: 500,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>
                    {s.name || 'Unnamed'}
                    {s.userId === app.staff?.id && (
                      <span style={{ fontSize: 10.5, color: 'var(--ok)', fontWeight: 600, marginLeft: 8 }}>YOU</span>
                    )}
                  </span>
                  <span style={{
                    fontSize: 10.5, color: 'var(--faint)',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>
                    {/* The shop's own word for the job leads; the email identifies. */}
                    {s.title ? `${s.title} · ` : ''}{s.email}
                    {narrow && ` · ${scope(s)}`}
                  </span>
                </span>
                {!narrow && (
                  <span style={{ fontSize: 10.5, color: 'var(--faint)', flexShrink: 0 }}>
                    {scope(s)}
                  </span>
                )}
                <span style={{
                  fontSize: 10, fontWeight: 600, letterSpacing: '0.04em', padding: '3px 8px', flexShrink: 0,
                  borderRadius: 'var(--r-ctl)', background: 'var(--fill)', color: 'var(--muted)', border: '1px solid var(--fill-strong)',
                }}>
                  {s.role}
                </span>
              </button>
              {/*
                Its own control, beside the row rather than inside the access
                editor. The owner's access cannot be changed here — that button
                is disabled — and the owner is usually the person who signs the
                bills, so a signature kept inside that editor would be one the
                owner could never set.
              */}
              <button
                onClick={() => setSigning(s)}
                aria-label={`Signature for ${s.name || 'this person'}`}
                title="The signature printed on the bills this person raises"
                style={{
                  flexShrink: 0, height: 'var(--h-sm)', padding: '0 10px', borderRadius: 'var(--r-ctl)',
                  border: '1px solid var(--border)', background: 'var(--surface)',
                  display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 600,
                  color: hasSignature(app.state, s.userId) ? 'var(--ok)' : 'var(--muted)',
                }}
              >
                {hasSignature(app.state, s.userId) ? 'Signed' : 'Signature'}
              </button>
              {!s.active && <span style={{ fontSize: 10.5, color: 'var(--danger)', fontWeight: 600 }}>OFF</span>}
            </div>
          ))}
        </div>

        <div style={{ padding: '11px 16px', borderTop: '1px solid var(--rule)', display: 'flex', gap: 9, color: 'var(--faint)' }}>
          <IconInfo />
          <span style={{ fontSize: 11.5, lineHeight: 1.5 }}>
            Everyone signs in with their own email and password. Switching someone
            off ends their session at once — not when their token happens to expire.
          </span>
        </div>
      </div>

      {signing !== null && (
        <SignatureSheet app={app} who={signing} onClose={() => setSigning(null)} />
      )}

      <div style={{
        width: 400, flexShrink: 0, background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 'var(--r-card)', padding: narrow ? 14 : 18, display: 'flex', flexDirection: 'column',
        gap: 12, overflowY: 'auto',
        ...detailPane(narrow, editing !== null),
      }}>
        {narrow && editing !== null && <BackBar label="Staff" onBack={() => setEditing(null)} />}
        {error !== null && (
          <div style={{
            fontSize: 12.5, color: '#8a5d09', background: 'var(--warn-bg)',
            border: '1px solid var(--warn-border)', borderRadius: 'var(--r-ctl)',
            padding: '10px 12px', lineHeight: 1.5,
          }}>
            {error}
          </div>
        )}

        {editing === null ? (
          <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--faint)', padding: 24 }}>
            <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 6 }}>Pick someone to edit</div>
            <div style={{ fontSize: 12.5, lineHeight: 1.5 }}>
              Roles are starting points — every permission can be granted individually.
            </div>
          </div>
        ) : (
          <>
            <span style={{ fontSize: 14, fontWeight: 600 }}>
              {isNew ? 'New person' : editing.name}
            </span>

            {isNew ? (
              <>
                <Field label="Name">
                  <input style={input} value={editing.name}
                         onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                </Field>
                <Field label="Email — this is their login">
                  <input style={input} type="email" value={editing.email} autoComplete="off"
                         onChange={(e) => setEditing({ ...editing, email: e.target.value })} />
                </Field>
                <Field label="Password (8 characters or more)">
                  <input style={input} type="password" value={editing.password} autoComplete="new-password"
                         onChange={(e) => setEditing({ ...editing, password: e.target.value })} />
                </Field>
                <div style={{ fontSize: 11.5, color: 'var(--faint)', lineHeight: 1.5, marginTop: -4 }}>
                  Give them this password and ask them to change it. Sending a link instead
                  is on the list; it is not built yet.
                </div>
              </>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--faint)', lineHeight: 1.6 }}>
                <span>{editing.email}</span> — their login. Name and email are
                theirs to change, not the shop's.
              </div>
            )}

            {/*
              Free text, because a shop's word for a job is its own business.
              It appears wherever the person does and grants nothing — the role
              below is what decides access.
            */}
            <Field label="Job title (optional)">
              <input
                style={input}
                value={editing.title}
                maxLength={60}
                placeholder={ROLE_LABEL[editing.role]?.name ?? 'Cashier'}
                onChange={(e) => setEditing({ ...editing, title: e.target.value })}
              />
            </Field>

            {/*
              Cards rather than a dropdown: the role decides what this person can
              see, and "ACCOUNTANT" in a select tells an owner nothing about that.
              Each one says what the job is allowed to do.
            */}
            <Field label="Role">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {GRANTABLE_ROLES.map((r) => {
                  const on = editing.role === r;
                  const label = ROLE_LABEL[r];
                  return (
                    <button
                      key={r}
                      onClick={() => setEditing({ ...editing, role: r as Role, extra: [] })}
                      style={{
                        display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2,
                        textAlign: 'left', padding: '9px 11px', borderRadius: 'var(--r-ctl)',
                        border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
                        background: on ? 'var(--accent-soft)' : 'var(--surface)',
                      }}
                    >
                      <span style={{ fontSize: 13, fontWeight: on ? 600 : 500 }}>{label?.name ?? r}</span>
                      <span style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.4 }}>
                        {label?.detail}
                      </span>
                    </button>
                  );
                })}
              </div>
            </Field>

            {app.allStores.filter((st) => st.active).length > 1 && (
              <Field label="Which stores can this person open?">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <label style={{
                    display: 'flex', alignItems: 'center', gap: 9, fontSize: 12.5,
                    padding: '6px 8px', borderRadius: 'var(--r-ctl)',
                    background: editing.storeIds === null ? 'var(--brand-soft)' : 'transparent',
                  }}>
                    <input type="radio" checked={editing.storeIds === null}
                           onChange={() => setEditing({ ...editing, storeIds: null })} />
                    <span style={{ fontWeight: editing.storeIds === null ? 600 : 400 }}>Every store</span>
                    <span style={{ fontSize: 11, color: 'var(--faint)' }}>including new ones</span>
                  </label>
                  <label style={{
                    display: 'flex', alignItems: 'center', gap: 9, fontSize: 12.5,
                    padding: '6px 8px', borderRadius: 'var(--r-ctl)',
                    background: editing.storeIds !== null ? 'var(--brand-soft)' : 'transparent',
                  }}>
                    <input type="radio" checked={editing.storeIds !== null}
                           onChange={() => setEditing({ ...editing, storeIds: [app.state.currentStoreId] })} />
                    <span style={{ fontWeight: editing.storeIds !== null ? 600 : 400 }}>Only the ones I pick</span>
                  </label>

                  {editing.storeIds !== null && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, paddingLeft: 26 }}>
                      {app.allStores.filter((st) => st.active).map((st) => {
                        const on = editing.storeIds?.includes(st.id) ?? false;
                        return (
                          <label key={st.id} style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 12 }}>
                            <input
                              type="checkbox" checked={on}
                              onChange={(e) => setEditing({
                                ...editing,
                                storeIds: e.target.checked
                                  ? [...(editing.storeIds ?? []), st.id]
                                  : (editing.storeIds ?? []).filter((x) => x !== st.id),
                              })}
                            />
                            <span>{st.name}</span>
                          </label>
                        );
                      })}
                      {editing.storeIds.length === 0 && (
                        <span style={{ fontSize: 11, color: 'var(--warn)' }}>
                          Pick at least one, or this person can open nothing.
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </Field>
            )}

            <Field label="Permissions">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {ALL_PERMS.map((p) => {
                  const fromRole = ROLE_PRESETS[editing.role].includes(p);
                  const granted = fromRole || editing.extra.includes(p);
                  const sensitive = p === 'cost.view' || p === 'report.pnl.view';
                  return (
                    <label key={p} style={{
                      display: 'flex', alignItems: 'center', gap: 9, fontSize: 12,
                      padding: '5px 8px', borderRadius: 'var(--r-ctl)',
                      background: sensitive ? 'var(--warn-bg)' : 'transparent',
                      opacity: fromRole ? 0.75 : 1,
                    }}>
                      <input
                        type="checkbox" checked={granted} disabled={fromRole}
                        onChange={(e) => setEditing({
                          ...editing,
                          extra: e.target.checked
                            ? [...editing.extra, p]
                            : editing.extra.filter((x) => x !== p),
                        })}
                      />
                      <span style={{ flexGrow: 1 }} title={p}>{PERM_LABEL[p]}</span>
                      {fromRole && <span style={{ fontSize: 10, color: 'var(--faint)' }}>from role</span>}
                    </label>
                  );
                })}
              </div>
            </Field>

            <div style={{ fontSize: 11.5, color: 'var(--faint)', lineHeight: 1.5 }}>
              The two shaded permissions expose purchase price and profit. A cashier seeing
              margin is a well-known reason shop owners stop using billing software.
            </div>

            {/*
              A new person's address is proved before a login is bound to it. They
              are usually at the counter; the code lands in their inbox and they
              read it out. A typo used to create an account nobody could sign into
              or reset.
            */}
            {isNew && staffStage === 'code' && (
              <Field label={`The 6-digit code sent to ${editing.email}`}>
                <input
                  style={{ ...input, fontSize: 20, letterSpacing: '0.3em', textAlign: 'center' }}
                  className="num" inputMode="numeric" maxLength={6} value={staffCode}
                  onChange={(e) => setStaffCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                />
              </Field>
            )}

            <div style={{ display: 'flex', gap: 8, paddingTop: 4 }}>
              <button
                onClick={() => void (isNew && staffStage === 'details' ? sendStaffCode() : save())}
                disabled={!canSave}
                style={{
                  flexGrow: 1, height: 'var(--h-lg)', borderRadius: 'var(--r-btn)',
                  background: canSave ? 'var(--ok)' : 'var(--disabled)', color: '#fff',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7,
                  fontSize: 13.5, fontWeight: 600, cursor: canSave ? 'pointer' : 'not-allowed',
                }}
              >
                <IconCheck />
                {busy ? 'Just a moment…'
                  : !isNew ? 'Save'
                  : staffStage === 'details' ? 'Email them a code'
                  : 'Create their login'}
              </button>
              {!isNew && (
                <button
                  disabled={busy}
                  onClick={() => { setEditing({ ...editing, active: !editing.active }); }}
                  style={{
                    height: 'var(--h-lg)', padding: '0 14px', borderRadius: 'var(--r-btn)', background: 'var(--surface)',
                    border: '1px solid var(--border)', color: 'var(--danger)',
                    fontSize: 13, display: 'flex', alignItems: 'center', gap: 6,
                  }}
                >
                  <IconTrash />
                  {editing.active ? 'Switch off' : 'Switch on'}
                </button>
              )}
            </div>
            {!isNew && !editing.active && (
              <div style={{ fontSize: 11.5, color: 'var(--danger)', lineHeight: 1.5 }}>
                Save to switch them off. They are signed out immediately and keep their
                history — nothing is deleted.
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** What the editor holds. `userId === null` means this person does not exist yet. */
interface Draft {
  readonly userId: string | null;
  readonly name: string;
  readonly email: string;
  /** Only ever set when creating; the server never sends one back. */
  readonly password: string;
  readonly role: Role;
  /** What the shop calls the job. Free text; grants nothing. */
  readonly title: string;
  readonly extra: readonly Permission[];
  readonly storeIds: readonly string[] | null;
  readonly active: boolean;
}

/**
 * One person's signature, on its own.
 *
 * Kept in the shop document beside the logo rather than on the staff account:
 * it is what this shop's bills carry, not a fact about the person, and the same
 * account may work at another shop whose invoices are none of this shop's
 * business. Nothing else about the person is editable here.
 */
function SignatureSheet({ app, who, onClose }: {
  readonly app: App;
  readonly who: ServerStaff;
  readonly onClose: () => void;
}) {
  const narrow = useNarrow();
  const current = app.state.settings.signatures?.[who.userId] ?? null;

  const set = (key: string | null) => {
    const rest = { ...(app.state.settings.signatures ?? {}) };
    // Removing it takes the key out rather than storing an empty string: the
    // bill asks whether there IS a signature, not whether it is blank.
    if (key === null) delete rest[who.userId]; else rest[who.userId] = key;
    app.updateSettings({ ...app.state.settings, signatures: rest });
  };

  return (
    <div
      role="dialog"
      aria-label={`Signature for ${who.name}`}
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 50, display: 'flex',
        alignItems: narrow ? 'flex-end' : 'center', justifyContent: 'center',
        padding: narrow ? 0 : 20,
        background: 'rgb(15 39 64 / 0.34)', backdropFilter: 'blur(16px) saturate(140%)',
        WebkitBackdropFilter: 'blur(16px) saturate(140%)',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: narrow ? '100%' : 420, maxWidth: narrow ? '100%' : '96vw',
          background: 'var(--bg)', boxShadow: 'var(--e-3)',
          borderRadius: narrow ? 'var(--r-sheet) var(--r-sheet) 0 0' : 'var(--r-sheet)',
          padding: narrow ? 14 : 18,
          paddingBottom: narrow ? 'max(14px, env(safe-area-inset-bottom))' : 18,
          display: 'flex', flexDirection: 'column', gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 15, fontWeight: 600, flexGrow: 1, minWidth: 0 }}>
            Signature — {who.name || 'this person'}
          </span>
          <button
            onClick={onClose}
            style={{
              height: 'var(--h-sm)', padding: '0 12px', borderRadius: 'var(--r-ctl)',
              border: '1px solid var(--border)', background: 'var(--surface)',
              fontSize: 12.5, fontWeight: 600, flexShrink: 0,
            }}
          >
            Close
          </button>
        </div>

        <span style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.55 }}>
          Printed over the signatory line on every bill this person raises, and on
          reprints of the bills they have already raised. A photo of a signature on
          white paper works; so does one drawn on a phone.
        </span>

        <ImagePicker
          label="Signature"
          shape="wide"
          value={current}
          onPicked={(key) => set(key)}
          onClear={() => set(null)}
        />

        <span style={{ fontSize: 11, color: 'var(--faint)', lineHeight: 1.5 }}>
          Bills already printed do not change. Removing it puts the blank line back.
        </span>
      </div>
    </div>
  );
}

/** The stores somebody works at, in the few words a list row has room for. */
function scope(s: ServerStaff): string {
  if (s.storeIds === null) return 'every store';
  return `${s.storeIds.length} store${s.storeIds.length === 1 ? '' : 's'}`;
}

function blankDraft(): Draft {
  return {
    userId: null, name: '', email: '', password: '',
    role: 'CASHIER', title: '', extra: [], storeIds: null, active: true,
  };
}

function draftOf(s: ServerStaff): Draft {
  return {
    userId: s.userId, name: s.name, email: s.email, password: '',
    role: s.role as Role, title: s.title ?? '', extra: s.permissions as Permission[],
    storeIds: s.storeIds, active: s.active,
  };
}


/* ------------------------------------------------------------------- shop -- */

function Shop({ app }: { readonly app: App }) {
  const narrow = useNarrow();
  const [draft, setDraft] = useState<ShopSettings>(app.state.settings);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);

  /*
   * useState captures its initial value ONCE. The shop document arrives from the
   * cloud after mount, so opening this tab quickly could leave the draft holding
   * the pre-load defaults — and pressing Save would then write those defaults
   * over the real settings. Re-sync whenever the stored settings change, but
   * never on top of edits somebody is in the middle of making.
   */
  useEffect(() => {
    if (!dirty) setDraft(app.state.settings);
  }, [app.state.settings, dirty]);

  const set = <K extends keyof ShopSettings>(k: K, v: ShopSettings[K]) => {
    setDraft({ ...draft, [k]: v });
    setDirty(true);
    setSaved(false);
  };

  const seriesLength = draft.prefix.length + draft.deviceCode.length + 4 + 2 + 5;
  const tooLong = seriesLength > 16;

  return (
    <div style={{ ...paneRow(narrow), flexDirection: narrow ? 'column' : 'row', overflowY: narrow ? 'auto' : 'visible' }}>
      <div style={{
        width: narrow ? '100%' : 460, background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 'var(--r-card)', display: 'flex', flexDirection: 'column',
        /*
         * On a laptop this card is a fixed-height box whose body scrolls, so
         * Save stays put. On a phone that made the form a letterbox — a dozen
         * fields inside a few hundred pixels, scrolling inside a page that
         * also scrolls. Here it grows to its full height and the screen
         * scrolls instead, which is how a form on a phone should behave.
         */
        ...(narrow
          ? { flexShrink: 0 }
          : { minHeight: 0, overflow: 'hidden' }),
      }}>
        {/*
          Body scrolls, Save does not.

          Measured before this change: the button sat 180px below the panel and
          needed a 198px scroll to reach, so on a laptop the settings screen
          looked like it had no way to save at all.
        */}
        <div style={{
          flexGrow: 1, display: 'flex', flexDirection: 'column', gap: 12,
          padding: narrow ? '14px 14px 12px' : '18px 18px 12px',
          ...(narrow ? {} : { minHeight: 0, overflowY: 'auto' }),
        }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>Shop details</span>
        <ImagePicker
          label="Shop logo"
          value={draft.logoKey}
          onPicked={(k) => { set('logoKey', k); app.updateSettings({ ...draft, logoKey: k }); }}
          onClear={() => { set('logoKey', null); app.updateSettings({ ...draft, logoKey: null }); }}
          shape="wide"
        />
        <Field label="Shop name"><input style={input} value={draft.shopName} onChange={(e) => set('shopName', e.target.value)} /></Field>
        <Field label="Counter / branch line"><input style={input} value={draft.line2} onChange={(e) => set('line2', e.target.value)} /></Field>
        <Field label="Address"><input style={input} value={draft.address} onChange={(e) => set('address', e.target.value)} /></Field>
        <div style={{ display: 'flex', gap: 10 }}>
          <Field label="GSTIN (optional)">
            <input style={input} className="num" value={draft.gstin} onChange={(e) => set('gstin', e.target.value)} />
          </Field>
          <Field label="State code">
            <input style={input} className="num" value={draft.stateCode} onChange={(e) => set('stateCode', e.target.value)} />
          </Field>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--faint)', lineHeight: 1.5 }}>
          GSTIN is optional — many small shops are unregistered, and demanding it at setup
          loses them. The state code decides CGST+SGST versus IGST.
        </div>

        <div style={{ height: 1, background: 'var(--rule)', margin: '4px 0' }} />

        <span style={{ fontSize: 14, fontWeight: 600 }}>Billing</span>
        <Field label="Default price mode">
          <div style={{ display: 'flex', gap: 6 }}>
            {[
              { v: 'INCLUSIVE', l: 'Tax inclusive (MRP)' },
              { v: 'EXCLUSIVE', l: 'Tax exclusive' },
              { v: 'NONTAX', l: 'No GST' },
            ].map((o) => {
              const on = draft.defaultPriceMode === o.v;
              return (
                <button key={o.l} onClick={() => set('defaultPriceMode', o.v as PriceMode)} style={{
                  flexGrow: 1, height: 'var(--h-md)', borderRadius: 'var(--r-ctl)', fontSize: 12.5, fontWeight: on ? 600 : 500,
                  background: on ? 'var(--brand)' : 'var(--surface)', color: on ? '#fff' : 'var(--muted)',
                  border: `1px solid ${on ? 'var(--brand)' : 'var(--border)'}`,
                }}>
                  {o.l}
                </button>
              );
            })}
          </div>
        </Field>

        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 12.5 }}>
          <input
            type="checkbox"
            checked={draft.showHsn === true}
            onChange={(e) => set('showHsn', e.target.checked)}
            style={{ marginTop: 3 }}
          />
          <span>
            <strong style={{ fontWeight: 600 }}>Print HSN codes on the bill</strong>
            <span style={{ display: 'block', fontSize: 11, color: 'var(--faint)', lineHeight: 1.5 }}>
              Off, so the line table is the name, the quantity and the amount. Rule 46 asks for
              the HSN column on a tax invoice for most registered shops — if your accountant
              wants it there, turn it on. The code stays on every item either way; it is what
              sets the GST rate.
            </span>
          </span>
        </label>

        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 12.5 }}>
          <input
            type="checkbox"
            checked={draft.productMapping === true}
            onChange={(e) => set('productMapping', e.target.checked)}
            style={{ marginTop: 3 }}
          />
          <span>
            <strong style={{ fontWeight: 600 }}>Product mapping</strong>
            <span style={{ display: 'block', fontSize: 11, color: 'var(--faint)', lineHeight: 1.5 }}>
              For a product that is made of others — a gift set of a jar and two lids. Each item
              gets a “Made of” box, and selling one with none on the shelf takes its parts
              instead. Switch it off and every recipe is ignored, not deleted.
            </span>
          </span>
        </label>

        <div style={{ display: 'flex', gap: 10 }}>
          <Field label="Invoice prefix"><input style={input} value={draft.prefix} maxLength={3} onChange={(e) => set('prefix', e.target.value.toUpperCase())} /></Field>
          <Field label="Counter code"><input style={input} value={draft.deviceCode} maxLength={2} onChange={(e) => set('deviceCode', e.target.value.toUpperCase())} /></Field>
        </div>

        <div style={{
          fontSize: 12, padding: '10px 12px', borderRadius: 'var(--r-ctl)',
          background: tooLong ? 'var(--warn-bg)' : 'var(--surface-alt)',
          border: `1px solid ${tooLong ? 'var(--warn-border)' : 'var(--border)'}`,
          color: tooLong ? '#8a5d09' : 'var(--muted)', lineHeight: 1.5,
        }}>
          Invoices will look like{' '}
          <code className="num">{draft.prefix}{draft.deviceCode}/2627/00001</code> ({seriesLength} characters).
          {tooLong
            ? ' That is over the 16 characters a GST invoice number may use — shorten the prefix or counter code.'
            : ' Each counter gets its own series, which is what lets a till keep billing with no internet.'}
        </div>

        </div>

        <div style={{ flexShrink: 0, padding: '0 18px 18px' }}>
        <button
          onClick={() => { app.updateSettings(draft); setSaved(true); setDirty(false); }}
          disabled={tooLong}
          style={{
            width: '100%',
            height: 'var(--h-lg)', borderRadius: 'var(--r-btn)', background: tooLong ? 'var(--disabled)' : 'var(--ok)', color: '#fff',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7,
            fontSize: 13.5, fontWeight: 600, cursor: tooLong ? 'not-allowed' : 'pointer',
          }}
        >
          <IconCheck />
          {/* "Applied", not "Saved". This button only puts the change into the
              shop; whether it reached the cloud is the top bar's business, and
              claiming success here while a save was being refused told a
              shopkeeper the opposite of the truth. */}
          {saved ? 'Applied' : 'Save settings'}
        </button>
        </div>
      </div>

      {/*
        The preview follows the form on a phone rather than sitting beside it,
        and takes the width it is given: a 300px receipt inside a 375px screen
        with padding on both sides was hanging over the edge.
      */}
      <div style={{
        flexGrow: 1, background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 'var(--r-card)', padding: narrow ? 14 : 18,
        display: 'flex', flexDirection: 'column', gap: 10,
        ...(narrow ? { marginTop: 12 } : {}),
      }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>Receipt preview</span>
        <div style={{
          width: narrow ? '100%' : 300, maxWidth: '100%',
          background: '#fff', border: '1px solid var(--border)', borderRadius: 'var(--r-ctl)',
          padding: narrow ? 13 : 16, fontFamily: 'IBM Plex Mono, monospace', fontSize: 11, lineHeight: 1.7,
        }}>
          {draft.logoKey && (
            <div style={{ textAlign: 'center' }}>
              <B2Image keyId={draft.logoKey} alt="Logo" style={{ maxWidth: '60%', height: 36, margin: '0 auto 6px' }} />
            </div>
          )}
          <div style={{ textAlign: 'center', fontWeight: 600, fontSize: 13 }}>{draft.shopName || 'Your shop'}</div>
          <div style={{ textAlign: 'center', color: 'var(--muted)' }}>{draft.address}</div>
          {draft.gstin && <div style={{ textAlign: 'center', color: 'var(--muted)' }}>GSTIN {draft.gstin}</div>}
          <div style={{ borderTop: '1px dashed var(--disabled)', margin: '8px 0' }} />
          <div>Invoice {draft.prefix}{draft.deviceCode}/2627/00001</div>
          <div style={{ color: 'var(--muted)' }}>{new Date().toLocaleString('en-IN')}</div>
          <div style={{ borderTop: '1px dashed var(--disabled)', margin: '8px 0' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Sample item × 1</span><span>285.00</span></div>
          <div style={{ borderTop: '1px dashed var(--disabled)', margin: '8px 0' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
            <span>TOTAL</span><span>₹285.00</span>
          </div>
          <div style={{ textAlign: 'center', marginTop: 10, color: 'var(--muted)' }}>
            {draft.defaultPriceMode === 'INCLUSIVE' ? 'Prices inclusive of GST' : draft.defaultPriceMode === 'EXCLUSIVE' ? 'GST added above' : 'No GST charged'}
          </div>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--faint)', lineHeight: 1.5, maxWidth: 320 }}>
          Thermal printing is not wired up yet — this only shows how the header will read.
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------- plan -- */

/**
 * The subscription tier, and today's progress against its bill allowance.
 *
 * The numbers come from the SERVER: the usage is counted from the stored shop
 * document in Asia/Kolkata time (billingDay.ts), and the enforcement happens on
 * the server at save time. This screen only explains and offers — the client is
 * not the boundary, by design.
 */
function Plan({ app }: { readonly app: App }) {
  const [catalogue, setCatalogue] = useState<readonly Plan[] | null>(null);
  const [usage, setUsage] = useState<PlanUsage | null>(app.plan);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owner = app.staff?.role === 'OWNER';

  useEffect(() => {
    void api.getPlan()
      .then((r) => { setUsage(r.plan); setCatalogue(r.plans); })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the plans.'));
  }, []);

  const choose = async (planId: string) => {
    if (!owner || planId === usage?.planId) return;
    setBusy(true);
    setError(null);
    const ok = await app.upgradePlan(planId);
    if (ok) {
      const r = await api.getPlan().catch(() => null);
      if (r) { setUsage(r.plan); setCatalogue(r.plans); }
    } else {
      setError('Could not change the plan. Try again.');
    }
    setBusy(false);
  };

  const limit = usage?.dailyBillLimit ?? null;
  const used = usage?.usedToday ?? 0;
  const pct = limit === null ? 0 : Math.min(100, Math.round((used / limit) * 100));
  const exhausted = limit !== null && used >= limit;

  return (
    <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0, overflowY: 'auto' }}>
      <section style={{
        background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-card)',
        padding: 18, display: 'flex', flexDirection: 'column', gap: 12,
      }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>Your plan</span>

        {usage === null ? (
          <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>Loading…</span>
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 10 }}>
              <span style={{ fontSize: 22, fontWeight: 600 }}>{usage.label}</span>
              <span className="num" style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                {limit === null
                  ? 'No daily limit'
                  : `${used} of ${limit} bills today`}
              </span>
            </div>

            {limit === null ? (
              <div style={{ fontSize: 12.5, color: 'var(--ok)', fontWeight: 500 }}>
                Unlimited billing — every bill is saved on this plan.
              </div>
            ) : (
              <>
                <div style={{
                  height: 8, borderRadius: 99, background: 'var(--fill)',
                  border: '1px solid var(--fill-strong)', overflow: 'hidden',
                }}>
                  <div style={{
                    width: `${pct}%`, height: '100%', borderRadius: 99,
                    background: exhausted ? 'var(--warn)' : pct >= 85 ? 'var(--warn)' : 'var(--ok)',
                  }} />
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.55 }}>
                  {exhausted ? (
                    <>Today&apos;s allowance is used up — bills made now stay safely on this
                    device and upload when it resets at midnight, or right away on a higher plan.</>
                  ) : (
                    <>The allowance resets at midnight. The limit is enforced on the server —
                    nothing is ever silently dropped; refused bills stay on this device.</>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </section>

      {error !== null && (
        <div style={{
          fontSize: 12.5, color: '#8a5d09', background: 'var(--warn-bg)',
          border: '1px solid var(--warn-border)', borderRadius: 'var(--r-ctl)',
          padding: '10px 12px', lineHeight: 1.5,
        }}>
          {error}
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <span style={{ fontSize: 13.5, fontWeight: 600, flexGrow: 1 }}>Tiers</span>
        {!owner && (
          <span style={{ fontSize: 11.5, color: 'var(--faint)' }}>
            Only the owner can change the plan.
          </span>
        )}
      </div>

      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10,
      }}>
        {(catalogue ?? []).map((p) => {
          const current = p.id === usage?.planId;
          const price = p.pricePaise === null
            ? 'Price on request'
            : `₹${(BigInt(p.pricePaise) / 100n).toString()}/month`;
          return (
            <div key={p.id} style={{
              background: 'var(--surface)', border: `1px solid ${current ? 'var(--brand)' : 'var(--border)'}`,
              borderRadius: 'var(--r-card)', padding: 16, display: 'flex', flexDirection: 'column', gap: 8,
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 600 }}>{p.label}</span>
                {current && (
                  <span style={{
                    fontSize: 10, fontWeight: 700, letterSpacing: '0.05em', padding: '3px 8px',
                    borderRadius: 6, background: 'var(--brand-soft)', color: 'var(--brand)',
                  }}>
                    CURRENT
                  </span>
                )}
              </div>
              <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                {p.dailyBillLimit === null ? 'Unlimited bills a day' : `${p.dailyBillLimit} bills a day`}
              </span>
              <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>{price}</span>
              <button
                onClick={() => void choose(p.id)}
                disabled={!owner || current || busy}
                style={{
                  marginTop: 4, height: 'var(--h-md)', borderRadius: 'var(--r-ctl)',
                  background: current ? 'var(--fill)' : 'var(--brand)', color: current ? 'var(--muted)' : '#fff',
                  fontSize: 12.5, fontWeight: 600, cursor: (!owner || current) ? 'default' : 'pointer',
                }}
              >
                {current ? 'Your plan' : busy ? '…' : 'Choose'}
              </button>
            </div>
          );
        })}
      </div>

      <div style={{ display: 'flex', gap: 9, color: 'var(--faint)', padding: '0 4px' }}>
        <IconInfo />
        <span style={{ fontSize: 11.5, lineHeight: 1.55, maxWidth: 900 }}>
          From Starter (100 bills a day) every tier up raises the daily allowance; Unlimited has
          no ceiling. An upgrade applies on the next save — no restart. Changing tiers mid-day
          is allowed; the new allowance takes effect immediately, and anything already billed
          today counts against it.
        </span>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- shared -- */

const input: React.CSSProperties = {
  width: '100%', height: 'var(--h-md)', padding: '0 10px', borderRadius: 'var(--r-ctl)',
  border: '1px solid var(--border)', background: 'var(--surface)', outline: 'none', fontSize: 13,
};

/**
 * A shop list, with the value in hand added when the list does not carry it.
 *
 * Kept in list order, the odd one last, so a dropdown never quietly rewrites
 * what it cannot show.
 */
function withOwn(list: readonly string[], own: string): readonly string[] {
  return own === '' || list.includes(own) ? list : [...list, own];
}

function Field({ label, children, wide = false }: {
  readonly label: string;
  readonly children: React.ReactNode;
  /** Takes the whole line where the fields are laid out on a grid. */
  readonly wide?: boolean;
}) {
  return (
    <label style={{
      display: 'flex', flexDirection: 'column', gap: 5, flexGrow: 1, minWidth: 0,
      ...(wide ? { gridColumn: '1 / -1' } : {}),
    }}>
      <span style={{ fontSize: 11, color: 'var(--faint)', fontWeight: 500, letterSpacing: '0.03em' }}>{label}</span>
      {children}
    </label>
  );
}

export { amount };

/* --------------------------------------------------------------- recovered -- */

const KIND_LABEL: Readonly<Record<string, string>> = {
  item: 'Item', party: 'Customer', store: 'Store', location: 'Stock location', storeItem: 'Store price',
  expense: 'Expense', settings: 'Shop settings', staff: 'Staff', device: 'Device',
  'invoice-number': 'Bill number',
};

/** One line a shopkeeper can recognise, from whatever the set-aside version was. */
function recoveredSummary(r: Recovered): string {
  const v = r.value as Record<string, unknown> | unknown[] | null;
  if (Array.isArray(v)) return `${r.recordId} — ${v.length} bills share this number`;
  if (v === null || typeof v !== 'object') return r.recordId;
  const rupees = (p: unknown) => (typeof p === 'string' ? `₹${(Number(p) / 100).toFixed(2)}` : '');
  switch (r.kind) {
    case 'item': return `${String(v['name'] ?? r.recordId)} · ${rupees(v['retailPaise'])}`;
    case 'party': return [v['name'], v['phone']].filter(Boolean).join(' · ') || r.recordId;
    case 'expense': return `${String(v['category'] ?? '')} · ${rupees(v['amountPaise'])}`;
    case 'settings': return String(v['shopName'] ?? 'Settings');
    case 'device': return `${String(v['label'] ?? r.recordId)} (letter ${String(v['letter'] ?? '—')})`;
    default: return String(v['name'] ?? r.recordId);
  }
}

/**
 * Versions set aside when two devices changed the same thing before syncing.
 * Nothing here is ever removed; restoring swaps the version back and keeps the
 * one it replaces, so every restore can itself be undone.
 *
 * Off the tab strip since the phone pass — a shopkeeper was never going to open
 * it, and it cost a section on a strip that already scrolls. Nothing was thrown
 * away: the set-aside versions are still in the document, `restoreRecovered`
 * still works, and putting a `RECOVERED` entry back in TABS brings the list
 * back exactly as it was.
 */
export function RecoveredList({ app }: { readonly app: App }) {
  const list = [...(app.state.recovered ?? [])].reverse();
  return (
    <div style={{
      flexGrow: 1, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-card)',
      overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 7, padding: '14px 12px',
    }}>
      <div style={{ padding: '0 4px 6px', fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.55, maxWidth: 680 }}>
        When two devices change the same thing before they sync, the newer change is kept and the other one is saved
        here. Nothing on this list is ever deleted. Restoring a version keeps the one it replaces, so it can be undone.
      </div>
      {list.length === 0 && (
        <div style={{ padding: '30px 4px', textAlign: 'center', fontSize: 12.5, color: 'var(--faint)' }}>
          Nothing has been set aside.
        </div>
      )}
      {list.map((r) => (
        <div key={r.id} className="stack-block flat" style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '12px 15px' }}>
          <div style={{ flexGrow: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>
              <span style={{ color: 'var(--faint)', fontWeight: 500 }}>{KIND_LABEL[r.kind] ?? r.kind}</span>
              {' · '}{recoveredSummary(r)}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--faint)', marginTop: 3, lineHeight: 1.5 }}>
              {new Date(r.at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' })}
              {' — '}{r.reason}
            </div>
          </div>
          {RESTORABLE_KINDS.has(r.kind) && (
            <button
              onClick={() => app.restoreRecovered(r.id)}
              style={{
                flexShrink: 0, height: 'var(--h-sm)', padding: '0 12px', borderRadius: 'var(--r-ctl)',
                background: 'var(--fill)', color: 'var(--text)', fontSize: 12, fontWeight: 600,
              }}
            >
              Restore this version
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
