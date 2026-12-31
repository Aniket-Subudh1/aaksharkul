import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { z } from 'zod';
import { choose } from './choose';
import { said } from './said';
import { typePassword } from './sign-in';

// M24 (J1, J4): a new university, set up by its owner by hand and with no file, from nothing to its open classes; then what
// its people have of it, a batch that comes with no courses, and what its programmes are for. Each test goes on where the
// one before it stops.
test.describe.configure({ mode: 'serial', timeout: 180_000 });

const MAILPIT = 'http://localhost:8025';
const DAY = 86_400_000;
// A day in India, as a date box takes it.
const day = (from: number, since = Date.now() + 5.5 * 3_600_000) =>
  new Date(since + from * DAY).toISOString().slice(0, 10);

// The academic year turns in June. In a term that began with it and runs today, whoever started then is in the first
// semester, on whatever day this runs.
const [YEAR, MONTH] = day(0).split('-').map(Number);
const BEGAN = MONTH >= 6 ? YEAR : YEAR - 1;
const TERM = `Odd semester ${BEGAN}`;
const YEARS = `${BEGAN}–${String((BEGAN + 4) % 100).padStart(2, '0')}`;
const CSE = `BTCSE ${YEARS}`;
const ECE = `BTECE ${YEARS}`;
const MCA = `MCA ${BEGAN}–${String((BEGAN + 2) % 100).padStart(2, '0')}`;
// What the first marking policy is called until someone calls it otherwise.
const RULES = `Regulations ${YEAR}`;
const TEACH = [
  { course: 'Programming in C', teacher: 'Asha Rao' },
  { course: 'Calculus', teacher: 'Vikram Sen' },
];

const RUN = String(Date.now()).slice(-6);
const NAME = `Trial University ${RUN}`;
const emailOf = (person: string) => `${person.split(' ')[0].toLowerCase()}.${RUN}@example.local`;

const Letters = z.object({
  messages: z.array(z.object({ ID: z.string(), Subject: z.string(), To: z.array(z.object({ Address: z.string() })) })),
});
const Letter = z.object({ Text: z.string() });

// Someone invited by e-mail opens the letter's link, and is in with a name and a password of their own.
async function accept(browser: Browser, name: string): Promise<Page> {
  let id: string | undefined;
  await expect
    .poll(
      async () => {
        const { messages } = Letters.parse(await (await fetch(`${MAILPIT}/api/v1/messages`)).json());
        const theirs = messages.filter((m) => m.To.some((to) => to.Address === emailOf(name)));
        id = theirs.find((m) => m.Subject.includes('invited'))?.ID;
        return id;
      },
      { timeout: 15_000 },
    )
    .toBeTruthy();
  const { Text } = Letter.parse(await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json());
  const page = await (await browser.newContext()).newPage();
  await page.goto(Text.match(/http\S+/)?.[0] ?? '');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('New password', { exact: true }).fill(`password-of-${RUN}`);
  await page.getByLabel('Repeat the password').fill(`password-of-${RUN}`);
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page).toHaveURL(/\/home$/);
  return page;
}

const setup = (page: Page) =>
  page.locator('section').filter({ has: page.getByRole('heading', { name: 'Set up your university' }) });

// The set-up list says how far it is, and one button of it is filled: the next thing to do.
async function next(page: Page, done: number, action: string): Promise<Locator> {
  await expect(setup(page).getByText(`${done} of 8 steps done`)).toBeVisible();
  const filled = setup(page).locator('[data-slot=button][data-variant=default]');
  await expect(filled).toHaveText([action]);
  return filled;
}

// That button opens the step's window.
async function step(page: Page, done: number, action: string): Promise<Locator> {
  await (await next(page, done, action)).click();
  const window = page.getByRole('dialog', { name: action });
  await expect(window).toBeVisible();
  return window;
}

const row = (window: Locator, name: string) => window.getByRole('group', { name, exact: true });

