import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { workspaceUrl } from '@/lib/auth/address';
import { type Script, scriptRuns } from '@/lib/domain/test-files';
import { env } from '@/lib/env';
import { readObject } from '@/lib/integrations/storage';
import { BRAND } from '@/lib/schemas/common';

// The pieces every PDF the worker draws is made of: a test's files (M04b) and the store's documents (M21). Whatever a
// person or a school typed is printed by `write` or `grid`, which set it in any script (M27); pdfkit's own `text` sets
// one font at a time and is for our own English words.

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
const FONTS = join(process.cwd(), 'worker', 'fonts');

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
    // The first version in which a run of letters says what it reads as (see `draw`).
    pdfVersion: '1.5',
    info: { Title: options.title, Author: options.author ?? BRAND.product },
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

// --- Text in any script ---

type Run = { script: Script; bold: boolean; text: string };
type Look = { size: number; serif?: boolean; spacing?: number };

function measure(doc: PDFKit.PDFDocument, run: Run, { size, serif, spacing = 0 }: Look): number {
  const latin = serif ? 'Times-Roman' : run.bold ? 'Helvetica-Bold' : 'Helvetica';
  const own = `NotoSans${run.script}-${run.bold ? 'Bold' : 'Regular'}.ttf`;
  doc.font(run.script === 'Latin' ? latin : join(FONTS, own)).fontSize(size);
  return doc.widthOfString(run.text) + (run.script === 'Latin' ? spacing * run.text.length : 0);
}

const letters = new Intl.Segmenter('en', { granularity: 'grapheme' });

// Fills lines of `width` with words; a word longer than a line is cut between two letters.
function lay(doc: PDFKit.PDFDocument, parts: [string, boolean][], width: number, look: Look): Run[][] {
  const words: Run[][] = [[]];
  for (const [text, bold] of parts) {
    for (const run of scriptRuns(text)) {
      for (const piece of run.text.split(/(?<=[ \n])/)) {
        words[words.length - 1].push({ script: run.script, bold, text: piece });
        if (/[ \n]$/.test(piece)) words.push([]);
      }
    }
  }
  const lines: Run[][] = [[]];
  let used = 0;
  const next = () => {
    lines.push([]);
    used = 0;
  };
  const add = (run: Run, wide: number) => {
    const line = lines[lines.length - 1];
    const last = line.at(-1);
    if (last?.script === run.script && last.bold === run.bold) last.text += run.text;
    else line.push(run);
    used += wide;
  };
  for (const word of words) {
    const wide = word.reduce((sum, run) => sum + measure(doc, { ...run, text: run.text.trimEnd() }, look), 0);
    if (used > 0 && used + wide > width) next();
    for (const run of word) {
      const text = run.text.replace('\n', '');
      if (wide <= width) add({ ...run, text }, measure(doc, { ...run, text }, look));
      else {
        for (const { segment } of letters.segment(text)) {
          const one = { ...run, text: segment };
          if (used > 0 && used + measure(doc, one, look) > width) next();
          add(one, measure(doc, one, look));
        }
      }
    }
    if (word.at(-1)?.text.endsWith('\n')) next();
  }
  return lines;
}

// Indian letters reach further above and below their line than Latin ones.
const isTall = (lines: Run[][]) => lines.some((line) => line.some((run) => run.script !== 'Latin'));
const lineHeight = (size: number, tall: boolean) => size * (tall ? 1.5 : 1.16);

type Place = Look & {
  x: number;
  y: number;
  width: number;
  color: string;
  align?: 'left' | 'center' | 'right';
  leading?: number;
};

function draw(doc: PDFKit.PDFDocument, lines: Run[][], tall: boolean, place: Place) {
  const leading = place.leading ?? lineHeight(place.size, tall);
  const baseline = place.y + place.size * (tall ? 1.05 : 0.72);
  lines.forEach((runs, i) => {
    const wide = runs.reduce(
      (sum, run, j) => sum + measure(doc, j === runs.length - 1 ? { ...run, text: run.text.trimEnd() } : run, place),
      0,
    );
    const left = { left: 0, center: 0.5, right: 1 }[place.align ?? 'left'];
    let x = place.x + (place.width - wide) * left;
    for (const run of runs) {
      const width = measure(doc, run, place);
      const latin = run.script === 'Latin';
      // Joined letters are stored as their shapes, in the order they are drawn: this is what a reader copies, searches
      // and hears.
      if (!latin) doc.markContent('Span', { actual: run.text });
      doc.fillColor(place.color).text(run.text, x, baseline + i * leading, {
        lineBreak: false,
        baseline: 'alphabetic',
        characterSpacing: latin ? place.spacing : 0,
      });
      if (!latin) doc.endMarkedContent();
      x += width;
    }
  });
  doc.x = place.x;
  doc.y = place.y + lines.length * leading;
}

