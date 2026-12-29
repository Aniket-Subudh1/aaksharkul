import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import { signedInPage } from './sign-in';

// M22b (VID-12): a lesson's video on a bad line, to a real store: the connection breaks in the middle, and the tab is
// closed in the middle. The film is the small clip with 40 MB of nothing behind it, which a player passes over: three
// parts, the first 42% of it.
const COURSE = 'DEMO1602 · Programming in C · 2026-ODD · A';
const run = String(Date.now()).slice(-6);
const unit = `On the way ${run}`;

test.describe.configure({ mode: 'serial' });

function film(info: TestInfo, name: string): string {
  const clip = readFileSync('tests/e2e/fixtures/lecture.mp4');
  const rest = Buffer.alloc(40_000_000 + name.length - clip.length);
  rest.writeUInt32BE(rest.length, 0);
  rest.write('free', 4);
  // Two films of a run are two files, of two sizes.
  rest.write(name, 8);
  const path = info.outputPath(name);
  writeFileSync(path, Buffer.concat([clip, rest]));
  return path;
}

async function lessons(browser: Browser): Promise<Page> {
  const page = await signedInPage(browser, 'faculty1@seed.example.test');
  await page.goto('/courses');
  await page.getByLabel('Search courses', { exact: true }).fill(COURSE);
  await page.getByLabel('Search courses', { exact: true }).press('Enter');
  await page.getByRole('link', { name: COURSE }).click();
  await page.getByRole('tab', { name: 'Lessons' }).click();
  return page;
}
const openUnit = async (page: Page) => {
  const head = page.locator('h3 a[href*="?module="]').filter({ hasText: unit });
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
  await expect(head).toHaveAttribute('aria-expanded', 'true');
};
const lessonOf = (page: Page, title: string) => page.getByRole('button', { name: `Actions for ${title}` });

// The parts the store took, in the order it took them.
function partsOf(page: Page): number[] {
  const taken: number[] = [];
  page.on('response', (response) => {
    const part = new URL(response.url()).searchParams.get('partNumber');
    if (part && response.request().method() === 'PUT' && response.ok()) taken.push(Number(part));
  });
  return taken;
}
const LATER = /[?&]partNumber=[23]&/;

async function choose(page: Page, button: RegExp | string, ...paths: string[]) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: button }).click();
  await (await chooser).setFiles(paths);
}

test('a video whose connection breaks says so and goes on by itself, and no part goes twice', async ({
  browser,
}, info) => {
  const page = await lessons(browser);
  await page.getByRole('link', { name: 'Add a module' }).click();
  const newModule = page.getByRole('dialog', { name: 'Add a module' });
  await newModule.getByLabel('Module name').fill(unit);
  await newModule.getByRole('button', { name: 'Add module' }).click();
  await expect(newModule).toBeHidden();
  await openUnit(page);

  const taken = partsOf(page);
  const offline = page.context();
  await page.route(LATER, async (route) => {
    await expect.poll(() => taken).toEqual([1]);
    await offline.setOffline(true);
    await route.abort('internetdisconnected');
  });
  await page.getByRole('link', { name: 'Add a video' }).click();
  const add = page.getByRole('dialog', { name: 'Add a video' });
  await add.locator('input[type=file][accept*="quicktime"]').setInputFiles(film(info, `Pulleys ${run}.mp4`));
  await expect(add.getByLabel('Title')).toHaveValue(`Pulleys ${run}`);
  await expect(add.getByText(/· No connection\. It goes on by itself from 41\.9%\./)).toBeVisible();

  await page.unroute(LATER);
  await offline.setOffline(false);
  await expect(add.getByText(/· Uploaded/)).toBeVisible({ timeout: 20_000 });
  expect(taken.toSorted()).toEqual([1, 2, 3]);
  await add.getByRole('button', { name: 'Add lesson' }).click();
  await expect(add).toBeHidden();
  await expect(lessonOf(page, `Pulleys ${run}`)).toBeVisible();
  await page.context().close();
});

test('a video whose window or tab was closed goes on when the file is chosen again, or is removed for good', async ({
  browser,
}, info) => {
  const page = await lessons(browser);
  await openUnit(page);
  const taken = partsOf(page);
  // From here on, only the first part of a film arrives.
  await page.route(LATER, () => undefined);
  const levers = film(info, `Levers ${run}.mp4`);
  const stoppedOn = (tab: Page) => tab.getByRole('region', { name: 'Videos not here completely' });
  const stopped = stoppedOn(page);
  const leave = async () => {
    await page.reload();
    await openUnit(page);
  };
  await page.getByRole('link', { name: 'Add a video' }).click();
  const add = page.getByRole('dialog', { name: 'Add a video' });
  await add.locator('input[type=file][accept*="quicktime"]').setInputFiles(levers);
  await expect(add.getByText(/· Uploading 41\.9%/)).toBeVisible();
  await add.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(add).toBeHidden();
  await expect(stopped).toContainText(`Levers ${run}.mp4 is not here completely`);
  await expect(stopped).toContainText('Choose the file again and it goes on from where it stopped.');

  // Chosen again behind another film, it waits its turn and is named no more. Another tab still names it, and not the one
  // that is on its way here.
  await choose(page, /choose several/i, film(info, `Gears ${run}.mp4`), levers);
  await expect(page.getByRole('region', { name: 'Files being added' })).toContainText('41.9%');
  await expect(stopped).toHaveCount(0);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(stoppedOn(other)).toContainText(`Levers ${run}.mp4`);
  await expect(stoppedOn(other)).not.toContainText(`Gears ${run}.mp4`);
  await leave();
  await expect(stopped.getByRole('listitem')).toHaveCount(2);
  await other.reload();
  await expect(stoppedOn(other).getByRole('listitem')).toHaveCount(2);
  await other.close();
  expect(taken).toEqual([1, 1]);

  // One is not wanted any more.
  const gears = stopped.getByRole('listitem').filter({ hasText: `Gears ${run}` });
  await gears.getByRole('button', { name: 'Remove' }).click();
  const sure = page.getByRole('alertdialog', { name: `Remove “Gears ${run}.mp4”?` });
  await sure.getByRole('button', { name: 'Remove' }).click();
  await expect(gears).toHaveCount(0);

  await page.unroute(LATER);
  await choose(page, 'Choose the file', levers);
  await expect(page.getByText('1 lesson added')).toBeVisible({ timeout: 20_000 });
  expect(taken.toSorted()).toEqual([1, 1, 2, 3]);
  await expect(lessonOf(page, `Levers ${run}`)).toBeVisible();
  await expect(stopped).toHaveCount(0);
  await page.context().close();
});
