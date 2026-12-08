import { useMemo, useState } from 'react';
import { basisPoints, paise, parse, type BillDiscount, type Paise } from '@myshop/domain';
import type { App } from '../state/useApp';
import { computeBill, toPriced, type CartEntry, type PaymentMethod, type SavedInvoice } from '../state/store';
import { printInvoice, renderInvoiceHTML } from '../lib/bill';
import { signatureFor } from '../lib/signature';
import { money } from '../lib/format';
import { IconCheck, IconInfo, IconPlus, IconSearch, IconSheet, IconTrash } from '../components/Icons';
import { useNarrow } from '../lib/viewport';

/**
 * Tools — the jobs a shop does now and then, kept out of the daily screens.
 *
 * Billing, Khata and Inventory have to stay readable at speed with a customer
 * waiting. Everything occasional lives here instead, one card each.
 */
export function Tools({ app }: { readonly app: App }) {
  const [tool, setTool] = useState<'NONE' | 'EARLIER_BILL'>('NONE');

  if (tool === 'EARLIER_BILL') return <EarlierBill app={app} onClose={() => setTool('NONE')} />;

  return (
    <div style={{
      flexGrow: 1, padding: 'var(--pad-screen)', display: 'flex', flexDirection: 'column',
      gap: 14, minHeight: 0, overflowY: 'auto',
    }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <span style={{ fontSize: 17, fontWeight: 600, letterSpacing: '-0.01em' }}>Tools</span>
        <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>
          The jobs you do now and then, kept out of the everyday screens.
        </span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 12 }}>
        <ToolCard
          title="Bill for an earlier sale"
          note="A sale that already happened. Choose the date, and whether it goes into your books."
          action="Open"
          onOpen={() => setTool('EARLIER_BILL')}
        />
        {/*
          Honest about what is not here yet: an empty grid reads as a broken
          screen, and a greyed card that cannot be pressed reads as a promise.
        */}
        <div style={{
          display: 'flex', flexDirection: 'column', gap: 6, padding: 18,
          border: '1px dashed var(--border)', borderRadius: 'var(--r-card)',
          background: 'transparent', color: 'var(--faint)',
        }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>More tools will appear here</span>
          <span style={{ fontSize: 11.5, lineHeight: 1.6 }}>
            A stock take, a price list to print, a customer statement.
          </span>
        </div>
      </div>
    </div>
  );
}

function ToolCard({ title, note, action, onOpen }: {
  readonly title: string; readonly note: string; readonly action: string; readonly onOpen: () => void;
}) {
  return (
    <button
      onClick={onOpen}
      className="stack-block"
      style={{
        display: 'flex', flexDirection: 'column', gap: 10, padding: 18, textAlign: 'left',
        border: '1px solid var(--border)', borderRadius: 'var(--r-card)', background: 'var(--surface)',
      }}
    >
      <span style={{
        width: 34, height: 34, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'var(--ok-bg)', color: 'var(--ok)',
      }}>
        <IconSheet />
      </span>
      <span style={{ fontSize: 14, fontWeight: 600 }}>{title}</span>
      <span style={{ fontSize: 11.5, color: 'var(--faint)', lineHeight: 1.6, flexGrow: 1 }}>{note}</span>
      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ok)' }}>{action} →</span>
    </button>
  );
}

/* --------------------------------------------------- bill, after the fact -- */

/** Noon in Kolkata on that day: a date with no time still belongs to one day. */
const atNoonIST = (day: string): string => new Date(`${day}T12:00:00+05:30`).toISOString();
const today = (): string => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const daysAgo = (n: number): string =>
  new Date(Date.now() + 5.5 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10);
const readable = (day: string): string =>
  new Date(`${day}T12:00:00+05:30`).toLocaleDateString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  });

const control: React.CSSProperties = {
  height: 'var(--h-md)', borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)',
  background: 'var(--surface)', fontSize: 12.5, padding: '0 9px', width: '100%',
};
const label: React.CSSProperties = {
  fontSize: 10.5, color: 'var(--faint)', fontWeight: 600, letterSpacing: '0.04em',
};

