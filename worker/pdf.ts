import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { workspaceUrl } from '@/lib/auth/address';
import { pdfSafe } from '@/lib/domain/test-files';
import { env } from '@/lib/env';
import { readObject } from '@/lib/integrations/storage';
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

// M25 (SIT-06): whose file it is. A workspace with the own-domain add-on issues its students' files itself: its name,
// its logo, and its own address for the check of a certificate's code. Null: the file is ours, as it always was.
export type Issuer = { name: string; logo: Uint8Array | null; url: string };

// A PDF holds a JPEG or a PNG, which is what the app cuts a logo to; another picture gives the name alone.
export async function issuerOf(workspace: {
  name: string;
  slug: string;
  domain?: string | null;
  modules: readonly string[];
  brand?: { logoKey?: string | null } | null;
}): Promise<Issuer | null> {
  if (!workspace.modules.includes('site')) return null;
  const key = workspace.brand?.logoKey;
  return {
    name: workspace.name,
    logo: key && /\.(?:jpe?g|png)$/.test(key) ? await readObject(key) : null,
    url: workspaceUrl(workspace, ''),
  };
}

// A workspace's square logo with the corners the app gives it.
export function logoAt(doc: PDFKit.PDFDocument, logo: Uint8Array, x: number, y: number, size: number) {
  doc.save();
  doc.roundedRect(x, y, size, size, size * 0.2).clip();
  doc.image(Buffer.from(logo), x, y, { width: size, height: size });
  doc.restore();
}

export async function writePdf(
  path: string,
  options: PDFKit.PDFDocumentOptions & { title: string; author?: string },
  draw: (doc: PDFKit.PDFDocument) => Promise<void>,
): Promise<void> {
  const doc = new PDFDocument({
    ...options,
    info: { Title: pdfSafe(options.title), Author: pdfSafe(options.author ?? BRAND.product) },
  });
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
    issuer: Issuer | null;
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
  if (c.issuer) {
    if (c.issuer.logo) logoAt(doc, c.issuer.logo, w / 2 - 31, 56, 62);
    doc
      .font('Helvetica-Bold')
      .fontSize(c.issuer.logo ? 11.5 : 14)
      .fillColor(NAVY)
      .text(pdfSafe(c.issuer.name).toUpperCase(), 60, c.issuer.logo ? 132 : 112, {
        width: w - 120,
        align: 'center',
        characterSpacing: 2,
      });
  } else doc.image(LOGO, w / 2 - 31, 70, { height: 62 });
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
  const url = `${c.issuer?.url ?? env().APP_URL}/v/${c.code}`;
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const cell = 70 / qr.modules.size;
  // Ours: the code between two signatures. A workspace's own: its one signature at the left, the code at the right.
  const qrX = c.issuer ? w - 160 : w / 2 - 35;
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
    .text(`Verify: ${new URL(url).host}/v/${c.code}`, c.issuer ? w - 450 : 0, base + 78, {
      width: c.issuer ? 360 : w,
      align: c.issuer ? 'right' : 'center',
    });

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
  if (!c.issuer) signature(w - 270, 'right', BRAND.product, 'Issuing platform');
}
