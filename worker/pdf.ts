import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';
import PDFDocument from 'pdfkit';
import { pdfSafe } from '@/lib/domain/test-files';
import { BRAND } from '@/lib/schemas/common';

// The pieces every PDF the worker draws is made of: a test's files (M04b) and the store's documents (M21). They use
// the fonts every reader has built in, which print Windows-1252 only: whatever is printed goes through `pdfSafe`.

// The lockup at about 300 dpi for the size it prints (logo.png is 960 × 1516).
export const LOGO = join(process.cwd(), 'public', 'brand', 'logo-print.png');
export const INK = '#1f2430';
export const MUTED = '#6b7280';
export const RULE = '#d9dce3';
export const SHADE = '#f3f4f7';
export const MARGIN = 48;

export async function writePdf(
  path: string,
  options: PDFKit.PDFDocumentOptions & { title: string },
  draw: (doc: PDFKit.PDFDocument) => Promise<void>,
): Promise<void> {
  const doc = new PDFDocument({ ...options, info: { Title: pdfSafe(options.title), Author: BRAND.product } });
  const out = createWriteStream(path);
  doc.pipe(out);
  try {
    await draw(doc);
  } finally {
    doc.end();
  }
  await finished(out);
}

export const contentWidth = (doc: PDFKit.PDFDocument) => doc.page.width - 2 * MARGIN;

// Labels at the left, their values beside them.
export function facts(doc: PDFKit.PDFDocument, rows: [string, string][]) {
  doc.font('Helvetica').fontSize(9);
  doc.table({
    position: { x: MARGIN },
    maxWidth: contentWidth(doc),
    columnStyles: [80, '*'],
    defaultStyle: { border: false, padding: [2, 0], textColor: INK },
    data: rows.map(([label, value]) => [{ text: label, textColor: MUTED }, pdfSafe(value)]),
  });
}

// A shaded header row over hairline rules; a width is in points, or '*' to share what is left.
export function table(doc: PDFKit.PDFDocument, widths: (number | '*')[], header: string[], rows: string[][]) {
  doc.font('Helvetica').fontSize(8.5);
  doc.table({
    position: { x: MARGIN },
    maxWidth: contentWidth(doc),
    columnStyles: widths,
    defaultStyle: { border: { bottom: 0.5 }, borderColor: RULE, padding: [5, 5], textColor: INK },
    data: [
      header.map((text) => ({ text, type: 'TH' as const, backgroundColor: SHADE, font: { src: 'Helvetica-Bold' } })),
      ...rows.map((row) => row.map(pdfSafe)),
    ],
  });
}

// One line at the foot of the current page (below its margin, so it never starts another page).
export function footer(doc: PDFKit.PDFDocument, text: string) {
  const bottom = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;
  doc
    .font('Helvetica')
    .fontSize(7.5)
    .fillColor(MUTED)
    .text(text, MARGIN, doc.page.height - 32, { width: contentWidth(doc), align: 'center', lineBreak: false });
  doc.page.margins.bottom = bottom;
}
