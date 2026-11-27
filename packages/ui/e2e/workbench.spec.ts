import { expect, test, type Page } from '@playwright/test';

// The workbench (milestone 3), against the production build. Each test runs
// in a fresh browser context, so IndexedDB starts empty.
const ROOT = 'http://localhost:4173/';
const SUBDIR = 'http://localhost:4174/sub/gadgetlab/';

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function openExample(page: Page, root = ROOT) {
  await page.goto(root);
  await page.getByTestId('example-sat3_to_col3.gdg').click();
  await page.getByTestId('tree-or2').click();
  await expect(page.getByTestId('relation-rows')).toHaveText('21 rows', { timeout: 20_000 });
}

/** Puts the cursor at the end of the editor line containing `text`. */
async function endOfLine(page: Page, text: string) {
  await page.locator('.cm-line', { hasText: text }).first().click();
  await page.keyboard.press('End');
}

test('starts on the start screen with the example and a blank project', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto(ROOT);
  await expect(page.getByTestId('example-sat3_to_col3.gdg')).toBeVisible();
  await expect(page.getByTestId('blank-project')).toBeVisible();
  expect(errors).toEqual([]);
});

test('editing the text of or2 updates the relation table within one second', async ({ page }) => {
  const errors = collectErrors(page);
  await openExample(page);
  await expect(page.getByTestId('status-or2').last()).toHaveAttribute('data-status', 'ok');
  await endOfLine(page, 'edge(a,x). edge(b,y). edge(x,y)');
  await page.keyboard.type(' edge(a,out)');
  // measured in the page, from the last keystroke to the table's change
  await page.evaluate(() => {
    const w = window as unknown as { measured: Promise<number> };
    w.measured = new Promise<number>((resolve) => {
      let start = 0;
      document.addEventListener('keydown', () => (start = performance.now()), {
        once: true,
        capture: true,
      });
      const rows = () => document.querySelector('[data-testid="relation-rows"]')?.textContent;
      const obs = new MutationObserver(() => {
        if (start && rows() !== '21 rows') {
          obs.disconnect();
          resolve(performance.now() - start);
        }
      });
      obs.observe(document.body, { subtree: true, childList: true, characterData: true });
    });
  });
  await page.keyboard.type('.');
  const elapsed = await page.evaluate(
    () => (window as unknown as { measured: Promise<number> }).measured,
  );
  await expect(page.getByTestId('relation-rows')).not.toHaveText('21 rows');
  console.log(`relation updated ${elapsed.toFixed(0)} ms after the last keystroke`);
  expect(elapsed).toBeLessThan(1_000);
  expect(errors).toEqual([]);
});

test('lint and clingo diagnostics appear inline', async ({ page }) => {
  await openExample(page);
  // L05: an undeclared predicate in facts
  await endOfLine(page, 'edge(a,x). edge(b,y). edge(x,y)');
  await page.keyboard.type(' edgy(a,b).');
  const lintRange = page.locator('.cm-lintRange-error');
  await expect(lintRange.first()).toBeVisible();
  await expect(page.locator('.cm-lint-marker-error').first()).toBeVisible();
  await expect(page.getByTestId('diagnostics')).toContainText('L05');
  await expect(page.getByTestId('status-or2').last()).toHaveAttribute('data-status', 'blocked');
  // the marked range is the offending fact, on its own line
  expect(await lintRange.first().textContent()).toContain('edgy');

  // a clingo error (an unsafe variable) is mapped back to the project line
  for (let k = 0; k < ' edgy(a,b).'.length; k++) await page.keyboard.press('Backspace');
  await page.keyboard.type(' edge(x,Y) :- node(x).');
  await expect(page.getByTestId('diagnostics')).toContainText('(clingo)', { timeout: 10_000 });
  await expect(page.getByTestId('diagnostics')).not.toContainText('L05');
  await expect(lintRange.first()).toBeVisible();
  expect(await lintRange.first().evaluate((el) => el.closest('.cm-line')?.textContent)).toContain(
    'edge(x,Y) :- node(x).',
  );
});

test('reloading the page restores the project', async ({ page }) => {
  await openExample(page);
  await endOfLine(page, 'edge(a,x). edge(b,y). edge(x,y)');
  await page.keyboard.type('  % kept across reloads 42');
  await page.waitForTimeout(800); // autosave runs 400 ms after the last edit
  await page.reload();
  // the editor only renders visible lines: go to or2 first
  await page.getByTestId('tree-or2').click();
  await expect(page.locator('.cm-content')).toContainText('kept across reloads 42');
});

