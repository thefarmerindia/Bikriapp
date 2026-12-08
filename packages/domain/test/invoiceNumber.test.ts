import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { MAX_LENGTH, MAX_SEQ, finYearOf, formatInvoiceNumber, isRule46Compliant, validateSeries, DEVICE_LETTERS, nextDeviceLetter } from '../src/invoiceNumber.js';

const series = { prefix: 'APX', deviceCode: '2', finYear: '2627' };

describe('financial year', () => {
  it('runs April to March, not January to December', () => {
    expect(finYearOf(new Date('2026-04-01T00:00:00Z'))).toBe('2627');
    expect(finYearOf(new Date('2026-09-09T00:00:00Z'))).toBe('2627');
    expect(finYearOf(new Date('2027-03-31T23:59:59Z'))).toBe('2627');
    expect(finYearOf(new Date('2027-04-01T00:00:00Z'))).toBe('2728');
    expect(finYearOf(new Date('2026-03-31T00:00:00Z'))).toBe('2526');
  });
});

describe('formatInvoiceNumber', () => {
  it('produces the documented shape', () => {
    expect(formatInvoiceNumber(series, 123)).toBe('APX2/2627/00123');
    expect(formatInvoiceNumber(series, 1)).toBe('APX2/2627/00001');
    expect(formatInvoiceNumber(series, MAX_SEQ)).toBe('APX2/2627/99999');
  });

  it('never exceeds the sixteen characters Rule 46(b) allows', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Z]{1,3}$/),
        fc.stringMatching(/^[0-9]{1,2}$/),
        fc.integer({ min: 1, max: MAX_SEQ }),
        (prefix, deviceCode, seq) => {
          const cfg = { prefix, deviceCode, finYear: '2627' };
          if (validateSeries(cfg).length > 0) return true;
          const n = formatInvoiceNumber(cfg, seq);
          return n.length <= MAX_LENGTH && isRule46Compliant(n);
        },
      ),
    );
  });

  it('rejects a sequence outside the series', () => {
    expect(() => formatInvoiceNumber(series, 0)).toThrow(RangeError);
    expect(() => formatInvoiceNumber(series, MAX_SEQ + 1)).toThrow(RangeError);
    expect(() => formatInvoiceNumber(series, 1.5)).toThrow(RangeError);
  });

  it('refuses to format an invalid series rather than emit a bad number', () => {
    expect(() => formatInvoiceNumber({ ...series, prefix: 'TOOLONG' }, 1)).toThrow(RangeError);
  });
});

describe('validateSeries', () => {
  it('accepts a workable series', () => {
    expect(validateSeries(series)).toEqual([]);
    expect(validateSeries({ prefix: 'AB', deviceCode: '12', finYear: '2627' })).toEqual([]);
  });

  it('catches a series whose numbers would be too long', () => {
    // 3 + 2 + 11 = 16 fits; anything more does not.
    expect(validateSeries({ prefix: 'ABC', deviceCode: '12', finYear: '2627' })).toEqual([]);
    const tooLong = validateSeries({ prefix: 'ABCD', deviceCode: '12', finYear: '2627' });
    expect(tooLong.some((p) => p.includes('prefix must be 1-3'))).toBe(true);
  });

  it('reports each problem it finds', () => {
    expect(validateSeries({ prefix: '', deviceCode: '1', finYear: '2627' })[0]).toContain('prefix');
    expect(validateSeries({ prefix: 'A', deviceCode: '', finYear: '2627' })[0]).toContain('device');
    expect(validateSeries({ prefix: 'A', deviceCode: '1', finYear: '26' })[0]).toContain('financial year');
    expect(validateSeries({ prefix: 'A*', deviceCode: '1', finYear: '2627' }).join()).toContain("'-' and '/'");
    expect(validateSeries({ prefix: 'A', deviceCode: '*', finYear: '2627' }).join()).toContain("'-' and '/'");
  });
});

describe('isRule46Compliant', () => {
  it('allows only alphanumerics, hyphen and slash, within sixteen characters', () => {
    expect(isRule46Compliant('APX2/2627/00123')).toBe(true);
    expect(isRule46Compliant('INV-2026-000001')).toBe(true);
    expect(isRule46Compliant('A'.repeat(16))).toBe(true);
    expect(isRule46Compliant('A'.repeat(17))).toBe(false);
    expect(isRule46Compliant('')).toBe(false);
    expect(isRule46Compliant('INV#123')).toBe(false);
    expect(isRule46Compliant('INV 123')).toBe(false);
  });
});

describe('per-device series', () => {
  it('fits a device letter inside the 16 characters for the default series', () => {
    const n = formatInvoiceNumber({ prefix: 'SHR', deviceCode: '1A', finYear: '2627' }, 10);
    expect(n).toBe('SHR1A/2627/00010');
    expect(n.length).toBe(16);
  });

  it('refuses a series that a device letter would push past 16 characters', () => {
    // A 3-character prefix and 2-character counter leave no room for a letter.
    expect(validateSeries({ prefix: 'SHR', deviceCode: '12A', finYear: '2627' }).join(' '))
      .toMatch(/17-character numbers/);
  });

  it('accepts a 3-character device code when the prefix is short enough', () => {
    expect(validateSeries({ prefix: 'SH', deviceCode: '12A', finYear: '2627' })).toEqual([]);
  });

  it('never hands out I or O, which read as 1 and 0 on a printed bill', () => {
    expect(DEVICE_LETTERS).not.toMatch(/[IO]/);
    expect(new Set(DEVICE_LETTERS).size).toBe(DEVICE_LETTERS.length);
  });

  it('gives the first letter nobody holds, skipping gaps in order', () => {
    expect(nextDeviceLetter([])).toBe('A');
    expect(nextDeviceLetter(['A', 'B'])).toBe('C');
    expect(nextDeviceLetter(['B'])).toBe('A');
  });

  it('says so when every letter on a store is taken', () => {
    expect(nextDeviceLetter([...DEVICE_LETTERS])).toBeNull();
  });
});
