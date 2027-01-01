import { expect, test, type Page } from '@playwright/test';
import { signInWithCode, signInWithPassword } from './sign-in';

// M25, part 2 (SIT-01 to SIT-03, SIT-06; J1 to J4, J7, J8). The seed's three workspaces of one owner: Kaveri Coaching
// Centre has not asked for its own domain, Nalanda Tutorials waits for its record, Sahyadri Institute is connected at
// `learn.sahyadri.example`, which the browser opens on this computer (playwright.config.ts). The looks at a domain's
// record and its certificate are the worker's, proven with the DNS stood in for in tests/integration/sites.test.ts:
// here a look asks the computer's own resolver for a name under `.example`, which no resolver knows, and nothing below
// waits for its answer.

test.describe.configure({ mode: 'serial' });

const OWNER = 'domains@seed.example.test';
const KAVERI = 'Kaveri Coaching Centre';
const portOf = (baseURL: string | undefined) => new URL(baseURL ?? 'http://localhost:3100').port;
const ownOf = (baseURL: string | undefined) => `http://learn.sahyadri.example:${portOf(baseURL)}`;

// The owner on the main site, in one of their workspaces, at a section of its Settings.
async function inSettings(page: Page, slug: string, section: string) {
  await page.goto(`/switch?w=${slug}&next=${encodeURIComponent(`/settings?section=${section}`)}`);
  await expect(page).toHaveURL(new RegExp(`/settings\\?section=${section}$`));
}

test('an Owner asks for an own domain, and the platform names its price and turns it on', async ({ browser }) => {
  // J2 first: the price a year, which the workspace reads with its GST.
  const office = await (await browser.newContext()).newPage();
  await signInWithPassword(office, 'platform@seed.example.test');
  await office.goto('/platform/selling?section=addon');
  await expect(office.getByText('Not set')).toBeVisible();
  await office.getByRole('button', { name: 'Edit' }).click();
  const price = office.getByRole('dialog', { name: 'Own domain' });
  await price.getByLabel(/^Price a year, before GST \(rupees\)/).fill('2999');
  await price.getByRole('button', { name: 'Save changes' }).click();
  await expect(price).toBeHidden();
  await expect(office.getByText('₹3,538.82')).toBeVisible();

  // J1: the line under the address, the window, the request.
  const owner = await (await browser.newContext()).newPage();
  await signInWithPassword(owner, OWNER);
  await inSettings(owner, 'kaveri-coaching-centre', 'brand');
  await expect(owner.getByText('Not included')).toBeVisible();
  await owner.getByRole('button', { name: 'Get your own domain' }).click();
  const ask = owner.getByRole('dialog', { name: 'Get your own domain' });
  await expect(ask.getByText('₹2,999')).toBeVisible();
  await expect(ask.getByText('+ 18 % GST, ₹3,538.82 in all. Nothing is charged now.')).toBeVisible();
  await ask.getByLabel('Anything we should know').fill('We own kaveri.example.');
  await ask.getByRole('button', { name: 'Send request' }).click();
  await expect(ask).toBeHidden();
  await expect(owner.getByText(/^Requested on \d{1,2} \w{3} \d{4}/)).toBeVisible();
  await expect(owner.getByRole('button', { name: 'Get your own domain' })).toHaveCount(0);

  // J2: the console lists who asked; the paid day and its note are written down, and the add-on turned on.
  await office.goto('/platform/workspaces?addon=asked');
  await expect(office.getByRole('columnheader', { name: 'Asked on' })).toBeVisible();
  await office.getByRole('link', { name: new RegExp(KAVERI) }).click();
  const window = office.getByRole('dialog', { name: KAVERI });
  await expect(window.getByText(/^Asked for an own domain on /)).toBeVisible();
  await window.getByRole('link', { name: 'Change add-on' }).click();
  await expect(window.getByRole('heading', { name: 'Own domain add-on' })).toBeVisible();
  await window.getByLabel(/^Paid until/).fill('2027-12-31');
  await window.getByLabel(/^Note/).fill('Invoice 14, by bank transfer');
  await window.getByRole('button', { name: 'Save changes' }).click();
  await expect(window.getByRole('link', { name: 'Change add-on' })).toBeVisible();
  await window.getByRole('link', { name: 'Change', exact: true }).click();
  await window.getByRole('checkbox', { name: /^Own site/ }).setChecked(true);
  await window.getByRole('button', { name: 'Save' }).click();
  await expect(window.getByText('Own domain add-on, paid until 31 Dec 2027')).toBeVisible();
  // Answered, it is no longer among those who wait.
  await office.keyboard.press('Escape');
  await expect(office.getByRole('link', { name: new RegExp(KAVERI) })).toHaveCount(0);

  // J3: the section is there, with no domain yet.
  await inSettings(owner, 'kaveri-coaching-centre', 'site');
  await expect(owner.getByText('None yet. Add one if you own a domain: your address works without it.')).toBeVisible();
  await expect(owner.getByText('31 Dec 2027')).toBeVisible();
  await office.context().close();
  await owner.context().close();
});