async function save(window: Locator, action: string, message: string) {
  await window.getByRole('button', { name: action }).click();
  await said(window, message);
}

// The students of a section. The roll numbers after the first one are written by themselves.
async function addStudents(window: Locator, first: string, names: string[]) {
  await row(window, 'Student 1').getByLabel('Roll number').fill(first);
  for (const [i, name] of names.entries()) {
    await row(window, `Student ${i + 1}`)
      .getByLabel('Name')
      .fill(name);
  }
  await window.getByRole('button', { name: 'Add students' }).click();
  await expect(window).toBeHidden();
  for (const name of names) await expect(window.page().getByRole('row').filter({ hasText: name })).toBeVisible();
}

let owner: Page;
let asha: Page;

test('an owner sets a university up by hand, one next thing at a time, up to its open classes', async ({
  page,
  browser,
}) => {
  await page.goto('/login');
  await typePassword(page, 'platform@seed.example.test');
  await page.waitForURL(/\/platform$/);
  await page.goto('/platform/workspaces?new=workspace');
  const make = page.getByRole('dialog', { name: 'New workspace' });
  await make.getByLabel('Name', { exact: true }).fill(NAME);
  await make.getByRole('radio', { name: 'University' }).check();
  await make.getByLabel('Owner’s e-mail').fill(emailOf('Meera Nair'));
  await make.getByRole('button', { name: 'Create workspace' }).click();
  await said(make, `${NAME} is ready. ${emailOf('Meera Nair')} was invited as its owner.`);
  await page.getByRole('row').filter({ hasText: NAME }).getByRole('link').first().click();
  // It wants its marks and its outcomes kept here too, which the superadmin turns on.
  const has = page.getByRole('dialog', { name: NAME });
  await has.getByRole('link', { name: 'Change', exact: true }).click();
  await has.getByRole('checkbox', { name: /^Internal marks/ }).check();
  await has.getByRole('checkbox', { name: /^Outcomes/ }).check();
  await has.getByRole('button', { name: 'Save' }).click();
  await expect(has.getByRole('listitem').filter({ hasText: 'Internal marks' })).toBeVisible();

  // Home and the list itself say the same after every step. Home is looked at in a tab of its own, so that the owner
  // goes from step to step by the list alone.
  owner = await accept(browser, 'Meera Nair');
  const home = await owner.context().newPage();
  const onHome = async (done: number) => {
    await home.goto('/home');
    await next(home, done, 'Continue setup');
  };
  await (await next(owner, 0, 'Start')).click();
  await next(owner, 0, 'Add departments');
  await expect(owner.getByRole('heading', { name: 'Academic structure', level: 1 })).toBeVisible();
  await expect(owner.getByRole('tab')).toHaveCount(0);

  const departments = await step(owner, 0, 'Add departments');
  await row(departments, 'Department 1').getByLabel('Name').fill('Computer Science and Engineering');
  await row(departments, 'Department 2').getByLabel('Name').fill('Electronics and Communication Engineering');
  await save(departments, 'Add departments', '2 departments added.');
  await onHome(1);

  // The short codes are made from the names, here as for the departments.
  const programmes = await step(owner, 1, 'Add programmes');
  await row(programmes, 'Programme 1').getByLabel('Name').fill('B.Tech. Computer Science and Engineering');
  await choose(row(programmes, 'Programme 1'), 'Department', 'CSE');
  await row(programmes, 'Programme 2').getByLabel('Name').fill('B.Tech. Electronics and Communication Engineering');
  await choose(row(programmes, 'Programme 2'), 'Department', 'ECE');
  await save(programmes, 'Add programmes', '2 programmes added.');
  await onHome(2);

  const batches = await step(owner, 2, 'Add batches');
  await batches.getByLabel(`Sections of BTCSE ${BEGAN}`).fill('2');
  await batches.getByLabel(`Sections of BTECE ${BEGAN}`).fill('1');
  await save(batches, 'Add batches', '2 batches added.');
  await onHome(3);

  const terms = await step(owner, 3, 'Add terms');
  await row(terms, 'Term 1').getByLabel('Name').fill(TERM);
  await row(terms, 'Term 1').getByLabel('First day').fill(`${BEGAN}-06-01`);
  await row(terms, 'Term 1').getByLabel('Last day').fill(day(30));
  await save(terms, 'Add terms', '1 term added.');
  await onHome(4);

  // The first semester is the same for both programmes.
  const courses = await step(owner, 4, 'Add courses');
  await choose(courses, 'Programme', 'BTCSE · B.Tech. Computer Science and Engineering');
  for (const [i, course] of [
    { code: 'CSE1101', title: 'Programming in C', theory: '3', practical: '1' },
    { code: 'MAT1101', title: 'Calculus', theory: '3', practical: '0' },
  ].entries()) {
    const boxes = row(courses, `Course ${i + 1}`);
    await expect(boxes.getByLabel('Semester')).toHaveValue('1');
    await boxes.getByLabel('Code').fill(course.code);
    await boxes.getByLabel('Title').fill(course.title);
    await boxes.getByLabel('Theory credits').fill(course.theory);
    await boxes.getByLabel('Practical credits').fill(course.practical);
  }
  await courses.getByText('More options').click();
  await courses.getByRole('checkbox', { name: 'BTECE' }).check();
  await save(courses, 'Add courses', '2 courses added.');
  await onHome(5);

  // A section at a time. The window comes back with the batch chosen, and the first section nobody is in.
  const people = await step(owner, 5, 'Add people');
  const more = owner.getByRole('button', { name: 'Add people' });
  await choose(people, 'Batch', CSE);
  await expect(people.getByRole('radio', { name: 'A · nobody yet' })).toBeChecked();
  await addStudents(people, '26CSE001', ['Ravi Kumar', 'Sunita Das']);
  await more.click();
  await expect(people.getByRole('radio', { name: 'B · nobody yet' })).toBeChecked();
  await addStudents(people, '26CSE003', ['Imran Khan', 'Leela Menon']);
  await more.click();
  await choose(people, 'Batch', ECE);
  await addStudents(people, '26ECE001', ['Farah Ali']);

  await more.click();
  await people.getByRole('radio', { name: 'Teachers and staff' }).check();
  await choose(people, 'Department', 'CSE · Computer Science and Engineering');
  for (const [i, { teacher }] of TEACH.entries()) {
    await row(people, `Person ${i + 1}`)
      .getByLabel('Name')
      .fill(teacher);
    await row(people, `Person ${i + 1}`)
      .getByLabel('E-mail')
      .fill(emailOf(teacher));
  }
  await people.getByRole('button', { name: 'Add people' }).click();
  await expect(people).toBeHidden();
  await expect(owner.getByRole('row').filter({ hasText: 'Asha Rao' })).toBeVisible();
  await onHome(6);

  // People leads back to the list. The marking policy starts with what most rule books say, and is gone through a section
  // at a time. One that does not add up is refused at its box, and then put right.
  await (await next(owner, 6, 'Continue setup')).click();
  await (await next(owner, 6, 'Set it up')).click();
  const policy = owner.getByRole('dialog', { name: 'New marking policy' });
  const on = policy.getByRole('button', { name: 'Next' });
  await expect(policy.getByLabel('Name', { exact: true })).toHaveValue(RULES);
  await on.click();
  const sum = policy.getByRole('status').first();
  await expect(sum).toHaveText('It adds up');
  await row(policy, 'Part 1').getByLabel('Marks', { exact: true }).fill('30');
  await expect(sum).toHaveText('10 still to share out');
  await on.click();
  await expect(policy.getByRole('group', { name: 'Examiner at the end' })).toBeVisible();
  await on.click();
  await on.click();
  await policy.getByRole('button', { name: 'Save marking policy' }).click();
  await expect(sum).toHaveText('10 still to share out');
  await policy.locator('[name=theoryExam]').fill('70');
  await expect(sum).toHaveText('It adds up');
  for (let left = 3; left > 0; left -= 1) await on.click();
  await save(policy, 'Save marking policy', 'Saved. Classes made from now on are marked by it.');
  // What was saved is open to be read, and the page leads back to the list.
  const saved = owner.getByRole('dialog', { name: RULES });
  await expect(saved.getByRole('heading', { name: /^Theory/ })).toContainText('30 + 70');
  await owner.keyboard.press('Escape');
  await expect(saved).toBeHidden();
  await onHome(7);

  // The worker makes the classes, and the page says so by itself.
  await (await next(owner, 7, 'Continue setup')).click();
  const classes = await step(owner, 7, 'Make the classes');
  await save(classes, 'Make 6 classes', 'Making 6 classes. You can leave this page: it goes on by itself.');
  await expect(owner.getByText('Every batch has its classes')).toBeVisible({ timeout: 40_000 });

  // Teachers, a batch at a time: those of its department are offered at once, and one choice does for every section.
  await owner.getByRole('link', { name: 'Add the teachers' }).click();
  const teachers = owner.getByRole('dialog', { name: `Teachers of ${TERM}` });
  for (const { course, teacher } of TEACH) {
    await teachers.getByRole('combobox', { name: `${course}, Section A` }).click();
    await owner.getByRole('option', { name: teacher }).click();
    await teachers.getByRole('button', { name: `${teacher} for all of them` }).click();
  }
  // A teacher of another department is found by typing. What was chosen for the batch before is saved with this one's.
  await choose(teachers, 'Batch', `${ECE} · 2 without a teacher`);
  for (const { course, teacher } of TEACH) {
    await teachers.getByRole('combobox', { name: `${course}, The whole batch` }).fill(teacher);
    await owner.getByRole('option', { name: teacher }).click();
  }
  await save(teachers, 'Save the teachers', '6 classes have their teacher.');

  await owner.getByRole('button', { name: 'Open 6' }).click();
  await owner.getByRole('alertdialog').getByRole('button', { name: 'Open 6' }).click();
  await said(owner.getByRole('alertdialog'), '6 classes opened.');
  await expect(owner.getByRole('listitem').filter({ hasText: 'Open to students' })).toContainText('6 of 6');
  // The button that asked is gone with its question, so the cursor goes on from the title.
  await expect(owner.getByRole('heading', { level: 1, name: 'Classes' })).toBeFocused();

  // Everything is done, so the list is gone.
  await owner.goto('/structure');
  await expect(owner.getByRole('tab', { name: 'Departments' })).toBeVisible();
  await expect(setup(owner)).toHaveCount(0);
  await home.goto('/home');
  await expect(home.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(setup(home)).toHaveCount(0);
});

test('a slip opens a student’s own classes, one added later is in them too, and a teacher finds theirs', async ({
  browser,
}) => {
  // The slips of one section.
  await owner.goto('/people');
  await owner.locator('select[name=batch]').selectOption({ label: CSE });
  await owner.locator('select[name=section]').selectOption({ label: 'Section A' });
  await expect(owner.getByText(`2 students of ${CSE} A cannot sign in yet: they have no PIN.`)).toBeVisible();
  await owner.getByRole('button', { name: 'Print 2 slips' }).click();
  await owner.getByRole('alertdialog').getByRole('button', { name: 'Print 2 slips' }).click();
  await expect(owner.getByRole('heading', { name: 'Sign-in slips', level: 1 })).toBeVisible();
  const slips = owner.getByRole('listitem').filter({ hasText: 'PIN' });
  await expect(slips).toHaveCount(2);
  await expect(slips.filter({ hasText: 'Sunita Das' })).toContainText('26CSE002');

  // What a slip says is all it takes to sign in, and only the courses of that section are there.
  const slip = slips.filter({ hasText: 'Ravi Kumar' });
  const [address, id, pin] = await slip.getByRole('definition').allTextContents();
  const ravi = await (await browser.newContext()).newPage();
  await ravi.goto(`http://${address}`);
  await ravi.getByRole('link', { name: 'I have an ID and a PIN' }).click();
  await ravi.getByLabel('ID', { exact: true }).fill(id);
  await ravi.getByLabel('PIN', { exact: true }).fill(pin);
  await ravi.getByRole('button', { name: 'Sign in' }).click();
  await expect(ravi).toHaveURL(`http://${address}/home`);
  await ravi.getByRole('link', { name: 'My courses' }).first().click();
  await expect(ravi.getByRole('link', { name: new RegExp(`${CSE} A$`) })).toHaveCount(2);
  await expect(ravi.getByRole('link', { name: /Programming in C|Calculus/ })).toHaveCount(2);

  // A student added later is in the section's classes, and in no other's, with nothing else pressed.
  await owner.getByRole('link', { name: 'People', exact: true }).first().click();
  await owner.getByRole('button', { name: 'Add people' }).click();
  const people = owner.getByRole('dialog', { name: 'Add people' });
  await choose(people, 'Batch', CSE);
  await choose(people, 'Section', 'A · 2 students');
  // Someone begun in the other list is still there on the way back, and the window says what becomes of them.
  await people.getByRole('radio', { name: 'Teachers and staff' }).check();
  await row(people, 'Person 1').getByLabel('Name').fill('Vikram Sen');
  await people.getByRole('radio', { name: 'Students', exact: true }).check();
  await expect(people.getByRole('radio', { name: 'A · 2 students' })).toBeChecked();
  await expect(people.getByText(/^Adding these students closes this window, and the teachers/)).toBeVisible();
  await addStudents(people, '26CSE005', ['Tara Bose']);
  const rows = (section: string) => owner.getByRole('row').filter({ hasText: section });
  await expect(async () => {
    await owner.goto('/classes');
    await expect(rows('Section A').getByText('3', { exact: true })).toHaveCount(2);
  }).toPass({ timeout: 30_000 });
  await expect(rows('Section B').getByText('2', { exact: true })).toHaveCount(2);

  asha = await accept(browser, 'Asha Rao');
  await asha.getByRole('link', { name: 'My courses' }).first().click();
  await expect(asha.getByRole('link', { name: /Programming in C/ })).toHaveCount(3);
  await expect(asha.getByRole('link', { name: /Calculus/ })).toHaveCount(0);
});

test('a batch whose semester has no courses is named where the classes are', async () => {
  await owner.goto('/structure/programmes?new=programmes');
  const programmes = owner.getByRole('dialog', { name: 'Add programmes' });
  await row(programmes, 'Programme 1').getByLabel('Name').fill('Master of Computer Applications');
  await choose(row(programmes, 'Programme 1'), 'Department', 'CSE');
  await row(programmes, 'Programme 1').getByLabel('Semesters').fill('4');
  await choose(row(programmes, 'Programme 1'), 'Outcomes', 'None yet');
  await save(programmes, 'Add programmes', '1 programme added.');
  await owner.getByRole('link', { name: 'Add batches' }).click();
  const batches = owner.getByRole('dialog', { name: 'Add batches' });
  await batches.getByLabel(`Sections of MCA ${BEGAN}`).fill('2');
  await save(batches, 'Add batches', '1 batch added.');

  await owner.goto('/classes');
  await expect(owner.getByRole('listitem').filter({ hasText: 'Classes made' })).toContainText(`${MCA} has no courses`);
});

test('a later term opens the window for the courses it lacks, and one that students choose gets one class', async () => {
  // Not before the year has turned, so that nobody is in their first semester.
  const first = [day(31), `${BEGAN + 1}-01-05`].toSorted()[1];
  await owner.goto('/structure/terms?new=terms');
  const terms = owner.getByRole('dialog', { name: 'Add terms' });
  const term = row(terms, 'Term 1');
  await term.getByLabel('First day').fill(first);
  await term.getByLabel('Last day').fill(day(120, Date.parse(first)));
  const name = await term.getByLabel('Name').inputValue();
  await save(terms, 'Add terms', '1 term added.');

  // The set-up list is gone, and the windows on its page with it.
  await owner.goto('/classes');
  await owner.locator('select[name=term]').selectOption({ label: name });
  await owner.getByRole('link', { name: 'Add courses' }).click();
  const courses = owner.getByRole('dialog', { name: 'Add courses' });
  await choose(courses, 'Programme', 'MCA · Master of Computer Applications');
  const course = row(courses, 'Course 1');
  await course.getByLabel('Code').fill('MCA2101');
  await course.getByLabel('Title').fill('Cloud Computing');
  await course.getByLabel('Theory credits').fill('3');
  await courses.getByText('More options').click();
  await courses.getByLabel('Students choose from these').fill('Electives I');
  await save(courses, 'Add courses', '1 course added.');

  // Closed while a batch is still being looked up, the window opens again.
  await owner.goto('/classes');
  const make = owner.getByRole('dialog', { name: 'New class' });
  await owner.getByRole('link', { name: 'New class' }).click();
  await owner.route(
    /[?&]for=/,
    async (route) => {
      await new Promise((go) => setTimeout(go, 1_000));
      await route.continue().catch(() => null);
    },
    { times: 1 },
  );
  await choose(make, 'Batch', ECE);
  await expect(make.getByText('Looking…')).toBeVisible();
  await owner.keyboard.press('Escape');
  await expect(make).toBeHidden();
  await owner.getByRole('link', { name: 'New class' }).click();

  // The programme's only course is chosen already, and whoever takes it may be in either section.
  await choose(make, 'Batch', MCA);
  const whole = make.getByRole('checkbox', { name: 'One class for the whole batch' });
  await expect(whole).toBeChecked();
  await expect(make.getByRole('radio', { name: 'Those who choose it; I will add them' })).toBeChecked();
  await whole.uncheck();
  await make.getByRole('checkbox', { name: 'Section B' }).uncheck();
  await whole.check();
  await make.getByRole('checkbox', { name: 'Asha Rao' }).check();

  // Back asks first, and what was filled in is still there, though the page it went to has no batch and no form.
  await owner.goBack();
  await owner
    .getByRole('alertdialog', { name: 'Discard your changes?' })
    .getByRole('button', { name: 'Keep editing' })
    .click();
  await expect(make.getByRole('checkbox', { name: 'Asha Rao' })).toBeChecked();
  await whole.uncheck();
  await expect(make.getByRole('checkbox', { name: 'Section A' })).toBeChecked();
  await expect(make.getByRole('checkbox', { name: 'Section B' })).not.toBeChecked();
  await whole.check();
  await make.getByRole('button', { name: 'Make the class' }).click();
  await said(make, '1 class made.');
  await expect(owner.getByRole('row').filter({ hasText: 'Cloud Computing' })).toHaveCount(1);
});

test('a policy is changed over its own panel and given to a term’s classes, and an older batch gets one of its own', async () => {
  await owner.goto('/settings/marking-policy');
  await owner.getByRole('link', { name: new RegExp(`^${RULES}`) }).click();
  const panel = owner.getByRole('dialog', { name: RULES });
  await panel.getByRole('link', { name: 'Edit', exact: true }).click();
  const editor = panel.filter({ has: owner.getByRole('list', { name: 'Sections' }) });
  const sections = editor.getByRole('list', { name: 'Sections' });
  await choose(editor, 'For batches that began in', `${BEGAN} or later`);
  // Every section is a press away, and the list says what stands in each.
  await sections.getByRole('button', { name: /^Theory/ }).click();
  await editor.locator('[name=theoryExam]').fill('65');
  await expect(sections.getByRole('button', { name: /^Theory/ })).toContainText('30 + 65 = 95');
  await editor.locator('[name=theoryExam]').fill('70');
  await editor.locator('[name=theoryLeastExam]').fill('40');

  // Back asks first, and what was typed is still there.
  await owner.goBack();
  await owner
    .getByRole('alertdialog', { name: 'Discard your changes?' })
    .getByRole('button', { name: 'Keep editing' })
    .click();
  await expect(editor.locator('[name=theoryLeastExam]')).toHaveValue('40');
  await save(editor, 'Save marking policy', 'Saved. Classes made from now on are marked by it.');
  await expect(sections).toBeHidden();
  await expect(panel.getByText(`Batches from ${BEGAN} · every programme`)).toBeVisible();

  // Opened by its address, the window lies over the panel, and closed it leaves the panel to be read.
  const url = new URL(owner.url());
  url.searchParams.set('new', 'edit');
  await owner.goto(url.href);
  await expect(sections).toBeVisible();
  await owner.keyboard.press('Escape');
  await expect(sections).toBeHidden();
  await expect(panel.getByRole('link', { name: 'Edit', exact: true })).toBeFocused();
  await expect(panel.getByRole('heading', { name: 'Its classes' })).toBeVisible();

  // The term's classes keep the rules they were made with until they are given the new ones.
  const term = panel.getByRole('listitem').filter({ hasText: TERM });
  await expect(term).toContainText('0 of 7 classes marked by it');
  await term.getByRole('button', { name: 'Give it to 7' }).click();
  await owner.getByRole('alertdialog').getByRole('button', { name: 'Give it to 7' }).click();
  await expect(term).toContainText('7 classes, all marked by it', { timeout: 40_000 });

  // A batch that began the year before has no policy now, which Classes says, with the button that adds it one.
  const older = `BTCSE ${BEGAN - 1}–${String((BEGAN + 3) % 100).padStart(2, '0')}`;
  await owner.goto('/structure/programmes?new=batches');
  const batches = owner.getByRole('dialog', { name: 'Add batches' });
  await batches.getByLabel(`Sections of BTCSE ${BEGAN - 1}`).fill('1');
  await save(batches, 'Add batches', '1 batch added.');
  await owner.getByRole('link', { name: 'B.Tech. Computer Science and Engineering' }).click();
  await owner.waitForURL(/\/programmes\/\w+$/);
  await owner.goto(`${owner.url()}?tab=courses&semester=3&new=courses`);
  const courses = owner.getByRole('dialog', { name: 'Add courses' });
  await row(courses, 'Course 1').getByLabel('Code').fill('CSE2101');
  await row(courses, 'Course 1').getByLabel('Title').fill('Data Structures');
  await row(courses, 'Course 1').getByLabel('Theory credits').fill('3');
  await save(courses, 'Add courses', '1 course added.');

  await owner.goto('/classes');
  const made = owner.getByRole('listitem').filter({ hasText: 'Classes made' });
  await expect(made).toContainText(`${older} has no marking policy`);
  await made.getByRole('link', { name: 'Add a policy' }).click();
  const policy = owner.getByRole('dialog', { name: 'New marking policy' });
  await expect(policy.getByLabel('Name', { exact: true })).toHaveValue(`Regulations ${BEGAN - 1}`);
  await expect(policy.getByLabel('For batches that began in')).toContainText(`${BEGAN - 1} or later`);
  for (let left = 4; left > 0; left -= 1) await policy.getByRole('button', { name: 'Next' }).click();
  await save(policy, 'Save marking policy', 'Saved. Classes made from now on are marked by it.');
  await expect(owner.getByRole('dialog', { name: `Regulations ${BEGAN - 1}` })).toBeVisible();
  await owner.goto('/classes');
  await expect(made).toContainText('1 to make');
});

test('a programme starts from NBA’s outcomes and adds its own, and a teacher says which of them a course supports', async () => {
  const programme = async (name: string) => {
    await owner.goto('/structure/programmes');
    await owner.getByRole('link', { name }).click();
    await owner.waitForURL(/\/programmes\/\w+$/);
    await owner.getByRole('tab', { name: 'Outcomes' }).click();
  };
  const outcomes = owner.getByRole('row').filter({ hasText: /PS?O\d/ });
  // One that was added without a list takes it now.
  await programme('Master of Computer Applications');
  await owner.getByRole('button', { name: 'Start from the 11 NBA engineering outcomes' }).click();
  await said(owner.locator('main'), '11 outcomes added.');
  await expect(outcomes).toHaveCount(11);

  // Engineering programmes have it from the start. One of its own gets its code by its place.
  await programme('B.Tech. Computer Science and Engineering');
  await expect(outcomes).toHaveCount(11);
  await owner.getByRole('link', { name: 'Add outcome' }).click();
  const add = owner.getByRole('dialog', { name: 'Add outcome' });
  await choose(add, 'Kind', 'Programme-specific outcome (PSO1)');
  await add.getByLabel('Name', { exact: true }).fill('Cloud system');
  await add.getByLabel('Statement').fill('Design and run systems in the cloud.');
  await save(add, 'Add outcome', 'Outcome added.');
  await owner.getByRole('link', { name: /Cloud system/ }).click();
  await owner.getByRole('dialog', { name: 'Cloud system' }).getByRole('button', { name: 'Edit' }).click();
  const edit = owner.getByRole('dialog', { name: 'Edit PSO1' });
  await edit.getByLabel('Name', { exact: true }).fill('Cloud systems');
  await save(edit, 'Save changes', 'Saved.');
  const own = owner.getByRole('dialog', { name: 'Cloud systems' });
  await expect(own.getByText('None yet. A course says it on the Outcomes tab of its class.')).toBeVisible();

  // The course's teacher writes an outcome of the course, and links it to two of the programme's.
  await asha
    .getByRole('link', { name: /Programming in C/ })
    .first()
    .click();
  await asha.getByRole('tab', { name: 'Outcomes', exact: true }).click();
  await asha.getByRole('link', { name: 'Add outcome' }).click();
  const co = asha.getByRole('dialog', { name: 'Add CO1' });
  await co.getByLabel('Outcome').fill('Write programs with functions and arrays.');
  await co.getByRole('checkbox', { name: 'apply' }).check();
  await save(co, 'Add outcome', 'Outcome added.');
  await asha.getByRole('button', { name: 'Edit map' }).click();
  const map = asha.getByRole('dialog', { name: 'Edit map' });
  await map.getByRole('textbox', { name: /^CO1 to PO1 / }).fill('3');
  await map.getByRole('textbox', { name: /^CO1 to PSO1 / }).fill('2');
  await save(map, 'Save map', 'Map saved.');

  // The programme says so. One that is taken away leaves the link, which counts for nothing from then on.
  await owner.reload();
  await expect(own.getByRole('listitem').filter({ hasText: 'CSE1101' })).toContainText('Programming in C');
  await own.getByRole('button', { name: 'Remove PSO1' }).click();
  const sure = owner.getByRole('alertdialog', { name: 'Remove PSO1?' });
  await expect(sure).toContainText('1 course links to it.');
  await sure.getByRole('button', { name: 'Remove PSO1' }).click();
  await said(sure, 'PSO1 removed.');
  await expect(outcomes).toHaveCount(11);
  await expect(owner.getByText('CSE1101 supports PSO1, which this programme does not have.')).toBeVisible();
  await expect(owner.getByRole('row').filter({ hasText: 'Engineering knowledge' })).toContainText('1 of 3');
});
