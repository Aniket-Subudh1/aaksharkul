import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { pdfSafe } from '@/lib/domain/test-files';
import { env } from '@/lib/env';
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
const NAVY = '#1d2b5c';
const GOLD = '#a57c2a';
const PALE_BLUE = '#c9d6f7';
const PALE_GOLD = '#d8bf8a';
const BODY = '#3a3f4b';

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

// pdfkit cannot centre a line whose font changes part-way, so a sentence with bold parts is set here: its words fill
// lines up to `width`, and each line is drawn centred on `middle`, a run of one font at a time.
function centred(
  doc: PDFKit.PDFDocument,
  parts: [string, boolean][],
  { middle, top, width, size }: { middle: number; top: number; width: number; size: number },
) {
  const fontOf = (bold: boolean) => (bold ? 'Helvetica-Bold' : 'Helvetica');
  const measure = (text: string, bold: boolean) => doc.font(fontOf(bold)).fontSize(size).widthOfString(text);
  const lines: { text: string; bold: boolean }[][] = [[]];
  let used = 0;
  for (const [text, bold] of parts) {
    for (const word of pdfSafe(text).split(/(?<= )/)) {
      const line = lines[lines.length - 1];
      if (line.length > 0 && used + measure(word.trimEnd(), bold) > width) {
        lines.push([]);
        used = 0;
      }
      const current = lines[lines.length - 1];
      if (current.length === 0 && word.trim() === '') continue;
      const last = current.at(-1);
      if (last?.bold === bold) last.text += word;
      else current.push({ text: word, bold });
      used += measure(word, bold);
    }
  }
  lines.forEach((runs, i) => {
    const last = runs.at(-1);
    if (last) last.text = last.text.trimEnd();
    const widths = runs.map((run) => measure(run.text, run.bold));
    let x = middle - widths.reduce((sum, w) => sum + w, 0) / 2;
    runs.forEach((run, j) => {
      doc
        .font(fontOf(run.bold))
        .fontSize(size)
        .text(run.text, x, top + i * size * 1.6, { lineBreak: false });
      x += widths[j];
    });
  });
}

// A certificate on one landscape page (mock-up C7): a test's, for what its taker scored (TP-12), and a course's, for
// finishing it (STO-12). `sentence` says what it is for, the parts in bold marked; the QR code and the line under it
// open the public check of its code.
export function drawCertificate(
  doc: PDFKit.PDFDocument,
  c: {
    heading: string;
    name: string;
    sentence: [string, boolean][];
    signer: { name: string; line: string };
    code: string;
  },
) {
  const { width: w, height: h } = doc.page;
  doc
    .lineWidth(1.5)
    .strokeColor(PALE_BLUE)
    .rect(14, 14, w - 28, h - 28)
    .stroke();
  doc
    .lineWidth(0.75)
    .strokeColor(PALE_GOLD)
    .rect(20, 20, w - 40, h - 40)
    .stroke();
  doc.image(LOGO, w / 2 - 31, 70, { height: 62 });
  doc
    .font('Helvetica-Bold')
    .fontSize(10)
    .fillColor(GOLD)
    .text(c.heading.toUpperCase(), 0, 200, { width: w, align: 'center', characterSpacing: 3 });
  doc
    .font('Times-Roman')
    .fontSize(40)
    .fillColor(NAVY)
    .text(pdfSafe(c.name), 60, 222, { width: w - 120, align: 'center' });
  doc.fillColor(BODY);
  centred(doc, c.sentence, { middle: w / 2, top: doc.y + 18, width: w - 300, size: 12.5 });

  const base = h - 128;
  const url = `${env().APP_URL}/v/${c.code}`;
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const cell = 70 / qr.modules.size;
  const qrX = w / 2 - 35;
  for (let row = 0; row < qr.modules.size; row++) {
    for (let col = 0; col < qr.modules.size; col++) {
      if (qr.modules.get(row, col)) doc.rect(qrX + col * cell, base + row * cell, cell, cell);
    }
  }
  doc.fillColor(INK).fill();
  doc.link(qrX, base, 70, 70, url);
  doc
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor(BODY)
    .text(`Verify: ${new URL(env().APP_URL).host}/v/${c.code}`, 0, base + 78, { width: w, align: 'center' });

  const signature = (x: number, align: 'left' | 'right', name: string, line: string) => {
    doc
      .moveTo(x, base + 50)
      .lineTo(x + 180, base + 50)
      .lineWidth(0.75)
      .strokeColor(BODY)
      .stroke();
    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor(INK)
      .text(pdfSafe(name), x, base + 58, { width: 180, align });
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor(BODY)
      .text(pdfSafe(line), x, base + 72, { width: 180, align });
  };
  signature(90, 'left', c.signer.name, c.signer.line);
  signature(w - 270, 'right', BRAND.product, 'Issuing platform');
}
