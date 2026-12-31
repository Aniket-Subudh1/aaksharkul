import { expect, test, type Page } from '@playwright/test';
import { readSheet } from 'read-excel-file/node';
import { said } from './said';
import { signedInPage } from './sign-in';

// M09 T7, M24 (J5, J7). `npm run db:seed:e2e` gives DEMO1602 A a published quiz with one question per outcome and exam
// marks, works its attainment out and takes its survey away; Playwright starts the worker that works it out from then on.
// Earlier specs publish their own tests on this class, so what comes from the marks is checked for being there, not for
// the seed's numbers; what the class says in the survey is this file's alone. Each test goes on where the one before it
// stops.
test.describe.configure({ mode: 'serial', timeout: 120_000 });

const COURSE = 'DEMO1602 · Programming in C · 2026-ODD · A';
const BATCH = 'BTECH-CSE 2025–29';
const COS = [
  'Explain the basic constructs of C.',
  'Write programs with functions and arrays.',
  'Design programs that use pointers and files.',
];
const PO3 = 'Design/development of solutions';

// What five of the class say of each outcome. By hand, from 0 for "Not at all": CO1 is 15 ÷ 5 = 3, CO2 10 ÷ 5 = 2 and
// CO3 8 ÷ 5 = 1.6. PO3 has CO2 by a moderate link and CO3 by a strong one: (2 × 2 + 3 × 1.6) ÷ 5 = 1.76.
const ANSWERS = [
  ['Very well', 'Fairly well', 'Fairly well'],
  ['Very well', 'Fairly well', 'Fairly well'],
  ['Very well', 'Fairly well', 'A little'],
  ['Very well', 'Very well', 'A little'],
  ['Very well', 'A little', 'Fairly well'],
];

const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const outcomesTab = (page: Page) => page.getByRole('tab', { name: 'Outcomes', exact: true });

// The worker writes the values some seconds after it is asked to, so the page is read again until it has them.
const until = (page: Page, shows: () => Promise<void>) =>
  expect(async () => {
    await page.reload();
    await shows();
  }).toPass({ timeout: 45_000 });

let teacher: Page;
let course: string;

test('a teacher works attainment out, and reads what the class reaches and what it adds to the programme', async ({
  browser,
}) => {
  teacher = await signedInPage(browser, 'faculty1@seed.example.test');
  await teacher.goto('/courses');
  await teacher.getByLabel('Search courses', { exact: true }).fill(COURSE);
  await teacher.getByLabel('Search courses', { exact: true }).press('Enter');
  await teacher.getByRole('link', { name: COURSE }).click();
  await expect(heading(teacher, 'Programming in C')).toBeVisible();
  course = new URL(teacher.url()).pathname;
  await outcomesTab(teacher).click();
  await teacher.getByRole('button', { name: 'Work it out again' }).click();
  await expect(teacher.getByText('On its way. The new values show here within a minute.')).toBeVisible();
  // Only what a person asked for has a name, so the name shows this run.
  await until(teacher, () =>
    expect(teacher.getByText(/^Worked out .+ by Pradeep Sahoo\.$/)).toBeVisible({ timeout: 3_000 }),
  );

  const co1 = teacher.getByRole('row').filter({ hasText: COS[0] });
  await expect(co1.getByText(/^(Reached|Below)$/)).toBeVisible();
  await co1.getByRole('link').click();
  const panel = teacher.getByRole('dialog', { name: 'CO1' });
  await expect(panel.getByText(/^\d+ of \d+ \([\d.]+%\)$/)).toBeVisible();
  await expect(panel.getByRole('listitem').filter({ hasText: 'Engineering knowledge' })).toContainText('Strong');
  await teacher.keyboard.press('Escape');
  await expect(panel).toBeHidden();

  await teacher.getByRole('tab', { name: 'Programme', exact: true }).click();
  await expect(teacher.getByText('Direct only: from the marks, as no survey counts yet.')).toBeVisible();
  await teacher.getByRole('link', { name: PO3 }).click();
  const outcome = teacher.getByRole('dialog', { name: PO3 });
  await expect(outcome.getByRole('listitem').filter({ hasText: COS[1] })).toContainText('Moderate');
  await expect(outcome.getByRole('listitem').filter({ hasText: COS[2] })).toContainText('Strong');
});