test('the Owner adds a domain, reads the one record to put in, and removes the domain again', async ({ page }) => {
  await signInWithPassword(page, OWNER);
  await inSettings(page, 'kaveri-coaching-centre', 'site');
  await page.getByRole('button', { name: 'Add domain' }).click();
  const add = page.getByRole('dialog', { name: 'Add your domain' });
  // What is no domain is said at the box.
  await add.getByLabel('Domain', { exact: true }).fill('kaveri');
  await add.getByRole('button', { name: 'Add domain' }).click();
  await expect(add.getByText('Enter a domain like learn.yourschool.com.')).toBeVisible();
  // An address pasted whole is read as its name.
  await add.getByLabel('Domain', { exact: true }).fill('https://Learn.Kaveri.example/courses');
  await add.getByRole('button', { name: 'Add domain' }).click();
  await expect(add).toBeHidden();

  // J4: the domain, how it stands, the steps and the record, each value to copy.
  const section = page.getByRole('main');
  await expect(section.getByText('learn.kaveri.example').first()).toBeVisible();
  await expect(section.getByText('Waiting for its record')).toBeVisible();
  await expect(section.getByRole('listitem').filter({ hasText: 'Add the record' })).toBeVisible();
  await expect(section.getByRole('heading', { name: 'Add this record where you bought your domain' })).toBeVisible();
  await expect(section.getByText('CNAME', { exact: true })).toBeVisible();
  await expect(section.getByText(/^[0-9a-f]{16}\.connect\.localhost$/)).toBeVisible();
  await expect(section.getByRole('button', { name: 'Copy name' })).toBeVisible();
  await expect(section.getByRole('button', { name: 'Copy value' })).toBeVisible();
  await expect(section.getByRole('button', { name: 'Check now' })).toBeVisible();
  // The line in Your brand follows.
  await inSettings(page, 'kaveri-coaching-centre', 'brand');
  await expect(page.getByText('waiting for its record')).toBeVisible();
  await page.getByRole('link', { name: 'Open', exact: true }).click();
  await expect(page).toHaveURL(/section=site$/);

  // Removing asks first, and names the domain.
  await page.getByRole('button', { name: 'Remove domain' }).click();
  const question = page.getByRole('alertdialog', { name: 'Remove learn.kaveri.example?' });
  await question.getByRole('button', { name: 'Remove domain' }).click();
  await expect(page.getByText('None yet. Add one if you own a domain: your address works without it.')).toBeVisible();
});

test('a connected domain opens the school under its own name, and its address leads there', async ({
  page,
  request,
  baseURL,
}) => {
  const own = ownOf(baseURL);
  const address = `http://sahyadri-institute.localhost:${portOf(baseURL)}`;
  // SIT-06: at a school without the add-on our name stands at the foot; at this one it does not.
  await page.goto(`http://evening-coding-club.localhost:${portOf(baseURL)}/login`);
  await expect(page.locator('body')).toContainText('Powered by Aaksharkul');
  await page.goto(`${own}/`);
  await expect(page).toHaveURL(`${own}/login`);
  await expect(page.getByRole('heading', { name: 'Sign in to Sahyadri Institute' })).toBeVisible();
  await expect(page.getByText('Aaksharkul')).toHaveCount(0);

  // A link to the domain, shared: what a chat app reads of it, without a script, names the school and not us.
  for (const path of ['/', '/login']) {
    const read = await request.get(`http://localhost:${portOf(baseURL)}${path}`, {
      headers: { host: new URL(own).host, 'user-agent': 'WhatsApp/2.23.20.0' },
    });
    const head = (await read.text()).split('</head>')[0] ?? '';
    expect(head).toContain('<meta name="description" content="Sign in to Sahyadri Institute."/>');
    expect(head).not.toContain('Aaksharkul');
  }

  // J8: the free address leads to the same page on the domain.
  await page.goto(`${address}/login`);
  await expect(page).toHaveURL(`${own}/login`);

  // J7: a student signs in there with a code, and their pages do not say our name.
  await signInWithCode(page, 'learner@seed.example.test', own, 'Sahyadri Institute');
  await expect(page.getByRole('main')).toBeVisible();
  await expect(page.getByText('Aaksharkul')).toHaveCount(0);
});

