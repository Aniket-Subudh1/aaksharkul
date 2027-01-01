import { expect, test, type Browser, type Page, type Request } from '@playwright/test';
import { signedInPage } from './sign-in';

// M04 T10. Fixture users come from `npm run db:seed:e2e` and share E2E_PASSWORD. DEMO1602 is a credit course
// with CO1–CO3, taught by faculty1 to student01–student20. Each run makes its own quiz, so runs never collide.
const COURSE = 'DEMO1602 · Programming in C · 2026-ODD · A';
const run = String(Date.now()).slice(-6);
const QUIZ = `Quiz ${run}`;
// The IST wall time `minutes` from now, as <input type="datetime-local"> takes it.
const ist = (minutes: number) => new Date(Date.now() + (minutes + 330) * 60_000).toISOString().slice(0, 16);

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await signedInPage(browser, email);
  await page.goto('/courses');
  await page.getByLabel('Search courses', { exact: true }).fill(COURSE);
  await page.getByLabel('Search courses', { exact: true }).press('Enter');
  await expect(page).toHaveURL((url) => url.searchParams.get('q') === COURSE);
  await page.getByRole('link', { name: COURSE }).click();
  await expect(page.getByRole('heading', { name: 'Programming in C', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Assessments' }).click();
  await expect(page.getByRole('heading', { name: 'Assessments', exact: true })).toBeVisible();
  return page;
}

type Dialog = ReturnType<Page['getByRole']>;
// A question and its right answer are written on the first step; its marks and outcome are on the second.
async function addQuestion(
  page: Page,
  type: string,
  { marks, outcome }: { marks: string; outcome: RegExp },
  compose: (dialog: Dialog) => Promise<void>,
  mark?: (dialog: Dialog) => Promise<void>,
) {
  await page.getByRole('link', { name: type, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: new RegExp(`· ${type}$`) });
  await expect(dialog).toBeVisible();
  await compose(dialog);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel('Marks', { exact: true }).fill(marks);
  await dialog.getByRole('checkbox', { name: outcome }).check();
  await mark?.(dialog);
  await dialog.getByRole('button', { name: 'Save question' }).click();
  await expect(dialog).toBeHidden();
}

async function write(page: Page, editor: ReturnType<Page['locator']>, text: string) {
  await editor.click();
  await page.keyboard.type(text);
}

test('a teacher builds and publishes a quiz; a student takes it; the teacher grades it and publishes the results', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const faculty = await signedIn(browser, 'faculty1@seed.example.test');

  // T4: the New assessment dialog asks for the type, title and window only (M04 decision 2).
  await faculty.getByRole('link', { name: 'New assessment' }).click();
  const create = faculty.getByRole('dialog', { name: 'New assessment' });
  // A workspace with every module has eight types, so they are a dropdown (M20 T13).
  await expect(create.getByLabel('Type')).toHaveValue('quiz');
  await create.getByLabel('Title').fill(QUIZ);
  await create.getByLabel('Opens').fill(ist(-5));
  await create.getByLabel('Closes').fill(ist(60));
  await create.getByRole('button', { name: 'Create and add questions' }).click();
  await expect(faculty).toHaveURL(/\/assessments\/[a-f\d]{24}\/edit$/);
  await expect(faculty.getByRole('heading', { name: QUIZ })).toBeVisible();

  await addQuestion(faculty, 'One answer', { marks: '2', outcome: /CO1/ }, async (dialog) => {
    await write(faculty, dialog.locator('.ProseMirror').first(), 'Which of these is a valid identifier in C?');
    await dialog.getByPlaceholder('Option 1').fill('2nd_value');
    await dialog.getByPlaceholder('Option 2').fill('_total');
    await dialog.getByRole('radio', { name: 'Option 2 is correct' }).check();
  });
  await addQuestion(faculty, 'Number', { marks: '3', outcome: /CO1/ }, async (dialog) => {
    await write(faculty, dialog.locator('.ProseMirror').first(), 'How many bytes is an int on a 32-bit compiler?');
    await dialog.getByLabel('Right answer').fill('4');
  });
  // A rubric must add up to the question's marks (AC-M04-05).
  await addQuestion(
    faculty,
    'Written answer',
    { marks: '5', outcome: /CO2/ },
    (dialog) => write(faculty, dialog.locator('.ProseMirror').first(), 'Write a loop that adds an array.'),
    async (dialog) => {
      await dialog.getByText('Rubric', { exact: true }).click();
      await dialog.getByLabel('Criterion 1', { exact: true }).fill('Correct loop');
      await dialog.getByLabel('Marks for criterion 1', { exact: true }).fill('3');
      await dialog.getByLabel('Criterion 2', { exact: true }).fill('Readable');
      await dialog.getByLabel('Marks for criterion 2', { exact: true }).fill('2');
      await dialog.getByText('More options').click();
      await write(faculty, dialog.locator('.ProseMirror').last(), 'Start the sum at 0 and add each element once.');
    },
  );
  // Exact: the Assessments list stays mounted, hidden, behind the builder (Next keeps the page it came from).
  await expect(faculty.getByText('3 questions · 10 marks', { exact: true })).toBeVisible();
  await expect(faculty.getByText('Every question has a course outcome')).toBeVisible();

  // A course's quiz without a time limit is taken through our server; one with a limit, at the edge (sitting.spec.ts).
  await faculty.getByRole('tab', { name: 'Settings' }).click();
  await faculty
    .locator('section')
    .filter({ has: faculty.getByRole('heading', { name: 'Settings', exact: true }) })
    .getByRole('link', { name: 'Edit' })
    .click();
  const limits = faculty.getByRole('dialog', { name: 'Settings' });
  await limits.getByRole('button', { name: 'Next' }).click();
  await limits.getByLabel('Time limit').fill('');
  await limits.getByRole('button', { name: 'Save changes' }).click();
  await expect(limits).toBeHidden();
  await expect(faculty.getByText(/^Opens .* · no time limit · 1 attempt$/)).toBeVisible();

  await faculty.getByRole('button', { name: 'Publish' }).click();
  await faculty.getByRole('alertdialog').getByRole('button', { name: 'Publish' }).click();
  await expect(faculty.getByRole('link', { name: /Hand-ins/ })).toBeVisible();

  // T5: the student starts; autosave survives a reload; the attempt is handed in.
  let student = await signedIn(browser, 'student01@seed.example.test');
  await student.getByRole('link', { name: QUIZ }).click();
  // M04b "Lobby B": the device check, then the rules to accept before Start.
  await expect(student.getByRole('heading', { name: 'Device check' })).toBeVisible();
  await student.getByRole('button', { name: 'Start quiz' }).click();
  await student
    .getByRole('dialog')
    .getByRole('checkbox', { name: /I have read the rules/ })
    .check();
  const opened = student.waitForEvent('popup');
  await student.getByRole('dialog').getByRole('button', { name: 'Start quiz' }).click();
  // The test opens in a tab of its own.
  student = await opened;
  await expect(student).toHaveURL(/\/attempt$/);
  // "Runner A" (M04b): one question at a time, in this attempt's shuffled order; each is answered as it comes.
  const answers: Record<string, () => Promise<void>> = {
    'valid identifier': () => student.getByText('_total', { exact: true }).click(),
    'bytes is an int': () => student.getByRole('textbox', { name: /bytes is an int/ }).fill('4'),
    'adds an array': () => write(student, student.locator('.ProseMirror'), 'for (int i = 0; i < n; i++) s += a[i];'),
  };
  // The connection goes when the first save has arrived: the answers given after it stay on the device.
  const isSave = (request: Request) =>
    request.method() === 'POST' && Boolean(request.postData()?.includes('"spentSec"'));
  let sent = 0;
  await student.route('**/attempt', (route) =>
    isSave(route.request()) && ++sent > 1 ? route.abort() : route.continue(),
  );
  const first = student.waitForResponse((response) => isSave(response.request()));
  for (let n = 0; n < 3; n++) {
    const prompt = (await student.locator('article [id$="-title"]').first().innerText()).toLowerCase();
    const key = Object.keys(answers).find((k) => prompt.includes(k));
    if (!key) throw new Error(`unexpected question: ${prompt}`);
    await answers[key]();
    await student.getByRole('button', { name: /^(Save and next|Review answers)$/ }).click();
    if (n === 1) {
      await first;
      await student.context().setOffline(true);
    }
  }
  await expect(student.getByRole('heading', { name: 'Review before you hand in' })).toBeVisible();
  await expect(student.getByText('No connection. Your answers are kept on this device.')).toBeVisible();
  const kept = await student.evaluate(() =>
    Object.entries(localStorage).flatMap(([key, value]) =>
      /^lms-attempt-[a-f\d]{24}$/.test(key) ? Object.keys(JSON.parse(value)) : [],
    ),
  );
  expect(kept).toHaveLength(2);
  // Going back to a question shows its answer as it was left, sent or not.
  for (const n of [1, 2, 3]) {
    await student.getByRole('button', { name: new RegExp(`^Question ${n}, answered`) }).click();
    const prompt = (await student.locator('article [id$="-title"]').first().innerText()).toLowerCase();
    if (prompt.includes('valid identifier')) await expect(student.getByRole('radio', { checked: true })).toHaveCount(1);
    else if (prompt.includes('bytes is an int')) {
      await expect(student.getByRole('textbox', { name: /bytes is an int/ })).toHaveValue('4');
    } else await expect(student.locator('.ProseMirror')).toContainText('s += a[i];');
    await student.getByRole('button', { name: 'Review all answers' }).click();
  }
  await student.unroute('**/attempt');
  await student.context().setOffline(false);
  await expect(student.getByText('Saved', { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await student.reload();
  // After a reload every answer is still there: three answered on the map.
  await expect(student.getByRole('button', { name: /^Question \d, answered/ })).toHaveCount(3);
  await student.getByRole('button', { name: 'Submit' }).click();
  await student.getByRole('button', { name: 'Hand in now' }).click();
  // Handed in without a connection, it goes by itself once there is one.
  await student.context().setOffline(true);
  await student.getByRole('alertdialog').getByRole('button', { name: 'Hand in' }).click();
  await expect(student.getByText(/handed in as soon as it is back/)).toBeVisible();
  await student.context().setOffline(false);
  await expect(student).toHaveURL(/\/assessments\/[a-f\d]{24}$/, { timeout: 15_000 });
  await expect(student.getByText('Your answers are handed in.', { exact: false })).toBeVisible();

  // T6: the teacher marks the written answer by its rubric.
  await faculty.getByRole('link', { name: /Hand-ins/ }).click();
  await faculty.getByRole('link', { name: 'Grade' }).first().click();
  await expect(faculty.getByRole('heading', { name: /Student 01/ })).toBeVisible();
  const essayOn = (page: Page) =>
    page.getByRole('group', { name: /^Question/ }).filter({ hasText: 'Write a loop that adds an array.' });
  const mark = async (page: Page, [loop, readable]: [string, string], comment: string) => {
    await essayOn(page).getByLabel('Correct loop, out of 3').fill(loop);
    await essayOn(page).getByLabel('Readable, out of 2').fill(readable);
    await essayOn(page).getByLabel('Comment for the student').fill(comment);
    await page.getByRole('button', { name: 'Save marks' }).click();
  };
  const essay = essayOn(faculty);
  await expect(essay.getByText('Start the sum at 0 and add each element once.')).toBeVisible();

  // M27 (AC-M27-05): an admin marks the same hand-in meanwhile. The teacher sees those marks beside their own, and keeps
  // their own.
  const admin = await signedInPage(browser, 'admin@seed.example.test');
  await admin.goto(faculty.url());
  await expect(essayOn(admin)).toBeVisible();
  await mark(admin, ['2', '2'], 'Check the last step.');
  await expect(admin.getByText('Marks saved.')).toBeVisible();
  await mark(faculty, ['3', '1'], 'Name the loop counter.');
  await expect(faculty.getByText(/^The marks of question \d changed while you had it open/)).toBeVisible();
  await expect(essay.getByText(/gave this 4 \/ 5 while you had it open/)).toBeVisible();
  await expect(essay.getByText('Correct loop: 2 · Readable: 2')).toBeVisible();
  await expect(essay.getByText('“Check the last step.”')).toBeVisible();
  await expect(essay.getByLabel('Correct loop, out of 3')).toHaveValue('3');
  // Saved again without a choice, it is refused again.
  await faculty.getByRole('button', { name: 'Save marks' }).click();
  await expect(essay.getByText('Choose which marks count, then save again.')).toBeVisible();
  await essay.getByRole('button', { name: 'Keep mine' }).click();
  await expect(essay.getByText('Choose which marks count, then save again.')).toBeHidden();
  await faculty.getByRole('button', { name: 'Save marks' }).click();
  await expect(faculty.getByText('Marks saved.')).toBeVisible();
  await expect(faculty.getByText(/^9\s*\/\s*10$/)).toBeVisible();

  // The admin's page is behind now: changed there again, it shows the teacher's marks, which the admin takes.
  await mark(admin, ['2', '0'], 'Check the last step.');
  await expect(essayOn(admin).getByText(/gave this 4 \/ 5 while you had it open/)).toBeVisible();
  await essayOn(admin).getByRole('button', { name: 'Use these marks' }).click();
  await expect(essayOn(admin).getByLabel('Correct loop, out of 3')).toHaveValue('3');
  await expect(essayOn(admin).getByLabel('Readable, out of 2')).toHaveValue('1');
  await expect(essayOn(admin).getByLabel('Comment for the student')).toHaveValue('Name the loop counter.');
  await admin.getByRole('button', { name: 'Save marks' }).click();
  await expect(admin.getByText('Marks saved.')).toBeVisible();
  await expect(admin.getByText(/^9\s*\/\s*10$/)).toBeVisible();
  await admin.context().close();

  // AC-M04-06: results go out once the window has closed; the teacher closes it now by moving the dates.
  await faculty.goto(faculty.url().replace(/\/grade\/[a-f\d]{24}(\?edit=1)?$/, '/edit?new=settings'));
  const settings = faculty.getByRole('dialog', { name: 'Settings' });
  await settings.getByLabel('Opens').fill(ist(-30));
  await settings.getByLabel('Closes', { exact: true }).fill(ist(-1));
  // Once students have started, the few fields that can still change are one step.
  await settings.getByRole('button', { name: 'Save changes' }).click();
  await expect(settings).toBeHidden();
  await faculty.getByRole('link', { name: /Hand-ins/ }).click();
  await faculty.getByRole('button', { name: 'Publish results' }).click();
  await faculty.getByRole('alertdialog').getByRole('button', { name: 'Publish results' }).click();
  await expect(faculty.getByText('Results published')).toBeVisible();

  // The student reads marks, the rubric's criteria and the comment, and no answer key.
  await student.reload();
  await expect(student.getByRole('heading', { name: 'Your answers' })).toBeVisible();
  await expect(student.getByText('Name the loop counter.')).toBeVisible();
  await expect(student.getByText('Correct loop')).toBeVisible();
  await expect(student.getByText(/^9\s*\/\s*10 marks$/)).toBeVisible();
  // M04b (TP-11): by default the results show no right answer.
  await expect(student.getByText('Right answer:')).toHaveCount(0);
});
