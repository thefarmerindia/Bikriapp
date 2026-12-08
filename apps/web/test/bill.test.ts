import { describe, expect, it } from 'vitest';
import { renderInvoiceHTML } from '../src/lib/bill';
import { DEFAULT_LISTS, type Party, type SavedInvoice, type ShopSettings } from '../src/state/store';

const settings: ShopSettings = {
  shopName: 'Sharma General Store', line2: 'Kirana', address: 'Shop 12, Laxmi Market\nPune',
  gstin: '27ABCDE1234F1Z5', stateCode: '27-Maharashtra', prefix: 'SHR', deviceCode: '1',
  defaultPriceMode: 'INCLUSIVE', lists: DEFAULT_LISTS, logoKey: null,
};

const line = (over: Partial<SavedInvoice['lines'][number]> = {}): SavedInvoice['lines'][number] => ({
  itemId: 'i-1', name: 'Aashirvaad Atta 5kg', sku: 'ATT-5K', qty: 1, rateBp: 500,
  tier: 'RETAIL', unitPricePaise: '9000', discountPaise: '0', taxablePaise: '8571',
  taxPaise: '429', grossPaise: '9000', costPaise: '6000', hsn: '1101', ...over,
});

const bill = (over: Partial<SavedInvoice> = {}): SavedInvoice => ({
  id: 'inv-1', invoiceNo: 'SHR1/2627/00007', seq: 7, storeId: 'st1',
  // 20:15 UTC on the 2nd is 01:45 on the 3rd in Kolkata.
  eventTime: '2026-03-02T20:15:00.000Z',
  mode: 'INCLUSIVE', partyId: null, staffId: 'u-1', staffName: 'Ramesh',
  lines: [line()],
  subtotalPaise: '9000', discountPaise: '0', taxablePaise: '8571', taxPaise: '429',
  roundOffPaise: '0', totalPaise: '9000',
  tenders: [{ method: 'CASH', amountPaise: '9000' }], onCredit: false,
  ...over,
});

const html = (inv: SavedInvoice = bill(), party: Party | null = null, viewer = 'Someone Else') =>
  renderInvoiceHTML(inv, settings, party, viewer);

/** The same bill from a shop that has changed one setting. */
const withSettings = (over: Partial<ShopSettings>, inv: SavedInvoice = bill()) =>
  renderInvoiceHTML(inv, { ...settings, ...over }, null, 'Someone Else');

const doc = (h: string) => new DOMParser().parseFromString(h, 'text/html');

