import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Milestone 8, against the production build: share links, hosted files,
// include management, fragment export and import, guided tours, the raw
// documentation files, offline use, and accessibility.
const examples = new URL('../../../examples/', import.meta.url);
const LIB = readFileSync(new URL('lib/col3_gadgets_colext2.gdg', examples), 'utf8');
const QCNF = readFileSync(new URL('qcnf2_to_colext2.gdg', examples), 'utf8');

test.use({ viewport: { width: 1500, height: 1000 } });

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function openText(page: Page, content: string, name: string) {
  await page.goto('./');
  // a project that was open before is restored: go to the start screen
  await expect(page.locator('.wb-loading')).toHaveCount(0);
  await page.getByRole('button', { name: 'New' }).click();
  await expect(page.getByTestId('blank-project')).toBeVisible();
  const data = await page.evaluateHandle(
    ([c, n]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([c!], n!, { type: 'text/plain' }));
      return dt;
    },
    [content, name],
  );
  await page.dispatchEvent('.wb', 'drop', { dataTransfer: data });
  await expect(page.getByTestId('file-name')).toContainText(name);
}

async function openExample(page: Page) {
  await page.goto('./');
  await page.getByTestId('example-sat3_to_col3.gdg').click();
  await page.getByTestId('tree-or2').click();
  await expect(page.getByTestId('relation-rows')).toHaveText('21 rows', { timeout: 20_000 });
}

const appText = (page: Page) =>
  page.evaluate(() =>
    (globalThis as unknown as { gadgetlab: { text(): string } }).gadgetlab.text(),
  );

test('a share link carries the project to a fresh browser, and is consumed on opening', async ({
  page,
  browser,
}) => {
  const errors = collectErrors(page);
  await openExample(page);
  const text = await appText(page);
  await page.getByRole('button', { name: 'Share' }).click();
  const dialog = page.getByRole('dialog', { name: 'Share' });
  const link = await dialog.getByTestId('share-link').inputValue();
  expect(link).toMatch(/^http:\/\/localhost:4173\/#p=[A-Za-z0-9_-]+$/);
  await expect(dialog.getByTestId('share-length')).not.toContainText('cut off');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // someone else, with empty storage
  const other = await browser.newContext();
  const page2 = await other.newPage();
  const errors2 = collectErrors(page2);
  await page2.goto(`${link}&help=guide/sharing`);
  await expect(page2.getByTestId('help-content')).toHaveAttribute('data-page', 'guide/sharing');
  await page2.keyboard.press('Escape');
  await expect(page2.getByTestId('file-name')).toContainText('shared.gdg');
  expect(await appText(page2)).toBe(text);
  await page2.getByTestId('tree-or2').click();
  await expect(page2.getByTestId('relation-rows')).toHaveText('21 rows', { timeout: 20_000 });
  await expect(page2).not.toHaveURL(/p=/);
  // a reload restores the copy from storage, not the link
  await page2.reload();
  await expect(page2.getByTestId('file-name')).toContainText('shared.gdg');
  await other.close();
  expect(errors).toEqual([]);
  expect(errors2).toEqual([]);
});

test('the share dialog warns above 8,000 characters and refuses above 100,000', async ({
  page,
}) => {
  // random hex does not compress below half its length
  const padded = (n: number) => `gadgetlab 1\n% ${randomBytes(n / 2).toString('hex')}\n`;
  await openText(page, padded(20_000), 'medium.gdg');
  await page.getByRole('button', { name: 'Share' }).click();
  await expect(page.getByTestId('share-length')).toContainText('cut off');
  await expect(page.getByTestId('share-link')).toBeVisible();
  await page.keyboard.press('Escape');

  await openText(page, padded(300_000), 'large.gdg');
  await page.getByRole('button', { name: 'Share' }).click();
  await expect(page.getByTestId('share-refused')).toContainText('too large');
  await expect(page.getByTestId('share-link')).toHaveCount(0);
});

test('a link that cannot be opened says why on the start screen', async ({ page }) => {
  await page.goto('./#p=AAAA');
  await expect(page.getByTestId('start-message')).toContainText('does not hold a project');
  await page.goto('./?src=http://example.org/x.gdg');
  await expect(page.getByTestId('start-message')).toContainText('not an https URL');
  await page.goto('./?src=examples/nope.gdg');
  await expect(page.getByTestId('start-message')).toContainText(
    /could not be loaded|not a project file/,
  );
  await expect(page.getByTestId('blank-project')).toBeVisible();
});

test('a hosted file resolves its relative include against its URL; a bundled one against the app', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('./?src=examples/qcnf2_to_colext2.gdg');
  const item = page.getByTestId('include-lib/col3_gadgets_colext2.gdg');
  await expect(item).toContainText('col3_gadgets_colext2.gdg');
  await expect(item).toContainText('fetched');
  await expect(item.getByRole('img', { name: 'read-only' })).toBeVisible();
  await expect(page.getByTestId('tree-or2')).toBeVisible();
  await item.getByRole('button', { name: /Refresh/ }).click();
  await page.getByRole('tab', { name: /Log/ }).click();
  await expect(page.locator('.wb-console-body')).toContainText('again');

  // the same example from the start screen has no URL: the bundled copy
  await page.getByRole('button', { name: 'New' }).click();
  await page.getByTestId('example-qcnf2_to_colext2.gdg').click();
  await expect(page.getByTestId('include-lib/col3_gadgets_colext2.gdg')).toContainText(
    'bundled with the app',
  );
  expect(errors).toEqual([]);
});

