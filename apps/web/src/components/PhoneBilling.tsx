import { useState } from 'react';
import type { App } from '../state/useApp';
import { ProductGrid } from './ProductGrid';
import { BillPanel } from './BillPanel';
import { TotalsPanel } from './TotalsPanel';
import { money } from '../lib/format';

/**
 * Billing on a phone.
 *
 * The desktop till is three columns — products, the bill, the money — and
 * spends 832px on the last two before the first gets a pixel. None of that
 * fits, and shrinking it gives three unusable columns instead of one good one.
 *
 * So: the products take the screen, and the bill lives behind a bar pinned to
 * the bottom that always says what is on it. Adding is one thumb on a card;
 * the bar counts up as you go; taking payment is two taps. Nothing is removed
 * — the same bill panel and the same totals panel open in the sheet.
 */
export function PhoneBilling({ app, onPay }: { readonly app: App; readonly onPay: () => void }) {
  const [open, setOpen] = useState(false);
  const empty = app.bill.lines.length === 0;

  return (
    <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column', minHeight: 0, position: 'relative' }}>
      <ProductGrid app={app} />

      {/*
        Always there, even with nothing on the bill: a bar that appears only
        once something is added moves the whole grid under the thumb at the
        worst moment, which is mid-sale.
      */}
      <button
        onClick={() => { if (!empty) setOpen(true); }}
        aria-label={empty ? 'Nothing on this bill yet' : `Show the bill — ${app.unitCount} units`}
        className="safe-bottom"
        style={{
          flexShrink: 0, display: 'flex', alignItems: 'center', gap: 12,
          padding: '10px 14px', borderTop: '1px solid var(--border)',
          background: empty ? 'var(--surface)' : 'var(--brand)',
          color: empty ? 'var(--faint)' : '#fff',
          cursor: empty ? 'default' : 'pointer',
        }}
      >
        <span style={{ fontSize: 12.5, fontWeight: 600, flexGrow: 1, textAlign: 'left' }}>
          {empty
            ? 'Add what the customer is buying'
            : `${app.bill.lines.length} item${app.bill.lines.length === 1 ? '' : 's'} · ${app.unitCount} units`}
        </span>
        {!empty && (
          <span className="num" style={{ fontSize: 17, fontWeight: 600, letterSpacing: '-0.02em' }}>
            {money(app.bill.totals.total)}
          </span>
        )}
        {!empty && <span style={{ fontSize: 12.5, fontWeight: 600, opacity: 0.9 }}>Open →</span>}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="The bill"
          style={{
            position: 'fixed', inset: 0, zIndex: 45, display: 'flex', flexDirection: 'column',
            background: 'var(--bg)',
          }}
        >
          <div style={{
            flexShrink: 0, display: 'flex', alignItems: 'center', gap: 10,
            padding: '10px 14px', borderBottom: '1px solid var(--border)',
          }}>
            <button
              onClick={() => setOpen(false)}
              aria-label="Back to the items"
              style={{
                height: 'var(--h-md)', padding: '0 14px', borderRadius: 'var(--r-ctl)',
                border: '1px solid var(--border)', background: 'var(--surface)', fontSize: 12.5, fontWeight: 600,
              }}
            >
              ← Items
            </button>
            <span style={{ fontSize: 13.5, fontWeight: 600, flexGrow: 1 }}>The bill</span>
          </div>

          {/*
            Three tenths to the items, six to everything that follows them.
            
            The bill lines are a list you check; the customer, the tax
            treatment, the discount and the amount are what you WORK on before
            taking money, and they were the half that needed scrolling to. The
            list keeps its own scroll, so a bill of twenty items is still a
            bill of twenty items — it simply does not push the work off screen.
          */}
          <div style={{
            flex: '0 0 30%', overflowY: 'auto', minHeight: 0, padding: '0 14px',
          }}>
            <BillPanel
              lines={app.bill.lines}
              unitCount={app.unitCount}
              onQty={app.setQty}
              onRemove={app.remove}
              width="100%"
            />
          </div>
          <div className="safe-bottom" style={{
            flexGrow: 1, minHeight: 0, display: 'flex', borderTop: '1px solid var(--border)',
            padding: '0 14px',
          }}>
            <TotalsPanel app={app} onPay={() => { setOpen(false); onPay(); }} width="100%" phone />
          </div>
        </div>
      )}
    </div>
  );
}
