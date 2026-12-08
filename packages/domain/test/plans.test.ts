import { describe, expect, it } from 'vitest';
import { PLANS, PLAN_BY_ID, planOf } from '../src/plans';

describe('plans', () => {
  it('sells the five agreed tiers in ascending allowance order', () => {
    expect(PLANS.map((p) => p.id)).toEqual([
      'starter', 'growth', 'pro', 'scale', 'unlimited',
    ]);
    // 10, not 100: the free tier is a demo, not a working shop. See plans.ts.
    expect(PLANS[0]!.dailyBillLimit).toBe(10);
    expect(PLANS[1]!.dailyBillLimit).toBe(500);
    expect(PLANS[2]!.dailyBillLimit).toBe(1000);
    expect(PLANS[3]!.dailyBillLimit).toBe(5000);
    expect(PLANS[4]!.dailyBillLimit).toBeNull();
  });

  it('prices the ladder in paise, and keeps free apart from unpriced', () => {
    // 0n is genuinely free; null means "not self-serve, talk to us". Collapsing
    // those two into one value is how a page ends up offering an enterprise tier
    // for nothing.
    expect(PLANS[0]!.pricePaise).toBe(0n);
    expect(PLANS[1]!.pricePaise).toBe(100_000n);   // ₹1,000
    expect(PLANS[2]!.pricePaise).toBe(190_000n);   // ₹1,900
    expect(PLANS[3]!.pricePaise).toBe(300_000n);   // ₹3,000
    expect(PLANS[4]!.pricePaise).toBeNull();
  });

  it('never prices a bigger allowance below a smaller one', () => {
    // The guard that actually matters: a shop must never pay more for less.
    const priced = PLANS.filter((p) => p.pricePaise !== null && p.dailyBillLimit !== null);
    for (let i = 1; i < priced.length; i += 1) {
      expect(priced[i]!.dailyBillLimit!).toBeGreaterThan(priced[i - 1]!.dailyBillLimit!);
      expect(priced[i]!.pricePaise!).toBeGreaterThan(priced[i - 1]!.pricePaise!);
    }
  });

  it('looks up by id and falls back to Starter for anything unknown', () => {
    expect(PLAN_BY_ID['pro']!.label).toBe('Pro');
    // The legacy 'free' placeholder, misspellings and nulls all resolve to the
    // entry tier — never a crash, never a silent unlimited.
    for (const id of [null, undefined, '', 'free', 'unlimitd', 'ENTERPRISE']) {
      expect(planOf(id).id).toBe('starter');
    }
  });

  it('round-trips known ids', () => {
    for (const p of PLANS) expect(planOf(p.id).id).toBe(p.id);
  });
});