test('someone signed in on the main site arrives at the domain with no code, also by its address', async ({
  page,
  baseURL,
}) => {
  const own = ownOf(baseURL);
  await signInWithPassword(page, OWNER);
  await page.goto(`${own}/hop?next=%2Fhome`);
  await expect(page).toHaveURL(`${own}/home`);
  await expect(page.getByText('You teach at Sahyadri Institute. This is what your students see.')).toBeVisible();
  // The address's own start of a hop goes to the domain first, so the session is of one host.
  await page.context().clearCookies({ domain: 'learn.sahyadri.example' });
  await page.goto(`http://sahyadri-institute.localhost:${portOf(baseURL)}/hop?next=%2Fhome`);
  await expect(page).toHaveURL(`${own}/home`);
});

test('a domain that waits shows its record and what the last look found, to its Owner', async ({ page }) => {
  await signInWithPassword(page, OWNER);
  await inSettings(page, 'nalanda-tutorials', 'site');
  const section = page.getByRole('main');
  await expect(section.getByText('learn.nalanda.example').first()).toBeVisible();
  await expect(section.getByText('7f3c2a9b1d4e5f60.connect.localhost')).toBeVisible();
  await expect(
    section.getByText(/We have not found a record for learn\.nalanda\.example yet\. .* Last looked on /),
  ).toBeVisible();
  // A connected one says so, with the way to it.
  await inSettings(page, 'sahyadri-institute', 'site');
  await expect(section.getByText('Connected', { exact: true })).toBeVisible();
  await expect(section.getByRole('link', { name: 'Open', exact: true })).toHaveAttribute(
    'href',
    /^http:\/\/learn\.sahyadri\.example/,
  );
  await expect(section.getByText(/leads to your domain/)).toBeVisible();
});

// The live site's web server asks this before it fetches a certificate for a name, on its own machine and by number.
// Nobody who asks by a name of the site learns which names are on their way.
test('the question before a certificate is answered on this machine alone', async ({ request, baseURL }) => {
  const port = portOf(baseURL);
  const known = async (by: string, domain: string) =>
    (
      await request.get(`http://127.0.0.1:${port}/api/address/known?domain=${domain}`, { headers: { host: by } })
    ).status();
  const number = `127.0.0.1:${port}`;
  expect(await known(number, 'sahyadri-institute.localhost')).toBe(200);
  expect(await known(number, 'learn.sahyadri.example')).toBe(200);
  expect(await known(number, 'nobody-has-this.localhost')).toBe(404);
  expect(await known(number, 'nobody.example')).toBe(404);
  for (const by of [`localhost:${port}`, `sahyadri-institute.localhost:${port}`, `learn.sahyadri.example:${port}`]) {
    expect(await known(by, 'sahyadri-institute.localhost')).toBe(404);
    expect(await known(by, 'learn.sahyadri.example')).toBe(404);
  }
});

