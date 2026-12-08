import { useState } from 'react';
import { paise } from '@myshop/domain';
import { money } from '../lib/format';

/* ------------------------------------------------------------------ charts -- */

/*
 * Built by hand in SVG rather than pulled from a charting library. Four small
 * forms, no axes worth the name, and the alternative is 90 kB of JavaScript on
 * the one screen a shop owner opens least — CLAUDE.md's cost rule.
 */

/** Four validated hues, used ONLY to tell stores apart. See tokens.css. */
export const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'] as const;
export const seriesColour = (i: number) => SERIES[i] ?? 'var(--faint)';

export const pct = (part: bigint, whole: bigint) =>
  whole > 0n ? Number((part * 1000n) / whole) / 10 : 0;

/**
 * A short amount, for axis labels only.
 *
 * Indian grouping, so it steps thousand → lakh → crore rather than the western
 * thousand → million. Never used for a figure anybody acts on: those stay in
 * full rupees and paise, because "₹1.2L" is not a number you can reconcile.
 */
export function compact(v: bigint): string {
  const rupees = Number(v) / 100;
  const abs = Math.abs(rupees);
  if (abs >= 10_000_000) return `₹${(rupees / 10_000_000).toFixed(1)}Cr`;
  if (abs >= 100_000) return `₹${(rupees / 100_000).toFixed(1)}L`;
  if (abs >= 1_000) return `₹${(rupees / 1_000).toFixed(1)}K`;
  return `₹${Math.round(rupees)}`;
}

/**
 * A column chart over time — months on the dashboard, days on the P&L screen.
 *
 * Bars, not a line: these are discrete totals, and a line between them implies
 * a value existed in between. The hovered column is read out ABOVE the plot
 * rather than in a floating tooltip, so the number lands in the same place every
 * time and never covers a neighbouring bar.
 *
 * Three references — top, middle, baseline — each labelled with the value it
 * sits at, outside the plot so a label never lies on a column. Without them a
 * column's height means nothing beyond "taller than that one".
 */
