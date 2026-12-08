import { useMemo, useState } from 'react';
import { paise } from '@myshop/domain';
import type { App } from '../state/useApp';
import { money } from '../lib/format';
import { IconCheck, IconPlus, IconSearch } from './Icons';

/**
 * Who is buying, chosen or created without leaving the bill.
 *
 * A customer is not paperwork here — it decides the price tier, and credit cannot
 * be taken without one, because a debt has to belong to somebody.
 */
export function CustomerPanel({ app }: { readonly app: App }) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState({ name: '', phone: '', isWholesale: false, address: '', note: '' });
  const [error, setError] = useState<string | null>(null);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q === '') return app.parties;
    return app.parties.filter(
      (p) => p.name.toLowerCase().includes(q) || p.phone.replace(/\s/g, '').includes(q.replace(/\s/g, '')),
    );
  }, [app.parties, query]);

  const save = () => {
    if (draft.name.trim() === '' && draft.phone.trim() === '') {
      return setError('Give at least a name or a phone number.');
    }
    const digits = draft.phone.replace(/\D/g, '');
    if (draft.phone.trim() !== '' && digits.length < 10) {
      return setError('That phone number looks too short.');
    }
    app.createParty(draft);
    setDraft({ name: '', phone: '', isWholesale: false, address: '', note: '' });
    setCreating(false);
    setOpen(false);
    setError(null);
  };

  const balance = app.party ? app.balanceOf(app.party.id) : 0n;

  return (
    <div className="droplet" style={{
      background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-card)',
      padding: 12, display: 'flex', flexDirection: 'column', gap: 10,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 12.5, color: 'var(--muted)', flexGrow: 1 }}>Customer</span>
        {app.party && (
          <button
            onClick={() => app.setPartyId(null)}
            style={{ fontSize: 11, color: 'var(--faint)', textDecoration: 'underline' }}
          >
            Clear
          </button>
        )}
      </div>

      {app.party ? (
        <button
          onClick={() => setOpen((v) => !v)}
          style={{
            display: 'flex', alignItems: 'center', gap: 10, padding: '9px 11px', borderRadius: 'var(--r-btn)',
            background: 'var(--surface-alt)', border: '1px solid var(--border)', textAlign: 'left',
          }}
        >
          <span style={{
            width: 32, height: 32, borderRadius: '50%', flexShrink: 0,
            background: app.party.isWholesale ? 'var(--tier-bg)' : 'var(--accent-soft)',
            color: app.party.isWholesale ? 'var(--tier)' : 'var(--brand)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 600,
          }}>
            {app.party.name.split(' ').map((w) => w[0]).slice(0, 2).join('') || '?'}
          </span>
          <span style={{ display: 'flex', flexDirection: 'column', gap: 2, flexGrow: 1, minWidth: 0 }}>
            <span style={{ fontSize: 13, fontWeight: 500 }}>{app.party.name || 'Unnamed'}</span>
            <span className="num" style={{ fontSize: 10.5, color: 'var(--faint)' }}>
              {app.party.phone || 'no phone'}
              {app.party.isWholesale ? ' · wholesale' : ''}
            </span>
            {app.party.address !== '' && (
              <span style={{
                fontSize: 10.5, color: 'var(--faint)', overflow: 'hidden',
                textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {app.party.address}
              </span>
            )}
            {app.party.note !== '' && (
              <span style={{ fontSize: 10.5, color: 'var(--warn)', fontStyle: 'italic' }}>
                {app.party.note}
              </span>
            )}
          </span>
          {balance !== 0n && (
            <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 1 }}>
              <span style={{ fontSize: 9, color: 'var(--faint)', letterSpacing: '0.04em' }}>KHATA</span>
              <span className="num" style={{
                fontSize: 12, fontWeight: 600,
                color: balance > 0n ? 'var(--danger)' : 'var(--ok)',
              }}>
                {money(paise(balance < 0n ? -balance : balance))}
              </span>
            </span>
          )}
        </button>
      ) : (
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            onClick={() => { setOpen(true); setCreating(false); }}
            style={{
              flexGrow: 1, height: 'var(--h-md)', borderRadius: 'var(--r-ctl)', border: '1px dashed var(--border)',
              color: 'var(--muted)', fontSize: 12.5, display: 'flex', alignItems: 'center',
              justifyContent: 'center', gap: 7,
            }}
          >
            <IconSearch />
            Walk-in · pick customer
          </button>
          <button
            onClick={() => { setOpen(true); setCreating(true); }}
            aria-label="Add a new customer"
            style={{
              width: 38, height: 'var(--h-md)', borderRadius: 'var(--r-ctl)', background: 'var(--brand)', color: '#fff',
              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            }}
          >
            <IconPlus />
          </button>
        </div>
      )}

      {open && !creating && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8, height: 'var(--h-sm)', padding: '0 10px',
            border: '1px solid var(--border)', borderRadius: 'var(--r-ctl)', color: 'var(--faint)',
          }}>
            <IconSearch />
            <input
              autoFocus
              value={query}
              placeholder="Search name or phone…"
              onChange={(e) => setQuery(e.target.value)}
              style={{ flexGrow: 1, border: 'none', outline: 'none', background: 'transparent', fontSize: 12.5, color: 'var(--text)' }}
            />
          </div>

          <div style={{ maxHeight: 190, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
            {matches.map((p) => (
              <button
                key={p.id}
                onClick={() => { app.setPartyId(p.id); setOpen(false); setQuery(''); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 9, padding: '8px 10px',
                  borderRadius: 'var(--r-ctl)', textAlign: 'left',
                  background: p.id === app.partyId ? 'var(--brand-soft)' : 'transparent',
                }}
              >
                <span style={{ flexGrow: 1, fontSize: 12.5, fontWeight: 500 }}>{p.name || 'Unnamed'}</span>
                {p.isWholesale && (
                  <span style={{
                    fontSize: 9, fontWeight: 600, color: 'var(--tier)', background: 'var(--tier-bg)',
                    border: '1px solid var(--tier-border)', padding: '1px 5px', borderRadius: 4,
                  }}>
                    W/S
                  </span>
                )}
                <span className="num" style={{ fontSize: 10.5, color: 'var(--faint)' }}>{p.phone}</span>
              </button>
            ))}
            {matches.length === 0 && (
              <div style={{ fontSize: 12, color: 'var(--faint)', padding: '10px 4px' }}>
                Nobody matches “{query}”.
              </div>
            )}
          </div>

          <button
            onClick={() => {
              // Carry whatever was typed into the new-customer form — if it looks
              // like a number it is the phone, otherwise it is the name.
              const q = query.trim();
              const isPhone = /^[\d+\s-]+$/.test(q) && q !== '';
              setDraft({
                name: isPhone ? '' : q, phone: isPhone ? q : '',
                isWholesale: false, address: '', note: '',
              });
              setCreating(true);
            }}
            style={{
              height: 'var(--h-sm)', borderRadius: 'var(--r-ctl)', border: '1px solid var(--brand)', color: 'var(--brand)',
              fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center',
              justifyContent: 'center', gap: 6,
            }}
          >
            <IconPlus />
            New customer
          </button>
        </div>
      )}

      {open && creating && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input
            autoFocus
            value={draft.name}
            placeholder="Customer name"
            onChange={(e) => { setDraft({ ...draft, name: e.target.value }); setError(null); }}
            style={field}
          />
          <input
            className="num"
            value={draft.phone}
            placeholder="Phone number"
            inputMode="tel"
            onChange={(e) => { setDraft({ ...draft, phone: e.target.value }); setError(null); }}
            onKeyDown={(e) => e.key === 'Enter' && save()}
            style={field}
          />

          <div style={{ display: 'flex', gap: 6 }}>
            {[{ v: false, l: 'Retail' }, { v: true, l: 'Wholesale' }].map((o) => {
              const on = draft.isWholesale === o.v;
              return (
                <button
                  key={o.l}
                  onClick={() => setDraft({ ...draft, isWholesale: o.v })}
                  style={{
                    flexGrow: 1, height: 'var(--h-sm)', borderRadius: 'var(--r-ctl)', fontSize: 12.5, fontWeight: on ? 600 : 500,
                    background: on ? 'var(--brand)' : 'var(--surface)',
                    color: on ? '#fff' : 'var(--muted)',
                    border: `1px solid ${on ? 'var(--brand)' : 'var(--border)'}`,
                  }}
                >
                  {o.l}
                </button>
              );
            })}
          </div>
          <span style={{ fontSize: 10.5, color: 'var(--faint)', lineHeight: 1.45 }}>
            A wholesale customer is billed at wholesale rates automatically, on every item
            that has one.
          </span>

          <input
            value={draft.address}
            placeholder="Address (optional)"
            onChange={(e) => setDraft({ ...draft, address: e.target.value })}
            style={field}
          />
          <textarea
            value={draft.note}
            placeholder="Note — anything worth remembering about them"
            rows={2}
            onChange={(e) => setDraft({ ...draft, note: e.target.value })}
            style={{ ...field, height: 'auto', padding: '8px 10px', resize: 'vertical', fontFamily: 'inherit' }}
          />
          <span style={{ fontSize: 10.5, color: 'var(--faint)', lineHeight: 1.45 }}>
            Both optional. Only ask for an address when you will actually deliver — a
            customer's details are their data, not the shop's.
          </span>

          {error && (
            <span style={{
              fontSize: 11.5, color: '#8a5d09', background: 'var(--warn-bg)',
              border: '1px solid var(--warn-border)', borderRadius: 'var(--r-ctl)', padding: '7px 10px',
            }}>
              {error}
            </span>
          )}

          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={save} style={{
              flexGrow: 1, height: 'var(--h-md)', borderRadius: 'var(--r-ctl)', background: 'var(--ok)', color: '#fff',
              fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center',
              justifyContent: 'center', gap: 6,
            }}>
              <IconCheck />
              Save &amp; use
            </button>
            <button
              onClick={() => { setCreating(false); setError(null); }}
              style={{
                height: 'var(--h-md)', padding: '0 12px', borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)',
                color: 'var(--muted)', fontSize: 12.5,
              }}
            >
              Back
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const field: React.CSSProperties = {
  height: 'var(--h-md)', padding: '0 10px', borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)',
  background: 'var(--surface)', outline: 'none', fontSize: 13, width: '100%',
};