describe('the page', () => {
  it('is A4', () => {
    expect(html()).toMatch(/@page\s*\{\s*size:\s*A4/);
    expect(html()).not.toMatch(/size:\s*A5/);
  });

  it('never pins anything to the page with position: fixed', () => {
    // The old footer was fixed in print and got stamped over the line items
    // on every page of a long bill.
    expect(html()).not.toMatch(/position:\s*fixed/);
  });

  it('does not carry the grand total on a background colour', () => {
    // Browsers drop backgrounds when printing by default. The old total was
    // white text on a dark fill, and printed white on white.
    const style = doc(html()).querySelector('style')?.textContent ?? '';
    const grand = style.match(/\.totals \.grand \{([^}]*)\}/)?.[1] ?? '';
    expect(grand).not.toBe('');
    expect(grand).not.toMatch(/background/);
    expect(style).not.toMatch(/color:\s*#fff\b/);
  });

  it('repeats the column headings on every page of a long bill', () => {
    expect(html()).toMatch(/table\.items thead \{ display: table-header-group; \}/);
    const many = bill({ lines: Array.from({ length: 60 }, (_, i) => line({ itemId: `i-${i}` })) });
    expect(doc(html(many)).querySelectorAll('table.items tbody tr')).toHaveLength(60);
  });

  it('names the file after the bill, since Chrome uses the title for the PDF', () => {
    expect(doc(html()).title).toBe('SHR1/2627/00007');
  });
});

describe('what the bill says', () => {
  it('writes the total in words', () => {
    expect(html()).toContain('Rupees Ninety Only');
  });

  it('leaves the HSN column off, which is what the counter asked for', () => {
    expect(doc(html()).querySelector('table.items thead')?.textContent).not.toContain('HSN');
  });

  it('prints it for a shop whose accountant wants it — Rule 46, A-016', () => {
    const on = withSettings({ showHsn: true });
    expect(doc(on).querySelector('table.items thead')?.textContent).toContain('HSN');
    expect(on).toContain('1101');
  });

  it('leaves the column out when no line has one, rather than printing a blank column', () => {
    const noHsn = bill({ lines: [line({ hsn: undefined })] });
    const out = withSettings({ showHsn: true }, noHsn);
    expect(doc(out).querySelector('table.items thead')?.textContent).not.toContain('HSN');
  });

  it('names who BILLED it, not whoever is reprinting it', () => {
    const out = html(bill({ staffName: 'Ramesh' }), null, 'The Owner');
    expect(out).toContain('Ramesh');
    expect(out).not.toContain('The Owner');
  });

  it('dates the bill by the shop’s clock', () => {
    // 01:45 IST on 3 March, however the reprinting machine is set.
    expect(doc(html()).querySelector('dl.kv')?.textContent).toContain('03 Mar 2026');
  });

  it('gives the date and not the minute', () => {
    // A bill timed to the minute invites an argument about when it was handed
    // over. The time is still on the record — the sale list shows it.
    const kv = doc(html()).querySelector('dl.kv')?.textContent ?? '';
    expect(kv).not.toContain('Time');
    expect(kv).not.toMatch(/\d{1,2}:\d{2}/);
  });

  it('leaves the signatory line blank for a pen when nobody has signed', () => {
    const sign = doc(html()).querySelector('.sign');
    expect(sign?.textContent).toContain('Authorised signatory');
    expect(sign?.querySelector('img')).toBeNull();
    expect(sign?.className).not.toContain('signed');
  });

  it('prints the biller’s signature over that line when there is one', () => {
    const ink = 'data:image/png;base64,iVBORw0KGgo=';
    const out = renderInvoiceHTML(bill(), settings, null, 'Someone Else', undefined, { signature: ink });
    const sign = doc(out).querySelector('.sign');
    expect(sign?.className).toContain('signed');
    expect(sign?.querySelector('img')?.getAttribute('src')).toBe(ink);
    // The caption stays: it is what a tax invoice is expected to say.
    expect(sign?.textContent).toContain('Authorised signatory');
  });

  it('splits the tax into CGST and SGST that add back to the stored tax', () => {
    const out = html(bill({ lines: [line({ taxPaise: '429' })], taxPaise: '429' }));
    // 429 paise halves to 2.15 + 2.14, never 2.15 + 2.15.
    expect(out).toContain('2.15');
    expect(out).toContain('2.14');
  });

  it('marks the copy for the recipient on a tax invoice', () => {
    expect(html()).toContain('Original for recipient');
    expect(html()).toContain('Tax Invoice');
  });

  it('prints the customer and their address when there is one', () => {
    const ram: Party = {
      id: 'p-1', name: 'Ramesh Traders', phone: '+91 98765 43210', isWholesale: false,
      address: 'Shop 8, Laxmi Market', note: 'never printed',
    };
    const out = html(bill({ partyId: 'p-1' }), ram);
    expect(out).toContain('Ramesh Traders');
    expect(out).toContain('Shop 8, Laxmi Market');
    // The shop's private note about a customer is not the customer's business.
    expect(out).not.toContain('never printed');
  });

  it('says a credit sale went to the khata', () => {
    const credit = bill({ onCredit: true, tenders: [{ method: 'CREDIT', amountPaise: '9000' }] });
    expect(html(credit)).toContain('Udhar (khata)');
    expect(html(credit)).toContain('added to the customer');
  });

  it('shows round-off with its sign', () => {
    expect(html(bill({ roundOffPaise: '-40', totalPaise: '9000' }))).toContain('−0.40');
    expect(html(bill({ roundOffPaise: '35', totalPaise: '9000' }))).toContain('+0.35');
  });
});

describe('a shop that is not GST-registered', () => {
  const plain = bill({ mode: 'NONTAX', taxPaise: '0', taxablePaise: '9000', lines: [line({ rateBp: 0, taxPaise: '0', taxablePaise: '9000' })] });

  it('issues a Bill, not a Tax Invoice', () => {
    const out = html(plain);
    expect(out).toContain('>Bill<');
    expect(out).not.toContain('Tax Invoice');
    expect(out).not.toContain('Original for recipient');
  });

  it('prints no tax table and no GST columns', () => {
    const d = doc(html(plain));
    expect(d.querySelector('table.gst')).toBeNull();
    expect(d.querySelector('table.items thead')?.textContent).not.toMatch(/GST|Taxable|HSN/);
  });
});

describe('safety', () => {
  it('escapes anything a shopkeeper typed', () => {
    const out = html(bill({ lines: [line({ name: '<script>alert(1)</script>' })] }));
    expect(out).not.toContain('<script>alert(1)</script>');
    expect(out).toContain('&lt;script&gt;');
  });
});

describe('an edited bill', () => {
  const cancellation = {
    id: 'c-1', invoiceId: 'inv-1', invoiceNo: 'SHR1/2627/00007',
    replacedById: 'inv-2', replacedByNo: 'SHR1/2627/00008',
    reason: 'Edited', at: '2026-03-03T10:00:00.000Z', staffId: 'u-2', staffName: 'Owner',
  };

  it('prints CANCELLED and what replaced it on the original', () => {
    const out = renderInvoiceHTML(bill(), settings, null, 'x', cancellation);
    expect(out).toContain('>Cancelled<');
    expect(out).toContain('Replaced by SHR1/2627/00008');
  });

  it('carries the stamp in border and type, never a background the printer would drop', () => {
    const style = doc(renderInvoiceHTML(bill(), settings, null, 'x', cancellation)).querySelector('style')?.textContent ?? '';
    const stamp = style.match(/\.doc \.stamp \{([^}]*)\}/)?.[1] ?? '';
    expect(stamp).toMatch(/border/);
    expect(stamp).not.toMatch(/background/);
  });

  it('prints the corrected bill as an ordinary bill', () => {
    // The customer at the counter is handed a bill, not a revision notice. The
    // link is on the record and on the cancelled original, not on this paper.
    // A different number from this bill's own, or the assertion proves nothing.
    const revised = bill({ replaces: { id: 'inv-0', invoiceNo: 'SHR1/2627/00006' } });
    expect(html(revised)).not.toContain('Revised bill');
    expect(html(revised)).not.toContain('SHR1/2627/00006');
    expect(html(revised)).not.toContain('>Cancelled<');
  });

  it('is the same paper as an ordinary bill, but for its own number', () => {
    const plain = html();
    const revised = html(bill({ replaces: { id: 'inv-0', invoiceNo: 'SHR1/2627/00006' } }));
    expect(revised).toBe(plain);
  });

  it('prints neither mark on an ordinary bill', () => {
    expect(html()).not.toContain('>Cancelled<');
    expect(html()).not.toContain('Revised bill');
  });
});
