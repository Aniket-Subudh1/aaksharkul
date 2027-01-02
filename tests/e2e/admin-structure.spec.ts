import { utimes } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import writeXlsxFile from 'write-excel-file/node';
import { choose } from './choose';
import { idOf, SCHOOL, signInWithId, typePassword } from './sign-in';
import { said } from './said';

// Fixture users come from `npm run db:seed:e2e`; they all share E2E_PASSWORD from .env.e2e.
const run = Date.now();
// In every name made here, so that a run finds its own records among those of earlier ones.
const tag = String(run).slice(-8);

// Next keeps the previous page mounted but hidden; getByLabel would match its fields too.
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true }).filter({ visible: true });

// My courses shows ten a page and earlier runs leave offerings behind, so find the seeded one by searching for it.
async function findCourse(page: Page, title: string) {
  await field(page, 'Search courses').fill(title);
  await field(page, 'Search courses').press('Enter');
  await expect(page).toHaveURL((url) => url.searchParams.get('q') === title);
}

// A window that adds several at once has numbered rows, a box a fact.
const rowOf = (dialog: Locator, noun: string, n: number) =>
  dialog.getByRole('group', { name: `${noun} ${n}`, exact: true });
const boxOf = (row: Locator, label: string) => row.getByLabel(label, { exact: true });

// M19 T7b: a student signs in at the school's address; the pages they then open are there.
async function signIn(page: Page, email: string) {
  const loginId = idOf(email);
  if (loginId) return signInWithId(page, loginId);
  await page.goto('/login');
  await typePassword(page, email);
  await expect(page).toHaveURL(/\/(home|learning)$/);
}

