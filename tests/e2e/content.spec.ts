import { expect, test, type Browser, type Page } from '@playwright/test';
import { z } from 'zod';
import { signedInPage } from './sign-in';
import { said } from './said';

// M02 T11, M03b T2 and T4. Fixture users come from `npm run db:seed:e2e` and share E2E_PASSWORD; storage is RustFS and
// mail is Mailpit from the compose stack, and Playwright starts the worker that transcodes and sends the email.
const MAILPIT = 'http://localhost:8025';
const COURSE = 'DEMO1602 · Programming in C · 2026-ODD · A';
const run = String(Date.now()).slice(-6);

const MessageList = z.object({
  messages: z.array(z.object({ ID: z.string(), Subject: z.string(), To: z.array(z.object({ Address: z.string() })) })),
});
const Message = z.object({ HTML: z.string() });

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await signedInPage(browser, email);
  // My courses shows ten a page and earlier runs leave offerings behind, so search for the seeded one.
  await page.goto('/courses');
  await page.getByLabel('Search courses', { exact: true }).fill(COURSE);
  await page.getByLabel('Search courses', { exact: true }).press('Enter');
  await expect(page).toHaveURL((url) => url.searchParams.get('q') === COURSE);
  await page.getByRole('link', { name: COURSE }).click();
  // M03b frame: the classroom header names the course; the code, term and section sit above it.
  await expect(page.getByRole('heading', { name: 'Programming in C', exact: true })).toBeVisible();
  return page;
}