test('students answer a survey once, and what they say counts beside the marks when it is closed', async ({
  browser,
}) => {
  await teacher.goto(`${course}/outcomes`);
  await teacher.getByRole('button', { name: 'Open survey' }).click();
  const window = teacher.getByRole('dialog', { name: 'Open survey' });
  await window.getByRole('button', { name: 'Open survey' }).click();
  await said(window, 'The survey is open. Your students have been told.');
  await expect(teacher.getByText(/^0 of \d+ students answered$/)).toBeVisible();

  const students = await Promise.all(
    ANSWERS.map((_, i) => signedInPage(browser, `student0${i + 1}@seed.example.test`)),
  );
  // The first finds the notice in the bell, answers the first question with the keyboard, and looks back at an answer
  // before going on.
  const [first] = students;
  await first.getByRole('button', { name: /^Notifications/ }).click();
  await first.getByRole('button', { name: /^Rate how well Programming in C met its outcomes/ }).click();
  await expect(first).toHaveURL(new RegExp(`${course}$`));
  for (const [i, student] of students.entries()) {
    if (student !== first) await student.goto(course);
    await student.getByRole('link', { name: 'Answer the survey' }).click();
    const survey = student.getByRole('dialog', { name: 'Course survey' });
    const question = (n: number) => survey.getByRole('radiogroup', { name: COS[n] });
    await expect(survey.getByRole('radio', { checked: true })).toHaveCount(0);
    // A press goes on by itself, but for the last, where the answers are sent. An arrow key only goes through the
    // answers, from the first one round to the last: the question stays until Next.
    for (const [n, answer] of ANSWERS[i].entries()) {
      if (student !== first || n > 0) {
        await question(n).getByText(answer, { exact: true }).click();
        continue;
      }
      await question(n).getByRole('radio', { name: 'Not at all' }).focus();
      // Held for a moment, as a hand does: the answer is chosen while the key is down.
      await student.keyboard.press('ArrowUp', { delay: 100 });
      await expect(question(n).getByRole('radio', { name: answer })).toBeChecked();
      await student.waitForTimeout(600);
      await expect(question(n)).toBeVisible();
      await survey.getByRole('button', { name: 'Next' }).click();
    }
    if (student === first) {
      await survey.getByRole('button', { name: 'Back' }).click();
      await expect(question(1).getByRole('radio', { name: ANSWERS[0][1] })).toBeChecked();
      await survey.getByRole('button', { name: 'Next' }).click();
    }
    await expect(question(2).getByRole('radio', { name: ANSWERS[i][2] })).toBeChecked();
    await survey.getByRole('button', { name: 'Send my answers' }).click();
    await said(survey, 'Thank you. Your answers are in.');
    await expect(student.getByText(/^Thank you\. You answered the course survey on /)).toBeVisible();
    await expect(student.getByRole('link', { name: 'Answer the survey' })).toHaveCount(0);
  }

  // While it is open its teacher sees how many answered, and nothing of what they said.
  await teacher.reload();
  await expect(teacher.getByText(/^5 of \d+ students answered$/)).toBeVisible();
  await expect(teacher.getByRole('columnheader', { name: 'Students say' })).toHaveCount(0);
  await teacher.getByRole('button', { name: 'Close survey' }).click();
  const closing = teacher.getByRole('alertdialog', { name: 'Close the survey?' });
  await closing.getByRole('button', { name: 'Close survey' }).click();
  await said(closing, 'The survey is closed. What the class said shows here within a minute.');
  await until(teacher, () =>
    expect(teacher.getByRole('columnheader', { name: 'Students say' })).toBeVisible({ timeout: 3_000 }),
  );
  const says = (await teacher.getByRole('columnheader').allTextContents()).indexOf('Students say');
  for (const [i, mean] of ['3', '2', '1.6'].entries()) {
    await expect(teacher.getByRole('row').filter({ hasText: COS[i] }).getByRole('cell').nth(says)).toHaveText(mean);
  }
  await teacher.getByRole('tab', { name: 'Programme', exact: true }).click();
  await expect(teacher.getByRole('columnheader', { name: 'Indirect' })).toBeVisible();
  await teacher.getByRole('link', { name: PO3 }).click();
  await expect(teacher.getByRole('dialog', { name: PO3 }).getByText(/^Direct [\d.]+ · Indirect 1\.76$/)).toBeVisible();

  // A student reads the course's outcomes, and is asked nothing more; how far the class got is not for them.
  await first.goto(`${course}/outcomes`);
  await expect(heading(first, 'Course outcomes')).toBeVisible();
  await expect(heading(first, 'Attainment')).toHaveCount(0);
  await first.goto(course);
  await expect(heading(first, 'Announcements')).toBeVisible();
  await expect(first.getByText(/course survey/)).toHaveCount(0);
});

