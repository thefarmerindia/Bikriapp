import { useEffect, useMemo, useState } from 'react';
import { paise, parse } from '@myshop/domain';
import type { App } from '../state/useApp';
import { useNarrow } from '../lib/viewport';
import { money } from '../lib/format';
import { Panel, RankedBars } from '../components/Charts';
import { AccountPicker } from '../components/AccountPicker';
import { IconAlert, IconInfo, IconPlus, IconTrash } from '../components/Icons';
import { Figure } from '../components/Pane';
import {
  balancesAt, cashflow, defaultPlan, monthOf, periodOf, planOf, planView, reversalOf, safeToSpend,
  savePlan, shiftPeriod, trackedFlows, upcomingDues,
  type MoneyAccount, type MoneyPlan, type Period, type PeriodKind, type PlanView, type Pot, type PotAmount,
} from '../state/money';

const rs = (v: bigint) => money(paise(v));

/** A rupee field that holds its own text and reports paise once it parses. */
function RupeeInput({ value, onChange, width = 110, placeholder = '0.00', label }: {
  readonly value: bigint | null;
  readonly onChange: (v: bigint | null) => void;
  readonly width?: number | string;
  readonly placeholder?: string;
  readonly label: string;
}) {
  const shown = value === null ? '' : money(paise(value)).replace('₹', '');
  const [text, setText] = useState(shown);
  // Follow the value when it changes from outside (a reset, a store switch).
  useEffect(() => {
    let current: bigint | null = null;
    try { current = text.trim() === '' ? null : parse(text); } catch { current = null; }
    if (current !== value) setText(shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4, height: 'var(--h-sm)', width,
      border: '1px solid var(--border)', borderRadius: 'var(--r-ctl)', padding: '0 8px', background: 'var(--surface)',
    }}>
      <span style={{ fontSize: 12, color: 'var(--faint)' }}>₹</span>
      <input
        aria-label={label}
        className="num"
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value.trim() === '') { onChange(null); return; }
          try { const p = parse(e.target.value); if (p >= 0n) onChange(p); } catch { /* not an amount yet */ }
        }}
        style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: 13, textAlign: 'right', width: '100%', minWidth: 0 }}
      />
    </span>
  );
}

const input: React.CSSProperties = {
  height: 'var(--h-sm)', borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)',
  padding: '0 10px', outline: 'none', fontSize: 12.5, background: 'var(--surface)', minWidth: 0,
};

