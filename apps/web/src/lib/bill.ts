/**
 * The bill, as an A4 tax invoice.
 *
 * One document, generated from the SAVED invoice — never the live cart — and
 * used three ways: the on-screen view, print, and the PDF. The PDF is the
 * browser's own "Save as PDF" from that same print, so what is saved is exactly
 * what would have come out of the printer.
 *
 * It used to be an A5 layout that failed on paper three ways:
 *   - the grand total was white text on a dark fill. Browsers drop background
 *     colours when printing unless the user opts in, so the one number the
 *     customer needs printed white on white;
 *   - the footer was `position: fixed` in print, so on a bill longer than a
 *     page it was stamped over the line items on every page;
 *   - it was A5, and shops asked for A4.
 * So the rule now is that NOTHING is carried by a background. Rules and type
 * weight do all of it; `print-color-adjust` is set only as a courtesy.
 *
 * Every figure is the invoice's own stored integer-paise amount, except the
 * CGST/SGST split, recomputed per line through `splitHalf` so the halves sum
 * back exactly to the stored tax. The app is intra-state only, so every line is
 * CGST + SGST.
 *
 * The field set — an HSN column, "Original for recipient", place of supply —
 * follows CGST Rules 46 and 48 as secondary sources describe them. CBIC's own
 * pages fail TLS verification: see docs/ASSUMPTIONS.md A-003 and A-016.
 */
import { amountInWords, format, paise, splitHalf, type Paise } from '@myshop/domain';
import type { Cancellation, Party, SavedInvoice, ShopSettings } from '../state/store';

const TITLE: Record<SavedInvoice['mode'], string> = {
  INCLUSIVE: 'Tax Invoice',
  EXCLUSIVE: 'Tax Invoice',
  NONTAX: 'Bill',
};

const TENDER: Readonly<Record<string, string>> = {
  CASH: 'Cash', UPI: 'UPI', CARD: 'Card', CREDIT: 'Udhar (khata)', MARKETPLACE: 'Marketplace',
};

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** For text inside a CSS `content: "..."` string. */
function cssText(text: string): string {
  return text.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\r\n]+/g, ' ');
}

const rs = (p: Paise): string => format(p, { symbol: false });
const fromStr = (s: string): Paise => paise(BigInt(s));
const pct = (bp: number): string => `${bp / 100}%`;

/** Round-off can go either way, and the sign is the point of the line. */
function signed(p: Paise): string {
  return p < 0n ? `−${rs(paise(-p))}` : `+${rs(p)}`;
}

/**
 * The shop's clock, not whichever machine happens to be reprinting the bill.
 *
 * The date only. The bill used to carry the minute it was rung up, which a GST
 * invoice does not need and which a shop kept being asked about — a bill timed
 * 9:47pm on a day it was handed over at the counter earlier invites an argument
 * nobody wants to have. The time is still on the record: every invoice keeps
 * its `eventTime`, and the sale list shows it.
 */
function whenBilled(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric',
  });
}

