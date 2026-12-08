import { useEffect, useState } from 'react';
import { ApiError, api, setToken, type Caller } from '../lib/api';
import { IconInfo, IconShop } from '../components/Icons';

type Mode = 'SIGN_IN' | 'SIGN_UP';

/** Who is at the keyboard. Decides whether opening a shop is even offered. */
type Who = 'OWNER' | 'EMPLOYEE' | null;

/**
 * Asks who is signing in before offering anything.
 *
 * Staff get sign-in ONLY. An employee who taps "New shop" does not join their
 * employer — signup creates a brand new organisation, and they end up alone in
 * an empty shop wondering where the stock went, while the owner wonders why the
 * login they made is unused. The account they need already exists; it is made
 * for them under Manage → Staff.
 *
 * Owners get both tabs: sign in, or open a shop.
 *
 * Nothing here is a security boundary. Both roles hit the same endpoint and the
 * server decides what a session may do. This only stops a foreseeable mistake.
 *
 * In dev mode the API has no real mailbox, so it prints the code to the
 * console AND hands it back in the response (`devCode`) — the whole flow is
 * exercisable end to end. That field never exists outside dev.
 */
export function SignIn({ onSignedIn }: { readonly onSignedIn: (caller: Caller) => void }) {
  const [who, setWho] = useState<Who>(null);
  const [mode, setMode] = useState<Mode>('SIGN_IN');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [shopName, setShopName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  // Signup walks: details -> code-sent -> password chosen.
  const [signupStage, setSignupStage] = useState<'details' | 'code'>('details');

  // Sign-in panel: sign in with a password, or recover one (email OTP proves
  // the inbox, then a new password is set and the user is signed in).
  const [signInPanel, setSignInPanel] = useState<'password' | 'reset'>('password');
  const [resetStage, setResetStage] = useState<'send' | 'code'>('send');

  const switchMode = (m: Mode) => {
    setMode(m); setError(null); setCode(''); setDevCode(null);
    setSignupStage('details'); setSignInPanel('password'); setResetStage('send');
  };

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = mode === 'SIGN_IN'
        ? await api.login({ email, password })
        : await api.signup({ shopName, ownerName, email, password, code });
      setToken(out.token);
      onSignedIn(out.user);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const sendCode = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await api.requestOtp(email.trim());
      setDevCode(out.devCode);
      if (mode === 'SIGN_UP') setSignupStage('code');
      else setResetStage('code');
      setCooldown(60);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await api.resetPassword({ email: email.trim(), code: code.trim(), password });
      setToken(out.token);
      onSignedIn(out.user);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const looksLikeEmail = email.trim().includes('@') && email.trim().length > 3;
  const showCodeLine = mode === 'SIGN_UP' && signupStage === 'code'
    || mode === 'SIGN_IN' && signInPanel === 'reset' && resetStage === 'code';
  const showSignupDetails = mode === 'SIGN_UP' && signupStage === 'details';
  const resetting = mode === 'SIGN_IN' && signInPanel === 'reset';
  const inSignature = resetting
    ? resetStage === 'send'
      ? looksLikeEmail && !busy
      : code.trim().length === 6 && password.length >= 8 && !busy
    : mode === 'SIGN_IN'
      ? looksLikeEmail && password !== '' && !busy
      : showSignupDetails
        ? looksLikeEmail && shopName.trim() !== '' && ownerName.trim() !== '' && !busy
        : code.trim().length === 6 && password.length >= 8 && !busy;

  // One button, several jobs — its label says what it will do next.
  const primary = () => {
    void (resetting
      ? (resetStage === 'send' ? sendCode() : submitReset())
      : mode === 'SIGN_IN'
        ? submit()
        : (signupStage === 'details' ? sendCode() : submit()));
  };

  const primaryLabel = busy
    ? 'Just a moment…'
    : resetting ? (resetStage === 'send' ? 'Send me a code' : 'Reset and sign in')
      : mode === 'SIGN_UP' ? (signupStage === 'details' ? 'Send me a code' : 'Create my shop')
        : 'Sign in';

  return (
    <div className="full-height" style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      /*
       * The login screen sits outside any data-module, so --brand falls to the :root
       * BLUE accent (#0b6bf5). We must override --brand itself — overriding --accent
       * is useless because --brand: var(--accent) is computed at :root, not here.
       * Green is the billing shade from the module palette.
       */
      background: 'linear-gradient(160deg,var(--tone-sales) 0%,var(--accent-soft) 48%,var(--tone-billing) 100%)',
      // The card is the screen on a phone, so the gradient border around it
      // becomes a thin frame rather than a fifth of the width.
      padding: 'var(--pad-screen)',
      '--brand': '#0f6b46', '--brand-hover': '#0c5738',
      '--accent-soft': '#e6f5ec', '--accent-line': '#c3e5d3',
    } as React.CSSProperties}>
      <div style={{
        display: 'flex', alignItems: 'stretch', borderRadius: 'var(--r-sheet)',
        overflow: 'hidden', boxShadow: 'var(--e-3)', maxWidth: '100%',
        border: '1px solid var(--border)',
      }}>
      {/*
        The shopfront. Decoration with a job: this is the first screen anyone
        sees, and a lone form on a gradient says nothing about what the product
        is for. Drawn rather than photographed — it stays crisp at any size,
        weighs nothing, and cannot show a shop that is not the customer's.

        Hidden below 820px, where the form should have the whole screen.
      */}
      <div className="signin-art" style={{
        width: 300, flexShrink: 0, position: 'relative', overflow: 'hidden',
        background: 'linear-gradient(165deg,#0f6b46 0%,#0a5236 55%,#08402b 100%)',
        padding: '30px 28px', display: 'flex', flexDirection: 'column',
        justifyContent: 'space-between', color: '#fff',
      }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, zIndex: 1 }}>
          <span style={{ fontSize: 22, fontWeight: 600, letterSpacing: '-0.03em', lineHeight: 1.22 }}>
            Your shop,<br />running beautifully.
          </span>
          <span style={{ fontSize: 12.5, color: '#b9dccb', lineHeight: 1.55 }}>
            Billing, stock, udhaar and profit — and it keeps selling when the
            internet drops.
          </span>
        </div>

        <Shopfront />

        <div style={{ display: 'flex', flexDirection: 'column', gap: 7, zIndex: 1 }}>
          {['Works without internet', 'Your cashier never sees cost', 'Free to start'].map((t) => (
            <span key={t} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#d6ebe0' }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#7fd4aa"
                   strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12.5 10 17.5 19 7" />
              </svg>
              {t}
            </span>
          ))}
        </div>
      </div>

      <div style={{
        width: 400, maxWidth: '100%', background: 'var(--surface)',
        padding: 'clamp(18px, 6vw, 28px)',
        display: 'flex', flexDirection: 'column', gap: 16,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
          <span style={{
            width: 38, height: 38, borderRadius: 'var(--r-btn)', background: 'var(--brand)',
            color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <IconShop />
          </span>
          <span style={{ display: 'flex', flexDirection: 'column' }}>
            <span style={{ fontSize: 17, fontWeight: 600, letterSpacing: '-0.02em' }}>BikriApp</span>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              {who === null ? 'Who is signing in?'
                : mode === 'SIGN_UP' ? 'Open a new shop' : 'Sign in to your shop'}
            </span>
          </span>
        </div>

        {/*
          The gate. Until someone says who they are, no form is shown at all —
          an employee who never sees "New shop" cannot accidentally open one.
        */}
        {who === null && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <RoleButton
              title="I work at a shop"
              detail="Sign in with the email your owner set up for you"
              onClick={() => { setWho('EMPLOYEE'); setMode('SIGN_IN'); setError(null); }}
            />
            <RoleButton
              title="I own the shop"
              detail="Sign in, or open a new shop"
              onClick={() => { setWho('OWNER'); setMode('SIGN_IN'); setError(null); }}
            />
          </div>
        )}

        {/* Staff never see "New shop" — see the note at the top of this file. */}
        {who === 'OWNER' && (
        <div style={{ display: 'flex', gap: 2, background: 'var(--fill)', padding: 2, borderRadius: 'var(--r-btn)' }}>
          {(['SIGN_IN', 'SIGN_UP'] as const).map((m) => {
            const on = m === mode;
            return (
              <button
                key={m}
                onClick={() => switchMode(m)}
                style={{
                  flexGrow: 1, fontSize: 12.5, fontWeight: on ? 600 : 500, padding: '7px 12px',
                  borderRadius: 'var(--r-ctl)', color: on ? 'var(--text)' : 'var(--muted)',
                  background: on ? 'var(--surface)' : 'transparent',
                  boxShadow: on ? 'var(--e-1)' : 'none',
                }}
              >
                {m === 'SIGN_UP' ? 'New shop' : 'Sign in'}
              </button>
            );
          })}
        </div>
        )}

        {who !== null && showSignupDetails && (
          <>
            <Field label="Shop name">
              <input style={input} value={shopName} onChange={(e) => setShopName(e.target.value)}
                     placeholder="Sharma Kirana Store" />
            </Field>
            <Field label="Your name">
              <input style={input} value={ownerName} onChange={(e) => setOwnerName(e.target.value)}
                     placeholder="Anil Sharma" />
            </Field>
          </>
        )}

        {who !== null && (
        <>
        <Field label="Email">
          <input
            style={input} type="email" value={email} autoComplete="username"
            onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com"
            onKeyDown={(e) => e.key === 'Enter' && inSignature && !busy && primary()}
          />
        </Field>

        {showCodeLine && (
          <>
            <Field label="The 6-digit code">
              <input
                style={{ ...input, letterSpacing: '0.5em', fontWeight: 600, textAlign: 'center' }}
                value={code} inputMode="numeric" autoComplete="one-time-code"
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                onKeyDown={(e) => e.key === 'Enter' && inSignature && !busy && primary()}
              />
            </Field>
            {devCode !== null && (
              <div style={{
                fontSize: 12.5, color: 'var(--muted)', background: 'var(--fill)',
                border: '1px dashed var(--fill-strong)', borderRadius: 'var(--r-ctl)',
                padding: '9px 12px', lineHeight: 1.5,
              }}>
                Dev mode only — the code is <b className="num">{devCode}</b>. It was not really
                emailed. This box never appears outside a dev API.
              </div>
            )}
            <button
              onClick={() => void sendCode()}
              disabled={cooldown > 0 || busy}
              style={{
                fontSize: 12, color: cooldown > 0 ? 'var(--faint)' : 'var(--brand)',
                background: 'transparent', border: 'none', cursor: cooldown > 0 ? 'not-allowed' : 'pointer',
                textAlign: 'left', padding: 0, alignSelf: 'flex-start',
              }}
            >
              {cooldown > 0 ? `You can ask for another in ${cooldown}s` : 'Send a new code'}
            </button>
          </>
        )}

        {mode === 'SIGN_IN' && signInPanel === 'password' ? (
          <>
            <Field label="Password">
              <input
                style={input} type="password" value={password} autoComplete="current-password"
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && inSignature && !busy && primary()}
              />
            </Field>
            <button
              onClick={() => { setSignInPanel('reset'); setResetStage('send'); setError(null); }}
              style={{
                fontSize: 12, color: 'var(--brand)', background: 'transparent', border: 'none',
                cursor: 'pointer', textAlign: 'left', padding: 0, marginTop: -8, alignSelf: 'flex-start',
              }}
            >
              Forgot password?
            </button>
          </>
        ) : resetting ? (
          <>
            {resetStage === 'code' && (
              <Field label="New password (8 characters or more)">
                <input
                  style={input} type="password" value={password} autoComplete="new-password"
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && inSignature && !busy && primary()}
                />
              </Field>
            )}
            <button
              onClick={() => { setSignInPanel('password'); setResetStage('send'); setCode(''); setDevCode(null); setPassword(''); setError(null); }}
              style={{
                fontSize: 12, color: 'var(--brand)', background: 'transparent', border: 'none',
                cursor: 'pointer', textAlign: 'left', padding: 0, marginTop: -8, alignSelf: 'flex-start',
              }}
            >
              Back to sign in
            </button>
          </>
        ) : mode === 'SIGN_UP' && signupStage === 'code' ? (
          <Field label="Password (8 characters or more)">
            <input
              style={input} type="password" value={password} autoComplete="new-password"
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && inSignature && !busy && primary()}
            />
          </Field>
        ) : null}

        {error !== null && (
          <div style={{
            fontSize: 12.5, color: '#8a5d09', background: 'var(--warn-bg)',
            border: '1px solid var(--warn-border)', borderRadius: 'var(--r-ctl)',
            padding: '10px 12px', lineHeight: 1.5,
          }}>
            {error}
          </div>
        )}

        <button
          onClick={() => primary()}
          disabled={!inSignature}
          style={{
            height: 'var(--h-xl)', borderRadius: 'var(--r-btn)',
            background: inSignature ? 'var(--brand)' : 'var(--disabled)', color: '#fff',
            fontSize: 15, fontWeight: 600, cursor: inSignature ? 'pointer' : 'not-allowed',
          }}
        >
          {primaryLabel}
        </button>

        <div style={{ display: 'flex', gap: 8, color: 'var(--faint)' }}>
          <IconInfo />
          <span style={{ fontSize: 11, lineHeight: 1.5 }}>
            {mode === 'SIGN_UP'
              ? 'A code is emailed to that address, and the shop is only created once it is entered. Only these things are asked — GSTIN and address come later, and many small shops are not registered at all.'
              : who === 'EMPLOYEE'
                ? 'Use the email your owner set up for you. No login yet? Ask them to add you under Manage → Staff — opening a shop here would create a different one, not join theirs.'
                : 'Staff sign in with their own email — never a shared login, or the audit trail says only "the shop".'}
          </span>
        </div>

        {/* A way back out of the wrong door. */}
        <button
          onClick={() => { setWho(null); setMode('SIGN_IN'); setError(null); }}
          style={{
            fontSize: 11.5, color: 'var(--muted)', alignSelf: 'center',
            textDecoration: 'underline', padding: 2,
          }}
        >
          Not you? Choose again
        </button>
        </>
        )}
      </div>
      </div>
    </div>
  );
}

