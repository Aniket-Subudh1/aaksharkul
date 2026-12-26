import { expect, type Locator } from '@playwright/test';

// M18b (SPD-03): what a modal saved is said at the foot of the screen, where it stays while the page goes on; the modal
// itself is gone by then. `modal` is the modal's own locator, as the test already holds it.
export const said = (modal: Locator, message: string | RegExp) =>
  expect(
    modal
      .page()
      .getByRole('region', { name: /^Notifications/ })
      .getByText(message),
  ).toBeVisible();
