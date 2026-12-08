import { useMemo, useState } from 'react';
import { paise, parse, type Paise } from '@myshop/domain';
import type { App } from '../state/useApp';
import { money } from '../lib/format';
import { IconCheck, IconInfo, IconSearch } from '../components/Icons';
import { BackBar, detailPane, listPane, paneRow } from '../components/Pane';
import { useNarrow } from '../lib/viewport';
import { AccountPicker } from '../components/AccountPicker';
import type { MoneyAccount } from '../state/money';

const ZERO = paise(0n);

export function Khata({ app }: { readonly app: App }) {
  const narrow = useNarrow();
  /** On a phone the customer list and one customer's khata take turns. */
  const [showing, setShowing] = useState(false);
  const [selected, setSelected] = useState<string>(app.parties[0]?.id ?? '');
  const [receive, setReceive] = useState('');
  /** A shop with two hundred khata customers cannot scroll for one of them. */
  const [query, setQuery] = useState('');
  const [account, setAccount] = useState<MoneyAccount>('CASH');

  // This store's customers only (partiesFor).
  const all = app.parties.map((p) => ({ ...p, balance: app.balanceOf(p.id) }));
  const q = query.trim().toLowerCase();
  const parties = q === ''
    ? all
    : all.filter((p) => p.name.toLowerCase().includes(q) || p.phone.includes(q));
  const party = parties.find((p) => p.id === selected) ?? parties[0];

  const entries = useMemo(() => {
    if (!party) return [];
    const rows = app.state.khata
      .filter((e) => e.partyId === party.id)
      .sort((a, b) => a.eventTime.localeCompare(b.eventTime));
    let running = 0n;
    return rows
      .map((e) => {
        running += e.direction === 'DEBIT' ? BigInt(e.amountPaise) : -BigInt(e.amountPaise);
        return { ...e, running };
      })
      .reverse();
  }, [app.state.khata, party]);

  const totals = parties.reduce(
    (acc, p) => ({
      owed: p.balance > 0n ? acc.owed + p.balance : acc.owed,
      owing: p.balance < 0n ? acc.owing - p.balance : acc.owing,
    }),
    { owed: 0n, owing: 0n },
  );

  const submitPayment = () => {
    if (!party) return;
    let amt: Paise;
    try {
      amt = parse(receive);
    } catch {
      return;
    }
    if (amt <= ZERO) return;
    app.receivePayment(party.id, amt, account);
    setReceive('');
  };

  return (
    <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column', minHeight: 0, padding: 16, gap: 12 }}>
      <div style={{ display: 'flex', gap: narrow ? 8 : 12, flexWrap: 'wrap' }}>
        <Stat label="YOU WILL GET" value={money(paise(totals.owed))} tone="var(--danger)" />
        <Stat label="YOU WILL GIVE" value={money(paise(totals.owing))} tone="var(--ok)" />
        {/* The customer count reads better over the list it counts, and on a
            phone that third tile was a half-width box holding one digit. */}
        {!narrow && <Stat label="CUSTOMERS" value={String(all.length)} />}
      </div>

      <div style={paneRow(narrow)}>
        <div style={{
          width: 320, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 7,
          overflowY: 'auto', padding: '2px 3px 6px',
          ...listPane(narrow, showing),
        }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8, height: 'var(--h-md)',
            padding: '0 11px', borderRadius: 'var(--r-ctl)',
            border: '1px solid var(--border)', background: 'var(--surface)', flexShrink: 0,
          }}>
            <span style={{ display: 'flex', color: 'var(--faint)' }}><IconSearch /></span>
            <input
              aria-label="Find a customer"
              placeholder={`Find one of ${all.length} customers`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ flexGrow: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent', fontSize: 12.5 }}
            />
            {query !== '' && (
              <button
                onClick={() => setQuery('')}
                aria-label="Clear the search"
                style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--faint)' }}
              >
                Clear
              </button>
            )}
          </div>

          {parties.length === 0 && (
            <span style={{ fontSize: 12.5, color: 'var(--faint)', padding: '14px 4px' }}>
              No customer matches “{query.trim()}”.
            </span>
          )}

          {parties.map((p) => {
            const on = p.id === party?.id;
            return (
              <button
                key={p.id}
                onClick={() => { setSelected(p.id); setShowing(true); }}
                className="stack-block flat"
                data-selected={on ? 'true' : undefined}
                style={{
                  display: 'flex', alignItems: 'center', gap: 11, padding: '12px 13px',
                  textAlign: 'left',
                }}
              >
                <span style={{
                  width: 34, height: 'var(--h-sm)', borderRadius: '50%', flexShrink: 0,
                  background: p.balance > 0n ? 'var(--danger-bg)' : 'var(--ok-bg)',
                  color: p.balance > 0n ? 'var(--danger)' : 'var(--ok)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 12, fontWeight: 600,
                }}>
                  {p.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 2, flexGrow: 1, minWidth: 0 }}>
                  <span style={{ fontSize: 13, fontWeight: 500 }}>{p.name}</span>
                  <span className="num" style={{ fontSize: 10.5, color: 'var(--faint)' }}>{p.phone}</span>
                </span>
                <span className="num" style={{
                  fontSize: 13, fontWeight: 600,
                  color: p.balance > 0n ? 'var(--danger)' : p.balance < 0n ? 'var(--ok)' : 'var(--faint)',
                }}>
                  {money(paise(p.balance < 0n ? -p.balance : p.balance))}
                </span>
              </button>
            );
          })}
          <div style={{ flexGrow: 1 }} />
        </div>

        <div style={{
          flexGrow: 1, background: 'var(--surface)', border: '1px solid var(--border)',
          borderRadius: 'var(--r-card)', display: 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: 0,
          ...detailPane(narrow, showing),
        }}>
          {party && (
            <>
              {narrow && showing && (
                <div style={{ padding: '10px 13px 0' }}>
                  <BackBar label="Customers" onBack={() => setShowing(false)} />
                </div>
              )}
              <div style={{
                padding: narrow ? '10px 13px' : '16px 20px', borderBottom: '1px solid var(--rule)',
                display: 'flex', alignItems: 'center', gap: narrow ? 9 : 13, flexWrap: narrow ? 'wrap' : 'nowrap',
              }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, flexGrow: 1, minWidth: 0 }}>
                  <span style={{ fontSize: 15, fontWeight: 600 }}>{party.name}</span>
                  <span className="num" style={{ fontSize: 11.5, color: 'var(--faint)' }}>
                    {party.phone}{party.isWholesale ? ' · wholesale customer' : ''}
                  </span>
                  {party.address !== '' && (
                    <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>{party.address}</span>
                  )}
                  {party.note !== '' && (
                    <span style={{
                      fontSize: 11.5, color: '#8a5d09', background: 'var(--warn-bg)',
                      border: '1px solid var(--warn-border)', borderRadius: 'var(--r-ctl)',
                      padding: '4px 9px', alignSelf: 'flex-start', marginTop: 2,
                    }}>
                      {party.note}
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                  <span style={{ fontSize: 10, color: 'var(--faint)', letterSpacing: '0.05em' }}>BALANCE</span>
                  <span className="num" style={{
                    fontSize: 22, fontWeight: 600, letterSpacing: '-0.02em',
                    color: party.balance > 0n ? 'var(--danger)' : 'var(--ok)',
                  }}>
                    {money(paise(party.balance < 0n ? -party.balance : party.balance))}
                  </span>
                </div>
              </div>

              {/*
                One line at a counter; on a phone it wraps, because the amount,
                the two tender buttons and Received together are wider than any
                phone and the last of them was falling off the edge.
              */}
              <div style={{
                display: 'flex', alignItems: 'center', gap: 10,
                padding: narrow ? '10px 13px' : '12px 20px',
                flexWrap: narrow ? 'wrap' : 'nowrap',
              }}>
                <span style={{
                  fontSize: 12.5, color: 'var(--muted)',
                  ...(narrow ? { width: '100%' } : {}),
                }}>
                  Record a payment received
                </span>
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 6, border: '1px solid var(--border)',
                  borderRadius: 'var(--r-ctl)', padding: '6px 10px', background: 'var(--surface-alt)',
                  ...(narrow ? { flexGrow: 1 } : {}),
                }}>
                  <span style={{ fontSize: 13, color: 'var(--faint)' }}>₹</span>
                  <input
                    className="num"
                    value={receive}
                    placeholder="0.00"
                    onChange={(e) => setReceive(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && submitPayment()}
                    style={{
                      width: narrow ? '100%' : 96, minWidth: 0, border: 'none', outline: 'none',
                      background: 'transparent', fontSize: 14, fontWeight: 600,
                    }}
                  />
                </div>
                <AccountPicker value={account} onChange={setAccount} />
                <button
                  onClick={submitPayment}
                  style={{
                    height: 'var(--h-sm)', padding: '0 14px', borderRadius: 'var(--r-ctl)', background: 'var(--ok)',
                    color: '#fff', display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 600,
                  }}
                >
                  <IconCheck />
                  Received
                </button>
              </div>

              <div style={{
                display: narrow ? 'none' : 'grid', gridTemplateColumns: '110px 1fr 116px 116px 128px',
                padding: '9px 20px', borderBottom: '1px solid var(--border)', background: 'var(--surface-alt)',
              }}>
                {['DATE', 'DETAIL', 'GAVE', 'GOT', 'BALANCE'].map((h, i) => (
                  <span key={h} style={{ fontSize: 10.5, color: 'var(--faint)', fontWeight: 600, letterSpacing: '0.04em', textAlign: i >= 2 ? 'right' : 'left' }}>
                    {h}
                  </span>
                ))}
              </div>

              <div style={{
                flexGrow: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 7,
                padding: '8px 11px 10px',
              }}>
                {entries.length === 0 && (
                  <div style={{ padding: 40, textAlign: 'center', color: 'var(--faint)', fontSize: 13 }}>
                    Nothing on this khata yet. A credit sale, or a payment recorded above, will appear here.
                  </div>
                )}
                {entries.map((e) => (
                  <div key={e.id} className="stack-block" style={{
                    display: 'grid',
                    // 470px of columns do not fit a phone. Stacked instead:
                    // when it happened and what it was on one line, the three
                    // figures under it, each still labelled by its colour.
                    gridTemplateColumns: narrow ? '1fr auto' : '110px 1fr 116px 116px 128px',
                    alignItems: 'center', padding: narrow ? '10px 13px' : '12px 19px',
                    rowGap: narrow ? 4 : 0,
                  }}>
                    <span className="num" style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                      {new Date(e.eventTime).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}
                    </span>
                    <span style={{ fontSize: 13 }}>
                      {e.refInvoiceNo ? `Bill ${e.refInvoiceNo}` : e.note}
                    </span>
                    <span className="num" style={{ fontSize: 12.5, textAlign: 'right', color: 'var(--danger)' }}>
                      {e.direction === 'DEBIT' ? money(paise(BigInt(e.amountPaise))) : '—'}
                    </span>
                    <span className="num" style={{ fontSize: 12.5, textAlign: 'right', color: 'var(--ok)' }}>
                      {e.direction === 'CREDIT' ? money(paise(BigInt(e.amountPaise))) : '—'}
                    </span>
                    <span className="num" style={{ fontSize: 12.5, textAlign: 'right', fontWeight: 600 }}>
                      {money(paise(e.running))}
                    </span>
                  </div>
                ))}
              </div>

              <div style={{
                display: narrow ? 'none' : 'flex',
                padding: '11px 20px', borderTop: '1px solid var(--rule)',
                alignItems: 'center', gap: 9, color: 'var(--faint)',
              }}>
                <IconInfo />
                <span style={{ fontSize: 11.5 }}>
                  The balance is the sum of these entries, never a stored number — which is
                  why it cannot drift out of step with the ledger.
                </span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { readonly label: string; readonly value: string; readonly tone?: string }) {
  return (
    <div style={{
      flexGrow: 1, background: 'var(--surface)', border: '1px solid var(--border)',
      borderRadius: 'var(--r-card)', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 5,
    }}>
      <span style={{ fontSize: 11, color: 'var(--faint)', letterSpacing: '0.04em', fontWeight: 500 }}>{label}</span>
      <span className="num" style={{ fontSize: 22, fontWeight: 600, letterSpacing: '-0.02em', color: tone ?? 'var(--text)' }}>
        {value}
      </span>
    </div>
  );
}
