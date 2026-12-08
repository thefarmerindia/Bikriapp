import type { CSSProperties, ReactNode } from 'react';

/**
 * A list beside a panel on a counter; one of the two in a hand.
 *
 * Every screen in this app that lets you pick something and then work on it is
 * built the same way: a list that grows, and a panel of a fixed width beside
 * it. On a phone there is room for one of them, so the list fills the screen
 * until something is picked and the panel takes over until you come back.
 *
 * Hidden with `display: none` rather than unmounted, on purpose. A half-typed
 * editor must survive a glance back at the list — unmounting it would throw the
 * typing away, and a shop that loses a half-entered item twice stops entering
 * items.
 */
export const paneRow = (narrow: boolean): CSSProperties => ({
  flexGrow: 1, display: 'flex', gap: narrow ? 0 : 16, minHeight: 0,
});

export const listPane = (narrow: boolean, showingDetail: boolean): CSSProperties =>
  (narrow ? { display: showingDetail ? 'none' : 'flex', flexGrow: 1, minWidth: 0, width: '100%' } : {});

export const detailPane = (narrow: boolean, showingDetail: boolean): CSSProperties =>
  (narrow ? { display: showingDetail ? 'flex' : 'none', width: '100%', flexGrow: 1, minWidth: 0 } : {});

/**
 * The way back, shown only where the list is not on screen.
 *
 * A phone has a system back gesture, but it leaves the app; this is the one
 * that goes back to the list.
 */
export function BackBar({ label, onBack, children }: {
  readonly label: string;
  readonly onBack: () => void;
  readonly children?: ReactNode;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 4 }}>
      <button
        onClick={onBack}
        aria-label={`Back to ${label.toLowerCase()}`}
        style={{
          height: 'var(--h-sm)', padding: '0 12px', borderRadius: 'var(--r-ctl)',
          border: '1px solid var(--border)', background: 'var(--surface)',
          fontSize: 12.5, fontWeight: 600, flexShrink: 0,
        }}
      >
        ← {label}
      </button>
      {children}
    </div>
  );
}

/**
 * One figure with its name over it, for a row that has become a block.
 *
 * A table's headings live at the top and stop meaning anything once each row
 * is a block of its own, so the label travels with the number instead.
 */
export function Figure({ label, value, tone, share = true }: {
  readonly label: string;
  readonly value: string;
  readonly tone?: string | undefined;
  /** Take an equal share of one line. False lets it sit in a wrapping group. */
  readonly share?: boolean;
}) {
  return (
    <span style={{
      display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0,
      ...(share ? { flex: '1 1 0' } : {}),
    }}>
      <span style={{
        fontSize: 9.5, color: 'var(--faint)', fontWeight: 600, letterSpacing: '0.04em',
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      }}>
        {label}
      </span>
      <span className="num" style={{
        fontSize: 13, fontWeight: 600, color: tone ?? 'var(--text)', whiteSpace: 'nowrap',
      }}>
        {value}
      </span>
    </span>
  );
}