test('faculty builds a module, reorders it from the keyboard and publishes a video; a student keeps the progress', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const faculty = await signedIn(browser, 'faculty1@seed.example.test');
  await faculty.getByRole('tab', { name: 'Lessons' }).click();

  // M20 T15: every module is a card, one open at a time.
  const unit = `Unit ${run}`;
  await faculty.getByRole('link', { name: 'Add a module' }).click();
  const moduleDialog = faculty.getByRole('dialog', { name: 'Add a module' });
  await moduleDialog.getByLabel('Module name').fill(unit);
  await moduleDialog.getByRole('button', { name: 'Add module' }).click();
  await expect(moduleDialog).toBeHidden();

  // AC-M03b-1: the new module (last) moves up one place from its menu, which the keyboard reaches.
  const order = () => faculty.locator('h3 a[href*="?module="]').allInnerTexts();
  const last = (await order()).length - 1;
  expect((await order()).findIndex((text) => text.includes(unit))).toBe(last);
  const menu = faculty.getByRole('button', { name: `Actions for ${unit}` });
  await menu.focus();
  await menu.press('Enter');
  await faculty.getByRole('menuitem', { name: 'Move up' }).press('Enter');
  await expect.poll(async () => (await order()).findIndex((text) => text.includes(unit))).toBe(last - 1);

  await faculty.locator('h3 a[href*="?module="]').filter({ hasText: unit }).click();
  await expect(faculty.getByRole('link', { name: unit })).toHaveAttribute('aria-expanded', 'true');

  // Two links, then the second goes first: dragged from the keyboard alone, and it stays there after a reload.
  for (const name of ['Arrays', 'Strings']) {
    await faculty.getByRole('link', { name: 'Add a link' }).click();
    const link = faculty.getByRole('dialog', { name: 'Add a link' });
    await link.getByRole('textbox', { name: 'Link' }).fill('https://example.com/notes');
    await link.getByLabel('Title').fill(`${name} ${run}`);
    await link.getByRole('button', { name: 'Add lesson' }).click();
    await expect(link).toBeHidden();
  }
  await faculty.reload();
  // The drag help and its live region are added once the page is interactive; a key pressed before then is lost.
  await expect(faculty.locator('[id^="DndLiveRegion"]').first()).toBeAttached();
  const handles = faculty.getByRole('button', { name: /^Move lesson: / });
  const handle = faculty.getByRole('button', { name: `Move lesson: Strings ${run}` });
  // Each step waits for what a screen reader is told, so no key arrives before the drag has started.
  const told = (text: RegExp, timeout = 5_000) =>
    expect(faculty.getByRole('status').filter({ hasText: text })).toHaveCount(1, { timeout });
  await handle.focus();
  await handle.press('Space');
  await told(/Strings \d+ is over position 2 of 2/);
  // The arrows are listened to a moment after Space; pressed again on the first row, the key changes nothing.
  await expect(async () => {
    await faculty.keyboard.press('ArrowUp');
    await told(/Strings \d+ is over position 1 of 2/, 1_000);
  }).toPass({ timeout: 10_000 });
  await faculty.keyboard.press('Space');
  await told(/Strings \d+ dropped at position 1 of 2/);
  await expect(async () => {
    await faculty.reload();
    await expect(handles.first()).toHaveAccessibleName(`Move lesson: Strings ${run}`, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });

  await faculty.getByRole('link', { name: 'Add a video' }).click();
  const lessonDialog = faculty.getByRole('dialog', { name: 'Add a video' });
  const title = `Pointers ${run}`;
  await lessonDialog.getByLabel('Title').fill(title);
  // AC-M02-01: the browser sends the file straight to object storage with a presigned PUT.
  await lessonDialog.locator('input[type=file][accept*="video"]').setInputFiles('tests/e2e/fixtures/lecture.mp4');
  await expect(lessonDialog.getByText(/· Uploaded/)).toBeVisible({ timeout: 30_000 });
  await lessonDialog.getByRole('button', { name: 'Add lesson' }).click();
  await expect(lessonDialog).toBeHidden();

  // The lesson's own row, not its module's, which holds every lesson; on a laptop its state is the badge.
  const row = faculty
    .getByRole('listitem')
    .filter({ hasText: title })
    .filter({ hasNot: faculty.getByRole('listitem') });
  await expect(row.getByText('Draft', { exact: true })).toBeVisible();
  await faculty.getByRole('button', { name: `Publish all: ${unit}` }).click();
  await expect(row.getByText('Published')).toBeVisible();
  // AC-M03b-2: the worker takes a frame of the new video as its thumbnail.
  await expect(async () => {
    await faculty.reload();
    await expect(row.locator('img')).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 90_000 });

  const student = await signedIn(browser, 'student01@seed.example.test');
  await student.getByRole('tab', { name: 'Lessons' }).click();
  await student.locator('aside a[href*="?module="]').filter({ hasText: unit }).click();
  // The resume bar may name the same lesson; either link opens it.
  await student
    .getByRole('link', { name: new RegExp(title) })
    .filter({ visible: true })
    .first()
    .click();
  await expect(student.getByRole('heading', { name: title })).toBeVisible();
  // The page looks again every 20 s while the video is being prepared; its Play then takes the notice's place.
  await student.getByRole('button', { name: 'Play', exact: true }).first().click({ timeout: 90_000 });
  const video = student.locator('video');
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 20_000 })
    .toBeGreaterThan(4);
  await video.evaluate((v: HTMLVideoElement) => v.pause());
  // The pause sends the progress beacon in the background; reload until the saved progress shows.
  await expect(async () => {
    await student.reload();
    // The lesson's status, not the line that says at what share it counts as done.
    await expect(student.getByText(/^[1-9]\d?% watched$/)).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
});

