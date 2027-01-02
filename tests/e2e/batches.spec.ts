import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import writeXlsxFile from 'write-excel-file/node';
import { z } from 'zod';
import { choose } from './choose';
import { said } from './said';
import { addressCode, signedInPage, signInWithCode } from './sign-in';

// M23 (J1 to J5, J8, J9): an institute's batches. The seed's Evening Coding Club is an institute and faculty2 its owner;
// each test makes a course and batches of its own there.
const CLUB = 'http://evening-coding-club.localhost:3100';
const SCHOOL = 'Evening Coding Club';
const MAILPIT = 'http://localhost:8025';
const DAY = 86_400_000;
// A day in India, as a date box takes it.
const day = (from: number) => new Date(Date.now() + 5.5 * 3_600_000 + from * DAY).toISOString().slice(0, 10);

async function owner(browser: Browser): Promise<Page> {
  const page = await signedInPage(browser, 'faculty2@seed.example.test');
  await page.goto('/switch?w=evening-coding-club&next=/batches');
  await expect(page.getByRole('heading', { name: 'Batches', level: 1 })).toBeVisible();
  return page;
}

// Back to the university, where the other specs expect faculty2 to start.
test.afterAll(async ({ browser }) => {
  const page = await signedInPage(browser, 'faculty2@seed.example.test');
  await page.goto('/switch?w=demo-university');
  await expect(page.getByRole('button', { name: 'Demo University Workspace' })).toBeVisible();
  await page.context().close();
});

// A course with its first batch, published, and one lesson in it.
async function course(page: Page, title: string): Promise<string> {
  await page.goto('/courses');
  await page.getByRole('button', { name: 'New course' }).click();
  const make = page.getByRole('dialog', { name: 'New course' });
  await make.getByLabel('Course title').fill(title);
  await make.getByRole('button', { name: 'Create course' }).click();
  await expect(page).toHaveURL(/\/courses\/[0-9a-f]{24}$/);
  const path = new URL(page.url()).pathname;
  await page.goto(`${path}/content?new=lesson-link`);
  const lesson = page.getByRole('dialog', { name: 'Add a link' });
  await lesson.getByLabel('Title').fill('Loops in five minutes');
  await lesson.locator('input[name=url]').fill('https://example.com/loops');
  await lesson.getByRole('button', { name: 'Add lesson' }).click();
  await expect(lesson).toBeHidden();
  return path;
}

async function batch(page: Page, courseTitle: string, name: string): Promise<string> {
  await page.goto('/batches');
  await page.getByRole('link', { name: 'New batch' }).click();
  const make = page.getByRole('dialog', { name: 'New batch' });
  await choose(make, 'Course', courseTitle);
  await make.getByLabel('Batch name').fill(name);
  await make.getByRole('button', { name: 'Create batch' }).click();
  await expect(page).toHaveURL(/\/courses\/[0-9a-f]{24}$/);
  return new URL(page.url()).pathname;
}

// Someone the club has not seen before types the code they were e-mailed, and their name once.
async function firstTime(page: Page, email: string, name: string) {
  await page.getByLabel('Code', { exact: true }).fill(await addressCode(email, SCHOOL));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Your name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
}

async function addStudents(page: Page, path: string): Promise<Locator> {
  await page.goto(`${path}/people`);
  await page.getByRole('button', { name: 'Add students' }).click();
  return page.getByRole('dialog', { name: 'Add students' });
}

