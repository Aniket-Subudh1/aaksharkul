import { expect, test, type Browser, type Page } from '@playwright/test';
import { z } from 'zod';
import { said } from './said';
import { addressCode, signInWithPassword, signUpCode } from './sign-in';
import { handIn, ready, startTest } from './take';

// M21 (STO-01 to STO-22): the selling journeys of docs/milestones/M21-store.md §4, on the seed's Asha Physics Classes
// (scripts/seed.ts). They run in order: the page J1 puts on sale is what J2 and J3 buy, and what they bought is rated,
// finished and given back afterwards. Payments go to tests/e2e/fake-gateway.ts, and the gateway's window is stood in
// for here: it pays at once and hands back the three signed fields.
test.describe.configure({ mode: 'serial', timeout: 120_000 });

const SHOP = 'http://asha-physics-classes.localhost:3100';
const SHOP_NAME = 'Asha Physics Classes';
const MOCKS = 'http://sunday-mock-tests.localhost:3100';
const SELLER = 'seller@seed.example.test';
const run = Date.now();
const MEERA = `meera.${run}@buyers.example.test`;
const KABIR = `kabir.${run}@buyers.example.test`;
const MAILPIT = 'http://localhost:8025';
const Mail = z.object({
  messages: z.array(z.object({ Subject: z.string(), To: z.array(z.object({ Address: z.string() })) })),
});

// A picture a teacher might choose for a cover: one dot, which the browser cuts to the cover's shape.
const PHOTO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const WINDOW =
  'window.Razorpay = function (options) { this.open = function () { window.payAtGateway(options.order_id).then(options.handler); }; };';

// A browser whose payments go through at once, as a buyer who pays by UPI without a slip.
async function buyerPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.exposeFunction('payAtGateway', async (order: string) =>
    (await fetch('http://localhost:2362/pay', { method: 'POST', body: JSON.stringify({ order }) })).json(),
  );
  await page.route('https://checkout.razorpay.com/v1/checkout.js', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: WINDOW }),
  );
  return page;
}

// The address's own sign-in, from wherever the checkout sent the buyer; someone new is asked their name.
async function signInToBuy(page: Page, email: string, name: string, typed: () => void = () => {}, shop = SHOP_NAME) {
  const since = Date.now() - 1_000;
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  typed();
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await page.getByLabel('Code', { exact: true }).fill(await addressCode(email, shop, since));
  typed();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Your name').fill(name);
  typed();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL(/\/buy/);
}

async function payFor(page: Page, title: string, typed: () => void = () => {}) {
  await page.getByLabel('Phone number').fill('9876543210');
  typed();
  await page.getByLabel('State').selectOption('OD');
  typed();
  await page.getByRole('checkbox', { name: 'I am 18 or older' }).check();
  typed();
  await page.getByRole('checkbox', { name: /I agree/ }).check();
  typed();
  await page.locator('[data-checkout] button[type=submit], form button[type=submit]').last().click();
  await page.waitForURL(/\/pay\//);
  // AC-M21-29: wherever a learner pays, who sells is written.
  await expect(page.getByText(/Sold by Devsomeware Private Limited/).first()).toBeVisible();
  await page.getByRole('button', { name: /^Pay ₹/ }).click();
  await expect(page.getByRole('heading', { name: `You’re in. ${title} is ready.` })).toBeVisible({ timeout: 30_000 });
}

async function sellerPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signInWithPassword(page, SELLER);
  return page;
}

async function openCourse(page: Page, title: string) {
  await page.goto('/courses');
  await page.getByRole('link', { name: title }).first().click();
  await page.waitForURL(/\/courses\/[0-9a-f]{24}/);
  return new URL(page.url()).pathname.split('/').slice(0, 3).join('/');
}

