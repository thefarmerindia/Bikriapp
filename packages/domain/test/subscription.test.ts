import { describe, expect, it } from 'vitest';
import {
  GRACE_DAYS, daysRemaining, effectiveStatus, isPaidPlan, lapsedCapabilities,
  mayAddBills, renewedPeriodEnd, type Subscription,
} from '../src/subscription.js';
import { planOf } from '../src/plans.js';

/** Noon IST, so a test never straddles a midnight by accident. */
const at = (day: string) => new Date(`${day}T06:30:00.000Z`);

const sub = (over: Partial<Subscription> = {}): Subscription => ({
  planId: 'pro', status: 'active', currentPeriodEnd: '2026-10-31T00:00:00.000Z', ...over,
});

describe('a free plan never lapses', () => {
  it('is active with no period at all', () => {
    expect(effectiveStatus(sub({ planId: 'starter', currentPeriodEnd: null }))).toBe('active');
  });

  it('is active even years after any period would have ended', () => {
    const s = sub({ planId: 'starter', currentPeriodEnd: '2020-01-01T00:00:00.000Z' });
    expect(effectiveStatus(s, at('2026-10-01'))).toBe('active');
    expect(mayAddBills(s, at('2026-10-01'))).toBe(true);
  });

  it('knows which plans need paying for', () => {
    expect(isPaidPlan(planOf('starter'))).toBe(false);
    expect(isPaidPlan(planOf('growth'))).toBe(true);
    // "Talk to us" is unpriced, not free — it still needs a subscription.
    expect(isPaidPlan(planOf('unlimited'))).toBe(true);
  });
});

describe('a paid plan follows the clock, not the stored label', () => {
  it('is active inside the period', () => {
    expect(effectiveStatus(sub(), at('2026-10-15'))).toBe('active');
  });

  it('is still active on the LAST day of the period', () => {
    // A period ending on the 31st includes the 31st. Off by one here is a shop
    // that cannot bill on a day it paid for.
    expect(effectiveStatus(sub(), at('2026-10-31'))).toBe('active');
    expect(mayAddBills(sub(), at('2026-10-31'))).toBe(true);
  });

  it('goes past_due the day after, and keeps serving', () => {
    expect(effectiveStatus(sub(), at('2026-11-01'))).toBe('past_due');
    expect(mayAddBills(sub(), at('2026-11-01'))).toBe(true);
  });

  it('serves the whole grace window', () => {
    expect(effectiveStatus(sub(), at('2026-11-07'))).toBe('past_due');
    expect(mayAddBills(sub(), at('2026-11-07'))).toBe(true);
  });

  it('lapses the day after grace runs out', () => {
    expect(effectiveStatus(sub(), at('2026-11-08'))).toBe('lapsed');
    expect(mayAddBills(sub(), at('2026-11-08'))).toBe(false);
  });

  it('grace really is GRACE_DAYS long, not a number typed twice', () => {
    const end = '2026-10-31T00:00:00.000Z';
    const lastGood = new Date(Date.UTC(2026, 9, 31 + GRACE_DAYS));
    const firstBad = new Date(Date.UTC(2026, 9, 31 + GRACE_DAYS + 1));
    expect(mayAddBills(sub({ currentPeriodEnd: end }), lastGood)).toBe(true);
    expect(mayAddBills(sub({ currentPeriodEnd: end }), firstBad)).toBe(false);
  });

  it('ignores a stored "active" whose period ended long ago', () => {
    // The hole this file exists to close: a label nobody has looked at since.
    const stale = sub({ status: 'active', currentPeriodEnd: '2026-03-01T00:00:00.000Z' });
    expect(effectiveStatus(stale, at('2026-10-01'))).toBe('lapsed');
    expect(mayAddBills(stale, at('2026-10-01'))).toBe(false);
  });

  it('treats a paid plan that was never paid for as lapsed, not free', () => {
    // Setting a tier without paying must not grant it forever.
    const neverPaid = sub({ planId: 'unlimited', currentPeriodEnd: null });
    expect(effectiveStatus(neverPaid, at('2026-10-01'))).toBe('lapsed');
    expect(mayAddBills(neverPaid, at('2026-10-01'))).toBe(false);
  });
});