test('admin adds a department, finds a user and opens a course classroom', async ({ page }) => {
  await signIn(page, 'admin@seed.example.test');
  await page.getByRole('link', { name: 'Academic structure', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Academic structure' })).toBeVisible();

  // Ten a page and earlier runs leave departments behind, so the new one shows in the list's total.
  const showing = page.getByText(/^Showing \d+–\d+ of \d+$/);
  const before = Number((await showing.textContent())?.split(' of ')[1]);
  await page.getByRole('link', { name: 'Add departments' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add departments' });
  await boxOf(rowOf(dialog, 'Department', 1), 'Name').fill(`Department ${tag}`);
  await boxOf(rowOf(dialog, 'Department', 1), 'Short code').fill(`T${tag}`);
  await dialog.getByRole('button', { name: 'Add departments' }).click();
  await said(dialog, '1 department added.');
  await expect(dialog).toBeHidden();
  await expect(showing).toHaveText(new RegExp(` of ${before + 1}$`));

  await page.goto('/people');
  await field(page, 'Search people').fill('2501CSE005');
  await field(page, 'Search people').press('Enter');
  await page.getByRole('link', { name: 'Student 05' }).click();
  const panel = page.getByRole('dialog', { name: 'Student 05' });
  await expect(page).toHaveURL(/[?&]member=[a-f\d]{24}/);
  await expect(panel.getByText('2501CSE005').first()).toBeVisible();
  await expect(panel.getByRole('listitem').filter({ hasText: 'Programming in C' })).toContainText(
    'DEMO1602 · Odd semester 2026',
  );

  await page.goto('/courses');
  await findCourse(page, 'DEMO1602 · Programming in C · 2026-ODD · A');
  await page.getByRole('link', { name: 'DEMO1602 · Programming in C · 2026-ODD · A' }).click();
  // M03b, M24: the header names the course; its outcomes and their map are a part of the Outcomes tab, after how far the
  // class reaches them.
  await expect(page.getByRole('heading', { name: 'Programming in C', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Outcomes', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Attainment', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Course outcomes' }).click();
  await expect(page.getByText('Explain the basic constructs of C.').first()).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'PSO3' })).toBeVisible();
  await page.getByRole('tab', { name: 'People' }).click();
  await expect(page.getByRole('cell', { name: '2501CSE001' })).toBeVisible();
  // Ten to a page: the twentieth student is on the second.
  await page.getByRole('link', { name: 'Page 2' }).click();
  await expect(page.getByRole('cell', { name: '2501CSE020' })).toBeVisible();

  await page.goto('/admin/audit');
  await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
});

// AC-M01b-06: one window makes a class for each section, with its students; a student sees theirs once it is open.
test('admin makes a course’s classes for two sections at once and a student of one sees it', async ({ page }) => {
  await signIn(page, 'admin@seed.example.test');
  // A term's short code, which its classes carry in their titles, comes from its name.
  const term = `E${tag}`;
  await page.goto('/structure/terms');
  await page.getByRole('link', { name: 'Add terms' }).click();
  const termDialog = page.getByRole('dialog', { name: 'Add terms' });
  const first = rowOf(termDialog, 'Term', 1);
  await boxOf(first, 'Name').fill(`Term ${term}`);
  await boxOf(first, 'First day').fill('2027-07-01');
  await boxOf(first, 'Last day').fill('2027-12-20');
  await termDialog.getByRole('button', { name: 'Add terms' }).click();
  await said(termDialog, '1 term added.');
  await expect(termDialog).toBeHidden();

  await page.goto('/classes');
  await choose(page.getByRole('main'), 'Term', `Term ${term}`);
  await expect(page).toHaveURL(/[?&]term=[a-f\d]{24}/);
  await page.getByRole('link', { name: 'New class' }).click();
  const dialog = page.getByRole('dialog', { name: 'New class' });
  await choose(dialog, 'Batch', 'BTECH-CSE 2025–29');
  await choose(dialog, 'Course', 'DEMO1014 · Gender, Human Rights and Ethics · 1.5-0-1.5');
  await expect(dialog.getByRole('checkbox', { name: 'Section A' })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Section B' })).toBeChecked();
  // Whose Home no other spec reads: home.spec.ts counts the classes of faculty2.
  await dialog.getByRole('checkbox', { name: 'Debasis Rath' }).check();
  // The course has project credits, so the project question appears.
  await dialog.getByRole('radio', { name: 'Task tracker' }).check();
  await dialog.getByRole('button', { name: 'Make the class' }).click();
  await said(dialog, '2 classes made.');
  await expect(dialog).toBeHidden();

  const row = page.getByRole('row').filter({ hasText: 'Section A' });
  await expect(page.getByRole('row').filter({ hasText: 'Section B' })).toContainText('Not open yet');
  await expect(row).toContainText('Not open yet');
  await row.getByRole('link', { name: 'Gender, Human Rights and Ethics' }).click();
  const panel = page.getByRole('dialog', { name: 'Gender, Human Rights and Ethics' });
  await panel.getByRole('button', { name: 'Open to students' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Open to students' }).click();
  await said(panel, 'Its students can see it now.');
  await expect(panel.getByText('No course plan', { exact: true })).toBeVisible();

  const title = `DEMO1014 · Gender, Human Rights and Ethics · ${term} · BTECH-CSE 2025–29 A`;
  const other = new RegExp(`${term} · BTECH-CSE 2025–29 B`);
  await page.context().clearCookies();
  await signIn(page, 'student01@seed.example.test');
  await page.goto(`${SCHOOL}/courses`);
  await expect(page.getByRole('link', { name: title })).toBeVisible();
  await expect(page.getByRole('link', { name: other })).toHaveCount(0);
});

// The CSV path; dropping and adding one student from a row is people.spec.ts.
test('faculty drops and re-adds a student with a CSV of changes', async ({ page }) => {
  await signIn(page, 'faculty1@seed.example.test');
  await page
    .getByRole('listitem')
    .filter({ hasText: 'My courses' })
    .getByRole('link', { name: 'My courses', exact: true })
    .click();
  await expect(page).toHaveURL(/\/courses$/);
  await findCourse(page, 'DEMO1602 · Programming in C · 2026-ODD · A');
  await page.getByRole('link', { name: 'DEMO1602 · Programming in C · 2026-ODD · A' }).click();
  await page.getByRole('tab', { name: 'People' }).click();

  const row = page.getByRole('row', { name: /2501CSE003/ });
  const dialog = page.getByRole('dialog', { name: 'Upload a list of changes' });
  const upload = async (csv: string) => {
    await page.getByRole('link', { name: 'Upload a list' }).click();
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'enrolment.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv),
    });
    await dialog.getByRole('button', { name: 'Apply changes' }).click();
  };
  await expect(row).toBeVisible();
  // The page comes back with the answer to a save, so it is not read once more, and the window opens again at once.
  const again: string[] = [];
  page.on('request', (request) => {
    const { pathname, searchParams } = new URL(request.url());
    // What a link loads ahead by itself is no such reading.
    const ahead = 'next-router-prefetch' in request.headers();
    if (request.method() === 'GET' && pathname.endsWith('/people') && !searchParams.has('new') && !ahead) {
      again.push(pathname);
    }
  });
  await upload('rollNo,action\n2501CSE003,drop\n');
  await said(dialog, 'Enrolment updated.');
  await expect(dialog).toBeHidden();
  await expect(row).toContainText('Dropped');
  await upload('rollNo,action\n2501CSE003,add\n');
  await expect(dialog).toBeHidden();
  await expect(row.getByText('Active', { exact: true })).toBeVisible();

  await upload('rollNo,action\nNOPE,add\n');
  await expect(dialog.getByText('No student has roll number NOPE.')).toBeVisible();
  expect(again).toEqual([]);
});

test('a student sees only their own course and cannot open administration', async ({ page }) => {
  await signIn(page, 'student01@seed.example.test');
  const courses = page
    .getByRole('listitem')
    .filter({ hasText: 'My courses' })
    .getByRole('link', { name: 'My courses', exact: true });
  await expect(courses).toBeVisible();
  await expect(page.getByRole('link', { name: 'Academic structure', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Classes', exact: true })).toHaveCount(0);
  await courses.click();
  await expect(page).toHaveURL(/\/courses$/);
  await findCourse(page, 'DEMO1602 · Programming in C · 2026-ODD · A');
  await expect(page.getByRole('link', { name: 'DEMO1602 · Programming in C · 2026-ODD · A' })).toBeVisible();
  await findCourse(page, 'Excel Basics');
  await expect(page.getByRole('link', { name: /Excel Basics/ })).toHaveCount(0);

  for (const address of ['/people', '/structure', '/classes']) {
    await page.goto(`${SCHOOL}${address}`);
    await expect(page).toHaveURL(`${SCHOOL}/home`);
  }
  await page.goto(`${SCHOOL}/courses`);
  await findCourse(page, 'DEMO1602 · Programming in C · 2026-ODD · A');
  await page.getByRole('link', { name: 'DEMO1602 · Programming in C · 2026-ODD · A' }).click();
  await expect(page.getByRole('tab', { name: 'People' })).toHaveCount(0);
});

// M24 (UNI-01): what a university adds is written in rows, a record each, several at a time.
test('rows are written from the keyboard, and one taken away leaves the others as they are', async ({ page }) => {
  await signIn(page, 'admin@seed.example.test');
  await page.goto('/structure/programmes');
  await page.getByRole('link', { name: 'Add programmes' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add programmes' });
  const rows = dialog.getByRole('group', { name: /^Programme \d+$/ });
  const [first, second, third] = [1, 2, 3].map((n) => rowOf(dialog, 'Programme', n));

  // Tab goes from box to box and Enter to the next row, without sending the list.
  await expect(boxOf(first, 'Name')).toBeFocused();
  await page.keyboard.type(`Civil Engineering ${tag}`);
  await expect(boxOf(first, 'Short code')).toHaveValue(`CE${tag}`);
  await page.keyboard.press('Tab');
  await expect(boxOf(first, 'Short code')).toBeFocused();
  await page.keyboard.press('Tab');
  await choose(first, 'Department', 'CSE');
  await page.keyboard.press('Tab');
  await expect(boxOf(first, 'Semesters')).toBeFocused();
  await page.keyboard.type('6');
  await page.keyboard.press('Enter');

  // The short code follows the name until someone writes another.
  await expect(boxOf(second, 'Name')).toBeFocused();
  await page.keyboard.type(`Data Science ${tag}`);
  await expect(boxOf(second, 'Short code')).toHaveValue(`DS${tag}`);
  await page.keyboard.press('Tab');
  await page.keyboard.type(`DATA${tag}`);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.type(`Data Science and AI ${tag}`);
  await expect(boxOf(second, 'Short code')).toHaveValue(`DATA${tag}`);
  await page.keyboard.press('Enter');

  // Another row comes as the last one is begun.
  await expect(boxOf(third, 'Name')).toBeFocused();
  await expect(rows).toHaveCount(3);
  await page.keyboard.type(`Physics ${tag}`);
  await expect(rows).toHaveCount(4);
  await expect(dialog.getByText('3 programmes', { exact: true })).toBeVisible();

  // The row that gave the others their department and semesters goes; they keep them.
  await dialog.getByRole('button', { name: 'Remove programme 1' }).click();
  await expect(dialog.getByText('2 programmes', { exact: true })).toBeVisible();
  await expect(boxOf(first, 'Name')).toBeFocused();
  await expect(boxOf(first, 'Name')).toHaveValue(`Data Science and AI ${tag}`);
  await expect(boxOf(second, 'Name')).toHaveValue(`Physics ${tag}`);
  await dialog.getByRole('button', { name: 'Add programmes' }).click();
  await said(dialog, '2 programmes added.');
  await expect(dialog).toBeHidden();

  await field(page, 'Search programmes').fill(tag);
  await field(page, 'Search programmes').press('Enter');
  const added = page.getByRole('row').filter({ hasText: tag });
  await expect(added).toHaveCount(2);
  for (const [name, code] of [
    [`Data Science and AI ${tag}`, `DATA${tag}`],
    [`Physics ${tag}`, `P${tag}`],
  ]) {
    await expect(added.filter({ hasText: name }).getByRole('cell')).toContainText([`${name}${code}`, 'CSE', '6']);
  }
});

test('a row that is written stays when Tab goes on from its last box', async ({ page }) => {
  await signIn(page, 'admin@seed.example.test');
  await page.goto('/structure');
  await page.getByRole('link', { name: 'Add departments' }).click();
  const row = rowOf(page.getByRole('dialog', { name: 'Add departments' }), 'Department', 1);
  await expect(boxOf(row, 'Name')).toBeFocused();
  await page.keyboard.type('Botany');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(row.getByRole('combobox', { name: 'School' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.type('Earth Science');
  await expect(boxOf(row, 'Name')).toHaveValue('Botany');
});

test('a list copied from a sheet fills the rows, and a box refused is put right without losing the others', async ({
  page,
}) => {
  await signIn(page, 'admin@seed.example.test');
  await page.goto('/structure');
  const showing = page.getByText(/^Showing \d+–\d+ of \d+$/);
  const before = Number((await showing.textContent())?.split(' of ')[1]);
  await page.getByRole('link', { name: 'Add departments' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add departments' });
  const [first, second, third] = [1, 2, 3].map((n) => rowOf(dialog, 'Department', n));
  // The short code of the second is another department's.
  const sheet = [
    [`Mechanical Engineering ${tag}`, `ME${tag}`],
    [`Zoology ${tag}`, 'CSE'],
    [`Philosophy ${tag}`, `PH${tag}`],
  ];
  const allThere = async () => {
    await expect(dialog.getByText('3 departments', { exact: true })).toBeVisible();
    for (const [i, [name, code]] of sheet.entries()) {
      await expect(boxOf(rowOf(dialog, 'Department', i + 1), 'Name')).toHaveValue(name);
      await expect(boxOf(rowOf(dialog, 'Department', i + 1), 'Short code')).toHaveValue(code);
    }
  };
  await boxOf(first, 'Name').evaluate(
    (box, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text', text);
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    },
    sheet.map((line) => line.join('\t')).join('\r\n'),
  );
  await allThere();
  await choose(third, 'School', 'SOET · School of Engineering and Technology');

  await dialog.getByRole('button', { name: 'Add departments' }).click();
  await expect(dialog.getByText('Nothing is saved yet. Put the marked boxes right first.')).toBeVisible();
  const words =
    'Short code: CSE is here already: Computer Science and Engineering. Give this one another code, or change that one on its own.';
  const code = boxOf(second, 'Short code');
  await expect(second.getByRole('alert')).toHaveText(words);
  await expect(code).toHaveAccessibleDescription(words);
  await expect(code).toBeFocused();
  await expect(first.getByRole('alert').or(third.getByRole('alert'))).toHaveCount(0);
  await allThere();
  await expect(third.getByRole('combobox', { name: 'School' }).locator('option:checked')).toHaveText(/^SOET · /);

  await code.fill(`Z${tag}`);
  await expect(second.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add departments' }).click();
  await said(dialog, '3 departments added.');
  await expect(dialog).toBeHidden();
  await expect(showing).toHaveText(new RegExp(` of ${before + 3}$`));
});

// Two names may shorten to the same letters, which only a person can tell apart.
test('a short code that a row above has is told at its box until it is put right', async ({ page }) => {
  await signIn(page, 'admin@seed.example.test');
  await page.goto('/structure');
  await page.getByRole('link', { name: 'Add departments' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add departments' });
  const [first, second] = [1, 2].map((n) => rowOf(dialog, 'Department', n));
  const code = boxOf(second, 'Short code');
  const words = dialog.getByText('Short code: CE is on a row above already.');
  await boxOf(first, 'Name').fill('Civil Engineering');
  await boxOf(second, 'Name').fill('Chemical Engineering');
  await expect(code).toHaveValue('');
  await code.fill('CE');
  await code.press('Tab');
  await expect(words).toBeVisible();
  await code.fill('CEM');
  await expect(words).toHaveCount(0);

  await code.fill('CE');
  await code.press('Tab');
  await expect(words).toBeVisible();
  await dialog.getByRole('button', { name: 'Remove department 1' }).click();
  await expect(words).toHaveCount(0);
});

test('a window asks before it closes once something is written in it', async ({ page }) => {
  await signIn(page, 'admin@seed.example.test');
  await page.goto('/structure/terms');
  const dialog = page.getByRole('dialog', { name: 'Add terms' });
  const question = page.getByRole('alertdialog', { name: 'Discard your changes?' });
  const name = boxOf(rowOf(dialog, 'Term', 1), 'Name');

  // The name of the next term stands there from the start, and nobody wrote it.
  await page.getByRole('link', { name: 'Add terms' }).click();
  await expect(name).toHaveValue(/^(Odd|Even) semester \d{4}$/);
  const next = await name.inputValue();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.getByRole('link', { name: 'Add terms' }).click();
  await expect(name).toBeFocused();
  await page.keyboard.type('Summer');
  // A press beside the window, by mistake: what is typed next still goes into the same box.
  await page.mouse.click(5, 5);
  await question.getByRole('button', { name: 'Keep editing' }).click();
  await expect(name).toBeFocused();
  await page.keyboard.type(' term');
  await expect(name).toHaveValue('Summer term');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await question.getByRole('button', { name: 'Discard' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('link', { name: 'Add terms' }).click();
  await expect(name).toHaveValue(next);
});

// A file as Excel saves it: nobody has to save it as something else first.
test('people of an Excel file are here after the import, students and teachers together', async ({ page }, info) => {
  await signIn(page, 'admin@seed.example.test');
  await page.goto('/people');
  await page.getByRole('button', { name: 'Import from a file' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import from a file' });
  const file = dialog.getByLabel('Your file');
  // A sheet holds a year and a roll number of digits as numbers.
  const rollNo = `25${tag}`;
  const saved = info.outputPath('people.xlsx');
  const save = (student: string) =>
    writeXlsxFile([
      ['Role', 'Name', 'Roll number', 'Programme', 'Batch', 'Section', 'E-mail', 'Department'],
      ['Student', student, Number(rollNo), 'BTECH-CSE', 2025, 'B', `meera.${run}@example.local`, null],
      ['Teacher', `Arun ${tag}`, null, null, null, null, `arun.${run}@example.local`, 'MATH'],
    ]).toFile(saved);
  await save(`Mera ${tag}`);
  await file.setInputFiles(saved);
  await expect(dialog.getByText('people.xlsx')).toBeVisible();
  await expect(file).toHaveJSProperty('validity.valid', true);

  // Put right in Excel meanwhile, so it is chosen again: what was read from it before is never sent. A browser tells the
  // two apart by the second they were saved in.
  await save(`Meera ${tag}`);
  await utimes(saved, new Date(), new Date(run + 60_000));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(dialog.getByText('The file has changed on your computer. Choose it again.')).toBeVisible();
  await expect(file).toHaveJSProperty('validity.valueMissing', true);
  await file.setInputFiles(saved);
  await expect(dialog.getByText('people.xlsx')).toBeVisible();
  // The browser reads it first; until that is done the box is not valid.
  await expect(file).toHaveJSProperty('validity.valid', true);
  await dialog.getByRole('button', { name: 'Import people' }).click();
  await said(dialog, '2 people added.');
  await expect(dialog).toBeHidden();

  await field(page, 'Search people').fill(tag);
  await field(page, 'Search people').press('Enter');
  const student = page.getByRole('row').filter({ hasText: `Meera ${tag}` });
  await expect(student).toContainText(rollNo);
  await expect(student).toContainText('Student');
  await expect(student).toContainText('BTECH-CSE 2025–29 B');
  const teacher = page.getByRole('row').filter({ hasText: `Arun ${tag}` });
  await expect(teacher).toContainText('Teacher');
  await expect(teacher).toContainText('Mathematics');
});
