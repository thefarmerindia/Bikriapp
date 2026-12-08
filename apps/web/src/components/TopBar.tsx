import { B2Image } from './B2Image';
import { useState } from 'react';
import { IconShop } from './Icons';
import { useNarrow } from '../lib/viewport';

interface Props<T extends string> {
  readonly online: boolean;
  /** What the cloud copy is actually doing — not merely whether the wifi is up. */
  readonly sync: 'loading' | 'saved' | 'saving' | 'offline' | 'error' | 'conflict'
    | 'too-big' | 'limit' | 'lapsed';
  readonly tabs: readonly { id: T; label: string }[];
  readonly active: T;
  readonly onSelect: (id: T) => void;
  readonly shopName: string;
  readonly line2: string;
  /** Only rendered when there is more than one — a single-shop owner never sees it. */
  readonly stores: readonly { id: string; name: string; line2: string; sharesWith: number }[];
  readonly currentStoreId: string;
  readonly onSwitchStore: (id: string) => void;
  readonly logoKey: string | null;
  readonly staffName: string;
  readonly staffRole: string;
  readonly onSignOut: () => void;
}

/**
 * The shade each screen owns, permanently.
 *
 * All seven are greens now — olive for khata, leaf for the sale history, teal
 * for stock, deeper greens for billing, profit and the dashboard, and a quiet
 * grey-green for manage. A screen still never changes its own shade, so colour
 * goes on meaning a PLACE; it simply stopped meaning a different hue.
 *
 * These are token suffixes, so a name here must match a `--tone-` and `--ink-`
 * pair in tokens.css. Renaming the tones without renaming these silently paints every
 * tab with an undefined variable, which is exactly what happened once.
 */
type ToneName =
  | 'billing' | 'inventory' | 'khata' | 'sales' | 'reports' | 'dashboard' | 'manage';

const TAB_TONE: Record<string, ToneName> = {
  BILLING: 'billing',
  INVENTORY: 'inventory',
  KHATA: 'khata',
  SALES: 'sales',
  REPORTS: 'reports',
  DASHBOARD: 'dashboard',
  MANAGE: 'manage',
};