test('an https include is cached with its fetch time, works offline, and refreshes on request', async ({
  page,
}) => {
  const url = 'https://lib.example.org/col3.gdg';
  let served = LIB;
  let online = true;
  await page.route(url, (route) =>
    online
      ? route.fulfill({
          contentType: 'text/plain',
          headers: { 'access-control-allow-origin': '*' },
          body: served,
        })
      : route.abort(),
  );
  await openText(page, QCNF.replace('"lib/col3_gadgets_colext2.gdg"', `"${url}"`), 'remote.gdg');
  const item = page.getByTestId(`include-${url}`);
  await expect(item).toContainText('fetched');
  await expect(page.getByTestId('tree-clause3')).toBeVisible();

  // the library server goes away: the cached copy still resolves after a reload
  online = false;
  await page.reload();
  await expect(page.getByTestId('file-name')).toContainText('remote.gdg');
  await expect(page.getByTestId('tree-clause3')).toBeVisible();
  await expect(page.getByTestId(`include-${url}`)).toContainText('fetched');
  // a refresh that fails keeps the cached copy
  await page
    .getByTestId(`include-${url}`)
    .getByRole('button', { name: /Refresh/ })
    .click();
  await expect(page.getByTestId('tree-clause3')).toBeVisible();

  // the library changes: only a refresh brings the change in
  online = true;
  served = `${LIB}\ngadget extra : colext2 {\n  ports { t. }\n  facts { node(t). }\n}\n`;
  await page.reload();
  await expect(page.getByTestId('tree-clause3')).toBeVisible();
  await expect(page.getByTestId('tree-extra')).toHaveCount(0);
  await page
    .getByTestId(`include-${url}`)
    .getByRole('button', { name: /Refresh/ })
    .click();
  await expect(page.getByTestId('tree-extra')).toBeVisible();
});

test('a relative include without a URL or folder is reported, with a way to resolve it', async ({
  page,
}) => {
  await openText(page, 'gadgetlab 1\ninclude "mine/lib.gdg".\n', 'local.gdg');
  await page.getByRole('tab', { name: /Problems/ }).click();
  await expect(page.locator('.wb-console-body')).toContainText('cannot load include');
  await expect(page.getByTestId('includes')).toBeVisible();
});

test('a gadget is exported as a fragment and imported again, with its name clashes resolved', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openExample(page);
  const before = await appText(page);
  await page.getByRole('button', { name: 'Export' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export and import' });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByTestId('export-fragment').click(),
  ]);
  expect(download.suggestedFilename()).toBe('or2.gdg');
  const path = await download.path();
  const fragment = readFileSync(path, 'utf8');
  expect(fragment.startsWith('gadgetlab 1\n')).toBe(true);
  expect(fragment).toContain('property or2_iff on or2');
  expect(fragment).toContain('contract or2_spec on or2 exact');

  // importing it into the same project clashes on all three names
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    dialog.getByTestId('import-fragment').click(),
  ]);
  await chooser.setFiles({
    name: 'or2.gdg',
    mimeType: 'text/plain',
    buffer: Buffer.from(fragment),
  });
  const clashes = dialog.getByTestId('import-clashes');
  await expect(clashes.locator('tbody tr')).toHaveCount(3);
  await expect(dialog.getByLabel('New name for or2', { exact: true })).toHaveValue('or2_1');
  await dialog.getByLabel('New name for or2', { exact: true }).fill('or2_copy');
  await dialog.getByLabel('Leave out or2_spec').check();
  // a new name that is taken as well comes back as a clash
  await dialog.getByLabel('New name for or2_iff').fill('varg_bool');
  await dialog.getByTestId('import-apply').click();
  await expect(clashes.locator('tbody tr')).toHaveCount(1);
  await dialog.getByLabel('New name for or2_iff').fill('or2_copy_iff');
  await dialog.getByTestId('import-apply').click();
  await expect(dialog).toBeHidden();

  await expect(page.getByTestId('tree-or2_copy')).toBeVisible();
  await expect(page.getByTestId('tree-or2_copy_iff')).toBeVisible();
  await expect(page.getByTestId('relation-rows')).toHaveText('21 rows', { timeout: 20_000 });
  const after = await appText(page);
  expect(after.startsWith(before)).toBe(true);
  expect(after).toContain('property or2_copy_iff on or2_copy');
  // the import is one step of the shared history
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(await appText(page)).toBe(before);
  expect(errors).toEqual([]);
});