test('J1: a teacher puts a course on sale by typing its price alone', async ({ browser }) => {
  const page = await sellerPage(browser);
  const course = await openCourse(page, 'Physics Basics');
  await page.goto(`${course}/selling`);
  await expect(page.getByText('Set a price, or make the course free, to put it on sale.')).toBeVisible();
  await page.getByRole('link', { name: 'Set a price' }).click();
  const modal = page.getByRole('dialog', { name: 'Course page' });
  // AC-M21-23: the price is the one thing selling asks a teacher to type.
  await modal.getByLabel('Price (rupees)').fill('499');
  await modal.getByRole('button', { name: 'Save changes' }).click();
  await said(modal, 'The course page is saved.');
  await expect(page.getByText('₹499 GST included')).toBeVisible();
  // The first time in a workspace, publishing asks for the teacher terms.
  await page.getByRole('button', { name: 'Publish course page' }).click();
  const terms = page.getByRole('dialog', { name: 'Teacher terms' });
  await terms.getByRole('checkbox', { name: 'I accept the teacher terms' }).check();
  await terms.getByRole('button', { name: 'Accept and publish' }).click();
  await said(terms, 'The course is on sale.');
  await expect(page.getByText('This course is on sale, on your own page and in the marketplace.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Unpublish course page' })).toBeVisible();
  // AC-M21-03: the page that sells is public, and sets no cookie on whoever reads it.
  const answer = await page.request.fetch(`${SHOP}/c/physics-basics`, { headers: { cookie: '' } });
  expect(answer.status()).toBe(200);
  expect(answer.headers()['set-cookie']).toBeUndefined();
  // AC-M21-18: whoever teaches here and may not sell sees nothing of it.
  const helper = await (await browser.newContext()).newPage();
  await signInWithPassword(helper, 'helper@seed.example.test');
  await expect(helper.getByRole('link', { name: 'My courses' })).toBeVisible();
  await expect(helper.getByRole('link', { name: 'Earnings' })).toHaveCount(0);
});

