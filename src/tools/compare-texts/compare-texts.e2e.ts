import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { test } from '../../../e2e/helpers';

const before = (page: Page) => page.getByRole('textbox', { name: 'Texto original' });
const after = (page: Page) => page.getByRole('textbox', { name: 'Texto cambiado' });
const file = (name: string, content: string | Buffer) => ({ name, mimeType: '', buffer: Buffer.from(content) });

test.beforeEach(({ page }) => page.goto('/es/comparar-textos/', { waitUntil: 'networkidle' }));

test('resalta en las mismas cajas lo que cambia mientras se escribe', async ({ page, isMobile }) => {
  await expect(page.getByText('Escribe o pega los dos textos')).toBeVisible();
  await before(page).fill('Hola\nNos vemos el lunes a las 5\nSaludos');
  await after(page).fill('Hola\nNos vemos el martes a las 5\nSaludos\nAna');

  await expect(page.getByRole('heading', { name: '2 diferencias' })).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.split-head strong')).toContainText(['1 línea quitada', '2 líneas agregadas']);
  await expect(page.locator('.compare-pane del')).toHaveText(['lunes']);
  await expect(page.locator('.compare-pane ins')).toHaveText(['martes']);
  await expect(page.locator('[data-side=before] .is-gap')).toHaveCount(1);
  // La lista junta solo hace falta donde las cajas no caben lado a lado.
  await expect(page.locator('.compare-list')).toHaveCount(isMobile ? 1 : 0);

  await after(page).press('ControlOrMeta+End');
  await after(page).pressSequentially(' Torres');
  await expect(page.locator('[data-side=after] .is-after').last()).toHaveText('Ana Torres');

  await after(page).fill('Hola\nNos vemos el lunes a las 5\nSaludos');
  await expect(page.getByText('Los dos textos son iguales')).toBeVisible();
  await page.getByRole('button', { name: 'Borrar ambos' }).click();
  await expect(before(page)).toBeFocused();
  await expect(before(page)).toHaveValue('');
});

test('Tab pasa de un texto al otro y los botones siguen al alcance del teclado', async ({ page }) => {
  // Textos largos: con ellos las cajas se desplazan, y eso no debe sumar paradas.
  await before(page).fill('uno\n'.repeat(80));
  await after(page).fill('dos\n'.repeat(80));
  await before(page).focus();
  await page.keyboard.press('Tab');
  await expect(after(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Abrir archivo: Texto cambiado' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Invertir los textos' })).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+Tab');
  await expect(before(page)).toBeFocused();
});