test('properties are verified, and refuted with a counterexample', async ({ page }) => {
  await openExample(page);
  const claim = page.getByTestId('claim-or2_iff');
  await expect(claim.getByTestId('status-or2_iff')).toHaveAttribute('data-status', 'verified', {
    timeout: 10_000,
  });
  await expect(page.getByTestId('claim-or2_spec').getByTestId('status-or2_spec')).toHaveAttribute(
    'data-status',
    'verified',
  );
  // without the edge x–y, two false inputs no longer force a false output
  await page.locator('.cm-line', { hasText: 'edge(a,x). edge(b,y). edge(x,y)' }).first().click();
  await page.keyboard.press('Home');
  const line = page.locator('.cm-line', { hasText: 'edge(a,x). edge(b,y). edge(x,y)' }).first();
  const text = (await line.textContent())!;
  const at = text.indexOf('edge(x,y). ');
  for (let k = 0; k < at; k++) await page.keyboard.press('ArrowRight');
  for (let k = 0; k < 'edge(x,y). '.length; k++) await page.keyboard.press('Delete');
  await expect(claim.getByTestId('status-or2_iff')).toHaveAttribute('data-status', 'refuted', {
    timeout: 10_000,
  });
  await expect(claim.getByTestId('counterexample')).toContainText('A = ff');
  // the contract diff shows the rows that are now realisable
  const spec = page.getByTestId('claim-or2_spec');
  await expect(spec.getByTestId('status-or2_spec')).toHaveAttribute('data-status', 'refuted');
  await expect(spec.getByTestId('diff-not-allowed')).toBeVisible();
});

