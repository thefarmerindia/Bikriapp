/**
 * The API client.
 *
 * Only authentication crosses the network today — billing, stock and reports all
 * still resolve locally, which is the offline-first promise (ADR-004). So a
 * dropped connection must never look like a broken app: it looks like "cannot
 * reach the server", and only sign-in is affected.
 */
/**
 * Where the API lives. Exported because it is the ONE definition: b2.ts used to
 * keep its own relative '/api', which worked in dev only because Vite proxies
 * that path. In production it resolved against the app's own host, hit nginx's
 * static file handler, and returned 405 Not Allowed on every image upload.
 */
export const API_BASE = (import.meta.env['VITE_API_URL'] as string | undefined) ?? 'http://localhost:5070';
const BASE = API_BASE;

const TOKEN_KEY = 'myshop.token';

export interface Caller {
  readonly userId: string;
  readonly orgId: string;
  readonly shopName: string;
  readonly name: string;
  readonly email: string;
  readonly role: string;
  readonly permissions: readonly string[];
  readonly storeIds: readonly string[] | null;
  /** The org's current subscription tier id: starter, growth, pro, scale, unlimited. */
  readonly planId: string;
}

/** A person on this shop, as the server knows them. */
export interface ServerStaff {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  readonly role: string;
  /** What the shop calls this job. null when they never set one. */
  readonly title: string | null;
  readonly permissions: readonly string[];
  readonly storeIds: readonly string[] | null;
  readonly active: boolean;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: unknown = null) {
    super(message);
  }
}

/** Where the shop stands against its daily bill allowance. */
/**
 * What the server says about the subscription. `status` is DERIVED there from
 * the period end, never a stored label, so the client is reading what is true
 * now rather than what a row last recorded.
 */
export interface SubscriptionState {
  readonly planId: string;
  readonly status: 'active' | 'past_due' | 'lapsed' | 'cancelled';
  readonly currentPeriodEnd: string | null;
  /** Negative once the period has passed. Null when nothing expires. */
  readonly daysRemaining: number | null;
  readonly mayAddBills: boolean;
  readonly graceDays: number;
}

export interface PlanUsage {
  readonly planId: string;
  readonly label: string;
  /** null = no ceiling (unlimited). */
  readonly dailyBillLimit: number | null;
  /** Invoices created today, Asia/Kolkata time. */
  readonly usedToday: number;
  /** null when dailyBillLimit is null. */
  readonly remaining: number | null;
}

export interface Plan {
  readonly id: string;
  readonly label: string;
  readonly dailyBillLimit: number | null;
  /** Paise as a decimal string — money is never a float over the wire. null = not for sale yet. */
  readonly pricePaise: string | null;
}

/** What the server returns for the shop document, always in this shape. */
export interface StateReply {
  readonly state: unknown;
  /** The revision of what was read. Send it back to save safely. */
  readonly rev: string;
  /** Size of the stored document. The shop is one file, so this is a real limit. */
  readonly bytes?: number;
  /** True with months of headroom left, not at the wall. */
  readonly nearLimit?: boolean;
  /** The tier this shop is on, and today's usage against it. */
  readonly plan: PlanUsage;
}

export interface SaveReply {
  readonly ok: boolean;
  readonly savedAt: string;
  /** The revision the save produced — the base for the next one. */
  readonly rev: string;
  readonly bytes?: number;
  readonly nearLimit?: boolean;
  readonly plan: PlanUsage;
}

/** Set once at sign-in and read on every request. Cleared on sign-out. */
export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  try {
    if (token === null) localStorage.removeItem(TOKEN_KEY);
    else localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* private mode: the session simply will not survive a reload */
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(token !== null ? { authorization: `Bearer ${token}` } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    // Distinguished from an HTTP error on purpose: "the server said no" and
    // "there is no server" need different words on screen.
    throw new ApiError('Cannot reach the server. Is the API running on port 5070?', 0);
  }

  const text = await res.text();
  const body: unknown = text === '' ? {} : JSON.parse(text);
  if (!res.ok) {
    const message = typeof body === 'object' && body !== null && 'error' in body
      ? String((body as { error: unknown }).error)
      : `Request failed (${res.status})`;
    // A rejected save carries the winning document with it, so the caller can
    // show what it lost the race to instead of guessing.
    throw new ApiError(message, res.status, body);
  }
  return body as T;
}

