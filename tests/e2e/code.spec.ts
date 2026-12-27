import { expect, test, type Browser, type Page } from '@playwright/test';
import { signedInPage } from './sign-in';

// M04b phase D (TP-09). faculty1 (from `npm run db:seed:e2e`) builds a coding test on DEMO1602 with one code question,
// a visible test and a hidden one; student04 runs the sample test and hands in; the worker runs every test and the
// grader sees the hidden one pass. Code runs on tests/e2e/fake-runner.ts, which prints each test's input, so the tests
// here expect their input back. Each run makes its own test, so runs never collide.
const COURSE = 'DEMO1602 · Programming in C · 2026-ODD · A';
const run = String(Date.now()).slice(-6);
const TEST = `Coding test ${run}`;
const ist = (minutes: number) => new Date(Date.now() + (minutes + 330) * 60_000).toISOString().slice(0, 16);

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await signedInPage(browser, email);
  await page.goto('/courses');
  await page.getByLabel('Search courses', { exact: true }).fill(COURSE);
  await page.getByLabel('Search courses', { exact: true }).press('Enter');
  await expect(page).toHaveURL((url) => url.searchParams.get('q') === COURSE);
  await page.getByRole('link', { name: COURSE }).click();
  await page.getByRole('tab', { name: 'Assessments' }).click();
  await expect(page.getByRole('heading', { name: 'Assessments', exact: true })).toBeVisible();
  return page;
}

test('a teacher sets a code question; a student runs the sample test and hands in; every test is marked', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const faculty = await signedIn(browser, 'faculty1@seed.example.test');
  await faculty.getByRole('link', { name: 'New assessment' }).click();
  const create = faculty.getByRole('dialog', { name: 'New assessment' });
  await create.getByLabel('Type').selectOption('coding_test');
  await create.getByLabel('Title').fill(TEST);
  await create.getByLabel('Opens').fill(ist(-5));
  await create.getByLabel('Closes').fill(ist(60));
  await create.getByRole('button', { name: 'Create and add questions' }).click();
  await expect(faculty).toHaveURL(/\/assessments\/[a-f\d]{24}\/edit$/);
  const builder = faculty.url();

  await faculty.getByRole('link', { name: 'Code', exact: true }).click();
  const question = faculty.getByRole('dialog', { name: /· Code$/ });
  await question.locator('.ProseMirror').first().click();
  await faculty.keyboard.type('Print the line you read.');
  await question.getByRole('button', { name: 'Next' }).click();
  await expect(question.getByRole('checkbox', { name: 'C (GCC 14)' })).toBeChecked();
  // M20d: SQL is offered and starts unticked, since it is asked on its own; ticked, a test is tables and rows.
  const sql = question.getByRole('checkbox', { name: 'SQL (SQLite 3.46)' });
  const rowOrder = question.getByRole('checkbox', { name: 'Row order matters' });
  await expect(sql).not.toBeChecked();
  await expect(rowOrder).toBeHidden();
  await sql.check();
  await expect(question.getByText('Tables and rows', { exact: true })).toBeVisible();
  await expect(question.getByText('Rows expected', { exact: true })).toBeVisible();
  await expect(rowOrder).toBeVisible();
  await sql.uncheck();
  await expect(rowOrder).toBeHidden();
  await question.getByLabel('Test 1 input').fill('hello');
  await question.getByLabel('Test 1 expected output').fill('hello');
  await question.getByLabel('Test 2 input').fill('world');
  await question.getByLabel('Test 2 expected output').fill('world');
  // The second test starts hidden.
  await expect(question.locator('input[name="caseHidden[]"]').nth(1)).toBeChecked();
  await question.getByRole('button', { name: 'Next' }).click();
  await question.getByLabel('Marks', { exact: true }).fill('5');
  await question.getByRole('checkbox', { name: /CO1/ }).check();
  await question.getByRole('button', { name: 'Save question' }).click();
  await expect(question).toBeHidden();
  await faculty.getByRole('button', { name: 'Publish' }).click();
  await faculty.getByRole('alertdialog').getByRole('button', { name: 'Publish' }).click();
  await expect(faculty.getByRole('link', { name: /Hand-ins/ })).toBeVisible();

  let student = await signedIn(browser, 'student04@seed.example.test');
  await student.getByRole('link', { name: TEST }).click();
  await student.getByRole('button', { name: 'Start coding test' }).click();
  await student
    .getByRole('dialog')
    .getByRole('checkbox', { name: /I have read the rules/ })
    .check();
  const opened = student.waitForEvent('popup');
  await student.getByRole('dialog').getByRole('button', { name: 'Start coding test' }).click();
  // The test opens in a tab of its own.
  student = await opened;
  await expect(student).toHaveURL(/\/attempt$/);
  await expect(student.getByText('· 1 hidden test', { exact: false })).toBeVisible();
  // TP-09 (mock-up B3): the editor, the runs left and the sample test.
  const editor = student.getByRole('textbox', { name: 'Code for question 1' });
  await editor.click();
  await student.keyboard.type('puts(gets());');
  await expect(student.getByText('10 of 10', { exact: true })).toBeVisible();
  await student.getByRole('button', { name: 'Run sample tests' }).click();
  await expect(student.getByText('· 1 of 1 passed')).toBeVisible({ timeout: 30_000 });
  await expect(student.getByText('9 of 10', { exact: true })).toBeVisible();
  await student.getByRole('button', { name: 'Review answers' }).click();
  await student.getByRole('button', { name: 'Hand in now' }).click();
  await student.getByRole('alertdialog').getByRole('button', { name: 'Hand in' }).click();
  await expect(student).toHaveURL(/\/assessments\/[a-f\d]{24}$/);

  // The worker runs both tests; the grader sees the hidden one pass and the full marks.
  await faculty.goto(builder.replace(/\/edit$/, '/grade'));
  await faculty
    .getByRole('row', { name: /Student 04/ })
    .getByRole('link', { name: /Open|Grade/ })
    .click();
  await expect(faculty).toHaveURL(/\/grade\/[a-f\d]{24}(\?edit=1)?$/);
  await expect(async () => {
    await faculty.reload();
    await expect(faculty.getByText('Code tested on every test', { exact: false })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await expect(faculty.locator('b.text-xl')).toHaveText(/^5\s*\/\s*5$/);
  const hidden = faculty.locator('li', { hasText: 'Test 2' });
  await expect(hidden.getByText('Hidden')).toBeVisible();
  await expect(hidden.getByText(/Passed/)).toBeVisible();
});

test('an admin sees the runner’s six languages as tick boxes, and cannot untick them all (M20d)', async ({
  browser,
}) => {
  const admin = await signedInPage(browser, 'admin@seed.example.test');
  await admin.goto('/settings?section=codeRunner');
  await admin.getByRole('button', { name: 'Edit' }).click();
  const coding = admin.getByRole('dialog');
  const names = [
    'C (GCC 14)',
    'C++ (G++ 14)',
    'Java (OpenJDK 25)',
    'JavaScript (Node.js 26)',
    'Python 3.13',
    'SQL (SQLite 3.46)',
  ];
  for (const name of names) await expect(coding.getByRole('checkbox', { name })).toBeChecked();
  for (const name of names) await coding.getByRole('checkbox', { name }).uncheck();
  await coding.getByRole('button', { name: 'Save' }).click();
  await expect(coding.getByText('Keep at least one language.')).toBeVisible();
});