test('SIT-05: a link to a page on sale carries its title, description and picture, and a search engine is told what it may read', async ({
  browser,
  request,
}) => {
  // The cover its teacher gives a course is the picture its link shows.
  const page = await sellerPage(browser);
  await openCourse(page, 'Physics Basics');
  await page
    .locator('[data-banner] input[type=file]')
    .setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: PHOTO });
  await expect(page.getByRole('button', { name: 'Change cover' })).toBeVisible();

  // As a chat app reads a link: it runs no script, so what it shows must be in the head it is sent.
  const head = async (address: string) => {
    const answer = await request.get(address, { headers: { 'user-agent': 'WhatsApp/2.23.20.0' } });
    expect(answer.status()).toBe(200);
    const html = await answer.text();
    return html.slice(0, html.indexOf('</head>'));
  };
  const tag = (html: string, name: string) =>
    new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`).exec(html)?.[1];
  const known = (html: string) => /<link rel="canonical" href="([^"]*)"/.exec(html)?.[1];

  const sale = await head(`${SHOP}/c/physics-basics`);
  expect(known(sale)).toBe(`${SHOP}/c/physics-basics`);
  expect(sale).toContain(`<title>Physics Basics · ${SHOP_NAME}</title>`);
  expect(tag(sale, 'og:title')).toBe(`Physics Basics · ${SHOP_NAME}`);
  expect(tag(sale, 'og:description')).toBe(`A course by ${SHOP_NAME}. ₹499.`);
  expect(tag(sale, 'description')).toBe(`A course by ${SHOP_NAME}. ₹499.`);
  expect(tag(sale, 'og:url')).toBe(`${SHOP}/c/physics-basics`);
  expect(tag(sale, 'og:site_name')).toBe(SHOP_NAME);
  expect(tag(sale, 'twitter:card')).toBe('summary_large_image');
  const picture = tag(sale, 'og:image') ?? '';
  expect(picture).toMatch(new RegExp(`^${SHOP}/api/covers/[0-9a-f]{24}$`));
  const cover = await request.get(picture);
  expect(cover.status()).toBe(200);
  expect(cover.headers()['content-type']).toBe('image/jpeg');

  // A page with words of its own says them; without a cover or a logo it shows no picture.
  const free = await head(`${SHOP}/c/motion-in-one-dimension`);
  expect(tag(free, 'og:description')).toBe('Distance, time and speed, from the first idea.');
  expect(tag(free, 'og:image')).toBeUndefined();
  expect(tag(free, 'twitter:card')).toBe('summary');

  // The workspace's own page, and the marketplace: each known by one address; a search is no page of its own.
  const shop = await head(`${SHOP}/`);
  expect(known(shop)).toBe(`${SHOP}/`);
  expect(tag(shop, 'og:title')).toBe(SHOP_NAME);
  expect(tag(shop, 'og:description')).toMatch(
    new RegExp(`^\\d+ courses and tests on sale at ${SHOP_NAME}\\. Prices include GST\\.$`),
  );
  // The marketplace says the same of itself to every reader, one that nobody has heard of included: it is in the page
  // as the build keeps it.
  const unknown = await request.get('http://localhost:3100/explore?order=rated', {
    headers: { 'user-agent': 'a-reader-nobody-knows/1.0' },
  });
  const market = (await unknown.text()).split('</head>')[0] ?? '';
  expect(market).toContain('<title>Explore courses</title>');
  expect(tag(market, 'og:title')).toBe('Explore courses');
  expect(tag(market, 'og:site_name')).toBe('Aaksharkul');

  // What a search engine may read, host by host: the pages that are the same for everyone, and what they are drawn with.
  const BESIDE_PAGES = [
    'Allow: /sitemap.xml',
    'Allow: /_next/',
    'Allow: /api/covers/',
    'Allow: /api/address/logo',
    'Allow: /api/address/icon',
    'Allow: /icon.png',
    'Allow: /favicon.ico',
  ];
  const robots = async (origin: string) =>
    (await (await request.get(`${origin}/robots.txt`)).text()).trim().split(/\n+/);
  expect(await robots(SHOP)).toEqual([
    'User-Agent: *',
    'Allow: /$',
    'Allow: /?',
    'Allow: /c/',
    'Allow: /art/tile-',
    ...BESIDE_PAGES,
    'Disallow: /',
    'Disallow: /c/*/buy',
    `Sitemap: ${SHOP}/sitemap.xml`,
  ]);
  expect(await robots('http://localhost:3100')).toEqual([
    'User-Agent: *',
    'Allow: /explore',
    'Allow: /legal/',
    ...BESIDE_PAGES,
    'Disallow: /',
    'Sitemap: http://localhost:3100/sitemap.xml',
  ]);
  // A school that sells nothing, and an address nobody has.
  for (const origin of ['http://demo-university.localhost:3100', 'http://nobody-here.localhost:3100']) {
    expect(await robots(origin)).toEqual(['User-Agent: *', 'Disallow: /']);
    expect(await (await request.get(`${origin}/sitemap.xml`)).text()).toMatch(/<urlset[^>]*>\s*<\/urlset>\s*$/);
  }
  const listed = await (await request.get(`${SHOP}/sitemap.xml`)).text();
  expect(listed).toContain(`<loc>${SHOP}/</loc>`);
  expect(listed).toContain(`<loc>${SHOP}/c/physics-basics</loc>`);
  // The tab's icon at an address is its kind's building, which a search engine may fetch too.
  const icon = await request.get(`${SHOP}/icon.png`);
  expect(icon.status()).toBe(200);
  expect(new URL(icon.url()).pathname).toMatch(/^\/art\/tile-/);
  expect(await (await request.get('http://localhost:3100/sitemap.xml')).text()).toContain(
    '<loc>http://localhost:3100/explore</loc>',
  );
});

test('AC-M21-23: from signing up to a course on sale takes at most nine typed entries', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  // The browser answers for file storage, as in simple-course.spec.ts: what is counted is what a person types.
  await page.route(/X-Amz-Signature/, (route) =>
    route.fulfill({ headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } }),
  );
  let entries = 0;
  const type = async (label: string, value: string) => {
    await page.getByLabel(label, { exact: true }).filter({ visible: true }).fill(value);
    entries += 1;
  };
  const email = `tara.${run}@example.local`;
  await page.goto('/signup');
  await type('Your name', 'Tara Sen');
  await type('E-mail', email);
  await type('Password', 'tara-password-1');
  await page.getByRole('button', { name: 'Create account' }).click();
  await type('Code', await signUpCode(email));
  await page.getByRole('button', { name: 'Confirm' }).click();
  await type('Workspace name', `Talk Easy ${run}`);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/home$/);

  await page.getByRole('button', { name: 'New course' }).click();
  await type('Course title', 'Spoken English in 30 days');
  const box = page.getByRole('dialog', { name: 'New course' });
  await box
    .locator('input[type=file]')
    .setInputFiles({ name: 'Greetings.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  entries += 1;
  await box.getByRole('button', { name: 'Create course' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  await page.getByRole('button', { name: 'Publish course' }).click();
  const confirm = page.getByRole('dialog', { name: 'Publish “Spoken English in 30 days”?' });
  await confirm.getByRole('button', { name: 'Publish course' }).click();

  await page.getByRole('tab', { name: 'Selling' }).click();
  await page.getByRole('link', { name: 'Set a price' }).click();
  await type('Price (rupees)', '299');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('button', { name: 'Publish course page' }).click();
  await page.getByRole('checkbox', { name: 'I accept the teacher terms' }).check();
  await page.getByRole('button', { name: 'Accept and publish' }).click();
  await expect(page.getByText('This course is on sale, on your own page and in the marketplace.')).toBeVisible();
  expect(entries).toBeLessThanOrEqual(9);
});

test('J2: a new learner buys through the teacher’s own link with seven entries', async ({ browser }) => {
  const page = await buyerPage(browser);
  let entries = 0;
  const typed = () => void (entries += 1);
  await page.goto(`${SHOP}/c/physics-basics`);
  await expect(page.getByRole('heading', { name: 'Physics Basics' })).toBeVisible();
  await page.getByRole('link', { name: 'Buy for ₹499' }).first().click();
  await signInToBuy(page, MEERA, 'Meera Joshi', typed);
  await payFor(page, 'Physics Basics', typed);
  expect(entries).toBe(7);
  await page.getByRole('link', { name: 'Start learning' }).click();
  await expect(page).toHaveURL(new RegExp(`^${SHOP}/courses/[0-9a-f]{24}`));
  await expect(page.getByRole('heading', { name: 'Physics Basics' })).toBeVisible();

  // AC-M21-05: the teacher's sales list says where it came from and what is hers: Rs 499 less GST and 5 %.
  const seller = await sellerPage(browser);
  await seller.goto('/earnings');
  const row = seller.getByRole('row', { name: /Meera Joshi/ });
  await expect(row).toContainText('Own link');
  await expect(row).toContainText('₹401.74');
});

test('J3: a learner the marketplace brought buys, and the sale is the marketplace’s', async ({ browser }) => {
  const page = await buyerPage(browser);
  await page.goto('/explore');
  // The page arrives in two parts; the search box is typed in once the whole of it is there.
  const search = page.getByPlaceholder(/Search by name/);
  await expect(search).toHaveCount(1);
  await search.fill('physics basics');
  await page.keyboard.press('Enter');
  await page
    .getByRole('link', { name: /Physics Basics/ })
    .first()
    .click();
  await page.waitForURL(`${SHOP}/c/physics-basics`);
  await page.getByRole('link', { name: 'Buy for ₹499' }).first().click();
  await signInToBuy(page, KABIR, 'Kabir Sahu', () => {});
  await payFor(page, 'Physics Basics');

  // AC-M21-06: Rs 499 less GST and 20 %.
  const seller = await sellerPage(browser);
  await seller.goto('/earnings');
  const row = seller.getByRole('row', { name: /Kabir Sahu/ });
  await expect(row).toContainText('Marketplace');
  await expect(row).toContainText('₹338.30');
});

test('M26 P6: whoever pays is 18 or older; on a phone, a parent buys for a child, who opens the course', async ({
  browser,
}) => {
  const page = await buyerPage(browser);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${SHOP}/c/physics-basics`);
  await page.getByRole('link', { name: 'Buy for ₹499' }).first().click();
  await signInToBuy(page, `parent.${run}@buyers.example.test`, 'Sunita Rao');
  const parentBuys = page.getByText('For someone under 18, a parent or guardian buys it', { exact: false });
  await expect(parentBuys).toBeVisible();
  await page.getByLabel('Phone number').fill('9876543210');
  await page.getByLabel('State').selectOption('OD');
  await page.getByRole('checkbox', { name: /I agree/ }).check();
  await page.getByRole('checkbox', { name: 'This is for someone else' }).check();
  await expect(parentBuys).toBeHidden();
  const child = `child.${run}@buyers.example.test`;
  await page.getByLabel('Their e-mail, or their ID').fill(child);
  // Without the tick nothing is ordered: the form stays where it is.
  await page.getByRole('button', { name: /^Pay ₹/ }).click();
  await expect(page).toHaveURL(/\/buy/);
  await page.getByRole('checkbox', { name: 'I am 18 or older' }).check();
  await page.getByRole('button', { name: /^Pay ₹/ }).click();
  await page.waitForURL(/\/pay\//);
  await page.getByRole('button', { name: /^Pay ₹/ }).click();
  await expect(page.getByRole('heading', { name: 'Done. Physics Basics is theirs now.' })).toBeVisible({
    timeout: 30_000,
  });

  const theirs = await (await browser.newContext()).newPage();
  const since = Date.now() - 1_000;
  await theirs.goto(`${SHOP}/login`);
  await theirs.getByLabel('E-mail', { exact: true }).fill(child);
  await theirs.getByRole('button', { name: 'Send me a code' }).click();
  await theirs.getByLabel('Code', { exact: true }).fill(await addressCode(child, SHOP_NAME, since));
  await theirs.getByRole('button', { name: 'Sign in' }).click();
  await theirs.getByLabel('Your name').fill('Aarav Rao');
  await theirs.getByRole('button', { name: 'Continue' }).click();
  await theirs.waitForURL(`${SHOP}/home`);
  await theirs.goto(`${SHOP}/courses`);
  await expect(theirs.getByRole('link', { name: 'Physics Basics' }).first()).toBeVisible();
});

