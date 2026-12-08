import { describe, expect, it } from 'vitest';
import { billingDayOf, countInvoicesOnDay, todayBillingDay } from '../src/billingDay';

describe('billingDayOf', () => {
  it('slices the day at Asia/Kolkata midnight, not UTC midnight', () => {
    // 23:59:59Z is 05:29 next day in India — still the earlier billing day.
    expect(billingDayOf('2026-06-15T18:29:59.000Z')).toBe('2026-06-15');
    // The instant India's date flips.
    expect(billingDayOf('2026-06-15T18:30:00.000Z')).toBe('2026-06-16');
    // Midday on the 16th, India.
    expect(billingDayOf('2026-06-16T06:30:00.000Z')).toBe('2026-06-16');
  });

  it('is a calendar day, not a rolling 24-hour window', () => {
    // 23:00 IST on the 15th and 01:00 IST on the 16th are DIFFERENT days even
    // though they are two hours apart.
    const lateNight = billingDayOf('2026-06-15T17:30:00.000Z'); // 23:00 IST
    const weeHours = billingDayOf('2026-06-15T19:30:00.000Z'); // 01:00 IST 16th
    expect(lateNight).not.toBe(weeHours);
  });

  it('returns "unknown" for garbage rather than throwing', () => {
    expect(billingDayOf('not-a-date')).toBe('unknown');
  });

  it('todayBillingDay matches billingDayOf(now)', () => {
    expect(todayBillingDay()).toBe(billingDayOf(new Date().toISOString()));
    expect(todayBillingDay()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('countInvoicesOnDay', () => {
  it('counts only invoices whose eventTime falls on the day', () => {
    const invoices: { eventTime?: string | undefined }[] = [
      { eventTime: '2026-06-15T18:25:00.000Z' }, // 23:55 IST 15th
      { eventTime: '2026-06-15T18:30:00.000Z' }, // 00:00 IST 16th
      { eventTime: '2026-06-16T07:00:00.000Z' }, // 12:30 IST 16th
      { eventTime: '2026-06-16T18:30:00.000Z' }, // 00:00 IST 17th
      { eventTime: undefined },
      { eventTime: 'garbage' },
    ];
    expect(countInvoicesOnDay(invoices, '2026-06-15')).toBe(1);
    expect(countInvoicesOnDay(invoices, '2026-06-16')).toBe(2);
    expect(countInvoicesOnDay(invoices, '2026-06-17')).toBe(1);
    expect(countInvoicesOnDay(invoices, '2026-06-14')).toBe(0);
  });

  it('is a pure filter — no eventTime contributes to no day', () => {
    const invoices: { eventTime?: string | undefined }[] = [{}, { eventTime: undefined }, { eventTime: '' }];
    expect(countInvoicesOnDay(invoices, todayBillingDay())).toBe(0);
  });
});