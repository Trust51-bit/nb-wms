import { expect, test } from '@playwright/test';
import { fillFirstRowAdjustment, loginThroughDemoBox, newestMovementId } from './helpers.js';

const TOAST = 'Operazione registrata';
const COMMAND_DELAY_MS = 800;

test.describe.configure({ mode: 'serial' });

test('demo flow', async ({ page }) => {
  // 1-2. Log in as admin: the dashboard shows its six cards.
  await loginThroughDemoBox(page, 'admin');
  await expect(page.locator('.stat')).toHaveCount(6);

  // 3. Giacenze: rectify +2 on the first row, with a reason: a new movement appears.
  const beforeAdjustment = await newestMovementId(page);
  await fillFirstRowAdjustment(page, 'Collaudo');
  await page.getByRole('button', { name: 'Conferma rettifica' }).click();
  await expect(page.getByText(TOAST).last()).toBeVisible();
  await expect.poll(() => newestMovementId(page)).toBe(beforeAdjustment + 1);

  // 4. Riserve: a new reservation.
  await page.getByRole('link', { name: 'Riserve' }).click();
  await page.getByRole('button', { name: 'Nuova riserva' }).click();
  const reserve = page.getByRole('dialog', { name: 'Nuova riserva' });
  await reserve.getByLabel('Articolo').fill('SSD-480');
  await reserve.getByRole('button', { name: /SSD-480/ }).click();
  await reserve.getByLabel('Sede').selectOption({ index: 1 });
  await reserve.getByLabel('Quantità').fill('1');
  const withoutOrder = page.getByRole('row').filter({ hasText: 'Senza ordine' });
  await expect(withoutOrder).toHaveCount(0);
  await reserve.getByRole('button', { name: 'Riserva', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(withoutOrder).toHaveCount(1); // the new reservation is in the list
  await expect(withoutOrder).toContainText('SSD-480');

  // 5. Movimenti: reverse the rectification (the newest movement).
  await page.getByRole('link', { name: 'Movimenti' }).click();
  const firstRow = page.getByRole('row').nth(1);
  await expect(firstRow).toContainText('Rettifica +');
  await firstRow.getByRole('button', { name: 'Storna' }).click();
  const reverse = page.getByRole('dialog', { name: 'Storna movimento' });
  await reverse.getByLabel('Motivo', { exact: true }).fill('Prova annullata');
  await reverse.getByRole('button', { name: 'Storna', exact: true }).click();
  await page.getByRole('button', { name: 'Conferma storno' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('row').nth(1)).toContainText(/Storno del n\. \d+/);

  // 6. Log out.
  await page.getByRole('button', { name: 'Esci' }).click();
  await expect(page.getByRole('heading', { name: 'Accedi', level: 1 })).toBeVisible();

  // 7. consulta (read-only role): no action buttons anywhere.
  await loginThroughDemoBox(page, 'consulta');
  await page.getByRole('link', { name: 'Giacenze' }).click();
  await expect(page.getByRole('heading', { name: 'Giacenze', level: 1 })).toBeVisible();
  await expect(page.getByRole('row').nth(1)).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Azioni' })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /^(Rettifica|Sposta|Blocca|Rilascia)$/ }),
  ).toHaveCount(0);
  await page.getByRole('link', { name: 'Riserve' }).click();
  await expect(page.getByRole('heading', { name: 'Riserve', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nuova riserva' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Movimenti' }).click();
  await expect(page.getByRole('heading', { name: 'Movimenti', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Storna' })).toHaveCount(0);

  // 8. Log out, reload: the login screen, even on a deep link into the app.
  await page.getByRole('button', { name: 'Esci' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Accedi', level: 1 })).toBeVisible();
  await page.goto('/#/giacenze');
  await expect(page.getByRole('heading', { name: 'Accedi', level: 1 })).toBeVisible();
});

test('an expired session sends the user back to the login screen with a notice', async ({
  page,
  context,
}) => {
  await loginThroughDemoBox(page, 'admin');

  // The session disappears on the server side; the browser still shows the app.
  await context.clearCookies();
  await page.getByRole('link', { name: 'Giacenze' }).click();

  await expect(page.getByRole('heading', { name: 'Accedi', level: 1 })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText('Sessione scaduta, accedi di nuovo');
  await expect(page.getByRole('link', { name: 'Giacenze' })).toHaveCount(0);
});

test('a double click on a confirm button registers exactly one movement', async ({ page }) => {
  await loginThroughDemoBox(page, 'admin');
  const before = await newestMovementId(page);

  // Slow the server down so the second click lands while the first request is still in flight.
  let posts = 0;
  await page.route('**/api/v1/comandi/adjust-authorized', async (route) => {
    posts += 1;
    await new Promise((resolve) => setTimeout(resolve, COMMAND_DELAY_MS));
    await route.continue();
  });

  await fillFirstRowAdjustment(page, 'Doppio clic');
  // Two clicks in the same tick, on a button that is still visible and enabled.
  await page.getByRole('button', { name: 'Conferma rettifica' }).evaluate((element) => {
    const button = element as HTMLButtonElement;
    button.click();
    button.click();
  });
  await expect(page.getByRole('dialog')).toHaveCount(0);

  expect(posts).toBe(1);
  expect(await newestMovementId(page)).toBe(before + 1);
});