const STYLE = `
  @page { size: A4; margin: 12mm 12mm 14mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html { background: #e4e8eb; }
  body {
    margin: 0; color: #111;
    font-family: "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    font-size: 9.5pt; line-height: 1.4;
  }
  .sheet {
    width: 210mm; min-height: 297mm; margin: 6mm auto; padding: 12mm;
    background: #fff; box-shadow: 0 1px 5px rgba(0, 0, 0, 0.18);
  }
  @media print {
    html { background: #fff; }
    .sheet { width: auto; min-height: 0; margin: 0; padding: 0; box-shadow: none; }
  }

  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .muted { color: #5c6670; }
  .strong { font-weight: 600; }

  .head {
    display: flex; justify-content: space-between; align-items: flex-start; gap: 10mm;
    padding-bottom: 4mm; border-bottom: 1.5pt solid #111;
  }
  .shop h1 { margin: 0 0 1mm; font-size: 17pt; line-height: 1.1; letter-spacing: -0.01em; }
  .shop .line2 { font-size: 9.5pt; margin-bottom: 1mm; }
  .shop .addr { font-size: 8.5pt; color: #333; white-space: pre-line; max-width: 100mm; }
  .shop .gstin { margin-top: 1.5mm; font-size: 8.5pt; font-weight: 600; }
  .doc { text-align: right; flex-shrink: 0; }
  .doc .title {
    display: inline-block; border: 1.2pt solid #111; padding: 1.5mm 4mm;
    font-size: 12pt; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase;
  }
  .doc .copy {
    margin-top: 1.5mm; font-size: 7pt; letter-spacing: 0.12em;
    text-transform: uppercase; color: #5c6670;
  }
  .doc .stamp {
    display: inline-block; margin-top: 2.5mm; padding: 1mm 3.5mm;
    border: 2pt solid #111; font-size: 12pt; font-weight: 800;
    letter-spacing: 0.22em; text-transform: uppercase; transform: rotate(-3deg);
  }
  .strip {
    margin-top: 3mm; border: 1pt solid #111; padding: 2mm 3mm;
    font-size: 8.5pt; font-weight: 600;
  }

  .band {
    display: grid; grid-template-columns: 1fr 1fr; margin-top: 4mm;
    border: 0.8pt solid #9aa3ab;
  }
  .band > div { padding: 2.5mm 3mm; }
  .band > div + div { border-left: 0.8pt solid #9aa3ab; }
  .lab {
    font-size: 7pt; letter-spacing: 0.1em; text-transform: uppercase;
    color: #5c6670; margin-bottom: 0.8mm;
  }
  .party { font-size: 10.5pt; font-weight: 600; }
  .party-addr { white-space: pre-line; font-size: 8.5pt; color: #333; }
  dl.kv {
    display: grid; grid-template-columns: 27mm 1fr; column-gap: 2mm; row-gap: 0.9mm;
    margin: 0; font-size: 9pt;
  }
  dl.kv dt { color: #5c6670; }
  dl.kv dd { margin: 0; font-weight: 500; }

  table { border-collapse: collapse; width: 100%; }
  table.items { margin-top: 4mm; }
  table.items thead { display: table-header-group; }
  table.items tfoot { display: table-row-group; }
  table.items th {
    font-size: 7.5pt; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase;
    color: #333; text-align: left; padding: 2mm 1.6mm;
    border-top: 1pt solid #111; border-bottom: 1pt solid #111;
  }
  table.items th.num { text-align: right; }
  table.items td {
    padding: 1.3mm 1.6mm; border-bottom: 0.5pt solid #c9d0d6;
    vertical-align: top; font-size: 9pt;
  }
  table.items tr { break-inside: avoid; page-break-inside: avoid; }
  table.items .sku { margin-left: 1.5mm; font-size: 7.5pt; color: #5c6670; white-space: nowrap; }
  table.items tfoot td { border-top: 1pt solid #111; border-bottom: none; font-weight: 600; }

  .after {
    display: grid; grid-template-columns: 1fr 68mm; gap: 8mm; margin-top: 5mm;
    break-inside: avoid; page-break-inside: avoid;
  }
  .words { font-size: 9pt; }
  .words .v { font-weight: 600; }
  table.gst { margin-top: 4mm; }
  table.gst th {
    font-size: 7pt; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase;
    color: #333; text-align: left; padding: 1.4mm; border-bottom: 0.8pt solid #111;
  }
  table.gst th.num { text-align: right; }
  table.gst td { font-size: 8.5pt; padding: 1.2mm 1.4mm; border-bottom: 0.5pt solid #dde2e6; }
  table.gst tr.sum td { border-top: 0.8pt solid #111; border-bottom: none; font-weight: 600; }
  .paid { margin-top: 4mm; font-size: 8.5pt; }

  .totals .row {
    display: flex; justify-content: space-between; gap: 4mm;
    padding: 1.3mm 0; border-bottom: 0.5pt solid #dde2e6; font-size: 9pt;
  }
  .totals .row.context { color: #5c6670; }
  .totals .grand {
    display: flex; justify-content: space-between; align-items: baseline; gap: 4mm;
    margin-top: 2mm; padding: 2.5mm 0;
    border-top: 1.6pt solid #111; border-bottom: 1.6pt solid #111;
  }
  .totals .grand .k { font-size: 9pt; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; }
  .totals .grand .v { font-size: 15pt; font-weight: 700; }

  .close { break-inside: avoid; page-break-inside: avoid; }
  .foot {
    display: grid; grid-template-columns: 1fr 64mm; gap: 8mm; margin-top: 10mm;
    break-inside: avoid; page-break-inside: avoid; font-size: 8pt; color: #333;
  }
  .sign { text-align: right; }
  .sign .for { font-size: 9pt; font-weight: 600; color: #111; }
  .sign .line { margin-top: 14mm; padding-top: 1.2mm; border-top: 0.8pt solid #111; }
  /* A signature stands in the space kept for a pen, so the space closes up. */
  .sign .ink { display: block; margin: 2mm 0 0 auto; max-height: 15mm; max-width: 52mm; object-fit: contain; }
  .sign.signed .line { margin-top: 1.5mm; }
  .thanks { margin-top: 6mm; text-align: center; font-size: 8pt; letter-spacing: 0.06em; color: #5c6670; }
`;

