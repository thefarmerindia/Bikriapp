import { describe, expect, it } from 'vitest';
import { linesOf, readPdfText, rowsOf } from '../src/lib/pdf/text';
import { makePdf } from './fixtures/pdfBytes';

describe('reading a PDF', () => {
  it('keeps every piece of text with where it sits, top-down', async () => {
    const pdf = await readPdfText(makePdf([[
      { x: 19, y: 325, text: 'SKU' }, { x: 298, y: 325, text: 'Qty' },
      { x: 19, y: 341, text: 'TF-GTK-009' }, { x: 298, y: 341, text: '1' },
    ]]));
    expect(pdf.pageCount).toBe(1);
    expect(pdf.pageSize).toEqual({ width: 595, height: 842 });
    const sku = pdf.pieces.find((p) => p.text === 'TF-GTK-009')!;
    expect(sku.x).toBeCloseTo(19, 0);
    expect(sku.y).toBeCloseTo(341, 0);
  });

  it('groups a printed line into one row, left to right', async () => {
    const pdf = await readPdfText(makePdf([[
      { x: 298, y: 341.4, text: '1' }, { x: 19, y: 341, text: 'TF-GTK-009' }, { x: 203, y: 340.6, text: 'Free Size' },
      { x: 19, y: 361, text: 'TAX INVOICE' },
    ]]));
    expect(rowsOf(pdf).map((r) => r.text)).toEqual(['TF-GTK-009 Free Size 1', 'TAX INVOICE']);
  });

  it('reads every page in order', async () => {
    const pdf = await readPdfText(makePdf([
      [{ x: 20, y: 100, text: 'first' }],
      [{ x: 20, y: 100, text: 'second' }],
    ]));
    expect(pdf.pageCount).toBe(2);
    expect(linesOf(pdf)).toEqual(['first', 'second']);
  });
});
