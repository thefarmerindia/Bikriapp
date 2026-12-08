import { useMemo } from 'react';
import { activeInvoices } from '../state/store';
import { paise } from '@myshop/domain';
import type { App } from '../state/useApp';
import { Figure } from '../components/Pane';
import { useNarrow } from '../lib/viewport';
import { money } from '../lib/format';
import { ColumnChart, Donut, Panel, ProfitBars, RankedBars, topSlices } from '../components/Charts';

/**
 * Store-wise performance, and the group total.
 *
 * Only reachable when there is more than one store. The three aggregation rules
 * from docs/CALCULATIONS.md §6 are the whole point of this screen:
 *
 *   sums    revenue, COGS, profit — every invoice belongs to exactly one store
 *   ratios  RECOMPUTED from group totals, never averaged across stores
 *   stock   deduplicated BY LOCATION, or a shared pool is counted twice
 *
 * Revenue means TAXABLE value throughout. GST is collected for the government
 * and was never the shop's money; counting it inflates every figure on the page.
 *
 * One honest limit, stated on the screen as well as here: a bill line records
 * what a thing cost and what it sold for, but NOT which category it was in. The
 * category breakdown therefore joins each line back to the catalogue as it
 * stands today, so recategorising an item moves its whole history with it. That
 * is the opposite of how cost is handled — cost is captured on the line — and
 * the difference is worth knowing before anyone plans around these numbers.
 */