export function renderInvoiceHTML(
  invoice: SavedInvoice,
  settings: ShopSettings,
  party: Party | null,
  staffName: string,
  /** Present when this bill was cancelled and replaced; the print says so. */
  cancellation?: Cancellation,
  /**
   * An estimate is a quotation, not a bill: it carries no invoice number, it
   * is in nobody's books, and it says so on its face. Printing one that looked
   * like a tax invoice would be the single most dangerous thing this file
   * could do, so the difference is in the title, the number and a line of text
   * rather than left to whoever reads it.
   */
  options?: {
    readonly estimate?: boolean;
    /**
     * The biller's signature as a `data:` URI, printed over the signatory
     * line. A URI rather than a key because this document leaves the app —
     * saved as a PDF, mailed on — and has to carry its own images.
     */
    readonly signature?: string | null;
  },
): string {
  const estimate = options?.estimate === true;
  const signature = options?.signature ?? null;
  const taxed = invoice.mode !== 'NONTAX';
  const anyDiscount = invoice.lines.some((l) => l.discountPaise !== '0');
  // Off unless the shop turns it on: see ShopSettings.showHsn and A-016.
  const anyHsn = taxed && settings.showHsn === true
    && invoice.lines.some((l) => (l.hsn ?? '') !== '');
  // Who BILLED it — stored on the invoice on purpose. The viewer is only the
  // fallback for bills made before the name was stored; reprints used to name
  // whoever happened to be looking at the bill.
  const biller = invoice.staffName ?? staffName;
  const date = whenBilled(invoice.eventTime);

  // CGST/SGST per rate slab, from per-line halves, so the rows add up to the
  // stored invoice tax exactly.
  const slabs = new Map<number, { taxable: bigint; cgst: bigint; sgst: bigint }>();
  let cgstTotal = 0n;
  let sgstTotal = 0n;
  let grossTotal = 0n;
  for (const line of invoice.lines) {
    const [cgst, sgst] = splitHalf(fromStr(line.taxPaise));
    cgstTotal += cgst;
    sgstTotal += sgst;
    grossTotal += BigInt(line.grossPaise);
    const slab = slabs.get(line.rateBp) ?? { taxable: 0n, cgst: 0n, sgst: 0n };
    slab.taxable += BigInt(line.taxablePaise);
    slab.cgst += cgst;
    slab.sgst += sgst;
    slabs.set(line.rateBp, slab);
  }

  /* ---------------------------------------------------------- the items -- */

  const head =
    '<tr><th class="num" style="width:7mm">#</th><th>Description</th>' +
    (anyHsn ? '<th style="width:17mm">HSN</th>' : '') +
    '<th class="num" style="width:13mm">Qty</th>' +
    '<th class="num" style="width:21mm">Rate</th>' +
    (anyDiscount ? '<th class="num" style="width:17mm">Disc.</th>' : '') +
    (taxed ? '<th class="num" style="width:23mm">Taxable</th><th class="num" style="width:12mm">GST</th>' : '') +
    '<th class="num" style="width:25mm">Amount</th></tr>';

  const rows = invoice.lines.map((l, i) =>
    '<tr>' +
    `<td class="num muted">${i + 1}</td>` +
    `<td>${esc(l.name)}<span class="sku">${esc(l.sku)}</span></td>` +
    (anyHsn ? `<td>${esc(l.hsn ?? '')}</td>` : '') +
    `<td class="num">${l.qty}</td>` +
    `<td class="num">${rs(fromStr(l.unitPricePaise))}</td>` +
    (anyDiscount
      ? `<td class="num">${l.discountPaise === '0' ? '—' : `−${rs(fromStr(l.discountPaise))}`}</td>`
      : '') +
    (taxed
      ? `<td class="num">${rs(fromStr(l.taxablePaise))}</td><td class="num">${pct(l.rateBp)}</td>`
      : '') +
    `<td class="num strong">${rs(paise(BigInt(l.grossPaise)))}</td>` +
    '</tr>').join('');

  const columns = 2 + (anyHsn ? 1 : 0) + 2 + (anyDiscount ? 1 : 0) + (taxed ? 2 : 0) + 1;
  const foot = taxed
    ? `<tr><td colspan="${columns - 3}">Total</td>` +
      `<td class="num">${rs(fromStr(invoice.taxablePaise))}</td><td></td>` +
      `<td class="num">${rs(paise(grossTotal))}</td></tr>`
    : `<tr><td colspan="${columns - 1}">Total</td><td class="num">${rs(paise(grossTotal))}</td></tr>`;

  /* ------------------------------------------------------ the tax table -- */

  const gstTable = !taxed || invoice.lines.length === 0 ? '' :
    '<table class="gst"><thead><tr><th>GST rate</th><th class="num">Taxable</th>' +
    '<th class="num">CGST</th><th class="num">SGST</th><th class="num">Total tax</th></tr></thead><tbody>' +
    [...slabs.entries()].sort((a, b) => a[0] - b[0]).map(([rate, s]) =>
      `<tr><td>${pct(rate)} <span class="muted">(${pct(rate / 2)} + ${pct(rate / 2)})</span></td>` +
      `<td class="num">${rs(paise(s.taxable))}</td>` +
      `<td class="num">${rs(paise(s.cgst))}</td>` +
      `<td class="num">${rs(paise(s.sgst))}</td>` +
      `<td class="num">${rs(paise(s.cgst + s.sgst))}</td></tr>`).join('') +
    `<tr class="sum"><td>Total</td><td class="num">${rs(fromStr(invoice.taxablePaise))}</td>` +
    `<td class="num">${rs(paise(cgstTotal))}</td><td class="num">${rs(paise(sgstTotal))}</td>` +
    `<td class="num">${rs(fromStr(invoice.taxPaise))}</td></tr></tbody></table>`;

  /* ---------------------------------------------------------- the totals -- */

  // Read as a sum: taxable + CGST + SGST + round-off = grand total, which is
  // the invariant the domain property-tests. Subtotal and discount sit above it
  // as context, greyed, so nobody adds the subtotal in a second time.
  const roundOff = fromStr(invoice.roundOffPaise);
  const totals =
    `<div class="row context"><span>Items subtotal${invoice.mode === 'INCLUSIVE' ? ' (incl. GST)' : invoice.mode === 'EXCLUSIVE' ? ' (excl. GST)' : ''}</span>` +
    `<span class="num">${rs(fromStr(invoice.subtotalPaise))}</span></div>` +
    (invoice.discountPaise === '0' ? '' :
      `<div class="row context"><span>Less bill discount</span><span class="num">−${rs(fromStr(invoice.discountPaise))}</span></div>`) +
    (taxed
      ? `<div class="row"><span>Taxable value</span><span class="num">${rs(fromStr(invoice.taxablePaise))}</span></div>` +
        `<div class="row"><span>CGST</span><span class="num">${rs(paise(cgstTotal))}</span></div>` +
        `<div class="row"><span>SGST</span><span class="num">${rs(paise(sgstTotal))}</span></div>`
      : '') +
    (roundOff === 0n ? '' :
      `<div class="row"><span>Round off</span><span class="num">${signed(roundOff)}</span></div>`) +
    `<div class="grand"><span class="k">Grand total</span><span class="v num">₹${rs(fromStr(invoice.totalPaise))}</span></div>`;

  const tenders = invoice.tenders.length === 0 ? '—' : invoice.tenders
    .map((t) => `${TENDER[t.method] ?? t.method} ₹${rs(fromStr(t.amountPaise))}`)
    .join(' · ');

  /* ------------------------------------------------------------ the page -- */

  const billTo = party === null
    ? '<div class="party">Walk-in customer</div>'
    : `<div class="party">${esc(party.name)}</div>` +
      (party.phone !== '' ? `<div>${esc(party.phone)}</div>` : '') +
      (party.address !== '' ? `<div class="party-addr">${esc(party.address)}</div>` : '');

  const meta =
    (estimate ? '' : `<dt>Invoice no.</dt><dd>${esc(invoice.invoiceNo)}</dd>`) +
    `<dt>Date</dt><dd>${esc(date)}</dd>` +
    (taxed && settings.stateCode !== '' ? `<dt>Place of supply</dt><dd>${esc(settings.stateCode)}</dd>` : '') +
    `<dt>Tax basis</dt><dd>${invoice.mode === 'INCLUSIVE' ? 'Prices include GST' : invoice.mode === 'EXCLUSIVE' ? 'Prices exclude GST' : 'No GST charged'}</dd>` +
    `<dt>Billed by</dt><dd>${esc(biller) || '—'}</dd>`;

  const pageMark = cssText(estimate ? 'Estimate' : `${invoice.invoiceNo}`);

  return '<!doctype html><html lang="en"><head><meta charset="utf-8"/>' +
    // Chrome names a saved PDF after the document title, so this is the filename.
    `<title>${esc(estimate ? `Estimate — ${date}` : invoice.invoiceNo)}</title>` +
    `<style>${STYLE}` +
    // Page numbers in the page margin where the browser supports it (Chrome
    // 131+); elsewhere the rule is ignored and nothing breaks.
    `@page { @bottom-right { content: "${pageMark} · Page " counter(page) " of " counter(pages); font-family: "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; font-size: 7pt; color: #5c6670; } }` +
    '</style></head><body><div class="sheet">' +

    '<div class="head"><div class="shop">' +
    `<h1>${esc(settings.shopName)}</h1>` +
    (settings.line2 !== '' ? `<div class="line2">${esc(settings.line2)}</div>` : '') +
    (settings.address !== '' ? `<div class="addr">${esc(settings.address)}</div>` : '') +
    (settings.gstin !== ''
      ? `<div class="gstin">GSTIN ${esc(settings.gstin)}${settings.stateCode !== '' ? ` · State ${esc(settings.stateCode)}` : ''}</div>`
      : '<div class="gstin">Not GST-registered</div>') +
    '</div><div class="doc">' +
    `<div class="title">${estimate ? 'Estimate' : TITLE[invoice.mode]}</div>` +
    (estimate
      ? '<div class="copy">Not a tax invoice · not entered in the books</div>'
      : taxed ? '<div class="copy">Original for recipient</div>' : '') +
    (cancellation !== undefined
      ? '<div><span class="stamp">Cancelled</span></div>'
        // A withdrawn bill was replaced by nothing, and saying "replaced by"
        // with no number would read as a number that had gone missing.
        + (cancellation.replacedByNo === undefined
          ? '<div class="copy">Withdrawn from the books</div>'
          : `<div class="copy">Replaced by ${esc(cancellation.replacedByNo)}</div>`)
      : '') +
    /*
      A corrected bill prints as an ordinary bill.

      It used to carry "Revised bill · replaces SHR1A/…", which made the paper
      a customer was handed look like a second, lesser document — and a shop
      correcting a typo in a name does not want to explain a revision to the
      person at the counter. Nothing is hidden by it: `invoice.replaces` is
      still on the record, the bill it replaced still stamps CANCELLED with the
      number that replaced it whenever it is reprinted, and the cancellation
      row carries who corrected it, when and why.
    */
    '</div></div>' +

    (taxed ? '' : '<div class="strip">Not GST-registered — no tax charged. The price shown is the total.</div>') +

    '<div class="band">' +
    `<div><div class="lab">Bill to</div>${billTo}</div>` +
    `<div><dl class="kv">${meta}</dl></div>` +
    '</div>' +

    `<table class="items"><thead>${head}</thead><tbody>${rows}</tbody><tfoot>${foot}</tfoot></table>` +

    '<div class="close"><div class="after"><div>' +
    `<div class="words"><div class="lab">Amount in words</div><div class="v">${esc(amountInWords(fromStr(invoice.totalPaise)))}</div></div>` +
    gstTable +
    `<div class="paid"><div class="lab">${estimate ? 'Would be paid by' : 'Paid by'}</div>${esc(tenders)}` +
    (invoice.onCredit ? '<div class="muted">The udhar is added to the customer\'s khata.</div>' : '') +
    '</div>' +
    `</div><div class="totals">${totals}</div></div>` +

    '<div class="foot"><div>' +
    // An estimate must not carry an invoice's declaration. The wording is what
    // makes a document what it is, and "we declare that this invoice shows the
    // actual price" on a quotation is a claim the shop never made.
    (estimate
      ? '<div class="lab">Please note</div>'
        + 'This is an estimate of what these goods would cost. It is not a tax invoice, no invoice '
        + 'number has been issued for it, and it is not entered in the shop\'s books. '
        + 'Prices and taxes are as they stand today and may change.'
        + '<div class="muted" style="margin-top:2mm">Computer-generated estimate.</div>'
      : '<div class="lab">Declaration</div>'
        + 'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.'
        + '<div class="muted" style="margin-top:2mm">Computer-generated invoice.</div>') +
    `</div><div class="sign${signature === null ? '' : ' signed'}">` +
    `<div class="for">For ${esc(settings.shopName)}</div>` +
    (signature === null ? '' : `<img class="ink" src="${esc(signature)}" alt=""/>`) +
    '<div class="line">Authorised signatory</div>' +
    '</div></div>' +
    '<div class="thanks">Thank you</div></div>' +

    '</div></body></html>';
}

