import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { choose } from './choose';
import { said } from './said';
import { SCHOOL, idOf, signedInPage, signInWithId } from './sign-in';
import { agreeAndStart, handIn, ready, startTest } from './take';

// M20c (EXM-02 to EXM-04, EXM-06; J1 to J4): a test taken at the edge, on tests/e2e/fake-edge.ts. faculty1 makes a test of two
// parts in DEMO1602, which opens a minute or two later; student05 gets ready on a phone, and from then on our server
// does not answer them.
const COURSE = 'DEMO1602 · Programming in C · 2026-ODD · A';
const run = String(Date.now()).slice(-6);
const TEST = `Unit test ${run}`;
test.describe.configure({ mode: 'serial' });
const PHONE = { width: 390, height: 844 };
const ist = (at: number) => new Date(at + 330 * 60_000).toISOString().slice(0, 16);

// Our server answers nothing more. What Cloudflare keeps of it still comes: the page of a test, and the files it loads.
// Gives back all that was asked in vain.
async function serverGone(context: BrowserContext): Promise<string[]> {
  const asked: string[] = [];
  await context.route(
    (url) => url.port === '3100',
    (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/take' || pathname.startsWith('/_next/static/')) return route.continue();
      asked.push(`${route.request().method()} ${pathname}`);
      return route.abort();
    },
  );
  return asked;
}

// A written test of an hour's window in the course, with its builder open. Gives back its address.
async function newTest(page: Page, title: string, opensAt: number): Promise<string> {
  await page.goto('/courses');
  await page.getByLabel('Search courses', { exact: true }).fill(COURSE);
  await page.getByLabel('Search courses', { exact: true }).press('Enter');
  await page.getByRole('link', { name: COURSE }).click();
  await page.getByRole('tab', { name: 'Assessments' }).click();
  await page.getByRole('link', { name: 'New assessment' }).click();
  const create = page.getByRole('dialog', { name: 'New assessment' });
  await create.getByLabel('Type').selectOption('written_test');
  await create.getByLabel('Title').fill(title);
  await create.getByLabel('Opens').fill(ist(opensAt));
  await create.getByLabel('Closes').fill(ist(opensAt + 60 * 60_000));
  await create.getByRole('button', { name: 'Create and add questions' }).click();
  await expect(page).toHaveURL(/\/assessments\/[a-f\d]{24}\/edit$/);
  return new URL(page.url()).pathname.replace(/\/edit$/, '');
}