export function ColumnChart({ data, height = 190, hint = 'Hover a column', split = null }: {
  readonly data: readonly {
    key: string; label: string; value: bigint;
    /** The share of `value` drawn in the profit hue, from the baseline up. */
    part?: bigint;
    note?: string;
  }[];
  readonly height?: number;
  readonly hint?: string;
  /**
   * Names the two shares, when a column carries a part of itself.
   *
   * A bar cut in two says nothing about what the two pieces are, so this is
   * required to draw the split at all: it puts a legend under the columns and
   * the part's own figure in the readout.
   */
  readonly split?: { readonly part: string; readonly rest: string } | null;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const max = data.reduce((m, d) => (d.value > m ? d.value : m), 0n);
  const active = data.find((d) => d.key === hover) ?? null;
  const H = height;

  // Three references — top, middle, baseline — each labelled with the value it
  // sits at. Without them a column's height means nothing except "taller than
  // that one".
  const marks = [
    { at: 1, value: max },
    { at: 0.5, value: max / 2n },
    { at: 0, value: 0n },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 9, minHeight: 22, flexWrap: 'wrap' }}>
        {active === null ? (
          <span style={{ fontSize: 12, color: 'var(--faint)' }}>{hint}</span>
        ) : (
          <>
            <span className="num" style={{ fontSize: 17, fontWeight: 600, letterSpacing: '-0.02em' }}>
              {money(paise(active.value))}
            </span>
            {split !== null && active.part !== undefined && (
              // The share in words as well as in colour: what the orange is,
              // what it comes to, and what part of the day it was.
              <span className="num" style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--chart-profit)' }}>
                {active.part < 0n
                  ? `${money(paise(-active.part))} lost`
                  : `${money(paise(active.part))} ${split.part.toLowerCase()}`}
                {active.value > 0n && active.part >= 0n
                  && ` · ${(Number((active.part * 1000n) / active.value) / 10).toFixed(1)}%`}
              </span>
            )}
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              {active.label}{active.note !== undefined ? ` · ${active.note}` : ''}
            </span>
          </>
        )}
      </div>

      <div style={{ display: 'flex', gap: 10 }}>
        {/* The value axis, outside the plot so a label never sits on a column. */}
        <div style={{
          width: 46, height: H, position: 'relative', flexShrink: 0,
        }}>
          {marks.map((m) => (
            <span key={m.at} className="num" style={{
              position: 'absolute', right: 0, top: `${(1 - m.at) * 100}%`,
              transform: 'translateY(-50%)', fontSize: 10.5, color: 'var(--faint)',
              whiteSpace: 'nowrap',
            }}>
              {compact(m.value)}
            </span>
          ))}
        </div>

        <div style={{ flexGrow: 1, minWidth: 0 }}>
          <div style={{ position: 'relative', height: H }}>
            {marks.map((m) => (
              <div key={m.at} style={{
                position: 'absolute', left: 0, right: 0, top: `${(1 - m.at) * 100}%`,
                height: 1, background: 'var(--chart-grid)',
              }} />
            ))}

            <div style={{
              position: 'absolute', inset: 0, display: 'flex',
              alignItems: 'flex-end', gap: 7,
            }}>
              {data.map((d) => {
                const h = max > 0n ? Number((d.value * 1000n) / max) / 1000 : 0;
                const on = d.key === hover;
                // A day that lost money has no orange to draw: the bar is the
                // revenue, and the loss is said in words in the readout.
                const part = split === null || d.part === undefined || d.part < 0n ? 0n : d.part;
                return (
                  <div
                    key={d.key}
                    onMouseEnter={() => setHover(d.key)}
                    onMouseLeave={() => setHover(null)}
                    style={{
                      flex: 1, height: '100%', display: 'flex', flexDirection: 'column',
                      justifyContent: 'flex-end', cursor: 'default', minWidth: 0,
                    }}
                  >
                    {d.value > 0n ? (
                      /*
                       * One column, two shares. The whole is the value; the part
                       * sits on the baseline, because a share that starts where
                       * every other share starts can be compared across the
                       * chart, and one floating at the top cannot. The 2px of
                       * surface between them is what keeps the seam legible when
                       * the colours themselves are not (print, CVD, a hover that
                       * darkens the rest).
                       */
                      <div style={{
                        height: `${Math.max(h * 100, 2)}%`,
                        display: 'flex', flexDirection: 'column',
                        gap: part > 0n && part < d.value ? 2 : 0,
                      }}>
                        {part < d.value && (
                          <div
                            className="chart-column"
                            style={{
                              flexGrow: 1, minHeight: 0,
                              background: on ? 'var(--chart-bar)' : 'var(--chart-bar-soft)',
                              borderTop: '2px solid var(--chart-bar)',
                              borderRadius: '5px 5px 0 0',
                              transition: 'background var(--t-fast) var(--ease)',
                            }}
                          />
                        )}
                        {part > 0n && (
                          <div
                            className="chart-column"
                            style={{
                              height: `${Math.min(Number((part * 1000n) / d.value) / 10, 100)}%`,
                              flexShrink: 0,
                              background: 'var(--chart-profit)',
                              borderRadius: part >= d.value ? '5px 5px 0 0' : 0,
                            }}
                          />
                        )}
                      </div>
                    ) : (
                      // Nothing, not a small something: a bar-coloured stub read
                      // as a value rather than as an empty month.
                      <div style={{ height: 0 }} />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 7, paddingTop: 7 }}>
            {data.map((d) => (
              <span key={d.key} style={{
                flex: 1, textAlign: 'center', fontSize: 10.5, minWidth: 0,
                color: d.key === hover ? 'var(--text)' : 'var(--faint)',
                fontWeight: d.key === hover ? 600 : 400,
              }}>
                {d.label}
              </span>
            ))}
          </div>

          {split !== null && (
            <div style={{ display: 'flex', gap: 14, paddingTop: 10, flexWrap: 'wrap' }}>
              {[{ c: 'var(--chart-profit)', l: split.part }, { c: 'var(--chart-bar-soft)', l: split.rest }].map((k) => (
                <span key={k.l} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--muted)' }}>
                  <span style={{
                    width: 10, height: 10, borderRadius: 3, background: k.c, flexShrink: 0,
                    border: k.c === 'var(--chart-bar-soft)' ? '1px solid var(--chart-bar)' : 'none',
                  }} />
                  {k.l}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * A donut: one whole, divided.
 *
 * Only ever for part-to-whole, and only with few slices — the palette holds four
 * validated hues, so a fifth share folds into "Other" rather than inventing a
 * colour nobody checked. Slices are drawn with stroke-dasharray on one circle,
 * which keeps the arithmetic to a single circumference and needs no path maths.
 *
 * A 2px gap of surface between arcs, so two adjacent slices never read as one.
 * The centre carries the total, because a donut answers "how big is the whole"
 * as often as "how is it split".
 */
export function Donut({ parts, total, centreLabel }: {
  readonly parts: readonly { id: string; name: string; amount: bigint }[];
  readonly total: bigint;
  readonly centreLabel: string;
}) {
  if (total <= 0n || parts.length === 0) {
    return (
      <span style={{ fontSize: 12.5, color: 'var(--faint)', lineHeight: 1.55 }}>
        Nothing to divide yet.
      </span>
    );
  }
  // Geometry: r is chosen so the circumference is a round 100 units, which makes
  // every dasharray a percentage directly.
  const R = 15.915;            // circumference = 2πr ≈ 100
  // Thin enough that the hole comfortably clears the total printed inside it.
  const STROKE = 7.5;
  let offset = 25;             // start at twelve o'clock rather than three

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
      <div style={{ position: 'relative', width: 172, height: 172, flexShrink: 0 }}>
        <svg
          viewBox="0 0 42 42"
          className="chart-donut"
          style={{ width: '100%', height: '100%', transform: 'rotate(-90deg)' }}
        >
          <defs>
            {/* The specular ring: a white highlight laid over the arcs along the
                top of the curve, which is what makes the ring read as glass
                rather than as flat colour. */}
            <linearGradient id="donut-sheen" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fff" stopOpacity="0.5" />
              <stop offset="45%" stopColor="#fff" stopOpacity="0.10" />
              <stop offset="100%" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <circle cx="21" cy="21" r={R} fill="none" stroke="var(--chart-grid)" strokeWidth={STROKE} />
          {parts.map((p, i) => {
            const share = pct(p.amount, total);
            if (share <= 0) return null;
            // 0.8 of a unit of the gap comes off each arc, never below a hairline,
            // so a 1% slice still shows as a slice.
            const len = Math.max(share - 0.8, 0.35);
            const dash = `${len} ${100 - len}`;
            const el = (
              <circle
                key={p.id}
                cx="21" cy="21" r={R} fill="none"
                stroke={seriesColour(i)} strokeWidth={STROKE}
                strokeDasharray={dash} strokeDashoffset={offset}
              >
                <title>{`${p.name}: ${money(paise(p.amount))} (${share.toFixed(1)}%)`}</title>
              </circle>
            );
            offset -= share;
            return el;
          })}
          {/* Drawn last, over every arc, and never intercepting a pointer so the
              per-slice titles beneath it still answer a hover. */}
          <circle
            cx="21" cy="21" r={R} fill="none"
            stroke="url(#donut-sheen)" strokeWidth={STROKE}
            style={{ pointerEvents: 'none' }}
          />
        </svg>
        <div style={{
          position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center', gap: 1, pointerEvents: 'none',
        }}>
          <span className="num" style={{ fontSize: 16, fontWeight: 600, letterSpacing: '-0.025em' }}>
            {money(paise(total))}
          </span>
          <span style={{ fontSize: 10, color: 'var(--faint)', letterSpacing: '0.06em' }}>
            {centreLabel}
          </span>
        </div>
      </div>

      {/* The legend is not optional decoration: it is what stops identity resting
          on colour alone. */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flexGrow: 1, minWidth: 170 }}>
        {parts.map((p, i) => (
          <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="chart-swatch" style={{
              width: 12, height: 12, borderRadius: 4, background: seriesColour(i), flexShrink: 0,
            }} />
            <span style={{
              fontSize: 13, flexGrow: 1, minWidth: 0, overflow: 'hidden',
              textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>
              {p.name}
            </span>
            <span className="num" style={{ fontSize: 13, fontWeight: 600 }}>
              {pct(p.amount, total).toFixed(1)}%
            </span>
            <span className="num" style={{ fontSize: 12, color: 'var(--muted)', minWidth: 74, textAlign: 'right' }}>
              {money(paise(p.amount))}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Four slices at most, and an honest "Other" for the rest.
 *
 * The palette has four validated hues. A fifth slice would mean inventing a
 * colour that was never checked for colour-vision separation, so the tail is
 * summed instead — and named, so nobody reads it as a category.
 */
export function topSlices(
  rows: readonly { name: string; amount: bigint }[],
): { id: string; name: string; amount: bigint }[] {
  const positive = rows.filter((r) => r.amount > 0n);
  if (positive.length <= 4) {
    return positive.map((r) => ({ id: r.name, name: r.name, amount: r.amount }));
  }
  const head = positive.slice(0, 3).map((r) => ({ id: r.name, name: r.name, amount: r.amount }));
  const tail = positive.slice(3).reduce((n, r) => n + r.amount, 0n);
  return [...head, { id: '__other', name: `Other (${positive.length - 3})`, amount: tail }];
}

/**
 * A ranked list of magnitudes — categories, expense heads.
 *
 * One hue, because these bars carry size and the label beside each carries
 * identity; a colour per row would be decoration standing in for information.
 * Every bar is labelled, so nothing here depends on hovering.
 */
export function RankedBars({ rows, total, empty, tone = 'var(--chart-bar)' }: {
  readonly rows: readonly { name: string; amount: bigint; note?: string }[];
  readonly total: bigint;
  readonly empty: string;
  readonly tone?: string;
}) {
  if (rows.length === 0) {
    return <span style={{ fontSize: 12.5, color: 'var(--faint)', lineHeight: 1.55 }}>{empty}</span>;
  }
  const max = rows.reduce((m, r) => (r.amount > m ? r.amount : m), 0n);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
      {rows.map((r) => (
        <div key={r.name} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ fontSize: 13, flexGrow: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {r.name}
            </span>
            {r.note !== undefined && (
              <span style={{ fontSize: 11, color: 'var(--faint)' }}>{r.note}</span>
            )}
            <span className="num" style={{ fontSize: 13, fontWeight: 600 }}>
              {money(paise(r.amount))}
            </span>
            <span className="num" style={{ fontSize: 11.5, color: 'var(--muted)', width: 46, textAlign: 'right' }}>
              {pct(r.amount, total).toFixed(1)}%
            </span>
          </div>
          <div className="chart-track" style={{ height: 13, background: 'var(--chart-grid)', borderRadius: 999 }}>
            <div className="chart-bar" style={{
              width: `${max > 0n ? Math.max(Number((r.amount * 1000n) / max) / 10, 1) : 0}%`,
              height: '100%', background: tone, borderRadius: 999,
            }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Net profit by store, around a zero line.
 *
 * Diverging, because the interesting fact is the SIGN — a store below the line
 * is losing money and must not look like a short green bar. Two hues and a
 * neutral axis between them, never a single ramp.
 */
export function ProfitBars({ rows }: {
  readonly rows: readonly { store: { id: string; name: string }; net: bigint; margin: number }[];
}) {
  const magnitude = rows.reduce((m, r) => {
    const abs = r.net < 0n ? -r.net : r.net;
    return abs > m ? abs : m;
  }, 0n);
  if (magnitude === 0n) {
    return <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>No profit or loss recorded yet.</span>;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {rows.map((r) => {
        const loss = r.net < 0n;
        const abs = loss ? -r.net : r.net;
        const w = Math.max(Number((abs * 1000n) / magnitude) / 20, 0.6); // half-width
        return (
          <div key={r.store.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{
              width: 130, fontSize: 13, flexShrink: 0, overflow: 'hidden',
              textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>
              {r.store.name}
            </span>
            <div style={{ flexGrow: 1, display: 'flex', alignItems: 'center', height: 24, minWidth: 0 }}>
              <div style={{ width: '50%', display: 'flex', justifyContent: 'flex-end' }}>
                {/*
                  Polarity, so this takes STATUS colour, never a categorical
                  series. When the series palette turned green, a loss bar was
                  briefly drawn in --series-2 — which had become green — so a loss
                  read as the healthy colour. Profit and loss are the one thing on
                  this screen that must never borrow a theme hue.
                */}
                {loss && <div className="chart-bar" style={{ width: `${w * 2}%`, height: 19, background: 'var(--danger)', borderRadius: '4px 0 0 4px' }} />}
              </div>
              {/* The zero line, and the only neutral in a diverging form. */}
              <div style={{ width: 1, height: 24, background: 'var(--border)', flexShrink: 0 }} />
              <div style={{ width: '50%' }}>
                {!loss && <div className="chart-bar" style={{ width: `${w * 2}%`, height: 19, background: 'var(--ok)', borderRadius: '0 4px 4px 0' }} />}
              </div>
            </div>
            <span className="num" style={{
              width: 106, textAlign: 'right', fontSize: 13, fontWeight: 600, flexShrink: 0,
              color: loss ? 'var(--danger)' : 'var(--ok)',
            }}>
              {money(paise(r.net))}
            </span>
            <span className="num" style={{ width: 52, textAlign: 'right', fontSize: 11.5, color: 'var(--muted)', flexShrink: 0 }}>
              {r.margin.toFixed(1)}%
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** A titled panel. Every block on this screen is one of these. */
export function Panel({ title, note, children, grow }: {
  readonly title: string; readonly note?: string;
  readonly children: React.ReactNode; readonly grow?: number;
}) {
  return (
    <section
      className="droplet"
      style={{
        flexGrow: grow ?? 1, flexBasis: 0, minWidth: 280,
        background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 'var(--r-card)', padding: '15px 17px', boxShadow: 'var(--e-1)',
        display: 'flex', flexDirection: 'column', gap: 12,
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <h2 style={{ fontSize: 13, fontWeight: 600, margin: 0 }}>{title}</h2>
        {note !== undefined && (
          <span style={{ fontSize: 11, color: 'var(--faint)', lineHeight: 1.5 }}>{note}</span>
        )}
      </div>
      {children}
    </section>
  );
}