// A text, or a sentence with its bold parts marked, in lines of `width`; what follows starts under it.
export function write(
  doc: PDFKit.PDFDocument,
  text: string | [string, boolean][],
  { bold = false, ...place }: Place & { bold?: boolean },
) {
  const lines = lay(doc, typeof text === 'string' ? [[text, bold]] : text, place.width, place);
  draw(doc, lines, isTall(lines), place);
}

// The width a text takes on one line.
export const widthOf = (doc: PDFKit.PDFDocument, text: string, size: number, bold: boolean) =>
  scriptRuns(text).reduce((sum, run) => sum + measure(doc, { ...run, bold }, { size }), 0);

type Row = {
  cells: string[];
  size: number;
  bold?: boolean;
  colors?: string[];
  fill?: string;
  boxed?: boolean;
  // Above, at the sides, below.
  pad: [number, number, number];
};

// Rows across the page from `doc.y` on; a width is in points, or '*' to share what is left. A row that does not fit
// starts the next page, and one longer than a page goes on over the next.
export function grid(doc: PDFKit.PDFDocument, columns: (number | '*')[], rows: Row[]) {
  const fixed = columns.reduce<number>((sum, width) => sum + (width === '*' ? 0 : width), 0);
  const share = (contentWidth(doc) - fixed) / columns.filter((width) => width === '*').length;
  const widths = columns.map((width) => (width === '*' ? share : width));
  const bottom = doc.page.height - doc.page.margins.bottom;
  let y = doc.y;
  for (const row of rows) {
    const [above, side, below] = row.pad;
    const cells = row.cells.map((text, i) => lay(doc, [[text, row.bold ?? false]], widths[i] - 2 * side, row));
    const tall = cells.some(isTall);
    const leading = lineHeight(row.size, tall);
    const fit = Math.floor((bottom - doc.page.margins.top - above - below) / leading);
    const longest = Math.max(...cells.map((lines) => lines.length));
    for (let from = 0; from < longest; from += fit) {
      const height = above + Math.min(longest - from, fit) * leading + below;
      if (y + height > bottom) {
        doc.addPage();
        y = doc.page.margins.top;
      }
      if (row.fill) doc.rect(MARGIN, y, contentWidth(doc), height).fill(row.fill);
      let x = MARGIN;
      cells.forEach((lines, i) => {
        draw(doc, lines.slice(from, from + fit), tall, {
          x: x + side,
          y: y + above,
          width: widths[i] - 2 * side,
          size: row.size,
          color: row.colors?.[i] ?? INK,
        });
        if (row.boxed) doc.rect(x, y, widths[i], height).lineWidth(1).strokeColor(RULE).stroke();
        x += widths[i];
      });
      y += height;
    }
  }
  doc.x = MARGIN;
  doc.y = y;
}

// Labels at the left, their values beside them.
export function facts(doc: PDFKit.PDFDocument, rows: [string, string][]) {
  grid(
    doc,
    [80, '*'],
    rows.map((cells) => ({ cells, size: 9, colors: [MUTED, INK], pad: [2, 0, 2] })),
  );
}

// A shaded header row over rows of boxes.
export function table(doc: PDFKit.PDFDocument, widths: (number | '*')[], header: string[], rows: string[][]) {
  const look = { size: 8.5, boxed: true, pad: [5, 5, 5] } satisfies Partial<Row>;
  grid(doc, widths, [
    { ...look, cells: header, bold: true, fill: SHADE },
    ...rows.map((cells): Row => ({ ...look, cells })),
  ]);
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
    write(doc, c.issuer.name.toUpperCase(), {
      x: 60,
      y: c.issuer.logo ? 132 : 112,
      width: w - 120,
      size: c.issuer.logo ? 11.5 : 14,
      bold: true,
      color: NAVY,
      align: 'center',
      spacing: 2,
    });
  } else doc.image(LOGO, w / 2 - 31, 70, { height: 62 });
  doc
    .font('Helvetica-Bold')
    .fontSize(10)
    .fillColor(GOLD)
    .text(c.heading.toUpperCase(), 0, 200, { width: w, align: 'center', characterSpacing: 3 });
  write(doc, c.name, { x: 60, y: 222, width: w - 120, size: 40, serif: true, color: NAVY, align: 'center' });
  write(doc, c.sentence, {
    x: 150,
    y: doc.y + 18,
    width: w - 300,
    size: 12.5,
    color: BODY,
    align: 'center',
    leading: 20,
  });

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
    write(doc, name, { x, y: base + 58, width: 180, size: 9.5, bold: true, color: INK, align });
    write(doc, line, { x, y: base + 72, width: 180, size: 9, color: BODY, align });
  };
  signature(90, 'left', c.signer.name, c.signer.line);
  if (!c.issuer) signature(w - 270, 'right', BRAND.product, 'Issuing platform');
}
