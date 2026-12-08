import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { amountInWords, paise } from '../src/money.js';

const words = (p: bigint) => amountInWords(paise(p));

describe('amountInWords', () => {
  it('writes a plain bill', () => {
    expect(words(30_900n)).toBe('Rupees Three Hundred Nine Only');
  });

  it('adds paise when there are any', () => {
    expect(words(30_950n)).toBe('Rupees Three Hundred Nine and Fifty Paise Only');
    expect(words(1_05n)).toBe('Rupees One and Five Paise Only');
  });

  it('says zero rather than nothing', () => {
    expect(words(0n)).toBe('Rupees Zero Only');
  });

  it('writes an amount under a rupee as paise alone', () => {
    // "Rupees Zero and Five Paise" is not how anybody says it.
    expect(words(5n)).toBe('Five Paise Only');
  });

  it('uses lakh and crore, never million', () => {
    expect(words(1_00_000_00n)).toBe('Rupees One Lakh Only');
    expect(words(1_00_00_000_00n)).toBe('Rupees One Crore Only');
    expect(words(12_34_56_789_00n))
      .toBe('Rupees Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine Only');
    expect(words(12_34_56_789_00n)).not.toMatch(/million|billion/i);
  });

  it('spells out a crore count above ninety-nine', () => {
    expect(words(1_500_00_00_000_00n)).toBe('Rupees One Thousand Five Hundred Crore Only');
  });

  it('gets the awkward numbers right', () => {
    expect(words(11_00n)).toBe('Rupees Eleven Only');
    expect(words(20_00n)).toBe('Rupees Twenty Only');
    expect(words(100_00n)).toBe('Rupees One Hundred Only');
    expect(words(1_001_00n)).toBe('Rupees One Thousand One Only');
    expect(words(1_10_000_00n)).toBe('Rupees One Lakh Ten Thousand Only');
    expect(words(99_99_99_999_99n))
      .toBe('Rupees Ninety Nine Crore Ninety Nine Lakh Ninety Nine Thousand Nine Hundred Ninety Nine and Ninety Nine Paise Only');
  });

  it('marks a negative amount', () => {
    expect(words(-5_00n)).toBe('Minus Rupees Five Only');
  });

  it('renders a round thousand without inventing a conjunction', () => {
    // These are the cases the property below used to fail on — because
    // "Thousand" ENDS IN "and", so a plain substring search for "and Only"
    // matched "Thous|and Only|", and "and and" matched "Thous|and and| Eighty".
    // The output was right all along; the matcher was wrong, and it only tripped
    // on round thousands, so it hid behind whichever seed fast-check drew.
    expect(words(1_000_00n)).toBe('Rupees One Thousand Only');
    expect(words(1_000_01n)).toBe('Rupees One Thousand and One Paise Only');
    expect(words(84_000_84n)).toBe('Rupees Eighty Four Thousand and Eighty Four Paise Only');
  });

  it('never produces a double space, a stray "and", or an empty phrase', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 15n }), (p) => {
        const w = words(p);
        expect(w).not.toMatch(/ {2}/);
        // \b so "and" inside a word — Thousand — is never read as the conjunction.
        expect(w).not.toMatch(/\band Only\b|\band\s+and\b|^ | $/);
        expect(w.endsWith(' Only')).toBe(true);
      }),
      // A round thousand turns up in about one random draw in a thousand, so the
      // default 100 runs let this pass most of the time. It cannot now.
      { numRuns: 2000 },
    );
  });
});
