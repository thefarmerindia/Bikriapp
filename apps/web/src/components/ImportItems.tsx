import { useRef, useState } from 'react';
import { parseCsv } from '@myshop/domain';
import type { App } from '../state/useApp';
import { planImport, type ImportPlan } from '../lib/importItems';
import { channelsOf } from '../state/store';
import { downloadColumnGuide, downloadSampleItems } from '../lib/sampleSheet';
import { useNarrow } from '../lib/viewport';
import { money } from '../lib/format';
import { paise } from '@myshop/domain';
import { IconAlert, IconCheck, IconDownload, IconInfo, IconSheet, IconUpload } from './Icons';

/**
 * Load a catalogue from a spreadsheet.
 *
 * The shape of this screen is one decision: NOTHING happens until the owner has
 * seen what will happen. Pick a file, read what it would do, then apply it. A
 * shop that has typed four hundred items once is not going to forgive a button
 * that quietly overwrote them.
 */
export function ImportItems({ app, onClose }: { readonly app: App; readonly onClose: () => void }) {
  const narrow = useNarrow();
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [applied, setApplied] = useState<{ created: number; updated: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  /** Marketplace columns exist only for a store that sells on marketplaces. */
  const channels = app.store?.ecommerce === true ? channelsOf(app.state) : [];

  const read = async (file: File) => {
    setBusy(true);
    setError(null);
    setPlan(null);
    setFileName(file.name);
    try {
      // Checked before anything is read: .xls is an OLE2 document, not a zip,
      // and the reader would only be able to say "not a zip file".
      if (/\.xls$/i.test(file.name)) {
        throw new Error('This is the old .xls format. Open it in Excel, choose Save As, and pick .xlsx or CSV.');
      }

      // Loaded only now: the .xlsx reader is dead weight for everyone who never
      // opens this panel, and most people never will.
      const grid = /\.xlsx$|\.xlsm$/i.test(file.name)
        ? await (await import('../lib/xlsx')).readXlsx(file)
        : parseCsv(await file.text());

      setPlan(planImport(grid, {
        existing: app.state.items,
        defaultCategory: app.state.settings.lists.categories[0] ?? 'Grocery',
        // A counter-only shop gets no marketplace columns, so a stray
        // "Meesho Price" heading is reported as unknown rather than read.
        channels,
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That file could not be read.');
    } finally {
      setBusy(false);
    }
  };

  const apply = () => {
    if (plan === null || plan.problems.length > 0) return;
    const created = plan.creates;
    const updated = plan.updates;
    app.importItems(plan.rows.map((r) => ({
      item: r.item,
      openingQty: r.openingQty,
      // Carried through, or the marketplace columns would be read, shown in
      // the preview, and then quietly dropped on the way in.
      ...(r.channelPrices === undefined ? {} : { channelPrices: r.channelPrices }),
    })));
    setApplied({ created, updated });
    setPlan(null);
  };

  const ready = plan !== null && plan.problems.length === 0 && plan.rows.length > 0;

  return (
    <div
      role="dialog"
      aria-label="Import items from a spreadsheet"
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 50, display: 'flex',
        // Up from the bottom and filling the screen on a phone, centred with
        // room around it on a laptop — the way a sheet behaves on each.
        alignItems: narrow ? 'flex-end' : 'center', justifyContent: 'center',
        padding: narrow ? 0 : 20,
        background: 'rgb(15 39 64 / 0.34)', backdropFilter: 'blur(16px) saturate(140%)',
        WebkitBackdropFilter: 'blur(16px) saturate(140%)',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: narrow ? '100%' : 760,
          maxWidth: narrow ? '100%' : '96vw',
          maxHeight: narrow ? '94vh' : '92vh',
          overflowY: 'auto',
          background: 'var(--bg)',
          borderRadius: narrow ? 'var(--r-sheet) var(--r-sheet) 0 0' : 'var(--r-sheet)',
          boxShadow: 'var(--e-3)',
          display: 'flex', flexDirection: 'column',
          padding: narrow ? 14 : 18,
          paddingBottom: narrow ? 'max(14px, env(safe-area-inset-bottom))' : 18,
          gap: 14,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 15, fontWeight: 600, flexGrow: 1 }}>Import items from a spreadsheet</span>
          <button onClick={onClose} style={ghost}>Close</button>
        </div>

        {applied !== null ? (
          <Done created={applied.created} updated={applied.updated} onClose={onClose} onAgain={() => {
            setApplied(null); setFileName(''); setPlan(null);
          }} />
        ) : (
          <>
            {/*
              The sample comes first on purpose. Someone who has never done this
              needs a file to start from far more than they need a file picker.
            */}
            <div className="droplet" style={{
              display: 'flex', alignItems: 'center', gap: 12, padding: '13px 15px', flexWrap: 'wrap',
            }}>
              <span style={{ color: 'var(--brand)', display: 'flex' }}><IconSheet /></span>
              <span style={{ fontSize: 12.5, lineHeight: 1.5, flexGrow: 1, color: 'var(--muted)' }}>
                <strong style={{ color: 'var(--text)' }}>New to this?</strong> Download the sample,
                fill your items into it, and load it back. Only <strong>SKU</strong> and{' '}
                <strong>Item Name</strong> are compulsory.
              </span>
              <button
                onClick={() => { void downloadSampleItems(channels); }}
                style={{ ...ghost, display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}
              >
                <IconDownload />
                Sample
              </button>
              <button
                onClick={() => { void downloadColumnGuide(channels); }}
                style={{ ...ghost, flexShrink: 0 }}
              >
                What each column means
              </button>
            </div>

            <label
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const file = e.dataTransfer.files[0];
                if (file) void read(file);
              }}
              style={{
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                gap: 8, padding: '26px 18px', cursor: 'pointer', textAlign: 'center',
                borderRadius: 'var(--r-card)', background: dragging ? 'var(--accent-soft)' : 'var(--fill)',
                border: `1.5px dashed ${dragging ? 'var(--brand)' : 'var(--border)'}`,
                transition: 'background .15s, border-color .15s',
              }}
            >
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.xlsx,.xlsm,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void read(file);
                  // Cleared so picking the same file twice fires again — the
                  // owner may have edited it in between.
                  e.target.value = '';
                }}
              />
              <span style={{ color: 'var(--brand)', display: 'flex' }}><IconUpload /></span>
              <span style={{ fontSize: 13, fontWeight: 600 }}>
                {busy ? 'Reading…' : fileName || 'Choose a file, or drag it here'}
              </span>
              <span style={{ fontSize: 11.5, color: 'var(--faint)' }}>Excel (.xlsx) or CSV</span>
            </label>

            {error !== null && <Problem>{error}</Problem>}

            {plan !== null && <Preview plan={plan} />}

            {plan !== null && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 12, color: 'var(--faint)', flexGrow: 1 }}>
                  {plan.problems.length > 0
                    ? 'Fix the rows above in your sheet, save it, and choose it again.'
                    : 'Nothing has changed yet.'}
                </span>
                <button
                  onClick={apply}
                  disabled={!ready}
                  style={{
                    height: 'var(--h-md)', padding: '0 18px', borderRadius: 'var(--r-ctl)',
                    fontSize: 13, fontWeight: 600,
                    background: ready ? 'var(--brand)' : 'var(--fill)',
                    color: ready ? '#fff' : 'var(--faint)',
                    cursor: ready ? 'pointer' : 'not-allowed',
                  }}
                >
                  {/*
                    A refused file must not promise a number. "Add 2, update 1"
                    on a button that cannot be pressed reads as a thing about to
                    happen, and the owner looks for why it did not.
                  */}
                  {plan.problems.length > 0
                    ? `Fix ${plan.problems.length} row${plan.problems.length === 1 ? '' : 's'} first`
                    : plan.updates === 0
                      ? `Add ${plan.creates} item${plan.creates === 1 ? '' : 's'}`
                      : `Add ${plan.creates}, update ${plan.updates}`}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- preview -- */

function Preview({ plan }: { readonly plan: ImportPlan }) {
  const narrow = useNarrow();
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? plan.rows : plan.rows.slice(0, 12);

  if (plan.problems.length > 0) {
    const first = plan.problems.slice(0, 12);
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Problem>
          {/*
            One bad row stops the file. A half-loaded catalogue is worse than
            none, because the owner cannot tell which half arrived.
          */}
          {plan.problems.length === 1
            ? 'One row needs fixing before this can load.'
            : `${plan.problems.length} rows need fixing before this can load.`}
        </Problem>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 260, overflowY: 'auto' }}>
          {first.map((p, n) => (
            <div key={n} className="stack-block flat" style={{
              display: 'flex', gap: 10, padding: '9px 13px', fontSize: 12.5, alignItems: 'baseline',
            }}>
              <span style={{ fontWeight: 600, color: 'var(--danger)', flexShrink: 0, width: 58 }}>
                Line {p.line}
              </span>
              {p.sku !== '' && (
                <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11.5, color: 'var(--faint)', flexShrink: 0 }}>
                  {p.sku}
                </span>
              )}
              <span style={{ color: 'var(--muted)' }}>{p.message}</span>
            </div>
          ))}
          {plan.problems.length > first.length && (
            <span style={{ fontSize: 12, color: 'var(--faint)', padding: '4px 13px' }}>
              …and {plan.problems.length - first.length} more.
            </span>
          )}
        </div>
      </div>
    );
  }

  if (plan.rows.length === 0) {
    return <Problem>The file has headings but no items under them.</Problem>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
      <div style={{ display: 'flex', gap: 9 }}>
        <Count label="NEW ITEMS" value={plan.creates} tone="var(--ok)" />
        <Count label="UPDATED" value={plan.updates} tone="var(--brand)" />
        <Count label="PROBLEMS" value={0} tone="var(--faint)" />
      </div>

      {plan.openingIgnored > 0 && (
        <Note>
          {plan.openingIgnored} row{plan.openingIgnored === 1 ? '' : 's'} carried an opening
          stock for an item you already have. Stock is not changed by an import — use
          the stock screen, where the change is recorded.
        </Note>
      )}

      {plan.unknownColumns.length > 0 && (
        <Note>
          Ignored column{plan.unknownColumns.length === 1 ? '' : 's'}: {plan.unknownColumns.join(', ')}.
        </Note>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 300, overflowY: 'auto' }}>
        {shown.map((r) => (
          <div key={r.line} className="stack-block flat" style={{
            display: 'grid',
            // Five columns need 400px before the gaps. On a phone the product
            // takes the first line with its NEW/UPDATE mark, and what it will
            // cost and bring in sits under it.
            gridTemplateColumns: narrow ? 'auto 1fr' : '62px 1fr 96px 88px 74px',
            gap: 10, rowGap: narrow ? 4 : 10, alignItems: 'center',
            padding: '10px 13px', fontSize: 12.5,
          }}>
            <span style={{
              fontSize: 10, fontWeight: 700, letterSpacing: '0.04em',
              color: r.action === 'create' ? 'var(--ok)' : 'var(--brand)',
            }}>
              {r.action === 'create' ? 'NEW' : 'UPDATE'}
            </span>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {r.item.name}
              <span style={{ color: 'var(--faint)', marginLeft: 8, fontSize: 11.5 }}>{r.item.sku}</span>
            </span>
            <span style={{
              color: 'var(--faint)', fontSize: 11.5, overflow: 'hidden',
              textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              ...(narrow ? { gridColumn: '1 / -1' } : {}),
            }}>
              {r.item.category}
              {narrow && ` · ${r.item.askAtBilling ? 'priced at billing' : money(paise(BigInt(r.item.retailPaise)))}`}
              {narrow && r.action === 'create' && r.openingQty > 0 ? ` · +${r.openingQty} stock` : ''}
            </span>
            {!narrow && (
              <>
                <span style={{ textAlign: 'right', fontWeight: 500 }}>
                  {r.item.askAtBilling ? 'at billing' : money(paise(BigInt(r.item.retailPaise)))}
                </span>
                <span style={{ textAlign: 'right', color: 'var(--faint)', fontSize: 11.5 }}>
                  {r.action === 'create' && r.openingQty > 0 ? `+${r.openingQty} stock` : ''}
                </span>
              </>
            )}
          </div>
        ))}
      </div>

      {plan.rows.length > shown.length && (
        <button onClick={() => setShowAll(true)} style={{ ...ghost, alignSelf: 'flex-start' }}>
          Show all {plan.rows.length} rows
        </button>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- bits -- */

function Done({
  created, updated, onClose, onAgain,
}: {
  readonly created: number; readonly updated: number;
  readonly onClose: () => void; readonly onAgain: () => void;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: '26px 10px' }}>
      <span style={{
        width: 46, height: 46, borderRadius: '50%', background: 'var(--ok-bg)',
        color: 'var(--ok)', display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        <IconCheck />
      </span>
      <span style={{ fontSize: 15, fontWeight: 600 }}>
        {created > 0 && `${created} item${created === 1 ? '' : 's'} added`}
        {created > 0 && updated > 0 && ', '}
        {updated > 0 && `${updated} updated`}
      </span>
      <span style={{ fontSize: 12.5, color: 'var(--faint)', textAlign: 'center', maxWidth: 380, lineHeight: 1.55 }}>
        They are on the billing screen now. Anything with a price of “at billing” will ask
        for its price when it is added to a bill.
      </span>
      <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
        <button onClick={onAgain} style={ghost}>Load another file</button>
        <button
          onClick={onClose}
          style={{
            height: 'var(--h-md)', padding: '0 18px', borderRadius: 'var(--r-ctl)',
            fontSize: 13, fontWeight: 600, background: 'var(--brand)', color: '#fff',
          }}
        >
          Done
        </button>
      </div>
    </div>
  );
}

function Count({ label, value, tone }: { readonly label: string; readonly value: number; readonly tone: string }) {
  return (
    <div className="droplet" style={{ flexGrow: 1, padding: '11px 14px', display: 'flex', flexDirection: 'column', gap: 3 }}>
      <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.06em', color: 'var(--faint)' }}>{label}</span>
      <span style={{ fontSize: 20, fontWeight: 600, color: tone }}>{value}</span>
    </div>
  );
}

function Problem({ children }: { readonly children: React.ReactNode }) {
  return (
    <div style={{
      display: 'flex', gap: 10, padding: '11px 14px', borderRadius: 'var(--r-card)',
      background: 'var(--danger-bg)', border: '1px solid var(--danger-border)', color: 'var(--danger)',
      fontSize: 12.5, lineHeight: 1.5, alignItems: 'flex-start',
    }}>
      <span style={{ flexShrink: 0, display: 'flex', marginTop: 1 }}><IconAlert /></span>
      <span>{children}</span>
    </div>
  );
}

function Note({ children }: { readonly children: React.ReactNode }) {
  return (
    <div style={{
      display: 'flex', gap: 10, padding: '10px 13px', borderRadius: 'var(--r-card)',
      background: 'var(--fill)', color: 'var(--muted)', fontSize: 12, lineHeight: 1.5,
      alignItems: 'flex-start',
    }}>
      <span style={{ flexShrink: 0, display: 'flex', marginTop: 1, color: 'var(--faint)' }}><IconInfo /></span>
      <span>{children}</span>
    </div>
  );
}

const ghost: React.CSSProperties = {
  height: 'var(--h-sm)', padding: '0 12px', borderRadius: 'var(--r-ctl)',
  background: 'var(--fill)', color: 'var(--muted)', fontSize: 12.5, fontWeight: 600,
};
