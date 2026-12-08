import { describe, expect, it } from 'vitest';
import { milliunits, paise, rupees } from '../src/money.js';
import { resolvePrice, type TierInputs } from '../src/pricing.js';

const base: TierInputs = {
  retailPrice: rupees(215),
  wholesalePrice: rupees(195),
  wholesaleMinQty: milliunits(6),
  quantity: milliunits(1),
  partyIsWholesale: false,
};

describe('resolvePrice', () => {
  it('defaults to retail', () => {
    expect(resolvePrice(base)).toEqual({ tier: 'RETAIL', unitPrice: rupees(215), listPrice: rupees(215) });
  });

  it('applies wholesale automatically for a wholesale customer', () => {
    const r = resolvePrice({ ...base, partyIsWholesale: true });
    expect(r.tier).toBe('WHOLESALE');
    expect(r.unitPrice).toBe(rupees(195));
  });

  it('applies wholesale automatically once the quantity break is met', () => {
    expect(resolvePrice({ ...base, quantity: milliunits(5) }).tier).toBe('RETAIL');
    expect(resolvePrice({ ...base, quantity: milliunits(6) }).tier).toBe('WHOLESALE');
    expect(resolvePrice({ ...base, quantity: milliunits(7) }).tier).toBe('WHOLESALE');
  });

  it('honours a manual wholesale selection', () => {
    expect(resolvePrice({ ...base, manualWholesale: true }).tier).toBe('WHOLESALE');
  });

  it('falls through to retail when the item has no wholesale rate — never blocks a sale', () => {
    const noWholesale = { ...base, wholesalePrice: null };
    expect(resolvePrice({ ...noWholesale, partyIsWholesale: true }).tier).toBe('RETAIL');
    expect(resolvePrice({ ...noWholesale, manualWholesale: true }).unitPrice).toBe(rupees(215));
    expect(resolvePrice({ ...noWholesale, quantity: milliunits(50) }).tier).toBe('RETAIL');
  });

  it('ignores the quantity break when none is configured', () => {
    expect(resolvePrice({ ...base, wholesaleMinQty: null, quantity: milliunits(500) }).tier).toBe('RETAIL');
  });

  it('an override wins over every tier but still records the list price it displaced', () => {
    const r = resolvePrice({ ...base, partyIsWholesale: true, overridePrice: rupees(180) });
    expect(r.tier).toBe('OVERRIDE');
    expect(r.unitPrice).toBe(rupees(180));
    // The gap between these two is what makes an override visible in reporting.
    expect(r.listPrice).toBe(rupees(195));
  });

  it('treats a null override as absent', () => {
    expect(resolvePrice({ ...base, overridePrice: null }).tier).toBe('RETAIL');
    expect(resolvePrice({ ...base, overridePrice: paise(0n) }).tier).toBe('OVERRIDE');
  });
});
