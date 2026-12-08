import { useState } from 'react';
import {
  basisPoints, billDiscountTotal, divRoundHalfUp, parse, type Paise, type PriceMode,
} from '@myshop/domain';
import type { App } from '../state/useApp';
import { money, splitAmount } from '../lib/format';
import { CustomerPanel } from './CustomerPanel';
import { IconCard } from './Icons';

export function TotalsPanel({ app, onPay, width = 392, phone = false }: {
  readonly app: App;
  readonly onPay: () => void;
  /** The desktop column is 392px; a phone hands it the whole sheet. */
  readonly width?: number | string;
  /** Drops what only makes sense with a keyboard. */
  readonly phone?: boolean;
}) {
  const { totals } = app.bill;
  const big = splitAmount(totals.total);
  const empty = app.bill.lines.length === 0;
  // The server is the boundary — this is only a courtesy stop. A sale at zero
  // remaining would be refused (402) and kept safely on the device anyway.
  const plan = app.plan;
  const atLimit = plan !== null && plan.dailyBillLimit !== null && plan.remaining === 0;

  return (
    <aside
      style={{
        width, flexShrink: 0, display: 'flex', flexDirection: 'column',
        // The panel itself no longer scrolls; its body does. That is what keeps
        // the amount and Take payment pinned to the bottom.
        minHeight: 0, overflow: 'hidden',
      }}
    >
      {/*
        Everything above the money scrolls.

        Choosing a customer turns a one-line "Walk-in" row into a two-line card,
        which is 26px this column did not have — measured. That pushed Take
        payment to the very edge and put the whole panel into scroll, so the
        primary action of the screen could be scrolled out of sight. It cannot
        be now.
      */}
      <div style={{
        flexGrow: 1, minHeight: 0, overflowY: 'auto',
        display: 'flex', flexDirection: 'column', gap: phone ? 8 : 12,
        padding: phone ? '10px 0 8px' : '16px 16px 12px',
      }}>
      <CustomerPanel app={app} />

      <div className="droplet" style={{
        background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-card)',
        padding: 12, display: 'flex', flexDirection: 'column', gap: 10,
      }}>
        <Row label="Price mode">
          <Toggle
            options={[
              { id: 'INCLUSIVE', label: 'Incl. GST' },
              { id: 'EXCLUSIVE', label: 'Excl. GST' },
              { id: 'NONTAX', label: 'No GST' },
            ]}
            value={app.mode}
            onChange={(v) => app.setMode(v as PriceMode)}
          />
        </Row>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>Bill discount</span>
          <DiscountControl app={app} />
        </div>
      </div>

      <div className="droplet" style={{
        background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-card)',
        padding: 14, display: 'flex', flexDirection: 'column', gap: 9,
      }}>
        <Line label="Items subtotal" value={money(totals.subtotal)} />
        {totals.discount > 0n && <Line label="Bill discount" value={`-${money(totals.discount)}`} strong />}
        <Line label="Taxable value" value={money(totals.taxable)} />
        {app.mode !== 'NONTAX' && <Line label="GST" value={money(totals.tax)} />}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>Rounding</span>
            <Toggle
              options={[
                { id: 'nearest', label: 'Nearest ₹' },
                { id: 'exact', label: 'Exact' },
              ]}
              value={app.roundOff ? 'nearest' : 'exact'}
              onChange={(v) => app.setRoundOff(v === 'nearest')}
            />
          </div>
          <Line label="Round off" value={totals.roundOff === 0n ? '—' : money(totals.roundOff)} />
        </div>
        {app.mode !== 'NONTAX' && (
          <>
            <div style={{ height: 1, background: 'var(--rule)', margin: '2px 0' }} />
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 11.5, color: 'var(--faint)' }}>CGST + SGST</span>
              <span className="num" style={{ fontSize: 11.5, color: 'var(--faint)' }}>
                {money(totals.cgst)} + {money(totals.sgst)}
              </span>
            </div>
          </>
        )}
      </div>

      </div>

      {/*
        The money block and the action are a pinned footer: always reachable,
        whatever is above them.

        The total is the largest element on screen and nothing competes with it.

        Light green rather than the dark navy it used to be: money is already
        green in this interface, and a single dark slab in an otherwise light
        screen read as a hole rather than as emphasis. The figure clears 8:1
        against its own field, which is more than it had as white on navy.
      */}
      <div style={{
        flexShrink: 0, display: 'flex', flexDirection: 'column', gap: phone ? 8 : 12,
        padding: phone ? '0 0 8px' : '0 16px 16px',
      }}>
      <div style={{
        background: 'var(--money-fill)',
        border: '1px solid var(--money-edge)',
        borderRadius: 'var(--r-card)',
        // Smaller in a hand. The amount is the one figure nobody misreads, and
        // at full size it was taking a third of the sheet from the customer
        // and the GST controls that sit above it.
        padding: phone ? '10px 14px 12px' : '16px 20px 18px',
        display: 'flex', flexDirection: 'column', gap: 2,
        boxShadow: 'var(--e-1)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{
            fontSize: 10.5, color: 'var(--money-dim)', letterSpacing: '0.10em', fontWeight: 600,
          }}>
            AMOUNT DUE
          </span>
          {/* The invoice number moves up here as a quiet chip: it belongs to the
              bill, but it must never compete with the figure underneath. */}
          <span className="num" style={{
            fontSize: 10.5, color: 'var(--money-dim)',
            background: 'rgb(255 255 255 / 0.65)', border: '1px solid var(--money-edge)',
            borderRadius: 'var(--r-chip)', padding: '2px 9px',
          }}>
            {app.nextInvoiceNo}
          </span>
        </div>
        {/* 54px is right on a counter screen a metre away and absurd in a
            hand, where it pushed the customer and the GST controls off. */}
        <span className="num" style={{
          fontSize: phone ? 34 : 54, fontWeight: 600, color: 'var(--money-ink)',
          letterSpacing: '-0.035em', lineHeight: 1.02,
        }}>
          ₹{big.whole}
          <span style={{ fontSize: phone ? 20 : 30, color: 'var(--money-accent)' }}>{big.fraction}</span>
        </span>
      </div>

      <button
        onClick={onPay}
        disabled={empty || atLimit}
        style={{
          height: 'var(--h-xl)', borderRadius: 'var(--r-card)',
          // Green, because it belongs to the amount above it rather than to the
          // billing screen's blue. Taking money is one action with one colour.
          background: empty || atLimit ? 'var(--disabled)' : 'var(--money-accent)',
          color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 9,
          cursor: empty || atLimit ? 'not-allowed' : 'pointer',
          boxShadow: empty || atLimit ? 'none' : '0 2px 10px rgb(22 128 90 / 0.30)',
        }}
      >
        <IconCard />
        <span style={{ fontSize: 15, fontWeight: 600 }}>
          {atLimit ? `Today's limit reached` : 'Take payment'}
        </span>
        {/* A key cap on a device with no keys is furniture. */}
        {!atLimit && !phone && (
          <span className="num" style={{
            // A DARK chip, not a light one. Lightening the green with a white
            // overlay pushed white-on-white to about 3:1; darkening it instead
            // takes the same key cap to 5.2:1.
            fontSize: 10.5, fontWeight: 600, background: 'rgb(0 0 0 / 0.20)',
            padding: '2px 6px', borderRadius: 6,
          }}>
            F4
          </span>
        )}
      </button>

      {atLimit && (
        <div style={{
          fontSize: 12, lineHeight: 1.55, color: '#8a5d09',
          background: 'var(--warn-bg)', border: `1px solid var(--warn-border)`,
          borderRadius: 'var(--r-btn)', padding: '10px 12px',
        }}>
          This plan allows {plan?.dailyBillLimit} bills a day. It resets at midnight.
          Anything already made stays safe on this device — see <strong>Manage → Plan</strong> to
          keep billing.
        </div>
      )}

      </div>
    </aside>
  );
}