function Step({ n, title, note, children }: {
  readonly n: number; readonly title: string; readonly note?: string | undefined; readonly children: React.ReactNode;
}) {
  return (
    <div className="stack-block" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
        <span style={{
          width: 20, height: 20, borderRadius: 999, background: 'var(--fill)', color: 'var(--muted)',
          fontSize: 11, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          {n}
        </span>
        <span style={{ fontSize: 13, fontWeight: 600, flexGrow: 1 }}>{title}</span>
        {note !== undefined && <span style={{ fontSize: 11, color: 'var(--faint)' }}>{note}</span>}
      </div>
      {children}
    </div>
  );
}

/**
 * A bill for something sold earlier — a paper bill being entered, or a
 * customer asking for a copy of what they bought last month.
 *
 * Two kinds of paper, and the difference is the whole point of the screen. A
 * TAX INVOICE is a sale: it takes a number from this store's series, moves
 * stock and shows up in every report for that date. An ESTIMATE is a
 * quotation: nothing is written anywhere, and the paper says so.
 */
function EarlierBill({ app, onClose }: { readonly app: App; readonly onClose: () => void }) {
  const narrow = useNarrow();
  const [day, setDay] = useState(today());
  const [books, setBooks] = useState(true);
  const [partyId, setPartyId] = useState<string | null>(null);
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [rows, setRows] = useState<readonly { readonly itemId: string; readonly qty: string; readonly price: string }[]>([]);
  const [picking, setPicking] = useState('');
  const [adding, setAdding] = useState<{ readonly name: string; readonly phone: string } | null>(null);
  const [done, setDone] = useState<{ readonly kind: 'BOOKED' | 'ESTIMATE'; readonly no: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const parties = app.state.parties;

  const entries = useMemo((): readonly CartEntry[] => rows.flatMap((r, n) => {
    const item = app.state.items.find((i) => i.id === r.itemId);
    if (item === undefined) return [];
    const qty = Math.max(0, Math.floor(Number(r.qty) || 0));
    if (qty === 0) return [];
    let price: Paise;
    try {
      price = r.price.trim() === '' ? paise(BigInt(item.retailPaise)) : parse(r.price);
    } catch {
      price = paise(BigInt(item.retailPaise));
    }
    return [{ lineId: `t${n}`, qty, item: { ...toPriced(item), retail: price } }];
  }), [rows, app.state.items]);

  const NONE: BillDiscount = { kind: 'PERCENT', bp: basisPoints(0) };
  const party = parties.find((p) => p.id === partyId) ?? null;
  const bill = useMemo(
    () => computeBill(entries, app.state.settings.defaultPriceMode, NONE, party?.isWholesale ?? false, true),
    [entries, app.state.settings.defaultPriceMode, party],
  );
  const ready = bill.lines.length > 0;
  const taxed = app.state.settings.defaultPriceMode !== 'NONTAX';

  /** What the typed words match, in catalogue order. Ten is enough to choose from. */
  const found = useMemo(() => {
    const q = picking.trim().toLowerCase();
    if (q === '') return [];
    return app.catalogue.filter((i) =>
      i.name.toLowerCase().includes(q)
      || i.sku.toLowerCase().includes(q)
      || i.barcode.toLowerCase().includes(q)).slice(0, 10);
  }, [picking, app.catalogue]);

  const addRow = (itemId: string) => {
    const item = app.state.items.find((i) => i.id === itemId);
    if (item === undefined) return;
    setRows([...rows, { itemId, qty: '1', price: (Number(item.retailPaise) / 100).toFixed(2) }]);
    setPicking('');
  };

  /** A customer the shop has not written down before — most of them, at first. */
  const saveCustomer = () => {
    if (adding === null) return;
    const name = adding.name.trim();
    if (name === '') return setError('The customer needs a name.');
    const clash = parties.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (clash !== undefined) {
      setPartyId(clash.id);
      setAdding(null);
      return setError(`“${clash.name}” is already in your customers, so that one is selected.`);
    }
    const created = app.addCustomer({
      name, phone: adding.phone.trim(), isWholesale: false, address: '', note: '',
    });
    setPartyId(created.id);
    setAdding(null);
    setError(null);
  };

  // Async because a signature is fetched before the bill is printed.
  const write = async () => {
    setError(null);
    if (!ready) return setError('Add at least one item.');
    const at = atNoonIST(day);

    if (!books) {
      // Nothing is written. The paper is built in memory and printed.
      const paper: SavedInvoice = {
        id: 'estimate', invoiceNo: '', seq: 0, storeId: app.state.currentStoreId,
        eventTime: at, mode: app.state.settings.defaultPriceMode,
        partyId, staffId: app.staff?.id ?? '', staffName: app.staff?.name ?? '',
        lines: bill.lines.map((l) => ({
          itemId: l.entry.item.id, name: l.entry.item.name, sku: l.entry.item.sku,
          qty: l.entry.qty, rateBp: l.rate, tier: l.tier,
          unitPricePaise: l.unitPrice.toString(), discountPaise: l.discount.toString(),
          taxablePaise: l.taxable.toString(), taxPaise: l.tax.toString(),
          grossPaise: l.gross.toString(), costPaise: '0', hsn: l.entry.item.hsn,
        })),
        subtotalPaise: bill.totals.subtotal.toString(),
        discountPaise: bill.totals.discount.toString(),
        taxablePaise: bill.totals.taxable.toString(),
        taxPaise: bill.totals.tax.toString(),
        roundOffPaise: bill.totals.roundOff.toString(),
        totalPaise: bill.totals.total.toString(),
        tenders: [{ method, amountPaise: bill.totals.total.toString() }],
        onCredit: method === 'CREDIT',
      };
      const signature = await signatureFor(app.state, app.staff?.id);
      printInvoice(
        renderInvoiceHTML(
          paper, app.state.settings, party, app.staff?.name ?? '', undefined,
          { estimate: true, signature },
        ),
        `estimate-${day}`,
      );
      setDone({ kind: 'ESTIMATE', no: '' });
      return;
    }

    const invoice = app.billEarlier({
      bill, mode: app.state.settings.defaultPriceMode, partyId,
      tenders: [{ method, amount: bill.totals.total }], at,
    });
    if (invoice === null) {
      return setError('This device is still registering with the cloud. Try again in a moment.');
    }
    setDone({ kind: 'BOOKED', no: invoice.invoiceNo });
    printInvoice(
      renderInvoiceHTML(
        invoice, app.state.settings, party, app.staff?.name ?? '', undefined,
        { signature: await signatureFor(app.state, invoice.staffId) },
      ),
      invoice.invoiceNo,
    );
  };

  if (done !== null) {
    return (
      <div style={{ flexGrow: 1, padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="stack-block" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start', maxWidth: 520 }}>
          <span style={{
            width: 34, height: 34, borderRadius: 999, display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'var(--ok-bg)', color: 'var(--ok)',
          }}>
            <IconCheck />
          </span>
          <span style={{ fontSize: 15, fontWeight: 600 }}>
            {done.kind === 'BOOKED' ? `Billed as ${done.no}` : 'Estimate printed'}
          </span>
          <span style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.6 }}>
            {done.kind === 'BOOKED'
              ? `Entered in the books on ${readable(day)}. It counts in Sale, Profit & loss and Money for that date, and the stock has moved.`
              : 'Nothing was written. No number was used, no stock moved, and it is in no report.'}
          </span>
          <div style={{ display: 'flex', gap: 8, paddingTop: 6 }}>
            <button
              onClick={() => { setDone(null); setRows([]); setError(null); }}
              style={{ ...control, width: 'auto', padding: '0 18px', background: 'var(--ok)', color: '#fff', fontWeight: 600 }}
            >
              Write another
            </button>
            <button onClick={onClose} style={{ ...control, width: 'auto', padding: '0 18px' }}>Back to tools</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div style={{
        flexGrow: 1, overflowY: 'auto', padding: 'var(--pad-screen)',
        display: 'flex', flexDirection: 'column', gap: 12,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button onClick={onClose} style={{ ...control, width: 'auto', padding: '0 14px' }}>← Tools</button>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ fontSize: 15, fontWeight: 600 }}>Bill for an earlier sale</span>
            <span style={{ fontSize: 11.5, color: 'var(--faint)' }}>{readable(day)}</span>
          </div>
        </div>

        <Step n={1} title="When, and for whom">
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 158 }}>
              <span style={label}>DATE OF SALE</span>
              <input
                aria-label="Date of sale"
                type="date"
                style={control}
                value={day}
                max={today()}
                onChange={(e) => setDay(e.target.value)}
              />
            </label>
            <div style={{ display: 'flex', gap: 6, paddingBottom: 1 }}>
              {[{ l: 'Today', d: today() }, { l: 'Yesterday', d: daysAgo(1) }].map((c) => {
                const on = day === c.d;
                return (
                  <button
                    key={c.l}
                    onClick={() => setDay(c.d)}
                    style={{
                      height: 'var(--h-md)', padding: '0 12px', borderRadius: 'var(--r-ctl)', fontSize: 12,
                      fontWeight: on ? 600 : 500,
                      background: on ? 'var(--ok-bg)' : 'var(--surface)',
                      border: `1px solid ${on ? 'var(--ok-border)' : 'var(--border)'}`,
                      color: on ? 'var(--ok)' : 'var(--muted)',
                    }}
                  >
                    {c.l}
                  </button>
                );
              })}
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 150 }}>
              <span style={label}>PAID BY</span>
              <select aria-label="Paid by" style={control} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                <option value="CASH">Cash</option>
                <option value="UPI">UPI</option>
                <option value="CARD">Card</option>
                <option value="BANK">Bank</option>
                <option value="CREDIT">Udhar (credit)</option>
              </select>
            </label>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, flexGrow: 1, minWidth: 200 }}>
              <span style={label}>CUSTOMER</span>
              <select
                aria-label="Customer"
                style={control}
                value={partyId ?? ''}
                onChange={(e) => setPartyId(e.target.value === '' ? null : e.target.value)}
              >
                <option value="">Walk-in customer</option>
                {parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <button
              onClick={() => { setAdding(adding === null ? { name: '', phone: '' } : null); setError(null); }}
              style={{
                ...control, width: 'auto', padding: '0 14px', fontWeight: 600, display: 'flex',
                alignItems: 'center', gap: 6, color: 'var(--ok)', background: 'var(--ok-bg)',
                border: '1px solid var(--ok-border)',
              }}
            >
              <IconPlus />
              New customer
            </button>
          </div>

          {/*
            Added here rather than sent off to Manage: whoever is entering old
            bills has a stack of them, and losing the half-typed one to go and
            create a customer is how a shop stops entering them.
          */}
          {adding !== null && (
            <div style={{
              display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap',
              padding: 12, borderRadius: 'var(--r-ctl)', background: 'var(--surface-alt)',
              border: '1px solid var(--border)',
            }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 5, flexGrow: 1, minWidth: 150 }}>
                <span style={label}>NAME</span>
                <input
                  aria-label="New customer name"
                  style={control}
                  autoFocus
                  value={adding.name}
                  onChange={(e) => setAdding({ ...adding, name: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveCustomer(); } }}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 140 }}>
                <span style={label}>PHONE (OPTIONAL)</span>
                <input
                  aria-label="New customer phone"
                  className="num"
                  style={control}
                  value={adding.phone}
                  onChange={(e) => setAdding({ ...adding, phone: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveCustomer(); } }}
                />
              </label>
              <button
                onClick={saveCustomer}
                style={{ ...control, width: 'auto', padding: '0 16px', fontWeight: 600, background: 'var(--ok)', color: '#fff' }}
              >
                Add
              </button>
              <button onClick={() => setAdding(null)} style={{ ...control, width: 'auto', padding: '0 14px' }}>Cancel</button>
            </div>
          )}
        </Step>

        <Step n={2} title="What was sold" note={rows.length === 0 ? undefined : `${bill.lines.length} line${bill.lines.length === 1 ? '' : 's'}`}>
          {rows.length > 0 && !narrow && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 72px 104px 96px 28px', gap: 8, alignItems: 'center' }}>
              <span style={label}>ITEM</span>
              <span style={{ ...label, textAlign: 'right' }}>QTY</span>
              <span style={{ ...label, textAlign: 'right' }}>PRICE ₹</span>
              <span style={{ ...label, textAlign: 'right' }}>AMOUNT</span>
              <span />
            </div>
          )}
          {rows.map((r, n) => {
            const item = app.state.items.find((i) => i.id === r.itemId);
            const line = bill.lines.find((l) => l.entry.lineId === `t${n}`);
            return (
              <div
                key={`${r.itemId}-${n}`}
                style={{
                  display: 'grid',
                  // 300px of columns and four numbers do not share a phone.
                  // The name takes its own line, the boxes sit under it.
                  gridTemplateColumns: narrow ? '1fr 1fr 74px 28px' : '1fr 72px 104px 96px 28px',
                  gap: 8, rowGap: narrow ? 6 : 0, alignItems: 'center',
                  ...(narrow ? {
                    padding: '10px 11px', borderRadius: 'var(--r-ctl)',
                    border: '1px solid var(--border)', background: 'var(--surface)',
                  } : {}),
                }}
              >
                <div style={{
                  display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0,
                  ...(narrow ? { gridColumn: '1 / -1' } : {}),
                }}>
                  <span style={{ fontSize: 12.5 }}>{item?.name ?? r.itemId}</span>
                  <span className="num" style={{ fontSize: 10, color: 'var(--faint)' }}>{item?.sku ?? ''}</span>
                </div>
                <input
                  aria-label={`Quantity of ${item?.name ?? r.itemId}`}
                  className="num"
                  style={{ ...control, textAlign: 'right' }}
                  value={r.qty}
                  onChange={(e) => setRows(rows.map((x, i) => (i === n ? { ...x, qty: e.target.value } : x)))}
                />
                <input
                  aria-label={`Price of ${item?.name ?? r.itemId}`}
                  className="num"
                  style={{ ...control, textAlign: 'right' }}
                  value={r.price}
                  onChange={(e) => setRows(rows.map((x, i) => (i === n ? { ...x, price: e.target.value } : x)))}
                />
                <span className="num" style={{ fontSize: 12.5, textAlign: 'right', fontWeight: 500 }}>
                  {line === undefined ? '—' : money(line.gross)}
                </span>
                <button
                  aria-label={`Remove ${item?.name ?? r.itemId}`}
                  onClick={() => setRows(rows.filter((_, i) => i !== n))}
                  style={{ color: 'var(--faint)', display: 'flex', justifyContent: 'center' }}
                >
                  <IconTrash />
                </button>
              </div>
            );
          })}

          {rows.length === 0 && (
            <span style={{ fontSize: 12, color: 'var(--faint)', lineHeight: 1.6 }}>
              Nothing added yet. Pick what was sold that day — the price starts at today's and is yours to change.
            </span>
          )}

          {/*
            Typed, not hunted for in a list. A shop with four hundred products
            cannot scroll a dropdown, and the name, the SKU or a scanned
            barcode all find the same thing — the way the billing screen works,
            because that is the search everyone here already knows.
          */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px',
              height: 'var(--h-md)', borderRadius: 'var(--r-ctl)',
              border: '1px solid var(--border)', background: 'var(--surface)',
            }}>
              <span style={{ display: 'flex', color: 'var(--faint)' }}><IconSearch /></span>
              <input
                aria-label="Search items to add"
                placeholder="Search by name, SKU or barcode…"
                value={picking}
                onChange={(e) => setPicking(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); if (found[0] !== undefined) addRow(found[0].id); }
                  if (e.key === 'Escape') setPicking('');
                }}
                style={{ flexGrow: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent', fontSize: 12.5 }}
              />
              {picking !== '' && (
                <button onClick={() => setPicking('')} style={{ fontSize: 11.5, color: 'var(--faint)', fontWeight: 600 }}>
                  Clear
                </button>
              )}
            </div>

            {picking.trim() !== '' && (
              <div style={{
                display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 208, overflowY: 'auto',
                padding: 4, borderRadius: 'var(--r-ctl)', background: 'var(--surface-alt)',
                border: '1px solid var(--border)',
              }}>
                {found.length === 0 && (
                  <span style={{ fontSize: 11.5, color: 'var(--faint)', padding: '8px 8px' }}>
                    Nothing matches “{picking.trim()}”.
                  </span>
                )}
                {found.map((i) => (
                  <button
                    key={i.id}
                    aria-label={`Add ${i.name}`}
                    onClick={() => addRow(i.id)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', textAlign: 'left',
                      borderRadius: 'var(--r-ctl)', background: 'var(--surface)', border: '1px solid var(--border)',
                    }}
                  >
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 1, flexGrow: 1, minWidth: 0 }}>
                      <span style={{ fontSize: 12.5 }}>{i.name}</span>
                      <span className="num" style={{ fontSize: 10, color: 'var(--faint)' }}>{i.sku}</span>
                    </span>
                    <span className="num" style={{ fontSize: 12, color: 'var(--muted)' }}>{money(i.retail)}</span>
                    <span style={{ display: 'flex', color: 'var(--ok)' }}><IconPlus /></span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </Step>

        <Step n={3} title="What kind of paper">
          {/*
            The one decision on this screen. A tax invoice IS a sale — a number
            out of this store's series, stock gone, in every report for that day.
            An estimate is a quotation and is in nobody's books, which is exactly
            why it carries no number from that series.
          */}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {[
              { on: true, label: 'Tax invoice', note: 'Goes into your books' },
              { on: false, label: 'Estimate', note: 'Not in the books, no number' },
            ].map((o) => {
              const picked = books === o.on;
              return (
                <button
                  key={o.label}
                  aria-label={o.label}
                  onClick={() => setBooks(o.on)}
                  style={{
                    flexGrow: 1, minWidth: 190, display: 'flex', alignItems: 'center', gap: 10,
                    padding: '12px 14px', borderRadius: 'var(--r-ctl)', textAlign: 'left',
                    background: picked ? 'var(--ok-bg)' : 'var(--surface)',
                    border: `1.5px solid ${picked ? 'var(--ok)' : 'var(--border)'}`,
                    color: picked ? 'var(--ok)' : 'var(--muted)',
                  }}
                >
                  <span style={{
                    width: 18, height: 18, borderRadius: 999, flexShrink: 0,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    background: picked ? 'var(--ok)' : 'transparent',
                    border: `1.5px solid ${picked ? 'var(--ok)' : 'var(--border)'}`,
                    color: '#fff', fontSize: 11,
                  }}>
                    {picked ? '✓' : ''}
                  </span>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>{o.label}</span>
                    <span style={{ fontSize: 11, opacity: 0.85 }}>{o.note}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div style={{ display: 'flex', gap: 9, alignItems: 'flex-start' }}>
            <span style={{ display: 'flex', color: 'var(--faint)', paddingTop: 1 }}><IconInfo /></span>
            <span style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.6 }}>
              {books
                ? `A tax invoice dated ${readable(day)}: it takes the next number in this store's series, moves the stock, and counts in that day's reports.`
                : 'An estimate: nothing is written, no number is used, no stock moves, and it appears in no report.'}
            </span>
          </div>
        </Step>

        {error !== null && (
          <div style={{
            fontSize: 12, padding: '10px 12px', borderRadius: 'var(--r-ctl)', lineHeight: 1.5,
            background: 'var(--danger-bg)', border: '1px solid #f5cfca', color: 'var(--danger)',
          }}>
            {error}
          </div>
        )}
      </div>

      {/* The total and the one button, always in reach however long the bill gets. */}
      <div className="safe-bottom" style={{
        flexShrink: 0, display: 'flex', alignItems: 'center', gap: narrow ? 10 : 16,
        padding: narrow ? '10px 12px' : '12px 18px', flexWrap: narrow ? 'wrap' : 'nowrap',
        borderTop: '1px solid var(--border)', background: 'var(--surface)',
      }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={label}>TOTAL</span>
          <span className="num" style={{ fontSize: 20, fontWeight: 600, letterSpacing: '-0.02em' }}>
            {money(bill.totals.total)}
          </span>
        </div>
        <span style={{ fontSize: 11, color: 'var(--faint)', lineHeight: 1.6, flexGrow: 1 }}>
          {ready
            ? taxed
              ? `${money(bill.totals.taxable)} + ${money(bill.totals.tax)} GST`
              : 'No GST charged'
            : 'Add what was sold to see the total.'}
        </span>
        <button
          onClick={() => { void write(); }}
          disabled={!ready}
          style={{
            height: 'var(--h-lg)', padding: '0 26px', borderRadius: 'var(--r-ctl)', fontSize: 13.5, fontWeight: 600,
            background: ready ? 'var(--ok)' : 'var(--fill)',
            color: ready ? '#fff' : 'var(--faint)',
            cursor: ready ? 'pointer' : 'not-allowed',
          }}
        >
          {books ? 'Bill it' : 'Print estimate'}
        </button>
      </div>
    </div>
  );
}
