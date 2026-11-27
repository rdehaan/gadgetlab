import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';

// The guide's exercise, "A reduction from scratch" (help/guide/exercise.md): its steps work as
// written, and its checkpoints show what the page says. The finished project is
// examples/nae3_to_col3.gdg, which the golden and gallery tests check as a whole.
const ROOT = 'http://localhost:4173/';
const SOLUTION = readFileSync(
  new URL('../../../examples/nae3_to_col3.gdg', import.meta.url),
  'utf8',
);

const collectErrors = (page: Page) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
};

async function openText(page: Page, content: string, name: string) {
  await page.goto(ROOT);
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

const el = (page: Page, id: string) => page.getByTestId(`el-${id}`);
const canvas = (page: Page) => page.getByTestId('canvas');

async function centre(loc: Locator) {
  const box = (await loc.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function drag(page: Page, from: Locator, to: Locator) {
  const a = await centre(from);
  const b = await centre(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

/** The solution up to step 4, and the empty clause gadget of step 5. */
const STEP5 =
  SOLUTION.slice(0, SOLUTION.indexOf('% a clause: in(1..3)')) +
  'gadget nae : col3 { ports { } facts { } }\n';

test.use({ viewport: { width: 1400, height: 900 } });

test('steps 2 to 6: the problems, a drawn clause gadget and its property', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  await openText(page, STEP5, 'exercise.gdg');

  // step 2: Solve on the two instances
  await page.getByTestId('tree-mixed').click();
  await page.getByRole('button', { name: 'Solve', exact: true }).click();
  await expect(page.getByTestId('painted')).toBeVisible();
  await page.getByTestId('tree-stuck').click();
  await page.getByRole('button', { name: 'Solve', exact: true }).click();
  await expect(page.getByText('This is a no-instance: it has no solution.')).toBeVisible();

  // step 4: varg has two rows and its property holds
  await page.getByTestId('tree-varg').click();
  await expect(page.getByTestId('relation-rows')).toHaveText('2 rows', { timeout: 20_000 });

  // step 5: draw the clause gadget, the palette triangle included
  await page.getByTestId('tree-nae').click();
  const names = ['k(1)', 'k(2)', 'k(3)', 'in(1)', 'in(2)', 'in(3)', 't', 'f', 'base'];
  const spots: [number, number][] = [
    [200, 40],
    [140, 130],
    [260, 130],
    [200, 220],
    [50, 130],
    [350, 130],
    [440, 40],
    [540, 40],
    [490, 130],
  ];
  await page.getByTestId('tool-node').click();
  for (const [x, y] of spots) await canvas(page).click({ position: { x, y } });
  await page.getByTestId('tool-select').click();
  for (const [k, name] of names.entries()) {
    await el(page, `n${k + 1}`).click();
    await page.keyboard.press('F2');
    await page.getByTestId('rename-input').fill(name);
    await page.keyboard.press('Enter');
    await expect(el(page, name)).toBeVisible();
  }
  await page.getByTestId('tool-edge').click();
  for (const [u, v] of [
    ['k(1)', 'k(2)'],
    ['k(2)', 'k(3)'],
    ['k(1)', 'k(3)'],
    ['k(1)', 'in(1)'],
    ['k(2)', 'in(2)'],
    ['k(3)', 'in(3)'],
    ['t', 'f'],
    ['f', 'base'],
    ['t', 'base'],
  ])
    await drag(page, el(page, u!), el(page, v!));
  await page.getByTestId('tool-select').click();
  await el(page, 'in(1)').click();
  for (const id of ['in(2)', 'in(3)', 't', 'f', 'base'])
    await el(page, id).click({ modifiers: ['Shift'] });
  await page.keyboard.press('p');

  // the checkpoint: 24 rows, and 24 combinations of the literal nodes once t, f, base are hidden
  await expect(page.getByTestId('relation-rows')).toHaveText('24 rows', { timeout: 20_000 });
  for (const c of ['t', 'f', 'base'])
    await page.getByLabel('Columns').getByText(c, { exact: true }).click();
  await expect(page.getByTestId('relation-table').locator('tbody tr')).toHaveCount(24);

  // step 6: the property, typed after the gadget
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText(
    SOLUTION.slice(SOLUTION.indexOf('property nae_iff'), SOLUTION.indexOf('% the whole relation')),
  );
  const status = page.getByTestId('claim-nae_iff').getByTestId('status-nae_iff');
  await expect(status).toHaveAttribute('data-status', 'verified', { timeout: 20_000 });

  // break it: without edge(k(1),k(3)) there are 27 rows, and the property fails at tt, tt, tt
  await page.getByTestId('tree-nae').click();
  await page.getByTestId('link-edge(k(1),k(3))').click({ force: true });
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('relation-rows')).toHaveText('27 rows', { timeout: 20_000 });
  await expect(status).toHaveAttribute('data-status', 'refuted', { timeout: 20_000 });
  await expect(page.getByTestId('claim-nae_iff')).toContainText('A = tt');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(status).toHaveAttribute('data-status', 'verified', { timeout: 20_000 });
  expect(errors).toEqual([]);
});

test('steps 7 and 8: the reduction viewer and the test', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = collectErrors(page);
  await openText(page, SOLUTION, 'nae3_to_col3.gdg');
  await page.getByTestId('tree-nae3_to_col3').click();
  await page.getByTestId('viewer-instance').selectOption('mixed');
  await expect(page.getByTestId('source-answer')).toContainText('yes-instance', {
    timeout: 30_000,
  });
  await expect(page.getByTestId('target-answer')).toContainText('yes-instance', {
    timeout: 30_000,
  });

  await page.getByTestId('tree-tiny').click();
  await page.getByTestId('run-test').click();
  const status = page.getByTestId('results').getByTestId('status-tiny');
  await expect(status).toHaveAttribute('data-status', 'tested', { timeout: 240_000 });
  await expect(status).toContainText('400 instances');
  await expect(page.getByTestId('test-summary')).toContainText('224');
  await expect(page.getByTestId('test-summary')).toContainText('176');
  expect(errors).toEqual([]);
});
