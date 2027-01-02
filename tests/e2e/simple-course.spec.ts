import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import writeXlsxFile from 'write-excel-file/node';
import { addressCode, signedInPage, signUpCode, typePassword } from './sign-in';
import { said } from './said';

// M20 (J1, J4; SMP-02, SMP-03, SMP-06): a teacher on their own goes from signing up to a published course with an
// announcement. They are new, so no fixture account becomes an Owner (who is asked for a code at each new browser).

const PHOTO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

// Next keeps the previous page mounted but hidden; getByLabel would match its fields too.
const field = (page: Page, label: string) => page.getByLabel(label).filter({ visible: true });

// The browser answers for object storage: none runs beside these tests.
async function withoutStorage(page: Page) {
  await page.route('**/api/files/**', (route) => route.fulfill({ contentType: 'image/png', body: PHOTO }));
  await page.route(/X-Amz-Signature/, (route) =>
    route.fulfill({
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*',
        'access-control-allow-methods': 'PUT',
      },
    }),
  );
}

async function signUp(page: Page) {
  const email = `asha.${Date.now()}@example.local`;
  await page.goto('/signup');
  await field(page, 'Your name').fill('Asha Rao');
  await field(page, 'E-mail').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('asha-password-1');
  await page.getByRole('button', { name: 'Create account' }).click();
  await field(page, 'Code').fill(await signUpCode(email));
  await page.getByRole('button', { name: 'Confirm' }).click();
  await field(page, 'Workspace name').fill("Asha's Spoken English");
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/home$/);
}

// The quiz builder's question whose answer is a number, for one mark.
async function numberQuestion(page: Page, text: string, answer: string) {
  await page.getByRole('link', { name: 'Number', exact: true }).click();
  const question = page.getByRole('dialog', { name: /· Number$/ });
  await question.locator('.ProseMirror').first().click();
  await page.keyboard.type(text);
  await question.getByLabel('Right answer').fill(answer);
  await question.getByRole('button', { name: 'Next' }).click();
  await question.getByLabel('Marks', { exact: true }).fill('1');
  await question.getByRole('button', { name: 'Save question' }).click();
  await expect(question).toBeHidden();
}

