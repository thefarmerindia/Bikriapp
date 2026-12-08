import { useEffect, useMemo, useRef, useState } from 'react';
import { milliunits, resolvePrice } from '@myshop/domain';
import type { App } from '../state/useApp';
import type { Paise } from '@myshop/domain';
import type { PricedItem } from '../state/store';
import { amount } from '../lib/format';
import { B2Image } from './B2Image';
import { useNarrow } from '../lib/viewport';
import { IconPlus, IconSearch } from './Icons';

/**
 * Browse-and-tap, alongside scan-and-type.
 *
 * The billing screen was originally search-only, on the reasoning that a barcode
 * scanner is a keyboard device. That optimised for the equipped shop and broke the
 * unequipped one — plenty of counters have no scanner at all. Both paths are
 * first-class: the field keeps focus for scanning, and every item is one tap away.
 */
export function ProductGrid({ app }: { readonly app: App }) {
  const narrow = useNarrow();
  const [query, setQuery] = useState('');
  /** The ask-at-billing item waiting for a price, or null. */
  const [asking, setAsking] = useState<PricedItem | null>(null);
  const [category, setCategory] = useState<string>('All');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    inputRef.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const categories = useMemo(() => {
    const set = new Set(app.catalogue.map((i) => i.category));
    return ['All', ...[...set].sort()];
  }, [app.catalogue]);

  const shown = useMemo(() => {
    const base = app.search(query);
    return category === 'All' ? base : base.filter((i) => i.category === category);
  }, [app, query, category]);

  const commit = (raw: string) => {
    if (app.commitScan(raw) !== undefined) setQuery('');
  };

  return (
    <div style={{
      // minHeight:0 matters: a flex item will not shrink below its content
      // without it, so the list below never got a bounded height and scrolled
      // the whole screen instead of itself — which on a phone pushed the bill
      // bar off the bottom.
      flexGrow: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0,
      padding: narrow ? 'var(--pad-screen)' : '16px 0 16px 16px',
      gap: narrow ? 10 : 12,
    }}>
      <div className="droplet search-field" style={{
        display: 'flex', alignItems: 'center', gap: 10, height: 'var(--h-xl)',
        padding: narrow ? '0 12px' : '0 16px',
        background: 'var(--surface)', borderRadius: 'var(--r-card)', flexShrink: 0,
      }}>
        <span style={{ color: 'var(--brand)', display: 'flex' }}><IconSearch /></span>
        <input
          ref={inputRef}
          value={query}
          // A phone has no scanner wedge plugged into it, and the long sentence
          // filled the box with instructions instead of leaving room to type.
          placeholder={narrow ? 'Search items' : 'Scan a barcode, or type to filter the items below…'}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit(e.currentTarget.value);
            }
            if (e.key === 'Escape') setQuery('');
          }}
          style={{
            flexGrow: 1, minWidth: 0, border: 'none', outline: 'none',
            background: 'transparent', fontSize: 15,
          }}
        />
        {/*
          The scanner badge is for a counter with a scanner on it. On a phone it
          took a third of the search bar to say something untrue — scanning
          still works if a scanner is paired, it is simply not advertised.
          A clear button takes its place, which is what a phone needs there.
        */}
        {narrow && categories.length > 1 && (
          <select
            aria-label="Category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            style={{
              flexShrink: 0, maxWidth: 120, height: 'var(--h-sm)', borderRadius: 'var(--r-ctl)',
              border: '1px solid var(--border)', background: 'var(--surface)',
              fontSize: 12.5, color: category === 'All' ? 'var(--muted)' : 'var(--text)',
              fontWeight: category === 'All' ? 500 : 600, padding: '0 6px',
            }}
          >
            {categories.map((c) => <option key={c} value={c}>{c === 'All' ? 'All items' : c}</option>)}
          </select>
        )}
        {/*
          No "Scanner ready" badge. It announced a capability rather than
          offering an action, and it was wrong as often as it was right — a
          counter with no scanner plugged in read it as a promise. Scanning
          still works exactly as before: the box takes a barcode and the Enter
          a scanner sends.
        */}
        {query !== '' && (
          <button
            onClick={() => setQuery('')}
            aria-label="Clear the search"
            style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--faint)', padding: '6px 4px', flexShrink: 0 }}
          >
            Clear
          </button>
        )}
      </div>

      {/*
        Two rows of chrome over a grid is one too many on a 640px-tall screen:
        the search, the chips and the first row of products left nothing for
        the products. On a phone the categories become one control beside the
        search — same filter, a third of the height.
      */}
      <div style={{
        display: narrow ? 'none' : 'flex', gap: 6, flexWrap: 'wrap', flexShrink: 0,
      }}>
        {categories.map((c) => {
          const on = c === category;
          return (
            <button
              key={c}
              onClick={() => setCategory(c)}
              style={{
                fontSize: 12, fontWeight: on ? 600 : 500, padding: '6px 13px', borderRadius: 'var(--r-chip)',
                background: on ? 'var(--brand)' : 'var(--surface)',
                color: on ? '#fff' : 'var(--muted)',
                border: `1px solid ${on ? 'var(--brand)' : 'var(--border)'}`,
              }}
            >
              {c}
            </button>
          );
        })}
      </div>

      {asking !== null && (
        <PricePrompt
          item={asking}
          canSeeCost={app.can('cost.view')}
          onCancel={() => setAsking(null)}
          onConfirm={(retail, cost) => {
            // A copy of the item carrying THIS job's numbers. Everything
            // downstream — tax, totals, the saved line — treats it as an
            // ordinary item, so no pricing code had to learn about services.
            app.add({ ...asking, retail, cost });
            setAsking(null);
          }}
        />
      )}

      <div style={{ flexGrow: 1, overflowY: 'auto', minHeight: 0 }}>
        {shown.length === 0 ? (
          <div style={{
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            gap: 6, padding: 48, color: 'var(--faint)',
          }}>
            <span style={{ fontSize: 14, fontWeight: 500 }}>Nothing matches “{query}”</span>
            <span style={{ fontSize: 12.5 }}>Try a different word, or add the item under Manage.</span>
          </div>
        ) : (
          <div style={{
            display: 'grid',
            // Two to a row on a phone, without letting a card get so narrow
            // that "Fortune Sunflower Oil 1L" stacks one word per line.
            gridTemplateColumns: `repeat(auto-fill, minmax(${narrow ? 148 : 168}px, 1fr))`,
            gap: narrow ? 8 : 10,
          }}>
            {shown.map((item) => (
              <Card
                key={item.id}
                item={item}
                stock={app.stockOf(item.id)}
                fromParts={app.sellable(item.id).fromParts}
                narrow={narrow}
                wholesale={app.party?.isWholesale ?? false}
                onAdd={() => (item.askAtBilling ? setAsking(item) : app.add(item))}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Card({
  item, stock, fromParts, wholesale, narrow, onAdd,
}: {
  readonly item: PricedItem; readonly stock: number;
  /** How many more its parts could make, where the shop maps products. */
  readonly fromParts: number;
  readonly wholesale: boolean;
  readonly narrow: boolean;
  readonly onAdd: () => void;
}) {
  /*
   * A set with none on the shelf but parts in the stockroom is not out.
   *
   * Reading OUT on something the shop can hand over in a minute is the whole
   * reason product mapping exists, so the badge counts both — and still says
   * where the second number comes from, because they are not the same thing.
   */
  const out = stock + fromParts <= 0;
  // Show the price this customer will actually be charged. A card advertising the
  // shelf price while the bill charges wholesale reads as the app changing its mind.
  const priced = resolvePrice({
    retailPrice: item.retail,
    wholesalePrice: item.wholesale,
    wholesaleMinQty: item.wholesaleMinQty,
    quantity: milliunits(0),
    partyIsWholesale: wholesale,
  });
  const effective = wholesale ? priced.listPrice : item.retail;
  const discounted = effective !== item.retail;
  return (
    <button
      onClick={onAdd}
      // Out of stock does not block the sale — a shop sells the last packet the
      // system forgot about. It warns and records the negative.
      style={{
        display: 'flex', flexDirection: 'column', gap: 8, padding: 12, textAlign: 'left',
        background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-card)',
        minHeight: 116, boxShadow: 'var(--e-1)',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.boxShadow = 'var(--e-2)';
        e.currentTarget.style.borderColor = '#cfdcea';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.boxShadow = 'var(--e-1)';
        e.currentTarget.style.borderColor = 'var(--border)';
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
        <span style={{ flexGrow: 1, fontSize: 13, fontWeight: 500, lineHeight: 1.35 }}>
          <span style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <B2Image
              keyId={item.imageKey}
              alt={item.name}
              style={{
                // Smaller in a hand: on a 148px card the picture was taking a
                // third of the width off the name.
                width: narrow ? 34 : 46, height: narrow ? 34 : 46,
                borderRadius: 'var(--r-ctl)', flexShrink: 0,
              }}
            />
            <span>{item.name}</span>
          </span>
        </span>
        <span
          // The words do not fit a phone card, so it keeps the figures and the
          // sentence becomes the label: "9 + 20 from parts" cut off mid-word
          // said less than "9+20" does.
          title={fromParts > 0 ? `${Math.max(stock, 0)} in stock, ${fromParts} more from its parts` : undefined}
          style={{
          fontSize: 9.5, fontWeight: 600, letterSpacing: '0.03em', flexShrink: 0,
          padding: '2px 6px', borderRadius: 6,
          background: out ? 'var(--danger-bg)' : stock + fromParts <= 10 ? 'var(--warn-bg)' : 'var(--fill)',
          color: out ? 'var(--danger)' : stock + fromParts <= 10 ? 'var(--warn)' : 'var(--muted)',
          border: `1px solid ${out ? '#f5cfca' : stock + fromParts <= 10 ? 'var(--warn-border)' : 'var(--fill-strong)'}`,
        }}>
          {out
            ? 'OUT'
            : fromParts > 0
              ? narrow ? `${Math.max(stock, 0)}+${fromParts}` : `${Math.max(stock, 0)} + ${fromParts} from parts`
              : narrow ? String(stock) : `${stock} left`}
        </span>
      </div>

      <span className="num" style={{ fontSize: 10.5, color: 'var(--faint)' }}>
        {item.sku} · GST {item.rate / 100}%
      </span>

      <div style={{ flexGrow: 1 }} />

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ flexGrow: 1, display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
          <span className="num" style={{ fontSize: 16, fontWeight: 600, letterSpacing: '-0.02em' }}>
            ₹{amount(effective)}
          </span>
          {discounted && (
            <span className="num" style={{
              fontSize: 11, color: 'var(--faint)', textDecoration: 'line-through',
            }}>
              {amount(item.retail)}
            </span>
          )}
        </span>
        <span className="add-bead" aria-hidden="true">
          <IconPlus />
        </span>
      </div>
    </button>
  );
}

/**
 * Asks for this job's price before it joins the bill.
 *
 * Opens on the item's usual figures so the common case is one tap of Add. Money
 * is parsed to paise here and never held as a float — the same rule as every
 * other amount in this app.
 */
function PricePrompt({ item, canSeeCost, onConfirm, onCancel }: {
  readonly item: PricedItem;
  readonly canSeeCost: boolean;
  readonly onConfirm: (retail: Paise, cost: Paise) => void;
  readonly onCancel: () => void;
}) {
  const [price, setPrice] = useState(rupees(item.retail));
  const [cost, setCost] = useState(rupees(item.cost));
  const priceRef = useRef<HTMLInputElement>(null);
  useEffect(() => { priceRef.current?.focus(); priceRef.current?.select(); }, []);

  const parsed = toPaise(price);
  const ok = parsed !== null && parsed > 0n;
  const confirm = () => { if (ok) onConfirm(parsed, toPaise(cost) ?? (0n as Paise)); };

  return (
    <div
      role="dialog"
      aria-label={`Price for ${item.name}`}
      onClick={onCancel}
      style={{
        position: 'fixed', inset: 0, zIndex: 60, display: 'flex',
        alignItems: 'center', justifyContent: 'center',
        background: 'rgb(15 39 64 / 0.34)', backdropFilter: 'blur(14px) saturate(140%)',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 340, background: 'var(--surface-solid)', borderRadius: 'var(--r-sheet)',
          border: '1px solid var(--border)', boxShadow: 'var(--e-3)', padding: 20,
          display: 'flex', flexDirection: 'column', gap: 14,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontSize: 14.5, fontWeight: 600 }}>{item.name}</span>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>What is this job worth?</span>
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <span style={{ fontSize: 11.5, color: 'var(--faint)', fontWeight: 500 }}>Price ₹</span>
          <input
            ref={priceRef} className="num" inputMode="decimal" value={price}
            onChange={(e) => setPrice(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') confirm(); if (e.key === 'Escape') onCancel(); }}
            style={{
              height: 'var(--h-lg)', padding: '0 12px', fontSize: 17,
              border: '1px solid var(--border)', borderRadius: 'var(--r-ctl)',
              background: 'var(--surface)', outline: 'none',
            }}
          />
        </label>

        {canSeeCost && (
          <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <span style={{ fontSize: 11.5, color: 'var(--faint)', fontWeight: 500 }}>
              What it cost you ₹
            </span>
            <input
              className="num" inputMode="decimal" value={cost}
              onChange={(e) => setCost(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') confirm(); if (e.key === 'Escape') onCancel(); }}
              style={{
                height: 'var(--h-md)', padding: '0 12px', fontSize: 14,
                border: '1px solid var(--border)', borderRadius: 'var(--r-ctl)',
                background: 'var(--surface)', outline: 'none',
              }}
            />
          </label>
        )}

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            onClick={onCancel}
            style={{
              flexGrow: 1, height: 'var(--h-lg)', borderRadius: 'var(--r-btn)',
              border: '1px solid var(--border)', background: 'var(--surface)', fontSize: 13.5,
            }}
          >
            Cancel
          </button>
          <button
            onClick={confirm}
            disabled={!ok}
            style={{
              flexGrow: 2, height: 'var(--h-lg)', borderRadius: 'var(--r-btn)',
              background: ok ? 'var(--accent)' : 'var(--disabled)', color: '#fff',
              fontSize: 14.5, fontWeight: 600, cursor: ok ? 'pointer' : 'not-allowed',
            }}
          >
            Add to bill
          </button>
        </div>
      </div>
    </div>
  );
}

/** Paise → an editable rupee string. */
function rupees(p: Paise): string {
  return (Number(p) / 100).toFixed(2);
}

/** A typed rupee amount → paise, or null if it is not a number. */
function toPaise(text: string): Paise | null {
  const t = text.trim();
  if (t === '' || !/^\d*\.?\d{0,2}$/.test(t)) return null;
  // noUncheckedIndexedAccess: split() is typed as possibly-undefined per element.
  const parts = t.split('.');
  const whole = parts[0] ?? '';
  const frac = parts[1] ?? '';
  const paise = BigInt(whole === '' ? '0' : whole) * 100n
    + BigInt(frac.padEnd(2, '0').slice(0, 2) || '0');
  return paise as Paise;
}