function Line({ label, value, strong = false }: { readonly label: string; readonly value: string; readonly strong?: boolean }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
      <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{label}</span>
      <span className="num" style={{ fontSize: strong ? 13.5 : 12.5, fontWeight: strong ? 600 : 500 }}>{value}</span>
    </div>
  );
}

function Row({ label, children }: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
      <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{label}</span>
      {children}
    </div>
  );
}

/**
 * The bill discount, as the cashier thinks of it: a percent of the bill OR a flat
 * rupee amount. Switching between the two converts the current value so the money
 * never changes underneath them, and both are clamped to the bill.
 */
function DiscountControl({ app }: { readonly app: App }) {
  const discount = app.discount;
  const subtotal = app.bill.totals.subtotal;
  const gross = app.bill.lines.map((l) => l.grossBeforeDiscount);

  const [amountText, setAmountText] = useState(() =>
    discount.kind === 'AMOUNT' ? plainAmount(discount.amount) : '',
  );

  const commitAmount = (text: string) => {
    setAmountText(text);
    const parsed = lenientPaise(text);
    if (parsed === null) return;
    const capped = parsed > subtotal ? subtotal : (parsed as Paise);
    app.setDiscount({ kind: 'AMOUNT', amount: capped });
  };

  const switchKind = (to: 'PERCENT' | 'AMOUNT') => {
    if (to === discount.kind) return;
    if (to === 'AMOUNT' && discount.kind === 'PERCENT') {
      // Carry the percent across as its rupee value on this bill.
      const worth = billDiscountTotal(gross, discount);
      setAmountText(plainAmount(worth));
      app.setDiscount({ kind: 'AMOUNT', amount: worth });
    } else if (to === 'PERCENT' && discount.kind === 'AMOUNT') {
      // Carry the flat amount across as a percent of this bill.
      const bp = subtotal > 0n ? Number(divRoundHalfUp(discount.amount * 10_000n, subtotal)) : 0;
      app.setDiscount({ kind: 'PERCENT', bp: basisPoints(Math.min(10_000, Math.max(0, bp))) });
    }
  };

  const pctInput: React.CSSProperties = {
    width: 48, border: '1px solid var(--border)', borderRadius: 'var(--r-ctl)',
    padding: '5px 8px', outline: 'none', fontSize: 12.5, textAlign: 'right',
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <div style={{ display: 'flex', gap: 2, background: 'var(--fill)', padding: 2, borderRadius: 9 }}>
        {([['PERCENT', '%'], ['AMOUNT', '₹']] as const).map(([id, label]) => {
          const on = discount.kind === id;
          return (
            <button
              key={id}
              onClick={() => switchKind(id)}
              style={{
                fontSize: 11.5, fontWeight: on ? 600 : 400, minWidth: 26,
                color: on ? 'var(--text)' : 'var(--muted)',
                background: on ? 'var(--surface)' : 'transparent',
                padding: '4px 6px', borderRadius: 'var(--r-ctl)',
                boxShadow: on ? 'var(--shadow-card)' : 'none',
              }}
            >
              {label}
            </button>
          );
        })}
      </div>

      {discount.kind === 'PERCENT' ? (
        <>
          {[0, 5, 10, 15].map((p) => {
            const on = discount.bp === p * 100;
            return (
              <button
                key={p}
                onClick={() => app.setDiscount({ kind: 'PERCENT', bp: basisPoints(p * 100) })}
                style={{
                  fontSize: 12, fontWeight: on ? 600 : 400,
                  color: on ? '#fff' : 'var(--muted)',
                  background: on ? 'var(--ok)' : 'var(--fill)',
                  padding: '5px 9px', borderRadius: 'var(--r-ctl)', minWidth: 38,
                }}
              >
                {p}%
              </button>
            );
          })}
          <input
            className="num"
            type="number"
            min={0}
            max={100}
            value={discount.bp / 100}
            onChange={(e) => {
              const v = Math.min(100, Math.max(0, Number(e.target.value) || 0));
              app.setDiscount({ kind: 'PERCENT', bp: basisPoints(Math.round(v * 100)) });
            }}
            style={pctInput}
          />
        </>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>₹</span>
          <input
            className="num"
            inputMode="decimal"
            value={amountText}
            onChange={(e) => commitAmount(e.target.value)}
            placeholder="0.00"
            style={{ ...pctInput, width: 72 }}
          />
        </div>
      )}
    </div>
  );
}

/** "123.45" without symbols or grouping, for a text field the user is editing. */
function plainAmount(p: Paise): string {
  if (p === 0n) return '';
  const rupees = p / 100n;
  const fraction = p % 100n;
  return `${rupees}.${fraction.toString().padStart(2, '0')}`;
}

/** Lenient paise parse: allows an in-progress "12." or "12.5" while typing. */
function lenientPaise(text: string): bigint | null {
  if (!/^\d{1,7}(\.\d{0,2})?$/.test(text.trim())) return null;
  return parse(text.trim());
}

function Toggle({
  options, value, onChange,
}: {
  readonly options: readonly { id: string; label: string }[];
  readonly value: string;
  readonly onChange: (id: string) => void;
}) {
  return (
    <div style={{ display: 'flex', gap: 2, background: 'var(--fill)', padding: 2, borderRadius: 9 }}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            onClick={() => onChange(o.id)}
            style={{
              fontSize: 12, fontWeight: on ? 600 : 400,
              color: on ? 'var(--text)' : 'var(--muted)',
              background: on ? 'var(--surface)' : 'transparent',
              padding: '5px 11px', borderRadius: 'var(--r-ctl)',
              boxShadow: on ? 'var(--shadow-card)' : 'none',
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
