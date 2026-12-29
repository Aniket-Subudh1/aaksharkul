import { expect, test, type Browser, type Page } from '@playwright/test';
import { said } from './said';
import { SCHOOL, signedInPage } from './sign-in';

// M22 (§15.3): how a workspace's videos play, from the setting to the third device. The clip is made up, 13 seconds of a
// moving test picture and a tone, so that it is cut into three pieces in each of four qualities, in the kind of file an
// iPhone records (M22b):
//   ffmpeg -f lavfi -i testsrc2=size=1280x720:rate=30 -f lavfi -i sine=frequency=440:sample_rate=48000 -t 13
//     -c:v libx264 -preset veryfast -crf 44 -pix_fmt yuv420p -c:a aac -b:a 64k -shortest lecture-720p.mov
const COURSE = 'DEMO1602 · Programming in C · 2026-ODD · A';
const STUDENT = 'student10@seed.example.test';
const LAPTOP = { width: 1366, height: 768 };
const PHONE = { width: 360, height: 800 };
const run = String(Date.now()).slice(-6);
const unit = `Films ${run}`;
const title = `Friction ${run}`;
// The lesson's address, the same on the main site and at the school's.
let lesson = '';

test.describe.configure({ mode: 'serial' });

const player = (page: Page) => page.getByRole('group', { name: `Video: ${title}` });
const press = (page: Page, name: string) => player(page).getByRole('button', { name, exact: true }).first().click();
const watermark = (page: Page) => player(page).locator('[data-slot=watermark]');
const at = (page: Page) => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime);
const heightOf = (page: Page) => page.locator('video').evaluate((v: HTMLVideoElement) => v.videoHeight);

async function plays(page: Page) {
  const from = await at(page);
  await expect.poll(() => at(page), { timeout: 20_000 }).not.toBe(from);
}

async function openSettings(browser: Browser) {
  const admin = await signedInPage(browser, 'admin@seed.example.test');
  await admin.goto('/settings?section=video');
  const edit = admin.getByRole('button', { name: 'Edit' });
  const modal = admin.getByRole('dialog', { name: 'Video' });
  return { admin, edit, modal };
}

test('the Video settings are text until Edit; one device at once and 720p are saved', async ({ browser }) => {
  const { admin, edit, modal } = await openSettings(browser);
  await expect(admin.getByText('Devices at once')).toBeVisible();
  await expect(admin.getByRole('checkbox')).toHaveCount(0);

  await edit.click();
  await admin.keyboard.press('Escape');
  await expect(modal).toBeHidden();
  await expect(edit).toBeFocused();

  await edit.click();
  await modal.getByLabel('Devices at once').fill('7');
  await modal.getByRole('button', { name: 'Save changes' }).click();
  await expect(modal.getByText('Write a number from 1 to 5.')).toBeVisible();
  await modal.getByLabel('Devices at once').fill('1');
  await modal.getByRole('checkbox', { name: 'Make videos in 720p too' }).check();
  await modal.getByRole('button', { name: 'Save changes' }).click();
  await said(modal, 'Saved. Videos started from now on follow this.');
  await expect(admin.getByText('1 device', { exact: true })).toBeVisible();
  await expect(admin.getByText('On', { exact: true })).toBeVisible();
});