test('a batch is made from an earlier one, joined by its link and closed by its end date', async ({ browser }) => {
  test.setTimeout(120_000);
  const run = String(Date.now()).slice(-6);
  const title = `Python ${run}`;
  const page = await owner(browser);
  await course(page, title);

  // J1: the name and the first day are filled in; a last day before the first is refused beside its box.
  await page.goto('/batches');
  await page.getByRole('link', { name: 'New batch' }).click();
  const make = page.getByRole('dialog', { name: 'New batch' });
  await choose(make, 'Course', title);
  await expect(make.getByLabel('Batch name')).toHaveValue(`${title} · Batch 2`);
  await expect(make.getByLabel('Starts on')).toHaveValue(day(0));
  await make.getByLabel('Ends on').fill(day(-1));
  await make.getByRole('button', { name: 'Create batch' }).click();
  await expect(make.getByText('End the batch on or after the day it starts.')).toBeVisible();
  await make.getByLabel('Ends on').fill(day(90));
  await make.getByRole('button', { name: 'Create batch' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${title} · Batch 2`);
  const path = new URL(page.url()).pathname;

  // J2: the first batch's lessons, published at once.
  await page.getByRole('tab', { name: /Lessons/ }).click();
  await page.getByRole('link', { name: 'Copy from another batch' }).click();
  const copy = page.getByRole('dialog', { name: 'Copy lessons' });
  await copy.getByRole('checkbox', { name: /Publish the copied lessons now/ }).check();
  await copy.getByRole('button', { name: 'Copy lessons' }).click();
  await said(copy, new RegExp(`^1 lesson in 1 module copied from ${title}`));
  await expect(page.getByText('Loops in five minutes')).toBeVisible();

  // J4: once the batch is published, someone new joins by the link and has the lesson.
  await page.getByRole('button', { name: 'Publish course' }).click();
  await page
    .getByRole('dialog', { name: /^Publish “/ })
    .getByRole('button', { name: 'Publish course' })
    .click();
  await expect(page.getByRole('button', { name: 'Publish course' })).toHaveCount(0);
  const add = await addStudents(page, path);
  await add.getByRole('tab', { name: 'Join link' }).click();
  const link = (await add.getByText(/\/j\/[\w-]{24}$/).textContent())?.trim() ?? '';
  const email = `riya.${run}@example.local`;
  const learner = await (await browser.newContext({ baseURL: CLUB })).newPage();
  await learner.goto(link);
  await learner.getByLabel('Your e-mail').fill(email);
  await learner.getByRole('button', { name: 'Join course' }).click();
  await firstTime(learner, email, `Riya ${run}`);
  await expect(learner).toHaveURL(new RegExp(`${path}$`));
  const lesson = learner.getByRole('link', { name: /Loops in five minutes/ }).first();
  await learner.goto(`${path}/content`);
  await expect(lesson).toBeVisible();

  // Its last day passes: nobody new comes in, and whoever is in keeps everything.
  await page.goto(path);
  await page.getByRole('button', { name: 'Edit batch' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit batch' });
  await edit.getByLabel('Starts on').fill(day(-30));
  await edit.getByLabel('Ends on').fill(day(-1));
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Closed: the batch has ended')).toBeVisible();
  const late = await (await browser.newContext()).newPage();
  await late.goto(link);
  await expect(late.getByText('This batch has ended.', { exact: false })).toBeVisible();
  await expect(late.getByLabel('Your e-mail')).toHaveCount(0);
  await learner.reload();
  await expect(lesson).toBeVisible();

  // J9: the student turns this school's reminder e-mails off.
  await learner.goto('/profile');
  const reminders = learner.locator('section', { has: learner.getByRole('heading', { name: 'Reminder e-mails' }) });
  await expect(reminders.getByRole('definition')).toHaveText('On');
  await reminders.getByRole('button', { name: 'Edit' }).click();
  const setting = learner.getByRole('dialog', { name: 'Reminder e-mails' });
  await setting.getByRole('checkbox', { name: `${SCHOOL} can e-mail me reminders` }).uncheck();
  await setting.getByRole('button', { name: 'Save changes' }).click();
  await expect(setting).toBeHidden();
  await expect(reminders.getByRole('definition')).toHaveText('Off');
});

test('a list of sixty is added by the worker, and the row it could not add is named', async ({ browser }) => {
  test.setTimeout(120_000);
  const run = String(Date.now()).slice(-6);
  const page = await owner(browser);
  await course(page, `Java ${run}`);
  const path = await batch(page, `Java ${run}`, `Java ${run} · Evening`);

  // J3: 59 addresses, and an ID nobody here has in row 31.
  const add = await addStudents(page, path);
  await add.getByRole('tab', { name: 'From a spreadsheet' }).click();
  const people = Array.from({ length: 60 }, (_, i) => (i === 29 ? `NO-${run}` : `s${i}.${run}@example.local`));
  await add.getByLabel('Spreadsheet of students').setInputFiles({
    name: 'evening.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: await writeXlsxFile(['E-mail', ...people].map((value) => [{ value }])).toBuffer(),
  });
  await add.getByRole('button', { name: 'Add 60 students' }).click();
  await said(add, 'Adding 60 students. You can leave this page.');
  const last = page.getByRole('status').filter({ hasText: 'Your list of 60:' });
  await expect(last).toContainText('59 added · 1 not added', { timeout: 30_000 });
  await last.getByRole('link', { name: 'Show the row' }).click();
  const failed = page.getByRole('dialog', { name: /not added/i });
  await expect(failed.getByRole('listitem')).toHaveText([new RegExp(`Row 31.*NO-${run}.*No student here has this ID`)]);
  await page.keyboard.press('Escape');

  // J8: a test given to the batch. One of the sixty finds it among their tests; a student of the club who is not in the
  // batch does not.
  await page.goto('/tests');
  await page.getByRole('link', { name: 'New test' }).click();
  const test1 = page.getByRole('dialog', { name: 'New test' });
  await test1.getByLabel('Title').fill(`Java mock ${run}`);
  await test1.getByRole('button', { name: 'Create and add questions' }).click();
  await expect(page).toHaveURL(/\/tests\/[a-f\d]{24}\/edit/);
  const builder = new URL(page.url()).pathname;
  await page.getByRole('link', { name: 'Number', exact: true }).click();
  const question = page.getByRole('dialog', { name: /· Number$/ });
  await question.locator('.ProseMirror').first().click();
  await page.keyboard.type('How many bits are in a byte?');
  await question.getByLabel('Right answer').fill('8');
  await question.getByRole('button', { name: 'Next' }).click();
  await question.getByLabel('Marks', { exact: true }).fill('1');
  await question.getByRole('button', { name: 'Save question' }).click();
  await expect(question).toBeHidden();
  await page.goto(`${builder}?tab=share&new=who`);
  const who = page.getByRole('dialog', { name: 'Who takes it' });
  await who.getByRole('radio', { name: /^Batches, groups and people I choose/ }).check();
  await who.getByRole('checkbox', { name: new RegExp(`^Java ${run} · Evening`) }).check();
  await who.getByRole('button', { name: 'Save changes' }).click();
  await expect(who).toBeHidden();
  await expect(page.getByText('59 students', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Publish' }).first().click();
  await page
    .getByRole('alertdialog', { name: /^Publish/ })
    .getByRole('button', { name: 'Publish' })
    .click();
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toHaveCount(0);

  const inside = await (await browser.newContext()).newPage();
  await inside.goto(`${CLUB}/login`);
  await inside.getByLabel('E-mail', { exact: true }).fill(`s0.${run}@example.local`);
  await inside.getByRole('button', { name: 'Send me a code' }).click();
  await firstTime(inside, `s0.${run}@example.local`, `Sita ${run}`);
  await expect(inside).toHaveURL(`${CLUB}/home`);
  await inside.goto(`${CLUB}/tests`);
  await expect(inside.getByRole('link', { name: `Java mock ${run}` })).toBeVisible();
  const outside = await (await browser.newContext()).newPage();
  await signInWithCode(outside, 'student01@seed.example.test', CLUB, SCHOOL);
  await outside.goto(`${CLUB}/tests`);
  await expect(outside.getByText('No tests yet.', { exact: false })).toBeVisible();
});

const Letters = z.object({
  messages: z.array(z.object({ ID: z.string(), Subject: z.string(), To: z.array(z.object({ Address: z.string() })) })),
});
const Letter = z.object({ Text: z.string() });
async function invitationLink(to: string): Promise<string> {
  let id: string | undefined;
  await expect
    .poll(
      async () => {
        const { messages } = Letters.parse(await (await fetch(`${MAILPIT}/api/v1/messages`)).json());
        id = messages.find((m) => m.To.some((t) => t.Address === to) && / invited you to /.test(m.Subject))?.ID;
        return id;
      },
      { timeout: 15_000 },
    )
    .toBeTruthy();
  const { Text } = Letter.parse(await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json());
  return Text.match(/http\S+/)?.[0] ?? '';
}

test('someone at the front desk who is limited to a batch sees it and its students alone', async ({ browser }) => {
  test.setTimeout(120_000);
  const run = String(Date.now()).slice(-6);
  const page = await owner(browser);
  await course(page, `Rust ${run}`);
  const evening = await batch(page, `Rust ${run}`, `Rust ${run} · Evening`);
  const typed = (await addStudents(page, evening)).getByLabel('E-mail address');
  await typed.fill(`ila.${run}@example.local`);
  await typed.press('Enter');
  await page.getByRole('dialog', { name: 'Add students' }).getByRole('button', { name: 'Add 1 student' }).click();
  await expect(page.getByRole('row').filter({ hasText: `ila.${run}` })).toHaveCount(1);

  // Kavya comes to the front desk and accepts her invitation.
  const email = `kavya.${run}@example.local`;
  await page.goto('/people');
  await page.getByRole('button', { name: 'Add people' }).click();
  const add = page.getByRole('dialog', { name: 'Add people' });
  await add.getByLabel('E-mail address').fill(email);
  await choose(add, 'Role', 'Front desk');
  await add.getByRole('button', { name: 'Add people' }).click();
  await said(add, '1 person added.');
  const desk = await (await browser.newContext()).newPage();
  await desk.goto(await invitationLink(email));
  await desk.getByLabel('Your name').fill(`Kavya ${run}`);
  await desk.getByLabel('New password', { exact: true }).fill(`front-desk-${run}`);
  await desk.getByLabel(/^Repeat/).fill(`front-desk-${run}`);
  await desk.getByRole('button', { name: 'Save password' }).click();
  await expect(desk).toHaveURL(/\/home$/);
  // A row says the batch's name, then its course's: the first batch still has the course's name.
  const first = desk.getByRole('link', { name: new RegExp(`^Rust ${run} Rust ${run}`) });
  await desk.goto('/batches');
  await expect(desk.getByRole('link', { name: `Rust ${run} · Evening` })).toBeVisible();
  await expect(first).toBeVisible();

  // J5: from now on, that one batch.
  await page.goto(`/people?q=${encodeURIComponent(email)}`);
  await page.getByRole('link', { name: `Kavya ${run}` }).click();
  await page
    .getByRole('dialog', { name: `Kavya ${run}`, exact: true })
    .getByRole('button', { name: 'Edit roles' })
    .click();
  const roles = page.getByRole('dialog', { name: `Kavya ${run}’s roles` });
  await roles.getByRole('checkbox', { name: new RegExp(`^Rust ${run} · Evening`) }).check();
  await roles.getByRole('button', { name: 'Save roles' }).click();
  await expect(roles).toBeHidden();
  await desk.goto('/batches');
  await expect(desk.getByRole('link', { name: `Rust ${run} · Evening` })).toBeVisible();
  await expect(first).toHaveCount(0);
  await expect(desk.getByRole('link', { name: 'New batch' })).toHaveCount(0);
  await desk.goto('/people');
  await expect(desk.getByRole('link', { name: `ila.${run}` })).toBeVisible();
  await expect(desk.getByText('student01@seed.example.test')).toHaveCount(0);
});
