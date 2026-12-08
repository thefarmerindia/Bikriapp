import { useEffect, useState } from 'react';
import { billingDayOf, todayBillingDay } from '@myshop/domain';
import { BillPanel } from './components/BillPanel';
import { PaymentSheet } from './components/PaymentSheet';
import { ProductGrid } from './components/ProductGrid';
import { TopBar } from './components/TopBar';
import { TotalsPanel } from './components/TotalsPanel';
import { Inventory } from './screens/Inventory';
import { Khata } from './screens/Khata';
import { Manage } from './screens/Manage';
import { Money } from './screens/Money';
import { Dashboard } from './screens/Dashboard';
import { Reports } from './screens/Reports';
import { Tools } from './screens/Tools';
import { PhoneBilling } from './components/PhoneBilling';
import { useNarrow } from './lib/viewport';
import { Sales } from './screens/Sales';
import { SignIn } from './screens/SignIn';
import { ApiError, api, getToken, setToken, type Caller } from './lib/api';
import { printInvoice, renderInvoiceHTML } from './lib/bill';
import { useApp } from './state/useApp';
import type { Permission } from './state/store';

type Screen = 'BILLING' | 'INVENTORY' | 'KHATA' | 'SALES' | 'REPORTS' | 'MONEY' | 'DASHBOARD' | 'TOOLS' | 'MANAGE';

/** `perm` gates the tab; a screen nobody can open should not offer a door. */
const TABS: readonly { id: Screen; label: string; perm?: Permission; multiStoreOnly?: boolean }[] = [
  { id: 'BILLING', label: 'Billing', perm: 'invoice.create' },
  { id: 'INVENTORY', label: 'Inventory' },
  { id: 'KHATA', label: 'Khata', perm: 'khata.view' },
  { id: 'SALES', label: 'Sale', perm: 'report.sales.view' },
  { id: 'REPORTS', label: 'Profit & loss', perm: 'report.pnl.view' },
  { id: 'MONEY', label: 'Money', perm: 'money.view' },
  // Appears only once there is a second store — a single-shop owner has nothing
  // to compare, and the group figures would just repeat the P&L screen.
  { id: 'DASHBOARD', label: 'Dashboard', perm: 'report.pnl.view', multiStoreOnly: true },
  // The jobs a shop does now and then. Kept out of the daily screens, which
  // have to stay readable at speed with a customer waiting.
  { id: 'TOOLS', label: 'Tools', perm: 'invoice.create' },
  { id: 'MANAGE', label: 'Manage' },
];

/**
 * The displacement map behind `.glass-refract`.
 *
 * Real Liquid Glass refracts — light bends at the pane's edge — and CSS has no
 * refraction of its own. An SVG filter used AS a backdrop-filter is the only way
 * to get it in a browser, and only Chromium accepts one (RESEARCH/007).
 *
 * The map is a gradient whose red and green channels encode how far to fetch each
 * pixel from: neutral grey in the middle means "no displacement", and the bright
 * and dark edges pull opposite ways, which bends the background outward at the
 * rim exactly as a lens does. It is rendered once, here, because a map that
 * changes size has to be rebuilt in full.
 */
function GlassFilter() {
  return (
    <svg aria-hidden="true" focusable="false" style={{ position: 'absolute', width: 0, height: 0 }}>
      <filter id="glass-refraction" x="0%" y="0%" width="100%" height="100%">
        <feImage
          href="data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='100' height='100'><defs><linearGradient id='x' x1='0' y1='0' x2='1' y2='0'><stop offset='0' stop-color='%23000'/><stop offset='0.5' stop-color='%23808080'/><stop offset='1' stop-color='%23fff'/></linearGradient><linearGradient id='y' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='%23000'/><stop offset='0.5' stop-color='%23808080'/><stop offset='1' stop-color='%23fff'/></linearGradient></defs><rect width='100' height='100' fill='url(%23x)'/><rect width='100' height='100' fill='url(%23y)' style='mix-blend-mode:screen;opacity:0.5'/></svg>"
          result="map"
          preserveAspectRatio="none"
        />
        <feDisplacementMap
          in="SourceGraphic"
          in2="map"
          scale="14"
          xChannelSelector="R"
          yChannelSelector="G"
        />
      </filter>
    </svg>
  );
}

/**
 * The session shell.
 *
 * `useApp` needs an organisation id, and hooks cannot be called conditionally, so
 * the signed-in shop is a separate component mounted only once a caller exists.
 * That also means switching accounts remounts everything — which is what we want,
 * since the local store is keyed per organisation.
 */
export default function App() {
  const [caller, setCaller] = useState<Caller | null>(null);
  const [checking, setChecking] = useState(true);

  // A token in storage is a claim, not proof — the server decides whether it is
  // still good. Revoking someone must take effect on their next load.
  useEffect(() => {
    if (getToken() === null) { setChecking(false); return; }
    void api.me()
      .then((r) => setCaller(r.user))
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) setToken(null);
        // A network failure is NOT a sign-out: the server being unreachable
        // should not throw a shop off its own till.
      })
      .finally(() => setChecking(false));
  }, []);

  const signOut = () => {
    void api.logout().catch(() => { /* revoke locally regardless */ });
    setToken(null);
    setCaller(null);
  };

  if (checking) {
    return (
      <div className="full-height" style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: 'var(--faint)', fontSize: 13,
      }}>
        Checking your session…
      </div>
    );
  }

  if (caller === null) return <SignIn onSignedIn={setCaller} />;
  return <Shop key={caller.orgId} caller={caller} onSignOut={signOut} />;
}