/**
 * Print a bill — and, because every browser's print dialog offers "Save as
 * PDF", this is also how a PDF is made. Deliberately: that gives a true vector
 * A4 PDF with selectable text, and keeps a PDF library (the smallest serious
 * one is ~300 KB) out of a 370 KB app.
 */
export function printInvoice(html: string, name: string): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  // Off-screen, NOT display:none — a frame with no layout prints blank.
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0;';

  const previousTitle = document.title;
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    document.title = previousTitle;
    frame.remove();
  };

  frame.addEventListener('load', () => {
    const w = frame.contentWindow;
    if (w === null) { finish(); return; }
    // Some browsers take the PDF's filename from the top document rather than
    // the frame's, so both carry the invoice number while the dialog is open.
    document.title = name;
    w.addEventListener('afterprint', finish, { once: true });
    w.focus();
    w.print();
    // print() blocks until the dialog closes in Chrome and Firefox. Safari
    // does not, and fires afterprint unreliably; this still cleans up.
    window.setTimeout(finish, 120_000);
  }, { once: true });

  frame.srcdoc = html;
  document.body.appendChild(frame);
}

/** Save a string as a download. Used by the sales and item exports. */
export function downloadText(filename: string, text: string, mime = 'text/html;charset=utf-8'): void {
  downloadBlob(filename, new Blob([text], { type: mime }));
}

/** The same, for a file that is bytes rather than text — a .xlsx, say. */
export function downloadBytes(filename: string, bytes: Uint8Array, mime: string): void {
  downloadBlob(filename, new Blob([bytes as BlobPart], { type: mime }));
}

function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
