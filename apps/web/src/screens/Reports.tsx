import { useMemo, useState } from 'react';
import { activeInvoices } from '../state/store';
import { paise, parse } from '@myshop/domain';
import type { App } from '../state/useApp';
import { Figure } from '../components/Pane';
import { useNarrow } from '../lib/viewport';
import { money } from '../lib/format';
import { dailyTakings } from '../lib/dailyTakings';
import { IconInfo, IconPlus, IconTrash } from '../components/Icons';
import { ColumnChart, Donut, Panel, RankedBars, topSlices } from '../components/Charts';
import { AccountPicker } from '../components/AccountPicker';
import type { MoneyAccount } from '../state/money';

/** Formats a paise amount for the comparison rows. */
const pnl2 = (v: bigint) => money(paise(v));

export function Reports({ app }: { readonly app: App }) {
  const narrow = useNarrow();
  const pnl = useMemo(() => {
    // Revenue EXCLUDES tax. Tax is collected for the government, not earned.
    // Per store, always: money is per store even when stock is shared
    // (docs/CALCULATIONS.md §5). The Dashboard is where the group is added up.
    const mine = activeInvoices(app.state).filter((i) => i.storeId === app.state.currentStoreId);
    const revenue = mine.reduce((n, inv) => n + BigInt(inv.taxablePaise), 0n);
    const cogs = mine.reduce(
      (n, inv) => n + inv.lines.reduce((m, l) => m + BigInt(l.costPaise), 0n),
      0n,
    );
    const tax = mine.reduce((n, inv) => n + BigInt(inv.taxPaise), 0n);
    const expenses = app.expenses.reduce((n, e) => n + BigInt(e.amountPaise), 0n);
    const gross = revenue - cogs;
    return { revenue, cogs, gross, expenses, tax, net: gross - expenses };
  }, [app]);

  // This store's takings only — see dailyTakings.
  const byDay = useMemo(
    () => dailyTakings(app.state, app.state.currentStoreId),
    [app.state, app.state.currentStoreId],
  );

  /**
   * This month against last, for THIS store.
   *
   * A single total says nothing about direction. Two calendar months side by
   * side is the comparison a shop actually makes, and it is honest about being
   * partial: the current month is compared as-is, not annualised or projected.
   */
  const trend = useMemo(() => {
    const mine = activeInvoices(app.state).filter((i) => i.storeId === app.state.currentStoreId);
    const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const now = new Date();
    const thisKey = key(now);
    const prevKey = key(new Date(now.getFullYear(), now.getMonth() - 1, 1));

    const bucket = (k: string) => {
      const rows = mine.filter((i) => key(new Date(i.eventTime)) === k);
      const revenue = rows.reduce((n, i) => n + BigInt(i.taxablePaise), 0n);
      const cogs = rows.reduce((n, i) => n + i.lines.reduce((m, l) => m + BigInt(l.costPaise), 0n), 0n);
      return { revenue, gross: revenue - cogs, bills: rows.length };
    };
    const cur = bucket(thisKey);
    const prev = bucket(prevKey);
    // Percentage change is meaningless from a zero base — say so rather than
    // printing an infinity or a misleading 100%.
    const delta = (a: bigint, b: bigint) =>
      b === 0n ? null : Number(((a - b) * 1000n) / b) / 10;
    return {
      cur, prev,
      revenueDelta: delta(cur.revenue, prev.revenue),
      grossDelta: delta(cur.gross, prev.gross),
      prevLabel: new Date(now.getFullYear(), now.getMonth() - 1, 1)
        .toLocaleDateString('en-IN', { month: 'long' }),
    };
  }, [app.state.invoices, app.state.cancellations, app.state.currentStoreId]);

  /** What this store sells, by category. Same catalogue-join caveat as the Dashboard. */
  const categories = useMemo(() => {
    const byId = new Map(app.state.items.map((i) => [i.id, i.category]));
    const map = new Map<string, { revenue: bigint; cogs: bigint; units: number }>();
    for (const inv of activeInvoices(app.state)) {
      if (inv.storeId !== app.state.currentStoreId) continue;
      for (const l of inv.lines) {
        const k = byId.get(l.itemId) ?? 'Uncategorised';
        const cur = map.get(k) ?? { revenue: 0n, cogs: 0n, units: 0 };
        map.set(k, {
          revenue: cur.revenue + BigInt(l.taxablePaise),
          cogs: cur.cogs + BigInt(l.costPaise),
          units: cur.units + l.qty,
        });
      }
    }
    return [...map.entries()]
      .map(([name, v]) => ({
        name, amount: v.revenue, units: v.units,
        gross: v.revenue - v.cogs,
        margin: v.revenue > 0n ? Number(((v.revenue - v.cogs) * 1000n) / v.revenue) / 10 : 0,
      }))
      .sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));
  }, [app.state.invoices, app.state.cancellations, app.state.items, app.state.currentStoreId]);

  /**
   * The items that actually earn.
   *
   * Ranked by GROSS PROFIT, not revenue: a shop can sell a great deal of
   * something at nearly no margin, and a "top seller" list by turnover hides
   * exactly the line worth stopping.
   */
  const topItems = useMemo(() => {
    const map = new Map<string, { name: string; revenue: bigint; gross: bigint; units: number }>();
    for (const inv of activeInvoices(app.state)) {
      if (inv.storeId !== app.state.currentStoreId) continue;
      for (const l of inv.lines) {
        const cur = map.get(l.itemId) ?? { name: l.name, revenue: 0n, gross: 0n, units: 0 };
        map.set(l.itemId, {
          name: l.name,
          revenue: cur.revenue + BigInt(l.taxablePaise),
          gross: cur.gross + BigInt(l.taxablePaise) - BigInt(l.costPaise),
          units: cur.units + l.qty,
        });
      }
    }
    return [...map.values()]
      .sort((a, b) => (b.gross > a.gross ? 1 : b.gross < a.gross ? -1 : 0))
      .slice(0, 6);
  }, [app.state.invoices, app.state.cancellations, app.state.currentStoreId]);

  /** This store's expenses, by head. */
  const expenseHeads = useMemo(() => {
    const map = new Map<string, bigint>();
    for (const e of app.expenses) {
      map.set(e.category, (map.get(e.category) ?? 0n) + BigInt(e.amountPaise));
    }
    return [...map.entries()]
      .map(([name, amount]) => ({ name, amount }))
      .sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));
  }, [app.expenses]);

  const margin = pnl.revenue > 0n ? Number((pnl.net * 1000n) / pnl.revenue) / 10 : 0;

  return (
    <div style={{
      flexGrow: 1, display: 'flex', flexDirection: 'column', minHeight: 0,
      padding: 'var(--pad-screen)', gap: 12, overflowY: 'auto',
    }}>
      <div style={{ display: 'flex', gap: narrow ? 8 : 12, flexWrap: 'wrap' }}>
        <Stat label="REVENUE" value={money(paise(pnl.revenue))} note="excluding tax" />
        <Stat label="GROSS PROFIT" value={money(paise(pnl.gross))} note="revenue − cost of goods" />
        <Stat label="EXPENSES" value={money(paise(pnl.expenses))} note={`${app.expenses.length} recorded`} />
        {/* Follows the sign — it was var(--ok) unconditionally, printing a loss
            in the colour that means profit. */}
        <Stat
          label={pnl.net < 0n ? 'NET LOSS' : 'NET PROFIT'}
          value={money(paise(pnl.net))}
          note={`${margin.toFixed(1)}% margin`}
          tone={pnl.net < 0n ? 'var(--danger)' : 'var(--ok)'}
        />
      </div>

      {/*
        flexShrink: 0, and no flexGrow.

        This row used to be the only thing under the stat tiles, so growing to
        fill the column was right. Now that analysis panels follow it inside the
        same scrolling column, flexGrow made it the flexible one: it collapsed
        toward zero and its contents drew straight over the panels beneath.
        It sizes to its content and the column scrolls, which is what a page of
        stacked sections wants.
      */}
      <div style={{
        display: 'flex', gap: narrow ? 12 : 16, flexShrink: 0,
        // Stacked in a hand. Side by side, the chart squeezed to a sliver and
        // the statement beside it ran off the screen with its figures cut in
        // half — the worst kind of broken, because it still looked like a
        // layout.
        flexDirection: narrow ? 'column' : 'row',
      }}>
        <div style={{
          flexGrow: 1, background: 'var(--surface)', border: '1px solid var(--border)',
          borderRadius: 'var(--r-card)', padding: narrow ? '14px' : '18px 20px',
          display: 'flex', flexDirection: 'column', minWidth: 0,
        }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>Revenue a day</span>
            <span style={{ fontSize: 11.5, color: 'var(--faint)' }}>last 14 days · profit in orange</span>
          </div>

          {/*
            The bar is the day's revenue and the orange at its foot is the part
            of it the shop kept. Two charts side by side would have made a
            shopkeeper compare heights across a gap to answer "was a busy day
            also a good day"; one bar answers it by looking at it.

            Revenue, not takings: tax is collected for the government, so a bar
            of takings with profit inside it would be drawing profit as a share
            of money that was never the shop's. Profit here is gross — revenue
            less what the goods cost — because rent and salaries do not belong
            to a particular Tuesday. The statement beside this carries the net.
          */}
          <div style={{ paddingTop: 14 }}>
            <ColumnChart
              data={byDay.map((d) => ({
                key: d.day,
                label: d.day.slice(8),
                value: d.revenue,
                part: d.profit,
              }))}
              height={168}
              hint={narrow ? 'Tap a day' : 'Hover a day'}
              split={{ part: 'Profit', rest: 'Cost of goods' }}
            />
          </div>

          <div style={{ flexGrow: 1 }} />
          <span style={{ fontSize: 11, color: 'var(--faint)', paddingTop: 12 }}>
            Excluding tax. Profit before the shop's own expenses.
          </span>
        </div>

        <div style={{
          width: narrow ? '100%' : 400, flexShrink: 0,
          background: 'var(--surface)', border: '1px solid var(--border)',
          borderRadius: 'var(--r-card)', padding: narrow ? '14px 14px' : '18px 20px',
          display: 'flex', flexDirection: 'column',
        }}>
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>Statement</span>

          <div style={{ paddingTop: 14 }}>
            <PnlRow label="Revenue (excl. tax)" value={money(paise(pnl.revenue))} />
            <PnlRow label="Cost of goods sold" value={`−${money(paise(pnl.cogs))}`} tone="var(--danger)" />
            <PnlRow label="Gross profit" value={money(paise(pnl.gross))} strong />
            {app.expenses.map((e) => (
              <PnlRow key={e.id} label={e.category} value={`−${money(paise(BigInt(e.amountPaise)))}`} tone="var(--danger)"
                      onRemove={() => app.removeExpense(e.id)} />
            ))}
          </div>

          {/* Profit is money, so it takes the money field — but only while it IS
              profit. A loss switches to the loss field, because the green one
              was printing bad news in the colour reserved for good. */}
          <div style={{
            marginTop: 16, padding: '16px 18px', borderRadius: 'var(--r-card)',
            background: pnl.net < 0n ? 'var(--loss-fill)' : 'var(--money-fill)',
            border: `1px solid ${pnl.net < 0n ? 'var(--loss-edge)' : 'var(--money-edge)'}`,
            boxShadow: 'var(--e-1)',
            display: 'flex', flexDirection: 'column', gap: 3,
          }}>
            <span style={{
              fontSize: 10.5, letterSpacing: '0.10em', fontWeight: 600,
              color: pnl.net < 0n ? 'var(--loss-dim)' : 'var(--money-dim)',
            }}>
              {pnl.net < 0n ? 'NET LOSS' : 'NET PROFIT'}
            </span>
            <span className="num" style={{
              fontSize: 32, fontWeight: 600, letterSpacing: '-0.03em', lineHeight: 1.1,
              color: pnl.net < 0n ? 'var(--loss-ink)' : 'var(--money-ink)',
            }}>
              {money(paise(pnl.net))}
            </span>
            <span style={{
              fontSize: 11.5,
              color: pnl.net < 0n ? 'var(--loss-dim)' : 'var(--money-dim)',
            }}>
              {margin.toFixed(1)}% net margin
            </span>
          </div>

          <ExpenseEntry app={app} />

          <div style={{ flexGrow: 1 }} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 14, color: 'var(--faint)' }}>
            <IconInfo />
            <span style={{ fontSize: 11 }}>
              {money(paise(pnl.tax))} of GST was collected and is excluded — it is not revenue.
            </span>
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------ the analysis -- */}

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Panel
          title={`This month against ${trend.prevLabel}`}
          note="So far, not projected"
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
            <Compare
              label="Revenue"
              now={pnl2(trend.cur.revenue)}
              then={pnl2(trend.prev.revenue)}
              delta={trend.revenueDelta}
            />
            <Compare
              label="Gross profit"
              now={pnl2(trend.cur.gross)}
              then={pnl2(trend.prev.gross)}
              delta={trend.grossDelta}
            />
            <Compare
              label="Bills"
              now={String(trend.cur.bills)}
              then={String(trend.prev.bills)}
              delta={trend.prev.bills === 0 ? null
                : ((trend.cur.bills - trend.prev.bills) / trend.prev.bills) * 100}
            />
          </div>
        </Panel>

        <Panel
          title="What this store sells"
          note="Excluding GST, with margin"
        >
          <RankedBars
            rows={categories.map((c) => ({
              name: c.name,
              amount: c.amount,
              note: `${c.margin.toFixed(1)}% · ${c.units} sold`,
            }))}
            total={categories.reduce((n, c) => n + c.amount, 0n)}
            empty="No sales at this store yet."
          />
          <span style={{ fontSize: 10.5, color: 'var(--faint)', lineHeight: 1.5 }}>
            Uses each item's category <em>today</em>.
          </span>
        </Panel>

        <Panel title="Where this store's money goes" note="By head">
          {expenseHeads.length === 0 ? (
            <span style={{ fontSize: 12.5, color: 'var(--faint)', lineHeight: 1.55 }}>
              Nothing recorded yet — expenses added here belong to this store alone.
            </span>
          ) : (
            <Donut
              parts={topSlices(expenseHeads)}
              total={expenseHeads.reduce((n, e) => n + e.amount, 0n)}
              centreLabel="EXPENSES"
            />
          )}
        </Panel>
      </div>

      <Panel
        title="What actually earns"
        note="Ranked by gross profit, not turnover"
        grow={0}
      >
        {topItems.length === 0 ? (
          <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>No sales at this store yet.</span>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <div style={{
              display: narrow ? 'none' : 'grid', gridTemplateColumns: '1fr 90px 110px 110px 80px',
              padding: '0 3px 6px', gap: 8,
            }}>
              {['ITEM', 'UNITS', 'REVENUE', 'GROSS PROFIT', 'MARGIN'].map((h, i) => (
                <span key={h} style={{
                  fontSize: 10, color: 'var(--faint)', fontWeight: 600, letterSpacing: '0.05em',
                  textAlign: i === 0 ? 'left' : 'right',
                }}>{h}</span>
              ))}
            </div>
            {topItems.map((it) => {
              const m = it.revenue > 0n ? Number((it.gross * 1000n) / it.revenue) / 10 : 0;
              return (
                <div key={it.name} className="stack-block" style={{
                  // Five columns need 490px. In a hand the product takes a line
                  // of its own and its figures sit under it, each labelled.
                  display: 'grid',
                  gridTemplateColumns: narrow ? '1fr' : '1fr 90px 110px 110px 80px',
                  alignItems: narrow ? 'stretch' : 'center',
                  padding: '10px 12px', gap: 8, rowGap: narrow ? 6 : 8,
                }}>
                  <span style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {it.name}
                  </span>
                  {narrow ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                      <Figure label="UNITS" value={String(it.units)} />
                      <Figure label="REVENUE" value={money(paise(it.revenue))} />
                      {/* "GROSS PR…" is not a word. It is the gross profit
                          column of a table that no longer exists. */}
                      <Figure label="GROSS" value={money(paise(it.gross))} />
                      <Figure
                        label="MARGIN"
                        value={`${m.toFixed(1)}%`}
                        tone={m < 0 ? 'var(--danger)' : 'var(--ok)'}
                      />
                    </div>
                  ) : (
                    <>
                  <span className="num" style={{ fontSize: 12.5, textAlign: 'right', color: 'var(--muted)' }}>{it.units}</span>
                  <span className="num" style={{ fontSize: 12.5, textAlign: 'right' }}>{money(paise(it.revenue))}</span>
                  <span className="num" style={{ fontSize: 12.5, textAlign: 'right', fontWeight: 600 }}>{money(paise(it.gross))}</span>
                  <span className="num" style={{
                    fontSize: 12, textAlign: 'right', fontWeight: 600,
                    color: it.gross < 0n ? 'var(--danger)' : 'var(--ok)',
                  }}>{m.toFixed(1)}%</span>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}

/** Money out. Categories come from the shop's own list (Manage → Lists). */
function ExpenseEntry({ app }: { readonly app: App }) {
  const [category, setCategory] = useState(app.lists.expenseCategories[0] ?? 'Other');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [account, setAccount] = useState<MoneyAccount>('CASH');

  const submit = () => {
    let p;
    try { p = parse(amount); } catch { return; }
    if (p <= 0n) return;
    app.addExpense({ category, amountPaise: p.toString(), note: note.trim(), account });
    setAmount('');
    setNote('');
  };

  return (
    <div style={{ paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)' }}>Record an expense</span>
      <div style={{ display: 'flex', gap: 6 }}>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          style={{
            height: 'var(--h-sm)', borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)',
            background: 'var(--surface)', fontSize: 12.5, padding: '0 8px', flexGrow: 1, minWidth: 0,
          }}
        >
          {app.lists.expenseCategories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <input
          className="num"
          value={amount}
          placeholder="0.00"
          onChange={(e) => setAmount(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          style={{
            width: 92, height: 'var(--h-sm)', borderRadius: 'var(--r-ctl)',
            border: '1px solid var(--border)', padding: '0 8px', outline: 'none',
            fontSize: 13, textAlign: 'right',
          }}
        />
        <button onClick={submit} aria-label="Add expense" style={{
          width: 34, height: 'var(--h-sm)', borderRadius: 'var(--r-ctl)', background: 'var(--ok)',
          color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        }}>
          <IconPlus />
        </button>
      </div>
      <div style={{ display: 'flex', gap: 6 }}>
        <input
          value={note}
          placeholder="Note (optional)"
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          style={{
            height: 'var(--h-sm)', borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)',
            padding: '0 10px', outline: 'none', fontSize: 12.5, flexGrow: 1, minWidth: 0,
          }}
        />
        <AccountPicker value={account} onChange={setAccount} />
      </div>
      <span style={{ fontSize: 10.5, color: 'var(--faint)' }}>
        Recorded against this store — rent belongs to one outlet, not the group.
      </span>
    </div>
  );
}

function PnlRow({
  label, value, tone, strong, onRemove,
}: {
  readonly label: string; readonly value: string; readonly tone?: string;
  readonly strong?: boolean; readonly onRemove?: () => void;
}) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '11px 0', borderBottom: `1px solid ${strong ? 'var(--border)' : 'var(--rule)'}`,
    }}>
      <span style={{ fontSize: strong ? 14 : 13, fontWeight: strong ? 600 : 500, color: strong ? 'var(--text)' : 'var(--muted)' }}>
        {label}
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="num" style={{ fontSize: strong ? 14 : 13, fontWeight: strong ? 600 : 500, color: tone ?? 'var(--text)' }}>
          {value}
        </span>
        {onRemove && (
          <button onClick={onRemove} aria-label={`Remove ${label}`}
                  style={{ color: 'var(--faint)', display: 'flex', padding: 1 }}>
            <IconTrash />
          </button>
        )}
      </span>
    </div>
  );
}

function Stat({
  label, value, note, tone,
}: {
  readonly label: string; readonly value: string; readonly note: string; readonly tone?: string;
}) {
  const narrow = useNarrow();
  return (
    <div style={{
      // Two to a row on a phone. Four full-width tiles at 26px figures filled
      // the screen before a single number had been put in context.
      flexGrow: 1, flexBasis: narrow ? 'calc(50% - 4px)' : 'auto', minWidth: 0,
      background: 'var(--surface)', border: '1px solid var(--border)',
      borderRadius: 'var(--r-card)', padding: narrow ? '12px 13px' : '16px 18px',
      display: 'flex', flexDirection: 'column', gap: narrow ? 4 : 6,
    }}>
      <span style={{
        fontSize: narrow ? 10 : 11, color: 'var(--faint)', letterSpacing: '0.05em', fontWeight: 500,
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      }}>
        {label}
      </span>
      <span className="num" style={{ fontSize: narrow ? 19 : 26, fontWeight: 600, letterSpacing: '-0.025em', lineHeight: 1.1, color: tone ?? 'var(--text)' }}>
        {value}
      </span>
      <span style={{ fontSize: 11, color: 'var(--faint)' }}>{note}</span>
    </div>
  );
}


/**
 * One measure, this month against last.
 *
 * The change is stated as a direction and a number, never as colour alone — an
 * arrow and a sign carry it for anyone who cannot separate the two hues. A null
 * delta means last month was zero, where a percentage would be meaningless.
 */
function Compare({ label, now, then, delta }: {
  readonly label: string; readonly now: string; readonly then: string;
  readonly delta: number | null;
}) {
  const up = delta !== null && delta >= 0;
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
      <span style={{ fontSize: 12.5, flexGrow: 1, color: 'var(--muted)' }}>{label}</span>
      <span className="num" style={{ fontSize: 13.5, fontWeight: 600 }}>{now}</span>
      {delta === null ? (
        <span style={{ fontSize: 11, color: 'var(--faint)', minWidth: 92, textAlign: 'right' }}>
          no {then === '0' ? 'bills' : 'figure'} last month
        </span>
      ) : (
        <span className="num" style={{
          fontSize: 11.5, fontWeight: 600, minWidth: 92, textAlign: 'right',
          color: up ? 'var(--ok)' : 'var(--danger)',
        }}>
          {up ? '\u25b2' : '\u25bc'} {Math.abs(delta).toFixed(1)}% · {then}
        </span>
      )}
    </div>
  );
}
