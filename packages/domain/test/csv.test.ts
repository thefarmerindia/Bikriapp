import { describe, expect, it } from 'vitest';
import { csvCell, normaliseHeader, parseCsv, sniffDelimiter, tableOf, toCsv } from '../src/csv.js';

describe('parseCsv', () => {
  it('reads a plain grid', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('keeps a comma that lives inside quotes', () => {
    expect(parseCsv('name,qty\n"Soap, 100g",4')).toEqual([
      ['name', 'qty'],
      ['Soap, 100g', '4'],
    ]);
  });

  it('reads a doubled quote as one literal quote', () => {
    expect(parseCsv('a\n"He said ""hi"""')).toEqual([['a'], ['He said "hi"']]);
  });

  it('keeps a newline that lives inside quotes', () => {
    expect(parseCsv('a,b\n"two\nlines",x')).toEqual([['a', 'b'], ['two\nlines', 'x']]);
  });

  it('reads CRLF, LF and a lone CR the same way', () => {
    const want = [['a'], ['b'], ['c']];
    expect(parseCsv('a\r\nb\r\nc')).toEqual(want);
    expect(parseCsv('a\nb\nc')).toEqual(want);
    expect(parseCsv('a\rb\rc')).toEqual(want);
  });

  it('does not invent a row for a trailing newline', () => {
    expect(parseCsv('a,b\n1,2\n')).toHaveLength(2);
    expect(parseCsv('a,b\r\n1,2\r\n')).toHaveLength(2);
  });

  it('strips the byte-order mark Excel writes', () => {
    // Left in place, the BOM becomes part of the first header and every
    // column match against it silently fails.
    const grid = parseCsv('﻿sku,name\nA1,Soap');
    expect(grid[0]?.[0]).toBe('sku');
  });

  it('returns nothing for an empty file', () => {
    expect(parseCsv('')).toEqual([]);
  });

  it('keeps an empty trailing cell', () => {
    expect(parseCsv('a,b,c\n1,,')).toEqual([['a', 'b', 'c'], ['1', '', '']]);
  });

  it('does not treat a quote in mid-field as a quoted field', () => {
    expect(parseCsv('a\n5" pipe')).toEqual([['a'], ['5" pipe']]);
  });
});

describe('sniffDelimiter', () => {
  it('finds the semicolon Excel writes in some locales', () => {
    expect(sniffDelimiter('sku;name;price\nA1;Soap;10')).toBe(';');
  });

  it('finds a tab', () => {
    expect(sniffDelimiter('sku\tname\nA1\tSoap')).toBe('\t');
  });

  it('is not swayed by commas inside a quoted item name', () => {
    // Only the header line is sampled, so the data below cannot vote.
    expect(sniffDelimiter('sku;name\nA1;"Soap, 100g, pack of 3, blue"')).toBe(';');
  });

  it('falls back to a comma when there is nothing to go on', () => {
    expect(sniffDelimiter('sku')).toBe(',');
  });

  it('reads a semicolon file end to end', () => {
    expect(parseCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
  });
});

describe('toCsv', () => {
  it('round-trips through parseCsv', () => {
    const grid = [['sku', 'name'], ['A1', 'Soap, 100g'], ['A2', 'He said "hi"']];
    expect(parseCsv(toCsv(grid))).toEqual(grid);
  });

  it('writes a BOM so Excel reads UTF-8', () => {
    expect(toCsv([['₹']]).charCodeAt(0)).toBe(0xfeff);
  });

  it('defuses a cell a spreadsheet would execute', () => {
    expect(csvCell('=HYPERLINK("http://x","click")')).toContain("'=");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('+1+1')).toBe("'+1+1");
  });

  it('leaves a negative amount alone', () => {
    // Every loss in a P&L starts with a minus. Quoting them as text would
    // break the sums the export exists to make possible.
    expect(csvCell('-1500.00')).toBe('-1500.00');
    expect(csvCell('-2+3+cmd')).toBe("'-2+3+cmd");
  });

  it('quotes a cell whose spaces would otherwise be trimmed', () => {
    expect(csvCell(' lead')).toBe('" lead"');
  });
});

describe('normaliseHeader', () => {
  it('sees one column through four spellings', () => {
    const spellings = ['Retail Price', 'retail_price', 'RETAIL PRICE (₹)', 'Retail price'];
    expect(new Set(spellings.map(normaliseHeader)).size).toBe(1);
  });
});

describe('tableOf', () => {
  it('keys rows by normalised header and records the file line', () => {
    const t = tableOf(parseCsv('SKU,Item Name\nA1,Soap\nA2,Oil'));
    expect(t.rows[0]).toEqual({ sku: 'A1', itemname: 'Soap' });
    expect(t.lineOf).toEqual([2, 3]);
  });

  it('drops the blank rows a deleted spreadsheet row leaves behind', () => {
    const t = tableOf(parseCsv('sku,name\nA1,Soap\n,\n\nA2,Oil'));
    expect(t.rows).toHaveLength(2);
    // The line number still points at where the row really is in the file.
    expect(t.lineOf).toEqual([2, 5]);
  });

  it('skips leading blank rows before the header', () => {
    const t = tableOf(parseCsv('\n\nsku,name\nA1,Soap'));
    expect(t.headers).toEqual(['sku', 'name']);
    expect(t.lineOf).toEqual([4]);
  });

  it('ignores a column with no header', () => {
    const t = tableOf(parseCsv('sku,,name\nA1,junk,Soap'));
    expect(t.rows[0]).toEqual({ sku: 'A1', name: 'Soap' });
  });

  it('handles a file with only a header', () => {
    expect(tableOf(parseCsv('sku,name')).rows).toEqual([]);
  });
});
