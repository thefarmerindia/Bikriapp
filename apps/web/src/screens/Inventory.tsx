import { useMemo, useState } from 'react';
import { add, computeTax, paise } from '@myshop/domain';
import type { App } from '../state/useApp';
import { amount, money } from '../lib/format';
import { IconInfo, IconSearch } from '../components/Icons';
import { B2Image } from '../components/B2Image';
import { Figure } from '../components/Pane';
import { useNarrow } from '../lib/viewport';

type Filter = 'ALL' | 'LOW';

export function Inventory({ app }: { readonly app: App }) {
  const narrow = useNarrow();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return app.catalogue.map((item) => {
      const stock = app.stockOf(item.id);
      // Margin must be measured against the TAXABLE value, not the shelf price.
      // A tax-inclusive price compared against cost overstates profitability by
      // the whole GST amount — 18% items looked healthy while actually selling
      // at a loss. Revenue excludes tax, so margin has to as well.
      const taxable = computeTax({
        amount: item.retail, rate: item.rate, mode: app.state.settings.defaultPriceMode, interState: false,
      }).taxable;
      const margin = taxable > 0n ? Number(((taxable - item.cost) * 1000n) / taxable) / 10 : 0;
      /*
       * A made-up item's own count stays its own count — the parts are stock
       * in their own right and counted on their own rows, so adding them here
       * would value the same goods twice. It is only "low" that asks the wider
       * question: a set with none on the shelf and parts for eight is not
       * something to go and buy.
       */
      const fromParts = app.sellable(item.id).fromParts;
      return { item, stock, fromParts, low: stock + fromParts <= 10, margin, belowCost: taxable <= item.cost };
    })
      .filter((r) => (filter === 'LOW' ? r.low : true))
      .filter(
        (r) =>
          q === '' ||
          r.item.name.toLowerCase().includes(q) ||
          r.item.sku.toLowerCase().includes(q),
      );
  }, [app, query, filter]);

  const stockValue = useMemo(
    () =>
      app.catalogue.reduce(
        (n, item) => add(n, paise(item.cost * BigInt(Math.max(0, app.stockOf(item.id))))),
        paise(0n),
      ),
    [app],
  );
  const lowCount = app.catalogue.filter((i) => app.sellable(i.id).total <= 10).length;

  return (
    <div style={{
      flexGrow: 1, display: 'flex', flexDirection: 'column', minHeight: 0,
      padding: 'var(--pad-screen)', gap: 12,
    }}>
      <div style={{ display: 'flex', gap: narrow ? 8 : 12, flexWrap: 'wrap' }}>
        <Stat label="ITEMS" value={String(app.catalogue.length)} note="in this store" />
        {app.can('cost.view') && <Stat label="STOCK VALUE" value={money(stockValue)} note="at cost" />}
        <Stat label="LOW STOCK" value={String(lowCount)} note="10 or fewer left" tone="var(--warn)" />
        <Stat
          label="SOLD TODAY"
          value={String(
            app.state.stock.filter(
              (m) => (m.reason === 'SALE' || m.reason === 'CANCELLATION') && m.at.slice(0, 10) === new Date().toISOString().slice(0, 10),
            ).reduce((n, m) => n - m.delta, 0),
          )}
          note="units"
        />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div
          style={{
            display: 'flex', alignItems: 'center', gap: 8, height: 'var(--h-md)', padding: '0 12px',
            background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-btn)', width: 280,
            color: 'var(--faint)',
          }}
        >
          <IconSearch />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${app.catalogue.length} items…`}
            style={{ flexGrow: 1, border: 'none', outline: 'none', background: 'transparent', fontSize: 13, color: 'var(--text)' }}
          />
        </div>
        <div style={{ display: 'flex', gap: 2, background: 'var(--fill)', padding: 2, borderRadius: 9 }}>
          {(['ALL', 'LOW'] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              style={{
                fontSize: 12, fontWeight: filter === f ? 600 : 400,
                color: filter === f ? 'var(--text)' : 'var(--muted)',
                background: filter === f ? 'var(--surface)' : 'transparent',
                padding: '5px 12px', borderRadius: 'var(--r-ctl)',
                boxShadow: filter === f ? 'var(--shadow-card)' : 'none',
              }}
            >
              {f === 'ALL' ? 'All items' : 'Low stock'}
            </button>
          ))}
        </div>
      </div>

      {/*
        Stacked blocks rather than a ruled table.

        Each item is its own pane of glass with its own edge and lift, separated
        by the ground rather than by a hairline. A table asks you to read across a
        row; a shelf of blocks lets you find the one item you are looking for and
        pick it out — which is what this screen is actually for.
      */}
      <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column', minHeight: 0, gap: 8 }}>
        {/* The column labels float above the stack, on the same grid, so the
            numbers below still line up under their headings. */}
        <div
          style={{
            display: 'grid', gridTemplateColumns: '44px 1fr 96px 92px 104px 112px 90px', ...(narrow ? { display: 'none' } : {}),
            // 20px, matching the scroller's 3px of breathing room plus a block's
            // own 17px of border and padding, so a heading sits exactly over its
            // column.
            padding: '0 20px', flexShrink: 0,
          }}
        >
          {['', 'ITEM', 'IN STOCK', app.can('cost.view') ? 'COST' : '', 'RETAIL', 'WHOLESALE',
            app.can('cost.view') ? 'MARGIN' : ''].map((h, i) => (
            <span key={h + String(i)} style={{ fontSize: 10.5, color: 'var(--faint)', fontWeight: 600, letterSpacing: '0.04em', textAlign: i === 0 ? 'left' : i === 1 ? 'left' : 'right' }}>
              {h}
            </span>
          ))}
        </div>

        <div style={{
          flexGrow: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 7,
          // overflow-y:auto makes overflow-x compute to auto as well, which was
          // slicing each block's shadow flush against the sides and stopping the
          // stack from reading as floating panes. This is the room the lift needs.
          padding: '2px 3px 6px',
        }}>
          {rows.map((r) => (
            <div
              key={r.item.id}
              className="stack-block"
              style={{
                display: 'grid',
                // Seven columns on a phone left the margin hanging 270px off
                // the side of the screen. Stacked instead: the product on one
                // line, its figures under it, each one labelled — the headings
                // at the top of a table are no use once the rows are blocks.
                gridTemplateColumns: narrow ? '1fr' : '44px 1fr 96px 92px 104px 112px 90px',
                alignItems: narrow ? 'stretch' : 'center',
                padding: narrow ? '11px 13px' : '12px 16px',
                rowGap: narrow ? 8 : 0,
              }}
            >
              {!narrow && (
                <B2Image keyId={r.item.imageKey} alt={r.item.name} style={{ width: 32, height: 32, borderRadius: 6 }} />
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 13.5, fontWeight: 500 }}>{r.item.name}</span>
                  {r.low && (
                    <span style={{
                      fontSize: 9.5, fontWeight: 600, letterSpacing: '0.04em', color: 'var(--warn)',
                      background: 'var(--warn-bg)', border: '1px solid var(--warn-border)',
                      padding: '1.5px 6px', borderRadius: 6,
                    }}>
                      LOW STOCK
                    </span>
                  )}
                </div>
                <span className="num" style={{ fontSize: 10.5, color: 'var(--faint)' }}>
                  {r.item.sku} · HSN {r.item.hsn} · GST {r.item.rate / 100}%
                  {r.fromParts > 0 && ` · ${r.fromParts} more from its parts`}
                </span>
              </div>
              {narrow ? (
                <div style={{
                  // One line, not a wrapping cloud: four figures that wrap onto
                  // a second row read as two half-rows of numbers with nothing
                  // saying which belongs to what. They share the width instead.
                  display: 'flex', gap: 8, paddingTop: 2,
                }}>
                  <Figure label="IN STOCK" value={String(r.stock)} tone={r.low ? 'var(--warn)' : undefined} />
                  {app.can('cost.view') && <Figure label="COST" value={amount(r.item.cost)} />}
                  <Figure label="PRICE" value={amount(r.item.retail)} />
                  {r.item.wholesale && <Figure label="WHOLESALE" value={amount(r.item.wholesale)} />}
                  {app.can('cost.view') && (
                    <Figure
                      label="MARGIN"
                      value={`${r.margin.toFixed(1)}%`}
                      tone={r.belowCost ? 'var(--danger)' : 'var(--ok)'}
                    />
                  )}
                </div>
              ) : (
                <>
                  <span className="num" style={{ fontSize: 13, textAlign: 'right', fontWeight: 500, color: r.low ? 'var(--warn)' : 'var(--text)' }}>
                    {r.stock}
                  </span>
                  <span className="num" style={{ fontSize: 12.5, textAlign: 'right', color: 'var(--muted)' }}>
                    {app.can('cost.view') ? amount(r.item.cost) : ''}
                  </span>
                  <span className="num" style={{ fontSize: 13, textAlign: 'right', fontWeight: 500 }}>
                    {amount(r.item.retail)}
                  </span>
                  <span className="num" style={{ fontSize: 13, textAlign: 'right', color: r.item.wholesale ? 'var(--text)' : 'var(--faint)' }}>
                    {r.item.wholesale ? amount(r.item.wholesale) : '—'}
                  </span>
                </>
              )}
              {!narrow && (
                <span className="num" style={{
                  fontSize: 12.5, textAlign: 'right', fontWeight: 600,
                  color: r.belowCost ? 'var(--danger)' : 'var(--ok)',
                }}>
                  {app.can('cost.view') ? `${r.margin.toFixed(1)}%` : ''}
                </span>
              )}
            </div>
          ))}
        </div>

        {/*
          A paragraph explaining how the figures are arrived at is worth the
          room on a laptop and is five lines of a phone screen — a fifth of it,
          spent on something nobody reads twice.
        */}
        <div style={{
          display: narrow ? 'none' : 'flex',
          padding: '4px 20px 0', alignItems: 'center', gap: 9, color: 'var(--faint)', flexShrink: 0,
        }}>
          <IconInfo />
          <span style={{ fontSize: 11.5 }}>
            Stock is the sum of an append-only ledger, not a stored counter. Margin is
            measured against the taxable value, not the shelf price — comparing cost to a
            tax-inclusive price overstates it by the whole GST amount. Cost and margin
            would be hidden without the <code>cost.view</code> permission.
          </span>
        </div>
      </div>
    </div>
  );
}

function Stat({
  label, value, note, tone,
}: {
  readonly label: string; readonly value: string; readonly note: string; readonly tone?: string;
}) {
  return (
    <div style={{
      flexGrow: 1, background: 'var(--surface)', border: '1px solid var(--border)',
      borderRadius: 'var(--r-card)', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 5,
    }}>
      <span style={{ fontSize: 11, color: 'var(--faint)', letterSpacing: '0.04em', fontWeight: 500 }}>{label}</span>
      <span className="num" style={{ fontSize: 22, fontWeight: 600, letterSpacing: '-0.02em', color: tone ?? 'var(--text)' }}>
        {value}
      </span>
      <span style={{ fontSize: 11, color: 'var(--faint)' }}>{note}</span>
    </div>
  );
}
