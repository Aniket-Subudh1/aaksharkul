import { expect, test, type Browser, type Page } from '@playwright/test';
import { choose } from './choose';
import { said } from './said';
import { signInWithCode, typePassword } from './sign-in';

// M20b (J1, J4, J6, J7; AC-M20b-01, 02b, 03, 04, 09). The seed's Sunday Mock Tests runs only tests: faculty1 made it,
// faculty2 teaches there and Anil Admin runs it with them. student01 is in its Morning batch, which the series of three
// mock tests is given to, and student04 in its Evening batch. Mock Test 1's results are out: student01 has 8 of 12, with
// question 3 wrong. Every page these people reach is read for the word "course" by ux.spec.ts.

const MOCKS = 'http://sunday-mock-tests.localhost:3100';
const run = Date.now();

// Staff work on the main site, in the workspace they switch to; after each test they are back in the university, the
// workspace the other specs sign them in to.
const switched: Page[] = [];
test.afterEach(async () => {
  for (const page of switched.splice(0)) await page.goto('/switch?w=demo-university&next=/home');
});

async function staff(browser: Browser, email: string, workspace: string, next: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  switched.push(page);
  await page.goto('/login');
  await typePassword(page, email);
  await page.goto(`/switch?w=${workspace}&next=${encodeURIComponent(next)}`);
  await expect(page).toHaveURL(new RegExp(`${next}$`));
  return page;
}

// A student of Sunday Mock Tests has no ID there: they sign in at its address with a code e-mailed to them.
async function student(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext({ baseURL: MOCKS })).newPage();
  await signInWithCode(page, email, MOCKS, 'Sunday Mock Tests');
  return page;
}

const section = (page: Page, title: string) =>
  page.locator('section').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
const menu = (page: Page) => page.locator('[data-sidebar=sidebar]');
const saysCourse = /\bcourses?\b/i;

