/**
 * Writing a small .xlsx, with no library.
 *
 * The app already READS xlsx by unzipping it with the browser's own
 * DecompressionStream (lib/xlsx.ts). Writing is the same trade in reverse: a
 * zip of a few XML parts, deflated with CompressionStream. A shop asked for a
 * reference file "in Excel", and a .csv named sample is not that.
 *
 * Deliberately plain: one sheet, text in every cell, no styles, no shared
 * strings. Excel, LibreOffice and Google Sheets all open it; nothing here is
 * meant to grow into a spreadsheet engine.
 */

const enc = new TextEncoder();

const xmlEscape = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A1, B1 … Z1, AA1 — the name Excel gives a cell. */
function ref(row: number, col: number): string {
  let name = '';
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return `${name}${row + 1}`;
}

function sheetXml(rows: readonly (readonly string[])[]): string {
  const body = rows.map((cells, r) => {
    const written = cells.map((value, c) => (value === ''
      ? ''
      // `inlineStr` keeps the text in the cell: no shared-strings table to keep in step.
      : `<c r="${ref(r, c)}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`))
      .join('');
    return `<row r="${r + 1}">${written}</row>`;
  }).join('');

  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<sheetData>${body}</sheetData></worksheet>`;
}

const CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
  + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
  + '<Default Extension="xml" ContentType="application/xml"/>'
  + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
  + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
  + '</Types>';

const ROOT_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
  + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
  + '</Relationships>';

const WORKBOOK_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
  + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
  + '</Relationships>';

const workbookXml = (sheetName: string): string =>
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
  + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
  + `<sheets><sheet name="${xmlEscape(sheetName.slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets></workbook>`;

/* ------------------------------------------------------------------- zip -- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  // Fed from a ReadableStream, not a Blob — the reader avoids Blob for the same
  // reason: a test environment stubs it out incompletely.
  const source = new ReadableStream<BufferSource>({
    start(c) { c.enqueue(new Uint8Array(bytes)); c.close(); },
  });
  const reader = source.pipeThrough(new CompressionStream('deflate-raw')).getReader();

  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}

interface Part { readonly path: string; readonly bytes: Uint8Array }

/** A zip of the parts, deflated. Local headers, then the central directory. */
async function zip(parts: readonly Part[]): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const part of parts) {
    const name = enc.encode(part.path);
    const body = await deflate(part.bytes);
    const crc = crc32(part.bytes);

    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);          // version needed
    lv.setUint16(6, 0, true);           // flags
    lv.setUint16(8, 8, true);           // deflate
    lv.setUint32(14, crc, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, part.bytes.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);

    const entry = new Uint8Array(46 + name.length);
    const cv = new DataView(entry.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, part.bytes.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    entry.set(name, 46);

    chunks.push(local, body);
    central.push(entry);
    offset += local.length + body.length;
  }

  const directory = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, parts.length, true);
  ev.setUint16(10, parts.length, true);
  ev.setUint32(12, directory, true);
  ev.setUint32(16, offset, true);

  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of all) { out.set(chunk, at); at += chunk.length; }
  return out;
}

/** One sheet of text, as a .xlsx file. */
export async function writeXlsx(sheetName: string, rows: readonly (readonly string[])[]): Promise<Uint8Array> {
  return zip([
    { path: '[Content_Types].xml', bytes: enc.encode(CONTENT_TYPES) },
    { path: '_rels/.rels', bytes: enc.encode(ROOT_RELS) },
    { path: 'xl/workbook.xml', bytes: enc.encode(workbookXml(sheetName)) },
    { path: 'xl/_rels/workbook.xml.rels', bytes: enc.encode(WORKBOOK_RELS) },
    { path: 'xl/worksheets/sheet1.xml', bytes: enc.encode(sheetXml(rows)) },
  ]);
}

/** True when this device can write one — the same check the reader makes. */
export function canWriteXlsx(): boolean {
  if (typeof CompressionStream === 'undefined') return false;
  // `deflate-raw` arrived after the class itself, so the class is not the test.
  try {
    new CompressionStream('deflate-raw');
    return true;
  } catch {
    return false;
  }
}