test('an import that cannot work says why', async ({ page }) => {
  await openExample(page);
  await page.getByRole('button', { name: 'Export' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export and import' });
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    dialog.getByTestId('import-fragment').click(),
  ]);
  await chooser.setFiles({
    name: 'bad.gdg',
    mimeType: 'text/plain',
    buffer: Buffer.from('gadgetlab 1\ngadget x : col3 {'),
  });
  await expect(dialog.getByTestId('transfer-error')).toContainText('does not parse');
});

test('the tour of the worked example: watch the relation, break a property, fix it', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('./');
  await page.getByTestId('tour-sat3_to_col3.gdg').click();
  const tour = page.getByTestId('tour');
  await expect(tour.getByTestId('tour-progress')).toHaveText('Tour · step 1 of 7');
  await expect(tour.getByTestId('tour-title')).toHaveText('A project is one text file');
  await expect(page.locator('.wb')).toHaveAttribute('data-tour-anchor', 'tree');
  await tour.getByTestId('tour-next').click();

  // step 2 opens or2 and is done when its relation has 21 rows
  await expect(tour.getByTestId('tour-title')).toHaveText('The interface relation');
  await expect(page.getByTestId('relation-rows')).toHaveText('21 rows', { timeout: 20_000 });
  await expect(tour.getByTestId('tour-status')).toHaveText('Done ✓');
  await tour.getByTestId('tour-next').click();

  // step 3: breaking the gadget, here by really deleting the fact in the text
  await expect(tour.getByTestId('tour-title')).toHaveText('Break the gadget');
  await expect(tour.getByTestId('tour-status')).toHaveText('Not done yet.');
  await expect(tour.getByTestId('tour-next')).toHaveText('Skip');
  await page.locator('.cm-line', { hasText: 'edge(a,x). edge(b,y).' }).first().click();
  await page.keyboard.press('End');
  for (let k = 0; k < 'edge(x,out). edge(y,out).'.length + 1; k++)
    await page.keyboard.press('ArrowLeft');
  for (let k = 0; k < 'edge(x,y). '.length; k++) await page.keyboard.press('Backspace');
  await expect(tour.getByTestId('tour-status')).toHaveText('Done ✓', { timeout: 20_000 });
  await expect(page.getByTestId('tree-or2_iff').getByTestId('status-or2_iff')).toHaveAttribute(
    'data-status',
    'refuted',
  );
  await tour.getByTestId('tour-next').click();
  await tour.getByTestId('tour-next').click();

  // step 5: the repair, with the button that makes the edit
  await expect(tour.getByTestId('tour-title')).toHaveText('Repair it');
  await tour.getByTestId('tour-do').click();
  await expect(tour.getByTestId('tour-status')).toHaveText('Done ✓', { timeout: 20_000 });
  await expect(page.getByTestId('tree-or2_iff').getByTestId('status-or2_iff')).toHaveAttribute(
    'data-status',
    'verified',
  );
  // the edit is an ordinary step of the history
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(tour.getByTestId('tour-status')).toHaveText('Not done yet.', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(tour.getByTestId('tour-status')).toHaveText('Done ✓', { timeout: 20_000 });

  await tour.getByTestId('tour-next').click();
  await expect(tour.getByTestId('tour-title')).toHaveText('A composite, checked twice');
  await expect(tour.getByTestId('tour-status')).toHaveText('Done ✓', { timeout: 30_000 });
  await tour.getByRole('button', { name: 'Close the tour' }).click();
  await expect(tour).toHaveCount(0);
  await expect(page.locator('.wb')).not.toHaveAttribute('data-tour-anchor', /./);
  expect(errors).toEqual([]);
});