test('a teacher makes a workspace that only runs tests, and its Home speaks of tests alone (J1)', async ({ page }) => {
  await page.goto('/login');
  await typePassword(page, 'faculty1@seed.example.test');
  await expect(page).toHaveURL(/\/home$/);
  switched.push(page);
  await page.getByRole('button', { name: / Workspace$/ }).click();
  await page.getByRole('menuitem', { name: 'Create a workspace' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create a workspace' });
  const name = `Weekly tests ${run}`;
  await dialog.getByLabel('Workspace name').fill(name);
  await choose(dialog, 'What will you do here?', 'Only tests');
  await dialog.getByRole('button', { name: 'Create workspace' }).click();

  await expect(page.getByRole('button', { name: `${name} Workspace` })).toBeVisible();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('heading', { name: 'Make your first test' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'New test' }).first()).toBeVisible();
  await expect(menu(page).getByRole('link', { name: 'Tests', exact: true })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(saysCourse, { useInnerText: true });
});

test('a test given to a group reaches its members only, and another group once it is given to them too (AC-M20b-03)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  // J7: the open test leads the Home of the Morning batch.
  const morning = await student(browser, 'student01@seed.example.test');
  await expect(morning.getByText('Open now', { exact: true })).toBeVisible();
  await expect(morning.getByRole('heading', { name: 'Mock Test 2', level: 1 })).toBeVisible();
  await expect(morning.locator('body')).not.toContainText(saysCourse, { useInnerText: true });
  await morning.getByRole('link', { name: 'Open', exact: true }).click();
  await expect(morning.getByRole('button', { name: /^Start/ })).toBeVisible();
  const paper = new URL(morning.url()).pathname;

  // The Evening batch is not given it: nothing on Home, and its address is not found.
  const evening = await student(browser, 'student04@seed.example.test');
  await expect(evening.getByText('No test is planned for you yet.', { exact: false })).toBeVisible();
  await evening.goto(paper);
  await expect(evening.getByRole('heading', { name: 'Page not found' })).toBeVisible();

  // The teacher gives Mock Test 2 to the Evening batch as well.
  const teacher = await staff(browser, 'faculty1@seed.example.test', 'sunday-mock-tests', '/tests');
  await teacher.getByRole('link', { name: 'Mock Test 2', exact: true }).first().click();
  await teacher.getByRole('tab', { name: 'Who takes it' }).click();
  await section(teacher, 'Who takes it').getByRole('link', { name: 'Edit' }).click();
  const who = teacher.getByRole('dialog', { name: 'Who takes it' });
  await choose(who, 'Given to', 'Groups and people I choose');
  await who.getByRole('checkbox', { name: /Evening batch/ }).check();
  await who.getByRole('button', { name: 'Save changes' }).click();
  await expect(who).toBeHidden();
  await expect(section(teacher, 'Who takes it').getByText('Evening batch')).toBeVisible();

  await evening.goto('/home');
  await expect(evening.getByRole('heading', { name: 'Mock Test 2', level: 1 })).toBeVisible();
  await evening.goto(paper);
  await expect(evening.getByRole('button', { name: /^Start/ })).toBeVisible();
});

test('a wrong key put right marks everyone again and tells the student why; their place follows (J4, J6)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const teacher = await staff(browser, 'faculty1@seed.example.test', 'sunday-mock-tests', '/tests');
  await teacher.getByRole('link', { name: 'Mock Test 1', exact: true }).first().click();
  await teacher.getByRole('button', { name: 'Actions for Question 3' }).click();
  await teacher.getByRole('menuitem', { name: 'Put it right' }).click();
  const fix = teacher.getByRole('dialog', { name: 'Put question 3 right' });
  await choose(fix, 'What is wrong?', 'Give everyone the marks');
  await fix.getByLabel('Why? (your students see this)').fill('The second option is right too.');
  await fix.getByRole('button', { name: 'Next' }).click();
  await expect(fix.getByText('1 answer is marked again: 1 student gains marks, 0 lose some.')).toBeVisible();
  await fix.getByRole('button', { name: 'Mark everyone again' }).click();
  await said(fix, 'Marking everyone again. Totals that change are updated in a minute.');

  // The worker marks again and, the results being out, tells student01.
  const morning = await student(browser, 'student01@seed.example.test');
  const notices = morning.getByRole('dialog', { name: 'Notifications' });
  await expect(async () => {
    await morning.reload();
    await morning.getByRole('button', { name: /^Notifications/ }).click();
    await expect(notices).toContainText('Mock Test 1: your marks changed from 8 to 12. Question 3 was put right.', {
      timeout: 2_000,
    });
  }).toPass({ timeout: 90_000 });
  await morning.keyboard.press('Escape');

  await expect(section(morning, 'Last results').getByText('12 / 12')).toBeVisible();
  await section(morning, 'Last results').getByRole('link', { name: 'Mock Test 1' }).click();
  await expect(morning.getByText('everyone was given its marks: The second option is right too.')).toBeVisible();

  // J6, AC-M20b-09: the series' timetable, and the student's place in each test whose results are out.
  await morning.goto('/home');
  await morning.getByRole('link', { name: 'Open series' }).click();
  await expect(morning.getByRole('heading', { name: 'Sunday Mock Tests 2027' }).first()).toBeVisible();
  const timetable = section(morning, 'Timetable');
  for (const n of [1, 2, 3]) await expect(timetable.getByText(`Mock Test ${n}`, { exact: true })).toBeVisible();
  await morning.getByRole('tab', { name: 'My results' }).click();
  await morning.waitForURL(/tab=results/);
  // Places follow the new totals a moment after the notice, once the worker has ranked the test again.
  await expect(async () => {
    await morning.reload();
    await expect(section(morning, 'My results').getByText(/^Place 1\b/)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
});

test('a colleague who runs every test opens one another made; a helper sees it and cannot change it (AC-M20b-04)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const teacher = await staff(browser, 'faculty1@seed.example.test', 'sunday-mock-tests', '/tests');
  await teacher.getByRole('link', { name: 'Mock Test 3', exact: true }).first().click();
  await teacher.getByRole('tab', { name: 'Who takes it' }).click();
  await section(teacher, 'Helpers').getByRole('link', { name: 'Edit' }).click();
  const helpers = teacher.getByRole('dialog', { name: 'Helpers' });
  await helpers.getByRole('combobox', { name: 'Helpers' }).fill('Lipika');
  await helpers.getByRole('option').filter({ hasText: 'Lipika Das' }).getByRole('button').click();
  await helpers.getByRole('button', { name: 'Save changes' }).click();
  await expect(helpers).toBeHidden();
  await expect(section(teacher, 'Helpers').getByText('Lipika Das')).toBeVisible();

  // The helper finds it under Tests, and only it; it opens to read, with nothing to change.
  const helper = await staff(browser, 'faculty2@seed.example.test', 'sunday-mock-tests', '/tests');
  await expect(helper.getByRole('link', { name: 'Mock Test 3', exact: true }).first()).toBeVisible();
  await expect(helper.getByRole('link', { name: 'Mock Test 1', exact: true })).toHaveCount(0);
  await helper.getByRole('link', { name: 'Mock Test 3', exact: true }).first().click();
  await expect(helper.getByRole('heading', { name: 'Mock Test 3', level: 1 })).toBeVisible();
  await expect(helper.getByRole('link', { name: /Hand-ins/ })).toBeVisible();
  await expect(helper.getByRole('tab', { name: 'Who takes it' })).toHaveCount(0);
  await expect(helper.getByRole('button', { name: /^Actions for Question/ })).toHaveCount(0);

  // An Admin runs every test here, faculty1's included.
  const admin = await staff(browser, 'admin@seed.example.test', 'sunday-mock-tests', '/tests');
  for (const n of [1, 2, 3])
    await expect(admin.getByRole('link', { name: `Mock Test ${n}`, exact: true }).first()).toBeVisible();
  await admin.getByRole('link', { name: 'Mock Test 3', exact: true }).first().click();
  await admin.getByRole('tab', { name: 'Who takes it' }).click();
  await expect(section(admin, 'Helpers').getByText('Lipika Das')).toBeVisible();
});

test('a workspace for courses alone has no Tests, and its courses keep their quizzes (AC-M20b-02b)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  // The club's owner turns tests off.
  const owner = await staff(browser, 'faculty2@seed.example.test', 'evening-coding-club', '/settings');
  const uses = async (choice: string) => {
    await owner.goto('/settings?new=uses');
    const dialog = owner.getByRole('dialog', { name: 'What you do here' });
    await choose(dialog, 'Choose one', choice);
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toBeHidden();
  };
  await uses('Only courses');
  try {
    // The page and the menu beside it say so at once.
    await expect(owner.getByText('Only courses', { exact: true })).toBeVisible();
    await expect(menu(owner).getByRole('link', { name: 'My courses', exact: true })).toBeVisible();
    await expect(menu(owner).getByRole('link', { name: 'Tests', exact: true })).toHaveCount(0);

    // Its teacher makes a quiz in the club's course.
    const teacher = await staff(browser, 'faculty1@seed.example.test', 'evening-coding-club', '/courses');
    await expect(menu(teacher).getByRole('link', { name: 'Tests', exact: true })).toHaveCount(0);
    await teacher
      .getByRole('link', { name: /Python for Beginners/ })
      .first()
      .click();
    await teacher.waitForURL(/\/courses\/[a-f\d]{24}/);
    const course = new URL(teacher.url()).pathname.match(/^\/courses\/[a-f\d]{24}/)?.[0] ?? '';
    await teacher.goto(`${course}/assessments?new=quiz`);
    const create = teacher.getByRole('dialog', { name: 'New assessment' });
    await create.getByLabel('Title', { exact: true }).fill(`Quiz ${run}`);
    await create.getByRole('button', { name: 'Create and add questions' }).click();
    await expect(teacher).toHaveURL(/\/assessments\/[a-f\d]{24}\/edit$/);
    await expect(teacher.getByRole('heading', { name: `Quiz ${run}` })).toBeVisible();
  } finally {
    await uses('Courses and tests');
  }
});
