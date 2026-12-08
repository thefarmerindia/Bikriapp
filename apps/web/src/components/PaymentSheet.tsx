import { useMemo, useState } from 'react';
import { add, paise, parse, sub, type Paise } from '@myshop/domain';
import type { App } from '../state/useApp';
import type { PaymentMethod, SavedInvoice } from '../state/store';
import { money, splitAmount } from '../lib/format';
import { CustomerPanel } from './CustomerPanel';
import { IconCheck, IconInfo } from './Icons';
import { useNarrow } from '../lib/viewport';

/**
 * CREDIT is the stored name, and stays that way — it is in every saved bill.
 * On screen it is Udhar, because that is the word at the counter; "Credit"
 * next to "Card" read as a credit card, and a shopkeeper reported the option
 * as missing while it sat in plain sight.
 */
const METHODS: readonly { id: PaymentMethod; label: string; hint?: string }[] = [
  { id: 'CASH', label: 'Cash' },
  { id: 'UPI', label: 'UPI' },
  { id: 'CARD', label: 'Card' },
  { id: 'CREDIT', label: 'Udhar', hint: 'on khata' },
];

const ZERO = paise(0n);
// MARKETPLACE is in the list because a bill can carry it, but it is never
// offered here: only a marketplace import writes one.
const EMPTY: Record<PaymentMethod, string> = { CASH: '', UPI: '', CARD: '', CREDIT: '', MARKETPLACE: '' };

function toPaise(text: string): Paise {
  if (text.trim() === '') return ZERO;
  try {
    return parse(text);
  } catch {
    return ZERO;
  }
}

const inRupees = (p: Paise): string => money(p).replace('₹', '');

/** A khata balance as the counter says it. Positive is owed TO the shop. */
function khata(balance: bigint): string {
  if (balance < 0n) return `${money(paise(-balance))} advance`;
  return money(paise(balance));
}

