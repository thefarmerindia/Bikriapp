import { useMemo, useRef, useState } from 'react';
import { billingDayOf, paise, toCsv } from '@myshop/domain';
import type { App } from '../state/useApp';
import { money } from '../lib/format';
import { IconAlert, IconCheck, IconDownload, IconInfo, IconUpload } from './Icons';
import { previewPdf, previewSheet, replan, type Preview } from '../lib/marketplace/pipeline';
import { SURE } from '../lib/marketplace/format';
import { referenceRows } from '../lib/marketplace/sheet';
import { canWriteXlsx, writeXlsx } from '../lib/xlsxWrite';
import { downloadBytes, downloadText } from '../lib/bill';
import { rememberAlias } from '../state/salesImport';
import { useNarrow } from '../lib/viewport';
import { channelsOf, type SavedInvoice } from '../state/store';

/** Who the sale went through. A PDF says; a spreadsheet has to be told. */
const MARKETPLACES = ['Meesho', 'Amazon', 'Flipkart', 'Myntra', 'JioMart', 'Ajio', 'Own website', 'Other'] as const;

/**
 * Those, plus whatever the shop added to its own marketplace list.
 *
 * The two have to be one list. A platform you can import a sale from is a
 * platform you can set a cost for, or the sale is costed at the shop's own
 * figure and the profit on it is wrong — and "Other" stays last, where a
 * catch-all belongs.
 */
export function marketplaceOptions(shopChannels: readonly string[]): readonly string[] {
  const known = MARKETPLACES.filter((m) => m !== 'Other');
  const extra = shopChannels.filter((c) => c.trim() !== '' && !known.includes(c as typeof known[number]));
  return [...new Set([...known, ...extra]), 'Other'];
}

const isSheet = (name: string) => /\.(csv|txt|xlsx|xlsm)$/i.test(name);
const rs = (v: string | bigint) => money(paise(BigInt(v)));

const prettyDay = (day: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

/** The greens are the app's own confirm/money family (--ok), not a new hue. */
const solid = { background: 'var(--ok)', color: '#fff' } as const;
const quiet = { background: 'var(--ok-bg)', color: 'var(--ok)', border: '1px solid var(--ok-border)' } as const;

const control: React.CSSProperties = {
  height: 'var(--h-sm)', borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)',
  background: 'var(--surface)', fontSize: 12.5, padding: '0 8px',
};

/**
 * A day's marketplace orders, taken in from the file the seller panel gives.
 *
 * Read on this device and dropped: nothing is uploaded, no copy kept. What
 * survives is the bill it makes and the order numbers on it — which is what
 * stops the same orders being taken in twice.
 */