test('a teacher on their own: from signing up to a published course and its first announcement', async ({ page }) => {
  await withoutStorage(page);
  await signUp(page);

  // An Individual's menu: none of the academic items, live classes or reports; People is Students.
  const menu = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(menu).toContainText('Dashboard');
  await expect(page.getByRole('link', { name: 'Students', exact: true })).toBeVisible();
  for (const name of ['Meetings', 'Course catalogue', 'Departments', 'Offerings', 'Reports', 'Exams']) {
    await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);
  }

  await expect(page.getByRole('heading', { name: 'Create your first course' })).toBeVisible();
  await page.getByRole('button', { name: 'New course' }).click();
  await page.getByLabel('Course title').fill('Spoken English in 30 days');
  await page.getByRole('button', { name: 'Create course' }).click();
  await expect(page).toHaveURL(/\/courses\/[0-9a-f]{24}$/);
  const course = new URL(page.url()).pathname;
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Spoken English in 30 days');

  // Nothing academic in its tabs either, and Publish waits for a lesson.
  await expect(page.getByRole('tab')).toHaveText([
    /Overview/,
    /Lessons/,
    /Assessments/,
    /Question bank/,
    /Students/,
    /Selling/,
  ]);
  await expect(page.getByText('1 of 2 · add a lesson')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish course' })).toBeDisabled();

  // The cover is changed on the banner, and the banner is on the Overview only.
  await page
    .locator('[data-banner] input[type=file]')
    .setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: PHOTO });
  await expect(page.getByRole('button', { name: 'Change cover' })).toBeVisible();

  await page.goto(`${course}/content?new=lesson-link`);
  await expect(page.locator('[data-banner]')).toHaveCount(0);
  const lesson = page.getByRole('dialog', { name: 'Add a link' });
  await lesson.getByLabel('Title').fill('Greetings');
  await lesson.locator('input[name=url]').fill('https://example.com/greetings');
  await lesson.getByRole('button', { name: 'Add lesson' }).click();

  // The draft lesson is enough, and Publish is here too.
  await expect(page.getByText('Ready to publish')).toBeVisible();
  await page.getByRole('button', { name: 'Publish course' }).click();
  const confirm = page.getByRole('dialog', { name: 'Publish “Spoken English in 30 days”?' });
  await expect(confirm).toContainText('1 lesson goes live with it.');
  await confirm.getByRole('button', { name: 'Publish course' }).click();
  await expect(page.getByText('1 of 1 published')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish course' })).toHaveCount(0);

  await page.goto(course);
  await expect(page.getByRole('heading', { name: 'Learned this week' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible();
  await page.getByRole('button', { name: 'Post announcement' }).click();
  const post = page.getByRole('dialog', { name: 'Post an announcement' });
  await post.getByLabel('Title').fill('Doubt session on Saturday');
  await post.locator('[contenteditable=true]').fill('Bring your questions at 6 pm.');
  await post.getByRole('button', { name: 'Post announcement' }).click();
  await page.getByRole('link', { name: /Doubt session on Saturday/ }).click();
  const panel = page.getByRole('dialog', { name: 'Announcements' });
  await expect(panel).toContainText('Bring your questions at 6 pm.');

  // Deleted at once, with the way back on the screen, over the open panel too (AC-M20-20).
  await panel.getByRole('button', { name: 'Actions for Doubt session on Saturday' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(panel).toContainText('No announcements yet.');
  // The menu went with its row: whoever uses the keyboard goes on from the panel.
  await expect(panel).toBeFocused();
  await expect(page.getByText('Announcement deleted.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(panel).toContainText('Bring your questions at 6 pm.');
  await expect(page.getByText('Announcement deleted.', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(new RegExp(`${course}$`));

  // A teacher's Home keeps their course with no engagement module.
  await page.goto('/home');
  await expect(page.getByRole('link', { name: /Spoken English in 30 days/ })).toBeVisible();
});

// J5 (SMP-07), and the files that become lessons (approved 18 Dec 2026).
test('files given with a new course become its lessons; a quiz goes between them, and Undo takes an unpublish back', async ({
  page,
}) => {
  await withoutStorage(page);
  await signUp(page);
  await page.goto('/courses?new=course');
  const box = page.getByRole('dialog', { name: 'New course' });
  await box.getByLabel('Course title').fill('Spoken English in 30 days');
  const pdf = { mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') };
  await box.locator('input[type=file]').setInputFiles([
    { name: 'Common_mistakes.pdf', ...pdf },
    { name: 'Word list.pdf', ...pdf },
    { name: 'plan.docx', mimeType: 'application/msword', buffer: Buffer.from('x') },
  ]);
  await expect(box.getByRole('alert')).toHaveText('Only MP4, MOV or WebM videos and PDFs can be lessons.');
  await box.getByRole('button', { name: 'Create course' }).click();
  await expect(page).toHaveURL(/\/courses\/[0-9a-f]{24}$/);
  await expect(page.getByText('2 lessons added')).toBeVisible();
  await expect(page.getByText('Ready to publish')).toBeVisible();

  // In the order they were given, named after their files; then one more, dropped on the page.
  await page.getByRole('tab', { name: /Lessons/ }).click();
  const rows = page.locator('li li').filter({ has: page.getByRole('button', { name: /^Actions for / }) });
  await expect(rows).toHaveText([/Common mistakes/, /Word list/]);
  const dropped = await page.evaluateHandle(() => {
    const files = new DataTransfer();
    files.items.add(new File(['%PDF-1.4'], 'Homework.pdf', { type: 'application/pdf' }));
    return files;
  });
  await page.dispatchEvent('body', 'dragover', { dataTransfer: dropped });
  await expect(page.getByText('Drop to add to “Module 1”')).toBeVisible();
  await page.dispatchEvent('body', 'drop', { dataTransfer: dropped });
  await expect(rows).toHaveText([/Common mistakes/, /Word list/, /Homework/]);

  // A quiz is made between them and opens for its questions; without one it cannot be published.
  await page.getByRole('link', { name: 'Add a quiz' }).click();
  const quiz = page.getByRole('dialog', { name: 'Add a quiz' });
  await quiz.getByLabel('Title').fill('Check your words');
  await quiz.getByRole('button', { name: 'Create quiz' }).click();
  await expect(page).toHaveURL(/\/assessments\/[0-9a-f]{24}\/edit$/);
  await expect(page.getByRole('heading', { name: 'Check your words' })).toBeVisible();
  await page.goBack();
  await expect(rows).toHaveText([/Common mistakes/, /Word list/, /Homework/, /Check your words/]);
  await page.getByRole('button', { name: 'Publish: Check your words' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'OK' }).click();
  await page.getByRole('link', { name: /Check your words/ }).click();
  await numberQuestion(page, 'How many words are on the list?', '12');
  await page.getByRole('tab', { name: /Lessons/ }).click();
  await page.getByRole('button', { name: 'Publish: Check your words' }).click();
  await expect(rows.filter({ hasText: 'Check your words' }).getByText('Published', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Actions for Check your words' }).click();
  await expect(page.getByRole('menuitem', { name: /^Unpublish A published quiz stays published/ })).toBeDisabled();
  await page.keyboard.press('Escape');

  // Unpublishing a lesson asks nothing and can be taken back.
  const words = rows.filter({ hasText: 'Word list' });
  await page.getByRole('button', { name: 'Publish: Word list' }).click();
  await expect(words.getByText('Published', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Actions for Word list' }).click();
  await page.getByRole('menuitem', { name: 'Unpublish', exact: true }).click();
  await expect(words.getByText('Draft', { exact: true })).toBeVisible();
  await expect(page.getByText('“Word list” unpublished.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(words.getByText('Published', { exact: true })).toBeVisible();

  // Every module can be closed, and one is open at a time.
  await page.getByRole('link', { name: /Module 1/ }).click();
  await expect(rows).toHaveCount(0);
});

// J2, J3, J6 (SMP-05, SMP-07, SMP-08, SMP-09), with Excel files and the join page approved on 18 Dec 2026.
test('students come by e-mail, from a spreadsheet and by the join link; one finishes the course and the teacher sees it', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const run = Date.now();
  const school = "Asha's Spoken English";
  await signUp(page);
  await page.goto('/courses?new=course');
  const box = page.getByRole('dialog', { name: 'New course' });
  await box.getByLabel('Course title').fill('Spoken English in 30 days');
  await box.getByRole('button', { name: 'Create course' }).click();
  await expect(page).toHaveURL(/\/courses\/[0-9a-f]{24}$/);
  const course = new URL(page.url()).pathname;
  await page.goto(`${course}/content?new=lesson-link`);
  const lesson = page.getByRole('dialog', { name: 'Add a link' });
  await lesson.getByLabel('Title').fill('Greetings');
  await lesson.locator('input[name=url]').fill('https://example.com/greetings');
  await lesson.getByRole('button', { name: 'Add lesson' }).click();
  await expect(lesson).toBeHidden();
  await page.getByRole('link', { name: 'Add a quiz' }).click();
  const quiz = page.getByRole('dialog', { name: 'Add a quiz' });
  await quiz.getByLabel('Title').fill('Check your greetings');
  await quiz.getByRole('button', { name: 'Create quiz' }).click();
  await numberQuestion(page, 'How many greetings did you hear?', '4');
  await page.getByRole('tab', { name: /Lessons/ }).click();
  await page.getByRole('button', { name: 'Publish: Check your greetings' }).click();
  await page.getByRole('button', { name: 'Publish course' }).click();
  await page
    .getByRole('dialog', { name: /^Publish “/ })
    .getByRole('button', { name: 'Publish course' })
    .click();
  await expect(page.getByRole('button', { name: 'Publish course' })).toHaveCount(0);

  // By e-mail: Enter adds one, a paste is split, and one that is not whole is told of and left out.
  await page.getByRole('tab', { name: /Students/ }).click();
  await expect(page.getByText('Nobody is enrolled yet.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Add students' }).click();
  const add = page.getByRole('dialog', { name: 'Add students' });
  const riya = `riya.${run}@example.local`;
  const typed = add.getByLabel('E-mail address');
  await typed.fill(riya);
  await typed.press('Enter');
  await typed.evaluate((input, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text', text);
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, `Kiran Rao <kiran.${run}@example.local>, arjun@gmail`);
  await expect(add.getByText('3 in the list · 2 will be added')).toBeVisible();
  await expect(add.getByText('Not a full e-mail address.', { exact: false })).toBeVisible();
  await add.getByRole('button', { name: 'Remove arjun@gmail' }).click();
  await add.getByRole('button', { name: 'Add 2 students' }).click();
  await said(add, '2 students added.');
  await expect(add).toBeHidden();
  const rows = page.getByRole('row').filter({ hasText: '@example.local' });
  await expect(rows).toHaveCount(2);

  // From a spreadsheet: the rows with a fault are named by their number, the others are added.
  await page.getByRole('button', { name: 'Add students' }).click();
  await add.getByRole('tab', { name: 'From a spreadsheet' }).click();
  const template = await page.request.get(
    (await add.getByRole('link', { name: 'Download template' }).getAttribute('href')) ?? '',
  );
  expect(template.status()).toBe(200);
  const sheet = (values: string[]) => writeXlsxFile(values.map((value) => [{ value }])).toBuffer();
  const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  await add.getByLabel('Spreadsheet of students').setInputFiles({
    name: 'batch-feb.xlsx',
    mimeType: xlsx,
    buffer: await sheet(['E-mail', `meera.${run}@example.local`, 'priya@', riya]),
  });
  await expect(add.getByText('2 are ready · 1 needs fixing')).toBeVisible();
  await expect(add.getByText('Row 3: “priya@” is not a full e-mail address.')).toBeVisible();
  await add.getByRole('button', { name: 'Add 2 students' }).click();
  await said(add, '1 student added. 1 student was in this course already.');
  await expect(add).toBeHidden();
  await expect(rows).toHaveCount(3);

  // The join link: off at once, on again, and a new one in its place.
  await page.getByRole('button', { name: 'Add students' }).click();
  await add.getByRole('tab', { name: 'Join link' }).click();
  const shown = add.getByText(/\/j\/[\w-]{24}$/);
  const link = async () => (await shown.textContent())?.trim() ?? '';
  const old = await link();
  await add.getByRole('switch', { name: /Join link on/ }).click();
  await expect(add.getByText('Nobody can join with the link.')).toBeVisible();
  let visitor = await (await browser.newContext()).newPage();
  await visitor.goto(old);
  await expect(visitor.getByText('This link is turned off. Ask your teacher for a new one.')).toBeVisible();
  await add.getByRole('switch', { name: /Join link on/ }).click();
  await expect(shown).toBeVisible();
  await add.getByRole('button', { name: 'New link' }).click();
  await add.getByRole('button', { name: 'Make new link' }).click();
  await expect(shown).not.toHaveText(old);
  await visitor.goto(old);
  await expect(visitor.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  const url = await link();
  await add.getByRole('button', { name: 'Done' }).click();

  // Someone new joins by the link: an e-mail, its code, a name once, and they are in the course.
  await visitor.goto(url);
  await expect(visitor.getByRole('heading', { level: 1, name: 'Spoken English in 30 days' })).toBeVisible();
  await expect(visitor.getByText('A course by Asha Rao')).toBeVisible();
  await expect(visitor.getByText('1 lesson · 1 quiz')).toBeVisible();
  await expect(visitor.getByText('Riya', { exact: false })).toHaveCount(0);
  const neel = `neel.${run}@example.local`;
  await visitor.getByLabel('Your e-mail').fill(neel);
  await visitor.getByRole('button', { name: 'Join course' }).click();
  await visitor.getByLabel('Code', { exact: true }).fill(await addressCode(neel, school));
  await visitor.getByRole('button', { name: 'Sign in' }).click();
  await visitor.getByLabel('Your name', { exact: true }).fill('Neel Das');
  await visitor.getByRole('button', { name: 'Continue' }).click();
  await expect(visitor).toHaveURL(new RegExp(`${course}$`));

  // They finish the lesson and the quiz, and with them the course.
  await visitor.getByRole('tab', { name: /Lessons/ }).click();
  await visitor
    .getByRole('link', { name: /Greetings/ })
    .first()
    .click();
  await visitor.getByRole('button', { name: 'Mark as done' }).click();
  await expect(visitor.getByText('You finished this on', { exact: false }).first()).toBeVisible();
  await visitor.goto(new URL(`${course}/content`, url).href);
  await visitor
    .getByRole('link', { name: /Check your greetings/ })
    .first()
    .click();
  await visitor.getByRole('button', { name: 'Start quiz' }).click();
  await visitor
    .getByRole('dialog')
    .getByRole('checkbox', { name: /I have read the rules/ })
    .check();
  const opened = visitor.waitForEvent('popup');
  await visitor.getByRole('dialog').getByRole('button', { name: 'Start quiz' }).click();
  // The test opens in a tab of its own.
  visitor = await opened;
  await visitor.getByRole('textbox', { name: /How many greetings/ }).fill('4');
  await visitor.getByRole('button', { name: 'Review answers' }).click();
  await visitor.getByRole('button', { name: 'Hand in now' }).click();
  await visitor.getByRole('alertdialog').getByRole('button', { name: 'Hand in' }).click();
  // A quiz with a time limit is taken at the edge (M20c), which says when it was handed in.
  await expect(
    visitor.getByText(/^(Handed in at |Your answers are handed in\.)/).filter({ visible: true }),
  ).toBeVisible();
  // The worker brings such a hand-in in some seconds later, and with it the course is finished.
  await expect(async () => {
    await visitor.goto(new URL(course, url).href);
    await expect(visitor.getByText('You finished this course on', { exact: false })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000 });

  // Opened again, the link leads into the course.
  await visitor.goto(url);
  await visitor.getByRole('link', { name: 'Open course' }).click();
  await expect(visitor).toHaveURL(new RegExp(`${course}$`));

  // Someone added by e-mail signs in at the same address with a code, and finds the course and what was announced.
  await page.goto(course);
  await page.getByRole('button', { name: 'Post announcement' }).click();
  const post = page.getByRole('dialog', { name: 'Post an announcement' });
  await post.getByLabel('Title').fill('Doubt session on Saturday');
  await post.locator('[contenteditable=true]').fill('Bring your questions at 6 pm.');
  await post.getByRole('button', { name: 'Post announcement' }).click();
  await expect(post).toBeHidden();
  const invited = await (await browser.newContext({ baseURL: new URL(url).origin })).newPage();
  await invited.goto('/login');
  await invited.getByLabel('E-mail', { exact: true }).fill(riya);
  await invited.getByRole('button', { name: 'Send me a code' }).click();
  await invited.getByLabel('Code', { exact: true }).fill(await addressCode(riya, school));
  await invited.getByRole('button', { name: 'Sign in' }).click();
  await invited.getByLabel('Your name', { exact: true }).fill('Riya Patel');
  await invited.getByRole('button', { name: 'Continue' }).click();
  await expect(invited.getByRole('link', { name: /Spoken English in 30 days/ }).first()).toBeVisible();

  // The bell opens over the page they are on; pressing a notice opens its page and marks it read. The older ones are
  // searched on a page of their own.
  const bell = invited.getByRole('button', { name: /^Notifications/ });
  await expect(async () => {
    await invited.reload();
    await expect(bell).toHaveAccessibleName('Notifications, 1 unread', { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await bell.click();
  const notices = invited.getByRole('dialog', { name: 'Notifications' });
  await expect(notices.getByText('Announcement · ', { exact: false })).toBeVisible();
  await notices.getByRole('link', { name: 'See all' }).click();
  await expect(invited).toHaveURL(/\/notifications$/);
  await expect(notices).toBeHidden();
  const search = invited.getByLabel('Search', { exact: true });
  await search.fill('a lesson nobody made');
  await search.press('Enter');
  await expect(invited.getByText('Nothing matches.', { exact: false })).toBeVisible();
  await bell.click();
  await notices.getByRole('button', { name: /Doubt session on Saturday/ }).click();
  await expect(invited.getByRole('dialog', { name: 'Announcements' })).toContainText('Bring your questions at 6 pm.');
  await expect(notices).toBeHidden();
  await invited.keyboard.press('Escape');
  await expect(bell).toHaveAccessibleName('Notifications');

  // The teacher sees who finished, what each step came to, and has it all in a file.
  await page.goto(`${course}/people`);
  await expect(page.getByText(/4\s+students · 1\s+learned this week · 1\s+finished · 0\s+dropped/)).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: neel });
  await expect(row).toContainText('2 of 2');
  await expect(row).toContainText('Finished');
  await row.getByRole('link', { name: /Neel Das/ }).click();
  const panel = page.getByRole('dialog', { name: 'Neel Das' });
  await expect(panel.getByText('2 of 2 steps', { exact: true })).toBeVisible();
  await expect(panel.getByRole('listitem').filter({ hasText: 'Check your greetings' })).toContainText(/Done \d/);
  await page.keyboard.press('Escape');
  await page.getByLabel('Show', { exact: true }).selectOption('finished');
  await expect(rows).toHaveCount(1);
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download progress' }).click();
  const file = await readFile(await (await download).path(), 'utf8');
  expect(file.split('\n').find((line) => line.includes(neel))).toMatch(/Neel Das.*2,2,100/);
});

test('a teacher changes a setting, their logo, their colour and their address on the one Settings page', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await withoutStorage(page);
  await signUp(page);
  // One Settings: no Integrations beside it, and the activity log is inside it.
  const menu = page.locator('[data-slot=sidebar]');
  await expect(menu.getByRole('link', { name: /Integrations|Audit log/ })).toHaveCount(0);
  await menu.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  const sections = page.getByRole('navigation', { name: 'Settings sections' });
  await expect(sections.getByRole('link')).toHaveText([
    'Workspace',
    'Your brand',
    'Lessons',
    'Video',
    'Background work that failed',
    'Activity log',
  ]);

  // The value is text until Edit; one number is typed, and the section shows it.
  await sections.getByRole('link', { name: 'Lessons' }).click();
  const section = (name: string) =>
    page.locator('main section').filter({ has: page.getByRole('heading', { name, exact: true }) });
  const lessons = section('Lessons');
  await expect(lessons.getByText('90 %')).toBeVisible();
  await expect(lessons.getByText('The recommended values apply.')).toBeVisible();
  await expect(page.locator('main').getByRole('textbox')).toHaveCount(0);
  await lessons.getByRole('button', { name: 'Edit' }).click();
  const edit = page.getByRole('dialog', { name: 'Lessons' });
  const share = edit.getByLabel('Watched share that completes a video');
  await share.fill('120');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit.getByText('Write a number from 1 to 100.')).toBeVisible();
  await share.fill('95');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit).toBeHidden();
  await expect(lessons.getByText('95 %')).toBeVisible();
  await expect(lessons.getByText('Last changed by Asha Rao', { exact: false })).toBeVisible();
  await expect(page).toHaveURL(/\/settings\?section=lessons$/);

  // The logo is changed on the logo; the colour shows in the preview as it is chosen.
  await sections.getByRole('link', { name: 'Your brand' }).click();
  const brand = section('Your brand');
  await brand.locator('input[type=file]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PHOTO });
  await expect(brand.locator('img[src^="/api/files/"]').first()).toBeVisible();
  await brand.getByRole('button', { name: 'Edit' }).click();
  const contact = page.getByRole('dialog', { name: 'Colour and contact' });
  await contact.getByRole('textbox', { name: 'Colour', exact: true }).fill('#2F7D6D');
  await contact.getByLabel('E-mail for questions').fill('help@example.com');
  await contact.getByLabel('WhatsApp number').fill('98123 45678');
  await contact.getByRole('button', { name: 'Save changes' }).click();
  await expect(contact).toBeHidden();
  await expect(brand.getByText('#2F7D6D')).toBeVisible();
  await expect(brand.getByText('+91 98123 45678')).toBeVisible();

  // A new address, with the old one leading to it.
  const before = (await brand.getByText(/^asha-s-spoken-english.*\.localhost/).textContent()) ?? '';
  const slug = `asha-${Date.now()}`;
  await brand.getByRole('button', { name: 'Change', exact: true }).click();
  const address = page.getByRole('dialog', { name: 'Address' });
  await address.getByLabel('Your address').fill(slug);
  await address.getByRole('button', { name: 'Save changes' }).click();
  await expect(address).toBeHidden();
  await expect(brand.getByText(`${slug}.localhost`, { exact: false })).toBeVisible();
  await expect(brand.getByText(`${before} leads here until`, { exact: false })).toBeVisible();

  // What was done is in the activity log, the last section.
  await sections.getByRole('link', { name: 'Activity log' }).click();
  await expect(page.getByRole('row', { name: /Settings updated.*Asha Rao/ })).toBeVisible();
});

// T21 (AC-M20-05): from New course to Publish course, a person types the title and gives one file; nothing else.
test('from New course to a published course takes two entries: the title and the file', async ({ page }) => {
  await withoutStorage(page);
  await signUp(page);
  let entries = 0;
  const count = <T>(entry: Promise<T>) => ((entries += 1), entry);
  await page.goto('/courses?new=course');
  const box = page.getByRole('dialog', { name: 'New course' });
  await count(box.getByLabel('Course title').fill('Grammar in a week'));
  await count(
    box
      .locator('input[type=file]')
      .setInputFiles({ name: 'Tenses.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') }),
  );
  await box.getByRole('button', { name: 'Create course' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  await page.getByRole('button', { name: 'Publish course' }).click();
  await page
    .getByRole('dialog', { name: 'Publish “Grammar in a week”?' })
    .getByRole('button', { name: 'Publish course' })
    .click();
  await expect(page.getByRole('button', { name: 'Publish course' })).toHaveCount(0);
  expect(entries).toBeLessThanOrEqual(2);
});

const DEMO = 'DEMO1602 · Programming in C · 2026-ODD · A';

async function openDemo(page: Page) {
  await page.goto('/courses');
  await page.getByLabel('Search courses', { exact: true }).fill(DEMO);
  await page.getByLabel('Search courses', { exact: true }).press('Enter');
  await page.getByRole('link', { name: DEMO }).click();
  await expect(page.getByRole('heading', { name: 'Programming in C', exact: true })).toBeVisible();
  return new URL(page.url()).pathname;
}

// §4.9 to §4.11 (SMP-12 to SMP-15): a question asked, answered and seen by another student without a name; a notice to
// a group; the course and a test seen as a student, which leaves no hand-in.
test('a question under a lesson, a notice to a group, and the course and a test seen as a student', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const run = String(Date.now()).slice(-6);
  const teacher = await signedInPage(browser, 'faculty1@seed.example.test');
  const course = await openDemo(teacher);
  await teacher.getByRole('tab', { name: 'Lessons' }).click();
  const unit = `Unit ${run}`;
  await teacher.getByRole('link', { name: 'Add a module' }).click();
  const moduleBox = teacher.getByRole('dialog', { name: 'Add a module' });
  await moduleBox.getByLabel('Module name').fill(unit);
  await moduleBox.getByRole('button', { name: 'Add module' }).click();
  await expect(moduleBox).toBeHidden();
  await teacher.locator('h3 a[href*="?module="]').filter({ hasText: unit }).click();
  // Until it is open, the one "Add a link" on the page is the button of the module open before it.
  await expect(teacher.locator('h3 a[aria-expanded=true]')).toContainText(unit);
  await teacher.getByRole('link', { name: 'Add a link' }).click();
  const linkBox = teacher.getByRole('dialog', { name: 'Add a link' });
  await linkBox.getByRole('textbox', { name: 'Link' }).fill('https://example.com/pointers');
  await linkBox.getByLabel('Title').fill(`Pointers ${run}`);
  await linkBox.getByRole('button', { name: 'Add lesson' }).click();
  await expect(linkBox).toBeHidden();
  await teacher.getByRole('button', { name: `Publish all: ${unit}` }).click();
  await expect(teacher.getByText('Published', { exact: true }).first()).toBeVisible();

  // The course as a student meets it, in a tab of its own.
  await teacher.goto(course);
  await teacher.getByRole('button', { name: 'Actions for Programming in C' }).click();
  const [seen] = await Promise.all([
    teacher.context().waitForEvent('page'),
    teacher.getByRole('menuitem', { name: 'See it as a student' }).click(),
  ]);
  await expect(seen.getByText('You are seeing this as a student. Nothing you do here is kept.')).toBeVisible();
  await expect(seen.getByRole('button', { name: 'Mark as done' })).toHaveCount(0);
  await seen.close();

  const asker = await signedInPage(browser, 'student01@seed.example.test');
  await openDemo(asker);
  await asker.getByRole('tab', { name: 'Lessons' }).click();
  // The tab opens on the module the student is in; this lesson is in a module of its own.
  await asker.locator('aside a[href*="?module="]').filter({ hasText: unit }).click();
  await asker
    .getByRole('link', { name: new RegExp(`Pointers ${run}`) })
    .first()
    .click();
  await asker.waitForURL(/\/content\/[a-f\d]{24}/);
  const lesson = new URL(asker.url()).pathname;
  await asker.getByLabel('Ask a question about this lesson').fill(`Why does a pointer need a type? ${run}`);
  await asker.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(asker.getByText('Asked. You get a notice when it is answered.')).toBeVisible();

  await teacher.goto(course);
  await expect(teacher.getByText(/questions? waits? for an answer/)).toBeVisible();
  await teacher.getByRole('link', { name: 'Answer', exact: true }).click();
  const waiting = teacher.getByRole('dialog', { name: 'Questions' });
  const mine = waiting.getByRole('article').filter({ hasText: run });
  await expect(mine).toContainText('Student 01');
  await mine.getByLabel('Your answer').fill('So the compiler knows how far each step goes.');
  await mine.getByRole('button', { name: 'Answer' }).click();
  // Answered, it leaves the list of those waiting.
  await expect(mine).toHaveCount(0);

  const other = await signedInPage(browser, 'student02@seed.example.test');
  await other.goto(lesson);
  const shown = other.getByRole('listitem').filter({ hasText: `Why does a pointer need a type? ${run}` });
  await expect(shown).toContainText('A student asked');
  await expect(shown).toContainText('So the compiler knows how far each step goes.');
  await expect(shown).not.toContainText('Student 01');

  // A group, and a notice to it that only its students find on Home.
  const admin = await signedInPage(browser, 'admin@seed.example.test');
  await admin.goto('/people/groups?new=group');
  const make = admin.getByRole('dialog', { name: 'New group' });
  await make.getByLabel('Name').fill(`Evening ${run}`);
  await make.getByRole('button', { name: 'Create group' }).click();
  await said(make, /Group created/);
  await expect(make).toBeHidden();
  await admin.getByRole('link', { name: `Evening ${run}` }).click();
  await admin.getByRole('button', { name: 'Add students' }).click();
  const add = admin.getByRole('dialog', { name: `Add students to Evening ${run}` });
  await add.getByLabel('E-mail or ID').fill('student01@seed.example.test');
  await add.getByLabel('E-mail or ID').press('Enter');
  await add.getByRole('button', { name: 'Add students' }).click();
  await expect(add).toBeHidden();
  // The panel counts them; the list behind it is read once the panel is closed, as a person reads it.
  const group = admin.getByRole('dialog', { name: `Evening ${run}` });
  await expect(group.getByText('1 student', { exact: true })).toBeVisible();
  await group.getByRole('button', { name: 'Close' }).click();
  await expect(admin.getByRole('row', { name: `Evening ${run} 1` })).toBeVisible();

  await admin.goto('/home');
  await admin.getByRole('button', { name: 'Post a notice' }).click();
  const notice = admin.getByRole('dialog', { name: 'Post a notice' });
  await notice.getByLabel('Some groups').check();
  await notice.getByLabel(`Evening ${run}`).check();
  await notice.getByLabel('Title').fill(`Lab moved ${run}`);
  await notice.locator('[contenteditable=true]').fill('The lab is in room 4 tomorrow.');
  await notice.getByRole('button', { name: 'Post notice' }).click();
  await said(notice, /Posted/);
  await asker.goto('/home');
  await expect(asker.getByText(`Lab moved ${run}`)).toBeVisible();
  await other.goto('/home');
  await expect(other.getByText(`Lab moved ${run}`)).toHaveCount(0);

  // The seeded quiz tried as a student: handed in, marked, and no hand-in added.
  await teacher.goto(`${course}/assessments`);
  const quiz = (await teacher.getByRole('link', { name: 'Outcomes quiz (seeded)' }).getAttribute('href')) ?? '';
  const paper = quiz.replace(/\/edit$/, '');
  await teacher.goto(`${paper}/grade`);
  const rows = teacher.locator('main tbody tr');
  await expect(rows.first()).toBeVisible();
  const before = await rows.count();
  await teacher.goto(`${paper}/preview`);
  await expect(teacher.getByText('You are seeing this as a student. Nothing you do here is kept.')).toBeVisible();
  await teacher.getByRole('button', { name: 'Submit' }).click();
  await teacher.getByRole('button', { name: /Hand in now/ }).click();
  await teacher.getByRole('button', { name: 'Hand in', exact: true }).click();
  await expect(
    teacher.getByRole('heading', { name: /^Your answers were not kept\. They would have got/ }),
  ).toBeVisible();
  await teacher.goto(`${paper}/grade`);
  await expect(rows).toHaveCount(before);
});

// J8 (§4.12): with Outcomes off a University workspace shows no Outcomes tab and its address is not found; on again,
// it is back. The fixture's workspace is shared by the other specs, so it is put back whatever happens.
test('the superadmin turns Outcomes off for a university, and on again', async ({ browser }) => {
  test.setTimeout(120_000);
  const platform = await (await browser.newContext()).newPage();
  await platform.goto('/login');
  await typePassword(platform, 'platform@seed.example.test');
  await expect(platform).toHaveURL(/\/platform$/);
  const outcomes = async (on: boolean) => {
    // Looked for by name: the list shows ten at a time, the newest first.
    await platform.goto('/platform/workspaces?q=Demo%20University');
    await platform.getByRole('link', { name: /Demo University/ }).click();
    const window = platform.getByRole('dialog', { name: 'Demo University' });
    await window.getByRole('link', { name: 'Change', exact: true }).click();
    await window.getByRole('checkbox', { name: /^Outcomes/ }).setChecked(on);
    await window.getByRole('button', { name: 'Save' }).click();
    await expect(window.getByRole('link', { name: 'Change', exact: true })).toBeVisible();
  };
  const teacher = await signedInPage(browser, 'faculty1@seed.example.test');
  const course = await openDemo(teacher);
  await expect(teacher.getByRole('tab', { name: /Outcomes/ })).toBeVisible();
  try {
    await outcomes(false);
    await teacher.goto(course);
    await expect(teacher.getByRole('tab', { name: /Overview/ })).toBeVisible();
    await expect(teacher.getByRole('tab', { name: /Outcomes/ })).toHaveCount(0);
    await teacher.goto(`${course}/outcomes`);
    await expect(teacher.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  } finally {
    await outcomes(true);
  }
  await teacher.goto(course);
  await expect(teacher.getByRole('tab', { name: /Outcomes/ })).toBeVisible();
});
