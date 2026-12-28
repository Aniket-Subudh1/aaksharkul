import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { choose } from './choose';
import { signedInPage } from './sign-in';

// M23 (INS-07, J10): a teacher writes a quiz in English and Hindi; a student reads it in Hindi, changes the language in
// the middle and after a reload, and gets the same marks for the same answers; the results are read in either. The seed's
// DEMO1602 is taught by faculty1 to student01–student20; each run makes its own quiz.
const COURSE = 'DEMO1602 · Programming in C · 2026-ODD · A';
const QUIZ = `Two languages ${String(Date.now()).slice(-6)}`;
const ist = (minutes: number) => new Date(Date.now() + (minutes + 330) * 60_000).toISOString().slice(0, 16);

async function tests(browser: Browser, email: string): Promise<Page> {
  const page = await signedInPage(browser, email);
  await page.goto(`/courses?q=${encodeURIComponent(COURSE)}`);
  await page.getByRole('link', { name: COURSE }).click();
  await page.getByRole('tab', { name: 'Assessments' }).click();
  await expect(page.getByRole('heading', { name: 'Assessments', exact: true })).toBeVisible();
  return page;
}

async function question(
  page: Page,
  type: string,
  prompts: [string, string?],
  compose: (dialog: Locator) => Promise<void>,
) {
  await page.getByRole('link', { name: type, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: new RegExp(`· ${type}$`) });
  await expect(dialog.locator('.ProseMirror').first()).toBeVisible();
  if (prompts[1]) {
    await dialog.getByRole('button', { name: 'Add a second language' }).click();
    await expect(dialog.getByLabel('Second language', { exact: true })).toHaveValue('hi');
  }
  for (const [i, text] of prompts.entries()) {
    await dialog.locator('.ProseMirror:visible').nth(i).click();
    await page.keyboard.type(text ?? '');
  }
  await compose(dialog);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel('Marks', { exact: true }).fill('2');
  await dialog.getByRole('checkbox', { name: /CO1/ }).check();
  return dialog;
}
const save = async (dialog: Locator) => {
  await dialog.getByRole('button', { name: 'Save question' }).click();
  await expect(dialog).toBeHidden();
};