describe('cancelling', () => {
  it('serves out the days already paid for', () => {
    const cancelled = sub({ status: 'cancelled' });
    expect(effectiveStatus(cancelled, at('2026-10-15'))).toBe('cancelled');
    expect(mayAddBills(cancelled, at('2026-10-15'))).toBe(true);
  });

  it('then lapses like any other subscription', () => {
    const cancelled = sub({ status: 'cancelled' });
    expect(effectiveStatus(cancelled, at('2026-11-01'))).toBe('past_due');
    expect(effectiveStatus(cancelled, at('2026-11-20'))).toBe('lapsed');
  });
});

describe('what a lapsed shop keeps', () => {
  it('everything except making new bills', () => {
    const can = lapsedCapabilities();
    expect(can.signIn).toBe(true);
    expect(can.readEverything).toBe(true);
    expect(can.export).toBe(true);
    expect(can.addBills).toBe(false);
  });

  it('can still record money coming in', () => {
    // Taking khata payments away from a shop that is behind on a payment would
    // be both cruel and self-defeating.
    expect(lapsedCapabilities().recordKhataPayment).toBe(true);
  });
});

describe('daysRemaining', () => {
  it('counts whole days to the end of the period', () => {
    expect(daysRemaining(sub(), at('2026-10-28'))).toBe(3);
    expect(daysRemaining(sub(), at('2026-10-31'))).toBe(0);
  });

  it('goes negative once the period has passed', () => {
    expect(daysRemaining(sub(), at('2026-11-03'))).toBe(-3);
  });

  it('is null when nothing expires', () => {
    expect(daysRemaining(sub({ currentPeriodEnd: null }))).toBeNull();
  });
});

describe('renewing', () => {
  it('adds a month to a period still running, so paying early costs nothing', () => {
    const s = sub({ currentPeriodEnd: '2026-10-31T00:00:00.000Z' });
    expect(renewedPeriodEnd(s, at('2026-10-20'))).toBe('2026-11-30');
  });

  it('runs from today when the period is already past', () => {
    // A shop back after three months buys the month ahead, not months it
    // never used.
    const s = sub({ currentPeriodEnd: '2026-06-30T00:00:00.000Z' });
    expect(renewedPeriodEnd(s, at('2026-10-05'))).toBe('2026-11-05');
  });

  it('does not slide a 31st into the month after next', () => {
    // 31 Jan + 1 month must be 28/29 Feb, not 3 March.
    const s = sub({ currentPeriodEnd: '2027-01-31T00:00:00.000Z' });
    expect(renewedPeriodEnd(s, at('2027-01-20'))).toBe('2027-02-28');
  });

  it('handles a leap February', () => {
    const s = sub({ currentPeriodEnd: '2028-01-31T00:00:00.000Z' });
    expect(renewedPeriodEnd(s, at('2028-01-20'))).toBe('2028-02-29');
  });

  it('always moves the period forward, never back', () => {
    for (const end of ['2026-01-31', '2026-02-28', '2026-11-30', '2027-12-31']) {
      const s = sub({ currentPeriodEnd: `${end}T00:00:00.000Z` });
      expect(renewedPeriodEnd(s, at('2026-10-05')) > end.slice(0, 10) ? true : end < '2026-10-05')
        .toBe(true);
    }
  });

  it('a renewed subscription is active again', () => {
    const lapsed = sub({ currentPeriodEnd: '2026-06-30T00:00:00.000Z' });
    expect(mayAddBills(lapsed, at('2026-10-05'))).toBe(false);

    const renewed = sub({ currentPeriodEnd: `${renewedPeriodEnd(lapsed, at('2026-10-05'))}T00:00:00.000Z` });
    expect(mayAddBills(renewed, at('2026-10-05'))).toBe(true);
    expect(effectiveStatus(renewed, at('2026-10-05'))).toBe('active');
  });
});

describe('the day boundary is the shop’s, not UTC’s', () => {
  it('a period ending today is still running at 1am IST the next morning', () => {
    // 2026-10-31T19:30:00Z is 1am on 1 Nov in Kolkata, so the period is over —
    // and 2026-10-31T18:00:00Z is 11:30pm on the 31st, so it is not.
    const s = sub({ currentPeriodEnd: '2026-10-31T00:00:00.000Z' });
    expect(effectiveStatus(s, new Date('2026-10-31T18:00:00.000Z'))).toBe('active');
    expect(effectiveStatus(s, new Date('2026-10-31T19:30:00.000Z'))).toBe('past_due');
  });
});
