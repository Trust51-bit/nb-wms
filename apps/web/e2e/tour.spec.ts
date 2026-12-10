import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';

// Visual tour for human review. It writes screenshots, asserts nothing about looks, and only
// runs on request:  NBWMS_TOUR=1 npm run e2e -- tour
test.skip(process.env.NBWMS_TOUR !== '1', 'set NBWMS_TOUR=1 to take the visual tour');

const OUT_DIR =
  process.env.NBWMS_TOUR_DIR ??
  join('.superpowers', 'sdd', '2026-12-09-demo-eseguibile-interfaccia', 'screenshots');
const THEMES = ['chiaro', 'scuro'] as const;
const SIZES = [
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
] as const;

const SCREENS: ReadonlyArray<{ name: string; hash: string; heading: string }> = [
  { name: 'cruscotto', hash: '#/', heading: 'Cruscotto' },
  { name: 'giacenze', hash: '#/giacenze', heading: 'Giacenze' },
  { name: 'disponibilita', hash: '#/disponibilita', heading: 'Disponibilità' },
  { name: 'movimenti', hash: '#/movimenti', heading: 'Movimenti' },
  { name: 'ubicazioni', hash: '#/ubicazioni', heading: 'Ubicazioni' },
  { name: 'riserve', hash: '#/riserve', heading: 'Riserve' },
  { name: 'anagrafiche-articoli', hash: '#/anagrafiche/articoli', heading: 'Articoli' },
  { name: 'anagrafiche-sedi', hash: '#/anagrafiche/sedi', heading: 'Sedi' },
  { name: 'anagrafiche-clienti', hash: '#/anagrafiche/clienti', heading: 'Clienti' },
  { name: 'anagrafiche-fornitori', hash: '#/anagrafiche/fornitori', heading: 'Fornitori' },
  { name: 'anagrafiche-ordini', hash: '#/anagrafiche/ordini', heading: 'Ordini' },
  { name: 'anomalie', hash: '#/anomalie', heading: 'Anomalie' },
  { name: 'sistema', hash: '#/sistema', heading: 'Sistema' },
];

// A file with one good row and several problems, to see the import preview and error table.
const CSV_WITH_PROBLEMS = [
  'codice;descrizione;tipo;zona;corsia;scaffale;livello;posizione',
  'Z-1-01-1-1;Ripiano zona Z;stoccaggio;Z;1;1;1;1',
  'Z-1-01-1-2;Ripiano con un tipo sbagliato;volante;Z;1;1;1;2',
  ';Riga senza codice;stoccaggio;Z;1;1;1;3',
  'Z-1-01-1-4;Riga con troppe poche colonne;stoccaggio',
].join('\n');

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.spinner')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

async function scrollPanelToEnd(panel: Locator): Promise<void> {
  await panel.locator('.side-panel-body').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
}

async function shot(page: Page, name: string, theme: string, width: number): Promise<void> {
  await settle(page);
  await page.screenshot({
    path: join(OUT_DIR, `${name}-${theme}-${width}.png`),
    animations: 'disabled', // dialogs fade in: capture the settled state
  });
}

for (const theme of THEMES) {
  for (const size of SIZES) {
    test(`tour ${theme} ${size.width}`, async ({ page }) => {
      mkdirSync(OUT_DIR, { recursive: true });
      await page.setViewportSize(size);
      await page.addInitScript((value) => localStorage.setItem('nbwms.tema', value), theme);
      const { width } = size;

      // Login page, signed out.
      await page.goto('/#/accesso');
      await expect(page.getByRole('heading', { name: 'Accedi', level: 1 })).toBeVisible();
      await shot(page, 'accesso', theme, width);

      // Sign in through the API: the cookie lands in the browser context.
      const login = await page.request.post('/api/v1/sessione', {
        data: { utente: 'admin@demo.nbwms', password: 'demo' },
      });
      expect(login.ok()).toBe(true);
      await page.reload(); // the app asks for the session again on load

      for (const screen of SCREENS) {
        await page.goto(`/${screen.hash}`);
        await expect(page.getByRole('heading', { name: screen.heading, level: 1 })).toBeVisible();
        await shot(page, screen.name, theme, width);
      }

      // An open action panel: the adjustment panel of the first stock row.
      await page.goto('/#/giacenze');
      await page.getByRole('button', { name: 'Rettifica' }).first().click();
      await expect(page.getByRole('dialog', { name: 'Rettifica di giacenza' })).toBeVisible();
      await shot(page, 'pannello-rettifica', theme, width);
      await page.keyboard.press('Escape');

      // The detail of an order.
      await page.goto('/#/anagrafiche/ordini');
      await page.getByRole('button', { name: 'Apri' }).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await shot(page, 'pannello-ordine', theme, width);
      await page.keyboard.press('Escape');

      // The location tools: generate (with preview) and CSV import (with problems).
      await page.goto('/#/ubicazioni');
      await page.getByRole('button', { name: 'Genera scaffalature' }).click();
      const generate = page.getByRole('dialog', { name: 'Genera scaffalature' });
      await generate.getByLabel('Zona').fill('Q');
      await generate.getByLabel('Corsie').fill('1, 2');
      await generate.getByLabel('Livelli').fill('1, 2, 3');
      await generate.getByLabel('Posizioni').fill('1, 2');
      await generate.getByLabel('Sede').selectOption({ index: 1 });
      await generate.getByLabel('a', { exact: true }).fill('2');
      await scrollPanelToEnd(generate);
      await shot(page, 'pannello-genera', theme, width);
      await page.keyboard.press('Escape');

      await page.getByRole('button', { name: 'Importa CSV' }).click();
      const csvPath = join(mkdtempSync(join(tmpdir(), 'nbwms-tour-')), 'ubicazioni.csv');
      writeFileSync(csvPath, CSV_WITH_PROBLEMS);
      await page.getByLabel('File CSV').setInputFiles(csvPath);
      await expect(page.getByText(/problemi? trovat/)).toBeVisible();
      await scrollPanelToEnd(page.getByRole('dialog', { name: 'Importa ubicazioni da CSV' }));
      await shot(page, 'pannello-importa-csv', theme, width);
      await page.keyboard.press('Escape');

      // The token dialog: create a token and leave the one-time reveal open.
      await page.goto('/#/sistema');
      await page.getByRole('button', { name: 'Nuovo token' }).click();
      const create = page.getByRole('dialog', { name: 'Nuovo token' });
      await create.getByLabel('Nome', { exact: true }).fill(`tour-${theme}-${width}`);
      await shot(page, 'pannello-token', theme, width);
      await create.getByRole('button', { name: 'Crea token' }).click();
      await expect(page.getByRole('dialog', { name: 'Token creato' })).toBeVisible();
      await shot(page, 'dialogo-token', theme, width);
      await page.getByRole('button', { name: 'Ho copiato il token' }).click();
      await page.getByRole('region', { name: 'Token di integrazione' }).scrollIntoViewIfNeeded();
      await shot(page, 'sistema-con-token', theme, width);
    });
  }
}
