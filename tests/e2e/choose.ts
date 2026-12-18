import { expect, type Locator } from '@playwright/test';

// Picks one of a `Choice`'s options by its label, whichever control the number of options gave it: radio buttons, a
// dropdown or a box that searches.
export async function choose(root: Locator, label: string, option: string): Promise<void> {
  const radios = root.getByRole('radiogroup', { name: label });
  const box = root.getByRole('combobox', { name: label });
  await expect(radios.or(box)).toBeVisible();
  if (await radios.isVisible()) {
    await radios.getByRole('radio', { name: option }).check();
  } else if ((await box.evaluate((el) => el.tagName)) === 'SELECT') {
    await box.selectOption({ label: option });
  } else {
    await box.fill(option);
    // The matches open beside the modal, not in it.
    await root.page().getByRole('option', { name: option }).click();
  }
}