test('invertir es un icono en la unión de las dos cajas y no tapa nada', async ({ page }) => {
  await page.locator('input[type=file]').setInputFiles([file('un-nombre-de-archivo-bastante-largo.txt', 'uno\n'.repeat(1200)), file('b.txt', 'dos\n'.repeat(1200))]);
  await expect(page.locator('.split-head strong')).toHaveCount(2);
  for (const width of [320, 412, 700, 820, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const found = await page.evaluate(() => {
      const box = (element: Element) => element.getBoundingClientRect();
      const button = document.querySelector('.compare-swap')!;
      const swap = box(button);
      const [first, second] = [...document.querySelectorAll('.split-side')].map(box);
      const stacked = second!.top > first!.top + 1;
      const covered = [...document.querySelectorAll('.split-name > *, .split-head strong, .split-tools button')].filter((element) => {
        const it = box(element);
        return it.left < swap.right && it.right > swap.left && it.top < swap.bottom && it.bottom > swap.top;
      });
      const pane = box(document.querySelector('[data-side=before] .compare-pane')!);
      return {
        off: stacked ? (swap.top + swap.bottom) / 2 - second!.top : (swap.left + swap.right) / 2 - second!.left,
        covered: covered.map((element) => element.textContent || element.getAttribute('aria-label')),
        text: stacked && pane.bottom > swap.top + 1,
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    expect(Math.abs(found.off), `a ${width}`).toBeLessThan(3);
    expect({ ...found, off: 0 }, `a ${width}`).toEqual({ off: 0, covered: [], text: false, overflow: 0 });
  }
});

test('invertir intercambia los textos con sus archivos', async ({ page }) => {
  const swap = page.getByRole('button', { name: 'Invertir los textos' });
  await expect(swap).toBeDisabled();
  await page.locator('input[type=file]').setInputFiles([file('a.txt', 'nos vemos el lunes'), file('b.txt', 'nos vemos el martes')]);
  await expect(page.locator('.split-name span')).toHaveText(['a.txt', 'b.txt']);
  await swap.click();
  await expect(before(page)).toHaveValue('nos vemos el martes');
  await expect(after(page)).toHaveValue('nos vemos el lunes');
  await expect(page.locator('.split-name span')).toHaveText(['b.txt', 'a.txt']);
  await expect(page.locator('.compare-pane del')).toHaveText(['martes']);
  await expect(page.locator('.compare-pane ins')).toHaveText(['lunes']);
});

test('el resaltado cae justo sobre el texto', async ({ page }) => {
  const lines = ['', 'corta', 'palabras '.repeat(40), 'x'.repeat(300), '\tcon\ttabulador', 'espacios          al medio   ', '', 'office fin AVATAR Tú', 'https://ejemplo.pe/' + 'ruta/'.repeat(30), '日本語のテキスト'.repeat(10), '😀 emoji', ''];
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await before(page).fill(lines.join('\n'));
    // Mismas líneas con una palabra más: casi todo queda partido en marcas.
    await after(page).fill(lines.map((line) => line && `${line} más`).join('\n'));
    await expect(page.locator('.compare-pane ins').first()).toBeAttached();
    const heights = await page.evaluate(() =>
      [...document.querySelectorAll('.mirror-sheet')].map((sheet) => {
        const field = sheet.querySelector('textarea')!;
        const mirror = sheet.querySelector<HTMLElement>('.mirror-text')!;
        field.style.height = '0';
        const text = field.scrollHeight;
        field.style.height = '';
        return text - (mirror.scrollHeight - parseFloat(getComputedStyle(mirror).paddingBottom));
      }),
    );
    for (const difference of heights) expect(Math.abs(difference), `a ${width}`).toBeLessThan(2);
  }
});

test('las dos cajas avanzan juntas y el cursor no se pierde al escribir al final', async ({ page }) => {
  const lines = Array.from({ length: 200 }, (_, index) => `línea ${index + 1}`);
  await before(page).fill(lines.join('\n'));
  await after(page).fill(lines.toSpliced(10, 0, ...Array.from({ length: 30 }, (_, index) => `nueva ${index}`)).join('\n'));
  const tops = () => page.locator('.compare-pane').evaluateAll((panes) => panes.map((pane) => pane.scrollTop));
  await page.locator('.compare-pane').first().evaluate((pane) => pane.scrollTo(0, 2000));
  await expect.poll(async () => { const [a, b] = await tops(); return Math.round((b! - a!) / 30); }).toBeGreaterThan(20);
  expect((await tops())[0]).toBe(2000);

  await after(page).press('ControlOrMeta+End');
  for (let i = 0; i < 6; i++) await after(page).press('Enter');
  await after(page).pressSequentially('fin');
  const { hidden, inside } = await after(page).evaluate((field: HTMLTextAreaElement) => {
    const pane = field.closest('.compare-pane')!;
    const last = pane.querySelector('.mirror-text > :last-child')!.getBoundingClientRect();
    return { hidden: field.scrollTop, inside: last.bottom <= pane.getBoundingClientRect().bottom + 3 };
  });
  expect([hidden, inside]).toEqual([0, true]);
});

test('abre archivos de texto y explica por qué rechaza los demás', async ({ page }) => {
  const picker = page.locator('input[type=file]');
  await picker.setInputFiles([file('a.csv', 'id,ciudad\n1,Lima'), file('b.py', Buffer.from('id,ciudad\n1,Junín', 'latin1'))]);
  await expect(page.locator('.split-name span')).toHaveText(['a.csv', 'b.py']);
  await expect(page.locator('.compare-pane ins')).toHaveText(['Junín']);

  const choose = async (side: string, content: ReturnType<typeof file>) => {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: `Abrir archivo: ${side}` }).click();
    await (await chooser).setFiles(content);
  };
  await choose('Texto cambiado', file('foto.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0])));
  await expect(page.getByRole('alert')).toContainText('«foto.png» no es un archivo de texto');
  await choose('Texto cambiado', file('enorme.txt', 'a'.repeat(2 * 1024 ** 2 + 1)));
  await expect(page.getByRole('alert')).toContainText('pesa más de 2 MB');
  await expect(after(page)).toHaveValue('id,ciudad\n1,Junín');
  await choose('Texto cambiado', file('c.txt', 'id,ciudad\n1,Lima'));
  await expect(page.getByText('Los dos textos son iguales')).toBeVisible();
});

test('descarga las diferencias en el formato de Git', async ({ page }) => {
  const download = async () => {
    const event = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Descargar diferencias' }).click();
    const file = await event;
    return { name: file.suggestedFilename(), text: await readFile(await file.path(), 'utf8') };
  };
  await before(page).fill('uno\ndos\n');
  await expect(page.getByRole('button', { name: 'Descargar diferencias' })).toHaveCount(0);
  await after(page).fill('uno\ntrés\n');
  expect(await download()).toEqual({
    name: 'diferencias.diff',
    text: '--- a/texto.txt\n+++ b/texto.txt\n@@ -1,2 +1,2 @@\n uno\n-dos\n+trés\n',
  });
  await page.locator('input[type=file]').setInputFiles([file('datos.csv', 'a\n'), file('nuevo.csv', 'b\n')]);
  await expect(page.locator('.split-name span')).toHaveText(['datos.csv', 'nuevo.csv']);
  const { name, text } = await download();
  expect(name).toBe('datos-diferencias.diff');
  expect(text).toMatch(/^--- a\/datos\.csv\n\+\+\+ b\/nuevo\.csv\n/);
});

test('salta de una diferencia a otra en las dos cajas', async ({ page, isMobile }) => {
  const lines = Array.from({ length: 4000 }, (_, index) => `línea ${index + 1}`);
  const changed = lines.map((line, index) => (index % 1000 === 999 ? 'final' : line));
  await page.locator('input[type=file]').setInputFiles([file('a.txt', lines.join('\n')), file('b.txt', changed.join('\n'))]);
  const next = page.getByRole('button', { name: 'Diferencia siguiente' });
  await next.click();
  await expect(page.getByRole('status')).toHaveText('1 de 4');
  await next.click();
  const marked = page.locator('.compare-pane .is-current');
  await expect(marked).toHaveText(['línea 2000', 'final']);
  if (isMobile) {
    await expect(page.locator('.compare-list .is-current')).toBeInViewport();
    await expect(page.locator('.compare-line')).toHaveCount(29);
    await page.getByRole('button', { name: 'Mostrar 996 líneas iguales' }).click();
    await expect(page.locator('.compare-line')).toHaveCount(1025);
  } else for (const side of await marked.all()) await expect(side).toBeInViewport();
  await expect(next).toBeInViewport();
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Diferencia anterior' }).click();
  await expect(page.getByRole('status')).toHaveText('4 de 4');
});

test('dos archivos de casi 2 MB y miles de cambios no congelan la página', async ({ page }) => {
  const lines = Array.from({ length: 40_000 }, (_, index) => `${index} una línea cualquiera de un archivo largo`);
  const changed = lines.map((text, index) => (index % 20 ? text : text.replace('línea', 'fila')));
  await page.locator('input[type=file]').setInputFiles([file('a.log', lines.join('\n')), file('b.log', changed.join('\n'))]);
  await expect(page.getByRole('heading', { name: '2,000 diferencias' })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.compare-pane ins').first()).toHaveText('fila');
});

test('una tesis entera se compara y se puede seguir escribiendo en ella', async ({ page }) => {
  // Unas 120 000 palabras: cada párrafo es una sola línea larga, como al guardar desde Word.
  const paragraphs = Array.from({ length: 2000 }, (_, index) => `${index + 1}. ${'los datos del estudio permiten afirmar una relación '.repeat(7)}`);
  const changed = paragraphs.map((text, index) => (index % 20 ? text : text.replace('datos', 'resultados')));
  await page.locator('input[type=file]').setInputFiles([file('tesis.txt', paragraphs.join('\n\n')), file('tesis-2.txt', changed.join('\n\n'))]);
  await expect(page.getByRole('heading', { name: '100 diferencias' })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.compare-pane ins').first()).toHaveText('resultados');
  await after(page).press('ControlOrMeta+End');
  await page.keyboard.type(' fin');
  await expect(page.getByRole('heading', { name: '101 diferencias' })).toBeVisible({ timeout: 15_000 });
});

test('no abre más de dos archivos ni uno vacío, y conserva lo escrito', async ({ page }) => {
  await before(page).fill('mi texto');
  const picker = page.locator('input[type=file]');
  await picker.setInputFiles(['a.txt', 'b.txt', 'c.txt'].map((name) => file(name, 'x')));
  await expect(page.getByRole('alert')).toHaveText('Elige como máximo dos archivos.');
  await picker.setInputFiles([file('a.txt', 'x'), file('vacio.txt', '')]);
  await expect(page.getByRole('alert')).toHaveText('«vacio.txt» está vacío.');
  await expect(before(page)).toHaveValue('mi texto');
  await expect(after(page)).toHaveValue('');
});