test('a Head of department reads the programme’s outcomes, and the Dean takes them out as an Excel file', async ({
  browser,
}) => {
  // The batch's report, where earlier specs may have added a later batch.
  const report = async (page: Page) => {
    await page.getByRole('link', { name: 'Reports', exact: true }).click();
    // The class's Outcomes tab has a part of that name too.
    await page.waitForURL(/\/reports\//);
    await page.getByRole('tab', { name: 'Attainment' }).click();
    await expect(heading(page, 'Programme attainment')).toBeVisible();
    await page.getByRole('combobox', { name: 'Batch' }).selectOption({ label: BATCH });
    await expect(page.getByRole('link', { name: PO3 })).toBeVisible();
  };
  const hod = await signedInPage(browser, 'hod@seed.example.test');
  await hod.goto(`${course}/outcomes`);
  await expect(heading(hod, 'Attainment')).toBeVisible();
  await expect(hod.getByRole('button', { name: 'Work it out again' })).toBeVisible();
  await report(hod);
  await hod.getByRole('link', { name: PO3 }).click();
  const value = hod.getByRole('dialog', { name: PO3 });
  await expect(value.getByText(/^Direct [\d.]+ · Indirect 1\.76$/)).toBeVisible();
  await expect(value.getByRole('listitem').filter({ hasText: 'Programming in C' })).toBeVisible();

  // From there to the outcome itself, which is theirs to read and not to change.
  await value.getByRole('link', { name: 'See it in the programme' }).click();
  await expect(hod).toHaveURL(/\/structure\/programmes\/[a-f0-9]{24}\?tab=outcomes&outcome=PO3$/);
  const outcome = hod.getByRole('dialog', { name: PO3 });
  await expect(outcome.getByRole('listitem').filter({ hasText: 'DEMO1602' })).toContainText('Programming in C');
  await expect(outcome.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await hod.keyboard.press('Escape');
  await expect(outcome).toBeHidden();
  await expect(hod.getByRole('link', { name: PO3 })).toBeVisible();
  await expect(hod.getByRole('link', { name: 'Add outcome' })).toHaveCount(0);

  const dean = await signedInPage(browser, 'dean@seed.example.test');
  await report(dean);
  await dean.getByRole('link', { name: 'Export' }).click();
  const files = dean.getByRole('dialog', { name: 'Export' });
  await expect(files.getByRole('radio', { name: /^Programme attainment/ })).toBeChecked();
  await expect(files.getByRole('radio', { name: 'Excel' })).toBeChecked();
  await files.getByRole('button', { name: 'Make the file' }).click();
  const link = files.getByRole('link', { name: 'Download' });
  await expect(link).toBeVisible({ timeout: 30_000 });
  const [download] = await Promise.all([dean.waitForEvent('download'), link.click()]);
  expect(download.suggestedFilename()).toBe('Programme attainment - BTECH-CSE 2025-29 - All terms.xlsx');
  const [head, ...lines] = await readSheet(await download.path());
  const cell = (name: string) => lines.find((line) => line.includes('PO3'))?.[head.indexOf(name)];
  expect([cell('Name'), cell('Indirect')]).toEqual([PO3, 1.76]);
});