test('a certificate of a workspace with its own domain is checked there, in the workspace’s name', async ({
  page,
  baseURL,
}) => {
  // SIT-06: the seeded student's certificate. The page that checks its code names the workspace as who issued it.
  await page.goto(`${ownOf(baseURL)}/v/SAHYA-DR234`);
  await expect(page.getByText('Issued by Sahyadri Institute')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tara Menon' })).toBeVisible();
  await expect(page.getByText('Spoken English')).toBeVisible();
  await expect(page.getByText('Aaksharkul')).toHaveCount(0);
  // At the main site the code says the same. At another workspace's address it is nobody's.
  await page.goto(`http://localhost:${portOf(baseURL)}/v/SAHYA-DR234`);
  await expect(page.getByText('Issued by Sahyadri Institute')).toBeVisible();
  await page.goto(`http://kaveri-coaching-centre.localhost:${portOf(baseURL)}/v/SAHYA-DR234`);
  await expect(page.getByRole('heading', { name: 'No certificate has this code' })).toBeVisible();
});

// A picture to choose: one white dot, which the browser cuts to the page's frame.
const DOT = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test('the Owner builds a landing page, publishes it, and takes it offline again', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const own = ownOf(baseURL);
  await signInWithPassword(page, OWNER);
  await inSettings(page, 'sahyadri-institute', 'site');
  await expect(page.getByRole('main').getByText('Not published')).toBeVisible();
  await page.getByRole('link', { name: 'Open site editor' }).click();
  await expect(page).toHaveURL(/\/site$/);
  const state = page.locator('header [role=status]');
  const draft = page.frameLocator('iframe[title="Your site as it would look"]');
  const parts = page.getByRole('navigation', { name: 'Parts of your site' });
  const all = page.getByRole('button', { name: 'All parts' });
  // J5 step 2: it opens on a page that needs nothing typed. This workspace sells nothing, so it welcomes.
  await expect(draft.getByRole('heading', { level: 1, name: 'Sahyadri Institute' })).toBeVisible();
  await expect(draft.getByText('Welcome to Sahyadri Institute')).toBeVisible();
  await expect(state).toHaveText('Saved · Not published');

  // Step 3: a change is saved as a draft, and the page beside it shows it.
  await parts.getByRole('button', { name: /^Welcome/ }).click();
  await page.getByLabel(/^Headline/).fill('Seats for 2027 are open');
  await expect(draft.getByRole('heading', { level: 1, name: 'Seats for 2027 are open' })).toBeVisible();
  await expect(state).toHaveText('Saved · Not published');
  // A picture is cut in the browser, sent to storage, and part of the draft.
  await page.getByLabel('Picture (optional)').setInputFiles({ name: 'hall.png', mimeType: 'image/png', buffer: DOT });
  await expect(page.getByRole('button', { name: 'Change picture' })).toBeVisible({ timeout: 20_000 });
  await expect(draft.locator('img[src^="/api/files/"]')).toBeVisible();
  await all.click();

  // Another template, a question added in its window, and a section moved up.
  await parts.getByRole('button', { name: /^Template/ }).click();
  await page.getByRole('radio', { name: /^Academy/ }).check();
  await all.click();
  await parts.getByRole('button', { name: /^Questions/ }).click();
  await page.getByRole('switch', { name: 'Show this section' }).check();
  await page.getByRole('button', { name: 'Add a question' }).click();
  const ask = page.getByRole('dialog', { name: 'Add a question' });
  await ask.getByLabel('Question', { exact: true }).fill('When are the classes?');
  await ask.getByLabel('Answer', { exact: true }).fill('On weekday evenings from 6.30.');
  await ask.getByRole('button', { name: 'Add question' }).click();
  await expect(ask).toBeHidden();
  await expect(draft.getByText('When are the classes?')).toBeVisible();
  // What is removed comes back with Undo.
  await page.getByRole('button', { name: 'Remove When are the classes?' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('When are the classes?', { exact: true })).toBeVisible();
  await all.click();
  await parts.getByRole('button', { name: 'Move Questions up' }).click();
  await expect(
    parts
      .getByRole('listitem')
      .filter({ hasText: /Shown|Hidden/ })
      .nth(4),
  ).toContainText('Questions');

  // Nobody sees a draft: the domain still opens on the sign-in.
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`${own}/`);
  await expect(visitor).toHaveURL(`${own}/login`);

  // Step 4: Publish site. A visitor at the domain gets the page, in the workspace's name and with its picture.
  await expect(state).toHaveText('Saved · Not published');
  await page.getByRole('button', { name: 'Publish site' }).click();
  await expect(state).toHaveText(/^Published /);
  await visitor.goto(`${own}/`);
  await expect(visitor).toHaveURL(`${own}/`);
  await expect(visitor.getByRole('heading', { level: 1, name: 'Seats for 2027 are open' })).toBeVisible();
  await expect(visitor.locator('[data-site=academy]')).toBeVisible();
  await expect(visitor.getByText('When are the classes?')).toBeVisible();
  await expect(visitor.getByText('Aaksharkul')).toHaveCount(0);
  await expect(visitor).toHaveTitle('Sahyadri Institute');
  const shown = visitor.locator('img[src^="/api/address/picture/"]');
  await expect(shown).toBeVisible();
  expect(await shown.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(1600);
  // Its free address leads to the domain, and Sign in is one press away.
  await visitor.goto(`http://sahyadri-institute.localhost:${portOf(baseURL)}/`);
  await expect(visitor).toHaveURL(`${own}/`);
  await visitor.getByRole('banner').getByRole('link', { name: 'Sign in' }).click();
  await expect(visitor).toHaveURL(`${own}/login`);

  // Step 5: a later change is a draft again; and the site is taken offline from the menu.
  await parts.getByRole('button', { name: /^Welcome/ }).click();
  await page.getByLabel(/^Button text/).fill('Join us');
  await expect(state).toHaveText('Saved · Changes not published');
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Take site offline' }).click();
  const question = page.getByRole('alertdialog', { name: 'Take your site offline?' });
  await question.getByRole('button', { name: 'Take site offline' }).click();
  await expect(state).toHaveText('Saved · Not published');
  await visitor.goto(`${own}/`);
  await expect(visitor).toHaveURL(`${own}/login`);
  // The row in Settings says how it stands.
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('main').getByText('Not published')).toBeVisible();
});