export function ImportSales({ app, onClose }: { readonly app: App; readonly onClose: () => void }) {
  const narrow = useNarrow();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [fileName, setFileName] = useState('');
  const [done, setDone] = useState<readonly SavedInvoice[] | null>(null);
  /** Spreadsheets only; a PDF names its own marketplace. */
  const [marketplace, setMarketplace] = useState<string>('Meesho');
  /**
   * One bill for the whole file, dated today, unless the owner says otherwise.
   * A file is nearly always uploaded on the day its orders are being entered,
   * and some reports carry no date at all.
   */
  const [dateMode, setDateMode] = useState<'ONE' | 'FILE'>('ONE');
  const [day, setDay] = useState(() => billingDayOf(new Date().toISOString()));
  /** The chosen file, in memory, so a change of date can read it again. */
  const file = useRef<{ name: string; bytes: Uint8Array } | null>(null);

  const items = useMemo(
    () => [...app.state.items].filter((i) => i.active).sort((a, b) => a.name.localeCompare(b.name)),
    [app.state.items],
  );

  async function open(picked: File) {
    setFileName(picked.name);
    file.current = { name: picked.name, bytes: new Uint8Array(await picked.arrayBuffer()) };
    await read({});
  }

  /** Read the file in hand, under the settings given (or the ones on screen). */
  async function read(over: { marketplace?: string; mode?: 'FILE' | 'ONE'; day?: string }) {
    const current = file.current;
    if (current === null) return;
    const where = over.marketplace ?? marketplace;
    const mode = over.mode ?? dateMode;
    const when = over.day ?? day;

    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const onDay = mode === 'ONE' ? when : undefined;
      let out = isSheet(current.name)
        ? await previewSheet(current, app.state, where, onDay)
        : await previewPdf(current.bytes, app.state, onDay);

      // A report with no date column is not broken; it just needs a date.
      if (out.kind === 'SHEET' && out.columns?.missing.includes('day') === true && mode === 'FILE') {
        setDateMode('ONE');
        out = await previewSheet(current, app.state, where, when);
      }
      setPreview(out);
      if (out.scanned) setError('This PDF is a scan — no text in it. Download the original from the seller panel.');
    } catch (e) {
      setPreview(null);
      setError(e instanceof Error ? e.message : 'That file could not be read.');
    } finally {
      setBusy(false);
    }
  }

  /** The reference sheet, as a real workbook where the device can write one. */
  async function downloadReference() {
    const rows = referenceRows();
    if (canWriteXlsx()) {
      downloadBytes(
        'bikriapp-sales-import-format.xlsx',
        await writeXlsx('Sales import', rows),
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      return;
    }
    downloadText('bikriapp-sales-import-format.csv', toCsv(rows), 'text/csv;charset=utf-8');
  }

  const plan = preview?.plan ?? null;
  const ready = plan !== null && plan.days.length > 0;
  const totalValue = plan?.days.reduce((n, d) => n + BigInt(d.totalPaise), 0n) ?? 0n;
  const totalOrders = plan?.days.reduce((n, d) => n + d.orders, 0) ?? 0;
  const unknownPdf = preview?.kind === 'PDF' && preview.detection?.format == null;
  const shortColumns = preview?.kind === 'SHEET' && (preview.columns?.missing.length ?? 0) > 0;

  return (
    <div role="dialog" aria-modal="true" aria-label="Import from e-commerce" onClick={onClose} style={{
      position: 'fixed', inset: 0, background: 'rgb(0 0 0 / 0.32)', zIndex: 50,
      display: 'flex', alignItems: narrow ? 'flex-end' : 'center', justifyContent: 'center',
      padding: narrow ? 0 : 16,
    }}>
      <div onClick={(e) => e.stopPropagation()} style={{
        width: narrow ? '100%' : 'min(720px, 100%)',
        maxHeight: narrow ? '94vh' : '92vh',
        overflowY: 'auto', background: 'var(--surface)',
        borderRadius: narrow ? 'var(--r-sheet) var(--r-sheet) 0 0' : 'var(--r-card)',
        padding: narrow ? '14px' : '18px 20px',
        paddingBottom: narrow ? 'max(14px, env(safe-area-inset-bottom))' : 18,
        display: 'flex', flexDirection: 'column', gap: 12,
        boxShadow: '0 20px 60px rgb(0 0 0 / 0.25)',
      }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <span style={{ fontSize: 16.5, fontWeight: 600, flexGrow: 1 }}>Import from e-commerce</span>
          <button onClick={onClose} aria-label="Close" style={{ fontSize: 20, color: 'var(--faint)', padding: '0 4px' }}>×</button>
        </div>

        {done === null && (
          <>
            <label style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, cursor: 'pointer',
              border: `1px dashed ${fileName === '' ? 'var(--ok)' : 'var(--border)'}`,
              borderRadius: 'var(--r-card)', padding: 16, fontSize: 13, fontWeight: 600,
              background: fileName === '' ? 'var(--ok-bg)' : 'var(--surface-alt)',
              color: fileName === '' ? 'var(--ok)' : 'var(--text)',
            }}>
              <IconUpload />
              {busy ? 'Reading…' : fileName === '' ? 'Choose a PDF, Excel or CSV' : `${fileName} — change`}
              <input
                type="file" accept="application/pdf,.pdf,.csv,.txt,.xlsx,.xlsm" style={{ display: 'none' }} disabled={busy}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void open(f); e.target.value = ''; }}
              />
            </label>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <select
                aria-label="Marketplace"
                value={marketplace}
                onChange={(e) => {
                  setMarketplace(e.target.value);
                  if (preview?.kind === 'SHEET') setPreview(replan({ ...preview, marketplace: e.target.value }, app.state));
                }}
                style={{ ...control, minWidth: 130 }}
              >
                {marketplaceOptions(channelsOf(app.state)).map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              <span style={{ fontSize: 11.5, color: 'var(--faint)', flexGrow: 1 }}>
                For spreadsheets — a PDF says who it is.
              </span>
              <button
                onClick={() => { void downloadReference(); }}
                style={{ ...control, ...quiet, fontWeight: 600, padding: '0 12px', display: 'flex', alignItems: 'center', gap: 6 }}
              >
                <IconDownload />
                Reference sheet
              </button>
            </div>
          </>
        )}

        {error !== null && (
          <div style={{
            display: 'flex', gap: 10, alignItems: 'flex-start', padding: '9px 12px', borderRadius: 'var(--r-card)',
            background: 'var(--warn-bg)', border: '1px solid var(--warn-border)', color: '#8a5d09', fontSize: 12.5, lineHeight: 1.5,
          }}>
            <IconAlert />
            <span>{error}</span>
          </div>
        )}

        {done !== null && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{
              display: 'flex', gap: 10, alignItems: 'center', padding: '12px 14px', borderRadius: 'var(--r-card)',
              background: 'var(--money-fill)', border: '1px solid var(--money-edge)', color: 'var(--money-ink)',
            }}>
              <IconCheck />
              <span style={{ fontSize: 13, fontWeight: 600 }}>
                {done.length === 0 ? 'Nothing new — already in your sales.'
                  : `${done.length} bill${done.length === 1 ? '' : 's'} added.`}
              </span>
            </div>
            {done.map((inv) => (
              <div key={inv.id} style={{ display: 'flex', gap: 10, fontSize: 12.5, padding: '6px 2px', borderBottom: '1px solid var(--rule)' }}>
                <span className="num" style={{ fontWeight: 600 }}>{inv.invoiceNo}</span>
                <span style={{ color: 'var(--muted)' }}>{prettyDay(inv.eventTime.slice(0, 10))}</span>
                <span style={{ flexGrow: 1 }} />
                <span className="num" style={{ fontWeight: 600 }}>{rs(inv.totalPaise)}</span>
              </div>
            ))}
            <button onClick={onClose} style={{
              alignSelf: 'flex-end', height: 36, padding: '0 20px', borderRadius: 'var(--r-ctl)',
              ...solid, fontSize: 13, fontWeight: 600,
            }}>
              Done
            </button>
          </div>
        )}

        {done === null && preview !== null && !preview.scanned && (unknownPdf || shortColumns) && (
          <div style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.55 }}>
            {unknownPdf ? (
              <>
                <strong style={{ fontWeight: 600 }}>This PDF format is not known yet.</strong>{' '}
                {(preview.detection?.candidates.length ?? 0) > 0 && (preview.detection?.confidence ?? 0) < SURE
                  && `Close to ${preview.detection!.candidates[0]!.format.name}, but not close enough. `}
                Use the Excel or CSV order report instead.
              </>
            ) : (
              <>
                <strong style={{ fontWeight: 600 }}>
                  No {preview.columns!.missing.map((f) => ({
                    orderId: 'order number', day: 'date', sku: 'SKU', qty: 'quantity',
                    amount: 'amount', status: 'status', description: 'product name',
                  }[f])).join(' or ')} column.
                </strong>{' '}
                Rename the heading, or use the reference sheet.
              </>
            )}
          </div>
        )}

        {done === null && preview !== null && !preview.scanned && !unknownPdf && !shortColumns && (
          <>
            <div style={{
              display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap',
              padding: '9px 12px', borderRadius: 'var(--r-card)',
              background: 'var(--surface-alt)', border: '1px solid var(--border)',
            }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>Date</span>
              <div role="radiogroup" aria-label="Sale date" style={{ display: 'inline-flex', gap: 6 }}>
                {([['ONE', 'One date'], ['FILE', 'As on each order']] as const).map(([id, label]) => (
                  <button
                    key={id}
                    role="radio"
                    aria-checked={dateMode === id}
                    onClick={() => { setDateMode(id); void read({ mode: id }); }}
                    style={{
                      height: 'var(--h-sm)', padding: '0 12px', borderRadius: 'var(--r-ctl)', fontSize: 12.5, fontWeight: 600,
                      ...(dateMode === id
                        ? { ...quiet, borderColor: 'var(--ok)' }
                        : { border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--muted)' }),
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {dateMode === 'ONE' && (
                <input
                  type="date"
                  aria-label="Date for these sales"
                  value={day}
                  onChange={(e) => {
                    if (e.target.value === '') return;
                    setDay(e.target.value);
                    void read({ mode: 'ONE', day: e.target.value });
                  }}
                  style={control}
                />
              )}
              <span style={{ fontSize: 11.5, color: 'var(--faint)', flexGrow: 1, minWidth: 110 }}>
                {dateMode === 'ONE' ? 'All on one bill.' : 'A bill per day.'}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <Tile label="FROM" value={preview.marketplace ?? '—'} note={`${preview.size} ${preview.kind === 'PDF' ? 'pages' : 'rows'}`} />
              <Tile
                label="ORDERS"
                value={String(totalOrders)}
                note={plan !== null && plan.alreadyImported > 0 ? `${plan.alreadyImported} already in` : 'all new'}
              />
              <Tile label="BILLS" value={String(plan?.days.length ?? 0)} note={plan?.days.length === 1 ? 'one day' : 'one a day'} />
              <Tile label="VALUE" value={rs(totalValue)} note="customers paid" highlight />
            </div>

            {plan !== null && plan.unmatched.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                  {plan.unmatched.length} code{plan.unmatched.length === 1 ? '' : 's'} not in your items
                  <span style={{ fontWeight: 400, color: 'var(--faint)' }}>
                    {' '}· {plan.waiting} order{plan.waiting === 1 ? '' : 's'} waiting · asked once
                  </span>
                </span>
                {plan.unmatched.map((u) => (
                  <div key={u.sku} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="num" style={{ fontSize: 12.5, fontWeight: 600, minWidth: 128 }}>{u.sku}</span>
                    <span style={{ fontSize: 11.5, color: 'var(--faint)', flexGrow: 1, minWidth: 90 }}>
                      {u.description || '—'} · {u.qty} sold
                    </span>
                    <select
                      aria-label={`Item for ${u.sku}`}
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value === '' || preview.marketplace === null) return;
                        app.mapSku(preview.marketplace, u.sku, e.target.value);
                        setPreview(replan(preview, rememberAlias(app.state, preview.marketplace, u.sku, e.target.value)));
                      }}
                      style={{ ...control, minWidth: 210 }}
                    >
                      <option value="">Which product?</option>
                      {items.map((i) => <option key={i.id} value={i.id}>{i.name} · {i.sku}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            )}

            {plan !== null && plan.days.map((d) => (
              <div key={d.day} style={{ border: '1px solid var(--ok-border)', borderRadius: 'var(--r-card)', overflow: 'hidden' }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '8px 12px', background: 'var(--ok-bg)' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ok)' }}>{prettyDay(d.day)}</span>
                  <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>{d.orders} orders · {d.lines.length} products</span>
                  <span style={{ flexGrow: 1 }} />
                  <span className="num" style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ok)' }}>{rs(d.totalPaise)}</span>
                </div>
                {d.lines.map((line) => (
                  <div key={line.itemId} style={{
                    display: 'grid',
                    // The product name gets the line to itself on a phone; how
                    // many and how much sit under it.
                    gridTemplateColumns: narrow ? '1fr auto' : '1fr 56px 96px',
                    gap: 8, rowGap: narrow ? 2 : 8, alignItems: 'center',
                    padding: '6px 12px', borderTop: '1px solid var(--rule)', fontSize: 12.5,
                  }}>
                    <span style={{
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      ...(narrow ? { gridColumn: '1 / -1' } : {}),
                    }}>
                      {line.name}
                    </span>
                    <span className="num" style={{
                      textAlign: narrow ? 'left' : 'right', color: 'var(--muted)',
                    }}>
                      × {line.qty}
                    </span>
                    <span className="num" style={{ textAlign: 'right' }}>{rs(line.amountPaise)}</span>
                  </div>
                ))}
              </div>
            ))}

            {(preview.skipped > 0 || preview.problems.length > 0) && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 11.5, color: 'var(--faint)', lineHeight: 1.5 }}>
                <IconInfo />
                <span>
                  {preview.skipped > 0 && `${preview.skipped} cancelled or returned, left out. `}
                  {preview.problems.length > 0
                    && `${preview.problems.length} ${preview.kind === 'PDF' ? 'page' : 'row'}${preview.problems.length === 1 ? '' : 's'} unreadable (${[...new Set(preview.problems.map((p) => p.why))].join('; ')}).`}
                </span>
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ fontSize: 11.5, color: 'var(--faint)', flexGrow: 1 }}>
                Into the bank · stock reduced
              </span>
              <button
                disabled={!ready}
                onClick={() => { if (plan !== null) setDone(app.importMarketplaceSales(plan)); }}
                style={{
                  height: 38, padding: '0 22px', borderRadius: 'var(--r-ctl)', fontSize: 13, fontWeight: 600,
                  display: 'flex', alignItems: 'center', gap: 7,
                  ...(ready ? solid : { background: 'var(--fill)', color: 'var(--faint)' }),
                }}
              >
                <IconCheck />
                {plan !== null && plan.days.length > 1 ? `Add ${plan.days.length} bills` : 'Add sales'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Tile({ label, value, note, highlight }: {
  readonly label: string; readonly value: string; readonly note: string; readonly highlight?: boolean;
}) {
  return (
    <div style={{
      flexGrow: 1, flexBasis: 0, minWidth: 92, padding: '10px 12px', borderRadius: 'var(--r-card)',
      background: highlight ? 'var(--money-fill)' : 'var(--surface-alt)',
      border: `1px solid ${highlight ? 'var(--money-edge)' : 'var(--border)'}`,
      display: 'flex', flexDirection: 'column', gap: 3,
    }}>
      <span style={{ fontSize: 10, letterSpacing: '0.06em', fontWeight: 600, color: highlight ? 'var(--money-dim)' : 'var(--faint)' }}>{label}</span>
      <span className="num" style={{ fontSize: 17, fontWeight: 600, letterSpacing: '-0.02em', color: highlight ? 'var(--money-ink)' : 'var(--text)' }}>{value}</span>
      <span style={{ fontSize: 10.5, color: highlight ? 'var(--money-dim)' : 'var(--faint)' }}>{note}</span>
    </div>
  );
}