export function TopBar<T extends string>({
  online, sync, tabs, active, onSelect, shopName, line2, logoKey, staffName, staffRole,
  stores, currentStoreId, onSwitchStore, onSignOut,
}: Props<T>) {
  const [open, setOpen] = useState(false);
  /** The screen menu, on a phone. */
  const [menu, setMenu] = useState(false);
  const multi = stores.length > 1;
  /*
   * On a phone the bar keeps its two ends — who you are signed in as, and
   * whether the cloud has the shop — and gives everything else to the tabs,
   * which scroll. Nothing is removed that tells the owner something they
   * cannot find out another way.
   */
  const narrow = useNarrow();
  const syncWords = sync === 'saved' ? 'Saved to cloud'
    : sync === 'saving' ? 'Saving…'
    : sync === 'loading' ? 'Loading…'
    : sync === 'too-big' ? 'Too large to back up'
    : sync === 'limit' ? 'Daily bill limit reached'
    : sync === 'lapsed' ? 'Subscription ended'
    : sync === 'conflict' ? 'Merging changes…'
    : sync === 'error' ? 'Not saved'
    : online ? 'Not saved' : 'Offline · will upload';
  return (
    <header
      className="glass glass-refract"
      style={{
        height: narrow ? 54 : 60, flexShrink: 0, display: 'flex', alignItems: 'center',
        gap: narrow ? 8 : 18, padding: narrow ? '0 10px' : '0 20px',
        /*
         * position + z-index are load-bearing, not decoration.
         *
         * `backdrop-filter` makes this header a stacking context, so the store
         * menu's own z-index only ranks it INSIDE the header. The header itself
         * was static/auto and painted in flow order, which put the screen content
         * that follows it on top — the menu opened behind the search bar every
         * time. Lifting the whole header lifts everything it contains.
         */
        position: 'relative', zIndex: 30,
      }}
    >
      {/*
        On a phone the shop mark IS the menu — which store, who is signed in,
        whether the cloud has the shop, and the way out. A 375px bar cannot
        carry those as four separate controls and still leave room to move
        between screens, and they are all the same question: this shop, me.
      */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: narrow ? 7 : 10, flexShrink: 0, minWidth: 0,
        ...(narrow ? { position: 'relative' } : {}),
      }}>
        {narrow ? (
          <button
            onClick={() => setOpen((v) => !v)}
            aria-label="Shop, store and sign out"
            aria-expanded={open}
            style={{
              display: 'flex', alignItems: 'center', gap: 7, padding: '3px 6px 3px 3px',
              borderRadius: 'var(--r-ctl)', background: open ? 'var(--fill)' : 'transparent',
            }}
          >
            {logoKey !== null ? (
              <B2Image keyId={logoKey} alt="Shop logo" style={{ width: 30, height: 30, borderRadius: 'var(--r-ctl)' }} />
            ) : (
              <div style={{
                width: 30, height: 30, borderRadius: 'var(--r-ctl)', background: 'var(--brand)', color: '#fff',
                display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
              }}>
                <IconShop />
              </div>
            )}
            {/*
              The dot rides on the mark rather than sitting in its own chip:
              green and you can ignore it, anything else and it is the first
              thing you tap. The words are in the menu below.
            */}
            <span style={{
              position: 'absolute', left: 26, top: 4, width: 9, height: 9, borderRadius: '50%',
              border: '2px solid var(--bg)',
              background: sync === 'saved' ? 'var(--ok)'
                : sync === 'error' || sync === 'conflict' || sync === 'too-big' ? 'var(--danger)'
                : sync === 'lapsed' || sync === 'limit' ? 'var(--warn)'
                : sync === 'saving' || sync === 'loading' ? 'var(--brand)'
                : 'var(--faint)',
            }} />
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--faint)"
                 strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
                 style={{ transform: open ? 'rotate(180deg)' : 'none', flexShrink: 0 }}>
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        ) : logoKey !== null ? (
          <B2Image keyId={logoKey} alt="Shop logo" style={{ width: 30, height: 30, borderRadius: 'var(--r-ctl)' }} />
        ) : (
          <div style={{
            width: 30, height: 30, borderRadius: 'var(--r-ctl)', background: 'var(--brand)', color: '#fff',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <IconShop />
          </div>
        )}
        {narrow && open && (
          <>
            <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 39 }} />
            <div style={{
              position: 'absolute', top: 46, left: 0, zIndex: 41, minWidth: 230, maxWidth: '80vw',
              background: 'var(--surface-solid)', border: '1px solid var(--border)',
              borderRadius: 'var(--r-card)', boxShadow: 'var(--e-3)', overflow: 'hidden',
              maxHeight: '70vh', overflowY: 'auto',
            }}>
              <div style={{
                padding: '11px 14px', borderBottom: '1px solid var(--rule)',
                display: 'flex', flexDirection: 'column', gap: 2,
              }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>{shopName}</span>
                <span style={{ fontSize: 11, color: 'var(--faint)' }}>{staffName} · {staffRole}</span>
              </div>

              {/* Where "Saved to cloud" went. Off the bar, not out of the app —
                  a till that cannot tell you it is unsaved is a worse till. */}
              <div style={{
                padding: '9px 14px', borderBottom: '1px solid var(--rule)',
                display: 'flex', alignItems: 'center', gap: 8,
              }}>
                <span style={{
                  width: 7, height: 7, borderRadius: '50%', flexShrink: 0,
                  background: sync === 'saved' ? 'var(--ok)'
                    : sync === 'error' || sync === 'conflict' || sync === 'too-big' ? 'var(--danger)'
                    : sync === 'lapsed' || sync === 'limit' ? 'var(--warn)'
                    : sync === 'saving' || sync === 'loading' ? 'var(--brand)'
                    : 'var(--faint)',
                }} />
                <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>{syncWords}</span>
              </div>

              {multi && stores.map((st) => {
                const on = st.id === currentStoreId;
                return (
                  <button
                    key={st.id}
                    onClick={() => { onSwitchStore(st.id); setOpen(false); }}
                    style={{
                      display: 'flex', flexDirection: 'column', gap: 2, width: '100%',
                      padding: '11px 14px', textAlign: 'left',
                      borderBottom: '1px solid var(--rule)',
                      background: on ? 'var(--brand-soft)' : 'transparent',
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: on ? 600 : 500 }}>{st.name}</span>
                    <span style={{ fontSize: 10.5, color: 'var(--faint)' }}>
                      {on ? 'This counter' : 'Switch to this store'}
                    </span>
                  </button>
                );
              })}

              <button
                onClick={() => { setOpen(false); onSignOut(); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 9, width: '100%',
                  padding: '12px 14px', textAlign: 'left', fontSize: 13, fontWeight: 600,
                  color: 'var(--danger)',
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                     strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <path d="m16 17 5-5-5-5M21 12H9" />
                </svg>
                Sign out
              </button>
            </div>
          </>
        )}
        <div style={{ position: 'relative', display: narrow ? 'none' : 'block' }}>
          <button
            onClick={() => multi && setOpen((v) => !v)}
            aria-label={multi ? 'Switch store' : undefined}
            style={{
              display: 'flex', alignItems: 'center', gap: 7, padding: multi ? '3px 8px 3px 4px' : 0,
              borderRadius: 'var(--r-ctl)', cursor: multi ? 'pointer' : 'default',
              background: open ? 'var(--fill)' : 'transparent',
            }}
          >
            <span style={{
              display: 'flex', flexDirection: 'column', gap: 1, textAlign: 'left',
              minWidth: 0, maxWidth: narrow ? 92 : undefined,
            }}>
              <span style={{
                fontSize: 13, fontWeight: 600, letterSpacing: '-0.01em',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {shopName}
              </span>
              {/* The second line is the first thing to go: it names a counter,
                  which the owner standing at it already knows. */}
              {!narrow && <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>{line2}</span>}
            </span>
            {multi && (
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--faint)"
                   strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m6 9 6 6 6-6" />
              </svg>
            )}
          </button>

          {open && multi && (
            <div style={{
              position: 'absolute', top: 44, left: 0, zIndex: 40, minWidth: 260,
              background: 'var(--surface-solid)', border: '1px solid var(--border)',
              borderRadius: 'var(--r-card)', boxShadow: 'var(--e-3)', overflow: 'hidden',
            }}>
              {stores.map((st) => {
                const on = st.id === currentStoreId;
                return (
                  <button
                    key={st.id}
                    onClick={() => { onSwitchStore(st.id); setOpen(false); }}
                    style={{
                      display: 'flex', flexDirection: 'column', gap: 2, width: '100%',
                      padding: '10px 14px', textAlign: 'left',
                      borderBottom: '1px solid var(--rule)',
                      background: on ? 'var(--brand-soft)' : 'transparent',
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: on ? 600 : 500 }}>{st.name}</span>
                    <span style={{ fontSize: 10.5, color: 'var(--faint)' }}>
                      {st.line2}
                      {st.sharesWith > 1 && ` · shares stock with ${st.sharesWith - 1} other`}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/*
        Eight screens will not fit across a phone at a size anyone can hit, and
        a strip that scrolls hides most of them behind a swipe nobody knows to
        make. So on a phone it is a menu: what you are looking at, and a list of
        everywhere else.
      */}
      {narrow ? (
        <div style={{ position: 'relative', flexGrow: 1, minWidth: 0 }}>
          <button
            onClick={() => setMenu((v) => !v)}
            aria-label="Choose a screen"
            aria-expanded={menu}
            style={{
              display: 'flex', alignItems: 'center', gap: 6, width: '100%',
              height: 'var(--h-sm)', padding: '0 10px', borderRadius: 'var(--r-ctl)',
              background: `var(--tone-${TAB_TONE[active] ?? 'billing'})`,
              color: `var(--ink-${TAB_TONE[active] ?? 'billing'})`,
              fontSize: 13, fontWeight: 600, boxShadow: 'var(--shadow-card)',
            }}
          >
            <span style={{
              flexGrow: 1, textAlign: 'left', overflow: 'hidden',
              textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>
              {tabs.find((t) => t.id === active)?.label ?? ''}
            </span>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
                 style={{ transform: menu ? 'rotate(180deg)' : 'none', flexShrink: 0 }}>
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>

          {menu && (
            <>
              {/* Tapping anywhere else closes it, which is what a phone menu does. */}
              <div
                onClick={() => setMenu(false)}
                style={{ position: 'fixed', inset: 0, zIndex: 39 }}
              />
              <div style={{
                position: 'absolute', top: 'calc(var(--h-sm) + 6px)', left: 0, right: 0, zIndex: 41,
                background: 'var(--surface-solid)', border: '1px solid var(--border)',
                borderRadius: 'var(--r-card)', boxShadow: 'var(--e-3)', overflow: 'hidden',
                // Nine screens on a phone held in landscape is taller than the
                // screen, so the menu scrolls rather than running off the end.
                maxHeight: 'min(70vh, 460px)', overflowY: 'auto',
              }}>
                {tabs.map((t) => {
                  const on = t.id === active;
                  const tone = TAB_TONE[t.id] ?? 'billing';
                  return (
                    <button
                      key={t.id}
                      onClick={() => { onSelect(t.id); setMenu(false); }}
                      aria-current={on ? 'page' : undefined}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 9, width: '100%',
                        padding: '12px 14px', textAlign: 'left', fontSize: 13.5,
                        fontWeight: on ? 600 : 500,
                        color: 'var(--text)',
                        background: on ? `var(--tone-${tone})` : 'transparent',
                        borderBottom: '1px solid var(--rule)',
                      }}
                    >
                      {/* The screen's own colour, kept as a mark so the menu
                          reads the same way the tabs did. */}
                      <span style={{
                        width: 8, height: 8, borderRadius: 999, flexShrink: 0,
                        background: `var(--ink-${tone})`,
                      }} />
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      ) : (
        <nav style={{ display: 'flex', gap: 2, background: 'var(--fill)', padding: 2, borderRadius: 10 }}>
          {tabs.map((t) => {
            const on = t.id === active;
            const tone = TAB_TONE[t.id] ?? 'billing';
            return (
              <button
                key={t.id}
                onClick={() => onSelect(t.id)}
                aria-current={on ? 'page' : undefined}
                style={{
                  fontSize: 12.5, fontWeight: on ? 600 : 500,
                  // A tab keeps its tone whether or not it is the one you are on:
                  // selected fills with it, unselected writes in its ink. That is
                  // what lets colour mean a place rather than mean "selected".
                  color: `var(--ink-${tone})`,
                  background: on ? `var(--tone-${tone})` : 'transparent',
                  padding: '6px 14px', borderRadius: 'var(--r-ctl)',
                  boxShadow: on ? 'var(--shadow-card)' : 'none',
                  whiteSpace: 'nowrap', flexShrink: 0,
                }}
              >
                {t.label}
              </button>
            );
          })}
        </nav>
      )}

      {/* The tabs take the slack on a phone, so the spacer gives up its own. */}
      {!narrow && <div style={{ flexGrow: 1 }} />}


      {/* Offline is an ordinary state at a counter, never a red error. */}
      <div style={{
        display: narrow ? 'none' : 'flex', alignItems: 'center', gap: 6, flexShrink: 0,
        padding: '5px 10px',
        borderRadius: 'var(--r-chip)', background: 'var(--fill)', border: '1px solid var(--fill-strong)',
      }}>
        <span style={{
          width: 6, height: 6, borderRadius: '50%',
          background: sync === 'saved' ? 'var(--ok)'
            : sync === 'error' || sync === 'conflict' || sync === 'too-big' ? 'var(--danger)'
            : sync === 'lapsed' ? 'var(--warn)'
            : sync === 'limit' ? 'var(--warn)'
            : sync === 'saving' || sync === 'loading' ? 'var(--brand)'
            : 'var(--faint)',
        }} />
        {!narrow && (
          <span style={{ fontSize: 11.5, color: '#4d5c6b', fontWeight: 500 }}>{syncWords}</span>
        )}
      </div>

      {/* Who is signed in, and the way out — both live in the shop menu on a
          phone, so the bar keeps its width for moving between screens. */}
      <div style={{ display: narrow ? 'none' : 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        <div
          style={{
            width: 28, height: 28, borderRadius: '50%', background: 'var(--accent-soft)', color: 'var(--brand)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 600,
            flexShrink: 0,
          }}
        >
          {staffName.split(' ').map((w) => w[0]).slice(0, 2).join('') || '?'}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <span style={{ fontSize: 11.5, fontWeight: 500 }}>{staffName}</span>
          <span style={{ fontSize: 10, color: 'var(--faint)' }}>{staffRole}</span>
        </div>
        <button
          onClick={onSignOut}
          aria-label="Sign out"
          title="Sign out"
          style={{
            marginLeft: 4, width: 30, height: 30, borderRadius: 'var(--r-ctl)', flexShrink: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--faint)',
          }}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
            <path d="m16 17 5-5-5-5M21 12H9" />
          </svg>
        </button>
      </div>
    </header>
  );
}
