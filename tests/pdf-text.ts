import { inflateSync } from 'node:zlib';

const ESCAPED: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };

// A PDF's text string outside Latin: UTF-16, high byte first, after a mark of two bytes.
function words(stored: string): string {
  const bytes = Buffer.from(
    stored.replace(/\\([^])/g, (_, char: string) => ESCAPED[char] ?? char),
    'latin1',
  );
  return bytes.subarray(2).swap16().toString('utf16le');
}

// The text a PDF prints: pdfkit writes Latin letters as hex strings inside its compressed content streams, and beside
// the shapes of Indian letters the words they read as. A JPEG and the file's own description are not compressed text.
export function pdfText(pdf: Buffer): string {
  const parts: string[] = [];
  for (let at = pdf.indexOf('stream\n'); at !== -1; at = pdf.indexOf('stream\n', at + 1)) {
    if (pdf.subarray(at - 3, at).toString() === 'end') continue;
    if (!pdf.subarray(pdf.lastIndexOf('<<', at), at).includes('/FlateDecode')) continue;
    const body = inflateSync(pdf.subarray(at + 7, pdf.indexOf('\nendstream', at))).toString('latin1');
    for (const [, indian, latin] of body.matchAll(/\/ActualText \(((?:\\[^]|[^\\)])*)\)[^]*?EMC|<([\da-f]+)>/g)) {
      parts.push(latin ? Buffer.from(latin, 'hex').toString('latin1') : words(indian));
    }
  }
  return parts.join('');
}