test('a link can start the tour of an example', async ({ page }) => {
  await page.goto('./?src=examples/sat3_to_vc.gdg#tour');
  const tour = page.getByTestId('tour');
  await expect(tour.getByTestId('tour-title')).toHaveText('A problem with a budget');
  await tour.getByTestId('tour-next').click();
  await expect(tour.getByTestId('tour-status')).toHaveText('Done ✓', { timeout: 30_000 });
  await tour.getByTestId('tour-next').click();
  await tour.getByTestId('tour-do').click();
  await expect(tour.getByTestId('tour-status')).toHaveText('Done ✓', { timeout: 30_000 });
  await expect(page.getByTestId('tree-clause').getByTestId('status-clause')).toHaveAttribute(
    'data-status',
    'refuted',
  );
});

test('the AI reference, the guide pages and llms.txt are published raw at the root', async ({
  request,
}) => {
  const llms = await request.get('./llms.txt');
  expect(llms.ok()).toBe(true);
  const text = await llms.text();
  expect(text).toContain('(ai-reference.md)');
  const links = [...text.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]!);
  expect(links.length).toBeGreaterThan(20);
  for (const link of links) {
    const r = await request.get(`./${link}`);
    expect(r.ok(), link).toBe(true);
  }
  const ai = await (await request.get('./ai-reference.md')).text();
  expect(ai.startsWith('# ')).toBe(true);
  expect(ai).toContain('## 12. Version stamp');
});

test('the app works offline once it has been loaded', async ({ page, context }) => {
  const errors = collectErrors(page);
  await page.goto('./');
  // the service worker has cached every file of the build
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    if (reg.active?.state !== 'activated') {
      await new Promise<void>((done) =>
        reg.active!.addEventListener('statechange', () => {
          if (reg.active!.state === 'activated') done();
        }),
      );
    }
  });
  await context.setOffline(true);
  await page.reload();
  await page.getByTestId('example-sat3_to_col3.gdg').click();
  await page.getByTestId('tree-or2').click();
  await expect(page.getByTestId('relation-rows')).toHaveText('21 rows', { timeout: 30_000 });
  // Help is a chunk of its own, and the automatic layout runs in its own worker
  await page.keyboard.press('F1');
  await expect(page.getByTestId('help-content')).toContainText('workbench');
  await page.keyboard.press('Escape');
  const raw = await page.evaluate(() => fetch('./ai-reference.md').then((r) => r.ok));
  expect(raw).toBe(true);
  // a hosted example, with its include, from the cache as well
  await page.goto('./?src=examples/qcnf2_to_colext2.gdg');
  await expect(page.getByTestId('tree-clause3')).toBeVisible();
  await context.setOffline(false);
  expect(errors).toEqual([]);
});

test('dialogs take the focus, keep it, close with Escape and give it back', async ({ page }) => {
  await openExample(page);
  const settings = page.getByRole('button', { name: 'Settings' });
  await settings.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  const inside = () => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));
  expect(await inside()).toBe(true);
  for (let k = 0; k < 20; k++) {
    await page.keyboard.press('Tab');
    expect(await inside()).toBe(true);
  }
  await page.keyboard.press('Shift+Tab');
  expect(await inside()).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(settings).toBeFocused();

  // the tabs of the open objects move with the arrow keys
  await page.getByTestId('tree-varg').click();
  await page.getByRole('tab', { name: 'varg', exact: true }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'or2', exact: true })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'or2', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('no serious accessibility violations on the main screens', async ({ page }) => {
  const check = async (what: string) => {
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const bad = results.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map(
        (v) =>
          `${v.id}: ${v.help} (${v.nodes
            .map((n) => n.target.join(' '))
            .slice(0, 4)
            .join('; ')})`,
      );
    expect(bad, what).toEqual([]);
  };
  await page.goto('./');
  await expect(page.getByTestId('blank-project')).toBeVisible();
  await check('start screen');
  await openExample(page);
  await check('workbench with a gadget');
  await page.getByRole('button', { name: 'Share' }).click();
  await expect(page.getByTestId('share-link')).toBeVisible();
  await check('share dialog');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Export' }).click();
  await check('export dialog');
  await page.keyboard.press('Escape');
  await page.keyboard.press('F1');
  await expect(page.getByTestId('help-content')).toBeVisible();
  await check('help');
  await page.keyboard.press('Escape');
  await page.getByTestId('tree-small').click();
  await check('test panel');
  // the dark theme follows the system setting
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByTestId('tree-or2').click();
  await check('workbench, dark theme');
  await page.getByRole('button', { name: 'New' }).click();
  await check('start screen, dark theme');
});