/**
 * One of the two choices on the gate. A button, not a radio: choosing is the
 * action, so there is nothing to confirm afterwards.
 */
function RoleButton({ title, detail, onClick }: {
  readonly title: string; readonly detail: string; readonly onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      style={{
        display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 3,
        padding: '14px 16px', textAlign: 'left', width: '100%',
        border: '1px solid var(--border)', borderRadius: 'var(--r-btn)',
        background: 'var(--surface)', boxShadow: 'var(--e-1)',
      }}
      onMouseEnter={(e) => { e.currentTarget.style.borderColor = 'var(--brand)'; }}
      onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'var(--border)'; }}
    >
      <span style={{ fontSize: 14, fontWeight: 600 }}>{title}</span>
      <span style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.45 }}>{detail}</span>
    </button>
  );
}

/**
 * A kirana shopfront, drawn in SVG.
 *
 * Deliberately not a photograph: an illustration stays sharp on any screen, adds
 * nothing to the bundle worth measuring, and never shows a shop that looks
 * nothing like the person signing up. The awning stripes and the shuttered
 * neighbour are the details that make it read as an Indian street rather than
 * stock clip-art.
 *
 * aria-hidden — it says nothing the words beside it do not.
 */
function Shopfront() {
  return (
    <svg
      viewBox="0 0 260 150"
      aria-hidden="true"
      style={{ width: '100%', height: 'auto', margin: '18px 0', zIndex: 1 }}
    >
      {/* the street */}
      <rect x="0" y="132" width="260" height="2" fill="#0b4a32" />

      {/* neighbour, shutter down — a street, not a single shop */}
      <rect x="6" y="62" width="46" height="70" rx="2" fill="#0a4530" />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <rect key={i} x="9" y={70 + i * 10} width="40" height="5" rx="1.5" fill="#0d5a3d" />
      ))}

      {/* the shop */}
      <rect x="60" y="44" width="140" height="88" rx="3" fill="#106045" />
      <rect x="60" y="44" width="140" height="88" rx="3" fill="none" stroke="#1c7d5b" strokeWidth="1.5" />

      {/* awning */}
      <path d="M54 44 h152 l-10 20 H64 Z" fill="#e8b04b" />
      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <path key={i} d={`M${68 + i * 20} 44 l-6 20 h10 l6 -20 Z`} fill="#c8442f" opacity="0.92" />
      ))}

      {/* signboard */}
      <rect x="76" y="70" width="108" height="17" rx="2.5" fill="#0a4530" />
      <rect x="82" y="76" width="52" height="4" rx="2" fill="#7fd4aa" />
      <rect x="139" y="76" width="24" height="4" rx="2" fill="#4f9e7c" />

      {/* window, with jars on the shelf */}
      <rect x="76" y="94" width="60" height="34" rx="2" fill="#0c5138" />
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={81 + i * 14} y={99} width="10" height="12" rx="2" fill="#e8b04b" opacity={0.55 + i * 0.12} />
      ))}
      <rect x="79" y="115" width="54" height="2" rx="1" fill="#1c7d5b" />
      {[0, 1, 2].map((i) => (
        <rect key={i} x={83 + i * 18} y={119} width="12" height="7" rx="1.5" fill="#7fd4aa" opacity="0.6" />
      ))}

      {/* doorway, lit from inside */}
      <rect x="146" y="92" width="38" height="40" rx="2" fill="#f3e2b8" opacity="0.16" />
      <rect x="146" y="92" width="38" height="40" rx="2" fill="none" stroke="#1c7d5b" strokeWidth="1.5" />
      <circle cx="152" cy="112" r="1.6" fill="#e8b04b" />

      {/* the weighing scale on the counter — the one object every kirana has */}
      <g transform="translate(206 104)">
        <rect x="0" y="26" width="30" height="3" rx="1.5" fill="#1c7d5b" />
        <rect x="13.5" y="8" width="3" height="19" rx="1.5" fill="#1c7d5b" />
        <rect x="4" y="5" width="22" height="2.5" rx="1.25" fill="#7fd4aa" />
        <path d="M4 7 q5 7 10 0" fill="none" stroke="#7fd4aa" strokeWidth="1.4" />
        <path d="M16 7 q5 7 10 0" fill="none" stroke="#7fd4aa" strokeWidth="1.4" />
      </g>
    </svg>
  );
}

const input: React.CSSProperties = {
  width: '100%', height: 'var(--h-lg)', padding: '0 12px', borderRadius: 'var(--r-ctl)',
  border: '1px solid var(--border)', background: 'var(--surface)', outline: 'none', fontSize: 14,
};

function Field({ label, children }: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <span style={{ fontSize: 11.5, color: 'var(--faint)', fontWeight: 500, letterSpacing: '0.03em' }}>
        {label}
      </span>
      {children}
    </label>
  );
}