export function PaymentSheet({
  app,
  onClose,
  onDone,
}: {
  readonly app: App;
  readonly onClose: () => void;
  readonly onDone: (invoice: SavedInvoice) => void;
}) {
  const narrow = useNarrow();
  const plan = app.plan;
  const total = app.bill.totals.total;
  const [amounts, setAmounts] = useState<Record<PaymentMethod, string>>({ ...EMPTY, CASH: inRupees(total) });
  /** Which rows are open, in the order they were opened. */
  const [active, setActive] = useState<readonly PaymentMethod[]>(['CASH']);
  /**
   * True until the person changes anything: the only tender is the cash WE
   * pre-filled. That cash is a guess, not the customer's choice, and it is what
   * the old sheet forgot — tapping UPI or Credit filled in the whole bill a
   * second time on top of it, so every non-cash payment read "₹X more than
   * the bill" and could not be completed.
   */
  const [untouched, setUntouched] = useState(true);
  const [tendered, setTendered] = useState('');

  const parsed = useMemo(
    () => METHODS.map((m) => ({ method: m.id, label: m.label, amount: toPaise(amounts[m.id]) })),
    [amounts],
  );

  const received = useMemo(() => parsed.reduce((n, p) => add(n, p.amount), ZERO), [parsed]);
  const balance = sub(total, received);
  const settled = balance === 0n;

  const onUdhar = toPaise(amounts.CREDIT);
  const paidNow = sub(received, onUdhar);

  const cashGiven = toPaise(tendered);
  const change = cashGiven > ZERO ? sub(cashGiven, toPaise(amounts.CASH)) : ZERO;

  const creditWithoutParty = onUdhar > ZERO && app.partyId === null;
  const atLimit = plan !== null && plan.dailyBillLimit !== null && plan.remaining === 0;
  // A bill needs a number only this device can issue; until the cloud confirms
  // this device's letter, another device could be holding the same one.
  const deviceWaiting = !app.deviceReady;
  const canComplete = settled && !creditWithoutParty && !atLimit && !deviceWaiting;

  const owesNow = app.party !== null ? app.balanceOf(app.party.id) : 0n;

  const big = splitAmount(total);

  const tap = (m: PaymentMethod) => {
    if (active.includes(m)) {
      // Closing a row clears it; what it covered reappears as still to collect.
      setActive(active.filter((x) => x !== m));
      setAmounts((a) => ({ ...a, [m]: '' }));
      setUntouched(false);
      return;
    }
    if (untouched) {
      // "They're paying by UPI" — the whole bill moves over, rather than the
      // bill being paid twice.
      setActive([m]);
      setAmounts({ ...EMPTY, [m]: inRupees(total) });
      setUntouched(false);
      return;
    }
    // A split already in progress: the new method takes what is left, and an
    // empty field when nothing is, so a figure can be typed into it.
    setActive([...active, m]);
    setAmounts((a) => ({ ...a, [m]: balance > ZERO ? inRupees(balance) : '' }));
  };

  const complete = () => {
    if (!canComplete) return;
    const tenders = parsed.filter((p) => p.amount > ZERO).map((p) => ({ method: p.method, amount: p.amount }));
    const invoice = app.takePayment(tenders);
    if (invoice) onDone(invoice);
  };

  return (
    <div
      role="dialog"
      aria-label="Payment"
      style={{
        position: 'fixed', inset: 0, zIndex: 50, display: 'flex',
        // On a phone the sheet comes up from the bottom and fills the screen,
        // the way every sheet on a phone does; centred in the middle of a
        // 360px window it would be a card with no room around it.
        alignItems: narrow ? 'flex-end' : 'center', justifyContent: 'center',
        background: 'rgb(15 39 64 / 0.34)',
        backdropFilter: 'blur(16px) saturate(140%)',
        WebkitBackdropFilter: 'blur(16px) saturate(140%)',
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: narrow ? '100%' : 880,
          maxWidth: narrow ? '100%' : '94vw',
          maxHeight: narrow ? '94vh' : '92vh',
          overflowY: 'auto',
          background: 'var(--bg)',
          borderRadius: narrow ? 'var(--r-sheet) var(--r-sheet) 0 0' : 'var(--r-sheet)',
          display: 'flex',
          // Side by side at a counter, stacked in a hand: the money to take is
          // the last thing, under the methods, where the thumb already is.
          flexDirection: narrow ? 'column' : 'row',
          gap: narrow ? 14 : 18,
          padding: narrow ? 14 : 20,
          paddingBottom: narrow ? 'max(14px, env(safe-area-inset-bottom))' : 20,
          boxShadow: 'var(--e-3)',
        }}
      >
        <div
          className="droplet" style={{
            flexGrow: 1,
            // minWidth: 0 is the whole fix for a flex child that would not shrink.
            // A flex item defaults to min-width:auto, so this column refused to go
            // below its content width and shoved the 300px summary — the total and
            // the Complete button — 18px outside the dialog.
            minWidth: 0,
            background: 'var(--surface)', border: '1px solid var(--border)',
            borderRadius: 'var(--r-card)', padding: 20, display: 'flex', flexDirection: 'column', gap: 16,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>How is the customer paying?</span>
            <span style={{ fontSize: 11.5, color: 'var(--faint)' }}>Tap one, or several to split</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 9 }}>
            {METHODS.map((m) => {
              const on = active.includes(m.id);
              return (
                <button
                  key={m.id}
                  data-method={m.id}
                  aria-pressed={on}
                  onClick={() => tap(m.id)}
                  style={{
                    height: 62, borderRadius: 'var(--r-card)', display: 'flex', flexDirection: 'column',
                    alignItems: 'center', justifyContent: 'center', gap: 2,
                    background: on ? 'var(--brand-soft)' : 'var(--surface)',
                    border: '1px solid ' + (on ? 'var(--brand)' : 'var(--border)'),
                    boxShadow: on ? '0 0 0 1px var(--brand) inset' : 'var(--e-1)',
                    color: on ? 'var(--brand)' : 'var(--muted)',
                    fontWeight: on ? 600 : 500, fontSize: 12.5,
                  }}
                >
                  <span>{m.label}</span>
                  {m.hint !== undefined && (
                    <span style={{ fontSize: 10.5, fontWeight: 500, opacity: 0.8 }}>{m.hint}</span>
                  )}
                </button>
              );
            })}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {active.map((id) => {
              const m = METHODS.find((x) => x.id === id)!;
              return (
                <div
                  key={m.id}
                  style={{
                    display: 'flex', alignItems: 'center', gap: narrow ? 8 : 12, padding: '11px 14px',
                    background: 'var(--surface-alt)', border: '1px solid var(--border)', borderRadius: 'var(--r-btn)',
                    // The amount and "tendered" sit side by side at a counter and
                    // on two lines in a hand, where together they were squeezing
                    // the figure being typed down to three digits.
                    flexWrap: narrow ? 'wrap' : 'nowrap',
                  }}
                >
                  <span style={{ fontSize: 13, fontWeight: 500, width: narrow ? 'auto' : 56 }}>{m.label}</span>
                  <span style={{ fontSize: 15, color: 'var(--faint)' }}>₹</span>
                  <input
                    className="num"
                    value={amounts[m.id]}
                    placeholder="0.00"
                    aria-label={`${m.label} amount`}
                    onChange={(e) => {
                      setUntouched(false);
                      setAmounts((a) => ({ ...a, [m.id]: e.target.value }));
                    }}
                    style={{
                      flexGrow: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent',
                      fontSize: 19, fontWeight: 600,
                    }}
                  />
                  {m.id === 'CASH' && (
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: 8,
                      ...(narrow ? { width: '100%', justifyContent: 'flex-end' } : {}),
                    }}>
                      <span style={{ fontSize: 10.5, color: 'var(--faint)' }}>TENDERED</span>
                      <input
                        className="num"
                        value={tendered}
                        placeholder="0.00"
                        aria-label="Cash tendered"
                        onChange={(e) => setTendered(e.target.value)}
                        style={{
                          width: 84, border: '1px solid var(--border)', borderRadius: 'var(--r-ctl)',
                          padding: '5px 8px', outline: 'none', fontSize: 13, textAlign: 'right',
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {change > ZERO && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 13, color: 'var(--muted)' }}>Change to return</span>
              <span className="num" style={{ fontSize: 18, fontWeight: 600, color: 'var(--ok)' }}>
                {money(change)}
              </span>
            </div>
          )}

          {/*
            Udhar is only as good as knowing who owes it and how much they
            already do — the question every shopkeeper asks before giving it.
            Shown here, at the moment of deciding, not three screens away.
          */}
          {onUdhar > ZERO && app.party !== null && (
            <div style={{
              display: 'flex', flexDirection: 'column', gap: 6, padding: '12px 14px',
              borderRadius: 'var(--r-btn)', border: '1px solid var(--border)', background: 'var(--surface-alt)',
            }}>
              <span style={{ fontSize: 10.5, color: 'var(--faint)', letterSpacing: '0.08em', fontWeight: 600 }}>
                KHATA · {app.party.name.toUpperCase()}
              </span>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                <span style={{ color: 'var(--muted)' }}>Owes today</span>
                <span className="num" style={{ fontWeight: 600 }}>{khata(owesNow)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                <span style={{ color: 'var(--muted)' }}>After this bill</span>
                <span className="num" style={{ fontWeight: 700, color: owesNow + onUdhar > 0n ? '#96660a' : 'var(--ok)' }}>
                  {khata(owesNow + onUdhar)}
                </span>
              </div>
            </div>
          )}

          <div style={{ flexGrow: 1 }} />

          {deviceWaiting ? (
            <Notice tone="warn">
              {app.deviceError
                ?? "Setting up this device's bill numbers. It needs the internet once — as soon as it connects, billing starts, and nothing on this bill is lost meanwhile."}
            </Notice>
          ) : creditWithoutParty ? (
            <>
              <Notice tone="warn">
                Udhar needs a customer — a debt has to belong to somebody. Pick them, or add a
                new one, right here.
              </Notice>
              <CustomerPanel app={app} />
            </>
          ) : atLimit ? (
            <Notice tone="warn">
              {plan?.label} allows {plan?.dailyBillLimit} bills a day, and today is
              complete. It resets at midnight; nothing on this bill would be lost, but it
              cannot be saved to the cloud until then.
            </Notice>
          ) : settled ? (
            <Notice tone="ok">
              {onUdhar > ZERO
                ? onUdhar === total
                  ? 'The whole bill goes on udhar.'
                  : `${money(paidNow)} paid now, ${money(onUdhar)} on udhar.`
                : 'Tendered matches the bill exactly. Nothing left to collect.'}
            </Notice>
          ) : (
            <Notice tone="warn">
              {balance > ZERO
                ? `${money(balance)} still to collect.`
                : `${money(sub(ZERO, balance))} more than the bill.`}
            </Notice>
          )}
        </div>

        <div style={{
          width: narrow ? '100%' : 300, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 12,
        }}>
          <div
            style={{
              // The same money field as the amount due it is confirming — light
              // green, not the dark slab this used to be.
              background: 'var(--money-fill)', border: '1px solid var(--money-edge)',
              borderRadius: 'var(--r-card)', padding: 18, boxShadow: 'var(--e-1)',
              display: 'flex', flexDirection: 'column', gap: 12,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontSize: 10.5, color: 'var(--money-dim)', letterSpacing: '0.10em', fontWeight: 600 }}>
                TOTAL
              </span>
              <span className="num" style={{ fontSize: 40, fontWeight: 600, color: 'var(--money-ink)', letterSpacing: '-0.03em', lineHeight: 1.05 }}>
                ₹{big.whole}
                <span style={{ fontSize: 23, color: 'var(--money-accent)' }}>{big.fraction}</span>
              </span>
            </div>
            <div style={{ height: 1, background: 'var(--money-edge)' }} />
            {/* Udhar is not money received, so it is never counted as if it were. */}
            <Row label="Paid now" value={money(paidNow)} tone="var(--money-ink)" />
            {onUdhar > ZERO && <Row label="On udhar" value={money(onUdhar)} tone="#96660a" />}
            {/* Settled reads green, short reads amber — both dark enough to hold
                against the light field, which the old pastels were not. */}
            <Row label="Balance" value={money(balance)} tone={settled ? 'var(--money-accent)' : '#96660a'} />
            <Row label="Invoice" value={app.nextInvoiceNo} tone="var(--money-dim)" />
          </div>

          <button
            onClick={complete}
            disabled={!canComplete}
            style={{
              height: 'var(--h-xl)', borderRadius: 'var(--r-card)',
              background: canComplete ? 'var(--ok)' : 'var(--disabled)',
              color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              cursor: canComplete ? 'pointer' : 'not-allowed',
              boxShadow: canComplete ? '0 2px 8px rgb(21 133 92 / 0.28)' : 'none',
            }}
          >
            <IconCheck />
            <span style={{ fontSize: 15, fontWeight: 600 }}>Complete &amp; print</span>
          </button>

          <button
            onClick={onClose}
            style={{
              height: 'var(--h-lg)', borderRadius: 'var(--r-btn)', background: 'var(--surface)',
              border: '1px solid var(--border)', color: 'var(--muted)',
              fontSize: 13, fontWeight: 500,
            }}
          >
            Back to bill
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, tone }: { readonly label: string; readonly value: string; readonly tone: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
      {/* --on-accent-dim was chosen to sit on the old dark navy panel; on the
          light money field it fell to 1.9:1. These labels belong to the field
          they are printed on. */}
      <span style={{ fontSize: 12, color: 'var(--money-dim)' }}>{label}</span>
      <span className="num" style={{ fontSize: 12.5, color: tone, fontWeight: 600 }}>
        {value}
      </span>
    </div>
  );
}

function Notice({ tone, children }: { readonly tone: 'ok' | 'warn'; readonly children: React.ReactNode }) {
  const ok = tone === 'ok';
  return (
    <div
      style={{
        display: 'flex', alignItems: 'center', gap: 9, padding: '11px 14px', borderRadius: 'var(--r-btn)',
        background: ok ? 'var(--ok-bg)' : 'var(--warn-bg)',
        border: `1px solid ${ok ? 'var(--ok-border)' : 'var(--warn-border)'}`,
        color: ok ? 'var(--ok)' : '#8a5d09',
      }}
    >
      {ok ? <IconCheck /> : <IconInfo />}
      <span style={{ fontSize: 13, fontWeight: 500 }}>{children}</span>
    </div>
  );
}