test('freezing the relation adds a verified contract, and undo removes it', async ({ page }) => {
  await openExample(page);
  await page.getByTestId('freeze').click();
  await expect(page.locator('.cm-content')).toContainText('contract or2_frozen on or2 exact');
  await expect(page.getByTestId('tree-or2_frozen')).toBeVisible();
  await expect(
    page.getByTestId('claim-or2_frozen').getByTestId('status-or2_frozen'),
  ).toHaveAttribute('data-status', 'verified', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.cm-content')).not.toContainText('or2_frozen');
  await expect(page.getByTestId('tree-or2_frozen')).toHaveCount(0);
});

test('the relation table projects, filters and shows inputs and outputs', async ({ page }) => {
  await openExample(page);
  const table = page.getByTestId('relation-table');
  await page.getByLabel('Columns').getByText('t', { exact: true }).click();
  await page.getByLabel('Columns').getByText('f', { exact: true }).click();
  await page.getByLabel('Columns').getByText('base', { exact: true }).click();
  // the first column holds the button that paints a witness of the row
  await expect(table.locator('thead th')).toHaveText(['Paint', 'a', 'b', 'out']);
  // 21 rows over the six ports; t, f and base are always tt, ff, bb
  await expect(table.locator('tbody tr')).toHaveCount(21);
  await table.locator('tbody tr').first().locator('button:not(.wb-paint)').first().click();
  await expect(page.getByLabel('Filters')).toBeVisible();
  await page.getByLabel('Columns').getByText('inputs/outputs').click();
  await page.getByLabel('Inputs').getByText('a', { exact: true }).click();
  await page.getByLabel('Inputs').getByText('b', { exact: true }).click();
  await expect(page.getByTestId('io-table')).toBeVisible();
});

test('help opens with F1 and by deep link, and diagnostics link to lint codes', async ({
  page,
}) => {
  await page.goto(`${ROOT}#help=guide/lint`);
  await expect(page.getByTestId('help-content')).toHaveAttribute('data-page', 'guide/lint');
  await expect(page.getByTestId('help-content')).toContainText('L05');
  await page.getByRole('button', { name: 'Close help' }).click();
  await expect(page.getByTestId('help-content')).toHaveCount(0);
  await page.keyboard.press('F1');
  await expect(page.getByTestId('help-content')).toBeVisible();
  await page.getByRole('tab', { name: 'AI reference' }).click();
  await expect(page.getByTestId('help-content')).toHaveAttribute('data-page', 'ai');
  await page.keyboard.press('Escape');

  await page.getByTestId('example-sat3_to_col3.gdg').click();
  await page.getByTestId('tree-or2').click();
  await endOfLine(page, 'edge(a,x). edge(b,y). edge(x,y)');
  await page.keyboard.type(' edgy(a,b).');
  await page.getByTestId('diagnostics').getByRole('link', { name: 'L05' }).click();
  await expect(page.getByTestId('help-content')).toHaveAttribute('data-page', 'guide/lint');
  await expect(page.locator('#l05')).toBeInViewport();
});

test('the workbench works from a subdirectory', async ({ page }) => {
  const errors = collectErrors(page);
  await openExample(page, SUBDIR);
  expect(errors).toEqual([]);
});

test('the editor completes names and explains keywords on hover', async ({ page }) => {
  await openExample(page);
  await endOfLine(page, 'edge(a,x). edge(b,y). edge(x,y)');
  await page.keyboard.type(' ed');
  await page.keyboard.press('Control+Space');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('edge');
  await page.keyboard.press('Escape');
  await page.locator('.cm-line', { hasText: 'gadget or2 : col3' }).getByText('gadget').hover();
  await expect(page.locator('.cm-keywordHelp')).toContainText('ports');
});

test('the colour theme follows the system on auto, and light or dark override it', async ({
  page,
}) => {
  const errors = collectErrors(page);
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(ROOT);
  const toggle = page.getByTestId('theme-toggle');
  await expect(toggle).toHaveText(/Auto/);
  expect(await theme()).toBe('dark');
  const dark = await background();
  // auto follows a change of the system setting at once
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(theme).toBe('light');
  const light = await background();
  expect(light).not.toBe(dark);
  // the toolbar button cycles auto, light, dark
  await page.emulateMedia({ colorScheme: 'dark' });
  await toggle.click();
  await expect(toggle).toHaveText(/Light/);
  expect(await theme()).toBe('light');
  expect(await background()).toBe(light);
  await toggle.click();
  await expect(toggle).toHaveText(/Dark/);
  await page.emulateMedia({ colorScheme: 'light' });
  expect(await theme()).toBe('dark');
  // the choice outlives a reload, and is set before the app starts
  await page.reload();
  await expect(toggle).toHaveText(/Dark/);
  expect(await theme()).toBe('dark');
  // the settings dialog offers the same choice
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked();
  await page.getByRole('radio', { name: /Auto/ }).check();
  await expect(toggle).toHaveText(/Auto/);
  expect(await theme()).toBe('light');
  expect(errors).toEqual([]);
});

test('the console collapses and resizes, and the start screen leads back to the project', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openExample(page);
  const body = page.locator('.wb-console-body');
  await expect(body).toBeVisible();
  await page.getByTestId('console-toggle').click();
  await expect(body).toBeHidden();
  // the strip still counts the problems, and a tab opens the console again
  await expect(page.getByTestId('problem-count')).toHaveText('0 errors, 0 warnings');
  await page.getByRole('tab', { name: /Log/ }).click();
  await expect(body).toBeVisible();
  // the top edge resizes it from the keyboard
  const console_ = page.locator('.wb-console');
  const before = (await console_.boundingBox())!.height;
  await page.getByRole('separator', { name: 'Resize the console' }).focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await console_.boundingBox())!.height).toBe(before + 40);
  // New shows the start screen, which leads back to the open project
  await page.getByRole('button', { name: 'New' }).click();
  await page.getByTestId('back-to-project').click();
  await expect(page.getByTestId('relation-rows')).toHaveText('21 rows');
  await expect(page.locator('.wb-tree-item.active')).toBeFocused();
  expect(errors).toEqual([]);
});

test('Tab passes through the editor unless one works in it', async ({ page }) => {
  await openExample(page);
  const editor = page.getByTestId('editor');
  const text = () => page.evaluate(() => document.querySelector('.cm-content')!.textContent);
  const before = await text();
  // reach the editor with Tab: the next Tab moves on and changes nothing
  await page.getByRole('tab', { name: /or2/ }).first().focus();
  for (let k = 0; k < 40; k++) {
    await page.keyboard.press('Tab');
    if (await editor.evaluate((e) => e === document.activeElement)) break;
  }
  await expect(editor).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(editor).not.toBeFocused();
  expect(await text()).toBe(before);
  // after a click in the text, Tab indents
  await page.locator('.cm-line', { hasText: 'edge(a,x). edge(b,y)' }).first().click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Tab');
  await expect(editor).toBeFocused();
  expect(await text()).not.toBe(before);
});
