/**
 * The text of a PDF, with where each piece sits on the page.
 *
 * A PDF is drawing instructions, not a document: "put this glyph here". The
 * marketplace files this app reads are tables, and a table is only a table
 * because of WHERE things are — so position is kept, not thrown away. Every
 * later layer (finding rows, finding columns, recognising a format) works on
 * these pieces and never touches a PDF again.
 *
 * Coordinates are in points from the TOP-LEFT of the page, the way a person
 * reads it. PDF's own origin is the bottom-left; that is converted here, once.
 *
 * pdf.js is loaded only when a file is actually opened (`import()`), so the
 * till screen never pays for it.
 */

export interface TextPiece {
  /** 1-based. */
  readonly page: number;
  readonly x: number;
  /** Distance from the top of the page — bigger means further down. */
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly text: string;
}

export interface PdfText {
  readonly pageCount: number;
  readonly pieces: readonly TextPiece[];
  /** Page sizes in points, for turning an x into a column. */
  readonly pageSize: { readonly width: number; readonly height: number };
}

/** Raised when the file cannot be read as a PDF at all. */
export class NotAPdf extends Error {
  constructor(message = 'That file is not a PDF this app can read.') {
    super(message);
  }
}

/**
 * A PDF with no text in it is a scan — a photograph of paper. Reading those
 * needs OCR, which this app does not do; the caller says so plainly rather
 * than showing an empty import.
 */
export const looksScanned = (t: PdfText): boolean => t.pieces.length === 0;

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');

let loading: Promise<PdfJs> | null = null;

const pdfjs = async (): Promise<PdfJs> => {
  loading ??= import('pdfjs-dist/legacy/build/pdf.mjs');
  return loading;
};

/**
 * The worker that parses the file off the main thread.
 *
 * Built by the bundler (`?worker`) rather than pointed at by URL. Vite's
 * `?url` form emitted the library's own `pdf.worker.mjs` as an asset, and a
 * server that does not know the `.mjs` extension serves it as
 * `application/octet-stream` — which a browser refuses to run as a worker. The
 * import failed, and every marketplace PDF came back as "not a PDF". Bundled,
 * it is an ordinary `.js` asset and no server needs to be taught anything.
 *
 * One worker per read, terminated after: a shared one dies with the first
 * document destroyed, and this screen reads the same file again whenever the
 * date or the marketplace changes.
 */
async function startWorker(lib: PdfJs): Promise<{ worker: unknown; stop: () => void } | null> {
  // Node, under test: there is no Worker, and pdf.js parses in-process.
  if (typeof Worker === 'undefined') return null;
  const { default: PdfWorker } = await import('pdfjs-dist/legacy/build/pdf.worker.mjs?worker');
  const port = new PdfWorker();
  // `fromPort`, not `new PDFWorker({ port })`: the library's own generated
  // types declare that constructor's `port` as null, so it cannot be called
  // from TypeScript at all.
  return { worker: lib.PDFWorker.fromPort({ port }), stop: () => port.terminate() };
}

/**
 * Read every page.
 *
 * The caller keeps its bytes: pdf.js takes ownership of the buffer it is given
 * and detaches it, so a second read of the same file — which is exactly what
 * changing the date on the import screen does — would fail on an empty buffer.
 * The copy is made here, once, rather than being every caller's problem.
 */
export async function readPdfText(bytes: Uint8Array): Promise<PdfText> {
  const lib = await pdfjs();
  const worker = await startWorker(lib);
  let doc;
  try {
    doc = await lib.getDocument({
      data: new Uint8Array(bytes),
      ...(worker !== null ? { worker: worker.worker as Parameters<PdfJs['getDocument']>[0] extends { worker?: infer W } ? W : never } : {}),
      // No network, no eval, no system fonts: this runs on a shop's own file.
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: true,
      // Errors only: a missing standard font is not something a shop can act on,
      // and pdf.js logs one per page.
      verbosity: 0,
    }).promise;
  } catch (e) {
    worker?.stop();
    const why = e instanceof Error ? e.message : '';
    if (/password/i.test(why)) {
      throw new NotAPdf('That PDF is locked with a password. Save it without one and try again.');
    }
    // The reason is carried, not swallowed: when the reader itself fails to
    // start, "that file is not a PDF" sends a shop looking in the wrong place.
    throw new NotAPdf(/invalid pdf|structure/i.test(why)
      ? 'That file is not a PDF this app can read.'
      : `The PDF reader could not start: ${why || 'unknown error'}`);
  }

  const pieces: TextPiece[] = [];
  let size = { width: 595, height: 842 };
  try {
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const view = page.getViewport({ scale: 1 });
      if (n === 1) size = { width: view.width, height: view.height };
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (!('str' in item) || item.str.trim() === '') continue;
        const [, , , , x, yUp] = item.transform as number[];
        pieces.push({
          page: n,
          x: Math.round((x ?? 0) * 100) / 100,
          y: Math.round((view.height - (yUp ?? 0)) * 100) / 100,
          width: Math.round(item.width * 100) / 100,
          height: Math.round(item.height * 100) / 100,
          text: item.str,
        });
      }
      page.cleanup();
    }
  } finally {
    await doc.destroy();
    worker?.stop();
  }

  return { pageCount: doc.numPages, pieces, pageSize: size };
}

/**
 * The pieces of one page grouped into rows, left to right.
 *
 * Everything printed on roughly one line belongs to one row — "roughly" because
 * a table row's cells are seldom at the exact same height: a bold SKU and a
 * small price on the same line can differ by a point or two. The tolerance is
 * a fraction of the text's own height, so it holds for small print and large.
 */
export interface TextRow {
  readonly page: number;
  readonly y: number;
  readonly pieces: readonly TextPiece[];
  /** The row as one string, single-spaced — what a fingerprint matches on. */
  readonly text: string;
}

export function rowsOf(text: PdfText, page?: number): TextRow[] {
  const wanted = page === undefined ? text.pieces : text.pieces.filter((p) => p.page === page);
  const sorted = [...wanted].sort((a, b) => (a.page - b.page) || (a.y - b.y) || (a.x - b.x));

  const rows: { page: number; y: number; pieces: TextPiece[] }[] = [];
  for (const piece of sorted) {
    const last = rows[rows.length - 1];
    const tolerance = Math.max(2, piece.height * 0.6);
    if (last !== undefined && last.page === piece.page && Math.abs(last.y - piece.y) <= tolerance) {
      last.pieces.push(piece);
    } else {
      rows.push({ page: piece.page, y: piece.y, pieces: [piece] });
    }
  }

  return rows.map((r) => {
    const pieces = [...r.pieces].sort((a, b) => a.x - b.x);
    return { page: r.page, y: r.y, pieces, text: pieces.map((p) => p.text).join(' ').replace(/\s+/g, ' ').trim() };
  });
}

/** The whole document as plain lines — for fingerprinting and the teach tool. */
export const linesOf = (text: PdfText): string[] => rowsOf(text).map((r) => r.text);