function Shop({ caller, onSignOut }: { readonly caller: Caller; readonly onSignOut: () => void }) {
  // The whole caller, not a hand-picked subset. Copying field by field is how
  // storeIds went missing and every cashier got access to every store.
  const app = useApp(caller);
  const [screen, setScreen] = useState<Screen>('BILLING');
  /** Phone-shaped window: whole screens change shape, not individual controls. */
  const narrow = useNarrow();
  const [paying, setPaying] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [online, setOnline] = useState(navigator.onLine);

  const tabs = TABS.filter(
    (t) => (t.perm === undefined || app.can(t.perm)) &&
           (t.multiStoreOnly !== true || app.stores.length > 1),
  );

  // If the signed-in person loses access to the open screen, move them somewhere
  // they can actually use rather than leaving a dead panel on screen.
  useEffect(() => {
    if (!tabs.some((t) => t.id === screen)) setScreen(tabs[0]?.id ?? 'MANAGE');
  }, [tabs, screen]);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'F4' && screen === 'BILLING' && app.bill.lines.length > 0) {
        e.preventDefault();
        // At zero remaining there is nothing to collect into — the server would
        // refuse (402) and the sale would just sit queued. Send them to the plan
        // screen instead of pretending otherwise.
        if (app.plan !== null && app.plan.dailyBillLimit !== null && app.plan.remaining === 0) {
          setScreen('MANAGE');
          return;
        }
        setPaying(true);
      }
      if (e.key === 'Escape' && !paying && document.activeElement?.tagName !== 'INPUT') {
        if (app.editing !== null) app.cancelEdit(); else app.clear();
      }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  });

  return (
    /*
     * data-module drives the whole palette. tokens.css redefines eight custom
     * properties per module and every screen follows, because the interface is
     * already written in terms of them rather than in literal colours.
     *
     * .app-ground paints the vivid multi-hue mesh this module maps to. It is the
     * content layer, it is opaque, and it is the only place colour spreads — the
     * glass chrome above it has no colour of its own and simply refracts this.
     */
    <div
      className="app-ground full-height"
      data-module={screen}
      style={{ display: 'flex', flexDirection: 'column' }}
    >
      <GlassFilter />
      <TopBar
        online={online}
        sync={app.sync}
        tabs={tabs}
        active={screen}
        onSelect={setScreen}
        shopName={app.store?.name ?? app.state.settings.shopName}
        line2={app.store?.line2 ?? app.state.settings.line2}
        stores={app.stores.filter((st) => st.active).map((st) => ({
          id: st.id, name: st.name, line2: st.line2,
          sharesWith: app.sharingLocation(st.stockLocationId).length,
        }))}
        currentStoreId={app.state.currentStoreId}
        onSwitchStore={app.switchStore}
        logoKey={app.state.settings.logoKey}
        staffName={caller.name}
        staffRole={caller.role}
        onSignOut={onSignOut}
      />

      {/*
        The plan's daily bill allowance. This is a business limit and it belongs
        on screen; the shop's FILE SIZE used to be warned about here too, and no
        longer is — history is moving out of the rewritten document, so there is
        no size for an owner to manage. See ARCHITECTURE §7c.
      */}
      {app.sync === 'lapsed' && (
        <div
          role="status"
          style={{
            flexShrink: 0, display: 'flex', alignItems: 'center', gap: 10,
            padding: '9px 20px', fontSize: 12.5, lineHeight: 1.5,
            background: 'var(--warn-bg)', borderBottom: '1px solid var(--warn-border)',
            color: '#8a5d09',
          }}
        >
          <strong style={{ fontWeight: 600 }}>Your subscription has ended.</strong>
          <span>
            {/*
              Said plainly, and without the word "midnight" — a daily allowance
              comes back on its own and this does not. What matters most to a
              shopkeeper reading this is that nothing has been taken away.
            */}
            Everything in your shop is safe and still open — you can read it, download it,
            and record payments customers make. New bills start again as soon as you renew.
          </span>
        </div>
      )}

      {app.sync === 'limit' && (
        <div
          role="status"
          style={{
            flexShrink: 0, display: 'flex', alignItems: 'center', gap: 10,
            padding: '9px 20px', fontSize: 12.5, lineHeight: 1.5,
            background: 'var(--warn-bg)', borderBottom: '1px solid var(--warn-border)',
            color: '#8a5d09',
          }}
        >
          <span>
            {(app.plan?.label ?? 'This') + ` plan's ${app.plan?.dailyBillLimit ?? 'daily'} bill allowance for today is used up. `}
            Nothing made since the stop is lost — it is saved on this device — and billing
            resumes at midnight, or right away with an upgrade.
          </span>
        </div>
      )}

      {/*
        Editing a bill is cancel-and-reissue, and the counter must never be in
        doubt about which it is doing — so while a bill is loaded for correction
        this sits above the till and says so.
      */}
      {/*
        Said once after a merge brought in another device's changes and had to
        set something aside. Nothing is lost — the other version is kept in
        Manage → Recovered — but the owner should know it happened.
      */}
      {app.mergeNotice !== null && (
        <div
          role="status"
          style={{
            flexShrink: 0, display: 'flex', alignItems: 'center', gap: 12,
            padding: '9px 20px', fontSize: 12.5, lineHeight: 1.5,
            background: 'var(--ok-bg)', borderBottom: '1px solid var(--ok-border)', color: 'var(--ok)',
          }}
        >
          <span style={{ flexGrow: 1 }}>{app.mergeNotice}</span>
          <button
            onClick={app.dismissMergeNotice}
            style={{
              height: 28, padding: '0 12px', borderRadius: 'var(--r-ctl)', flexShrink: 0,
              border: '1px solid var(--ok-border)', background: 'var(--surface)', color: 'var(--ok)',
              fontSize: 12, fontWeight: 600,
            }}
          >
            OK
          </button>
        </div>
      )}

      {screen === 'BILLING' && app.editing !== null && (
        <div
          role="status"
          style={{
            flexShrink: 0, display: 'flex', alignItems: 'center', gap: 12,
            padding: '9px 20px', fontSize: 12.5, lineHeight: 1.5,
            background: 'var(--warn-bg)', borderBottom: '1px solid var(--warn-border)', color: '#8a5d09',
          }}
        >
          <span style={{ flexGrow: 1 }}>
            <strong style={{ fontWeight: 600 }}>Editing bill {app.editing.invoiceNo}.</strong>{' '}
            Complete &amp; print cancels it and issues a corrected bill with a new number.
            The original stays in your sales, marked cancelled.
            {billingDayOf(app.editing.eventTime).slice(0, 7) !== todayBillingDay().slice(0, 7)
              && ' This bill is from an earlier month — it may already be in a filed GST return.'}
            {app.editError !== null && (
              <span style={{ display: 'block', color: 'var(--danger)', fontWeight: 600 }}>{app.editError}</span>
            )}
          </span>
          <button
            onClick={app.cancelEdit}
            style={{
              height: 28, padding: '0 12px', borderRadius: 'var(--r-ctl)', flexShrink: 0,
              border: '1px solid var(--warn-border)', background: 'var(--surface)', color: '#8a5d09',
              fontSize: 12, fontWeight: 600,
            }}
          >
            Stop editing
          </button>
        </div>
      )}

      {screen === 'BILLING' && (
        narrow ? (
          <PhoneBilling app={app} onPay={() => setPaying(true)} />
        ) : (
          <div style={{ flexGrow: 1, display: 'flex', minHeight: 0 }}>
            <ProductGrid app={app} />
            <BillPanel
              lines={app.bill.lines}
              unitCount={app.unitCount}
              onQty={app.setQty}
              onRemove={app.remove}
            />
            <TotalsPanel app={app} onPay={() => setPaying(true)} />
          </div>
        )
      )}

      {screen === 'INVENTORY' && <Inventory app={app} />}
      {screen === 'KHATA' && <Khata app={app} />}
      {screen === 'SALES' && <Sales app={app} onEdit={(inv) => { app.beginEdit(inv); setScreen('BILLING'); }} />}
      {screen === 'REPORTS' && <Reports app={app} />}
      {screen === 'MONEY' && <Money app={app} />}
      {screen === 'TOOLS' && <Tools app={app} />}
      {screen === 'DASHBOARD' && <Dashboard app={app} />}
      {screen === 'MANAGE' && <Manage app={app} />}

      {paying && (
        <PaymentSheet
          app={app}
          onClose={() => setPaying(false)}
          onDone={(invoice) => {
            setPaying(false);
            setToast(invoice.invoiceNo);
            window.setTimeout(() => setToast(null), 4000);
            // The button says "Complete & print", so it prints. It used to show
            // this toast and nothing else.
            const party = app.state.parties.find((p) => p.id === invoice.partyId) ?? null;
            printInvoice(
              renderInvoiceHTML(invoice, app.state.settings, party, caller.name),
              invoice.invoiceNo,
            );
          }}
        />
      )}

      {toast !== null && (
        <div
          role="status"
          style={{
            position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
            display: 'flex', alignItems: 'center', gap: 10, padding: '13px 20px',
            borderRadius: 'var(--r-card)', background: 'var(--ok)', color: '#fff', zIndex: 60,
            boxShadow: '0 8px 28px rgb(21 133 92 / 0.32)',
          }}
        >
          <span style={{ fontSize: 14, fontWeight: 600 }}>Bill {toast} saved</span>
          <span style={{ fontSize: 12.5, opacity: 0.9 }}>
            {online ? 'Synced' : 'Queued on this device'}
          </span>
        </div>
      )}
    </div>
  );
}
