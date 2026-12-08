/**
 * A tiny PDF writer, for tests only.
 *
 * The marketplace formats are matched on WHERE text sits, so a fixture has to
 * be a real PDF with real coordinates — a string of text would prove nothing.
 * Real seller files carry customers' names and addresses and are never
 * committed; these fixtures copy the LAYOUT of those files with invented names.
 *
 * Uncompressed on purpose: a broken fixture should be readable with `less`.
 */

export interface Piece {
  /** Points from the left. */
  readonly x: number;
  /** Points from the TOP — the same way the app reads a page. */
  readonly y: number;
  readonly text: string;
  readonly size?: number;
}

const HEIGHT = 842;
const WIDTH = 595;

const escape = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

/** `\n` inside a piece's text starts a new line 12pt lower, as a PDF would. */
function pageStream(pieces: readonly Piece[]): string {
  const out: string[] = ['BT'];
  for (const p of pieces) {
    const size = p.size ?? 9;
    out.push(`/F1 ${size} Tf`);
    out.push(`1 0 0 1 ${p.x} ${(HEIGHT - p.y).toFixed(2)} Tm`);
    out.push(`(${escape(p.text)}) Tj`);
  }
  out.push('ET');
  return out.join('\n');
}

/** A PDF of `pages`, each a list of text pieces. Latin-1 text only. */
export function makePdf(pages: readonly (readonly Piece[])[]): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => { objects.push(body); return objects.length; };

  // 1: catalogue, 2: page tree, then a content stream + page per page, then the font.
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('');                                   // page tree, filled in once ids are known
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const pageIds: number[] = [];
  for (const pieces of pages) {
    const stream = pageStream(pieces);
    const contentId = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    pageIds.push(add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${WIDTH} ${HEIGHT}]`
      + ` /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    ));
  }
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i += 1) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return bytes;
}
