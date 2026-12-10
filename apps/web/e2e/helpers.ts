import { expect, type Page } from '@playwright/test';

export type DemoUser = 'admin' | 'magazzino' | 'logistica' | 'consulta';

/** Logs in through the demo box of the login page, exactly as a person would. */
export async function loginThroughDemoBox(page: Page, user: DemoUser): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: new RegExp(`^${user}`) }).click();
  await page.getByRole('button', { name: 'Entra' }).click();
  await expect(page.getByRole('heading', { name: 'Cruscotto', level: 1 })).toBeVisible();
}

/** Id of the newest movement, read through the API with the page's session cookie. */
export async function newestMovementId(page: Page): Promise<number> {
  const response = await page.request.get('/api/v1/movimenti?limite=1&ordine=desc');
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { dati: Array<{ id_movimento: number }> };
  const [newest] = body.dati;
  if (newest === undefined) throw new Error('no movements in the demo database');
  return newest.id_movimento;
}

/** Opens Giacenze, then the "Rettifica" panel of the first row, filled for a +2 adjustment. */
export async function fillFirstRowAdjustment(page: Page, motivo: string): Promise<void> {
  await page.getByRole('link', { name: 'Giacenze' }).click();
  await expect(page.getByRole('heading', { name: 'Giacenze', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Rettifica' }).first().click();
  const panel = page.getByRole('dialog', { name: 'Rettifica di giacenza' });
  await panel.getByLabel('Quantità').fill('2');
  await panel.getByLabel('Motivo', { exact: true }).fill(motivo);
  await panel.getByRole('button', { name: 'Rettifica', exact: true }).click();
}