export function Dashboard({ app }: { readonly app: App }) {
  const narrow = useNarrow();
  const rows = useMemo(() => {
    return app.stores.filter((st) => st.active).map((st) => {
      const invoices = activeInvoices(app.state).filter((i) => i.storeId === st.id);
      const revenue = invoices.reduce((n, i) => n + BigInt(i.taxablePaise), 0n);
      const tax = invoices.reduce((n, i) => n + BigInt(i.taxPaise), 0n);
      const cogs = invoices.reduce(
        (n, i) => n + i.lines.reduce((m, l) => m + BigInt(l.costPaise), 0n), 0n);
      const gross = revenue - cogs;
      // Expenses belong to the outlet that bore them — rent is one shop's, not
      // the group's spread thin. Without this a store's "profit" is only gross.
      const expenses = app.state.expenses
        .filter((e) => e.storeId === st.id)
        .reduce((n, e) => n + BigInt(e.amountPaise), 0n);
      const net = gross - expenses;
      return {
        store: st,
        bills: invoices.length,
        revenue, tax, cogs, gross, expenses, net,
        units: invoices.reduce((n, i) => n + i.lines.reduce((m, l) => m + l.qty, 0), 0),
        // Per-store margin, for comparing stores — never for averaging.
        margin: revenue > 0n ? Number((net * 1000n) / revenue) / 10 : 0,
        sharing: app.sharingLocation(st.stockLocationId).length,
      };
    });
  }, [app]);

  const group = useMemo(() => {
    const revenue = rows.reduce((n, r) => n + r.revenue, 0n);
    const cogs = rows.reduce((n, r) => n + r.cogs, 0n);
    const tax = rows.reduce((n, r) => n + r.tax, 0n);
    const bills = rows.reduce((n, r) => n + r.bills, 0);
    // Summed from the STORE rows, not from every expense in state, so the group
    // total always equals the bars beneath it. An expense attached to a store
    // that has since been closed would otherwise appear in the group figure and
    // in no store's — the two would silently disagree. Anything unattributed is
    // surfaced below rather than folded in quietly.
    const expenses = rows.reduce((n, r) => n + r.expenses, 0n);
    const allExpenses = app.state.expenses.reduce((n, e) => n + BigInt(e.amountPaise), 0n);
    const unattributed = allExpenses - expenses;
    const gross = revenue - cogs;
    const net = gross - expenses;
    return {
      revenue, cogs, tax, bills, expenses, gross, net, unattributed,
      // RECOMPUTED from group totals. Averaging store margins would weight a
      // ₹5,000 store the same as a ₹5,00,000 one.
      margin: revenue > 0n ? Number((net * 1000n) / revenue) / 10 : 0,
      averageBill: bills > 0 ? revenue / BigInt(bills) : 0n,
    };
  }, [rows, app.state.expenses]);

  /**
   * Twelve months of group revenue.
   *
   * Built from a rolling window of month keys rather than from the months that
   * happen to contain a bill, so a quiet month shows as a gap in the trend
   * instead of silently collapsing and making the line look continuous.
   */
  const monthly = useMemo(() => {
    const keys: { key: string; label: string }[] = [];
    const now = new Date();
    for (let i = 11; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      keys.push({
        key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
        label: d.toLocaleDateString('en-IN', { month: 'short' }),
      });
    }
    const revenue = new Map<string, bigint>();
    const bills = new Map<string, number>();
    for (const inv of activeInvoices(app.state)) {
      const d = new Date(inv.eventTime);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      revenue.set(k, (revenue.get(k) ?? 0n) + BigInt(inv.taxablePaise));
      bills.set(k, (bills.get(k) ?? 0) + 1);
    }
    return keys.map((k) => {
      const n = bills.get(k.key) ?? 0;
      return {
        ...k,
        value: revenue.get(k.key) ?? 0n,
        note: `${n} bill${n === 1 ? '' : 's'}`,
      };
    });
  }, [app.state.invoices, app.state.cancellations]);

  /**
   * Sales by category.
   *
   * The join that carries the caveat: a line knows its itemId, not its category,
   * so this reads the category the item has NOW. An item with no catalogue entry
   * any more is counted, under "Uncategorised", rather than dropped — losing
   * revenue from a total is worse than labelling it awkwardly.
   */
  const categories = useMemo(() => {
    const byId = new Map(app.state.items.map((i) => [i.id, i.category]));
    const map = new Map<string, { revenue: bigint; cogs: bigint; units: number }>();
    for (const inv of activeInvoices(app.state)) {
      for (const l of inv.lines) {
        const key = byId.get(l.itemId) ?? 'Uncategorised';
        const cur = map.get(key) ?? { revenue: 0n, cogs: 0n, units: 0 };
        map.set(key, {
          revenue: cur.revenue + BigInt(l.taxablePaise),
          cogs: cur.cogs + BigInt(l.costPaise),
          units: cur.units + l.qty,
        });
      }
    }
    return [...map.entries()]
      .map(([name, v]) => ({
        name, ...v,
        gross: v.revenue - v.cogs,
        margin: v.revenue > 0n ? Number(((v.revenue - v.cogs) * 1000n) / v.revenue) / 10 : 0,
      }))
      .sort((a, b) => (b.revenue > a.revenue ? 1 : b.revenue < a.revenue ? -1 : 0));
  }, [app.state.invoices, app.state.cancellations, app.state.items]);

  /** Expenses by category, group-wide. */
  const expenseByCategory = useMemo(() => {
    const map = new Map<string, bigint>();
    for (const e of app.state.expenses) {
      map.set(e.category, (map.get(e.category) ?? 0n) + BigInt(e.amountPaise));
    }
    return [...map.entries()]
      .map(([name, amount]) => ({ name, amount }))
      .sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));
  }, [app.state.expenses]);

  /**
   * How customers actually paid.
   *
   * Tender amounts, not bill totals: one bill can be split across cash and UPI,
   * so summing totals per method would double-count every split bill.
   */
  const payments = useMemo(() => {
    const map = new Map<string, bigint>();
    for (const inv of activeInvoices(app.state)) {
      for (const t of inv.tenders) {
        map.set(t.method, (map.get(t.method) ?? 0n) + BigInt(t.amountPaise));
      }
    }
    return [...map.entries()]
      .map(([name, amount]) => ({ name, amount }))
      .sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));
  }, [app.state.invoices, app.state.cancellations]);

  /** Stock value summed over DISTINCT locations — a shared pool exists once. */
  const stockValue = useMemo(() => {
    const seen = new Set<string>();
    let total = 0n;
    for (const loc of app.locations) {
      if (seen.has(loc.id)) continue;
      seen.add(loc.id);
      for (const item of app.state.items) {
        const qty = app.stockAt(loc.id, item.id);
        if (qty > 0) total += BigInt(item.costPaise) * BigInt(qty);
      }
    }
    return total;
  }, [app]);

  /** GST is filed per registration, not per store — several stores share one. */
  const byGstin = useMemo(() => {
    const map = new Map<string, { tax: bigint; stores: string[] }>();
    for (const r of rows) {
      const key = r.store.gstin.trim();
      if (key === '') continue;                 // unregistered ≠ zero-rated
      const cur = map.get(key) ?? { tax: 0n, stores: [] };
      map.set(key, { tax: cur.tax + r.tax, stores: [...cur.stores, r.store.name] });
    }
    return [...map.entries()];
  }, [rows]);

  const unregistered = rows.filter((r) => r.store.gstin.trim() === '');

  return (
    <div style={{
      flexGrow: 1, display: 'flex', flexDirection: 'column', minHeight: 0,
      padding: 'var(--pad-screen)', gap: 12, overflowY: 'auto',
    }}>
      <div style={{ display: 'flex', gap: narrow ? 8 : 12, flexWrap: 'wrap' }}>
        <Stat label="GROUP REVENUE" value={money(paise(group.revenue))} note="excluding tax" />
        <Stat label="GROSS PROFIT" value={money(paise(group.gross))} note="revenue − cost of goods" />
        {/* The tone follows the sign. It used to be var(--ok) unconditionally,
            which printed a loss in the colour that means profit. */}
        <Stat
          label="NET PROFIT"
          value={money(paise(group.net))}
          note={`${group.margin.toFixed(1)}% margin`}
          tone={group.net < 0n ? 'var(--danger)' : 'var(--ok)'}
        />
        <Stat label="STOCK VALUE" value={money(paise(stockValue))} note={`${app.locations.length} location${app.locations.length === 1 ? '' : 's'}, at cost`} />
      </div>

      <Panel
        title="Revenue by month"
        note="Excluding GST · last 12 months"
      >
        <ColumnChart data={monthly} hint={narrow ? 'Tap a month' : 'Hover a month'} />
      </Panel>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Panel
          title="Where the revenue comes from"
          note="By store"
        >
          {/*
            A donut on a phone is a 2-slice pie under a caption — which is a
            sentence, so it is written as one. Same figures, read rather than
            measured by eye.
          */}
          {narrow ? (
            <RankedBars
              rows={topSlices(rows.map((r) => ({ name: r.store.name, amount: r.revenue })))}
              total={group.revenue}
              empty="No sales yet."
            />
          ) : (
            <Donut
              parts={topSlices(rows.map((r) => ({ name: r.store.name, amount: r.revenue })))}
              total={group.revenue}
              centreLabel="GROUP REVENUE"
            />
          )}
        </Panel>

        <Panel
          title="Net profit by store"
          note="After that store's own expenses"
        >
          <ProfitBars rows={rows} />
        </Panel>
      </div>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Panel
          title="Sales by category"
          note="Excluding GST, with margin"
        >
          <RankedBars
            rows={categories.map((c) => ({
              name: c.name,
              amount: c.revenue,
              note: `${c.margin.toFixed(1)}% margin · ${c.units} sold`,
            }))}
            total={group.revenue}
            empty="No sales yet. Categories appear here as soon as the first bill is taken."
          />
          <span style={{ fontSize: 10.5, color: 'var(--faint)', lineHeight: 1.5 }}>
            Uses each item's category <em>today</em> — a bill line does not record one.
          </span>
        </Panel>

        <Panel
          title="Where the money goes"
          note="By head, group-wide"
        >
          {expenseByCategory.length === 0 ? (
            <span style={{ fontSize: 12.5, color: 'var(--faint)', lineHeight: 1.55 }}>
              No expenses recorded yet.
            </span>
          ) : (
            narrow ? (
              <RankedBars
                rows={topSlices(expenseByCategory)}
                total={expenseByCategory.reduce((n, e) => n + e.amount, 0n)}
                empty="No expenses recorded yet."
                tone="var(--danger)"
              />
            ) : (
              <Donut
                parts={topSlices(expenseByCategory)}
                total={expenseByCategory.reduce((n, e) => n + e.amount, 0n)}
                centreLabel="EXPENSES"
              />
            )
          )}
        </Panel>

        <Panel
          title="How customers paid"
          note="By tender"
        >
          {payments.length === 0 ? (
            <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>No payments taken yet.</span>
          ) : (
            narrow ? (
              <RankedBars
                rows={topSlices(payments)}
                total={payments.reduce((n, t) => n + t.amount, 0n)}
                empty="No payments taken yet."
              />
            ) : (
              <Donut
                parts={topSlices(payments)}
                total={payments.reduce((n, t) => n + t.amount, 0n)}
                centreLabel="TAKEN"
              />
            )
          )}
        </Panel>
      </div>

      <div style={{
        background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 'var(--r-card)', overflow: 'hidden',
      }}>
        <div style={{ padding: '12px 18px', borderBottom: '1px solid var(--rule)' }}>
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>Store by store</span>
        </div>

        <div style={{
          display: narrow ? 'none' : 'grid',
          gridTemplateColumns: '1fr 70px 120px 110px 115px 110px 120px 80px',
          padding: '9px 18px', borderBottom: '1px solid var(--border)', background: 'var(--surface-alt)',
        }}>
          {['STORE', 'BILLS', 'REVENUE', 'COST', 'GROSS', 'EXPENSES', 'NET PROFIT', 'MARGIN'].map((h, i) => (
            <span key={h} style={{
              fontSize: 10.5, color: 'var(--faint)', fontWeight: 600,
              letterSpacing: '0.04em', textAlign: i === 0 ? 'left' : 'right',
            }}>{h}</span>
          ))}
        </div>

        {rows.map((r) => (
          <div key={r.store.id} style={{
            display: 'grid',
            // Eight columns need 825px — more than twice a phone. Each store
            // becomes a block with its figures labelled underneath.
            gridTemplateColumns: narrow ? '1fr' : '1fr 70px 120px 110px 115px 110px 120px 80px',
            alignItems: narrow ? 'stretch' : 'center', rowGap: narrow ? 8 : 0,
            padding: narrow ? '12px 13px' : '12px 18px', borderBottom: '1px solid var(--rule)',
            background: r.store.id === app.state.currentStoreId ? 'var(--brand-soft)' : 'transparent',
          }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 13.5, fontWeight: 500 }}>{r.store.name}</span>
                {r.sharing > 1 && (
                  <span style={{
                    fontSize: 9, fontWeight: 600, letterSpacing: '0.04em', color: 'var(--tier)',
                    background: 'var(--tier-bg)', border: '1px solid var(--tier-border)',
                    padding: '1px 6px', borderRadius: 5,
                  }}>SHARED STOCK</span>
                )}
              </div>
              <span className="num" style={{ fontSize: 10.5, color: 'var(--faint)' }}>
                {r.store.prefix}{r.store.deviceCode}/… · {r.store.gstin.trim() === '' ? 'no GSTIN' : r.store.gstin}
              </span>
            </div>
            {/*
              Four, not seven. Cost, gross and expenses are the working — what
              a shopkeeper checks on a phone is how many bills, what came in,
              what was left and at what margin. The rest is a laptop question,
              and the P&L screen answers it properly.
            */}
            {narrow ? (
              <div style={{ display: 'flex', gap: 8 }}>
                <Figure label="BILLS" value={String(r.bills)} />
                <Figure label="REVENUE" value={money(paise(r.revenue))} />
                <Figure label="NET" value={money(paise(r.net))} />
                <Figure
                  label="MARGIN"
                  value={`${r.margin.toFixed(1)}%`}
                  tone={r.net < 0n ? 'var(--danger)' : 'var(--ok)'}
                />
              </div>
            ) : (
              <>
            <span className="num" style={{ fontSize: 13, textAlign: 'right' }}>{r.bills}</span>
            <span className="num" style={{ fontSize: 13, textAlign: 'right', fontWeight: 500 }}>{money(paise(r.revenue))}</span>
            <span className="num" style={{ fontSize: 12.5, textAlign: 'right', color: 'var(--muted)' }}>{money(paise(r.cogs))}</span>
            <span className="num" style={{ fontSize: 12.5, textAlign: 'right', fontWeight: 500 }}>{money(paise(r.gross))}</span>
            <span className="num" style={{ fontSize: 12.5, textAlign: 'right', color: 'var(--muted)' }}>
              {r.expenses === 0n ? '—' : `−${money(paise(r.expenses))}`}
            </span>
            <span className="num" style={{ fontSize: 13, textAlign: 'right', fontWeight: 600 }}>{money(paise(r.net))}</span>
            <span className="num" style={{
              fontSize: 12.5, textAlign: 'right', fontWeight: 600,
              color: r.net < 0n ? 'var(--danger)' : 'var(--ok)',
            }}>{r.margin.toFixed(1)}%</span>
              </>
            )}
          </div>
        ))}

        <div style={{
          display: 'grid',
          gridTemplateColumns: narrow ? '1fr' : '1fr 70px 120px 110px 115px 110px 120px 80px',
          alignItems: narrow ? 'stretch' : 'center', rowGap: narrow ? 8 : 0,
          padding: narrow ? '13px' : '13px 18px', background: 'var(--surface-alt)',
          borderTop: '2px solid var(--border)',
        }}>
          <span style={{ fontSize: 13.5, fontWeight: 700 }}>Group</span>
          {narrow && (
            <div style={{ display: 'flex', gap: 8 }}>
              <Figure label="BILLS" value={String(group.bills)} />
              <Figure label="REVENUE" value={money(paise(group.revenue))} />
              <Figure label="NET" value={money(paise(group.net))} />
              <Figure
                label="MARGIN"
                value={`${group.margin.toFixed(1)}%`}
                tone={group.net < 0n ? 'var(--danger)' : 'var(--ok)'}
              />
            </div>
          )}
          {/*
            The eight columns are a laptop's. On a phone the figures above are
            the whole row — these were printing under them as seven bare numbers
            with nothing to say which was which.
          */}
          {!narrow && (<>
          <span className="num" style={{ fontSize: 13, textAlign: 'right', fontWeight: 600 }}>{group.bills}</span>
          <span className="num" style={{ fontSize: 13, textAlign: 'right', fontWeight: 700 }}>{money(paise(group.revenue))}</span>
          <span className="num" style={{ fontSize: 12.5, textAlign: 'right', fontWeight: 600, color: 'var(--muted)' }}>{money(paise(group.cogs))}</span>
          <span className="num" style={{ fontSize: 12.5, textAlign: 'right', fontWeight: 600 }}>{money(paise(group.gross))}</span>
          <span className="num" style={{ fontSize: 12.5, textAlign: 'right', fontWeight: 600, color: 'var(--muted)' }}>
            {group.expenses === 0n ? '—' : `−${money(paise(group.expenses))}`}
          </span>
          <span className="num" style={{ fontSize: 13, textAlign: 'right', fontWeight: 700 }}>{money(paise(group.net))}</span>
          <span className="num" style={{
            fontSize: 12.5, textAlign: 'right', fontWeight: 700,
            color: group.net < 0n ? 'var(--danger)' : 'var(--ok)',
          }}>
            {group.margin.toFixed(1)}%
          </span>
          </>)}
        </div>
      </div>

      {/* Two cards of figures: side by side on a laptop, one under the other on a phone. */}
      <div style={{ display: 'flex', gap: 16, flexDirection: narrow ? 'column' : 'row' }}>
        <div style={{
          flexGrow: 1, background: 'var(--surface)', border: '1px solid var(--border)',
          borderRadius: 'var(--r-card)', padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 10,
        }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>GST collected, by registration</span>
          {byGstin.length === 0 ? (
            <span style={{ fontSize: 12.5, color: 'var(--faint)', lineHeight: 1.5 }}>
              No store has a GSTIN yet.
            </span>
          ) : byGstin.map(([gstin, v]) => (
            <div key={gstin} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="num" style={{ fontSize: 12, flexGrow: 1 }}>{gstin}</span>
              <span style={{ fontSize: 11, color: 'var(--faint)' }}>{v.stores.join(', ')}</span>
              <span className="num" style={{ fontSize: 13, fontWeight: 600 }}>{money(paise(v.tax))}</span>
            </div>
          ))}
          {unregistered.length > 0 && (
            <span style={{ fontSize: 10.5, color: 'var(--faint)', lineHeight: 1.5 }}>
              {unregistered.map((r) => r.store.name).join(', ')} excluded — no GSTIN.
              Unregistered is not zero-rated.
            </span>
          )}
          <span style={{ fontSize: 10.5, color: 'var(--faint)', lineHeight: 1.5 }}>
            Grouped by registration — branches in one state usually file on one GSTIN.
          </span>
        </div>

        <div style={{
          width: narrow ? '100%' : 380, flexShrink: 0,
          background: 'var(--surface)', border: '1px solid var(--border)',
          borderRadius: 'var(--r-card)', padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 9,
        }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Group figures</span>
          <Row label="Bills" value={String(group.bills)} />
          <Row label="Average bill" value={money(paise(group.averageBill))} />
          <Row label="Expenses" value={`−${money(paise(group.expenses))}`} />
          <Row label="Net profit" value={money(paise(group.net))} strong />
          {group.unattributed !== 0n && (
            <span style={{
              fontSize: 11, color: '#8a5d09', background: 'var(--warn-bg)',
              border: '1px solid var(--warn-border)', borderRadius: 'var(--r-ctl)',
              padding: '8px 10px', lineHeight: 1.5,
            }}>
              {money(paise(group.unattributed))} of expenses sits against a closed store,
              so it is in neither figure above.
            </span>
          )}
          <span style={{ fontSize: 10.5, color: 'var(--faint)', lineHeight: 1.5, paddingTop: 2 }}>
            Recomputed from group totals, never averaged across stores.
          </span>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, strong }: { readonly label: string; readonly value: string; readonly strong?: boolean }) {
  return (
    <div style={{
      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
      paddingTop: strong ? 8 : 0, borderTop: strong ? '1px solid var(--rule)' : 'none',
    }}>
      <span style={{ fontSize: strong ? 13 : 12.5, fontWeight: strong ? 600 : 400, color: strong ? 'var(--text)' : 'var(--muted)' }}>{label}</span>
      <span className="num" style={{ fontSize: strong ? 14 : 12.5, fontWeight: strong ? 700 : 500 }}>{value}</span>
    </div>
  );
}

function Stat({ label, value, note, tone }: {
  readonly label: string; readonly value: string; readonly note: string; readonly tone?: string;
}) {
  return (
    <div style={{
      flexGrow: 1, background: 'var(--surface)', border: '1px solid var(--border)',
      borderRadius: 'var(--r-card)', padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 6,
    }}>
      <span style={{ fontSize: 11, color: 'var(--faint)', letterSpacing: '0.05em', fontWeight: 500 }}>{label}</span>
      <span className="num" style={{ fontSize: 26, fontWeight: 600, letterSpacing: '-0.025em', lineHeight: 1.1, color: tone ?? 'var(--text)' }}>{value}</span>
      <span style={{ fontSize: 11, color: 'var(--faint)' }}>{note}</span>
    </div>
  );
}