test('a teacher adds a video, and a student plays it in the quality they choose, their name on it', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const teacher = await signedInPage(browser, 'faculty1@seed.example.test');
  await teacher.goto('/courses');
  await teacher.getByLabel('Search courses', { exact: true }).fill(COURSE);
  await teacher.getByLabel('Search courses', { exact: true }).press('Enter');
  await teacher.getByRole('link', { name: COURSE }).click();
  await teacher.getByRole('tab', { name: 'Lessons' }).click();
  await teacher.getByRole('link', { name: 'Add a module' }).click();
  const newModule = teacher.getByRole('dialog', { name: 'Add a module' });
  await newModule.getByLabel('Module name').fill(unit);
  await newModule.getByRole('button', { name: 'Add module' }).click();
  await expect(newModule).toBeHidden();
  await teacher.locator('h3 a[href*="?module="]').filter({ hasText: unit }).click();
  await expect(teacher.getByRole('link', { name: unit })).toHaveAttribute('aria-expanded', 'true');

  await teacher.getByRole('link', { name: 'Add a video' }).click();
  const add = teacher.getByRole('dialog', { name: 'Add a video' });
  await add.getByLabel('Title').fill(title);
  await add.locator('input[type=file][accept*="video"]').setInputFiles('tests/e2e/fixtures/lecture-720p.mov');
  await expect(add.getByText(/· Uploaded/)).toBeVisible({ timeout: 30_000 });
  await add.getByRole('button', { name: 'Add lesson' }).click();
  await expect(add).toBeHidden();
  const row = teacher
    .getByRole('listitem')
    .filter({ hasText: title })
    .filter({ hasNot: teacher.getByRole('listitem') });
  await expect(row.getByText('Preparing…').filter({ visible: true })).toBeVisible();
  await teacher.getByRole('button', { name: `Publish all: ${unit}` }).click();
  await expect(row.getByText('Published')).toBeVisible();
  await row.getByRole('link', { name: title }).click();
  await expect(teacher).toHaveURL(/\/content\/[a-f\d]{24}$/);
  lesson = new URL(teacher.url()).pathname;
  // The page looks again by itself every 20 seconds.
  await expect(teacher.getByText('Ready to stream in 4 qualities, up to 720p.')).toBeVisible({ timeout: 120_000 });
  // Whoever teaches sees no name over the picture.
  await press(teacher, 'Play');
  await plays(teacher);
  await expect(watermark(teacher)).toHaveCount(0);
  await teacher.context().close();

  const student = await signedInPage(browser, STUDENT);
  await student.setViewportSize(LAPTOP);
  const asked: string[] = [];
  student.on('request', (request) => asked.push(request.url()));
  await student.goto(lesson);
  await expect(player(student)).toBeInViewport({ ratio: 1 });
  expect(asked.filter((url) => /\.(m3u8|m4s)/.test(url))).toEqual([]);

  await press(student, 'Play');
  await plays(student);
  await expect(watermark(student)).toHaveText(/ · student10@seed\.example\.test$/);
  // A window or a television of its own would show the picture without the name.
  await expect(player(student).getByRole('button', { name: 'Mini window' })).toHaveCount(0);
  expect(await student.locator('video').evaluate((v: HTMLVideoElement) => v.disablePictureInPicture)).toBe(true);
  const place = () => watermark(student).getAttribute('style');
  const first = await place();
  await expect.poll(place, { timeout: 15_000 }).not.toBe(first);

  // Over and over, so that it does not end while the menu is tried.
  await student.locator('video').evaluate((v: HTMLVideoElement) => {
    v.loop = true;
    void v.play();
  });
  await player(student).focus();
  await player(student).hover();
  await press(student, 'Speed and quality');
  await student.getByRole('menuitem', { name: /^Quality/ }).click();
  await expect(student.getByRole('menuitemradio')).toHaveText([
    /^Auto/,
    '720p0.6 GB',
    '480p0.3 GB',
    '360p0.2 GB',
    '240p, data saver0.1 GB',
  ]);
  await student.getByRole('menuitemradio', { name: /^240p/ }).click();
  await expect.poll(() => heightOf(student), { timeout: 15_000 }).toBe(240);

  await player(student).focus();
  await student.keyboard.press('f');
  await expect
    .poll(() =>
      student.evaluate(
        () => document.fullscreenElement?.contains(document.querySelector('[data-slot=watermark]')) ?? false,
      ),
    )
    .toBe(true);
  await student.keyboard.press('f');

  // Every piece came from the video's own folder of pieces: the file the teacher uploaded was never asked for.
  expect(asked.some((url) => url.includes('.m4s?'))).toBe(true);
  expect(asked.filter((url) => /\.(mov|mp4)/.test(url) && !url.includes('-hls-v1hd/'))).toEqual([]);

  // On a phone: the whole player on the first screen, and the lightest quality first.
  const phone = await browser.newContext({
    baseURL: SCHOOL,
    viewport: PHONE,
    hasTouch: true,
    isMobile: true,
    storageState: { ...(await student.context().storageState()), origins: [] },
  });
  await student.context().close();
  const small = await phone.newPage();
  await small.goto(lesson);
  await expect(player(small)).toBeInViewport({ ratio: 1 });
  await press(small, 'Play');
  await expect.poll(() => heightOf(small), { timeout: 20_000, intervals: [100] }).toBeGreaterThan(0);
  expect(await heightOf(small)).toBe(240);
  const sizes = await player(small)
    .getByRole('button')
    .evaluateAll((all) => all.map((b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)));
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(44);
  await phone.close();
});

test('a second device stops the first, which can take the video back', async ({ browser }) => {
  test.setTimeout(180_000);
  const saved: string[] = [];
  const open = async () => {
    const page = await signedInPage(browser, STUDENT);
    page.on('request', (request) => {
      if (request.url().endsWith('/api/beacon')) saved.push(page.url());
    });
    await page.goto(lesson);
    await press(page, 'Play');
    await plays(page);
    // The clip is shorter than the half minute between two questions to the server.
    await page.locator('video').evaluate((v: HTMLVideoElement) => {
      v.loop = true;
    });
    return page;
  };
  const first = await open();
  const second = await open();
  const stopped = (page: Page) => player(page).getByText('Playing on another device');
  await expect(stopped(first)).toBeVisible({ timeout: 45_000 });
  await expect(player(first).getByText(/Your course allows 1 device at a time/)).toBeVisible();
  await expect(stopped(second)).toHaveCount(0);
  // What was watched is saved after half a minute, then every two minutes and when it stops: not at every question.
  expect(saved.length).toBeGreaterThan(0);
  expect(saved.length).toBeLessThanOrEqual(3);

  await press(first, 'Watch here');
  await plays(first);
  await expect(stopped(second)).toBeVisible({ timeout: 45_000 });

  const { admin, edit, modal } = await openSettings(browser);
  await edit.click();
  await modal.getByLabel('Devices at once').fill('2');
  await modal.getByRole('checkbox', { name: 'Make videos in 720p too' }).uncheck();
  await modal.getByRole('button', { name: 'Save changes' }).click();
  await said(modal, 'Saved. Videos started from now on follow this.');
  await expect(admin.getByText('2 devices', { exact: true })).toBeVisible();
});
