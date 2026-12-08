/**
 * Read an .xlsx into a grid of text cells.
 *
 * An .xlsx is a zip of XML documents, and every browser we support already
 * ships a zip's decompressor as `DecompressionStream('deflate-raw')`. So this
 * is about 200 lines instead of the ~400 KB a spreadsheet library would add to
 * a 345 KB bundle — and it is loaded only when somebody actually picks a file
 * (see the dynamic import at the call site).
 *
 * It reads ONE sheet — the first — as text, which is all a product list is. It
 * is deliberately not a spreadsheet engine: no formulas, no date serials, no
 * number formats. Anything it cannot read with confidence throws, and the
 * import panel answers "save it as CSV and try again", because a file read
 * wrongly is worse for a shop than a file not read at all.
 */

/* ------------------------------------------------------------------ zip -- */

interface ZipEntry {
  readonly name: string;
  /** 0 = stored, 8 = deflate. Anything else we refuse. */
  readonly method: number;
  readonly offset: number;
  readonly compressedSize: number;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** Read the central directory. It is the only authority on what is in a zip. */
function readDirectory(view: DataView): Map<string, ZipEntry> {
  // The end-of-central-directory record sits at the very end, after a comment
  // of up to 64 KB. There is no way to find it but to scan backwards.
  let eocd = -1;
  for (let i = view.byteLength - 22; i >= 0 && i > view.byteLength - 22 - 65_536; i -= 1) {
    if (view.getUint32(i, true) === EOCD) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error('not a zip file');

  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new Error('zip64 is not supported');

  const entries = new Map<string, ZipEntry>();
  const decoder = new TextDecoder();

  for (let n = 0; n < count; n += 1) {
    if (view.getUint32(at, true) !== CENTRAL) throw new Error('zip directory is damaged');
    const method = view.getUint16(at + 10, true);
    const compressedSize = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const offset = view.getUint32(at + 42, true);
    const name = decoder.decode(new Uint8Array(view.buffer, view.byteOffset + at + 46, nameLen));
    entries.set(name, { name, method, offset, compressedSize });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  // Built from a ReadableStream rather than a Blob on purpose: Blob is the one
  // piece of this that a test environment is likely to stub out incompletely,
  // and nothing here needs a file object.
  const source = new ReadableStream<BufferSource>({
    // Copied into its own buffer: the slice handed in is a window onto the
    // whole file, and a stream that outlives the call should not hold that open.
    start(c) { c.enqueue(new Uint8Array(bytes)); c.close(); },
  });
  const reader = source.pipeThrough(new DecompressionStream('deflate-raw')).getReader();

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

async function readFile(view: DataView, entry: ZipEntry): Promise<string> {
  if (view.getUint32(entry.offset, true) !== LOCAL) throw new Error('zip entry is damaged');
  // The local header repeats the name and extra fields, and its extra field
  // length may differ from the central one — so it must be read here, not there.
  const nameLen = view.getUint16(entry.offset + 26, true);
  const extraLen = view.getUint16(entry.offset + 28, true);
  const start = entry.offset + 30 + nameLen + extraLen;
  const raw = new Uint8Array(view.buffer, view.byteOffset + start, entry.compressedSize);

  if (entry.method === 0) return new TextDecoder().decode(raw);
  if (entry.method !== 8) throw new Error(`unsupported compression in ${entry.name}`);
  return new TextDecoder().decode(await inflate(raw));
}

/* ------------------------------------------------------------------ xml -- */

function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('the sheet XML is damaged');
  return doc;
}

/**
 * Shared strings: xlsx stores every repeated text once and cells point at the
 * index. A `<si>` is either one `<t>` or a run of `<r><t>` fragments, which is
 * what happens when part of a cell is bold — those must be joined, not indexed
 * separately, or every styled name shifts every later string by one.
 */
function readSharedStrings(xml: string): string[] {
  const doc = parseXml(xml);
  return Array.from(doc.getElementsByTagName('si')).map((si) => {
    const runs = si.getElementsByTagName('r');
    const parts = runs.length > 0
      ? Array.from(runs).flatMap((r) => Array.from(r.getElementsByTagName('t')))
      : Array.from(si.getElementsByTagName('t'));
    return parts.map((t) => t.textContent ?? '').join('');
  });
}

/** `A1` → 0, `B1` → 1, `AA1` → 26. Column letters are base-26 with no zero. */
function columnOf(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    const code = ch.charCodeAt(0);
    if (code < 65 || code > 90) break;
    n = n * 26 + (code - 64);
  }
  return n - 1;
}

function readSheet(xml: string, shared: readonly string[]): string[][] {
  const doc = parseXml(xml);
  const grid: string[][] = [];

  for (const row of Array.from(doc.getElementsByTagName('row'))) {
    const cells: string[] = [];
    for (const c of Array.from(row.getElementsByTagName('c'))) {
      const at = columnOf(c.getAttribute('r') ?? '');
      const type = c.getAttribute('t');

      let text: string;
      if (type === 'inlineStr') {
        text = Array.from(c.getElementsByTagName('t')).map((t) => t.textContent ?? '').join('');
      } else {
        const v = c.getElementsByTagName('v')[0]?.textContent ?? '';
        // `s` means the value is an index into the shared string table; every
        // other type — number, formula result, boolean — is already its text.
        text = type === 's' ? (shared[Number(v)] ?? '') : v;
      }

      // A sheet omits empty cells entirely, so the ref is the only thing that
      // says which column a value belongs to. Skipping this loses alignment.
      if (at >= 0) {
        while (cells.length < at) cells.push('');
        cells[at] = text;
      }
    }
    grid.push(cells);
  }
  return grid;
}

/** Where the first worksheet actually lives; the zip's order does not say. */
function firstSheetPath(workbook: string, rels: string): string {
  const id = parseXml(workbook).getElementsByTagName('sheet')[0]
    ?.getAttribute('r:id');
  if (id === null || id === undefined) return 'xl/worksheets/sheet1.xml';

  const target = Array.from(parseXml(rels).getElementsByTagName('Relationship'))
    .find((r) => r.getAttribute('Id') === id)
    ?.getAttribute('Target');
  if (target === null || target === undefined) return 'xl/worksheets/sheet1.xml';

  return target.startsWith('/') ? target.slice(1)
    : target.startsWith('xl/') ? target
    : `xl/${target}`;
}

/**
 * True when this browser can inflate a zip's payload. Safari gained it in 16.4,
 * Chrome in 103, Firefox in 113.
 *
 * The format is constructed, not just the class checked: `deflate-raw` arrived
 * later than `DecompressionStream` itself, so the class existing proves nothing
 * and the failure without this is an opaque runtime throw halfway through a file.
 */
export function canReadXlsx(): boolean {
  if (typeof DecompressionStream === 'undefined') return false;
  try {
    new DecompressionStream('deflate-raw');
    return true;
  } catch {
    return false;
  }
}

/** A picked file, or the bytes of one. */
export type XlsxSource = Blob | ArrayBuffer | Uint8Array;

async function bytesOf(source: XlsxSource): Promise<ArrayBuffer> {
  // Duck-typed rather than `instanceof`: a Uint8Array made in one realm is not
  // an instance of another realm's Uint8Array, which is exactly what happens
  // between Node and jsdom. `ArrayBuffer.isView` crosses realms; `instanceof`
  // does not, and fails by falling through to the wrong branch.
  if (ArrayBuffer.isView(source)) {
    const { buffer, byteOffset, byteLength } = source;
    return buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer;
  }
  if (typeof (source as Blob).arrayBuffer === 'function') return (source as Blob).arrayBuffer();
  return source as ArrayBuffer;
}

export async function readXlsx(source: XlsxSource): Promise<string[][]> {
  if (!canReadXlsx()) {
    throw new Error('This browser cannot open .xlsx files. Save the sheet as CSV and try again.');
  }

  const view = new DataView(await bytesOf(source));
  const entries = readDirectory(view);

  const get = async (name: string): Promise<string | null> => {
    const entry = entries.get(name);
    return entry === undefined ? null : readFile(view, entry);
  };

  const workbook = await get('xl/workbook.xml');
  if (workbook === null) throw new Error('this does not look like an Excel file');

  const rels = await get('xl/_rels/workbook.xml.rels') ?? '';
  const sheetXml = await get(firstSheetPath(workbook, rels));
  if (sheetXml === null) throw new Error('the first sheet is missing from the file');

  const sharedXml = await get('xl/sharedStrings.xml');
  const shared = sharedXml === null ? [] : readSharedStrings(sharedXml);

  return readSheet(sheetXml, shared);
}