test('J4: a free course enrols without the gateway', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  const email = `free.${run}@buyers.example.test`;
  await page.goto(`${SHOP}/c/motion-in-one-dimension`);
  await page.getByRole('link', { name: 'Enrol for free' }).first().click();
  await signInToBuy(page, email, 'Sneha Patnaik', () => {});
  await page.getByLabel('Phone number').fill('9876500000');
  await page.getByLabel('State').selectOption('OD');
  await page.getByRole('checkbox', { name: /I agree/ }).check();
  await page.getByRole('button', { name: 'Enrol for free' }).click();
  // No payment page: the course itself.
  await expect(page).toHaveURL(new RegExp(`^${SHOP}/courses/[0-9a-f]{24}`), { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Motion in one dimension' })).toBeVisible();
});

test('J10 and J11: the buyer rates the course, finishes it and gets a certificate anyone can check', async ({
  browser,
}) => {
  const page = await (await browser.newContext()).newPage();
  const since = Date.now() - 1_000;
  await page.goto(`${SHOP}/login`);
  await page.getByLabel('E-mail', { exact: true }).fill(MEERA);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await page.getByLabel('Code', { exact: true }).fill(await addressCode(MEERA, SHOP_NAME, since));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(`${SHOP}/home`);
  await page.goto(`${SHOP}/purchases`);
  await page
    .getByRole('link', { name: /Physics Basics/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Rate this course' }).click();
  const rate = page.getByRole('dialog');
  await rate.getByRole('radio', { name: /5/ }).click();
  await rate.getByLabel('Your review').fill('The second lesson made velocity clear to me.');
  await rate.getByRole('button', { name: 'Post review' }).click();
  await said(rate, /Thanks/);
  // AC-M21-13: it shows on the page that sells, with its rating.
  await page.goto(`${SHOP}/c/physics-basics`);
  await expect(page.getByText('The second lesson made velocity clear to me.')).toBeVisible();

  // AC-M21-14: every lesson done, the course gives one certificate, valid for whoever checks its code.
  await page.goto(`${SHOP}/courses`);
  await page.getByRole('link', { name: 'Physics Basics' }).first().click();
  await page.waitForURL(/\/courses\/[0-9a-f]{24}/);
  const course = new URL(page.url()).pathname.split('/').slice(0, 3).join('/');
  for (const lesson of ['What is motion?', 'Speed and velocity']) {
    await page.goto(`${SHOP}${course}/content`);
    await page.getByRole('link', { name: lesson }).first().click();
    await page.getByRole('button', { name: 'Mark as done' }).click();
    await expect(page.getByRole('button', { name: 'Mark as done' })).toHaveCount(0);
  }
  await page.goto(`${SHOP}${course}`);
  const download = page.getByRole('link', { name: 'Download certificate' });
  await expect(async () => {
    await page.reload();
    await expect(download).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  // The code is printed on the certificate, and is the address its QR code leads to.
  const pdf = await page.request.get(new URL((await download.getAttribute('href')) ?? '', SHOP).href);
  const code = /\/v\/([A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5})/.exec((await pdf.body()).toString('latin1'))?.[1];
  expect(code).toBeTruthy();
  const anyone = await (await browser.newContext()).newPage();
  await anyone.goto(`/v/${code ?? ''}`);
  await expect(anyone.getByText('Meera Joshi')).toBeVisible();
  await expect(anyone.getByText('Physics Basics')).toBeVisible();
  // M25: at a workspace's address the check is of that workspace's certificates alone.
  await anyone.goto(`${SHOP}/v/${code ?? ''}`);
  await expect(anyone.getByText('Meera Joshi')).toBeVisible();
  await anyone.goto(`${MOCKS}/v/${code ?? ''}`);
  await expect(anyone.getByRole('heading', { name: 'No certificate has this code' })).toBeVisible();
});

test('J6: a learner asks for the money back inside the window; the course goes and a credit note comes', async ({
  browser,
}) => {
  const page = await (await browser.newContext()).newPage();
  const since = Date.now() - 1_000;
  await page.goto(`${SHOP}/login`);
  await page.getByLabel('E-mail', { exact: true }).fill(KABIR);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await page.getByLabel('Code', { exact: true }).fill(await addressCode(KABIR, SHOP_NAME, since));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(`${SHOP}/home`);
  await page.goto(`${SHOP}/purchases`);
  await page
    .getByRole('link', { name: /Physics Basics/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Request refund' }).click();
  const confirm = page.getByRole('dialog');
  await confirm.getByRole('button', { name: /^Refund ₹499/ }).click();
  await said(confirm, 'Refund started.');
  // AC-M21-10: the course is no longer theirs, and the credit note can be downloaded once it is drawn.
  await page.goto(`${SHOP}/courses`);
  await expect(page.getByRole('link', { name: 'Physics Basics' })).toHaveCount(0);
  await page.goto(`${SHOP}/purchases`);
  await page
    .getByRole('link', { name: /Physics Basics/ })
    .first()
    .click();
  await page.waitForURL(/order=/);
  const note = page.getByRole('link', { name: 'Download credit note' });
  await expect(async () => {
    await page.reload();
    await expect(note).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  const file = await page.request.get(new URL((await note.getAttribute('href')) ?? '', SHOP).href);
  expect(file.status()).toBe(200);
});

test('J8: the superadmin prepares the payouts that are due, takes the bank file and marks one paid', async ({
  browser,
}) => {
  const page = await (await browser.newContext()).newPage();
  await signInWithPassword(page, 'platform@seed.example.test');
  await page.goto('/platform/payouts');
  await page.getByRole('button', { name: 'Prepare payouts' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Prepare payouts' }).click();
  // AC-M21-11: the two sales of three weeks ago, each once; today's sales are still inside the refund window.
  const row = page.getByRole('row', { name: new RegExp(SHOP_NAME) }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  const bank = page.getByRole('link', { name: 'Download bank file' });
  const got = page.waitForEvent('download');
  await bank.click();
  expect((await got).suggestedFilename()).toMatch(/\.csv$/);
  await row.getByRole('link').first().click();
  await page.getByLabel('Bank reference (UTR)').fill('HDFC0000123456');
  await page.getByRole('button', { name: 'Mark paid' }).click();
  await expect(page.getByText('HDFC0000123456').first()).toBeVisible({ timeout: 15_000 });
  // The owner reads it on her own page.
  const seller = await sellerPage(browser);
  await seller.goto('/earnings/payouts');
  await expect(seller.getByText('Paid').first()).toBeVisible();
});

test('J12 and J13: a complaint is acknowledged by e-mail, and a report gets its time and is acted on', async ({
  browser,
}) => {
  const page = await (await browser.newContext()).newPage();
  const writer = `complaint.${run}@buyers.example.test`;
  await page.goto('/legal/contact');
  // AC-M21-16: who sells and who answers complaints are named.
  await expect(page.getByText('Devsomeware Private Limited').first()).toBeVisible();
  await expect(page.getByText('Anita Rao').first()).toBeVisible();
  await page.getByRole('link', { name: 'Raise a complaint' }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Your name').fill('Neha Kulkarni');
  await form.getByLabel('E-mail').fill(writer);
  await form.getByLabel('What happened').fill('The second lesson stops playing half way through.');
  await form.getByRole('button', { name: 'Send complaint' }).click();
  await expect(page.getByText(/CMP-[0-9A-Z]{5}-[0-9A-Z]{5}/).first()).toBeVisible();
  await expect
    .poll(
      async () =>
        Mail.parse(await (await fetch(`${MAILPIT}/api/v1/messages`)).json()).messages.some(
          (mail) => mail.To.some((to) => to.Address === writer) && /CMP-/.test(mail.Subject),
        ),
      { timeout: 60_000 },
    )
    .toBe(true);

  // AC-M21-28: a report from the foot of the address, then the superadmin takes the page off sale from it.
  await page.goto(`${SHOP}/c/motion-in-one-dimension`);
  await page.getByRole('link', { name: 'Report this page' }).click();
  await page.getByRole('radio', { name: /copied without asking/ }).click();
  await page.getByLabel('Tell us more').fill('These are my notes, scanned from my own book.');
  await page.getByLabel('Your e-mail').fill(writer);
  await page.getByRole('button', { name: 'Send report' }).click();
  const received = page.getByText(/Report RPT-[0-9A-Z-]+ received\. We act on it by/);
  await expect(received).toBeVisible();
  const number = (await received.textContent())?.match(/RPT-[0-9A-Z-]+/)?.[0] ?? '';
  const desk = await (await browser.newContext()).newPage();
  await signInWithPassword(desk, 'platform@seed.example.test');
  await desk.goto(`/platform/complaints?complaint=${number}`);
  await expect(desk.getByText(number).first()).toBeVisible();
  await desk.getByRole('link', { name: 'Take this page off sale' }).click();
  await desk.getByLabel('Your reason').fill('Copied notes; the owner was told.');
  await desk.getByRole('button', { name: 'Take off sale' }).click();
  await desk.waitForURL((url) => !url.searchParams.has('do'));
  // Whoever opens it now finds no page, also where a copy of it was kept for everyone a moment ago.
  await page.goto(`${SHOP}/c/motion-in-one-dimension`);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

test('a video on sale can be watched before buying, until its teacher takes that back', async ({ browser }) => {
  const teacher = await sellerPage(browser);
  const course = await openCourse(teacher, 'Waves and optics');
  const title = `Ripples ${run}`;
  await teacher.goto(`${course}/content`);
  await teacher.getByRole('link', { name: 'Add a video' }).click();
  const add = teacher.getByRole('dialog', { name: 'Add a video' });
  await add.getByLabel('Title').fill(title);
  await add.locator('input[type=file][accept*="video"]').setInputFiles('tests/e2e/fixtures/lecture.mp4');
  await expect(add.getByText(/· Uploaded/)).toBeVisible({ timeout: 30_000 });
  await add.getByRole('button', { name: 'Add lesson' }).click();
  await expect(add).toBeHidden();
  const menu = teacher.getByRole('button', { name: `Actions for ${title}` });
  await menu.click();
  await teacher.getByRole('menuitem', { name: 'Publish' }).click();
  const row = teacher
    .getByRole('listitem')
    .filter({ hasText: title })
    .filter({ hasNot: teacher.getByRole('listitem') });
  await expect(row.getByText('Published')).toBeVisible();
  await expect(teacher.getByRole('menu')).toHaveCount(0);

  // Made one from the lesson's menu, it opens for anyone on the page that sells, once the worker has prepared it.
  await menu.click();
  await teacher.getByRole('menuitem', { name: 'Make free preview' }).click();
  await expect(teacher.getByText(`Anyone can now watch “${title}” before buying.`, { exact: true })).toBeVisible();
  const visitor = await (await browser.newContext()).newPage();
  const watch = visitor.getByRole('listitem').filter({ hasText: title }).getByRole('link', { name: 'Free preview' });
  await expect(async () => {
    await visitor.goto(`${SHOP}/c/waves-and-optics`);
    await expect(watch).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 90_000 });

  // Taken back on the Selling tab, which lists it.
  await teacher.goto(`${course}/selling`);
  const listed = teacher.getByRole('listitem').filter({ hasText: title });
  await listed.getByRole('button', { name: 'Remove' }).click();
  await expect(teacher.getByText(`“${title}” is no longer a free preview.`, { exact: true })).toBeVisible();
  await expect(teacher.getByText('No free previews. Pick a short lesson that shows how you teach.')).toBeVisible();
  await expect(async () => {
    await visitor.goto(`${SHOP}/c/waves-and-optics`);
    await expect(visitor.getByRole('listitem').filter({ hasText: title })).toBeVisible({ timeout: 1_000 });
    await expect(watch).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
});

test('STO-15: where there are only tests, a series is put on sale and bought, and nothing speaks of courses', async ({
  browser,
}) => {
  const teacher = await (await browser.newContext()).newPage();
  await signInWithPassword(teacher, 'faculty1@seed.example.test');
  await teacher.goto('/switch?w=sunday-mock-tests&next=/tests/series');
  await teacher.getByRole('link', { name: 'Sunday Mock Tests 2027' }).first().click();
  await teacher.getByRole('link', { name: 'Selling' }).click();
  await teacher.getByRole('link', { name: 'Set a price' }).click();
  const modal = teacher.getByRole('dialog', { name: 'Series page' });
  await modal.getByLabel('Price (rupees)').fill('99');
  await modal.getByLabel('Web address').fill('mocks-2027');
  await modal.getByRole('button', { name: 'Save changes' }).click();
  await said(modal, 'The series page is saved.');
  await teacher.getByRole('button', { name: 'Publish series page' }).click();
  const terms = teacher.getByRole('dialog', { name: 'Teacher terms' });
  await terms.getByRole('checkbox', { name: 'I accept the teacher terms' }).check();
  await terms.getByRole('button', { name: 'Accept and publish' }).click();
  await said(terms, 'The series is on sale.');
  await expect(teacher.locator('main')).not.toContainText(/\bcourses?\b/i);
  await teacher.goto('/switch?w=demo-university&next=/home');

  const page = await buyerPage(browser);
  await page.goto(`${MOCKS}/c/mocks-2027`);
  await expect(page.locator('body')).not.toContainText(/\bcourses?\b/i);
  await page.getByRole('link', { name: 'Buy for ₹99' }).first().click();
  await signInToBuy(page, `mocks.${run}@buyers.example.test`, 'Arjun Mehta', undefined, 'Sunday Mock Tests');
  await expect(page.locator('body')).not.toContainText(/\bcourses?\b/i);
  await payFor(page, 'Sunday Mock Tests 2027');
  await page.getByRole('link', { name: 'Start learning' }).click();
  // AC-M21-24: the series is theirs, with its tests to take.
  await expect(page).toHaveURL(new RegExp(`^${MOCKS}/tests/series/[0-9a-f]{24}`));
  await expect(page.getByRole('heading', { name: 'Sunday Mock Tests 2027', exact: true })).toBeVisible();
  await expect(page.locator('[data-slot=sidebar-inset]')).not.toContainText(/\bcourses?\b/i);
});

test('M21 Q39: whoever is in the middle of a paid test gets no money back, and whoever got it back does not begin', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  // Saved again, the open test of the series is taken at the edge, where our database hears of it at the hand-in.
  const teacher = await (await browser.newContext()).newPage();
  await signInWithPassword(teacher, 'faculty1@seed.example.test');
  await teacher.goto('/switch?w=sunday-mock-tests&next=/tests');
  await teacher.getByRole('link', { name: 'Mock Test 2', exact: true }).first().click();
  await teacher.waitForURL(/\/tests\/[0-9a-f]{24}/);
  const paper = new URL(teacher.url()).pathname.replace(/\/edit$/, '');
  await teacher.goto(`${paper}/edit?new=settings`);
  const settings = teacher.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Next' }).click();
  await settings.getByRole('button', { name: 'Save changes' }).click();
  await expect(settings).toBeHidden();
  await teacher.goto('/switch?w=demo-university&next=/home');

  const buyers = await Promise.all(
    ['Writing', 'Waiting'].map(async (name) => {
      const page = await buyerPage(browser);
      await page.goto(`${MOCKS}/c/mocks-2027`);
      await page.getByRole('link', { name: 'Buy for ₹99' }).first().click();
      const email = `${name.toLowerCase()}.${run}@buyers.example.test`;
      await signInToBuy(page, email, `${name} Buyer`, undefined, 'Sunday Mock Tests');
      await payFor(page, 'Sunday Mock Tests 2027');
      await page.goto(`${MOCKS}${paper}`);
      await ready(page);
      return page;
    }),
  );
  const askRefund = async (from: Page) => {
    const page = await from.context().newPage();
    await page.goto(`${MOCKS}/purchases`);
    await page.getByRole('link', { name: /Sunday Mock Tests 2027/ }).click();
    await page.getByRole('button', { name: 'Request refund' }).click();
    const confirm = page.getByRole('dialog');
    await confirm.getByRole('button', { name: /^Refund ₹99/ }).click();
    return confirm;
  };

  const [writing, waiting] = buyers;
  const taking = await startTest(writing, 'written test');
  await expect(taking.getByText('The first option')).toBeVisible();
  await expect(await askRefund(writing)).toContainText('You have started a test of this');
  // The test goes on, and is handed in.
  await handIn(taking);
  await expect(taking.getByRole('heading', { name: /^Handed in at / })).toBeVisible();

  await said(await askRefund(waiting), 'Refund started.');
  // Its start page is still open, with the paper and a ticket on the device.
  const refused = await startTest(waiting, 'written test');
  await expect(refused.getByText('You are no longer in this test.', { exact: false })).toBeVisible();
});
