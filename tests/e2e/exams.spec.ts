import { readFile } from 'node:fs/promises';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { signedInPage } from './sign-in';
import { said } from './said';

// M08 T9, M24 (J3): the whole exchange on the e2e seed's closed term, whose one class is LAB0201's (a practical alone, every
// student's marks typed: 40.5 of 50). The seed starts that term over each time; Playwright starts the worker that locks
// the classes and works the grade sheets out.
const TERM = 'Even semester 2025-26';
const BATCH = 'BTECH-CSE 2025–29';

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await signedInPage(browser, email);
  return page;
}

test('a batch’s marks are locked, sent, brought back and published, and its students see their grade sheets', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const admin = await signedIn(browser, 'admin@seed.example.test');
  await admin.getByRole('link', { name: 'Exams', exact: true }).click();
  await admin.getByRole('combobox', { name: 'Term' }).selectOption({ label: TERM });
  await expect(admin).toHaveURL(/term=[0-9a-f]{24}/);
  await expect(admin.getByRole('row').filter({ hasText: BATCH })).toContainText('1 class to lock');
  await admin.getByRole('link', { name: new RegExp(`^${BATCH}`) }).click();
  await expect(admin.getByRole('heading', { name: BATCH, exact: true })).toBeVisible();
  const step = (name: string) => admin.getByRole('listitem').getByRole('link', { name });
  const lab = admin.getByRole('row').filter({ hasText: 'Programming Lab' });

  // Step 1 is open, as it is the one to do now. The worker locks what is complete; the page follows it, and goes on to the
  // next step once there is nothing left to lock.
  await expect(step('Lock the marks')).toHaveAttribute('aria-current', 'step');
  await expect(lab).toContainText('Ready to lock');
  await admin.getByRole('button', { name: 'Lock the 1 class' }).click();
  await admin.getByRole('alertdialog').getByRole('button', { name: 'Lock the 1 class' }).click();
  await expect(step('Send them')).toHaveAttribute('aria-current', 'step', { timeout: 30_000 });
  await step('Lock the marks').click();
  await expect(step('Lock the marks')).toContainText('1 of 1 class');
  await expect(lab).toContainText('Locked');
  await lab.getByRole('link', { name: 'Programming Lab' }).click();
  const panel = admin.getByRole('dialog', { name: 'Programming Lab' });
  await expect(panel.getByRole('button', { name: 'Unlock…' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Marking rules' })).toBeVisible();
  await admin.keyboard.press('Escape');

  // Step 2: the file for the exam section, one line per student.
  await step('Send them').click();
  await admin.getByRole('button', { name: 'Make the file' }).click();
  await expect(admin.getByRole('link', { name: 'Download' })).toBeVisible({ timeout: 30_000 });
  const downloading = admin.waitForEvent('download');
  await admin.getByRole('link', { name: 'Download' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^Marks for the exam section - .+ - 2025-EVEN\.csv$/);
  const lines = (await readFile(await download.path(), 'utf8')).split('\r\n');
  expect(lines).toHaveLength(21);
  expect(lines[1]).toBe('2501CSE001,Student 01,LAB0201,2025-EVEN,,40.5,,,,');

  // Step 3: a file with a wrong line saves nothing and names the line; the same file put right, with the examiner's 45.
  await step('Exam marks back').click();
  const upload = admin.getByRole('dialog', { name: 'The exam section’s file' });
  const send = async (last: string) => {
    const marks = lines.slice(1).map((line, i) => line.replace(/,,,,$/, `,,,${i === 19 ? last : 45},`));
    await admin.getByRole('button', { name: 'Upload the file' }).click();
    await upload
      .getByLabel('File')
      .setInputFiles({ name: 'marks.csv', mimeType: 'text/csv', buffer: Buffer.from([lines[0], ...marks].join('\n')) });
    await upload.getByRole('button', { name: 'Upload' }).click();
  };
  await send('51');
  await expect(upload.getByText(/^Row 21: /)).toBeVisible();
  await admin.goto(admin.url());
  await expect(admin.getByText('Nothing of the last file was saved: 1 line needs a correction')).toBeVisible();
  await expect(admin.getByRole('listitem').filter({ hasText: 'Line 21 · 2501CSE020 · LAB0201' })).toBeVisible();
  await expect(lab).toContainText('20 to come');
  await send('45');
  await said(upload, 'Marks saved.');
  await expect(upload).toBeHidden();
  await expect(lab).toContainText('All here');

  // One of them changed on the page: that student was absent.
  await lab.getByRole('link', { name: 'Change marks' }).click();
  await expect(admin.getByRole('heading', { name: 'Exam marks of Programming Lab, section A' })).toBeVisible();
  const mark = (student: string, page = admin) => page.getByLabel(`Student ${student}, Practical exam, out of 50`);
  const save = (page = admin) => page.getByRole('button', { name: 'Save exam marks' }).click();
  await expect(mark('01')).toHaveValue('45');
  // Somebody else has the same page open meanwhile.
  const beside = await admin.context().newPage();
  await beside.goto(admin.url());
  await expect(mark('02', beside)).toHaveValue('45');
  const absent = mark('02');
  await absent.fill('60');
  await save();
  await expect(absent).toHaveAttribute('aria-invalid', 'true');
  await expect(absent).toHaveAccessibleDescription('Write a number from 0 to 50, or AB.');
  await absent.fill('AB');
  await expect(absent).not.toHaveAttribute('aria-invalid', 'true');
  await mark('03').fill('41');
  await save();
  await expect(admin.getByRole('status').getByText('Saved.', { exact: true })).toBeVisible();

  // What they type goes in beside it, and the mark that has changed since shows itself. One they change as well is
  // refused until its box says what is there.
  await mark('04', beside).fill('40');
  await mark('03', beside).fill('42');
  await save(beside);
  await expect(mark('03', beside)).toHaveAccessibleDescription(
    'Changed to 41 meanwhile. Type 41 to go on, or reload the page.',
  );
  await expect(mark('02', beside)).toHaveValue('AB');
  await expect(mark('04', beside)).toHaveValue('40');
  await mark('03', beside).fill('41');
  await save(beside);
  await expect(beside.getByRole('status').getByText('Saved.', { exact: true })).toBeVisible();
  await beside.reload();
  await expect(mark('03', beside)).toHaveValue('41');
  await expect(mark('04', beside)).toHaveValue('40');

  // A mark that is typed and not saved is not lost on the way to the next ten students.
  const next = beside.getByRole('link', { name: 'Next page' });
  const ask = beside.getByRole('alertdialog', { name: 'Discard your changes?' });
  await mark('05', beside).fill('44');
  await next.click();
  await ask.getByRole('button', { name: 'Keep editing' }).click();
  await expect(next).toBeFocused();
  await expect(mark('05', beside)).toHaveValue('44');
  await next.click();
  await ask.getByRole('button', { name: 'Discard' }).click();
  await expect(mark('11', beside)).toHaveValue('45');
  await beside.getByRole('link', { name: 'Previous page' }).click();
  await expect(mark('05', beside)).toHaveValue('45');
  // Nor by what stands above the marks: the step tiles, and the term, which then says again what the page shows.
  await mark('05', beside).fill('44');
  await beside.getByRole('listitem').getByRole('link', { name: 'Grade sheets' }).click();
  await ask.getByRole('button', { name: 'Keep editing' }).click();
  const term = beside.getByRole('combobox', { name: 'Term' });
  await expect(term).toBeVisible();
  const other = (await term.locator('option').allTextContents()).find((one) => one !== TERM) ?? '';
  await term.selectOption({ label: other });
  await ask.getByRole('button', { name: 'Keep editing' }).click();
  await expect(term.locator('option:checked')).toHaveText(TERM);
  await expect(mark('05', beside)).toHaveValue('44');
  // Pressed while the marks are on their way, it is followed once they are saved.
  await beside.route('**/*', async (route) => {
    if (route.request().method() === 'POST') await new Promise((done) => setTimeout(done, 700));
    await route.continue();
  });
  await mark('05', beside).fill('43');
  await save(beside);
  await next.click();
  await expect(ask).toBeVisible();
  await expect(mark('11', beside)).toHaveValue('45');
  await expect(ask).toBeHidden();
  await beside.getByRole('link', { name: 'Previous page' }).click();
  await expect(mark('05', beside)).toHaveValue('43');
  // The browser asks before it closes the tab.
  await mark('05', beside).fill('44');
  const [question] = await Promise.all([beside.waitForEvent('dialog'), beside.close({ runBeforeUnload: true })]);
  expect(question.type()).toBe('beforeunload');
  await question.accept();
  await admin.getByRole('link', { name: 'Cancel' }).click();

  // Step 4: worked out by the worker, then published.
  await step('Grade sheets').click();
  await admin.getByRole('button', { name: 'Work out the grade sheets' }).click();
  const publish = admin.getByRole('button', { name: 'Publish 20' });
  await expect(publish).toBeVisible({ timeout: 60_000 });
  await publish.click();
  await admin.getByRole('alertdialog').getByRole('button', { name: 'Publish 20' }).click();
  await expect(step('Grade sheets')).toContainText('20 of 20 published', { timeout: 30_000 });

  // A sheet opens beside the list, and prints without what is around it.
  await admin.getByRole('link', { name: /^Student 01/ }).click();
  const sheet = admin.getByRole('dialog', { name: 'Student 01' });
  await expect(sheet.getByText('86% · 9 points')).toBeVisible();
  const title = admin.locator('main').getByText(BATCH, { exact: true }).first();
  const paper = sheet.getByText(`Demo University · Grade sheet · ${TERM}`);
  await expect(paper).toBeHidden();
  await admin.emulateMedia({ media: 'print' });
  await expect(paper).toBeVisible();
  await expect(sheet.getByText('86% · 9 points')).toBeVisible();
  await expect(title).toBeHidden();
  await expect(sheet.getByRole('button', { name: 'Print' })).toBeHidden();
  await expect(sheet.getByRole('button', { name: 'Close' })).toBeHidden();
  await admin.emulateMedia({ media: null });
  await admin.keyboard.press('Escape');
  await expect(admin.getByRole('row').filter({ hasText: 'Student 02' })).toContainText('Published');

  // 40.5 + 45 = 85.5, rounded up once to 86 %: A+, 9 points.
  const student = await signedIn(browser, 'student01@seed.example.test');
  // The sidebar's link; M10's Home also has a "My results" button.
  await student.getByRole('link', { name: 'Results', exact: true }).click();
  await expect(student.getByRole('heading', { name: `2025-EVEN · ${TERM}` })).toBeVisible();
  await expect(student.getByText('LAB0201 · Programming Lab', { exact: true })).toBeVisible();
  await expect(student.getByText('86% · 9 points')).toBeVisible();
  await expect(student.getByText('A+', { exact: true })).toBeVisible();

  // J6: the head of department and the dean see how far their batches are, and change nothing.
  for (const email of ['hod@seed.example.test', 'dean@seed.example.test']) {
    const reader = await signedIn(browser, email);
    await reader.goto(admin.url());
    await expect(reader.getByRole('listitem').filter({ hasText: 'Grade sheets' })).toContainText('20 of 20 published');
    await expect(reader.getByRole('button', { name: /Unpublish|Work them out|Publish/ })).toHaveCount(0);
    await reader.getByRole('link', { name: 'Exams', exact: true }).first().click();
    await reader.getByRole('link', { name: 'Marking policies' }).click();
    await reader.getByRole('link', { name: /^Marking rules/ }).click();
    const policy = reader.getByRole('dialog', { name: 'Marking rules' });
    await expect(policy.getByRole('heading', { name: /^Theory/ })).toBeVisible();
    await expect(policy.getByRole('link', { name: 'Edit' })).toHaveCount(0);
    await expect(reader.getByRole('link', { name: 'New policy' })).toHaveCount(0);
  }
});
