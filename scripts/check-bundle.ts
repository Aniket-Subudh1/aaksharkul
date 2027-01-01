import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

// Each milestone adds the secret variables it introduces here.
const SECRET_VARS = [
  'SESSION_PASSWORD',
  'SMTP_PASSWORD',
  'MONGODB_URI',
  'REDIS_URL',
  'S3_SECRET_ACCESS_KEY',
  'LIVEKIT_API_SECRET',
  'EDGE_TICKET_KEY',
  'EDGE_PAPER_KEY',
  'CLOUDFLARE_API_TOKEN',
  'PAYMENTS_KEY_SECRET',
  'PAYMENTS_WEBHOOK_SECRET',
  'PAYOUT_DETAILS_PASSWORD',
];
const FORBIDDEN_NAMES = [
  'SESSION_PASSWORD',
  'S3_SECRET',
  'PRIVATE_KEY',
  'OPENAI_API_KEY',
  'EDGE_TICKET_KEY',
  'EDGE_PAPER_KEY',
  'PAYMENTS_KEY_SECRET',
  'PAYMENTS_WEBHOOK_SECRET',
  'PAYOUT_DETAILS_PASSWORD',
];

const values = SECRET_VARS.flatMap((name) => {
  // A setting may hold two keys while one is being changed.
  const values = process.env[name]?.split(' ') ?? [];
  return values.flatMap((value) => (value.length >= 8 ? [{ name, value }] : []));
});
const entries = await readdir('.next/static', { recursive: true, withFileTypes: true });
const files = entries.filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
if (files.length === 0) {
  console.error('check-bundle: .next/static is empty. Run `npm run build` first.');
  process.exit(1);
}

const findings: string[] = [];
for (const file of files) {
  const text = await readFile(file, 'utf8');
  for (const name of FORBIDDEN_NAMES) if (text.includes(name)) findings.push(`${file}: contains "${name}"`);
  for (const { name, value } of values)
    if (text.includes(value)) findings.push(`${file}: contains the value of ${name}`);
}
if (findings.length > 0) {
  console.error(`check-bundle: secrets found in the client bundle\n${findings.join('\n')}`);
  process.exit(1);
}
console.log(
  `check-bundle: ${files.length} files scanned for ${FORBIDDEN_NAMES.length} names and ${values.length} secret values; clean`,
);