async function publish(page: Page) {
  await page.getByRole('button', { name: 'Publish' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByRole('link', { name: /Hand-ins/ })).toBeVisible();
}

async function addSection(page: Page, name: string, { locked = false, minutes = '' } = {}) {
  await page.getByRole('link', { name: 'Add section' }).click();
  const dialog = page.getByRole('dialog', { name: 'New section' });
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByLabel('Its own time').fill(minutes);
  if (locked) await dialog.getByRole('checkbox', { name: /No going back/ }).check();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByRole('button', { name: 'Add section' }).click();
  await expect(dialog).toBeHidden();
}

async function addQuestion(
  page: Page,
  type: string,
  words: string,
  section: string | null,
  answer: 'option' | 'number' | null,
) {
  await page.getByRole('link', { name: type, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: new RegExp(`· ${type}$`) });
  await dialog.locator('.ProseMirror').first().click();
  await page.keyboard.type(words);
  if (answer === 'option') {
    await dialog.getByPlaceholder('Option 1').fill('No');
    await dialog.getByPlaceholder('Option 2').fill('Yes');
    await dialog.getByRole('radio', { name: 'Option 2 is correct' }).check();
  } else if (answer === 'number') await dialog.getByLabel('Right answer').fill('4');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel('Marks', { exact: true }).fill('2');
  await dialog.getByRole('checkbox', { name: /CO1/ }).check();
  if (section) await dialog.getByRole('radio', { name: section }).check();
  await dialog.getByRole('button', { name: 'Save question' }).click();
  await expect(dialog).toBeHidden();
}

// A time limit of one minute, and what becomes of answers that come after it.
async function oneMinute(page: Page, path: string, late: 'Ask me' | 'Count them' = 'Ask me') {
  await page.goto(`${path}/edit?new=settings`);
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Next' }).click();
  await settings.getByLabel('Time limit').fill('1');
  await choose(settings, 'Answers that arrive after the end', late);
  await settings.getByRole('button', { name: 'Save changes' }).click();
  await expect(settings).toBeHidden();
}

const saved = (page: Page) =>
  expect(page.getByText('Saved', { exact: true }).first()).toBeAttached({ timeout: 15_000 });

test('a test is started, taken and handed in while our server does not answer, over a lost connection and on two devices', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const faculty = await signedInPage(browser, 'faculty1@seed.example.test');
  const opensAt = Math.ceil((Date.now() + 75_000) / 60_000) * 60_000;
  const path = await newTest(faculty, TEST, opensAt);
  await addSection(faculty, 'Reading', { locked: true });
  await addSection(faculty, 'Numbers');
  await addQuestion(faculty, 'One answer', 'Is C compiled?', 'Reading', 'option');
  await addQuestion(faculty, 'One answer', 'Has C pointers?', 'Reading', 'option');
  await addQuestion(faculty, 'Number', 'How many bytes is an int?', 'Numbers', 'number');
  await addQuestion(faculty, 'Written answer', 'What is a loop for?', 'Numbers', null);
  await publish(faculty);

  // J1, 1 and 2: the phone has the paper before the test opens, and Start by its own clock.
  const phone = await signedInPage(browser, 'student05@seed.example.test');
  await phone.setViewportSize(PHONE);
  // Once before the opening the page speaks to its sitting, so that Start waits for nobody (EXM-07).
  const early = phone.waitForEvent('websocket', { timeout: 150_000 }).then(() => Date.now());
  await phone.goto(path);
  await ready(phone);
  await expect(phone.getByRole('button', { name: 'Start' })).toBeDisabled();
  await expect(phone.getByText('2 of 2 ready')).toBeVisible({ timeout: 15_000 });
  const asked = await serverGone(phone.context());
  expect(await early).toBeLessThan(opensAt);
  const taking = await startTest(phone, 'written test');
  await taking.setViewportSize(PHONE);

  // J1, 3 and 4.
  await expect(taking.getByText('Is C compiled?')).toBeVisible();
  await taking.getByText('Yes', { exact: true }).click();
  await saved(taking);
  await taking.getByRole('button', { name: 'Save and next' }).click();
  await taking.context().setOffline(true);
  await expect(taking.getByText(/^No connection\. Your answers are kept on this /).first()).toBeAttached();
  await taking.getByText('Yes', { exact: true }).click();
  await taking.waitForTimeout(3_000);
  await expect(taking.getByText('Saved', { exact: true })).toHaveCount(0);
  await taking.context().setOffline(false);
  await saved(taking);

  // The first part has no going back.
  await taking.getByRole('button', { name: 'Next section' }).click();
  await taking.getByRole('alertdialog').getByRole('button', { name: 'Leave the section' }).click();
  await taking.getByRole('textbox', { name: /bytes is an int/ }).fill('4');
  await saved(taking);

  // J1, 5: another device is where this one was, with its answers and its time.
  const laptop = await signedInPage(browser, 'student05@seed.example.test');
  await laptop.goto(path);
  const popup = laptop.waitForEvent('popup');
  await laptop.getByRole('link', { name: 'Continue', exact: true }).click();
  const second = await popup;
  await expect(second.getByRole('textbox', { name: /bytes is an int/ })).toHaveValue('4');
  await expect(second.getByRole('button', { name: /^Reading/ })).toBeDisabled();
  await second.getByRole('button', { name: 'Save and next' }).click();
  await second.locator('.ProseMirror').click();
  await second.keyboard.type('To do a thing again.');
  await saved(second);

  // The phone's page opened anew holds what the laptop wrote, and hands in for both.
  await taking.reload();
  await expect(taking.getByRole('textbox', { name: /bytes is an int|a loop for/ }).first()).toBeVisible();
  await handIn(taking);
  await expect(taking.getByRole('heading', { name: /^Handed in at \d+:\d\d [AP]M\.$/ })).toBeVisible();
  await expect(second.getByRole('heading', { name: /^Handed in at / })).toBeVisible();
  expect(asked).toEqual([]);

  // EXM-05: the worker brings it in and marks what needs no person; the test's page says it is in.
  await laptop.goto(path);
  await expect(
    laptop.getByText(/^(Handed in at |Your answers are handed in\.)/).filter({ visible: true }),
  ).toBeVisible();
  await expect(async () => {
    await faculty.goto(`${path}/grade`);
    await faculty
      .getByRole('row', { name: /Student 05/ })
      .getByRole('link', { name: 'Grade' })
      .click({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await expect(faculty.getByRole('heading', { name: /Student 05/ })).toBeVisible();
  await expect(faculty.getByText('To do a thing again.')).toBeVisible();
});

test('on a shared computer the browser is signed out after the hand-in', async ({ browser }) => {
  test.setTimeout(120_000);
  const lab = await (await browser.newContext({ baseURL: SCHOOL })).newPage();
  await signInWithId(lab, idOf('student06@seed.example.test') ?? '', { shared: true });
  await lab.goto('/courses');
  await lab.getByRole('link', { name: COURSE }).first().click();
  await lab.getByRole('tab', { name: 'Assessments' }).click();
  await lab.getByRole('link', { name: TEST }).click();
  const taking = await startTest(lab, 'written test');
  await taking.getByText('Yes', { exact: true }).click();
  await handIn(taking);
  await expect(taking).toHaveURL(/\/login/, { timeout: 15_000 });
  await expect(taking.getByText(/^Your answers are in, at \d+:\d\d [AP]M\./)).toBeVisible();
  await lab.goto('/home');
  await expect(lab).toHaveURL(/\/login/);
  // Nothing is left for the next student: neither a ticket, of this test or of another, nor an answer.
  await expect.poll(() => lab.evaluate(() => caches.has('lms-take'))).toBe(false);
  expect(await owed(lab)).toBe(0);
});

test('a silent line is noticed and the answer sent again; at the end of its time a test hands itself in', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const faculty = await signedInPage(browser, 'faculty1@seed.example.test');
  const path = await newTest(faculty, `Quick test ${run}`, Date.now() - 5 * 60_000);
  await addQuestion(faculty, 'One answer', 'Is C compiled?', null, 'option');
  await oneMinute(faculty, path);
  await publish(faculty);

  const student = await signedInPage(browser, 'student07@seed.example.test');
  // A line that goes quiet without the browser hearing of it, as in a tunnel: nothing said arrives, either way.
  let quiet = false;
  await student.context().routeWebSocket(/\/sit\/ws/, (device) => {
    const service = device.connectToServer();
    device.onMessage((message) => (quiet ? undefined : service.send(message)));
    service.onMessage((message) => (quiet ? undefined : device.send(message)));
  });
  await student.goto(path);
  await ready(student);
  const taking = await startTest(student, 'written test');
  await taking.getByText('No', { exact: true }).click();
  await saved(taking);
  quiet = true;
  await taking.getByText('Yes', { exact: true }).click();
  await expect(taking.getByText(/^No connection\. Your answers are kept/).first()).toBeAttached({ timeout: 25_000 });
  quiet = false;
  await expect(taking.getByText('Saved', { exact: true }).first()).toBeAttached({ timeout: 20_000 });
  await taking.context().setOffline(true);
  await expect(taking.getByRole('heading', { name: 'Time is over.' })).toBeVisible({ timeout: 75_000 });
  await expect(
    taking.getByText('All your answers have reached us, and your test is handed in by itself.'),
  ).toBeVisible();
  await taking.context().setOffline(false);
  await expect(taking.getByRole('heading', { name: /^Handed in at / })).toBeVisible({ timeout: 45_000 });
});

// M27 (EXM-10, AC-M27-04): the paper comes squeezed; a browser from before 2020 says it cannot open that.
test('an old browser and one of today show the same questions', async ({ browser }) => {
  test.setTimeout(120_000);
  const faculty = await signedInPage(browser, 'faculty1@seed.example.test');
  const path = await newTest(faculty, `Same paper ${run}`, Date.now() - 5 * 60_000);
  await addQuestion(faculty, 'One answer', 'π × r² = ? वृत्त का क्षेत्रफल', null, 'option');
  await addQuestion(faculty, 'Number', '√16 = ?', null, 'number');
  await publish(faculty);

  const shown: string[][] = [];
  for (const [email, kind] of [
    ['student10@seed.example.test', 'small'],
    ['student11@seed.example.test', 'pack'],
  ] as const) {
    const student = await signedInPage(browser, email);
    if (kind === 'pack')
      await student.context().addInitScript(() => Reflect.deleteProperty(window, 'DecompressionStream'));
    const fetched: string[] = [];
    student.on('request', (request) => {
      const [, name] = /\/packs\/.*\.(\w+)$/.exec(new URL(request.url()).pathname) ?? [];
      if (name) fetched.push(name);
    });
    await student.goto(path);
    await ready(student);
    expect(new Set(fetched)).toEqual(new Set([kind]));
    const taking = await startTest(student, 'written test');
    const question = taking.locator('.prose-lms').first();
    const first = await question.innerHTML();
    await taking.getByText('Yes', { exact: true }).click();
    await taking.getByRole('button', { name: 'Save and next' }).click();
    await expect(taking.getByText('√16 = ?')).toBeVisible();
    shown.push([first, await question.innerHTML()]);
  }
  expect(shown[0][0]).toContain('वृत्त का क्षेत्रफल');
  expect(shown[1]).toEqual(shown[0]);
});

// J2 and J4.
test('its teacher sees how many, gives minutes, writes to everyone and ends it; a student taken out cannot start', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const faculty = await signedInPage(browser, 'faculty1@seed.example.test');
  const path = await newTest(faculty, `Class test ${run}`, Date.now() - 5 * 60_000);
  await addQuestion(faculty, 'One answer', 'Is C compiled?', null, 'option');
  await addQuestion(faculty, 'Written answer', 'What is a loop for?', null, null);
  await publish(faculty);

  const [writing, leaving] = [
    await signedInPage(browser, 'student08@seed.example.test'),
    await signedInPage(browser, 'student09@seed.example.test'),
  ];
  for (const student of [writing, leaving]) {
    await student.goto(path);
    await ready(student);
  }
  const taking = await startTest(writing, 'written test');
  await taking.getByText('Yes', { exact: true }).click();
  await saved(taking);

  await faculty.goto(`${path}/monitor`);
  const tile = (label: string) => faculty.locator('dl > div', { hasText: label }).locator('dd');
  await expect(tile('Started')).toHaveText('1', { timeout: 40_000 });
  await expect(tile('Answering')).toHaveText('1');
  await expect(tile('Handed in')).toHaveText('0');

  // AC-M20c-06: the timer of a running test moves within ten seconds, for everyone and for one student. It closes 55
  // minutes after it was made, so they had less than that.
  const minutesLeft = async () => {
    const timer = await taking
      .getByText(/^[\d:]+\s*left$/)
      .first()
      .innerText();
    const [seconds, minutes, hours = 0] = timer.split('left')[0].trim().split(':').map(Number).reverse();
    return 60 * hours + minutes + seconds / 60;
  };
  const give = async (who: string, minutes: string, told: string) => {
    await faculty.getByRole('button', { name: 'Give minutes' }).click();
    const dialog = faculty.getByRole('dialog', { name: 'Give minutes' });
    await choose(dialog, 'Who', who);
    if (who === 'One student') {
      await dialog.getByRole('combobox', { name: 'Student' }).fill('Student 08');
      await dialog
        .getByRole('option', { name: /Student 08/ })
        .getByRole('button')
        .click();
    }
    await dialog.getByLabel('Minutes', { exact: true }).fill(minutes);
    await dialog.getByRole('button', { name: 'Give minutes' }).click();
    await said(dialog, told);
    await expect(dialog).toBeHidden();
  };
  await give('Everyone', '20', 'Everyone has 20 more minutes.');
  await expect.poll(minutesLeft, { timeout: 10_000 }).toBeGreaterThanOrEqual(70);
  await give('One student', '15', 'Student 08 has 15 more minutes.');
  await expect.poll(minutesLeft, { timeout: 10_000 }).toBeGreaterThanOrEqual(85);

  await faculty.getByRole('button', { name: 'Message everyone' }).click();
  const message = faculty.getByRole('dialog', { name: 'Message everyone' });
  await message.getByRole('textbox').fill('Question 1: read C99 for C');
  await message.getByRole('button', { name: /^Send/ }).click();
  await expect(taking.getByRole('alert').getByText('Question 1: read C99 for C')).toBeVisible({ timeout: 10_000 });

  // J4: out of the course after this device was ready; and back in, with what the device then gets.
  const people = await faculty.context().newPage();
  await people.goto(path.replace(/\/assessments\/.*$/, '/people?q=Student+09'));
  await people.getByRole('link', { name: 'Student 09' }).first().click();
  await people.getByRole('button', { name: /^Drop from the / }).click();
  await expect(people.getByRole('button', { name: 'Add again' })).toBeVisible();
  await people.waitForTimeout(3_000);
  const out = await startTest(leaving, 'written test');
  await expect(out.getByText('You are no longer in this test. Ask your teacher.')).toBeVisible();
  await people.getByRole('button', { name: 'Add again' }).click();
  await expect(people.getByRole('button', { name: /^Drop from the / })).toBeVisible();
  await people.waitForTimeout(5_000);
  await ready(leaving);
  // In the tab that is still open.
  await agreeAndStart(leaving, 'written test');
  await expect(out.getByText('Is C compiled?')).toBeVisible();

  // In the middle of a word: what was typed until then is in the sheet.
  await taking.getByRole('button', { name: 'Save and next' }).click();
  await faculty.getByRole('button', { name: 'End for everyone' }).click();
  await taking.locator('.ProseMirror').click();
  await taking.keyboard.type('To do a thing ag');
  await faculty.getByRole('alertdialog').getByRole('button', { name: 'End for everyone' }).click();
  for (const page of [taking, out])
    await expect(page.getByRole('heading', { name: /^Handed in at / })).toBeVisible({ timeout: 10_000 });
  await expect(faculty.getByText(/Ended for everyone at \d+:\d\d [AP]M\./)).toBeVisible({ timeout: 20_000 });
  await expect(tile('Handed in')).toHaveText('2', { timeout: 40_000 });
  await expect(faculty.getByRole('button', { name: 'Give minutes' })).toBeHidden();
  const list = await faculty.context().newPage();
  await expect(async () => {
    await list.goto(`${path}/grade`);
    await list
      .getByRole('row', { name: /Student 08/ })
      .getByRole('link', { name: 'Grade' })
      .click({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await expect(list.getByText('To do a thing ag')).toBeVisible();
  await expect(list.getByRole('region', { name: /^Came after the end/ })).toBeHidden();
});

// --- M27 (EXM-09): a device that had no connection when the time ran out ---

// Words on a page of the app, which keeps the page before it, hidden.
const shown = (page: Page, words: string | RegExp) => page.getByText(words).filter({ visible: true });

// How many attempts this browser still holds answers of.
const owed = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('lms-owed-')).length);

// Starts the test and answers its first question; then the connection goes, and the second one is answered too.
async function loseTheLine(page: Page): Promise<Page> {
  const taking = await startTest(page, 'written test');
  await taking.getByText('Yes', { exact: true }).click();
  await saved(taking);
  await taking.getByRole('button', { name: 'Save and next' }).click();
  await taking.context().setOffline(true);
  await taking.getByText('Yes', { exact: true }).click();
  return taking;
}
const timeIsOver = (taking: Page) =>
  expect(taking.getByRole('heading', { name: 'Time is over.' })).toBeVisible({ timeout: 75_000 });
// Past the grace and the spread of a hand-in: the service has sealed the sheet by then.
const SEALED_MS = 40_000;

// The list of a test's hand-ins, once it says how many wait for a decision.
async function waiting(page: Page, path: string, words: string) {
  await expect(async () => {
    await page.goto(`${path}/grade`);
    await expect(shown(page, words)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 90_000 });
}

// J1 and J2.
test('answers made without a connection at the end reach the teacher, who decides whether they count', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const faculty = await signedInPage(browser, 'faculty1@seed.example.test');
  const title = `Lost line ${run}`;
  const path = await newTest(faculty, title, Date.now() - 5 * 60_000);
  for (const words of ['Is C compiled?', 'Has C pointers?', 'Has C loops?']) {
    await addQuestion(faculty, 'One answer', words, null, 'option');
  }
  await oneMinute(faculty, path);
  await publish(faculty);

  // One keeps the page open, on a phone; one closes it; two sit at shared computers, and one of them closes it too.
  const [phone, left] = [
    await signedInPage(browser, 'student10@seed.example.test'),
    await signedInPage(browser, 'student11@seed.example.test'),
  ];
  await phone.setViewportSize(PHONE);
  const [lab, leftLab] = await Promise.all(
    ['student12@seed.example.test', 'student13@seed.example.test'].map(async (email) => {
      const page = await (await browser.newContext({ baseURL: SCHOOL })).newPage();
      await signInWithId(page, idOf(email) ?? '', { shared: true });
      return page;
    }),
  );
  for (const page of [phone, left, lab, leftLab]) {
    await page.goto(path);
    await ready(page);
  }
  const [taking, closed, atLab, closedLab] = [
    await loseTheLine(phone),
    await loseTheLine(left),
    await loseTheLine(lab),
    await loseTheLine(leftLab),
  ];
  await closed.close();
  await closedLab.close();
  await taking.getByRole('button', { name: 'Save and next' }).click();
  await taking.getByText('No', { exact: true }).click();

  // The questions close by the phone's own clock, and it says what it still holds.
  await timeIsOver(taking);
  await expect(taking.getByText(/^Your last answers are still on this /)).toBeVisible();
  await expect(taking.getByText('Has C loops?')).toBeHidden();
  await timeIsOver(atLab);
  await atLab.waitForTimeout(SEALED_MS);

  await taking.context().setOffline(false);
  await expect(taking.getByRole('heading', { name: /^Handed in at \d+:\d\d [AP]M\.$/ })).toBeVisible({
    timeout: 45_000,
  });
  await expect(
    taking.getByText(
      /^2 answers reached us at \d+:\d\d [AP]M, after the end\. Your teacher decides whether they count\./,
    ),
  ).toBeVisible();
  expect(await owed(phone)).toBe(0);

  // A shared computer is signed out only once nothing is owed, and the sign-in page says the same.
  await atLab.context().setOffline(false);
  await expect(atLab).toHaveURL(/\/login/, { timeout: 45_000 });
  await expect(atLab.getByText(/^Your answers are in, at \d+:\d\d [AP]M\./)).toBeVisible();
  await expect(atLab.getByText(/1 answer reached us at \d+:\d\d [AP]M, after the end\./)).toBeVisible();
  expect(await owed(lab)).toBe(0);

  // Whoever closed the page: any page sends them, and says so to the student whose they are.
  await left.goto('about:blank');
  await left.context().setOffline(false);
  await left.goto('/home');
  await expect(
    left.getByRole('region', { name: /^Notifications/ }).getByText(`1 answer of ${title} reached your teacher.`),
  ).toBeVisible({ timeout: 20_000 });
  expect(await owed(left)).toBe(0);
  // On a shared computer the sign-in page does too, and says nothing of it.
  await leftLab.goto('about:blank');
  await leftLab.context().clearCookies();
  await leftLab.context().setOffline(false);
  await leftLab.goto(`${SCHOOL}/login`);
  await expect.poll(() => owed(leftLab), { timeout: 20_000 }).toBe(0);
  await expect(leftLab.getByText(title)).toBeHidden();

  // J2: the line above the list, and one student's late answers with what they change.
  await waiting(faculty, path, '4 students have answers that came after the end.');
  await faculty.getByRole('link', { name: 'Look at them' }).click();
  await expect(faculty.getByRole('row').getByText('Came after the end')).toHaveCount(4);
  await faculty
    .getByRole('row', { name: /Student 10/ })
    .getByRole('link', { name: 'Open' })
    .click();
  const late = faculty.getByRole('region', { name: 'Came after the end (2)' });
  await expect(late.getByText(/^Their last answer before the end came at /)).toBeVisible();
  await expect(late.getByText('2 → 4')).toBeVisible();
  await late.getByRole('button', { name: 'Count these answers' }).click();
  const total = shown(faculty, /^\d+(\.\d+)? \/ 6$/);
  await expect(total).toHaveText('4 / 6');
  await expect(shown(faculty, /^Counted by /)).toBeVisible();

  // A second thought is a change with its reason, which the student reads.
  await faculty.getByRole('button', { name: 'Change' }).click();
  const change = faculty.getByRole('dialog', { name: 'Leave these answers out' });
  await change.getByLabel('Why').fill('You were seen writing after the bell.');
  await change.getByRole('button', { name: 'Leave them out' }).click();
  await expect(total).toHaveText('2 / 6');
  await phone.goto(path);
  await expect(shown(phone, /^2 answers came after the end\. They do not count\./)).toBeVisible();
  await expect(shown(phone, /You were seen writing after the bell\./)).toBeVisible();

  // Everyone who still waits, at once.
  await waiting(faculty, path, '3 students have answers that came after the end.');
  await faculty.getByRole('button', { name: 'Count all' }).click();
  await faculty.getByRole('alertdialog').getByRole('button', { name: 'Count all' }).click();
  await expect(shown(faculty, /answers? that came after the end\./)).toBeHidden({ timeout: 15_000 });
  for (const name of [/Student 11/, /Student 12/, /Student 13/]) {
    await expect(faculty.getByRole('row', { name }).getByText('4 / 6')).toBeVisible();
  }
});

// J1, 5; and a test that counts late answers by itself.
test('minutes given while a phone was away bring its questions back, and a test may count late answers itself', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const faculty = await signedInPage(browser, 'faculty1@seed.example.test');
  const path = await newTest(faculty, `More minutes ${run}`, Date.now() - 5 * 60_000);
  await addQuestion(faculty, 'One answer', 'Is C compiled?', null, 'option');
  await addQuestion(faculty, 'One answer', 'Has C pointers?', null, 'option');
  await oneMinute(faculty, path, 'Count them');
  await publish(faculty);
  await faculty.goto(`${path}/monitor`);

  const [given, other] = [
    await signedInPage(browser, 'student14@seed.example.test'),
    await signedInPage(browser, 'student15@seed.example.test'),
  ];
  for (const page of [given, other]) {
    await page.goto(path);
    await ready(page);
  }
  const taking = await loseTheLine(given);
  await faculty.getByRole('button', { name: 'Give minutes' }).click();
  const dialog = faculty.getByRole('dialog', { name: 'Give minutes' });
  await choose(dialog, 'Who', 'One student');
  await dialog.getByRole('combobox', { name: 'Student' }).fill('Student 14');
  await dialog
    .getByRole('option', { name: /Student 14/ })
    .getByRole('button')
    .click();
  await dialog.getByLabel('Minutes', { exact: true }).fill('10');
  await dialog.getByRole('button', { name: 'Give minutes' }).click();
  await said(dialog, 'Student 14 has 10 more minutes.');
  const second = await loseTheLine(other);

  // Its phone has not heard of the minutes yet.
  await timeIsOver(taking);
  await taking.context().setOffline(false);
  await expect(taking.getByText('Has C pointers?')).toBeVisible({ timeout: 45_000 });
  await expect(taking.getByRole('heading', { name: 'Time is over.' })).toBeHidden();
  await saved(taking);
  await handIn(taking);
  await expect(taking.getByRole('heading', { name: /^Handed in at / })).toBeVisible();
  await expect(taking.getByText(/after the end/)).toBeHidden();

  await timeIsOver(second);
  await second.waitForTimeout(SEALED_MS);
  await second.context().setOffline(false);
  await expect(second.getByText(/^1 answer reached us at .* after the end\./)).toBeVisible({ timeout: 45_000 });
  await expect(async () => {
    await faculty.goto(`${path}/grade`);
    await expect(faculty.getByRole('row', { name: /Student 15/ }).getByText('4 / 4')).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 90_000 });
  await expect(shown(faculty, /answers that came after the end\./)).toBeHidden();
  await other.goto(path);
  await expect(shown(other, '1 answer came after the end. It counts.')).toBeVisible();
});

test('an answer to a section whose time ran out while the phone was away goes to the teacher too', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const faculty = await signedInPage(browser, 'faculty1@seed.example.test');
  const path = await newTest(faculty, `Two parts ${run}`, Date.now() - 5 * 60_000);
  await addSection(faculty, 'Reading', { minutes: '1' });
  await addSection(faculty, 'Numbers');
  await addQuestion(faculty, 'One answer', 'Is C compiled?', 'Reading', 'option');
  await addQuestion(faculty, 'One answer', 'Has C pointers?', 'Reading', 'option');
  await addQuestion(faculty, 'Number', 'How many bytes is an int?', 'Numbers', 'number');
  await publish(faculty);

  const student = await signedInPage(browser, 'student16@seed.example.test');
  await student.goto(path);
  await ready(student);
  const taking = await loseTheLine(student);
  // The section's minute, and the seconds a last save has to arrive.
  await taking.waitForTimeout(80_000);
  await taking.context().setOffline(false);
  await expect(
    taking.getByText(
      'The time for that section is over. Your last change there goes to your teacher, who decides whether it counts.',
    ),
  ).toBeVisible({ timeout: 30_000 });
  await handIn(taking);
  await expect(taking.getByRole('heading', { name: /^Handed in at / })).toBeVisible();
  await expect(taking.getByText(/^1 answer reached us at .* after the time of its section\./)).toBeVisible();
  await waiting(faculty, path, '1 student has answers that came after the end.');
  await faculty
    .getByRole('row', { name: /Student 16/ })
    .getByRole('link', { name: 'Open' })
    .click();
  const late = faculty.getByRole('region', { name: 'Came after the end (1)' });
  await expect(late.getByText('after the time of Reading')).toBeVisible();
  await late.getByRole('button', { name: 'Leave them out' }).click();
  await expect(shown(faculty, /^Left out by /)).toBeVisible();
});
