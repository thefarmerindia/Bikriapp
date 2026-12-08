import { useMemo, useRef, useState } from 'react';
import { billingDayOf, paise, toCsv, todayBillingDay } from '@myshop/domain';
import type { App } from '../state/useApp';
import { activeInvoices, cancellationOf, isWithdrawal, type Cancellation, type Party, type SavedInvoice } from '../state/store';
import { money } from '../lib/format';
import { downloadText, printInvoice, renderInvoiceHTML } from '../lib/bill';
import { signatureFor } from '../lib/signature';
import { useDataUri } from '../lib/useDataUri';
import { PRESETS, billRows, lineRows, monthStart } from '../lib/salesExport';
import { IconCheck, IconDownload, IconInfo, IconUpload } from '../components/Icons';
import { ImportSales } from '../components/ImportSales';
import { useNarrow } from '../lib/viewport';

/**
 * Sales — every transaction, one row each. The column people care about first is
 * P&L, and that fixes the money definition: revenue is the taxable value (GST is
 * collected for the government, not earned) and cost is what the goods cost the
 * shop. Both are slice-of-invoice amounts, never re-estimated.
 */
export function Sales({ app, onEdit }: {
  readonly app: App;
  /** Open this bill in the billing screen to correct it. See commitEdit. */
  readonly onEdit?: (invoice: SavedInvoice) => void;
}) {
  const narrow = useNarrow();
  // The list shows every bill ever issued, cancelled ones included. Every
  // TOTAL reads `live` instead — a cancelled bill and its replacement are both
  // here, and adding up both would count the sale twice.
  //
  // This store's bills only. Each store is its own shop; the Dashboard is where
  // stores are added up. This listed every store's bills in every store.
  const storeId = app.state.currentStoreId;
  const invoices = useMemo(() => app.state.invoices.filter((i) => i.storeId === storeId), [app.state.invoices, storeId]);
  const live = useMemo(() => activeInvoices(app.state).filter((i) => i.storeId === storeId), [app.state, storeId]);
  const cancelledIds = useMemo(
    () => new Set((app.state.cancellations ?? []).map((c) => c.invoiceId)),
    [app.state.cancellations],
  );
  /*
    A bill taken out of the books leaves this list too — that is what the
    owner meant by removing it. A cancelled-and-replaced bill stays, because
    the number it was replaced by is the trail and hiding it would break it.
  */
  const withdrawnIds = useMemo(
    () => new Set((app.state.cancellations ?? []).filter(isWithdrawal).map((c) => c.invoiceId)),
    [app.state.cancellations],
  );
  const [showRemoved, setShowRemoved] = useState(false);
  /** The refusal from the last attempt, said where the press happened. */
  const [removeError, setRemoveError] = useState<string | null>(null);
  const canEdit = app.can('invoice.edit') && onEdit !== undefined;
  /*
    Taking a bill off the books is at least as serious as correcting one, so
    it asks for the same permission. A cashier can raise a sale; only somebody
    trusted to edit the books can make one stop counting.
  */
  const canRemove = app.can('invoice.edit');
  /** The bill being taken off the books, while the question is being asked. */
  const [removing, setRemoving] = useState<SavedInvoice | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [viewing, setViewing] = useState<SavedInvoice | null>(null);
  /**
   * The range, as two days the owner picked. Days are Asia/Kolkata days, the
   * same definition the plan's daily limit uses — so "3 October" means one
   * thing everywhere in the app, and a bill taken at 1am after Diwali lands on
   * the night it was actually taken rather than the UTC day before.
   */
  const [from, setFrom] = useState(() => monthStart());
  const [to, setTo] = useState(() => todayBillingDay());
  const [grain, setGrain] = useState<'bills' | 'lines'>('bills');
  /** Meesho / Amazon / Flipkart orders, read from their PDF. */
  const [importing, setImporting] = useState(false);
  /** The dates, the row mode and the download, behind one button on a phone. */
  const [exporting, setExporting] = useState(false);

  const partyName = useMemo(() => {
    const byId = new Map(app.state.parties.map((p) => [p.id, p]));
    return (id: string | null): Party | null => (id === null ? null : byId.get(id) ?? null);
  }, [app.state.parties]);

  /**
   * The bills this screen shows: every one this store issued, less any taken
   * off the books — which is what removing one is for. Asking to see them
   * puts them back on the list, struck through.
   */
  const visible = useMemo(
    () => (showRemoved ? invoices : invoices.filter((i) => !withdrawnIds.has(i.id))),
    [invoices, withdrawnIds, showRemoved],
  );

  const chosen = useMemo(() => {
    // Both ends inclusive: an owner who picks 1st to 31st means the 31st.
    const lo = from <= to ? from : to;
    const hi = from <= to ? to : from;
    return visible
      .filter((inv) => {
        const day = billingDayOf(inv.eventTime);
        return day >= lo && day <= hi;
      })
      .slice()
      .sort((a, b) => a.eventTime.localeCompare(b.eventTime));
  }, [visible, from, to]);

  const chosenPnl = useMemo(() => {
    let selling = 0n;
    let cost = 0n;
    let count = 0;
    for (const inv of chosen) {
      if (cancelledIds.has(inv.id)) continue;
      count += 1;
      selling += BigInt(inv.taxablePaise);
      cost += inv.lines.reduce((n, l) => n + BigInt(l.costPaise), 0n);
    }
    return { selling, cost, pnl: selling - cost, count };
  }, [chosen, cancelledIds]);

  const download = () => {
    const cancellations = app.state.cancellations ?? [];
    const rows = grain === 'bills' ? billRows(chosen, partyName, cancellations) : lineRows(chosen, partyName, cancellations);
    const lo = from <= to ? from : to;
    const hi = from <= to ? to : from;
    downloadText(
      `bikriapp-sales-${grain}-${lo}-to-${hi}.csv`,
      toCsv(rows),
      'text/csv;charset=utf-8',
    );
  };

  const totalSelling = live.reduce((n, inv) => n + BigInt(inv.taxablePaise), 0n);
  const totalCost = live.reduce(
    (n, inv) => n + inv.lines.reduce((m, l) => m + BigInt(l.costPaise), 0n),
    0n,
  );

  return (
    <>
      <div style={{
        flexGrow: 1, display: 'flex', flexDirection: 'column', minHeight: 0,
        padding: 'var(--pad-screen)', gap: 12, overflowY: 'auto',
      }}>
        <div style={{ display: 'flex', gap: narrow ? 8 : 12, alignItems: 'stretch', flexWrap: 'wrap' }}>
          <Stat label="TRANSACTIONS" value={String(live.length)} note="all time" />
          <Stat label="SELLING PRICE" value={money(paise(totalSelling))} note="net of GST and discounts" />
          <Stat label="COST PRICE" value={money(paise(totalCost))} note="what the goods cost you" />
          <Stat label="P&L" value={money(paise(totalSelling - totalCost))} note="across all sales" tone="var(--ok)" />
        </div>

        {/*
          On a phone this card is five rows of chrome above the list it
          describes — presets, two dates, a row-mode toggle, an import and a
          download. Two of them are worth the room: getting sales IN, and a
          door to everything else. The rest opens as a sheet.
        */}
        {narrow && (
          <div style={{ display: 'flex', gap: 8 }}>
            {app.can('invoice.create') && (
              <button
                onClick={() => setImporting(true)}
                style={{
                  flexGrow: 1, height: 'var(--h-md)', borderRadius: 'var(--r-ctl)',
                  fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center',
                  justifyContent: 'center', gap: 7, border: '1px solid var(--ok-border)',
                  background: 'var(--ok-bg)', color: 'var(--ok)',
                }}
              >
                <IconUpload />
                Import sales
              </button>
            )}
            <button
              onClick={() => setExporting(true)}
              aria-label="Dates and export"
              style={{
                flexGrow: 1, height: 'var(--h-md)', borderRadius: 'var(--r-ctl)',
                fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center',
                justifyContent: 'center', gap: 7,
                border: '1px solid var(--border)', background: 'var(--surface)',
              }}
            >
              <IconDownload />
              Dates & export
            </button>
          </div>
        )}

        <div
          style={narrow ? {
            display: exporting ? 'flex' : 'none',
            position: 'fixed', inset: 0, zIndex: 50, flexDirection: 'column',
            justifyContent: 'flex-end', background: 'rgb(15 39 64 / 0.34)',
          } : {
            background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-card)',
            padding: '13px 16px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
          }}
          onClick={narrow ? () => setExporting(false) : undefined}
        >
        <div
          onClick={narrow ? (e) => e.stopPropagation() : undefined}
          className={narrow ? 'safe-bottom' : undefined}
          style={narrow ? {
            display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'stretch',
            background: 'var(--bg)', borderRadius: 'var(--r-sheet) var(--r-sheet) 0 0',
            padding: 16, maxHeight: '88vh', overflowY: 'auto',
          } : { display: 'contents' }}
        >
          <span style={{ fontSize: 12.5, color: 'var(--muted)', fontWeight: 600 }}>
            {narrow ? 'Dates and export' : 'Export'}
          </span>

          {/*
            Presets first, because the honest answer to "which dates do you
            want" is almost always "last month" and nobody should have to pick
            two dates to say it.
          */}
          <div style={{
            display: 'flex', gap: 2, background: 'var(--fill)', padding: 2, borderRadius: 9,
            ...(narrow ? { flexWrap: 'wrap' as const } : {}),
          }}>
            {PRESETS.map((preset) => {
              const range = preset.range();
              const on = range.from === from && range.to === to;
              return (
                <button
                  key={preset.label}
                  onClick={() => { setFrom(range.from); setTo(range.to); }}
                  style={{
                    height: narrow ? 34 : 26, padding: '0 12px', borderRadius: 7,
                    fontSize: 12, fontWeight: 600, flexGrow: narrow ? 1 : 0,
                    background: on ? 'var(--surface)' : 'transparent',
                    color: on ? 'var(--text)' : 'var(--faint)',
                    boxShadow: on ? 'var(--e-1)' : 'none',
                  }}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <input
            type="date" value={from} max={to} aria-label="From date"
            onChange={(e) => setFrom(e.target.value)} style={dateInput}
          />
          <span style={{ fontSize: 12, color: 'var(--faint)' }}>to</span>
          <input
            type="date" value={to} min={from} aria-label="To date"
            onChange={(e) => setTo(e.target.value)} style={dateInput}
          />

          <div style={{
            display: 'flex', gap: 2, background: 'var(--fill)', padding: 2, borderRadius: 9,
          }}>
            {([['bills', 'One row per bill'], ['lines', 'One row per item']] as const).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setGrain(id)}
                title={id === 'lines' ? 'Every item on every bill — what GST filing needs' : 'One line per transaction'}
                style={{
                  height: narrow ? 34 : 26, padding: '0 12px', borderRadius: 7,
                  fontSize: 12, fontWeight: 600, flexGrow: narrow ? 1 : 0,
                  background: grain === id ? 'var(--surface)' : 'transparent',
                  color: grain === id ? 'var(--text)' : 'var(--faint)',
                  boxShadow: grain === id ? 'var(--e-1)' : 'none',
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {/*
            The way back to a bill that was taken off the books. Only there
            when there is something to see: a shop that has never removed one
            should not be offered a filter for nothing.
          */}
          {withdrawnIds.size > 0 && (
            <button
              onClick={() => setShowRemoved(!showRemoved)}
              aria-pressed={showRemoved}
              style={{
                height: narrow ? 34 : 26, padding: '0 12px', borderRadius: 7,
                fontSize: 12, fontWeight: 600,
                border: `1px solid ${showRemoved ? 'var(--warn-border)' : 'var(--border)'}`,
                background: showRemoved ? 'var(--warn-bg)' : 'var(--surface)',
                color: showRemoved ? '#8a5d09' : 'var(--muted)',
              }}
            >
              {showRemoved ? 'Hide removed' : `Show removed (${withdrawnIds.size})`}
            </button>
          )}

          {app.can('invoice.create') && !narrow && (
            <button
              onClick={() => setImporting(true)}
              title="Read a day's orders out of a Meesho, Amazon or Flipkart PDF"
              style={{
                height: 32, padding: '0 14px', borderRadius: 'var(--r-ctl)', fontSize: 12.5, fontWeight: 600,
                display: 'flex', alignItems: 'center', gap: 7, border: '1px solid var(--ok-border)',
                background: 'var(--ok-bg)', color: 'var(--ok)',
              }}
            >
              <IconUpload />
              Import from e-commerce
            </button>
          )}

          <button
            onClick={download}
            disabled={chosen.length === 0}
            style={{
              height: narrow ? 'var(--h-lg)' : 32, padding: '0 14px', borderRadius: 'var(--r-ctl)',
              fontSize: narrow ? 13.5 : 12.5, fontWeight: 600,
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7,
              background: chosen.length === 0 ? 'var(--fill)' : 'var(--brand)',
              color: chosen.length === 0 ? 'var(--faint)' : '#fff',
              cursor: chosen.length === 0 ? 'not-allowed' : 'pointer',
            }}
          >
            <IconDownload />
            Download CSV
          </button>

          <span style={{ fontSize: 12, color: 'var(--faint)', flexBasis: '100%' }}>
            {chosen.length === 0
              ? 'No sales in these dates.'
              : `${chosenPnl.count} bill${chosenPnl.count === 1 ? '' : 's'}${chosen.length > chosenPnl.count ? ` (+${chosen.length - chosenPnl.count} cancelled)` : ''}` +
                `${grain === 'lines' ? ` · ${chosen.reduce((n, i) => n + i.lines.length, 0)} item rows` : ''}` +
                ` · selling ${money(paise(chosenPnl.selling))} · P&L ${money(paise(chosenPnl.pnl))}`}
          </span>

          {narrow && (
            <button
              onClick={() => setExporting(false)}
              style={{
                height: 'var(--h-md)', borderRadius: 'var(--r-ctl)', fontSize: 12.5, fontWeight: 600,
                border: '1px solid var(--border)', background: 'var(--surface)',
              }}
            >
              Close
            </button>
          )}
        </div>
        </div>

        {/*
          On a phone the table becomes a list of bills.
          
          A table you swipe is a table you misread: six columns at 680px meant
          the cost and the profit were always off screen, and the figures a
          shopkeeper checks on a phone — what it came to, what it made — were
          the two that were hidden. Each bill is now a block, and tapping it
          opens the whole invoice rather than an inline row that is itself
          another table.
        */}
        {narrow ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            {visible.map((inv) => {
              const selling = BigInt(inv.taxablePaise);
              const cost = inv.lines.reduce((n, l) => n + BigInt(l.costPaise), 0n);
              const pnl = selling - cost;
              const cancellation = cancellationOf(app.state, inv.id);
              return (
                <button
                  key={inv.id}
                  onClick={() => setViewing(inv)}
                  className="stack-block"
                  style={{
                    display: 'grid', gridTemplateColumns: '1fr auto', gap: 4, rowGap: 6,
                    padding: '11px 13px', textAlign: 'left',
                    opacity: cancellation !== undefined ? 0.62 : 1,
                  }}
                >
                  <span className="num" style={{ fontSize: 11.5, color: 'var(--faint)' }}>
                    {new Date(inv.eventTime).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                    {' · '}
                    {new Date(inv.eventTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                  <span className="num" style={{
                    fontSize: 11.5, fontWeight: 600, textAlign: 'right',
                    textDecoration: cancellation !== undefined ? 'line-through' : 'none',
                  }}>
                    {inv.invoiceNo}
                  </span>
                  <span className="num" style={{ fontSize: 15, fontWeight: 600 }}>
                    {money(paise(BigInt(inv.totalPaise)))}
                  </span>
                  <span className="num" style={{
                    fontSize: 12.5, fontWeight: 600, textAlign: 'right',
                    color: pnl >= 0n ? 'var(--ok)' : 'var(--danger)',
                  }}>
                    P&L {money(paise(pnl))}
                  </span>
                  {cancellation !== undefined && (
                    <span style={{ gridColumn: '1 / -1', fontSize: 10.5, fontWeight: 600, color: 'var(--danger)' }}>
                      {isWithdrawal(cancellation)
                        ? 'Removed from the books — kept on record'
                        : `Cancelled → replaced by ${cancellation.replacedByNo}`}
                    </span>
                  )}
                  {inv.replaces !== undefined && (
                    <span style={{ gridColumn: '1 / -1', fontSize: 10.5, fontWeight: 600, color: 'var(--brand)' }}>
                      Replaces {inv.replaces.invoiceNo}
                    </span>
                  )}
                  {partyName(inv.partyId) !== null && (
                    <span style={{ gridColumn: '1 / -1', fontSize: 11.5, color: 'var(--muted)' }}>
                      {partyName(inv.partyId)!.name}
                    </span>
                  )}
                </button>
              );
            })}
            {visible.length === 0 && (
              <span style={{ fontSize: 12.5, color: 'var(--faint)', padding: '16px 2px' }}>
                No bills in these dates.
              </span>
            )}
          </div>
        ) : (
        <div style={{ overflow: 'auto', flexGrow: 0 }}>
          {/*
            Still a <table>, because this is tabular data and a screen reader
            should be told so. Overriding `display` on table elements drops their
            implicit roles in every engine, so `.sale-table` puts them back
            explicitly — see the roles on the rows and cells below.
          */}
          <table
            role="table"
            className="sale-table"
            style={{ width: '100%', minWidth: 900 }}
          >
            <thead>
              <tr role="row" style={{ textAlign: 'left' }}>
                <Th>Date</Th>
                <Th>Order ID</Th>
                {/* num, so a heading is right-aligned over the right-aligned
                    figures beneath it rather than drifting to the far left. */}
                <Th num>Selling price</Th>
                <Th num>Cost price</Th>
                <Th num>P&L</Th>
                <Th num>Actions</Th>
              </tr>
            </thead>
            <tbody>
              {visible.map((inv) => {
                const open = expanded === inv.id;
                const selling = BigInt(inv.taxablePaise);
                const cost = inv.lines.reduce((n, l) => n + BigInt(l.costPaise), 0n);
                const pnl = selling - cost;
                const party = partyName(inv.partyId);
                return (
                  <FragmentRow
                    key={inv.id}
                    invoice={inv}
                    open={open}
                    selling={selling}
                    cost={cost}
                    pnl={pnl}
                    party={party}
                    cancellation={cancellationOf(app.state, inv.id)}
                    canEdit={canEdit}
                    onEdit={() => onEdit?.(inv)}
                    onRemove={canRemove ? () => { setRemoveError(null); setRemoving(inv); } : undefined}
                    onToggle={() => setExpanded(open ? null : inv.id)}
                    onView={() => setViewing(inv)}
                    onDownload={() => {
                      // The signature is fetched before the window opens: a
                      // print that started without it would be a bill missing
                      // the one thing this change adds.
                      void signatureFor(app.state, inv.staffId).then((signature) => {
                        printInvoice(
                          renderInvoiceHTML(
                            inv, app.state.settings, party ?? null, app.staff?.name ?? '',
                            cancellationOf(app.state, inv.id), { signature },
                          ),
                          inv.invoiceNo,
                        );
                      });
                    }}
                  />
                );
              })}
              {invoices.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ padding: 28, textAlign: 'center', color: 'var(--faint)', fontSize: 12.5 }}>
                    No sales yet — the bills you take on the billing screen appear here.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        )}

        <div style={{
          display: narrow ? 'none' : 'flex', alignItems: 'center', gap: 9, color: 'var(--faint)',
        }}>
          <IconInfo />
          <span style={{ fontSize: 11.5 }}>
            Selling price and P&L exclude GST, matching the P&L screen. Cost price is shown only to
            roles that hold <code>cost.view</code> + <code>report.sales.view</code>.
          </span>
        </div>
      </div>

      {importing && <ImportSales app={app} onClose={() => setImporting(false)} />}

      {removing !== null && (
        <RemoveBill
          invoice={removing}
          error={removeError}
          onClose={() => { setRemoving(null); setRemoveError(null); }}
          onConfirm={(reason) => {
            const refused = app.withdrawBill(removing.id, reason);
            if (refused !== null) return setRemoveError(refused);
            setRemoving(null);
            setRemoveError(null);
          }}
        />
      )}

      {viewing !== null && (
        <InvoiceModal
          app={app}
          invoice={viewing}
          onClose={() => setViewing(null)}
          onEdit={canEdit ? () => { setViewing(null); onEdit?.(viewing); } : undefined}
          onRemove={canRemove ? () => { setViewing(null); setRemoveError(null); setRemoving(viewing); } : undefined}
        />
      )}
    </>
  );
}

function FragmentRow({
  invoice, open, selling, cost, pnl, party, onToggle, onView, onDownload,
  cancellation, canEdit, onEdit, onRemove,
}: {
  readonly invoice: SavedInvoice;
  readonly cancellation: Cancellation | undefined;
  readonly canEdit: boolean;
  readonly onEdit: () => void;
  /** Absent where the viewer may not take a bill off the books. */
  readonly onRemove?: (() => void) | undefined;
  readonly open: boolean;
  readonly selling: bigint;
  readonly cost: bigint;
  readonly pnl: bigint;
  readonly party: Party | null;
  readonly onToggle: () => void;
  readonly onView: () => void;
  readonly onDownload: () => void;
}) {
  return (
    <>
      <tr
        role="row"
        onClick={onToggle}
        className="stack-block"
        data-selected={open ? 'true' : undefined}
        data-sale-row=""
        data-cancelled={cancellation !== undefined ? 'true' : undefined}
        style={{ cursor: 'pointer', opacity: cancellation !== undefined ? 0.62 : 1 }}
      >
        <Td>
          <span className="m" style={{ marginRight: 8, color: 'var(--faint)', fontSize: 11 }}>
            {open ? '▼' : '▶'}
          </span>
          {new Date(invoice.eventTime).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
          <span style={{ color: 'var(--faint)', fontSize: 10.5 }}>{'  '}{new Date(invoice.eventTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
        </Td>
        <Td>
          <span style={{ textDecoration: cancellation !== undefined ? 'line-through' : 'none' }}>{invoice.invoiceNo}</span>
          <span style={{ color: 'var(--faint)', fontSize: 10.5 }}>{'  '}{modeLabel(invoice.mode)}</span>
          {cancellation !== undefined && (
            <span style={{ display: 'block', fontSize: 10.5, fontWeight: 600, color: 'var(--danger)' }}>
              {isWithdrawal(cancellation)
                ? 'Removed from the books — kept on record'
                : `Cancelled → replaced by ${cancellation.replacedByNo}`}
            </span>
          )}
          {invoice.replaces !== undefined && (
            <span style={{ display: 'block', fontSize: 10.5, fontWeight: 600, color: 'var(--brand)' }}>
              Replaces {invoice.replaces.invoiceNo}
            </span>
          )}
        </Td>
        <Td num>{money(paise(selling))}</Td>
        <Td num>{money(paise(cost))}</Td>
        <Td num tone={pnl >= 0n ? 'var(--ok)' : 'var(--danger)'}>{money(paise(pnl))}</Td>
        <Td>
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <ActionButton onClick={onView}>View</ActionButton>
            <ActionButton onClick={onDownload}>Print / PDF</ActionButton>
            {canEdit && cancellation === undefined && <ActionButton onClick={onEdit}>Edit</ActionButton>}
            {onRemove !== undefined && cancellation === undefined && (
              <ActionButton danger onClick={onRemove}>Remove</ActionButton>
            )}
          </div>
        </Td>
      </tr>
      {open && (
        <tr role="row" data-sale-detail="">
          <td role="cell" colSpan={6} style={{ padding: '2px 4px 6px 30px' }}>
            <div style={{
              border: '1px solid var(--border)', borderRadius: 'var(--r-card)',
              padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 8,
            }}>
              <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', color: 'var(--muted)', fontSize: 12 }}>
                <span><b style={{ color: 'var(--text)' }}>{party ? party.name : 'Walk-in customer'}</b>{party?.phone ? ` · ${party.phone}` : ''}</span>
                <span>Total charged: <b style={{ color: 'var(--text)' }}>{money(paise(BigInt(invoice.totalPaise)))}</b></span>
                <span>Tenders: {invoice.tenders.map((t) => `${t.method} ${money(paise(BigInt(t.amountPaise)))}`).join(' + ') || '—'}</span>
                <span>Tax basis: {modeLabel(invoice.mode)}</span>
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left' }}>
                    <Th small>Item</Th>
                    <Th small num>Qty</Th>
                    <Th small num>Unit price</Th>
                    <Th small num>Taxable</Th>
                    <Th small num>GST</Th>
                    <Th small num>Amount</Th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.lines.map((l) => (
                    <tr key={`${invoice.id}-${l.itemId}`} style={{ borderBottom: '1px solid var(--rule)' }}>
                      <Td small>{l.name}<span style={{ color: 'var(--faint)', fontSize: 10.5 }}>{'  '}{l.sku}</span></Td>
                      <Td small num>{l.qty}</Td>
                      <Td small num>{money(paise(BigInt(l.unitPricePaise)))}</Td>
                      <Td small num>{money(paise(BigInt(l.taxablePaise)))}</Td>
                      <Td small num>{money(paise(BigInt(l.taxPaise)))}</Td>
                      <Td small num>{money(paise(BigInt(l.grossPaise)))}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ color: 'var(--faint)', fontSize: 11 }}>
                Cost for this order: <b style={{ color: 'var(--muted)' }}>{money(paise(cost))}</b> · that line's share of a bill discount is folded into its Taxable figure.
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function InvoiceModal({
  app, invoice, onClose, onEdit, onRemove,
}: {
  readonly app: App;
  readonly invoice: SavedInvoice;
  readonly onClose: () => void;
  readonly onEdit?: (() => void) | undefined;
  readonly onRemove?: (() => void) | undefined;
}) {
  const cancellation = cancellationOf(app.state, invoice.id);
  const party = app.state.parties.find((p) => p.id === invoice.partyId) ?? null;
  // Arrives a moment after the preview does, and the preview redraws with it.
  const signature = useDataUri(app.state.settings.signatures?.[invoice.staffId]);
  const html = renderInvoiceHTML(
    invoice, app.state.settings, party, app.staff?.name ?? '', cancellation, { signature },
  );
  const print = () => printInvoice(html, invoice.invoiceNo);
  return (
    <div
      role="dialog"
      aria-label={`Invoice ${invoice.invoiceNo}`}
      style={{
        position: 'fixed', inset: 0, zIndex: 50, display: 'flex',
        alignItems: 'center', justifyContent: 'center',
        background: 'rgb(15 39 64 / 0.34)', backdropFilter: 'blur(16px) saturate(140%)',
        WebkitBackdropFilter: 'blur(16px) saturate(140%)',
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 900, maxWidth: '96vw', maxHeight: '94vh', overflowY: 'auto',
          background: 'var(--bg)', borderRadius: 'var(--r-sheet)', display: 'flex', flexDirection: 'column', padding: 16, gap: 12,
          boxShadow: 'var(--e-3)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 14, fontWeight: 600 }}>Invoice {invoice.invoiceNo}</span>
          <div style={{ display: 'flex', gap: 6 }}>
            {onRemove !== undefined && cancellation === undefined && (
              <button
                onClick={onRemove}
                style={{
                  height: 30, padding: '0 12px', borderRadius: 'var(--r-ctl)', fontSize: 12, fontWeight: 600,
                  background: 'var(--warn-bg)', color: 'var(--danger)',
                }}
              >
                Remove
              </button>
            )}
            {onEdit !== undefined && cancellation === undefined && (
              <button
                onClick={onEdit}
                style={{
                  height: 30, padding: '0 12px', borderRadius: 'var(--r-ctl)', fontSize: 12, fontWeight: 600,
                  background: 'var(--fill)', color: 'var(--text)',
                }}
              >
                Edit bill
              </button>
            )}
            <button
              onClick={print}
              style={{
                height: 30, padding: '0 12px', borderRadius: 'var(--r-ctl)', fontSize: 12, fontWeight: 600,
                background: 'var(--brand)', color: '#fff',
              }}
            >
              Print / Save PDF
            </button>
            <button
              onClick={onClose}
              style={{
                height: 30, padding: '0 12px', borderRadius: 'var(--r-ctl)', fontSize: 12, fontWeight: 600,
                background: 'var(--fill)', color: 'var(--muted)',
              }}
            >
              Close
            </button>
          </div>
        </div>
        <iframe
          title={`Invoice ${invoice.invoiceNo}`}
          srcDoc={html}
          style={{ width: '100%', height: '74vh', border: '1px solid var(--border)', borderRadius: 'var(--r-card)', background: '#e4e8eb' }}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, color: 'var(--faint)' }}>
          <IconCheck />
          <span style={{ fontSize: 11.5 }}>
            A4. To keep a PDF, choose “Save as PDF” as the printer. The bill is rebuilt from the
            stored invoice, so a reprint always shows what was billed.
          </span>
        </div>
      </div>
    </div>
  );
}

function modeLabel(mode: SavedInvoice['mode']): string {
  return mode === 'INCLUSIVE' ? 'Incl. GST' : mode === 'EXCLUSIVE' ? 'Excl. GST' : 'No GST';
}

const dateInput: React.CSSProperties = {
  border: '1px solid var(--border)', borderRadius: 'var(--r-ctl)', padding: '5px 9px',
  fontSize: 12.5, outline: 'none', background: 'var(--surface)', color: 'var(--text)',
};

function Th({
  children, num = false, small = false,
}: {
  readonly children: React.ReactNode; readonly num?: boolean; readonly small?: boolean;
}) {
  return (
    <th
      style={{
        fontSize: small ? 10.5 : 11.5, fontWeight: 600, color: 'var(--faint)',
        letterSpacing: '0.04em', padding: '10px 12px', borderBottom: '1px solid var(--border)',
        whiteSpace: 'nowrap', textAlign: num ? 'right' : 'left',
      }}
    >
      {children}
    </th>
  );
}

function Td({
  children, num = false, small = false, tone,
}: {
  readonly children: React.ReactNode; readonly num?: boolean; readonly small?: boolean; readonly tone?: string;
}) {
  return (
    <td
      role="cell"
      className={num ? 'num' : undefined}
      style={{
        fontSize: small ? 12 : 12.5, padding: small ? '7px 12px' : '12px',
        // No bottom rule: in the outer table each row is its own block and the
        // gap between them is the separator. The nested line-item table keeps
        // its rules, and gets them back in CSS.
        whiteSpace: 'nowrap',
        textAlign: num ? 'right' : 'left', color: tone ?? 'var(--text)',
      }}
    >
      {children}
    </td>
  );
}

/**
 * The question asked before a bill stops counting.
 *
 * Every consequence in plain words, because this is the one action on this
 * screen that changes what the shop's books say. It says what leaves, what
 * comes back, and — the part an owner needs to hear — what does not go
 * anywhere: the bill itself, its number, and the record of who took it off.
 *
 * A reason is asked for and kept. In six months "why is this sale missing"
 * has an answer on the record instead of in somebody's memory.
 */
function RemoveBill({ invoice, error, onClose, onConfirm }: {
  readonly invoice: SavedInvoice;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const credit = invoice.tenders.some((t) => t.method === 'CREDIT');

  return (
    <div
      role="dialog"
      aria-label={`Remove bill ${invoice.invoiceNo}`}
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 60, display: 'flex',
        alignItems: 'center', justifyContent: 'center', padding: 18,
        background: 'rgb(15 39 64 / 0.34)', backdropFilter: 'blur(16px) saturate(140%)',
        WebkitBackdropFilter: 'blur(16px) saturate(140%)',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 460, maxWidth: '100%', background: 'var(--bg)', borderRadius: 'var(--r-sheet)',
          boxShadow: 'var(--e-3)', padding: 18, display: 'flex', flexDirection: 'column', gap: 13,
        }}
      >
        <span style={{ fontSize: 15, fontWeight: 600 }}>
          Remove {invoice.invoiceNo} from the books?
        </span>

        <div style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.6 }}>
          It stops counting: off the sale list, the P&amp;L, the dashboard and the
          day's takings. {invoice.lines.length === 1 ? 'Its item goes' : 'Its items go'} back
          on the shelf{credit ? ', and the udhaar it put on the khata comes off' : ''}.
        </div>

        <div style={{
          fontSize: 12, lineHeight: 1.6, color: 'var(--muted)',
          background: 'var(--surface-alt)', border: '1px solid var(--border)',
          borderRadius: 'var(--r-ctl)', padding: '10px 12px',
        }}>
          <b style={{ color: 'var(--text)', fontWeight: 600 }}>The bill itself is kept.</b>{' '}
          Nothing is deleted — the invoice stays exactly as it was issued, its number is
          never given to another sale, and this removal is recorded against it with your
          name and the reason. Find it again under <b style={{ fontWeight: 600 }}>Show removed</b>.
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <span style={{ fontSize: 11, color: 'var(--faint)', fontWeight: 500, letterSpacing: '0.03em' }}>
            Why is it coming off? (optional)
          </span>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Billed twice by mistake"
            style={{
              height: 'var(--h-md)', padding: '0 11px', borderRadius: 'var(--r-ctl)',
              border: '1px solid var(--border)', background: 'var(--surface)', fontSize: 13,
            }}
          />
        </label>

        {error !== null && (
          <div style={{
            fontSize: 12.5, color: '#8a5d09', background: 'var(--warn-bg)',
            border: '1px solid var(--warn-border)', borderRadius: 'var(--r-ctl)',
            padding: '10px 12px', lineHeight: 1.5,
          }}>
            {error}
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', paddingTop: 2 }}>
          <button
            onClick={onClose}
            style={{
              height: 'var(--h-md)', padding: '0 14px', borderRadius: 'var(--r-ctl)',
              border: '1px solid var(--border)', background: 'var(--surface)',
              fontSize: 13, fontWeight: 600, color: 'var(--muted)',
            }}
          >
            Keep it
          </button>
          <button
            onClick={() => onConfirm(reason.trim() === '' ? 'Removed from the books' : reason.trim())}
            style={{
              height: 'var(--h-md)', padding: '0 16px', borderRadius: 'var(--r-ctl)',
              background: 'var(--danger)', color: '#fff', fontSize: 13, fontWeight: 600,
            }}
          >
            Remove from the books
          </button>
        </div>
      </div>
    </div>
  );
}

function ActionButton({
  children, onClick, danger = false,
}: {
  readonly children: React.ReactNode;
  readonly onClick: () => void;
  /** Red, for the one action here that takes something off the books. */
  readonly danger?: boolean;
}) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      style={{
        height: 26, padding: '0 10px', borderRadius: 'var(--r-ctl)', fontSize: 11.5, fontWeight: 600,
        whiteSpace: 'nowrap',
        background: danger ? 'var(--danger-bg, #fdecec)' : 'var(--fill)',
        color: danger ? 'var(--danger)' : 'var(--ink)',
      }}
    >
      {children}
    </button>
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
      borderRadius: 'var(--r-card)', padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 4,
    }}>
      <span style={{ fontSize: 11, color: 'var(--faint)', letterSpacing: '0.05em', fontWeight: 500 }}>{label}</span>
      <span className="num" style={{ fontSize: 24, fontWeight: 600, letterSpacing: '-0.025em', lineHeight: 1.15, color: tone ?? 'var(--text)' }}>
        {value}
      </span>
      <span style={{ fontSize: 11, color: 'var(--faint)' }}>{note}</span>
    </div>
  );
}