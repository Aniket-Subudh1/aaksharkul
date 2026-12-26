import { chromium } from '@playwright/test';

// M18b (SPD-07): what the common clicks cost a teacher: how many times the server is asked before the screen answers,
// and how long that takes when every request travels LATENCY_MS further than on this machine (100 by default, about a
// phone on a mobile network). A link's own loading ahead is not counted: nobody waits for it.
//
//   1. A production build on PORT (3100) over the browser tests' database (`npm run db:seed:e2e`), with Mailpit beside
//      it for the sign-in code.
//   2. node --env-file=.env.e2e tests/load/clicks.mjs
const BASE = `http://localhost:${process.env.PORT || 3100}`;
const LATENCY_MS = Number(process.env.LATENCY_MS || 100);
const EMAIL = 'faculty1@seed.example.test';
const MAILPIT = 'http://localhost:8025';

async function codeFor(to, since) {
  for (let tries = 0; tries < 30; tries += 1) {
    const { messages } = await (await fetch(`${MAILPIT}/api/v1/messages`)).json();
    const code = messages
      .find((m) => Date.parse(m.Created) >= since && m.To.some((t) => t.Address === to))
      ?.Subject.match(/^(\d{6}) is your Aaksharkul sign-in code$/)?.[1];
    if (code) return code;
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error('No sign-in code came.');
}

const browser = await chromium.launch();
const page = await browser.newPage();
const since = Date.now() - 1_000;
await page.goto(`${BASE}/login`);
await page.getByLabel('Email', { exact: true }).fill(EMAIL);
await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_PASSWORD ?? '');
await page.getByRole('button', { name: 'Sign in' }).click();
await page.waitForURL((url) => url.pathname !== '/login');
if (new URL(page.url()).pathname === '/login/code') {
  await page.getByLabel('Code', { exact: true }).fill(await codeFor(EMAIL, since));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((url) => url.pathname !== '/login/code');
}
await page.goto(`${BASE}/tests`);
await page.waitForLoadState('networkidle');

const network = await page.context().newCDPSession(page);
await network.send('Network.emulateNetworkConditions', {
  offline: false,
  latency: LATENCY_MS,
  downloadThroughput: -1,
  uploadThroughput: -1,
});
let asked = [];
page.on('request', (request) => {
  const { pathname } = new URL(request.url());
  const ahead = 'next-router-segment-prefetch' in request.headers();
  if (!pathname.startsWith('/_next/static/') && !ahead) asked.push(`${request.method()} ${pathname}`);
});

const rows = [];
// From the click until what it was for is on the screen; then until the server is quiet, to count what followed.
async function click(name, act, shown) {
  asked = [];
  const from = performance.now();
  await act();
  await shown();
  const ms = Math.round(performance.now() - from);
  await page.waitForLoadState('networkidle');
  rows.push({ click: name, 'answered in (ms)': ms, 'server asked': asked.length, requests: asked.join(', ') });
}

const dialog = page.getByRole('dialog', { name: 'New test' });
const open = () => page.getByRole('link', { name: 'New test' }).click();
await click('open New test', open, () => dialog.waitFor());
await click(
  'close it',
  () => dialog.getByRole('button', { name: 'Cancel' }).click(),
  () => dialog.waitFor({ state: 'hidden' }),
);
await open();
await dialog.waitFor();
await dialog.getByLabel('Title').fill(`Clicks ${Date.now()}`);
await click(
  'create a test',
  () => dialog.getByRole('button', { name: 'Create and add questions' }).click(),
  () => page.waitForURL(/\/tests\/[a-f\d]{24}\/edit$/).then(() => page.getByRole('heading', { level: 1 }).waitFor()),
);

console.table(rows);
await browser.close();