function Segmented<T extends string>({ value, options, onChange, label }: {
  readonly value: T; readonly options: readonly { id: T; label: string }[];
  readonly onChange: (v: T) => void; readonly label: string;
}) {
  return (
    <div role="tablist" aria-label={label} style={{
      display: 'inline-flex', width: 'fit-content', background: 'var(--surface-alt)', border: '1px solid var(--border)',
      borderRadius: 'var(--r-ctl)', padding: 2, gap: 2,
    }}>
      {options.map((o) => (
        <button
          key={o.id}
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          style={{
            height: 28, padding: '0 12px', borderRadius: 'calc(var(--r-ctl) - 2px)', fontSize: 12.5, fontWeight: 600,
            background: value === o.id ? 'var(--surface)' : 'transparent',
            color: value === o.id ? 'var(--text)' : 'var(--muted)',
            boxShadow: value === o.id ? 'var(--e-1)' : 'none',
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

type Tab = 'OVERVIEW' | 'CASHFLOW' | 'PLAN';

export function Money({ app }: { readonly app: App }) {
  const narrow = useNarrow();
  const [tab, setTab] = useState<Tab>('OVERVIEW');
  const [period, setPeriod] = useState<Period>(() => periodOf('MONTH', monthOf(new Date().toISOString())));
  const storeId = app.state.currentStoreId;
  const plan = planOf(app.state, storeId) ?? defaultPlan(app.state, storeId);
  const canManage = app.can('money.manage');

  return (
    <div style={{
      flexGrow: 1, display: 'flex', flexDirection: 'column', minHeight: 0,
      padding: 'var(--pad-screen)', gap: 12, overflowY: 'auto',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <Segmented<Tab>
          label="Money view"
          value={tab}
          onChange={setTab}
          options={[{ id: 'OVERVIEW', label: 'Today' }, { id: 'CASHFLOW', label: 'Cashflow' }, { id: 'PLAN', label: 'Plan' }]}
        />
        <div style={{ flexGrow: 1 }} />
        {tab !== 'OVERVIEW' && (
          <>
            <Segmented<PeriodKind>
              label="Period"
              value={period.kind}
              onChange={(k) => setPeriod(periodOf(k, period.months[period.months.length - 1]!))}
              options={[{ id: 'MONTH', label: 'Month' }, { id: 'QUARTER', label: 'Quarter' }, { id: 'YEAR', label: 'Year' }]}
            />
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <button aria-label="Previous period" onClick={() => setPeriod(shiftPeriod(period, -1))} style={navBtn}>‹</button>
              <span style={{
                fontSize: 13, fontWeight: 600, textAlign: 'center',
                minWidth: narrow ? 0 : 170, flexGrow: narrow ? 1 : 0,
              }}>
                {period.label}
              </span>
              <button aria-label="Next period" onClick={() => setPeriod(shiftPeriod(period, 1))} style={navBtn}>›</button>
            </div>
          </>
        )}
      </div>

      {tab === 'OVERVIEW' && <Overview app={app} plan={plan} canManage={canManage} />}
      {tab === 'CASHFLOW' && <CashflowTab app={app} plan={plan} period={period} />}
      {tab === 'PLAN' && <PlanTab app={app} saved={plan} period={period} canManage={canManage} />}
    </div>
  );
}

const navBtn: React.CSSProperties = {
  width: 30, height: 30, borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)',
  background: 'var(--surface)', fontSize: 16, color: 'var(--muted)',
};

function Stat({ label, value, note, tone, highlight, loss }: {
  readonly label: string; readonly value: string; readonly note: string;
  readonly tone?: string | undefined; readonly highlight?: boolean; readonly loss?: boolean;
}) {
  // The money field is for good news only; a negative figure takes the loss field.
  if (highlight && loss) {
    return (
      <div style={{
        flexGrow: 1, flexBasis: 0, minWidth: 170, background: 'var(--loss-fill)', border: '1px solid var(--loss-edge)',
        borderRadius: 'var(--r-card)', padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 6,
      }}>
        <span style={{ fontSize: 11, color: 'var(--loss-dim)', letterSpacing: '0.05em', fontWeight: 600 }}>{label}</span>
        <span className="num" style={{ fontSize: 26, fontWeight: 600, letterSpacing: '-0.025em', lineHeight: 1.1, color: 'var(--loss-ink)' }}>{value}</span>
        <span style={{ fontSize: 11, color: 'var(--loss-dim)' }}>{note}</span>
      </div>
    );
  }
  return (
    <div style={{
      flexGrow: 1, flexBasis: 0, minWidth: 170,
      background: highlight ? 'var(--money-fill)' : 'var(--surface)',
      border: `1px solid ${highlight ? 'var(--money-edge)' : 'var(--border)'}`,
      borderRadius: 'var(--r-card)', padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 6,
    }}>
      <span style={{ fontSize: 11, color: highlight ? 'var(--money-dim)' : 'var(--faint)', letterSpacing: '0.05em', fontWeight: 600 }}>{label}</span>
      <span className="num" style={{
        fontSize: 26, fontWeight: 600, letterSpacing: '-0.025em', lineHeight: 1.1,
        color: tone ?? (highlight ? 'var(--money-ink)' : 'var(--text)'),
      }}>
        {value}
      </span>
      <span style={{ fontSize: 11, color: highlight ? 'var(--money-dim)' : 'var(--faint)' }}>{note}</span>
    </div>
  );
}

function Line({ label, value, tone, strong, note }: {
  readonly label: string; readonly value: string; readonly tone?: string | undefined; readonly strong?: boolean; readonly note?: string;
}) {
  return (
    <div style={{
      display: 'flex', alignItems: 'baseline', gap: 10, padding: '8px 0',
      borderBottom: `1px solid ${strong ? 'var(--border)' : 'var(--rule)'}`,
    }}>
      <span style={{ fontSize: strong ? 13.5 : 12.5, fontWeight: strong ? 600 : 500, color: strong ? 'var(--text)' : 'var(--muted)', flexGrow: 1 }}>
        {label}
        {note && <span style={{ display: 'block', fontSize: 10.5, color: 'var(--faint)', fontWeight: 400 }}>{note}</span>}
      </span>
      <span className="num" style={{ fontSize: strong ? 13.5 : 12.5, fontWeight: strong ? 600 : 500, color: tone ?? 'var(--text)' }}>{value}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ today -- */

type FormKind = 'PURCHASE' | 'OWNER_IN' | 'OWNER_OUT' | 'OTHER_IN' | 'GST_PAID' | 'TRANSFER' | 'COUNT';

const ACTIONS: readonly { id: FormKind; label: string }[] = [
  { id: 'PURCHASE', label: 'Stock purchase' },
  { id: 'OWNER_IN', label: 'Owner put in' },
  { id: 'OWNER_OUT', label: 'Owner took out' },
  { id: 'OTHER_IN', label: 'Other money in' },
  { id: 'GST_PAID', label: 'GST paid' },
  { id: 'TRANSFER', label: 'Move cash ↔ bank' },
  { id: 'COUNT', label: 'Count cash' },
];

function Overview({ app, plan, canManage }: { readonly app: App; readonly plan: MoneyPlan; readonly canManage: boolean }) {
  const narrow = useNarrow();
  const storeId = app.state.currentStoreId;
  const [form, setForm] = useState<FormKind | null>(null);
  /** The rest of the money movements, behind More on a phone. */
  const [more, setMore] = useState(false);
  const now = new Date().toISOString();
  const safe = useMemo(() => safeToSpend(app.state, storeId, now), [app.state, storeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const dues = useMemo(() => upcomingDues(app.state, storeId, now, 14), [app.state, storeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const recent = useMemo(() => trackedFlows(app.state, storeId).reverse().slice(0, 40), [app.state, storeId]);

  if (plan.startedAt === null) return <StartCard app={app} canManage={canManage} />;

  let running = safe.total;
  const duesWithCover = dues.map((d) => { running -= d.amount; return { ...d, short: running < 0n ? -running : 0n }; });

  return (
    <>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Stat label="CASH IN DRAWER" value={rs(safe.balances.CASH)} note="what the drawer should hold" tone={safe.balances.CASH < 0n ? 'var(--danger)' : undefined} />
        <Stat label="BANK / UPI" value={rs(safe.balances.BANK)} note="UPI, card and deposits" tone={safe.balances.BANK < 0n ? 'var(--danger)' : undefined} />
        <Stat label="TOTAL MONEY" value={rs(safe.total)} note={`tracked since ${new Date(plan.startedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`} />
        <Stat label="SAFE TO SPEND ON STOCK" value={rs(safe.safe)} note="after everything spoken for" highlight />
      </div>

      {/*
        Seven actions across a phone is a wall of chips halfway down a scroll,
        and the one that matters — a stock purchase — is the one that gets
        lost in it. On a phone they become the screen's single pinned bar:
        the purchase, and everything else behind More.
      */}
      {canManage && !narrow && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {ACTIONS.map((a) => (
            <button key={a.id} onClick={() => setForm(a.id)} style={{
              height: 34, padding: '0 14px', borderRadius: 'var(--r-ctl)', fontSize: 12.5, fontWeight: 600,
              border: `1px solid ${a.id === 'PURCHASE' ? 'var(--ok)' : 'var(--border)'}`,
              background: a.id === 'PURCHASE' ? 'var(--ok)' : 'var(--surface)',
              color: a.id === 'PURCHASE' ? '#fff' : 'var(--text)',
              display: 'inline-flex', alignItems: 'center', gap: 6,
            }}>
              {a.id === 'PURCHASE' && <IconPlus />}{a.label}
            </button>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Panel title="Why that much is safe" note="Today, at this store">
          <div>
            <Line label="Money held" value={rs(safe.total)} strong />
            {safe.holds.length === 0 && (
              <Line label="Nothing is spoken for yet" value="—" note="Set pots, a reserve and GST in the Plan tab." />
            )}
            {safe.holds.map((h) => <Line key={h.label} label={h.label} value={`−${rs(h.amount)}`} tone="var(--danger)" />)}
            <Line label="Safe to spend on stock" value={rs(safe.safe)} strong tone="var(--ok)" />
          </div>
        </Panel>

        <Panel title="Coming up" note="Next 14 days">
          {duesWithCover.length === 0 ? (
            <span style={{ fontSize: 12.5, color: 'var(--faint)', lineHeight: 1.55 }}>
              {plan.pots.some((p) => p.dueDay !== null) || plan.gstDueDay !== null
                ? 'Nothing unpaid falls due in the next 14 days.'
                : 'Nothing due. Give rent, salaries and GST a due day in the Plan tab to see them here.'}
            </span>
          ) : (
            <div>
              {duesWithCover.map((d) => (
                <Line
                  key={d.label + d.date}
                  label={d.label}
                  note={new Date(`${d.date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
                    + (d.short > 0n ? ` · short by ${rs(d.short)}` : '')}
                  value={rs(d.amount)}
                  tone={d.short > 0n ? 'var(--danger)' : undefined}
                />
              ))}
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Money in and out" note="Most recent first · undo adds the opposite entry" grow={0}>
        {recent.length === 0 ? (
          <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>Nothing yet.</span>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {recent.map((f, i) => {
              const entry = f.entryId ? app.state.money?.find((m) => m.id === f.entryId) : undefined;
              const undoable = canManage && entry !== undefined && entry.kind !== 'REVERSAL' && entry.kind !== 'OPENING'
                && reversalOf(app.state, entry.id) === undefined
                && !(entry.transferId !== undefined && app.state.money!.some((m) => m.transferId === entry.transferId && reversalOf(app.state, m.id) !== undefined));
              const undone = entry !== undefined && reversalOf(app.state, entry.id) !== undefined;
              return (
                <div key={`${f.entryId ?? f.label}-${f.at}-${i}`} style={{
                  display: 'grid',
                  // Five columns need 460px. On a phone: when and what on the
                  // first line, where it went and how much on the second.
                  gridTemplateColumns: narrow ? '1fr auto' : '120px 1fr 80px 120px 64px',
                  gap: 8, rowGap: narrow ? 3 : 8, alignItems: 'center',
                  padding: '8px 4px', borderBottom: '1px solid var(--rule)',
                }}>
                  {/* Placed, not reflowed: what it was and what it came to on
                      the first line, when and from where on the second. */}
                  <span style={{
                    fontSize: 11.5, color: 'var(--faint)',
                    ...(narrow ? { gridArea: '2 / 1' } : {}),
                  }}>
                    {new Date(f.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                  </span>
                  <span style={{
                    fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    textDecoration: undone ? 'line-through' : 'none', color: undone ? 'var(--faint)' : 'var(--text)',
                    ...(narrow ? { gridArea: '1 / 1' } : {}),
                  }}>
                    {f.label}
                  </span>
                  <span style={{
                    fontSize: 11, color: 'var(--muted)',
                    ...(narrow ? { gridArea: '2 / 2', textAlign: 'right' as const } : {}),
                  }}>
                    {f.account === 'CASH' ? 'Drawer' : 'Bank'}
                  </span>
                  <span className="num" style={{
                    fontSize: 12.5, fontWeight: 600, textAlign: 'right',
                    color: f.amount < 0n ? 'var(--danger)' : 'var(--ok)',
                    ...(narrow ? { gridArea: '1 / 2' } : {}),
                  }}>
                    {f.amount > 0n ? '+' : ''}{rs(f.amount)}
                  </span>
                  <span style={{
                    textAlign: 'right',
                    ...(narrow ? { gridArea: '3 / 1 / 3 / 3' } : {}),
                  }}>
                    {undoable && (
                      <button
                        onClick={() => {
                          if (window.confirm(`Undo "${f.label}"? An opposite entry is added; the original stays in the record.`)) {
                            const err = app.undoMoney(entry.id);
                            if (err) window.alert(err);
                          }
                        }}
                        style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--muted)', textDecoration: 'underline' }}
                      >
                        Undo
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Panel>

      {/*
        Sticky rather than fixed: it belongs to this scroll, so it sits above
        the list and never over another screen's content. One bar, because two
        things pinned to the bottom of a phone is how a screen stops being
        readable.
      */}
      {canManage && narrow && (
        <div className="safe-bottom" style={{
          position: 'sticky', bottom: 0, zIndex: 5, marginTop: 4,
          display: 'flex', gap: 8, padding: '10px 0 2px',
          background: 'var(--bg)', borderTop: '1px solid var(--border)',
        }}>
          <button
            onClick={() => setForm('PURCHASE')}
            style={{
              flexGrow: 1, height: 'var(--h-lg)', borderRadius: 'var(--r-ctl)',
              background: 'var(--ok)', color: '#fff', fontSize: 13.5, fontWeight: 600,
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
            }}
          >
            <IconPlus /> Stock purchase
          </button>
          <button
            onClick={() => setMore((v) => !v)}
            aria-label="Other money movements"
            aria-expanded={more}
            style={{
              width: 92, height: 'var(--h-lg)', borderRadius: 'var(--r-ctl)',
              border: '1px solid var(--border)', background: 'var(--surface)',
              fontSize: 13, fontWeight: 600,
            }}
          >
            More
          </button>
        </div>
      )}

      {more && narrow && (
        <Modal title="Record money" onClose={() => setMore(false)}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {ACTIONS.filter((a) => a.id !== 'PURCHASE').map((a) => (
              <button
                key={a.id}
                onClick={() => { setMore(false); setForm(a.id); }}
                style={{
                  height: 'var(--h-lg)', borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)',
                  background: 'var(--surface)', fontSize: 13, fontWeight: 600, textAlign: 'left',
                  padding: '0 14px',
                }}
              >
                {a.label}
              </button>
            ))}
          </div>
        </Modal>
      )}

      {form !== null && <EntryForm app={app} kind={form} onClose={() => setForm(null)} />}
    </>
  );
}

function StartCard({ app, canManage }: { readonly app: App; readonly canManage: boolean }) {
  const narrow = useNarrow();
  const [cash, setCash] = useState<bigint | null>(null);
  const [bank, setBank] = useState<bigint | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <div style={{
      maxWidth: 560, margin: '24px auto', background: 'var(--surface)', border: '1px solid var(--border)',
      borderRadius: 'var(--r-card)', padding: '24px 26px', display: 'flex', flexDirection: 'column', gap: 14, boxShadow: 'var(--e-1)',
    }}>
      <span style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-0.01em' }}>Start tracking this store’s money</span>
      <span style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }}>
        Count what is in the drawer and check the bank balance, right now. From here, every bill, udhar payment,
        expense and stock purchase moves these numbers — so you always know what is really free.
      </span>
      {canManage ? (
        <>
          <label style={{
            display: 'flex', alignItems: 'center', gap: 12, fontSize: 13,
            flexWrap: narrow ? 'wrap' : 'nowrap',
          }}>
            <span style={{ width: narrow ? '100%' : 170 }}>Cash in the drawer now</span>
            <RupeeInput label="Cash in the drawer now" value={cash} onChange={setCash} width={160} />
          </label>
          <label style={{
            display: 'flex', alignItems: 'center', gap: 12, fontSize: 13,
            flexWrap: narrow ? 'wrap' : 'nowrap',
          }}>
            <span style={{ width: narrow ? '100%' : 170 }}>Money in the bank now</span>
            <RupeeInput label="Money in the bank now" value={bank} onChange={setBank} width={160} />
          </label>
          {error && <span style={{ fontSize: 12.5, color: 'var(--danger)' }}>{error}</span>}
          <button
            onClick={() => setError(app.startMoney(cash ?? 0n, bank ?? 0n))}
            style={{ alignSelf: 'flex-start', height: 36, padding: '0 18px', borderRadius: 'var(--r-ctl)', background: 'var(--ok)', color: '#fff', fontSize: 13, fontWeight: 600 }}
          >
            Start tracking
          </button>
          <span style={{ fontSize: 11.5, color: 'var(--faint)', lineHeight: 1.5 }}>
            You can plan before this — open the Plan tab. A wrong opening figure is fixed later with “Count cash”.
          </span>
        </>
      ) : (
        <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>The owner sets the opening balance.</span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ forms -- */

function Modal({ title, onClose, children }: { readonly title: string; readonly onClose: () => void; readonly children: React.ReactNode }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={title} onClick={onClose} style={{
      position: 'fixed', inset: 0, background: 'rgb(0 0 0 / 0.32)', zIndex: 50,
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
    }}>
      <div onClick={(e) => e.stopPropagation()} style={{
        width: 'min(640px, 100%)', maxHeight: '90vh', overflowY: 'auto', background: 'var(--surface)',
        borderRadius: 'var(--r-card)', padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: 12,
        boxShadow: '0 20px 60px rgb(0 0 0 / 0.25)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <span style={{ fontSize: 16, fontWeight: 600, flexGrow: 1 }}>{title}</span>
          <button onClick={onClose} aria-label="Close" style={{ fontSize: 20, color: 'var(--faint)', padding: '0 4px' }}>×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({ label, children }: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 11.5, color: 'var(--muted)', fontWeight: 600, flexGrow: 1 }}>
      {label}
      {children}
    </label>
  );
}

function Submit({ label, onClick, error }: { readonly label: string; readonly onClick: () => void; readonly error: string | null }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, paddingTop: 4 }}>
      <span style={{ flexGrow: 1, fontSize: 12.5, color: 'var(--danger)' }}>{error}</span>
      <button onClick={onClick} style={{ height: 36, padding: '0 18px', borderRadius: 'var(--r-ctl)', background: 'var(--ok)', color: '#fff', fontSize: 13, fontWeight: 600 }}>
        {label}
      </button>
    </div>
  );
}

/** A date field that turns the chosen day into an instant: now for today, midday otherwise. */
function toInstant(day: string): string | undefined {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  if (day === '' || day === today) return undefined;
  return new Date(`${day}T12:00:00+05:30`).toISOString();
}

function EntryForm({ app, kind, onClose }: { readonly app: App; readonly kind: FormKind; readonly onClose: () => void }) {
  if (kind === 'PURCHASE') return <PurchaseForm app={app} onClose={onClose} />;
  if (kind === 'TRANSFER') return <TransferForm app={app} onClose={onClose} />;
  if (kind === 'COUNT') return <CountForm app={app} onClose={onClose} />;
  return <SimpleForm app={app} kind={kind} onClose={onClose} />;
}

function SimpleForm({ app, kind, onClose }: { readonly app: App; readonly kind: 'OWNER_IN' | 'OWNER_OUT' | 'OTHER_IN' | 'GST_PAID'; readonly onClose: () => void }) {
  const [amount, setAmount] = useState<bigint | null>(null);
  const [account, setAccount] = useState<MoneyAccount>(kind === 'GST_PAID' ? 'BANK' : 'CASH');
  const [note, setNote] = useState('');
  const [day, setDay] = useState('');
  const [error, setError] = useState<string | null>(null);
  const title = ACTIONS.find((a) => a.id === kind)!.label;
  const hint = {
    OWNER_IN: 'Your own money put into the shop. Not a sale, so it does not count as income.',
    OWNER_OUT: 'Money you took for yourself. Taken from free cash in the plan.',
    OTHER_IN: 'A loan received, a refund from a supplier — money in that is not a sale.',
    GST_PAID: 'Tax paid to the government. It comes off the GST set aside.',
  }[kind];
  return (
    <Modal title={title} onClose={onClose}>
      <span style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.5 }}>{hint}</span>
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Field label="Amount"><RupeeInput label="Amount" value={amount} onChange={setAmount} width="100%" /></Field>
        <Field label={kind === 'OWNER_IN' || kind === 'OTHER_IN' ? 'Into' : 'Paid from'}><AccountPicker value={account} onChange={setAccount} /></Field>
        <Field label="Date"><input type="date" value={day} onChange={(e) => setDay(e.target.value)} style={input} /></Field>
      </div>
      <Field label="Note"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" style={input} /></Field>
      <Submit label="Record" error={error} onClick={() => {
        const at = toInstant(day);
        const err = app.recordMoney({ kind, account, amountPaise: amount ?? 0n, note, ...(at ? { at } : {}) });
        if (err) setError(err); else onClose();
      }} />
    </Modal>
  );
}

function TransferForm({ app, onClose }: { readonly app: App; readonly onClose: () => void }) {
  const [from, setFrom] = useState<MoneyAccount>('CASH');
  const [amount, setAmount] = useState<bigint | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title="Move money between drawer and bank" onClose={onClose}>
      <Segmented<MoneyAccount>
        label="Direction" value={from} onChange={setFrom}
        options={[{ id: 'CASH', label: 'Drawer → Bank (deposit)' }, { id: 'BANK', label: 'Bank → Drawer (withdrawal)' }]}
      />
      <div style={{ display: 'flex', gap: 10 }}>
        <Field label="Amount"><RupeeInput label="Amount" value={amount} onChange={setAmount} width="100%" /></Field>
        <Field label="Note"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" style={input} /></Field>
      </div>
      <Submit label="Move" error={error} onClick={() => {
        const err = app.transferMoney({ from, amountPaise: amount ?? 0n, note });
        if (err) setError(err); else onClose();
      }} />
    </Modal>
  );
}

function CountForm({ app, onClose }: { readonly app: App; readonly onClose: () => void }) {
  const [account, setAccount] = useState<MoneyAccount>('CASH');
  const [counted, setCounted] = useState<bigint | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const expected = balancesAt(app.state, app.state.currentStoreId, new Date().toISOString())[account];
  const diff = counted === null ? null : counted - expected;
  return (
    <Modal title="Count the money" onClose={onClose}>
      <span style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.5 }}>
        Enter what is actually there. The difference is recorded, so the app matches reality and the gap stays on record.
      </span>
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end' }}>
        <Field label="Which"><AccountPicker value={account} onChange={setAccount} /></Field>
        <Field label="Counted"><RupeeInput label="Counted" value={counted} onChange={setCounted} width="100%" /></Field>
      </div>
      <div style={{ display: 'flex', gap: 18, fontSize: 12.5 }}>
        <span style={{ color: 'var(--muted)' }}>App expects <strong className="num">{rs(expected)}</strong></span>
        {diff !== null && (
          <span style={{ color: diff === 0n ? 'var(--ok)' : 'var(--danger)', fontWeight: 600 }}>
            {diff === 0n ? 'Matches' : diff > 0n ? `${rs(diff)} more than expected` : `${rs(-diff)} short`}
          </span>
        )}
      </div>
      <Field label="Note"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional — e.g. change given wrong" style={input} /></Field>
      <Submit label="Record count" error={error} onClick={() => {
        if (counted === null) { setError('Enter the amount counted.'); return; }
        const err = app.countMoney({ account, countedPaise: counted, note });
        if (err) setError(err); else onClose();
      }} />
    </Modal>
  );
}

interface DraftLine { readonly key: number; readonly name: string; readonly qty: string; readonly cost: bigint | null }

function PurchaseForm({ app, onClose }: { readonly app: App; readonly onClose: () => void }) {
  const narrow = useNarrow();
  const [supplier, setSupplier] = useState('');
  const [billNo, setBillNo] = useState('');
  const [day, setDay] = useState('');
  const [lines, setLines] = useState<readonly DraftLine[]>([{ key: 1, name: '', qty: '', cost: null }]);
  const [gst, setGst] = useState<bigint | null>(null);
  const [paid, setPaid] = useState<bigint | null>(null);
  const [paidTouched, setPaidTouched] = useState(false);
  const [account, setAccount] = useState<MoneyAccount>('CASH');
  const [updateCost, setUpdateCost] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  // What this store sells — its own product list.
  const items = app.catalogue.map((c) => app.state.items.find((i) => i.id === c.id)!).filter((i) => i !== undefined && i.active);
  const byName = new Map(items.map((i) => [`${i.name} · ${i.sku}`, i]));
  const resolved = lines.map((l) => ({ ...l, item: byName.get(l.name) ?? null, n: Number(l.qty) }));
  const linesTotal = resolved.reduce((s, l) => s + (l.cost !== null && Number.isInteger(l.n) && l.n > 0 ? l.cost * BigInt(l.n) : 0n), 0n);
  const shownPaid = paidTouched ? paid : linesTotal + (gst ?? 0n);

  const setLine = (key: number, patch: Partial<DraftLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  return (
    <Modal title="Stock purchase" onClose={onClose}>
      <span style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.5 }}>
        The stock is added to this store and the money paid leaves the drawer or bank — both at once.
      </span>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Field label="Supplier"><input value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="e.g. Metro Wholesale" style={input} /></Field>
        <Field label="Supplier bill no."><input value={billNo} onChange={(e) => setBillNo(e.target.value)} placeholder="Optional" style={input} /></Field>
        <Field label="Date"><input type="date" value={day} onChange={(e) => setDay(e.target.value)} style={input} /></Field>
      </div>

      <datalist id="purchase-items">
        {items.map((i) => <option key={i.id} value={`${i.name} · ${i.sku}`} />)}
      </datalist>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{
          display: narrow ? 'none' : 'grid', gridTemplateColumns: '1fr 70px 120px 110px 28px',
          gap: 6, fontSize: 10.5, color: 'var(--faint)', fontWeight: 600, letterSpacing: '0.04em',
        }}>
          <span>ITEM</span><span style={{ textAlign: 'right' }}>QTY</span><span style={{ textAlign: 'right' }}>COST EACH</span><span style={{ textAlign: 'right' }}>LINE</span><span />
        </div>
        {resolved.map((l) => (
          <div key={l.key} style={{
            display: 'grid',
            // The item takes its own line on a phone; quantity, cost and the
            // line total share the one under it.
            gridTemplateColumns: narrow ? '1fr 70px 96px 28px' : '1fr 70px 120px 110px 28px',
            gap: 6, rowGap: narrow ? 6 : 6, alignItems: 'center',
            ...(narrow ? {
              padding: '10px 10px', border: '1px solid var(--border)',
              borderRadius: 'var(--r-ctl)', background: 'var(--surface)',
            } : {}),
          }}>
            <input
              aria-label="Item"
              list="purchase-items"
              value={l.name}
              placeholder="Type to find an item"
              onChange={(e) => {
                const it = byName.get(e.target.value);
                setLine(l.key, { name: e.target.value, ...(it && l.cost === null ? { cost: BigInt(it.costPaise) } : {}) });
              }}
              style={{
                ...input,
                borderColor: l.name !== '' && l.item === null ? 'var(--danger)' : 'var(--border)',
                ...(narrow ? { gridColumn: '1 / -1' } : {}),
              }}
            />
            <input aria-label="Quantity" className="num" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} placeholder="0" style={{ ...input, textAlign: 'right' }} />
            <RupeeInput label="Cost each" value={l.cost} onChange={(v) => setLine(l.key, { cost: v })} width="100%" />
            <span className="num" style={{ fontSize: 12.5, textAlign: 'right' }}>
              {l.cost !== null && Number.isInteger(l.n) && l.n > 0 ? rs(l.cost * BigInt(l.n)) : '—'}
            </span>
            <button aria-label="Remove line" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} style={{ color: 'var(--faint)', display: 'flex', justifyContent: 'center' }}>
              <IconTrash />
            </button>
          </div>
        ))}
        <button
          onClick={() => setLines((ls) => [...ls, { key: Math.max(0, ...ls.map((x) => x.key)) + 1, name: '', qty: '', cost: null }])}
          style={{ alignSelf: 'flex-start', fontSize: 12.5, fontWeight: 600, color: 'var(--ok)', display: 'inline-flex', gap: 5, alignItems: 'center' }}
        >
          <IconPlus /> Add item
        </button>
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Field label="GST on supplier bill"><RupeeInput label="GST on supplier bill" value={gst} onChange={setGst} width="100%" /></Field>
        <Field label="Amount paid now">
          <RupeeInput label="Amount paid now" value={shownPaid} onChange={(v) => { setPaidTouched(true); setPaid(v); }} width="100%" />
        </Field>
        <Field label="Paid from"><AccountPicker value={account} onChange={setAccount} /></Field>
      </div>
      <span style={{ fontSize: 11.5, color: 'var(--faint)' }}>
        Items {rs(linesTotal)}{gst ? ` + GST ${rs(gst)}` : ''}. Paying less now? Enter what was paid — money owed to suppliers is coming in a later update.
      </span>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
        <input type="checkbox" checked={updateCost} onChange={(e) => setUpdateCost(e.target.checked)} />
        Make these the items’ cost price from now on (changes profit figures for future sales)
      </label>
      <Field label="Note"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" style={input} /></Field>

      <Submit label="Record purchase" error={error} onClick={() => {
        const used = resolved.filter((l) => l.name.trim() !== '' || l.qty.trim() !== '');
        if (used.some((l) => l.item === null)) { setError('Pick each item from the list.'); return; }
        if (used.some((l) => l.cost === null)) { setError('Enter a cost for each item.'); return; }
        const at = toInstant(day);
        const err = app.recordPurchase({
          supplier, billNo, note, account, updateCost,
          lines: used.map((l) => ({ itemId: l.item!.id, qty: l.n, unitCostPaise: l.cost! })),
          paidPaise: shownPaid ?? 0n, gstPaise: gst ?? 0n,
          ...(at ? { at } : {}),
        });
        if (err) setError(err); else onClose();
      }} />
    </Modal>
  );
}

/* --------------------------------------------------------------- cashflow -- */

function CashflowTab({ app, plan, period }: { readonly app: App; readonly plan: MoneyPlan; readonly period: Period }) {
  const storeId = app.state.currentStoreId;
  const c = useMemo(() => cashflow(app.state, storeId, period), [app.state, storeId, period]);
  const net = c.moneyIn.total - c.moneyOut.total;
  const closing = c.closing.CASH + c.closing.BANK;
  // GST paid is already in money out; what is yours is in − other outs − the GST that belongs to the government.
  const yours = net + c.moneyOut.gstPaid - c.gstCollected + (plan.gstNetOfPurchases ? c.gstOnPurchases : 0n);
  const started = plan.startedAt !== null;

  return (
    <>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Stat label="MONEY IN" value={rs(c.moneyIn.total)} note="sales paid, udhar collected, owner money" tone="var(--ok)" />
        <Stat label="MONEY OUT" value={rs(c.moneyOut.total)} note="stock, expenses, GST, owner" tone="var(--danger)" />
        <Stat label={net < 0n ? 'MORE WENT OUT' : 'MORE CAME IN'} value={rs(net)} note="in − out" tone={net < 0n ? 'var(--danger)' : undefined} />
        {plan.gstAsExpense ? (
          <Stat label="YOURS AFTER GST" value={rs(yours)} note="in − out, with this period's GST handed over" highlight loss={yours < 0n} />
        ) : (
          <Stat label="CLOSING MONEY" value={started ? rs(closing) : '—'} note={started ? 'drawer + bank at period end' : 'set an opening balance first'} highlight loss={started && closing < 0n} />
        )}
      </div>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Panel title="Money in">
          <div>
            <Line label="Cash sales" value={rs(c.moneyIn.cashSales)} />
            <Line label="UPI and card sales" value={rs(c.moneyIn.bankSales)} />
            <Line label="Udhar collected" value={rs(c.moneyIn.udharCollected)} />
            <Line label="Owner put in" value={rs(c.moneyIn.ownerIn)} note="not income" />
            <Line label="Other money in" value={rs(c.moneyIn.otherIn)} />
            <Line label="Total in" value={rs(c.moneyIn.total)} strong tone="var(--ok)" />
          </div>
        </Panel>
        <Panel title="Money out">
          <div>
            <Line label="Stock bought" value={rs(c.moneyOut.purchases)} />
            <Line label="Expenses" value={rs(c.moneyOut.expenses)} />
            <Line label="GST paid" value={rs(c.moneyOut.gstPaid)} />
            <Line label="Owner took out" value={rs(c.moneyOut.ownerOut)} />
            <Line label="Total out" value={rs(c.moneyOut.total)} strong tone="var(--danger)" />
          </div>
        </Panel>
        <Panel title="Expenses by head">
          <RankedBars
            rows={c.moneyOut.byCategory.map((r) => ({ name: r.name, amount: r.amount }))}
            total={c.moneyOut.expenses}
            empty="No expenses in this period."
          />
        </Panel>
      </div>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Panel title="Not money yet" note="Why profit and cash differ">
          <div>
            <Line label="Sold on udhar" value={rs(c.udharGiven)} note="counted in sales, not in the drawer until paid" />
            <Line
              label="GST collected on bills"
              value={rs(c.gstCollected)}
              note={plan.gstAsExpense ? 'set aside — it goes to the government' : 'counted as your money (GST toggle is off in Plan)'}
            />
            <Line label="GST on supplier bills" value={rs(c.gstOnPurchases)} note="as entered on purchases" />
          </div>
        </Panel>
        <Panel title="Drawer and bank">
          {!started ? (
            <span style={{ fontSize: 12.5, color: 'var(--faint)', lineHeight: 1.55 }}>
              Balances start once an opening balance is set on the Today tab. Money in and out above is already true.
            </span>
          ) : (
            <div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px 110px', gap: 8, fontSize: 10.5, color: 'var(--faint)', fontWeight: 600, padding: '0 0 6px' }}>
                <span /> <span style={{ textAlign: 'right' }}>DRAWER</span><span style={{ textAlign: 'right' }}>BANK</span>
              </div>
              {[
                { label: 'At the start', v: c.opening },
                { label: 'At the end', v: c.closing },
              ].map((r) => (
                <div key={r.label} style={{ display: 'grid', gridTemplateColumns: '1fr 110px 110px', gap: 8, padding: '8px 0', borderBottom: '1px solid var(--rule)' }}>
                  <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{r.label}</span>
                  <span className="num" style={{ fontSize: 12.5, textAlign: 'right' }}>{rs(r.v.CASH)}</span>
                  <span className="num" style={{ fontSize: 12.5, textAlign: 'right' }}>{rs(r.v.BANK)}</span>
                </div>
              ))}
              {c.startedWith !== 0n && <Line label="Opening balance entered" value={rs(c.startedWith)} />}
              {c.countDifference !== 0n && (
                <Line label="Found by counting" value={rs(c.countDifference)} tone={c.countDifference < 0n ? 'var(--danger)' : 'var(--ok)'}
                      note={c.countDifference < 0n ? 'less than the app expected' : 'more than the app expected'} />
              )}
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------- plan -- */

const SEGMENT_TONE: Record<string, string> = {
  // Distinct in hue AND lightness: blue, teal, lime, and deep green for what is free.
  GST: 'var(--series-3)', POT: 'var(--series-2)', INVENTORY: 'var(--series-1)', FREE: 'var(--money-ink)',
};

function PlanTab({ app, saved, period, canManage }: {
  readonly app: App; readonly saved: MoneyPlan; readonly period: Period; readonly canManage: boolean;
}) {
  const narrow = useNarrow();
  const storeId = app.state.currentStoreId;
  const [draft, setDraft] = useState<MoneyPlan>(saved);
  const [newPot, setNewPot] = useState({ name: '', category: '' });
  const dirty = JSON.stringify({ ...draft, updatedAt: null }) !== JSON.stringify({ ...saved, updatedAt: null });
  // A new saved version (another device, a store switch) replaces an untouched draft.
  useEffect(() => { if (!dirty) setDraft(saved); }, [saved.updatedAt, storeId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setDraft(saved); }, [storeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const nowMonth = monthOf(new Date().toISOString());
  const view: PlanView = useMemo(
    () => planView(savePlan(app.state, draft), storeId, period, nowMonth),
    [app.state, draft, storeId, period, nowMonth],
  );
  const months = period.months.length;
  const basis = view.expected.basisMonths;
  const set = (patch: Partial<MoneyPlan>) => setDraft((d) => ({ ...d, ...patch }));
  const setPot = (id: string, patch: Partial<Pot>) => set({ pots: draft.pots.map((p) => (p.id === id ? { ...p, ...patch } : p)) });

  const income = view.income.planned;
  const segments = view.rows.filter((r) => r.kind !== 'UNPLANNED' && r.planned > 0n);
  // When the plan does not fit, the bar is scaled to what is planned, so it still reads as shares.
  const barTotal = segments.reduce((n, r) => n + r.planned, 0n) > income ? segments.reduce((n, r) => n + r.planned, 0n) : income;
  const perLabel = months === 1 ? 'a month' : `for ${months} months`;

  return (
    <>
      {view.shortBy > 0n && (
        <div role="status" style={{
          display: 'flex', gap: 10, alignItems: 'center', padding: '10px 14px', borderRadius: 'var(--r-card)',
          background: 'var(--warn-bg)', border: '1px solid var(--warn-border)', color: '#8a5d09', fontSize: 12.5,
        }}>
          <IconAlert />
          <span>The plan does not fit: what is set aside is <strong>{rs(view.shortBy)}</strong> more than the money expected in {period.label}. Lower a pot, or expect more in.</span>
        </div>
      )}

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Stat label="MONEY EXPECTED IN" value={rs(income)} note={`${draft.income.mode === 'EXPECTED' ? `from your last ${basis || 'few'} month${basis === 1 ? '' : 's'}` : 'your own figure'} · ${period.label}`} />
        <Stat label="CAME IN SO FAR" value={rs(view.income.actual)} note="sales paid and udhar collected" />
        <Stat label="STOCK BUDGET" value={rs(view.rows.find((r) => r.kind === 'INVENTORY')!.planned)} note={`spent ${rs(view.rows.find((r) => r.kind === 'INVENTORY')!.spent)}`} />
        <Stat label="FREE CASH" value={rs(view.rows.find((r) => r.kind === 'FREE')!.planned)} note={view.shortBy > 0n ? 'the plan is short by this much' : 'after everything planned'} highlight loss={view.shortBy > 0n} />
      </div>

      <Panel title="Where the money goes" note={`${period.label} · in order`} grow={0}>
        {income <= 0n ? (
          <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>
            {basis === 0 ? 'No complete month of sales yet — enter the money you expect in below.' : 'No money expected in for this period.'}
          </span>
        ) : (
          <>
            <div style={{ display: 'flex', gap: 2, height: 22, borderRadius: 6, overflow: 'hidden', background: 'var(--surface-alt)' }}>
              {segments.map((r) => {
                const share = Number((r.planned * 10000n) / (barTotal > 0n ? barTotal : 1n)) / 100;
                return (
                  <div key={r.key} title={`${r.label}: ${rs(r.planned)}`} style={{
                    width: `${Math.min(share, 100)}%`, background: SEGMENT_TONE[r.kind], minWidth: share > 0 ? 3 : 0,
                    borderRadius: 4,
                  }} />
                );
              })}
            </div>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--muted)' }}>
              {(['GST', 'POT', 'INVENTORY', 'FREE'] as const).filter((k) => segments.some((s) => s.kind === k)).map((k) => (
                <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 10, height: 10, borderRadius: 3, background: SEGMENT_TONE[k] }} />
                  {{ GST: 'GST', POT: 'Pots', INVENTORY: 'Stock', FREE: 'Free cash' }[k]}
                </span>
              ))}
            </div>
          </>
        )}
      </Panel>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <Panel title="Money in and GST" grow={1}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <AmountChooser
              label="Money expected in each month"
              value={draft.income}
              expected={view.expected.income}
              basis={basis}
              disabled={!canManage}
              onChange={(income) => set({ income })}
            />

            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 13 }}>
              <input
                type="checkbox" role="switch" aria-label="Count GST as money going out"
                checked={draft.gstAsExpense} disabled={!canManage}
                onChange={(e) => set({ gstAsExpense: e.target.checked })}
                style={{ marginTop: 3 }}
              />
              <span>
                <strong style={{ fontWeight: 600 }}>Count GST as money going out</strong>
                <span style={{ display: 'block', fontSize: 11.5, color: 'var(--faint)', lineHeight: 1.5 }}>
                  On: the GST on your bills is set aside first and never shown as free. Off: it stays in your money —
                  for a shop not registered for GST, or if you handle it separately.
                </span>
              </span>
            </label>
            {draft.gstAsExpense && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingLeft: 24 }}>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5 }}>
                  <input type="checkbox" checked={draft.gstNetOfPurchases} disabled={!canManage}
                         onChange={(e) => set({ gstNetOfPurchases: e.target.checked })} />
                  Take off the GST on supplier bills (ask your accountant)
                </label>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5 }}>
                  Due on day
                  <DayInput value={draft.gstDueDay} disabled={!canManage} onChange={(gstDueDay) => set({ gstDueDay })} />
                  of the month
                </label>
                <span style={{ fontSize: 11.5, color: 'var(--faint)' }}>
                  {rs(view.gstCollected)} of GST collected on bills in {period.label} so far.
                </span>
              </div>
            )}
          </div>
        </Panel>

        <Panel title="Stock and reserve" grow={1}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>Stock buying</span>
              <Segmented<'PERCENT' | 'MANUAL'>
                label="Stock budget rule"
                value={draft.inventory.mode}
                onChange={(m) => canManage && set({ inventory: m === 'PERCENT' ? { mode: 'PERCENT', bp: 8000 } : { mode: 'MANUAL', monthlyPaise: '0' } })}
                options={[{ id: 'PERCENT', label: '% of what is left' }, { id: 'MANUAL', label: 'Fixed amount' }]}
              />
              {draft.inventory.mode === 'PERCENT' ? (
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5 }}>
                  <input
                    aria-label="Percent for stock" className="num" type="number" min={0} max={100} disabled={!canManage}
                    value={draft.inventory.bp / 100}
                    onChange={(e) => {
                      const v = Math.max(0, Math.min(100, Number(e.target.value)));
                      if (Number.isFinite(v)) set({ inventory: { mode: 'PERCENT', bp: Math.round(v * 100) } });
                    }}
                    style={{ ...input, width: 70, textAlign: 'right' }}
                  />
                  % of the money left after GST and pots goes to stock; the rest is free cash.
                </label>
              ) : (
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5 }}>
                  <RupeeInput label="Stock a month" value={BigInt(draft.inventory.monthlyPaise)}
                              onChange={(v) => canManage && set({ inventory: { mode: 'MANUAL', monthlyPaise: (v ?? 0n).toString() } })} />
                  a month on stock
                </label>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>Emergency reserve</span>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5 }}>
                <RupeeInput label="Reserve" value={BigInt(draft.reservePaise)} onChange={(v) => canManage && set({ reservePaise: (v ?? 0n).toString() })} />
                always kept — never shown as safe to spend.
              </label>
            </div>
          </div>
        </Panel>
      </div>

      <Panel title="Pots" note={`Amounts ${perLabel} · expected = your own average, or enter yours`} grow={0}>
        {/*
          Seven columns need 820px. On a phone that was a table you had to swipe
          sideways to read, with the figures off the edge. Each pot is a block
          there, and the headings travel with the numbers.
        */}
        <div style={narrow ? {} : { overflowX: 'auto' }}>
          <div style={{ minWidth: narrow ? 0 : 820, display: 'flex', flexDirection: 'column' }}>
            {!narrow && (
            <div style={{ display: 'grid', gridTemplateColumns: POT_COLS, gap: 8, padding: '0 0 6px', fontSize: 10.5, color: 'var(--faint)', fontWeight: 600, letterSpacing: '0.04em' }}>
              <span>POT</span><span>A MONTH</span><span>DUE DAY</span>
              <span style={{ textAlign: 'right' }}>PLANNED</span><span style={{ textAlign: 'right' }}>SPENT</span><span style={{ textAlign: 'right' }}>LEFT</span><span />
            </div>
            )}
            {view.rows.filter((r) => r.kind !== 'INVENTORY' && r.kind !== 'FREE').map((r) => {
              const pot = draft.pots.find((p) => p.id === r.key);
              const left = r.planned - r.spent;
              const pct = r.planned > 0n ? Math.min(100, Number((r.spent * 100n) / r.planned)) : r.spent > 0n ? 100 : 0;
              const name = pot && canManage ? (
                <input aria-label="Pot name" value={pot.name} onChange={(e) => setPot(pot.id, { name: e.target.value })} style={{ ...input, fontWeight: 600, flexGrow: 1, minWidth: 0 }} />
              ) : (
                <span style={{ fontSize: 12.5, fontWeight: 600, flexGrow: 1, minWidth: 0 }}>{r.label}</span>
              );
              const fills = r.kind === 'GST' ? 'from GST on your bills'
                : r.kind === 'UNPLANNED' ? 'expense heads without a pot'
                  : pot?.category ? `fills from “${pot.category}” expenses` : 'no expense head';
              const bar = (
                <span style={{ display: 'block', height: 4, borderRadius: 2, background: 'var(--surface-alt)', overflow: 'hidden' }}>
                  <span style={{ display: 'block', height: '100%', width: `${pct}%`, background: left < 0n ? 'var(--danger)' : 'var(--series-2)' }} />
                </span>
              );
              const amount = pot ? (
                <AmountChooser
                  compact value={pot.amount} disabled={!canManage || pot.category === null && pot.amount.mode === 'EXPECTED'}
                  expected={pot.category ? view.expected.byCategory.get(pot.category) ?? 0n : 0n}
                  basis={pot.category ? basis : 0}
                  onChange={(amount2) => setPot(pot.id, { amount: amount2 })}
                />
              ) : r.kind === 'GST' ? (
                <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>{r.noHistory ? 'no history yet' : `${rs(r.planned / BigInt(months))} expected`}</span>
              ) : <span />;
              const remove = pot && canManage ? (
                <button aria-label={`Remove pot ${pot.name}`} onClick={() => set({ pots: draft.pots.filter((p) => p.id !== pot.id) })}
                        style={{ color: 'var(--faint)', display: 'flex', flexShrink: 0 }}>
                  <IconTrash />
                </button>
              ) : null;

              if (narrow) return (
                <div key={r.key} style={{ display: 'flex', flexDirection: 'column', gap: 7, padding: '10px 0', borderBottom: '1px solid var(--rule)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {name}
                    {remove}
                  </div>
                  <span style={{ fontSize: 10.5, color: 'var(--faint)' }}>{fills}</span>
                  {bar}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    {amount}
                    {pot ? (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--faint)' }}>
                        due day
                        <DayInput value={pot.dueDay} disabled={!canManage} onChange={(dueDay) => setPot(pot.id, { dueDay })} />
                      </span>
                    ) : r.kind === 'GST' && draft.gstDueDay !== null ? (
                      <span style={{ fontSize: 11, color: 'var(--faint)' }}>due day <span className="num">{draft.gstDueDay}</span></span>
                    ) : null}
                  </div>
                  <div style={{ display: 'flex', gap: 10 }}>
                    <Figure label="PLANNED" value={rs(r.planned)} />
                    <Figure label="SPENT" value={rs(r.spent)} />
                    <Figure
                      label="LEFT"
                      value={left < 0n ? `over ${rs(-left)}` : rs(left)}
                      tone={left < 0n ? 'var(--danger)' : undefined}
                    />
                  </div>
                </div>
              );

              return (
                <div key={r.key} style={{ display: 'grid', gridTemplateColumns: POT_COLS, gap: 8, alignItems: 'center', padding: '9px 0', borderBottom: '1px solid var(--rule)' }}>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                    {pot && canManage ? (
                      <input aria-label="Pot name" value={pot.name} onChange={(e) => setPot(pot.id, { name: e.target.value })} style={{ ...input, fontWeight: 600 }} />
                    ) : (
                      <span style={{ fontSize: 12.5, fontWeight: 600 }}>{r.label}</span>
                    )}
                    <span style={{ fontSize: 10.5, color: 'var(--faint)' }}>
                      {r.kind === 'GST' ? 'from GST on your bills' : r.kind === 'UNPLANNED' ? 'expense heads without a pot' : pot?.category ? `fills from “${pot.category}” expenses` : 'no expense head'}
                    </span>
                    <span style={{ height: 4, borderRadius: 2, background: 'var(--surface-alt)', overflow: 'hidden' }}>
                      <span style={{ display: 'block', height: '100%', width: `${pct}%`, background: left < 0n ? 'var(--danger)' : 'var(--series-2)' }} />
                    </span>
                  </span>
                  <span>
                    {pot ? (
                      <AmountChooser
                        compact value={pot.amount} disabled={!canManage || pot.category === null && pot.amount.mode === 'EXPECTED'}
                        expected={pot.category ? view.expected.byCategory.get(pot.category) ?? 0n : 0n}
                        basis={pot.category ? basis : 0}
                        onChange={(amount) => setPot(pot.id, { amount })}
                      />
                    ) : r.kind === 'GST' ? (
                      <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>{r.noHistory ? 'no history yet' : `${rs(r.planned / BigInt(months))} expected`}</span>
                    ) : <span />}
                  </span>
                  <span>
                    {pot ? <DayInput value={pot.dueDay} disabled={!canManage} onChange={(dueDay) => setPot(pot.id, { dueDay })} />
                      : r.kind === 'GST' ? <span className="num" style={{ fontSize: 12.5 }}>{draft.gstDueDay ?? '—'}</span> : null}
                  </span>
                  <span className="num" style={{ fontSize: 12.5, textAlign: 'right' }}>{rs(r.planned)}</span>
                  <span className="num" style={{ fontSize: 12.5, textAlign: 'right', color: 'var(--muted)' }}>{rs(r.spent)}</span>
                  <span className="num" style={{ fontSize: 12.5, textAlign: 'right', fontWeight: 600, color: left < 0n ? 'var(--danger)' : 'var(--text)' }}>
                    {left < 0n ? `over ${rs(-left)}` : rs(left)}
                  </span>
                  <span>
                    {pot && canManage && (
                      <button aria-label={`Remove pot ${pot.name}`} onClick={() => set({ pots: draft.pots.filter((p) => p.id !== pot.id) })}
                              style={{ color: 'var(--faint)', display: 'flex' }}>
                        <IconTrash />
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
            {view.rows.filter((r) => r.kind === 'INVENTORY' || r.kind === 'FREE').map((r) => (
              narrow ? (
              <div key={r.key} style={{ display: 'flex', flexDirection: 'column', gap: 7, padding: '10px 8px', borderBottom: '1px solid var(--rule)', background: r.kind === 'FREE' ? 'var(--money-fill)' : 'transparent' }}>
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                  {r.label}
                  <span style={{ display: 'block', fontSize: 10.5, color: 'var(--faint)', fontWeight: 400 }}>
                    {r.kind === 'FREE' ? 'spent = owner took out' : 'spent = stock purchases'}
                  </span>
                </span>
                <div style={{ display: 'flex', gap: 10 }}>
                  <Figure label="PLANNED" value={rs(r.planned)} tone={r.planned < 0n ? 'var(--danger)' : undefined} />
                  <Figure label="SPENT" value={rs(r.spent)} />
                  <Figure label="LEFT" value={rs(r.planned - r.spent)} />
                </div>
              </div>
              ) : (
              <div key={r.key} style={{ display: 'grid', gridTemplateColumns: POT_COLS, gap: 8, alignItems: 'center', padding: '9px 0', borderBottom: '1px solid var(--rule)', background: r.kind === 'FREE' ? 'var(--money-fill)' : 'transparent' }}>
                <span style={{ fontSize: 12.5, fontWeight: 600, paddingLeft: r.kind === 'FREE' ? 8 : 0 }}>
                  {r.label}
                  <span style={{ display: 'block', fontSize: 10.5, color: 'var(--faint)', fontWeight: 400 }}>
                    {r.kind === 'FREE' ? 'spent = owner took out' : 'spent = stock purchases'}
                  </span>
                </span>
                <span /><span />
                <span className="num" style={{ fontSize: 12.5, textAlign: 'right', fontWeight: 600, color: r.planned < 0n ? 'var(--danger)' : 'var(--text)' }}>{rs(r.planned)}</span>
                <span className="num" style={{ fontSize: 12.5, textAlign: 'right', color: 'var(--muted)' }}>{rs(r.spent)}</span>
                <span className="num" style={{ fontSize: 12.5, textAlign: 'right', fontWeight: 600 }}>{rs(r.planned - r.spent)}</span>
                <span />
              </div>
              )
            ))}
          </div>
        </div>

        {canManage && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', paddingTop: 4 }}>
            <input aria-label="New pot name" value={newPot.name} placeholder="New pot, e.g. Loan EMI" onChange={(e) => setNewPot({ ...newPot, name: e.target.value })} style={{ ...input, width: 220 }} />
            <select aria-label="Expense head" value={newPot.category} onChange={(e) => setNewPot({ ...newPot, category: e.target.value })} style={{ ...input, width: 200 }}>
              <option value="">No expense head</option>
              {app.lists.expenseCategories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <button
              onClick={() => {
                if (newPot.name.trim() === '') return;
                const id = `pot-${Date.now().toString(36)}`;
                set({ pots: [...draft.pots, {
                  id, name: newPot.name.trim(), category: newPot.category || null,
                  amount: newPot.category ? { mode: 'EXPECTED' } : { mode: 'MANUAL', monthlyPaise: '0' }, dueDay: null,
                }] });
                setNewPot({ name: '', category: '' });
              }}
              style={{ height: 'var(--h-sm)', padding: '0 12px', borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)', fontSize: 12.5, fontWeight: 600, display: 'inline-flex', gap: 6, alignItems: 'center' }}
            >
              <IconPlus /> Add pot
            </button>
          </div>
        )}
      </Panel>

      {canManage && dirty && (
        <div style={{
          position: 'sticky', bottom: 0, display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'flex-end',
          padding: '10px 14px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-card)', boxShadow: 'var(--e-1)',
        }}>
          <IconInfo />
          <span style={{ fontSize: 12.5, color: 'var(--muted)', flexGrow: 1 }}>The figures above already show your changes. Save to keep them.</span>
          <button onClick={() => setDraft(saved)} style={{ height: 34, padding: '0 14px', borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)', fontSize: 12.5, fontWeight: 600 }}>Discard</button>
          <button onClick={() => app.saveMoneyPlan(draft)} style={{ height: 34, padding: '0 16px', borderRadius: 'var(--r-ctl)', background: 'var(--ok)', color: '#fff', fontSize: 12.5, fontWeight: 600 }}>Save plan</button>
        </div>
      )}
    </>
  );
}

const POT_COLS = 'minmax(180px, 1.4fr) 230px 70px 110px 110px 120px 28px';

function DayInput({ value, onChange, disabled }: { readonly value: number | null; readonly onChange: (v: number | null) => void; readonly disabled: boolean }) {
  return (
    <input
      aria-label="Due day" className="num" type="number" min={1} max={28} placeholder="—" disabled={disabled}
      value={value ?? ''}
      onChange={(e) => {
        if (e.target.value === '') { onChange(null); return; }
        const n = Math.round(Number(e.target.value));
        if (Number.isFinite(n)) onChange(Math.max(1, Math.min(28, n)));
      }}
      style={{ ...input, width: 58, textAlign: 'right' }}
    />
  );
}

/** Expected (from history) or the owner's own figure. */
function AmountChooser({ label, value, expected, basis, onChange, disabled, compact }: {
  readonly label?: string; readonly value: PotAmount; readonly expected: bigint; readonly basis: number;
  readonly onChange: (v: PotAmount) => void; readonly disabled: boolean; readonly compact?: boolean;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: compact ? 'row' : 'column', gap: compact ? 6 : 8, alignItems: compact ? 'center' : 'flex-start' }}>
      {label && <span style={{ fontSize: 12.5, fontWeight: 600 }}>{label}</span>}
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <Segmented<'EXPECTED' | 'MANUAL'>
          label={label ?? 'Amount'}
          value={value.mode}
          onChange={(m) => !disabled && onChange(m === 'EXPECTED' ? { mode: 'EXPECTED' } : { mode: 'MANUAL', monthlyPaise: expected.toString() })}
          options={[{ id: 'EXPECTED', label: 'Expected' }, { id: 'MANUAL', label: 'Mine' }]}
        />
        {value.mode === 'EXPECTED' ? (
          <span className="num" style={{ fontSize: 12, color: 'var(--muted)' }}>
            {basis === 0 ? 'no history' : rs(expected)}
          </span>
        ) : (
          <RupeeInput label={`${label ?? 'Amount'} a month`} value={BigInt(value.monthlyPaise)} width={compact ? 100 : 140}
                      onChange={(v) => !disabled && onChange({ mode: 'MANUAL', monthlyPaise: (v ?? 0n).toString() })} />
        )}
      </div>
      {!compact && value.mode === 'EXPECTED' && (
        <span style={{ fontSize: 11, color: 'var(--faint)' }}>
          {basis === 0 ? 'Not enough history yet — switch to Mine and enter a figure.' : `Average of your last ${basis} complete month${basis === 1 ? '' : 's'}.`}
        </span>
      )}
    </div>
  );
}