test('the course plan is written, its sessions added, edited and deleted, and publishing emails every student', async ({
  browser,
}) => {
  const faculty = await signedIn(browser, 'faculty1@seed.example.test');
  await faculty.getByRole('tab', { name: 'Course plan' }).click();

  // M03b: the plan text and each session are edited in dialogs.
  await faculty.getByRole('button', { name: 'Edit', exact: true }).click();
  const planDialog = faculty.getByRole('dialog', { name: 'How the course will run' });
  await planDialog.locator('.ProseMirror').click();
  await faculty.keyboard.press('ControlOrMeta+a');
  await faculty.keyboard.type(`Two lectures and one lab each week (run ${run}).`);
  await planDialog.getByRole('button', { name: 'Save changes' }).click();
  await said(planDialog, 'Plan saved.');
  await expect(planDialog).toBeHidden();

  // AC-M01b-09: the catalogue course's session plan, dated on Mondays, Wednesdays and Fridays.
  await faculty.getByRole('button', { name: 'Fill from the session plan' }).click();
  const fill = faculty.getByRole('dialog', { name: /^Fill from the course/ });
  await fill.getByLabel('First class').fill('2026-11-02');
  for (const day of ['Mon', 'Wed', 'Fri']) {
    await fill.getByRole('checkbox', { name: day }).check();
  }
  const replace = fill.getByRole('checkbox', { name: /^Replace the/ });
  if (await replace.count()) await replace.check();
  await fill.getByRole('button', { name: 'Fill sessions' }).click();
  await said(fill, 'Sessions filled.');
  await expect(fill).toBeHidden();
  await expect(faculty.getByText('Structure of a C program').first()).toBeVisible();

  const session = async (date: string, topic: string) => {
    await faculty.getByRole('button', { name: 'Add session' }).click();
    const add = faculty.getByRole('dialog', { name: 'Add a session' });
    await add.getByLabel('Date').fill(date);
    await add.getByLabel('Topic').fill(topic);
    await add.getByRole('button', { name: 'Add session' }).click();
    await expect(add).toBeHidden();
    await expect(faculty.getByText(topic, { exact: true })).toBeVisible();
  };
  await session('2026-11-02', `Pointers ${run}`);
  await session('2026-11-03', `Spare ${run}`);

  await faculty.getByRole('button', { name: `Actions for Pointers ${run}` }).click();
  await faculty.getByRole('menuitem', { name: 'Edit' }).click();
  const edit = faculty.getByRole('dialog', { name: 'Edit session' });
  await edit.getByLabel('Topic').fill(`Pointers and arrays ${run}`);
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit).toBeHidden();
  await expect(faculty.getByText(`Pointers and arrays ${run}`, { exact: true })).toBeVisible();

  await faculty.getByRole('button', { name: `Actions for Spare ${run}` }).click();
  await faculty.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(faculty.getByText(`Spare ${run}`, { exact: true })).toHaveCount(0);

  // Earlier runs left plan emails with the same subject; start from an empty inbox.
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  await faculty.getByRole('button', { name: /^Publish (plan|version \d+)$/ }).click();
  const confirm = faculty.getByRole('alertdialog');
  await confirm.getByRole('button', { name: /^Publish/ }).click();
  // Once published, the publish bar gives way to the version line (M03b).
  await expect(faculty.getByText(/^Version \d+ was published /)).toBeVisible();
  // AC-M02-04: the student's copy arrives with the calendar, syllabus, objectives, COs and POs.
  let id: string | undefined;
  await expect
    .poll(
      async () => {
        const { messages } = MessageList.parse(await (await fetch(`${MAILPIT}/api/v1/messages`)).json());
        id = messages.find(
          (m) =>
            m.Subject === 'Course plan: DEMO1602 Programming in C' &&
            m.To.some((t) => t.Address === 'student01@seed.example.test'),
        )?.ID;
        return id;
      },
      { timeout: 20_000 },
    )
    .toBeTruthy();
  const { HTML } = Message.parse(await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json());
  for (const section of ['Course calendar', 'Syllabus', 'Course objectives', 'Course outcomes', 'Program outcomes']) {
    expect(HTML).toContain(`>${section}</h2>`);
  }
  expect(HTML).toContain(`Pointers and arrays ${run}`);
  expect(HTML).toContain('Structure of a C program');
  expect(HTML).toContain('Basics of C (2+4+2 hours)');
});