export const api = {
  signup: (input: { shopName: string; ownerName: string; email: string; password: string; code: string }) =>
    request<{ token: string; user: Caller }>('/api/auth/signup', {
      method: 'POST', body: JSON.stringify(input),
    }),

  login: (input: { email: string; password: string }) =>
    request<{ token: string; user: Caller }>('/api/auth/login', {
      method: 'POST', body: JSON.stringify(input),
    }),

  /** A spent code for `email` is the proof of inbox ownership; sets a new password and signs in. */
  resetPassword: (input: { email: string; code: string; password: string }) =>
    request<{ token: string; user: Caller }>('/api/auth/reset-password', {
      method: 'POST', body: JSON.stringify(input),
    }),

  me: () => request<{ user: Caller }>('/api/auth/me'),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  /* ---- sign-in by email code ---- */

  /**
   * Asks for a one-time code. The response never says whether an account
   * exists — only which inbox it went to (`emailMasked`). `devCode` is set
   * ONLY when the API runs in dev mode and there is no real mailbox.
   */
  requestOtp: (email: string) =>
    request<{ ok: boolean; emailMasked: string; devCode: string | null }>('/api/otp/request', {
      method: 'POST', body: JSON.stringify({ email }),
    }),

  /** The whole shop, one document in the owner's cloud folder. */
  getState: () => request<StateReply>('/api/state'),

  /**
   * Saves the shop, but only over the revision this device last read.
   *
   * The revision is not optional politeness: without it the server cannot tell a
   * legitimate save from one device blindly flattening another's work, and it
   * accepts both. A sale rung up on the counter vanished that way.
   *
   * 402 means today's bill allowance is spent. The document is untouched; the
   * caller must keep it local and surface the upgrade path.
   */
  /** The cloud's revision alone — cheap enough to ask every few seconds. */
  getRev: () => request<{ readonly rev: string }>('/api/state/rev'),

  /** Keep a copy of this device's shop on the server before a merge. Never overwrites. */
  stash: (state: unknown) =>
    request<{ readonly ok: boolean; readonly key: string }>('/api/state/stash', {
      method: 'POST', body: JSON.stringify(state),
    }),

  putState: (state: unknown, rev: string) =>
    request<SaveReply>('/api/state', {
      method: 'PUT', body: JSON.stringify(state), headers: { 'if-match': rev },
    }),

  /* ---- subscription: what this shop may bill, and how to grow it ---- */

  getPlan: () => request<{ plan: PlanUsage; plans: readonly Plan[] }>('/api/plan'),

  /** Owner only. Takes effect on the next save. */
  upgradePlan: (planId: string) =>
    request<{ ok: boolean; planId: string }>('/api/plan', {
      method: 'POST', body: JSON.stringify({ planId }),
    }),

  /* ---- staff: real accounts on the server, not a local list ---- */

  listStaff: () => request<{ staff: readonly ServerStaff[] }>('/api/staff'),

  addStaff: (input: {
    name: string; email: string; password: string; role: string;
    /** The shop's own word for the job. Grants nothing; `role` does that. */
    title: string | null;
    storeIds: readonly string[] | null; permissions: readonly string[];
    /** Six digits from the email, proving the address is real and readable. */
    code: string;
  }) => request<{ userId: string }>('/api/staff', { method: 'POST', body: JSON.stringify(input) }),

  updateStaff: (userId: string, patch: {
    role?: string; title?: string | null; storeIds?: readonly string[] | null;
    permissions?: readonly string[]; active?: boolean;
  }) => request<{ userId: string }>(`/api/staff/${encodeURIComponent(userId)}`, {
    method: 'PATCH', body: JSON.stringify(patch),
  }),
};