test('a quiz written in two languages is read, answered and explained in either', async ({ browser }) => {
  test.setTimeout(240_000);
  const teacher = await tests(browser, 'faculty1@seed.example.test');
  await teacher.getByRole('link', { name: 'New assessment' }).click();
  const create = teacher.getByRole('dialog', { name: 'New assessment' });
  await create.getByLabel('Title').fill(QUIZ);
  await create.getByLabel('Opens').fill(ist(-5));
  await create.getByLabel('Closes').fill(ist(60));
  await create.getByRole('button', { name: 'Create and add questions' }).click();
  await expect(teacher.getByRole('heading', { name: QUIZ })).toBeVisible();

  // One answer. An option written in one language alone is refused, and the form goes back to its step.
  const one = await question(
    teacher,
    'One answer',
    ['Which keyword repeats?', 'कौन सा शब्द दोहराता है?'],
    async (dialog) => {
      await dialog.getByLabel('Option 1', { exact: true }).fill('while');
      await dialog.getByLabel('Option 1, second language').fill('while (जब तक)');
      await dialog.getByLabel('Option 2', { exact: true }).fill('return');
      await dialog.getByRole('radio', { name: 'Option 1 is correct' }).check();
    },
  );
  await one.getByText('More options', { exact: true }).click();
  await one.locator('.ProseMirror:visible').nth(0).click();
  await teacher.keyboard.type('It tests first.');
  await one.locator('.ProseMirror:visible').nth(1).click();
  await teacher.keyboard.type('यह पहले जाँचता है।');
  await one.getByRole('button', { name: 'Save question' }).click();
  await expect(one.getByText('Row 2: write it in both languages.')).toBeVisible();
  await one.getByLabel('Option 2, second language').fill('return (लौटाओ)');
  await one.getByRole('button', { name: 'Next' }).click();
  await save(one);

  await save(
    await question(teacher, 'Fill in the blanks', ['Fill it in.', 'खाली जगह भरें।'], async (dialog) => {
      await dialog.getByLabel('The sentence', { exact: true }).fill('An int holds a ___ number.');
      await dialog.getByLabel('The sentence, second language').fill('int में ___ संख्या होती है।');
      await expect(dialog.getByText('List them in both languages.')).toBeVisible();
      await dialog.getByLabel('Answers blank 1 accepts').fill('whole | पूर्ण');
    }),
  );
  await save(
    await question(teacher, 'Matching', ['Match them.', 'मिलाएँ।'], async (dialog) => {
      for (const [row, [left, right, left2, right2]] of [
        ['Loop', 'for', 'लूप', 'for शब्द'],
        ['Choice', 'if', 'चुनाव', 'if शब्द'],
      ].entries()) {
        await dialog.getByLabel(`Pair ${row + 1}, left`, { exact: true }).fill(left);
        await dialog.getByLabel(`Pair ${row + 1}, right`, { exact: true }).fill(right);
        await dialog.getByLabel(`Pair ${row + 1}, left, second language`).fill(left2);
        await dialog.getByLabel(`Pair ${row + 1}, right, second language`).fill(right2);
      }
    }),
  );
  // One in English alone among them.
  await save(
    await question(teacher, 'Number', ['How many bits are in a byte?'], (dialog) =>
      dialog.getByLabel('Right answer').fill('8'),
    ),
  );
  await expect(teacher.getByText('in English and Hindi')).toHaveCount(3);

  // Opened again, a question still has both; without its second language it can be saved in one.
  await teacher.getByRole('button', { name: 'Actions for Question 1' }).click();
  await teacher.getByRole('menuitem', { name: 'Edit' }).click();
  const again = teacher.getByRole('dialog', { name: /· One answer$/ });
  await expect(again.getByLabel('Option 2, second language')).toHaveValue('return (लौटाओ)');
  await expect(again.locator('.ProseMirror').nth(1)).toHaveText('कौन सा शब्द दोहराता है?');
  await again.getByRole('button', { name: 'Remove second language' }).click();
  await expect(again.getByLabel('Option 2, second language')).toBeHidden();
  await again.getByRole('button', { name: 'Add a second language' }).click();
  await expect(again.getByLabel('Option 2, second language')).toHaveValue('return (लौटाओ)');
  await again.getByRole('button', { name: 'Cancel' }).click();

  // Marks at once, with the right answers and the explanations; no time limit, so it is taken through our server.
  const edit = teacher.url();
  await teacher.goto(`${edit}?new=results`);
  const rules = teacher.getByRole('dialog', { name: 'Results' });
  await choose(rules, 'When they go out', 'Each person’s at once');
  await rules.getByRole('checkbox', { name: 'The right answers' }).check();
  await rules.getByRole('checkbox', { name: 'The explanations' }).check();
  await rules.getByRole('button', { name: 'Next' }).click();
  await rules.getByRole('button', { name: 'Save changes' }).click();
  await expect(rules).toBeHidden();
  await teacher.goto(`${edit}?new=settings`);
  const limits = teacher.getByRole('dialog', { name: 'Settings' });
  await limits.getByRole('button', { name: 'Next' }).click();
  await limits.getByLabel('Time limit').fill('');
  await limits.getByRole('button', { name: 'Save changes' }).click();
  await expect(limits).toBeHidden();
  await teacher.getByRole('button', { name: 'Publish' }).click();
  await teacher.getByRole('alertdialog').getByRole('button', { name: 'Publish' }).click();
  await expect(teacher.getByRole('link', { name: /Hand-ins/ })).toBeVisible();

  const student = await tests(browser, 'student02@seed.example.test');
  await student.getByRole('link', { name: QUIZ }).click();
  await student.getByRole('button', { name: 'Start quiz' }).click();
  await student
    .getByRole('dialog')
    .getByRole('checkbox', { name: /I have read the rules/ })
    .check();
  const opened = student.waitForEvent('popup');
  await student.getByRole('dialog').getByRole('button', { name: 'Start quiz' }).click();
  const taking = await opened;
  const [english, hindi] = [
    taking.getByRole('radio', { name: 'English' }),
    taking.getByRole('radio', { name: 'हिन्दी' }),
  ];
  await expect(english).toBeChecked();
  await hindi.check();
  // Each question as it comes, in this attempt's own order.
  const answers: Record<string, () => Promise<void>> = {
    'कौन सा शब्द दोहराता है?': async () => {
      await taking.getByText('while (जब तक)').click();
      // The same answer stays chosen in the other language, and after a reload the language does too.
      await english.check();
      await expect(taking.getByRole('radio', { name: /while$/ })).toBeChecked();
      await expect(taking.getByText('Which keyword repeats?')).toBeVisible();
      await hindi.check();
      await expect(taking.getByText('Saved', { exact: true }).first()).toBeVisible();
      await taking.reload();
      await expect(hindi).toBeChecked();
    },
    'खाली जगह भरें।': async () => {
      await expect(taking.getByText('int में')).toBeVisible();
      await taking.getByLabel('Blank 1').fill('पूर्ण');
    },
    'मिलाएँ।': async () => {
      await taking.getByLabel('Match for लूप').selectOption({ label: 'for शब्द' });
      await taking.getByLabel('Match for चुनाव').selectOption({ label: 'if शब्द' });
    },
    'How many bits are in a byte?': () => taking.getByRole('textbox', { name: /How many bits/ }).fill('8'),
  };
  for (let n = 0; n < 4; n++) {
    const title = taking.locator('article [id$="-title"]').first();
    const prompt = (await title.innerText()).trim();
    await answers[prompt]();
    // A reload opens the test at its first question again.
    if ((await title.innerText()).trim() !== prompt)
      await taking.getByRole('button', { name: `Question ${n + 1}, answered` }).click();
    await taking.getByRole('button', { name: /^(Save and next|Review answers)$/ }).click();
  }
  await taking.getByRole('button', { name: 'Hand in now' }).click();
  await taking.getByRole('alertdialog').getByRole('button', { name: 'Hand in' }).click();

  // Every mark, and the results in the language it was read in.
  await expect(taking.getByText(/^8\s*\/\s*8 marks$/)).toBeVisible({ timeout: 20_000 });
  await expect(taking.getByRole('radio', { name: 'हिन्दी' })).toBeChecked();
  await expect(taking.getByText('यह पहले जाँचता है।')).toBeVisible();
  await expect(taking.getByText('It tests first.')).toBeHidden();
  await taking.getByRole('radio', { name: 'English' }).check();
  await expect(taking.getByText('It tests first.')).toBeVisible();
  await expect(taking.getByText('Which keyword repeats?')).toBeVisible();
});
