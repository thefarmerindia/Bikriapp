import type { ComputedBill } from '../state/store';
import { amount } from '../lib/format';
import { IconMinus, IconPlus, IconTrash } from './Icons';
import { useNarrow } from '../lib/viewport';

interface Props {
  readonly lines: ComputedBill['lines'];
  readonly unitCount: number;
  readonly onQty: (id: string, qty: number) => void;
  readonly onRemove: (id: string) => void;
  /** The desktop column is 440px; a phone hands it the whole sheet. */
  readonly width?: number | string;
}

/**
 * The bill itself. Deliberately narrow: rate and tax per line live in the totals
 * panel, so this column shows what the customer is actually being charged for.
 */
export function BillPanel({ lines, unitCount, onQty, onRemove, width = 440 }: Props) {
  const narrow = useNarrow();
  const full = width === '100%';
  return (
    <div style={{
      width, flexShrink: 0, display: 'flex', flexDirection: 'column', minHeight: 0,
      padding: full ? '2px 0' : '16px 0 16px 16px',
    }}>
      <div style={{
        display: 'flex', alignItems: 'baseline', gap: 10,
        paddingBottom: narrow ? 5 : 8,
      }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>Bill lines</span>
        <span style={{ fontSize: 11.5, color: 'var(--faint)' }}>
          {lines.length} items · {unitCount} units
        </span>
        {/*
          The "Incl. GST" / "No GST" tag that sat here is gone. The price mode is
          still chosen — and shown — in the totals panel on the right, so nothing
          about the bill has become unknowable; it was simply saying it twice.
        */}
      </div>

      <div className="droplet" style={{
        flexGrow: 1, background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 'var(--r-card)', overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0,
      }}>
        <div style={{
          display: narrow ? 'none' : 'grid', gridTemplateColumns: '1fr 116px 92px 32px', padding: '9px 14px',
          borderBottom: '1px solid var(--border)', background: 'var(--surface-alt)',
        }}>
          {['ITEM', 'QTY', 'AMOUNT', ''].map((h, i) => (
            <span key={h + String(i)} style={{
              fontSize: 10.5, color: 'var(--faint)', fontWeight: 600, letterSpacing: '0.04em',
              textAlign: i === 1 ? 'center' : i === 2 ? 'right' : 'left',
            }}>
              {h}
            </span>
          ))}
        </div>

        <div style={{ flexGrow: 1, overflowY: 'auto' }}>
          {lines.length === 0 && (
            <div style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
              gap: 6, height: '100%', minHeight: 200, color: 'var(--faint)', padding: 20, textAlign: 'center',
            }}>
              <span style={{ fontSize: 14, fontWeight: 500 }}>No items yet</span>
              <span style={{ fontSize: 12.5 }}>Tap an item on the left, or scan a barcode.</span>
            </div>
          )}

          {lines.map((line, i) => (
            <div
              key={line.entry.lineId}
              style={{
                display: 'grid',
                /*
                 * On a phone a bill line is three things: what it is, how many,
                 * what it comes to. The rate, the unit price, the wholesale tag
                 * and the bin are all knowable elsewhere, and each of them cost
                 * a line of height that the customer and the tax controls below
                 * the bill needed more. The minus button at one removes the
                 * item, so nothing became unreachable.
                 */
                gridTemplateColumns: narrow ? '1fr auto 76px' : '1fr 116px 92px 32px',
                alignItems: 'center', gap: narrow ? 8 : 0,
                padding: narrow ? '6px 10px' : '10px 14px',
                borderBottom: '1px solid var(--rule)',
                background: i % 2 === 1 ? 'var(--surface-alt)' : 'transparent',
              }}
            >
              {narrow ? (
                <span style={{
                  fontSize: 13, fontWeight: 500, minWidth: 0,
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>
                  {line.entry.item.name}
                </span>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <span style={{
                      fontSize: 13, fontWeight: 500, minWidth: 0,
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    }}>
                      {line.entry.item.name}
                    </span>
                    {line.tier === 'WHOLESALE' && (
                      <span style={{
                        fontSize: 9, fontWeight: 600, letterSpacing: '0.05em', color: 'var(--tier)',
                        background: 'var(--tier-bg)', border: '1px solid var(--tier-border)',
                        padding: '1px 5px', borderRadius: 6, flexShrink: 0,
                      }}>
                        W/S
                      </span>
                    )}
                  </div>
                  <span className="num" style={{ fontSize: 10.5, color: 'var(--faint)' }}>
                    {amount(line.unitPrice)} × {line.entry.qty} · {line.rate / 100}%
                  </span>
                </div>
              )}

              <div style={{
                display: 'flex', alignItems: 'center',
                justifyContent: 'center', gap: narrow ? 2 : 4,
              }}>
                <button
                  aria-label={`Reduce ${line.entry.item.name}`}
                  onClick={() => onQty(line.entry.lineId, line.entry.qty - 1)}
                  style={narrow ? thinQtyBtn : qtyBtn}
                >
                  <IconMinus />
                </button>
                <span className="num" style={{
                  fontSize: 13, fontWeight: 500, minWidth: narrow ? 18 : 22, textAlign: 'center',
                }}>
                  {line.entry.qty}
                </span>
                <button
                  aria-label={`Add ${line.entry.item.name}`}
                  onClick={() => onQty(line.entry.lineId, line.entry.qty + 1)}
                  style={narrow ? thinQtyBtn : qtyBtn}
                >
                  <IconPlus />
                </button>
              </div>

              <span className="num" style={{ fontSize: 13.5, textAlign: 'right', fontWeight: 600 }}>
                {amount(line.gross)}
              </span>

              {!narrow && (
                <button aria-label={`Remove ${line.entry.item.name}`} onClick={() => onRemove(line.entry.lineId)}
                  style={{ ...qtyBtn, border: 'none', color: 'var(--faint)' }}>
                  <IconTrash />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/*
        The F2 / F4 / Esc strip that used to sit here is gone. The shortcuts
        themselves still work — they are bound in App.tsx — they are simply not
        advertised on screen any more.
      */}
    </div>
  );
}

// 32px, not 26 — these get tapped with a finger on a counter tablet, and a
// 26px target is a mis-tap waiting to happen.
/**
 * The same button, thinner, for a phone's bill line.
 *
 * 28px is under the 44px a thumb wants, which would be wrong for a control
 * someone reaches for all day — but these two sit inside a list that has to
 * show four or five items at once, and their job is a nudge either way with
 * the whole row as the target around them.
 */
const thinQtyBtn: React.CSSProperties = {
  width: 28, height: 28, borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)',
  background: 'var(--surface)', display: 'flex', alignItems: 'center', justifyContent: 'center',
  color: 'var(--muted)', flexShrink: 0,
};

const qtyBtn: React.CSSProperties = {
  width: 32, height: 32, borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)',
  background: 'var(--surface)', display: 'flex', alignItems: 'center',
  justifyContent: 'center', color: 'var(--muted)',
};
